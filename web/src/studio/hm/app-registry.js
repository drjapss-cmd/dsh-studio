/* APP REGISTRY (P03A): the ONE registration + pinning contract for every app-like destination: the core apps (Command, Chat, Projects, Processes, Team, Apps), the app-like entries
   (Analytics, Drive, Sites, Knowledge, Automation tasks, Plugins) and third-party plugin panels (Plugin Market and any other). The rail holds the PINNED apps, More holds the rest,
   Apps / Plugin Market is where apps are discovered and installed, Settings is where they are configured.

   Rules this module enforces (and tests/p03a-apps-destinations.test.mjs pins):
     - An app contributes routes, panels and actions ONLY. An entry that carries a store of its own (projects, cards, runs, approvals, documents, artifacts, evidence) or a grant
       (permissions, authorize) is REFUSED: no app may introduce a competing canonical store or a way to authorise itself.
     - PINNING IS A NAVIGATION PREFERENCE, NOT AUTHORIZATION. It decides where an app is listed (rail or More) in this browser; it grants no access, permission or data and no function here
       checks or confers any. It is kept in localStorage (a preference, never the server).
     - NONE IS LOST: rail ∪ More is always every registered app (and the two never overlap). Unpinning moves an app to More; a stored pin of an app that is not installed any more is kept
       for when it comes back. Host-owned rows (Plugins, Automation tasks) are registered but not pinnable: they stay in More.

   PURE apart from the injected `storage`; no React, no window. */

import { CORE_RAIL, OVERFLOW_MODULES } from './nav.js'
import { DSH_APP_SLUG, buildPath, toHash } from './routes.js'
import { panelIdForSurface } from './native-panels.js'

export const APP_PREFS_KEY = 'hm.rail.pins'
export const APP_PIN_NOTE = 'Pinning only changes where an app is listed in this browser. It grants no access, permission or data.'
export const APP_CONTRIBUTES = Object.freeze(['routes', 'panels', 'actions'])
const BANNED = ['projects', 'cards', 'runs', 'approvals', 'documents', 'artifacts', 'evidence', 'store', 'stores', 'grants', 'permissions', 'authorize', 'authorization']
const ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/
const mk = entry => Object.freeze({ kind: 'app', owner: 'studio', pinnable: true, pinned: false, ...entry })

/** The registered-at-build apps. Core apps are pinned by default; everything else starts in More. `stub` = the destination is a labelled placeholder (Drive and Knowledge are real pages now; Sites is still a scaffold). */
export const BUILTIN_APPS = Object.freeze([
  ...CORE_RAIL.map(item => mk({ id: item.id, label: item.label, iconKey: item.iconKey, hint: item.hint, kind: 'core', surface: item.surface, pinned: true })),
  mk({ id: 'analytics', label: 'Analytics', iconKey: 'ChartColumn', hint: 'Insights: cycle time, rework, team load, AI cost (all projects)', surface: 'app-page', params: Object.freeze({ appSlug: DSH_APP_SLUG, page: 'insights' }) }),
  mk({ id: 'drive', label: 'Drive', iconKey: 'HardDrive', hint: 'Canonical artifact library. Local records only, no external Drive', surface: 'drive' }),
  ...OVERFLOW_MODULES.filter(entry => entry.id !== 'automation').map(entry => mk({ id: entry.id, label: entry.label, iconKey: entry.iconKey, hint: entry.desc, stub: entry.id === 'sites', surface: entry.surface })),
  mk({ id: 'automation', label: 'Automation tasks', iconKey: 'Clock', hint: 'The host\'s scheduled messages', owner: 'host', host: 'automation-tasks', pinnable: false }),
  mk({ id: 'plugins', label: 'Plugins', iconKey: 'Puzzle', hint: 'The host\'s Plugins page', owner: 'host', host: 'plugins', pinnable: false }),
])

/** '' when `app` may be registered, else why not. */
export function appValidate(app) {
  if (app === null || typeof app !== 'object') return 'an app is an object'
  if (!ID.test(String(app.id ?? ''))) return 'the id is not valid'
  if (typeof app.label !== 'string' || app.label.trim() === '') return 'an app needs a label'
  const banned = Object.keys(app).find(key => BANNED.includes(key.toLowerCase()))
  if (banned !== undefined) return `an app may not carry "${banned}": it contributes routes, panels and actions only`
  if (['surface', 'panelId', 'host'].filter(key => app[key] !== undefined && app[key] !== '').length !== 1) return 'an app opens exactly one of a route (surface), a host panel (panelId) or a host entry (host)'
  if (app.contributes !== undefined && !(Array.isArray(app.contributes) && app.contributes.every(item => APP_CONTRIBUTES.includes(item)))) return 'contributes may only list routes, panels and actions'
  return ''
}

