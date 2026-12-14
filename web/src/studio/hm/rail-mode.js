/* RAIL composition of the HeyMogul destinations (opt-in: ?hmNav=rail, remembered like `hm.nav`).

   Owner layout: the HeyMogul navigation is PRIMARY and FAR LEFT as a slim, always-collapsed 64px icon rail; the DSH host sidebar is SECONDARY, to its right, contextual and
   collapsible by the host's own toggle; the centre is the HeyMogul page. The host offers no seat to the left of its sidebar, so the rail is put INSIDE the host's sidebar
   column: the shipped `sidebar` entry's component is swapped for a Wrapper that renders [our rail] + [the ORIGINAL component with the SAME props] (spike:
   dsh-preview-heymogul-20261213/spike/RAIL-RESULT.md, approach A, "works with caveats": it mutates a host-internal registry object).

   This module is the PURE half of that: feature detection (a result type with a REASON), the swap and its undo, the controller that watches for a late sidebar entry and
   falls back, and the theme rule. No React, no window, no host objects: tests import it in plain Node with fakes. The fallback is the NATIVE composition (rows in the host
   sidebar): a host that refuses the swap is never broken, it just shows the host's own rows. Views: rail-views.js / rail-flyout.js. Model: rail-model.js. */

export const RAIL_MODE = 'rail'
/** The website's rail width (GlobalRail: `w-[64px]`). */
export const RAIL_WIDTH = 64
/** Below this viewport width the rail becomes a fixed bottom bar and the host sidebar is its own drawer (untouched). */
export const RAIL_PHONE_BELOW = 768
/** Marker on OUR wrapper component, so a second install (or a re-run of apply) finds it and does nothing. */
export const RAIL_WRAPPER_MARK = '__hmRailWrapper'
export const RAIL_ORIGINAL_MARK = '__hmRailOriginal'
/** The host services the rail reads. Layout for panel selection / the sidebar toggle; `uiWorkspace` also starts the Creator session of More → "Create your plugin"; `pluginNavigation`
 *  opens the Plugins list for More → "Plugins" / "Browse other plugins" (the host provides it only while the Plugins page may be used, so it can be absent: the row then says why);
 *  `sessions` / `workspaces` only feed the Chat flyout. */
export const RAIL_SERVICES = Object.freeze(['layout', 'uiWorkspace', 'pluginNavigation', 'sessions', 'workspaces'])
/** How long to wait for the host to register its sidebar before giving up and falling back (the renderer normally waits for the whole roster, so this is a safety net). */
export const RAIL_WAIT_MS = 4000
/** The shipped seat that holds the host's Workspaces / session browser (ui-workspace registers it; the sidebar shell declares it). Clicking Chat swaps THIS region for our Chat panel (rail-column.js). */
export const RAIL_WORKSPACES_SEAT = 'sidebar.workspaces'
/** What the workspace-browser swap is called in a reason / a warning. */
export const RAIL_WORKSPACES_LABEL = 'workspace browser'
/** Same key Studio's own theme setting uses (client.src.js THEME_KEY): the rail follows the person's choice. */
export const RAIL_THEME_KEY = 'dsh-studio:theme'

export const hmIsRailMode = mode => mode === RAIL_MODE

/** The one console line a failed swap produces. */
export const railUnavailableMessage = reason => `[dsh-studio] rail mode unavailable: ${reason}`
/** The one console line a failed workspace-browser swap produces (the hover flyout keeps working; the host column is left alone). */
export const railWorkspacesUnavailableMessage = reason => `[dsh-studio] workspace browser swap unavailable: ${reason}`

const isMarked = entry => entry !== null && typeof entry === 'object' && entry.component !== null && entry.component !== undefined && entry.component[RAIL_WRAPPER_MARK] === true
/** A React component is a function, or an object (memo / forwardRef) carrying `$$typeof` or `render`. */
const looksLikeComponent = value => typeof value === 'function' || (value !== null && typeof value === 'object' && ('$$typeof' in value || typeof value.render === 'function'))
const messageOf = error => (error instanceof Error ? error.message : String(error))

