/* The host-facing half of the Session composition (?hmNav=session): everything that talks to DSH host SERVICES, with every outside thing INJECTED (the bridge that
   hands out services, storage, timers, the document) so the whole sequence is testable in plain Node with fakes. No React here (session-views.js) and no
   decisions that can be pure (session-mode.js).

   Every host call below was exercised by the spike (docs/HOST-NATIVE-COMPOSITION.md, "Session composition"); the one thing the host does NOT offer is a public call
   that selects a Conversation view from outside, so selection goes through (1) the persisted preference BEFORE the Session first binds in a page load, (2) the host's
   own `openView` that a mounted view receives, (3) as a labelled last resort, a click on the tab itself. */

import {
  HM_DRAWER_TABS, HM_INSPECTOR_KIND, HM_SESSION_BLOCK_REASON, HM_SESSION_ID_KEY, HM_SESSION_TITLE, HM_SESSION_VIEWS,
  hmCreateArguments, hmMergeViewPreference, hmPlanDedicatedSession, hmStoredView, hmViewForPanel, hmViewPreferenceKey,
} from './session-mode.js'

const noop = () => {}

/** Run `start` once every named service is present, undo it when one goes away. Returns a disposer. The bridge is host-bridge.js's, wired for the session services. */
export function hmWhenServices(bridge, names, start) {
  let stop = null
  const check = () => {
    const ready = names.every(name => bridge.has(name))
    if (ready && stop === null) {
      const out = start()
      stop = typeof out === 'function' ? out : noop
    } else if (!ready && stop !== null) {
      const undo = stop
      stop = null
      undo()
    }
  }
  const off = bridge.subscribe(check)
  check()
  return () => {
    off()
    if (stop !== null) { const undo = stop; stop = null; undo() }
  }
}

const sleep = (timers, ms) => new Promise(resolve => { timers.setTimeout(resolve, ms) })

