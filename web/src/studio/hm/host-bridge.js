/* Runtime bridge from the Studio panel to the DSH HOST's own navigation services.

   The host owns Plugins, the Plugin Market, Automation tasks and the conversation/sessions UI. The panel never re-implements them; it
   calls the host's PUBLIC client services (ctx.layout, ctx.uiWorkspace, ctx.pluginNavigation), obtained the way the host's own More menu
   obtains them: optionally, through ctx.inject, so a missing service just disables the control. Nothing here talks to the network or to the
   Studio backend, so there is no second plugin store, second login or second permission model.

   Pure and framework-free: the generated plugin entry feeds it service getters, tests feed it fakes. */

import { HOST_CAPABILITIES, entryById } from './host-capabilities.js'
import { railPluginPanels } from './rail-plugin-panels.js'

/** The ONLY host methods the page may invoke with an argument of its own (Apps → Installed: open a bundle's page, select a panel). Anything else is refused: the bridge is navigation, never a lifecycle call. */
export const BRIDGE_CALLS = Object.freeze({ layout: Object.freeze(['selectPanel']), pluginNavigation: Object.freeze(['openList', 'openBundle']) })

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

  const callAvailability = (serviceName, method) => {
    if (!(BRIDGE_CALLS[serviceName] ?? []).includes(method)) return { available: false, reason: `The call "${serviceName}.${method}" is not one the page may make.` }
    const target = service(serviceName)
    if (target === undefined || typeof target[method] !== 'function') return { available: false, reason: `The host service "${serviceName}" is not available in this runtime, so this cannot be opened from here. Use the host sidebar.` }
    return { available: true, reason: '' }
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

    /** Can this allow-listed host call (BRIDGE_CALLS) run right now? { available, reason } */
    callAvailability,

    /** Run an allow-listed host navigation call with arguments (for example pluginNavigation.openBundle(name)). Never throws; a refusal is reported. */
    call(serviceName, method, ...args) {
      const availability = callAvailability(serviceName, method)
      if (!availability.available) return result(false, 'unavailable', availability.reason)
      try {
        service(serviceName)[method](...args)
        return result(true)
      } catch (error) {
        return result(false, 'failed', error instanceof Error ? error.message : String(error))
      }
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

/** The READ-ONLY host registry sources behind Apps → Installed. Each is a facade exposing ONLY the listed read method of a host Remote: there is no way through the bridge to install, remove, enable, disable or update anything. */
export const INSTALLED_SOURCES = Object.freeze({
  pluginInventory: Object.freeze({ inject: Object.freeze(['remote', 'remote.pluginInventory']), namespace: 'pluginInventory', method: 'list', remote: 'pluginInventory/list' }),
  pluginManager: Object.freeze({ inject: Object.freeze(['remote', 'remote.pluginManager']), namespace: 'pluginManager', method: 'listBundles', remote: 'pluginManager/listBundles' }),
})

/** The host's live panel registry (ctx.slots 'sidebar.panellist'): the rows of every host and plugin panel, read only. */
export function hostPanelsFacade(slots) {
  const read = () => {
    const entries = slots !== null && slots !== undefined ? (typeof slots.entries === 'function' ? slots.entries('sidebar.panellist') : typeof slots.entriesOfSlot === 'function' ? slots.entriesOfSlot('sidebar.panellist') : null) : null
    if (entries === null) throw new Error('The host slot registry is not readable')
    return railPluginPanels(entries, { builtinIds: [] })
  }
  return Object.freeze({
    list: () => read(),
    subscribe: listener => (slots !== null && slots !== undefined && typeof slots.subscribe === 'function' ? slots.subscribe('sidebar.panellist', listener) : () => {}),
  })
}

/**
 * Wire the host registry reads Apps → Installed projects: `pluginInventory/list` (live Loader entries), `pluginManager/listBundles` (installed bundles with version / source) and the slot registry's panel rows.
 * The same optional ctx.inject the host's own Plugins pages use (`inject = [..., 'remote', 'remote.pluginInventory', ...]`): a host without a Remote leaves the service absent and the page says so. Returns a disposer.
 */
export function wireInstalledBridge(ctx, bridge, { slots = null } = {}) {
  const disposers = []
  if (slots !== null) { bridge.provide('hostPanels', () => hostPanelsFacade(slots)); disposers.push(() => bridge.withdraw('hostPanels')) }
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.inject !== 'function') return () => { for (const dispose of disposers.splice(0)) dispose() }
  for (const [name, source] of Object.entries(INSTALLED_SOURCES)) {
    try {
      const dispose = ctx.inject([...source.inject], child => {
        bridge.provide(name, () => {
          /* The injected context (the callback's argument) is the one that owns `remote`; the outer context of a plugin that only injects
             `slots` has no `remote` property. A host whose ctx.inject calls back without a child (older harness) falls back to ctx.get. */
          const scope = child !== undefined && child !== null ? child : ctx
          const access = (scope && scope.remote) ?? (typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote)
          const remote = access?.[source.namespace]
          if (remote === undefined || remote === null || typeof remote[source.method] !== 'function') return undefined
          return Object.freeze({ [source.method]: () => remote[source.method]() })
        })
        return () => { bridge.withdraw(name) }
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch { /* this host has no such Remote: the page says the registry is not available */ }
  }
  return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } } }
}