/** Can this entry's `component` be assigned? (frozen / sealed objects and read-only data properties cannot.) */
function entryIsWritable(entry) {
  if (Object.isFrozen(entry)) return false
  const descriptor = Object.getOwnPropertyDescriptor(entry, 'component')
  if (descriptor === undefined) return Object.isExtensible(entry)
  if (typeof descriptor.set === 'function') return true
  if ('get' in descriptor) return false
  return descriptor.writable === true
}

/**
 * Look at the host's slot registry and say whether the swap of ONE seat can be done. Never throws. `seat` is the slot name ('sidebar' by default); `label` names it in a reason.
 *   { state: 'ready',       ok: true,  entry }   a shipped entry that can be swapped
 *   { state: 'installed',   ok: true,  entry }   our wrapper is already on it (idempotent: nothing to do)
 *   { state: 'pending',     ok: false, reason }  the host has registered no entry (yet): wait for it
 *   { state: 'unavailable', ok: false, reason }  the host's shape is not what the swap needs: fall back
 */
export function railDetectSeat(slots, seat = 'sidebar', label = 'sidebar') {
  if (slots === null || slots === undefined || typeof slots.entries !== 'function') {
    return { state: 'unavailable', ok: false, reason: 'the host slots service has no entries() method' }
  }
  let list
  try { list = slots.entries(seat) } catch (error) {
    return { state: 'unavailable', ok: false, reason: `entries("${seat}") threw: ${messageOf(error)}` }
  }
  if (!Array.isArray(list)) return { state: 'unavailable', ok: false, reason: `entries("${seat}") did not return a list` }
  if (list.length === 0) return { state: 'pending', ok: false, reason: `the host has not registered its ${label} yet` }
  const shipped = list.find(entry => entry !== null && typeof entry === 'object' && !isMarked(entry))
  if (shipped === undefined) {
    const ours = list.find(isMarked)
    return ours === undefined
      ? { state: 'unavailable', ok: false, reason: `the ${label} entries are not objects (the host changed their shape)` }
      : { state: 'installed', ok: true, entry: ours }
  }
  if (!looksLikeComponent(shipped.component)) return { state: 'unavailable', ok: false, reason: `the ${label} entry has no component (the host changed its shape)` }
  if (!entryIsWritable(shipped)) return { state: 'unavailable', ok: false, reason: `the ${label} entry is frozen or read-only` }
  return { state: 'ready', ok: true, entry: shipped }
}

/** The shipped `sidebar` entry (the rail itself). */
export const railDetect = slots => railDetectSeat(slots, 'sidebar', 'sidebar')

/** The shipped `sidebar.workspaces` entry (the host's Workspaces / session browser): the pure `detect` of the column swap. */
export const railWorkspacesDetect = slots => railDetectSeat(slots, RAIL_WORKSPACES_SEAT, RAIL_WORKSPACES_LABEL)

/**
 * Swap `entry.component` for `makeWrapper(original)`. The wrapper is marked and remembers the original. Verifies by reading back: an entry that silently ignores the
 * assignment (a setter that drops it) is reported, and the assignment undone. Never throws.
 */
export function railSwap(entry, makeWrapper, label = 'sidebar') {
  const original = entry.component
  let wrapper
  try {
    wrapper = makeWrapper(original)
    wrapper[RAIL_WRAPPER_MARK] = true
    wrapper[RAIL_ORIGINAL_MARK] = original
    entry.component = wrapper
  } catch (error) {
    return { ok: false, reason: `the swap threw: ${messageOf(error)}` }
  }
  if (entry.component !== wrapper) {
    try { entry.component = original } catch { /* nothing to undo */ }
    return { ok: false, reason: `the ${label} entry ignored the new component` }
  }
  return { ok: true, wrapper, original }
}