export function createSessionRuntime({ bridge, storage, requests, timers, doc = null, pollMs = 100, pollTries = 40 }) {
  const service = name => bridge.get(name)
  let inflight = null

  const read = key => { try { return storage?.getItem?.(key) ?? '' } catch { return '' } }
  const write = (key, value) => { try { storage?.setItem?.(key, value); return true } catch { return false } }
  const storedId = () => String(read(HM_SESSION_ID_KEY) ?? '').trim()
  const knownIds = () => {
    try {
      const snapshot = service('sessions')?.list?.getSnapshot?.()
      return Array.isArray(snapshot?.ids) ? [...snapshot.ids] : null
    } catch { return null }
  }

  /** Put the preferred view into the host's persisted state for the Session. Effective only if the Session has not bound yet in this page load. */
  function preferView(sessionId, viewId) {
    const key = hmViewPreferenceKey(sessionId)
    return write(key, hmMergeViewPreference(read(key), viewId))
  }

  /** Disable the composer (the host shows our reason in its place). Client memory only: re-applied on every page load. */
  function block(sessionId) {
    try { service('conversation')?.blocks?.set?.(sessionId, { reason: HM_SESSION_BLOCK_REASON }); return true } catch { return false }
  }

  /** Turn the blank Session into an "active" one without a message: the target must be both defined (registerViews) and activated here. Throws inside the host until the Session is bound; so: false. */
  function activate(sessionId, viewId) {
    try { service('uiConversation')?.binding?.(sessionId)?.activate?.(viewId); return service('uiConversation') !== undefined } catch { return false }
  }

  /** Retry `activate` until it works or the budget is spent. Returns a canceller. Bounded: never an open loop. */
  function activateWithRetry(sessionId, viewId, { tries = 60, everyMs = 250 } = {}) {
    let left = tries
    let handle = null
    let done = false
    const attempt = () => {
      handle = null
      if (done) return
      if (activate(sessionId, viewId)) { done = true; return }
      left -= 1
      if (left > 0) handle = timers.setTimeout(attempt, everyMs)
    }
    attempt()
    return () => { done = true; if (handle !== null) timers.clearTimeout(handle) }
  }

  /** Define the six view targets so the host treats them as real activity. `isActive` is per Session only through `activate`, which only this runtime calls for the dedicated one. */
  function registerViews() {
    const registry = service('uiConversation')?.views
    if (registry === undefined || typeof registry.register !== 'function') return noop
    const disposers = []
    for (const view of HM_SESSION_VIEWS) {
      const out = registry.register({
        target: view.id,
        create() {
          const empty = Object.freeze({ hm: true })
          return { empty, replace: () => empty, apply: () => empty }
        },
        isActive: () => true,
      })
      if (typeof out === 'function') disposers.push(out)
    }
    return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } } }
  }

  /** Register the three right-drawer tab kinds (types only; the bodies are slot registrations in main.jsx). Falls back to no guide entry if the host rejects it. */
  function registerDrawerTabs() {
    const tabs = service('sidebarRightTabs')
    if (tabs === undefined || typeof tabs.register !== 'function') return noop
    const disposers = []
    for (const tab of HM_DRAWER_TABS) {
      const base = { id: tab.id, kind: tab.kind, priority: 'extension', title: () => tab.title }
      let out
      try {
        out = tabs.register({ ...base, guide: [{ id: tab.kind, order: tab.order, title: () => tab.title, description: () => tab.description }] })
      } catch {
        try { out = tabs.register(base) } catch { out = undefined }
      }
      if (typeof out === 'function') disposers.push(out)
    }
    return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } } }
  }

  /**
   * The ONE dedicated Session. Single-flight: concurrent callers share one attempt, so two clicks can never create two. A remembered id is kept only while the
   * host's list still holds it; a list that cannot be read is waited for, never guessed.
   */
  function ensureSession() {
    if (inflight !== null) return inflight
    inflight = (async () => {
      for (let attempt = 0; attempt <= pollTries; attempt += 1) {
        const plan = hmPlanDedicatedSession({ storedId: storedId(), knownIds: knownIds() })
        if (plan.action === 'use') return plan.id
        if (plan.action === 'create') return create()
        if (attempt < pollTries) await sleep(timers, pollMs)
      }
      // the list never became readable, or it is readable but empty: an empty list means "no Session at all", so one is created; an unreadable one is an error
      if (Array.isArray(knownIds())) return create()
      throw new Error('The host session list is not available, so the HeyMogul session could not be found or created.')
    })().finally(() => { inflight = null })
    return inflight
  }

  async function create() {
    const sessions = service('sessions')
    if (sessions === undefined || typeof sessions.create !== 'function') throw new Error('The host session service is not available.')
    const workspaces = service('workspaces')?.list?.getSnapshot?.()?.items
    const id = await sessions.create(hmCreateArguments(workspaces))
    write(HM_SESSION_ID_KEY, String(id))
    // best effort: the host still lists a never-prompted Session as "New Session", but the header title and the document title follow
    try { await service('sessions')?.binding?.(id)?.session?.rename?.(HM_SESSION_TITLE) } catch { /* the title is cosmetic */ }
    return String(id)
  }

  function isDedicated(sessionId) {
    const id = storedId()
    return id !== '' && id === sessionId
  }

  /** The tab that is on screen for the host Conversation, by its text, taken as the LAST one with that label (our "Chat" follows the host's own "Chat" tab). */
  function findTab(label) {
    if (doc === null || typeof doc.querySelectorAll !== 'function') return null
    const tabs = [...doc.querySelectorAll('[data-conversation-tabs] [role="tab"]')]
    const matching = tabs.filter(tab => String(tab.textContent ?? '').trim() === label)
    return matching.length === 0 ? null : matching[matching.length - 1]
  }

  /** Last resort when none of our views is mounted to take the request (the host is on its Chat or Trajectory tab): click the tab. Bounded; stops when the request was taken. */
  function clickTabFallback(viewId, { tries = 30, everyMs = 150 } = {}) {
    const view = HM_SESSION_VIEWS.find(entry => entry.id === viewId)
    if (view === undefined) return noop
    let left = tries
    let handle = null
    let done = false
    const attempt = () => {
      handle = null
      if (done) return
      if (requests.peek() !== viewId) { done = true; return }
      const tab = findTab(view.label)
      if (tab !== null) {
        if (tab.getAttribute?.('aria-selected') === 'true') { requests.clear(); done = true; return }
        tab.click?.()
        requests.clear()
        done = true
        return
      }
      left -= 1
      if (left > 0) handle = timers.setTimeout(attempt, everyMs)
    }
    handle = timers.setTimeout(attempt, everyMs)
    return () => { done = true; if (handle !== null) timers.clearTimeout(handle) }
  }

  /**
   * Open a destination: find or create THE Session, make sure it is active and inert, leave the request for the view, leave the global panel, open the Session.
   * Order mirrors the spike (selectPanel(null) then openSession). Resolves with { sessionId, viewId }.
   */
  async function openDestination(panelId) {
    const view = hmViewForPanel(panelId)
    if (view === undefined) throw new Error(`"${panelId}" is not a HeyMogul destination`)
    const sessionId = await ensureSession()
    block(sessionId)
    preferView(sessionId, view.id)
    requests.request(view.id)
    try { service('layout')?.selectPanel?.(null) } catch { /* no panel was selected */ }
    const ui = service('uiWorkspace')
    if (ui === undefined || typeof ui.openSession !== 'function') throw new Error('The host workspace navigation is not available.')
    ui.openSession(sessionId)
    activateWithRetry(sessionId, view.id)
    clickTabFallback(view.id)
    return { sessionId, viewId: view.id }
  }

  /** Page-load work: keep the composer inert and the views active for the remembered Session. Bounded retries; creates nothing. */
  function reactivate() {
    const id = storedId()
    if (id === '') return noop
    block(id)
    const preferred = hmStoredView(read(hmViewPreferenceKey(id))) || HM_SESSION_VIEWS[0].id
    return activateWithRetry(id, preferred)
  }

  /** Open the right drawer on the Inspector. The host throws when no Session is on screen; that is returned, not hidden. */
  function openWorkbench() {
    try { service('sidebarRight')?.openTab?.(HM_INSPECTOR_KIND); return { ok: service('sidebarRight') !== undefined } } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  return { storedId, isDedicated, ensureSession, openDestination, preferView, block, activate, activateWithRetry, registerViews, registerDrawerTabs, reactivate, openWorkbench, clickTabFallback, findTab }
}

/** What the Inspector body reads from the outside world: the address and the board state. Injected so the body stays a plain component. */
export function createSessionEnv({ win, storage, fetchImpl }) {
  return {
    getHash: () => { try { return String(win.location.hash) } catch { return '' } },
    onHash(listener) {
      try { win.addEventListener('hashchange', listener) } catch { return noop }
      return () => { try { win.removeEventListener('hashchange', listener) } catch { /* gone */ } }
    },
    /** The `tasks` array of /studio-api/state, or a thrown Error with the reason. */
    async fetchTasks(headers) {
      const response = await fetchImpl('/studio-api/state', { credentials: 'same-origin', headers })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json()
      const tasks = payload?.state?.tasks ?? payload?.tasks
      if (!Array.isArray(tasks)) throw new Error('the state has no tasks list')
      return tasks
    },
    storage,
  }
}