/** Where opening an app goes: `path` (a route app), `panelId` (the host panel to show) and `href` (a real link for a rail anchor). A host-entry app has neither (More runs it). */
export function appTarget(app, scope) {
  if (app.surface !== undefined) {
    const path = buildPath({ workspaceId: scope.workspaceId, locationId: scope.locationId, surfaceId: app.surface, params: app.params ?? {} })
    return { path, panelId: panelIdForSurface(app.surface), href: toHash(path) }
  }
  return { path: '', panelId: app.panelId ?? '', href: app.panelId === undefined ? '' : `#${app.panelId}` }
}

/** Does this parsed route show the app's own destination? (a route app only; `params` such as the DSH Delivery page must match.) */
export const appShows = (app, route) => route?.ok === true && app.surface === route.surfaceId && Object.entries(app.params ?? {}).every(([key, value]) => route.params?.[key] === value)

/** A fresh registry over `storage` (a Storage or null). `getSnapshot()` is the SAME object until something changes: { apps, rail, more }. */
export function createAppRegistry({ storage = null, key = APP_PREFS_KEY } = {}) {
  const extra = new Map()
  let prefs = {}
  try {
    const raw = JSON.parse(storage?.getItem?.(key) ?? '{}')
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) for (const [id, value] of Object.entries(raw)) if (typeof value === 'boolean' && ID.test(id)) prefs[id] = value
  } catch { prefs = {} }
  const subscribers = new Set()
  let snap = null
  const all = () => [...BUILTIN_APPS, ...extra.values()]
  const pinned = app => app.pinnable === true && (prefs[app.id] ?? app.pinned) === true
  const emit = () => { snap = null; for (const listener of [...subscribers]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } }
  const set = (id, value) => {
    const app = all().find(entry => entry.id === id)
    if (app === undefined) return { ok: false, reason: 'unknown app' }
    if (app.pinnable !== true) return { ok: false, reason: `${app.label} is a host entry and stays in More` }
    if (pinned(app) !== value) {
      prefs = { ...prefs, [id]: value }
      try { storage?.setItem?.(key, JSON.stringify(prefs)) } catch { /* a preference: losing it costs nothing */ }
      emit()
    }
    return { ok: true, reason: '' }
  }
  const registry = {
    getSnapshot() {
      if (snap === null) { const apps = all(); snap = Object.freeze({ apps, rail: apps.filter(pinned), more: apps.filter(app => !pinned(app)) }) }
      return snap
    },
    subscribe(listener) { subscribers.add(listener); return () => { subscribers.delete(listener) } },
    get: id => all().find(app => app.id === id),
    isPinned: id => { const app = all().find(entry => entry.id === id); return app !== undefined && pinned(app) },
    pin: id => set(id, true),
    unpin: id => set(id, false),
    /** A third-party / plugin app. Built-in ids cannot be replaced; `kind` and `owner` are fixed to plugin (a plugin cannot call itself core). */
    register(app) {
      const why = appValidate(app)
      if (why !== '') return { ok: false, reason: why }
      if (BUILTIN_APPS.some(entry => entry.id === app.id)) return { ok: false, reason: 'a core or built-in app cannot be replaced' }
      extra.set(app.id, Object.freeze({ pinnable: true, pinned: false, ...app, kind: 'plugin', owner: 'plugin' }))
      emit()
      return { ok: true, reason: '' }
    },
    unregister(id) { if (extra.delete(id)) emit() },
    /** Make the plugin panels the host lists ("Plugin Market", ...) the registered plugin apps: the same contract, nothing copied. Emits only on a real change. */
    syncPanels(panels) {
      const next = (Array.isArray(panels) ? panels : []).filter(panel => panel !== null && typeof panel === 'object' && typeof panel.id === 'string' && panel.id !== '')
        .map(panel => ({ id: `panel:${panel.id}`, label: typeof panel.label === 'string' && panel.label !== '' ? panel.label : panel.id, iconKey: typeof panel.iconKey === 'string' && panel.iconKey !== '' ? panel.iconKey : 'Puzzle', panelId: panel.id }))
      const was = [...extra.values()].filter(app => app.panelId !== undefined)
      if (JSON.stringify(was.map(app => [app.id, app.label])) === JSON.stringify(next.map(app => [app.id, app.label]))) return
      for (const app of was) extra.delete(app.id)
      for (const app of next) if (appValidate(app) === '') extra.set(app.id, Object.freeze({ pinnable: true, pinned: false, ...app, kind: 'plugin', owner: 'plugin' }))
      emit()
    },
  }
  return registry
}

/* THE one registry of this browser: the rail (rail-runtime.js) and Apps → Installed (installed-apps.js) read and write the SAME object, so a pin made on one shows on the other and nothing is kept twice.
   main.jsx creates it with the browser's storage; a page rendered without it (a test, a host that has not wired it yet) gets one with no storage (the pin then lasts for the page only). */
let sharedRegistry = null
export function appRegistryShared(storage = null) {
  if (sharedRegistry === null) sharedRegistry = createAppRegistry({ storage })
  return sharedRegistry
}
/** Test seam: replace the shared registry (null forgets it). */
export function setAppRegistry(next) { sharedRegistry = next }
