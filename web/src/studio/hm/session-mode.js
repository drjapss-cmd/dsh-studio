/* SESSION composition of the HeyMogul destinations (opt-in: ?hmNav=session, remembered like `hm.nav`).

   Why: under a GLOBAL host panel (the `native` composition) the host hides its right drawer and its toggle. Under a SESSION they exist. So in this composition the
   six destinations are `conversation.view` entries (tabs) of ONE dedicated host Session, and the host right drawer (Inspector, Side chat, Start here) sits beside
   the page. Nothing is ever sent to a model, and nothing is ever registered in a seat that has a single occupant (the host `sidebar`, the session header corner,
   `rightbar`, `shell.leading`, `sidebar.workspaces`, `sidebar.brand.*`, `sidebar.settings`).

   This module is the PURE half: ids, storage keys, the plan for finding or creating the one dedicated Session, the request a left row leaves for the view to
   select, and what the Inspector tab shows. No React, no window, no host objects: tests import it in plain Node. The host-facing half is session-runtime.js
   (services) and session-views.js (React components). Evidence for every host behaviour used here: docs/HOST-NATIVE-COMPOSITION.md (spike results). */

import { NATIVE_PANELS } from './native-panels.js'
import { parsePath } from './routes.js'

export const HM_SESSION_MODE = 'session'

/** localStorage key remembering the ONE dedicated Session (so a reload finds it again instead of creating another). */
export const HM_SESSION_ID_KEY = 'hm.session.id'
/** The title the dedicated Session is given (best effort: the host still lists a never-prompted Session as "New Session"). */
export const HM_SESSION_TITLE = 'HeyMogul'
/** Shown in place of the composer's placeholder; the composer is inert for this Session. */
export const HM_SESSION_BLOCK_REASON = 'Demonstration: HeyMogul pages. Nothing here is sent to a model.'

/** The host persists each Session's Conversation state (draft + selected view) under this key + `.<sessionId>`. */
export const HM_CONVERSATION_STORE_KEY = 'dsh.conversation'
export const hmViewPreferenceKey = sessionId => `${HM_CONVERSATION_STORE_KEY}.${sessionId}`

export const HM_VIEW_PREFIX = 'hmv-'
export const HM_VIEW_ORDER_BASE = 100

/** One `conversation.view` per destination, derived from NATIVE_PANELS so the two lists cannot drift. The tab label is the destination's own label. */
export const HM_SESSION_VIEWS = Object.freeze(NATIVE_PANELS.map((panel, index) => Object.freeze({
  id: `${HM_VIEW_PREFIX}${panel.rail}`,
  panelId: panel.id,
  rail: panel.rail,
  label: panel.label,
  order: HM_VIEW_ORDER_BASE + index,
})))

export const hmViewIdForPanel = panelId => HM_SESSION_VIEWS.find(view => view.panelId === panelId)?.id ?? ''
export const hmPanelIdForView = viewId => HM_SESSION_VIEWS.find(view => view.id === viewId)?.panelId ?? ''
export const hmViewForPanel = panelId => HM_SESSION_VIEWS.find(view => view.panelId === panelId)

/** The host services this composition reads, wired optionally (a host that lacks one leaves that behaviour off; nothing else changes). */
export const HM_SESSION_SERVICES = Object.freeze(['layout', 'uiWorkspace', 'sessions', 'workspaces', 'uiConversation', 'conversation', 'sidebarRight', 'sidebarRightTabs'])

/** The three right-drawer tab kinds. `id` is the registration id (also the key of the body), `kind` is what `openTab` names. */
export const HM_DRAWER_TABS = Object.freeze([
  Object.freeze({ id: 'dsh-studio/hm-inspector', kind: 'hmInspector', title: 'Inspector', order: 10, description: 'The card that is open in the page: id and title.' }),
  Object.freeze({ id: 'dsh-studio/hm-side-chat', kind: 'hmSideChat', title: 'Side chat', order: 20, description: 'Placeholder. Not connected to a model.' }),
  Object.freeze({ id: 'dsh-studio/hm-start-here', kind: 'hmStartHere', title: 'Start here', order: 30, description: 'Placeholder. Not connected to a model.' }),
])
export const HM_INSPECTOR_KIND = 'hmInspector'
export const HM_PLACEHOLDER_NOTE = 'Phase 1 skeleton. Not connected to a model.'

/** Does the Session mode apply? Only for the exact opt-in value. */
export const hmIsSessionMode = mode => mode === HM_SESSION_MODE

/**
 * Merge a preferred view into the host's persisted Conversation state for a Session WITHOUT touching anything else in it (the draft lives there too).
 * The host only re-reads this when a Session FIRST binds in a page load; so it is the reliable way to land on a view after a reload, not a way to switch views.
 * Returns the JSON text to store; unreadable or non-object input is replaced by `{ view }`.
 */
export function hmMergeViewPreference(raw, viewId) {
  let current = {}
  try {
    const parsed = JSON.parse(typeof raw === 'string' && raw !== '' ? raw : '{}')
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed
  } catch { current = {} }
  return JSON.stringify({ ...current, view: viewId })
}

