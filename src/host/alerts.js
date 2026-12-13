// Human alerts over generic / Slack-style webhooks. Replaces the Feishu group-bot push.
//
// Only three situations page a human (everything else stays on the board):
//   waiting_for_human  – CI + TEST E2E passed; the single Human Gate is open
//   blocked            – a card is Blocked (circuit breaker spent, run crashed, human decision missing)
//   circuit_breaker    – the breaker tripped / the card was flipped to JOB-DELIVERY-MGR
//   escalation         – the Delivery Manager (or a deploy rollback) needs a person
//
// The sender is fire-and-forget: a dead endpoint is recorded in integration health and never blocks the board.

import { createHmac } from 'node:crypto'
import { isAllowedOutbound } from './webhooks.js'

/** The four situations that page a human. `notice` (new bug, release published, ...) is opt-in per endpoint. */
export const PAGING_KINDS = ['waiting_for_human', 'blocked', 'circuit_breaker', 'escalation']
export const ALERT_KINDS = [...PAGING_KINDS, 'notice']
export const ALERT_FORMATS = ['slack', 'generic']
const LEVEL_EMOJI = { info: ':information_source:', attention: ':eyes:', critical: ':rotating_light:' }
const KIND_TITLE = {
  waiting_for_human: 'Waiting for Human',
  blocked: 'Card blocked',
  circuit_breaker: 'Circuit breaker',
  escalation: 'Escalation',
  notice: 'Notice',
}

export function defaultAlertsConfig() {
  return { enabled: false, endpoints: [], baseUrl: '' }
}

/** config.alerts: strings are trimmed, unknown kinds dropped, signing secrets never leave the secret store. */
export function sanitizeAlerts(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const endpoints = []
  const seen = new Set()
  for (const [index, item] of (Array.isArray(input.endpoints) ? input.endpoints : []).slice(0, 10).entries()) {
    const source = item !== null && typeof item === 'object' ? item : {}
    const url = String(source.url ?? '').trim().slice(0, 600)
    // The URL is a secret stored in the vault; an endpoint whose URL is blank in the ledger still has an id and is restored on hydrate.
    if (url === '' && String(source.id ?? '').trim() === '') continue
    let id = String(source.id ?? '').trim().slice(0, 40) || `alert-${index + 1}`
    while (seen.has(id)) id = `${id}-x`
    seen.add(id)
    const kinds = (Array.isArray(source.kinds) ? source.kinds : []).map(String).filter(kind => ALERT_KINDS.includes(kind))
    endpoints.push({
      id,
      name: String(source.name ?? '').trim().slice(0, 60) || id,
      url,
      format: ALERT_FORMATS.includes(source.format) ? source.format : 'slack',
      kinds: kinds.length > 0 ? kinds : [...PAGING_KINDS],
      secret: String(source.secret ?? '').trim().slice(0, 200),
      enabled: source.enabled !== false,
    })
  }
  return { enabled: input.enabled === true, endpoints, baseUrl: String(input.baseUrl ?? '').trim().replace(/\/+$/, '').slice(0, 300) }
}

/** Deterministic, secret-free message body. */
export function buildAlert(alert, config = {}) {
  const base = String(config?.alerts?.baseUrl ?? '').replace(/\/+$/, '')
  const card = alert.card ?? {}
  const link = base !== '' && card.id ? `${base}/#${card.id}` : ''
  return {
    event: `alert.${alert.kind}`,
    kind: alert.kind,
    level: alert.level ?? 'info',
    title: `${KIND_TITLE[alert.kind] ?? alert.kind}: ${card.code || card.id || 'card'}${card.title ? ` — ${card.title}` : ''}`.slice(0, 240),
    detail: String(alert.detail ?? '').slice(0, 1500),
    card: { id: card.id ?? '', code: card.code ?? '', title: card.title ?? '', stage: alert.stage ?? '', status: alert.status ?? '', link },
    // Evidence a human needs at the Human Gate (present on Waiting for Human alerts).
    pr_url: String(alert.pr_url ?? '').slice(0, 400),
    head_commit_sha: String(alert.head_commit_sha ?? '').slice(0, 64),
    test_deploy_url: String(alert.test_deploy_url ?? '').slice(0, 400),
    at: alert.at ?? Date.now(),
  }
}