/** Put the original back, but only if the entry still holds OUR wrapper (never overwrite something the host put there since). */
export function railRestore(entry, wrapper, original) {
  try {
    if (entry.component === wrapper) entry.component = original
    return entry.component === original
  } catch { return false }
}

/**
 * The controller main.jsx runs inside apply(): detect, swap, watch for a late entry, fall back, undo.
 *   status(): 'idle' | 'waiting' | 'installed' | 'unavailable' | 'disposed'
 * `onUnavailable(reason)` is called exactly once (and one console.warn through `warn`); the caller registers the native composition then.
 * `seat` / `label` / `message` retarget it to another seat (the workspace browser): the default is the `sidebar` entry and its own message.
 */
export function railCreateSwap({ slots, makeWrapper, onUnavailable = () => {}, warn = () => {}, timers = null, waitMs = RAIL_WAIT_MS, seat = 'sidebar', label = 'sidebar', message = railUnavailableMessage } = {}) {
  let status = 'idle'
  let reason = ''
  let unsubscribe = null
  let timer = null
  const installs = []
  const listeners = new Set()
  const set = next => { if (status !== next) { status = next; for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } } }
  const stopWatching = () => {
    if (typeof unsubscribe === 'function') { try { unsubscribe() } catch { /* already gone */ } }
    unsubscribe = null
    if (timer !== null && timers !== null) { try { timers.clearTimeout(timer) } catch { /* already fired */ } }
    timer = null
  }
  const fail = why => {
    if (status === 'unavailable' || status === 'disposed') return
    reason = why
    set('unavailable')
    stopWatching()
    try { warn(message(why)) } catch { /* logging must not break the host */ }
    try { onUnavailable(why) } catch { /* the fallback is the caller's concern */ }
  }
  function attempt() {
    if (status === 'unavailable' || status === 'disposed') return status
    const found = railDetectSeat(slots, seat, label)
    if (found.state === 'unavailable') { fail(found.reason); return status }
    if (found.state === 'pending') {
      if (status === 'idle') set('waiting')
      return status
    }
    if (found.state === 'installed') { set('installed'); return status }
    const done = railSwap(found.entry, makeWrapper, label)
    if (!done.ok) { fail(done.reason); return status }
    installs.push({ entry: found.entry, wrapper: done.wrapper, original: done.original })
    set('installed')
    if (timer !== null && timers !== null) { try { timers.clearTimeout(timer) } catch { /* already fired */ } }
    timer = null
    return status
  }
  return {
    start() {
      attempt()
      if (status === 'unavailable' || status === 'disposed') return
      if (typeof slots?.subscribe === 'function') {
        try { unsubscribe = slots.subscribe(seat, attempt) } catch { unsubscribe = null }
      }
      if (status === 'waiting' && timers !== null) {
        timer = timers.setTimeout(() => { timer = null; if (status === 'waiting') fail(`the host did not register its ${label} within ${waitMs} ms`) }, waitMs)
      }
    },
    attempt,
    status: () => status,
    reason: () => reason,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    /** Stop watching and put every original component back. Idempotent. */
    dispose() {
      if (status === 'disposed') return
      stopWatching()
      for (const install of installs.splice(0).reverse()) railRestore(install.entry, install.wrapper, install.original)
      status = 'disposed'
    },
  }
}

/** 'dark' | 'light' for the rail's wrapper (`data-theme`), by the same rule Studio uses: an explicit choice wins, 'system' follows the host's own colours, then the OS. */
export function railThemeFor({ stored = '', host = null, system = false } = {}) {
  if (stored === 'light' || stored === 'dark') return stored
  if (host === 'dark' || host === 'light') return host
  return system === true ? 'dark' : 'light'
}

/** The CSS variable our own pages read to leave room for the fixed phone bar (rail-views.js sets it only while the bar is shown). */
export const RAIL_BAR_VAR = '--hm-rail-bottom-bar'
export const RAIL_BAR_HEIGHT = 56
