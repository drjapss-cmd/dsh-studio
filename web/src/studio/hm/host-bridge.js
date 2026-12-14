/* Runtime bridge from the Studio panel to the DSH HOST's own navigation services.

   The host owns Plugins, the Plugin Market, Automation tasks and the conversation/sessions UI. The panel never re-implements them; it
   calls the host's PUBLIC client services (ctx.layout, ctx.uiWorkspace, ctx.pluginNavigation), obtained the way the host's own More menu
   obtains them: optionally, through ctx.inject, so a missing service just disables the control. Nothing here talks to the network or to the
   Studio backend, so there is no second plugin store, second login or second permission model.

   Pure and framework-free: the generated plugin entry feeds it service getters, tests feed it fakes. */

import { HOST_CAPABILITIES, entryById } from './host-capabilities.js'

/** Result of running a bridge: { ok:true } | { ok:false, reason:'unavailable'|'unknown_action'|'failed', message } */
const result = (ok, reason = '', message = '') => (ok ? { ok: true } : { ok: false, reason, message })

export function createHostBridge() {
  const getters = new Map()
  const listeners = new Set()
  let version = 0
  const notify = () => { version += 1; for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } }

  const service = name => {
    const get = getters.get(name)
    if (get === undefined) return undefined
    try { return get() ?? undefined } catch { return undefined }
  }

  return {
    /** Register / replace how a host service is read (called from ctx.inject's callback). */
    provide(name, getter) { getters.set(String(name), getter); notify() },
    /** Forget a service (called when the host disposes it). */
    withdraw(name) { if (getters.delete(String(name))) notify() },
    has: name => service(name) !== undefined,
    /** The live host service object, or undefined. Used for the page's OWN panel switching (ctx.layout.selectPanel), which is not an inventory capability. */
    get: name => service(name),
    /** Monotonic counter for useSyncExternalStore-style consumers. */
    version: () => version,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },

    /** Can this inventory entry be opened right now? { available, reason } */
    availability(entryId) {
      const entry = entryById(entryId)
      if (entry === undefined || entry.bridge === undefined) return { available: false, reason: 'This entry has no bridge: it is reached in the host itself.' }
      const target = service(entry.bridge.service)
      if (target === undefined || typeof target[entry.bridge.method] !== 'function') {
        return { available: false, reason: `The host service "${entry.bridge.service}" is not available in this runtime, so this cannot be opened from here. Use the host sidebar.` }
      }
      return { available: true, reason: '' }
    },

    /** Open a bridged entry. Never throws: a host that refuses (for example an unregistered panel) is reported, not swallowed. */
    run(entryId) {
      const entry = entryById(entryId)
      if (entry === undefined || entry.bridge === undefined) return result(false, 'unknown_action', `"${entryId}" has no bridge`)
      const target = service(entry.bridge.service)
      if (target === undefined || typeof target[entry.bridge.method] !== 'function') {
        return result(false, 'unavailable', `The host service "${entry.bridge.service}" is not available in this runtime`)
      }
      try {
        target[entry.bridge.method](...entry.bridge.args)
        return result(true)
      } catch (error) {
        return result(false, 'failed', error instanceof Error ? error.message : String(error))
      }
    },
  }
}

/** The services a bridge may read, and nothing else. Anything outside this list is refused at wiring time. */
export const BRIDGE_SERVICES = Object.freeze([...new Set(HOST_CAPABILITIES.filter(entry => entry.bridge !== undefined).map(entry => entry.bridge.service))])

/**
 * Wire a bridge to a Cordis context the way the host's own More menu does (optional, per service):
 *   ctx.inject([name], scope => { ...; return () => ... })  then  ctx.get(name)?.method()
 * Returns a disposer. A context without `inject` simply leaves the bridge empty (controls stay disabled with their reason).
 * `services` defaults to the inventory's services; the Session composition wires its own, larger list into its OWN bridge (session-runtime.js).
 */
export function wireHostBridge(ctx, bridge, services = BRIDGE_SERVICES) {
  const disposers = []
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.inject !== 'function') return () => {}
  for (const name of services) {
    try {
      const dispose = ctx.inject([name], () => {
        bridge.provide(name, () => (typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]))
        return () => { bridge.withdraw(name) }
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch { /* the service name is unknown to this host: the control stays disabled */ }
  }
  return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } } }
}

/** The one bridge instance the panel reads. The generated entry wires it; components reach it through this accessor. */
let shared = createHostBridge()
export const hostBridge = () => shared
/** Test seam: replace the shared bridge. */
export function setHostBridge(next) { shared = next }