/** Slack incoming-webhook shape (also accepted by Mattermost, Discord's /slack endpoint and most chat bridges). */
export function toSlack(message) {
  const emoji = LEVEL_EMOJI[message.level] ?? ':bell:'
  const lines = [`${emoji} *${message.title}*`]
  if (message.detail !== '') lines.push(message.detail)
  if (message.pr_url !== '') lines.push(`PR: <${message.pr_url}>`)
  if (message.head_commit_sha !== '') lines.push(`Commit: \`${message.head_commit_sha.slice(0, 12)}\``)
  if (message.test_deploy_url !== '') lines.push(`TEST: <${message.test_deploy_url}>`)
  if (message.card.stage !== '') lines.push(`_${message.card.stage} · ${message.card.status}_`)
  if (message.card.link !== '') lines.push(`<${message.card.link}|Open the card>`)
  return { text: lines.join('\n') }
}

export function signBody(secret, body) {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

/**
 * Deliver one alert to every matching endpoint. Never throws. Returns per-endpoint results so tests
 * (and the Settings page "send a test alert" button) can show what happened.
 */
export async function sendAlert(config, alert, deps = {}) {
  const settings = config?.alerts ?? defaultAlertsConfig()
  const results = []
  if (settings.enabled !== true) return results
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const health = deps.markHealth ?? (() => {})
  const message = buildAlert(alert, config)
  for (const endpoint of settings.endpoints) {
    if (endpoint.enabled === false || !endpoint.kinds.includes(alert.kind)) continue
    if (!isAllowedOutbound(endpoint.url, config?.testing?.allowHosts ?? [])) {
      health('alerts', 'fail', `${endpoint.id}: target is on a private network and not in testing.allowHosts`)
      results.push({ id: endpoint.id, ok: false, error: 'blocked_private_address' })
      continue
    }
    const body = JSON.stringify(endpoint.format === 'slack' ? toSlack(message) : message)
    const headers = { 'content-type': 'application/json' }
    if (endpoint.format === 'generic' && endpoint.secret !== '') headers['x-studio-signature-256'] = signBody(endpoint.secret, body)
    try {
      const response = await fetchImpl(endpoint.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) })
      if (response.ok) health('alerts', 'ok', `${endpoint.id} ${alert.kind}`)
      else health('alerts', 'fail', `${endpoint.id} HTTP ${response.status}`)
      results.push({ id: endpoint.id, ok: response.ok, status: response.status })
    } catch (error) {
      const reason = String(error?.message ?? error).slice(0, 120)
      health('alerts', 'fail', `${endpoint.id} ${reason}`)
      results.push({ id: endpoint.id, ok: false, error: reason })
    }
  }
  return results
}

/** "Send a test alert" button: one endpoint, regardless of its kinds filter. Never throws. */
export async function sendTestAlert(config, endpointId, deps = {}) {
  const endpoint = (config?.alerts?.endpoints ?? []).find(entry => entry.id === endpointId)
  if (endpoint === undefined) return { ok: false, error: 'unknown_endpoint' }
  const forced = { ...config, alerts: { ...config.alerts, enabled: true, endpoints: [{ ...endpoint, enabled: true, kinds: ALERT_KINDS }] } }
  const results = await sendAlert(forced, { kind: 'notice', level: 'info', card: { id: '', code: 'TEST', title: 'Alert endpoint test' }, detail: 'This is a test alert from the Requirements & Delivery Workspace. If you can read it, the endpoint works.' }, deps)
  return results[0] ?? { ok: false, error: 'not_sent' }
}

/**
 * Map a board state change to an alert (or none). Used by the control plane after every committed event
 * and by the dispatcher when a run fails. Pure.
 */
export function alertForTransition(task, before, after) {
  const base = { card: { id: task.id, code: task.code, title: task.title }, stage: after.stage, status: after.status }
  if (after.status === 'Waiting for Human' && before.status !== 'Waiting for Human') {
    return { ...base, kind: 'waiting_for_human', level: 'attention', detail: `CI and TEST E2E passed. Verify on TEST, then approve the release.` }
  }
  if (after.status === 'Blocked' && before.status !== 'Blocked') {
    return { ...base, kind: 'blocked', level: 'critical', detail: String(task.blocked?.reason ?? task.blockedReason ?? 'Blocked') }
  }
  return null
}