/** Which of OUR views is the stored preference of a Session (or ''). */
export function hmStoredView(raw) {
  try {
    const parsed = JSON.parse(typeof raw === 'string' && raw !== '' ? raw : '{}')
    const view = parsed?.view
    return typeof view === 'string' && HM_SESSION_VIEWS.some(entry => entry.id === view) ? view : ''
  } catch { return '' }
}

/**
 * What to do about the ONE dedicated Session. There is never more than one:
 *   use    the remembered id is in the host's session list;
 *   create nothing remembered, or the remembered one is gone (the list IS known and does not hold it);
 *   wait   creation is in flight, or the host's list is not readable yet (never create on a guess).
 * `knownIds` is the array of the host's session ids, or null / undefined while it is unreadable. An EMPTY list is treated as "not loaded yet", because a host
 * always has at least its first blank Session once loaded.
 */
export function hmPlanDedicatedSession({ storedId = '', knownIds = null, creating = false } = {}) {
  if (creating === true) return { action: 'wait', reason: 'creation is already in flight' }
  const id = typeof storedId === 'string' ? storedId.trim() : ''
  if (!Array.isArray(knownIds) || knownIds.length === 0) {
    return { action: 'wait', reason: 'the host session list is not readable yet' }
  }
  if (id !== '' && knownIds.includes(id)) return { action: 'use', id }
  return { action: 'create' }
}

/** Which workspace the dedicated Session is created in: the first one the host lists, else a bare create (the host picks its default). */
export function hmCreateArguments(workspaces) {
  const first = Array.isArray(workspaces) ? workspaces.find(item => typeof item?.workspaceId === 'string' && item.workspaceId !== '') : undefined
  return first === undefined ? {} : { workspaceId: first.workspaceId }
}

/**
 * A left-row click leaves a request ("show this view"); the view that is on screen (or the one that mounts next) takes it and calls the host's own `openView`.
 * The host offers no public call to select a view from outside, so this is the clean path; the DOM tab click in session-runtime.js is the labelled fallback.
 * Requests expire so a stale one never hijacks a later visit. Pure: the clock is injected.
 */
export function createHmViewRequests({ now = () => Date.now(), ttlMs = 8000 } = {}) {
  let pending = null
  const listeners = new Set()
  const fire = () => { for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } }
  return {
    request(viewId) {
      if (!HM_SESSION_VIEWS.some(view => view.id === viewId)) return false
      pending = { viewId, at: now() }
      fire()
      return true
    },
    /** The wanted view, or '' (nothing pending or expired). Does not consume. */
    peek() {
      if (pending === null) return ''
      if (now() - pending.at > ttlMs) { pending = null; return '' }
      return pending.viewId
    },
    /** Mark it taken (the view that is showing is the wanted one, or the host was told to switch). */
    clear() { pending = null },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

/** Does the host's current Conversation show something that is NOT one of our views while a request is pending? Then the DOM fallback has to click a tab. */
export const hmNeedsTabClick = ({ pending, shown }) => pending !== '' && pending !== shown

/** The headers Studio's own api() sends that matter for a read: the session token if there is one (the cookie is sent by the browser anyway). */
export const HM_STUDIO_SESSION_KEY = 'dsh-studio:session'
export function hmStudioHeaders(storage) {
  let token = ''
  try { token = String(storage?.getItem?.(HM_STUDIO_SESSION_KEY) ?? '').trim() } catch { token = '' }
  return token === '' ? {} : { 'x-studio-session': token }
}

/** The card id in `#hm:/…?workItem=<id>`, or ''. Only a valid HeyMogul route counts; anything else is "no card open". */
export function hmWorkItemFromHash(hash) {
  const route = parsePath(hash)
  if (route.ok !== true) return ''
  return typeof route.query?.workItem === 'string' ? route.query.workItem : ''
}

/**
 * What the Inspector tab shows. `tasks` is the `tasks` array of `/studio-api/state` (or null while it has not been read).
 *   none     no card is open in the page
 *   loading  a card id is in the address but the state has not arrived
 *   found    the card exists: id, code and title
 *   missing  the id is not a card in the state (a fixture id, or a card that was removed): said so, never invented
 *   error    the state could not be read
 */
export function hmInspectorModel({ workItem = '', tasks = null, failed = '' } = {}) {
  const id = typeof workItem === 'string' ? workItem.trim() : ''
  if (id === '') return { state: 'none', title: 'No card is open', detail: 'Open a card on a project Board; its id and title appear here.' }
  if (failed !== '') return { state: 'error', id, title: 'The board state could not be read', detail: String(failed) }
  if (!Array.isArray(tasks)) return { state: 'loading', id, title: 'Reading the board state…', detail: '' }
  const task = tasks.find(item => item?.id === id || item?.code === id)
  if (task === undefined) return { state: 'missing', id, title: 'Not a card in the board state', detail: `"${id}" is in the address but /studio-api/state has no card with that id or code (it may be a demonstration fixture).` }
  return { state: 'found', id: String(task.id ?? id), code: String(task.code ?? ''), title: String(task.title ?? ''), status: String(task.status ?? ''), detail: '' }
}

/** Short, honest text for the placeholders. */
export const hmPlaceholderModel = kind => {
  const tab = HM_DRAWER_TABS.find(entry => entry.kind === kind)
  return { title: tab?.title ?? 'Placeholder', note: HM_PLACEHOLDER_NOTE }
}

