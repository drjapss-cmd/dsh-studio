// Webhook subscriber: POSTs events to the configured URLs. Failures are only recorded in health; no retry, no blocking.
import { emitEvent, subscribeDurable } from './events.js'
import { markHealth } from './integrations.js'

export const WEBHOOK_EVENTS = ['task/moved', 'case/failed', 'gate/blocked', 'agent/failed', 'regression/finished']

export function sanitizeWebhooks(raw) {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 20).map((item, index) => {
    const source = item !== null && typeof item === 'object' ? item : {}
    const url = String(source.url ?? '').trim().slice(0, 500)
    const events = (Array.isArray(source.events) ? source.events : []).map(String).filter(name => WEBHOOK_EVENTS.includes(name))
    return {
      id: String(source.id ?? '').trim().slice(0, 40) || 'hook-' + (index + 1),
      url,
      events: events.length > 0 ? events : [...WEBHOOK_EVENTS],
      enabled: source.enabled !== false,
    }
  }).filter(hook => hook.url !== '')
}

/** Private / link-local / loopback addresses: blindly hitting them would let the platform scan the internal network for the caller (SSRF).
 *  testing.allowHosts in the config can explicitly allow them (by default only 127.0.0.1 / localhost). */
function isPrivateHost(hostname) {
  const host = String(hostname ?? '').replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '')
  if (host === 'localhost' || host === '::1' || host === '::' || host === '0.0.0.0' || host.endsWith('.localhost')) return true
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1) is judged by the address it wraps.
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(host)
  if (mapped !== null) {
    const v4 = mapped[1] ?? `${parseInt(mapped[2], 16) >> 8}.${parseInt(mapped[2], 16) & 255}.${parseInt(mapped[3], 16) >> 8}.${parseInt(mapped[3], 16) & 255}`
    return isPrivateHost(v4)
  }
  if (/^0\./.test(host)) return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)) return true
  if (/^169\.254\./.test(host)) return true          // cloud metadata
  if (/^fc00:|^fd[0-9a-f]{2}:|^fe80:/.test(host)) return true
  return false
}

/** Whether this outbound address is allowed: a public address, or one on the allowHosts list. */
export function isAllowedOutbound(url, allowHosts = []) {
  let parsed
  try { parsed = new URL(String(url ?? '')) } catch { return false }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = parsed.hostname
  if (!isPrivateHost(host)) return true
  const list = Array.isArray(allowHosts) ? allowHosts.map(item => String(item).trim().toLowerCase()) : []
  return list.includes(host.toLowerCase())
}

/** Actually send: one POST per subscribed URL, 5-second timeout. */
export async function deliverWebhooks(config, event) {
  const hooks = (config?.webhooks ?? []).filter(hook => hook.enabled !== false && (hook.events ?? []).includes(event.type))
  for (const hook of hooks) {
    const allowHosts = config?.testing?.allowHosts ?? []
    if (!isAllowedOutbound(hook.url, allowHosts)) {
      markHealth('webhook', 'fail', hook.id + ' target address is on the internal network and not in the testing.allowHosts allowlist')
      continue
    }
    try {
      const response = await fetch(hook.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(5000),
      })
      // Delivery results go into integration health; otherwise nobody would notice a wrong URL (events are fire-and-forget and report no errors).
      if (response.ok) markHealth('webhook', 'ok', hook.id + ' ' + event.type)
      else markHealth('webhook', 'fail', hook.id + ' HTTP ' + response.status)
    } catch (error) {
      markHealth('webhook', 'fail', hook.id + ' ' + String(error?.message ?? error).slice(0, 120))
    }
  }
}

/** In-process wiring: events -> webhook. Returns the unsubscribe function.
 *  Uses subscribeDurable: **the ledger is persisted first, then sent out**, so every seq an external receiver gets can be looked up. */
export function attachWebhooks(store) {
  return subscribeDurable(event => {
    void deliverWebhooks(store?.snapshot?.()?.config, event)
  })
}

export { emitEvent }
