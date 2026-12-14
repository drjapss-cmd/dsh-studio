/* The READ side of Apps → Installed: one in-memory read cache of what the DSH host's registry last said. It is NOT a plugin store: nothing is persisted, nothing is written to the host, and a page
   reload starts from "not read yet". It exists so that three views (rows, marketplace, notices) share one read and so that a failed re-read keeps the previous answer labelled stale instead of
   pretending nothing is installed.

   Sources (host-bridge.js wireInstalledBridge): `pluginInventory.list()`, `pluginManager.listBundles()` and the slot registry's panels. Every one is a read-only facade. */

import { hostBridge } from './host-bridge.js'

const DENIED = /forbidden|denied|unauthori[sz]ed|permission|not[-_ ]allowed|access/i
const clipText = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)

/** A host Remote reply -> { ok, value } | { ok:false, status:'denied'|'error', error }. Anything that is not the documented shape is an error, never an empty success. */
export function installedReply(reply, valid) {
  if (reply === null || typeof reply !== 'object' || typeof reply.ok !== 'boolean') return { ok: false, status: 'error', error: { code: 'bad-reply', message: 'The host answered in an unexpected shape.' } }
  if (reply.ok === false) {
    const code = clipText(reply.error?.code ?? 'error')
    const message = clipText(reply.error?.message ?? '')
    return { ok: false, status: DENIED.test(code) ? 'denied' : 'error', error: { code, message } }
  }
  if (!valid(reply.value)) return { ok: false, status: 'error', error: { code: 'bad-reply', message: 'The host answered with data of an unexpected shape.' } }
  return { ok: true, value: reply.value }
}

const SOURCES = Object.freeze([
  { key: 'inventory', service: 'pluginInventory', method: 'list', valid: value => value !== null && typeof value === 'object' && Array.isArray(value.entries) },
  { key: 'bundles', service: 'pluginManager', method: 'listBundles', valid: value => Array.isArray(value) },
])

export function createInstalledStore({ bridge = () => hostBridge(), now = () => Date.now() } = {}) {
  const idle = () => ({ status: 'idle' })
  let state = { inventory: idle(), bundles: idle(), panels: idle() }
  let snap = null
  const sequence = { inventory: 0, bundles: 0 }
  const subscribers = new Set()
  let inflight = null
  let offBridge = null
  let offPanels = null
  let signature = ''
  const emit = () => { snap = null; for (const listener of [...subscribers]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } }
  const patch = (key, next) => { state = { ...state, [key]: next }; emit() }

  const readPanels = () => {
    const facade = bridge().get('hostPanels')
    if (facade === undefined || typeof facade.list !== 'function') { patch('panels', { status: 'unavailable', reason: 'The host panel registry is not available in this runtime.' }); return }
    try { patch('panels', { status: 'ready', value: facade.list(), at: now() }) } catch (error) { patch('panels', { status: 'error', error: { code: 'panels', message: clipText(error instanceof Error ? error.message : error) } }) }
  }

  async function readSource({ key, service, method, valid }) {
    const target = bridge().get(service)
    const mine = (sequence[key] += 1)
    if (target === undefined || typeof target[method] !== 'function') {
      patch(key, { status: 'unavailable', reason: `The host service "${service}" is not available in this runtime (the host did not provide ${service}/${method}).` })
      return
    }
    patch(key, { ...state[key], status: 'loading' })
    let outcome
    try { outcome = installedReply(await target[method](), valid) } catch (error) { outcome = { ok: false, status: 'error', error: { code: 'threw', message: clipText(error instanceof Error ? error.message : error) } } }
    if (mine !== sequence[key]) return // a newer read superseded this one
    if (outcome.ok) patch(key, { status: 'ready', value: outcome.value, at: now() })
    else patch(key, { status: outcome.status, value: state[key].value, at: state[key].at, error: outcome.error })
  }

  function refresh() {
    if (inflight !== null) return inflight // a repeat / double refresh is one read
    readPanels()
    inflight = Promise.all(SOURCES.map(readSource)).then(() => undefined, () => undefined).finally(() => { inflight = null })
    return inflight
  }

  const presence = () => [...SOURCES.map(entry => entry.service), 'hostPanels'].filter(name => bridge().has(name)).join(',')
  const bind = () => {
    if (typeof offPanels === 'function') { try { offPanels() } catch { /* already gone */ } }
    offPanels = null
    const facade = bridge().get('hostPanels')
    if (facade !== undefined && typeof facade.subscribe === 'function') { try { offPanels = facade.subscribe(readPanels) } catch { offPanels = null } }
  }
  const onBridge = () => { const next = presence(); if (next !== signature) { signature = next; bind(); void refresh() } }

  return {
    getSnapshot() { if (snap === null) snap = Object.freeze({ ...state }); return snap },
    subscribe(listener) {
      subscribers.add(listener)
      if (subscribers.size === 1) {
        signature = presence()
        offBridge = bridge().subscribe(onBridge)
        bind()
      }
      return () => {
        subscribers.delete(listener)
        if (subscribers.size === 0) {
          if (typeof offBridge === 'function') offBridge()
          if (typeof offPanels === 'function') { try { offPanels() } catch { /* already gone */ } }
          offBridge = null; offPanels = null
        }
      }
    },
    /** First read when the page opens; later reads are explicit (Refresh) or driven by the host appearing / withdrawing a service. */
    ensure() { if (state.inventory.status === 'idle' && state.bundles.status === 'idle') void refresh() },
    refresh,
  }
}

let shared = null
export const installedStoreShared = () => { if (shared === null) shared = createInstalledStore(); return shared }
/** Test seam: replace the shared store (null forgets it). */
export function setInstalledStore(next) { shared = next }
