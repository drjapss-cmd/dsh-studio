/* The right workbench's address: the five query keys (wb, wbTab, wbThread, wbPanel, wbUrl) a faithful, PURE port of the HeyMogul website's
   `parseWorkbench` / `buildWorkbenchQuery` (rollup-switcher/src/shared/workspace-shell/routes.ts, branch feat/team-dm-panel), moved from react-router's
   search params onto OUR `#hm:` route query. No React, no window, and NO import of routes.js: routes.js imports THIS file (to allow-list the keys on every
   surface and validate their values), so this file must stay a leaf.

   Open / closed and the active tab are in the address, so a link (or a reload) reproduces the panel; the tab LIST lives in workbench-store.js.
   Everything here treats its input as untrusted: unknown values are dropped, never guessed. */

/** Spec 01 §4: the ten tab kinds, in the website's order. */
export const WORKBENCH_TABS = Object.freeze(['start', 'side_chat', 'inspector', 'browser', 'file', 'dashboard', 'app', 'terminal', 'new_page', 'new_slides'])
export const DEFAULT_WORKBENCH_TAB = 'start'
/** The Inspector's four sub-panels (`?wbPanel=`). The website falls back to Browser for a missing or unknown one. */
export const WORKBENCH_PANELS = Object.freeze(['screen', 'browser', 'data', 'files'])
export const DEFAULT_WORKBENCH_PANEL = 'browser'
export const WORKBENCH_QUERY_KEYS = Object.freeze(['wb', 'wbTab', 'wbThread', 'wbPanel', 'wbUrl'])

/** The website's tab labels (RightWorkbench.tsx TAB_LABELS). */
export const WORKBENCH_TAB_LABELS = Object.freeze({
  start: 'Start here', side_chat: 'Side chat', inspector: 'Inspector', browser: 'Browser', file: 'File', dashboard: 'Dashboard', app: 'App',
  terminal: 'Terminal', new_page: 'New page', new_slides: 'New slides',
})

const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/
/** A requested address longer than this is DROPPED, not cut: a truncated URL is a different URL. */
export const WORKBENCH_URL_MAX = 300

/** A valid value for one workbench key, or '' (the value is then dropped). */
export function workbenchCleanValue(key, raw) {
  const value = String(raw ?? '').trim()
  if (value === '') return ''
  switch (key) {
    case 'wb': return value === 'open' ? value : ''
    case 'wbTab': return WORKBENCH_TABS.includes(value) ? value : ''
    case 'wbPanel': return WORKBENCH_PANELS.includes(value) ? value : ''
    case 'wbThread': return THREAD_ID.test(value) ? value : ''
    case 'wbUrl': {
      if (value.length > WORKBENCH_URL_MAX || /[\u0000-\u0020\u007f\\]/.test(value)) return ''
      let parsed
      try { parsed = new URL(value) } catch { return '' }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
      if (parsed.username !== '' || parsed.password !== '') return '' // never carry credentials in an address
      return value
    }
    default: return ''
  }
}

const asObject = input => {
  if (input === null || input === undefined) return {}
  if (typeof input === 'string' || input instanceof URLSearchParams) {
    const out = {}
    for (const [key, value] of new URLSearchParams(typeof input === 'string' ? input.replace(/^\?/, '') : input)) if (out[key] === undefined) out[key] = value
    return out
  }
  return { ...input }
}

/** `{ wb: 'open', wbTab: 'inspector' }` (a route query, a search string or URLSearchParams) -> { open, tab, panel, threadId?, url? }. An unknown or missing tab is the default. */
export function workbenchParse(input) {
  const query = asObject(input)
  const open = workbenchCleanValue('wb', query.wb) === 'open'
  const tab = workbenchCleanValue('wbTab', query.wbTab) || DEFAULT_WORKBENCH_TAB
  const panel = workbenchCleanValue('wbPanel', query.wbPanel) || DEFAULT_WORKBENCH_PANEL
  const threadId = workbenchCleanValue('wbThread', query.wbThread)
  const url = workbenchCleanValue('wbUrl', query.wbUrl)
  return { open, tab, panel, ...(threadId === '' ? {} : { threadId }), ...(url === '' ? {} : { url }) }
}

/** Is the panel open in this address? (The one place "open" is decided.) */
export const workbenchIsOpenIn = input => workbenchParse(input).open

/**
 * The query for a workbench state, KEEPING every unrelated key. state = { open, tab?, threadId?, panel?, url? }.
 *  - open: sets wb=open and the tab (state.tab, else the address's own, else the default); a chat tab names its thread, every other tab drops it, so a stale
 *    person's DM can never ride along with a new tab.
 *  - closed: removes wb, wbTab and wbThread (the tab is remembered by the store, not by a stale flag). Like the website, wbPanel / wbUrl stay.
 *  - panel / url: only when the key is PRESENT in `state`: a valid value sets it, null / '' / an invalid value removes it.
 */
export function workbenchQuery(current, state) {
  const out = asObject(current)
  if (state?.open === true) {
    out.wb = 'open'
    out.wbTab = workbenchCleanValue('wbTab', state.tab) || workbenchCleanValue('wbTab', out.wbTab) || DEFAULT_WORKBENCH_TAB
    const thread = workbenchCleanValue('wbThread', state.threadId)
    if (thread === '') delete out.wbThread
    else out.wbThread = thread
  } else {
    delete out.wb
    delete out.wbTab
    delete out.wbThread
  }
  for (const [stateKey, queryKey] of [['panel', 'wbPanel'], ['url', 'wbUrl']]) {
    if (!Object.prototype.hasOwnProperty.call(state ?? {}, stateKey)) continue
    const value = workbenchCleanValue(queryKey, state[stateKey])
    if (value === '') delete out[queryKey]
    else out[queryKey] = value
  }
  return out
}
