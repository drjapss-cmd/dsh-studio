/* The rail's hover flyout and the pinned Apps panel, ported from the website's RailPeekFlyout (Apps menu, Chat menu): same container classes (`w-[280px]`,
   `rounded-xl border … shadow-xl`), section labels, rows and the Sessions | Roster switch; every lit colour has a `dark:` partner.

   Chat panel, owner spec v2 (2026-12-13): the Sessions | Roster switch is FIRST, directly under it a search box that really filters the rows already listed
   (sessions by title, people / agents and channels by name), with a "+ compose" menu beside it (New chat, Agent, Add section, Add channel, Channel coordination,
   Templates, Import). The Sessions tab is Inbox (Approvals, Starred, @Mentions, Assigned to me), DMs and Channels; the Roster tab is people then agents. The
   interaction state (query, the selected Inbox row, the open menu, stars) lives in the panel component so the production flyout is a REAL filter; the content
   builders are plain functions of `h` so a server render (no React client) still draws the same structure. Data comes from rail-model.js: real host sessions /
   workspaces when there are some, truthful empty states when there are not. Nothing is invented; localStorage holds only the stars (chat-stars.js). */

import { RAIL_FLYOUT_LABELS, RAIL_ROSTER_EMPTY, railAppsActiveTab, railAppsModel, railTabKeyTarget } from './rail-model.js'
import { CHAT_MENU_EMPTY, chatMenuModel } from './chat-menu.js'
import { chatStarStore } from './chat-stars.js'
import { hostBridge } from './host-bridge.js'
import { railBadges } from './fixtures.js'
import { railGlyph } from './rail-icons.js'
import { railPlainClick } from './rail-views.js'
import { toHash } from './routes.js'
import { pinStore } from './pin-store.js'
import { peekStore } from './peek-store.js'
import { client } from '../context.js'

const cx = (...parts) => parts.filter(Boolean).join(' ')
const RESET = 'm-0 appearance-none border-0 bg-transparent p-0 [font-family:inherit] cursor-pointer text-left no-underline'
const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:focus-visible:ring-indigo-400'
/* A <button> keeps the browser's padding / border / background unless stated; NO `bg-transparent` and NO `text-left` here (the tab states its own). */
const TAB_RESET = 'm-0 appearance-none border-0 p-0 [font-family:inherit] cursor-pointer no-underline'
const SECTION = 'mt-3 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400'
/* `no-underline`: a Views / Apps row is an <a>, and Studio's reset leaves the browser's underline on it (seen in the preview: every row underlined). */
const ROW = 'block w-full rounded-md px-2 py-1.5 text-xs font-medium text-slate-700 no-underline hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
/* Same as ROW without a display utility, for a row that lays its own children out (Inbox / channel rows). */
const ROW_BASE = 'w-full rounded-md px-2 py-1.5 text-xs font-medium text-slate-700 no-underline hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
const MUTED = 'px-2 py-1 text-[11px] text-slate-500 dark:text-slate-400'
const CHAT_NO_HOST_START = 'The host does not expose its session starter in this preview.'
const CHAT_STAR_MEMORY = 'Stars are kept in memory for this tab: localStorage is unavailable.'

/** Apps menu: Search, Views, Categories (the website's AppPeek). `onOpen(path, event)` navigates; `onQuery` filters. */
export function railAppsContent(h, { model, query = '', onQuery = () => {}, onOpen = () => {} }) {
  const link = (entry, testId, selected) => h('li', { key: `${testId}-${entry.id}` }, h('a', {
    href: toHash(entry.path), 'data-testid': testId, 'aria-current': selected ? 'page' : undefined, onClick: event => onOpen(entry.path, event), className: cx(ROW, RING, selected && 'bg-slate-900 font-semibold text-white hover:bg-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-100'),
  }, entry.label))
  return h('div', { 'data-testid': 'rail-peek-apps', className: 'p-3' },
    h('label', { 'data-hm-keep': '', className: 'flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400' },
      railGlyph(h, 'Search', 'h-3.5 w-3.5'),
      h('input', {
        type: 'search', value: query, placeholder: 'Search apps...', 'aria-label': 'Search apps', autoFocus: false, 'data-hm-keep': '', onChange: event => onQuery(event.target.value),
        className: 'min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500 [font-family:inherit]',
      })),
    model.views.length > 0 ? h('p', { className: SECTION }, 'Views') : null,
    model.views.length > 0 ? h('ul', { className: 'm-0 mt-1 list-none space-y-0.5 p-0' }, ...model.views.map(view => link(view, `peek-view-${view.id}`, view.selected === true))) : null,
    model.apps.length > 0 ? h('p', { className: SECTION }, 'Apps') : null,
    model.apps.length > 0 ? h('ul', { className: 'm-0 mt-1 list-none space-y-0.5 p-0' }, ...model.apps.map(app => link(app, `peek-app-${app.id}`, false))) : null,
    h('p', { className: SECTION }, 'Categories'),
    h('ul', { className: 'm-0 mt-1 list-none space-y-0.5 p-0' }, ...model.categories.map(category => h('li', { key: category.id },
      h('span', { 'data-testid': `peek-category-${category.id}`, className: cx(ROW, category.selected && 'bg-slate-900 font-semibold text-white dark:bg-slate-100 dark:text-slate-900') }, category.label)))),
    h('p', { 'data-hm-apps-stub': '', className: cx(MUTED, 'mt-1') }, h('strong', null, model.stub), ` · ${model.stubNote}`),
    model.empty !== '' ? h('p', { role: 'status', className: MUTED }, model.empty) : null)
}

/* ── the Chat panel: state, model, actions ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The Studio client's React (the host's single instance), or null when there is none (a server render / a bare test): then the static structure is drawn. */
function chatReact() {
  try {
    const { React } = client()
    return React !== null && React !== undefined && typeof React.useState === 'function' ? React : null
  } catch { return null }
}

/** Re-run the PURE model with the panel's own state (query / stars / selected Inbox row) on top of the plain input rail-model.js passed through. */
function chatPanelModel(model, { query = '', starred = [], inbox = '' } = {}) {
  if (model === null || model === undefined || typeof model !== 'object') return chatMenuModel({})
  if (model.inputs === null || model.inputs === undefined || typeof model.inputs !== 'object') return model
  // The rail's Inbox count is the real "needs you" count the rail itself draws (railBadges); an explicit count from the caller still wins.
  const counts = { approvals: railBadges().inbox, ...(model.inputs.counts !== null && typeof model.inputs.counts === 'object' ? model.inputs.counts : {}) }
  const rebuilt = chatMenuModel({ ...model.inputs, query, starred, inbox, counts })
  // The Roster tab's empty line is the host's own sentence (the same override rail-model.js applies): no agent roster is connected here.
  if (model.inputs.tab === 'roster' && rebuilt.empty !== null && rebuilt.empty.reason === CHAT_MENU_EMPTY.roster) rebuilt.empty = { reason: RAIL_ROSTER_EMPTY }
  // The unresolved-sessions note is the host reader's, not the pure model's: keep it when the panel re-runs the model.
  if (typeof model.note === 'string' && model.note !== '') rebuilt.note = model.note
  return rebuilt
}

function chatCanStartSessions() {
  try { return typeof hostBridge().get('uiWorkspace')?.startSession === 'function' } catch { return false }
}

/** The reason a compose row cannot run right now: the model's own product reason, plus the host's missing session starter. */
function chatComposeReason(row, canStart) {
  if (row.disabledReason !== '') return row.disabledReason
  if (canStart !== true && (row.id === 'new-chat' || row.id === 'new-agent')) return CHAT_NO_HOST_START
  return ''
}

const chatFailure = error => (error instanceof Error ? error.message : String(error))

/** Run one compose row against the HOST through the shared bridge (the audited `new-session` capability, or `uiWorkspace.startSession` with the current preset). */
function chatRunCompose(rowId, agentPreset) {
  if (rowId === 'new-chat') {
    try {
      const outcome = hostBridge().run('new-session')
      return outcome?.ok === true ? { ok: true, message: '' } : { ok: false, message: outcome?.message || outcome?.reason || 'the host refused without a message' }
    } catch (error) { return { ok: false, message: chatFailure(error) } }
  }
  if (rowId === 'new-agent') {
    if (agentPreset === '') return { ok: false, message: 'no agent preset is available in this panel' }
    try {
      const target = hostBridge().get('uiWorkspace')
      if (target === null || target === undefined || typeof target.startSession !== 'function') return { ok: false, message: CHAT_NO_HOST_START }
      target.startSession(undefined, { agentPreset })
      return { ok: true, message: '' }
    } catch (error) { return { ok: false, message: chatFailure(error) } }
  }
  // Every other row is disabled by the model with its reason: there is no chat backend to run it against.
  return { ok: false, message: 'this row is not connected in this preview' }
}

/**
 * The Chat panel content. In a browser (the Studio client is ready) this is a stateful component, so the search box really filters, the compose menu opens,
 * an Inbox row selects its truthful body and a star is toggled and persisted. Without a client (a server render) the same structure is drawn read-only.
 * `query` / `inbox` are optional initial values (used by tests and a future runtime wiring).
 */
export function railChatContent(h, props = {}) {
  const React = chatReact()
  if (React !== null) return h(RailChatPanel, { ...props, h, React })
  const stars = chatStarStore.get()
  const query = props.query === undefined || props.query === null ? '' : String(props.query)
  const inbox = props.inbox === undefined || props.inbox === null ? '' : String(props.inbox)
  const noop = () => {}
  return chatPanelTree(h, {
    model: chatPanelModel(props.model, { query, starred: stars.ids, inbox }), query, inbox, persisted: stars.persisted,
    canStart: chatCanStartSessions(), composeOpen: false, composeError: '',
    onTab: typeof props.onTab === 'function' ? props.onTab : noop, onAgent: typeof props.onAgent === 'function' ? props.onAgent : noop, onSession: typeof props.onSession === 'function' ? props.onSession : noop,
    onQuery: noop, onClearQuery: noop, onToggleInbox: noop, onStar: noop, onToggleCompose: noop, onCompose: noop,
  })
}

/** The stateful panel: the search query, the selected Inbox row, the open compose menu and the stars are its own state. */
function RailChatPanel({ React, h, model: incoming, query: initialQuery, inbox: initialInbox, composeOpen: initialComposeOpen, onTab, onAgent, onSession }) {
  const [query, setQuery] = React.useState(() => (initialQuery === undefined || initialQuery === null ? '' : String(initialQuery)))
  const [inbox, setInbox] = React.useState(() => (initialInbox === undefined || initialInbox === null ? '' : String(initialInbox)))
  const [composeOpen, setComposeOpen] = React.useState(() => initialComposeOpen === true)
  const [composeError, setComposeError] = React.useState('')
  const stars = React.useSyncExternalStore(chatStarStore.subscribe, chatStarStore.get, chatStarStore.get)
  const starredIds = stars !== null && stars !== undefined && Array.isArray(stars.ids) ? stars.ids : []
  const model = React.useMemo(() => chatPanelModel(incoming, { query, starred: starredIds, inbox }), [incoming, query, starredIds, inbox])
  const canStart = chatCanStartSessions()
  const pickTab = typeof onTab === 'function' ? onTab : () => {}
  const pickAgent = typeof onAgent === 'function' ? onAgent : () => {}
  const pickSession = typeof onSession === 'function' ? onSession : () => {}

  const pickCompose = rowId => {
    const row = model.compose.rows.find(entry => entry.id === rowId)
    if (row === undefined || chatComposeReason(row, canStart) !== '') return
    setComposeError('')
    const outcome = chatRunCompose(rowId, model.agent === null || model.agent === undefined ? '' : model.agent.id)
    if (outcome.ok === true) {
      setComposeOpen(false)
      try { peekStore.dismiss('pick') } catch { /* nothing open to dismiss */ }
      return
    }
    setComposeError(`${row.label} did not work: ${outcome.message}.`)
  }

  return chatPanelTree(h, {
    model, query, inbox,
    persisted: stars !== null && stars !== undefined ? stars.persisted !== false : false,
    canStart, composeOpen, composeError,
    onTab: id => { setComposeOpen(false); pickTab(id) },
    // A Roster row still means "that agent's sessions": selecting one opens the Sessions tab, where its sessions are grouped by workspace (the old behaviour).
    onAgent: id => { pickAgent(id); if (id !== '') pickTab('sessions') },
    onSession: pickSession,
    onQuery: value => setQuery(String(value ?? '')),
    onClearQuery: () => setQuery(''),
    onToggleInbox: id => setInbox(current => (current === id ? '' : id)),
    onStar: id => { try { chatStarStore.toggle(id) } catch { /* storage refused: the store keeps it in memory */ } },
    onToggleCompose: () => { setComposeError(''); setComposeOpen(open => !open) },
    onCompose: pickCompose,
    onSearchKey: event => {
      // Escape clears the filter (and does not close the flyout); an empty box lets the peek store handle Escape as usual.
      if (event.key === 'Escape' && query !== '') { event.preventDefault(); event.stopPropagation(); setQuery('') }
    },
  })
}

/** The panel's markup: tabs FIRST, then the search row with its compose menu, then the sections. Shared by the component and the server render. */
function chatPanelTree(h, {
  model, query = '', persisted = true, canStart = false, composeOpen = false, composeError = '',
  onTab = () => {}, onAgent = () => {}, onSession = () => {}, onQuery = () => {}, onClearQuery = () => {},
  onToggleInbox = () => {}, onStar = () => {}, onToggleCompose = () => {}, onCompose = () => {}, onSearchKey = () => {},
}) {
  const safe = model !== null && model !== undefined && typeof model === 'object' ? model : { tabs: [], search: { query: '', placeholder: '' }, sections: [], compose: { label: 'New', rows: [] }, empty: null, agent: null }
  const tabIds = (safe.tabs ?? []).map(tab => `rail-peek-chat-tab-${tab.id}`)
  const selectedTab = (safe.tabs ?? []).find(tab => tab.selected) ?? (safe.tabs ?? [])[0]
  const onTabKey = event => {
    const list = [...(event.currentTarget?.querySelectorAll?.('[role="tab"]') ?? [])]
    const at = list.indexOf(event.target?.closest?.('[role="tab"]'))
    const next = railTabKeyTarget(event.key, { index: Math.max(0, at), count: list.length })
    if (next === null || at < 0) return
    event.preventDefault()
    list[next]?.focus()
    const target = (safe.tabs ?? [])[next]
    if (target !== undefined && !target.selected) onTab(target.id)
  }
  const tabs = h('div', { role: 'tablist', 'aria-label': 'Chat views', 'aria-orientation': 'horizontal', onKeyDown: onTabKey, className: 'flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800' }, ...(safe.tabs ?? []).map((tab, index) => h('button', {
    key: tab.id, type: 'button', role: 'tab', id: tabIds[index], 'aria-selected': tab.selected, 'aria-controls': 'rail-peek-chat-panel', tabIndex: tab.selected ? 0 : -1,
    'data-hm-keep': '', 'data-testid': `peek-chat-tab-${tab.id}`, onClick: () => onTab(tab.id),
    className: cx(TAB_RESET, RING, 'flex-1 rounded-md px-2 py-1 text-center text-[11px]', tab.selected ? 'bg-white font-semibold text-slate-900 shadow-sm dark:bg-slate-700 dark:text-slate-100' : 'bg-transparent font-normal text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'),
  }, tab.label)))
  const inputClass = 'min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500 [font-family:inherit]'
  const searchRow = h('div', { 'data-testid': 'rail-peek-chat-searchrow', className: 'mt-2 flex items-center gap-1.5' },
    h('label', { 'data-hm-keep': '', className: 'flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400' },
      railGlyph(h, 'Search', 'h-3.5 w-3.5'),
      h('input', {
        type: 'search', value: query, placeholder: safe.search?.placeholder ?? '', 'aria-label': 'Search chat', autoComplete: 'off', autoFocus: false, 'data-hm-keep': '',
        'data-testid': 'rail-peek-chat-search', onChange: event => onQuery(event.target.value), onKeyDown: onSearchKey, className: inputClass,
      }),
      query !== '' ? h('button', { type: 'button', 'data-hm-keep': '', 'data-testid': 'rail-peek-chat-search-clear', 'aria-label': 'Clear search', onClick: onClearQuery, className: cx(RESET, RING, 'flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-xs text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800') }, '×') : null),
    h('button', {
      type: 'button', 'data-hm-keep': '', 'data-testid': 'rail-peek-chat-compose', title: safe.compose?.label ?? 'New', 'aria-label': safe.compose?.label ?? 'New',
      'aria-haspopup': 'menu', 'aria-expanded': composeOpen, 'aria-controls': composeOpen ? 'rail-peek-chat-compose' : undefined,
      onClick: onToggleCompose, className: cx(RESET, RING, 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'),
    }, railGlyph(h, 'Plus', 'h-4 w-4')))
  const composeMenu = composeOpen === true ? h('div', {
    id: 'rail-peek-chat-compose', role: 'menu', 'aria-label': safe.compose?.label ?? 'New', 'data-hm-keep': '', 'data-testid': 'rail-peek-chat-compose-menu',
    className: 'mt-1.5 space-y-0.5 rounded-xl border border-slate-200 bg-white p-1 text-slate-900 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
  },
  h('p', { className: cx(SECTION, 'mt-0 px-2 pt-1') }, safe.compose?.label ?? 'New'),
  ...(safe.compose?.rows ?? []).map(row => {
    const reason = chatComposeReason(row, canStart)
    return h('button', {
      key: row.id, type: 'button', role: 'menuitem', 'data-hm-keep': '', 'data-testid': `peek-compose-${row.id}`, 'aria-disabled': reason !== '' ? 'true' : undefined, onClick: () => onCompose(row.id),
      className: cx(RESET, RING, 'flex min-h-[44px] w-full flex-col items-start justify-center rounded-lg px-2 py-1.5 text-left text-xs font-medium', reason !== '' ? 'cursor-not-allowed text-slate-500 dark:text-slate-400' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'),
    },
    h('span', { className: 'block' }, row.label),
    reason !== '' ? h('span', { 'data-hm-compose-reason': row.id, className: 'block text-[10px] font-normal text-slate-500 dark:text-slate-400' }, reason) : null)
  }),
  composeError !== '' ? h('p', { role: 'alert', 'data-hm-compose-error': '', className: 'm-0 px-2 py-1 text-[10px] leading-snug text-rose-700 dark:text-rose-300' }, composeError) : null) : null

  const sessionRow = entry => h('li', { key: entry.id, className: 'flex items-center gap-1' },
    h('button', { type: 'button', 'data-testid': `peek-session-${entry.id}`, onClick: () => onSession(entry.id), className: cx(RESET, RING, ROW, 'min-w-0 flex-1') },
      h('span', { className: 'block truncate' }, entry.label),
      entry.secondary !== '' ? h('span', { className: 'block truncate text-[10px] font-normal text-slate-500 dark:text-slate-400' }, entry.secondary) : null),
    h('button', {
      type: 'button', 'data-hm-keep': '', 'data-testid': `peek-star-${entry.id}`, 'aria-pressed': entry.starred === true, 'aria-label': `${entry.starred === true ? 'Unstar' : 'Star'} ${entry.label}`,
      onClick: () => onStar(entry.id),
      className: cx(RESET, RING, 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm', entry.starred === true ? 'text-amber-500 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950' : 'text-slate-400 hover:bg-slate-100 dark:text-slate-500 dark:hover:bg-slate-800'),
    }, h('span', { 'aria-hidden': 'true' }, entry.starred === true ? '★' : '☆')))
  const inboxRow = entry => h('li', { key: entry.id },
    h('button', {
      type: 'button', 'data-hm-keep': '', 'data-testid': `peek-chat-inbox-${entry.id}`, 'aria-pressed': entry.selected === true, onClick: () => onToggleInbox(entry.id),
      className: cx(RESET, RING, ROW_BASE, 'flex min-h-[44px] items-center justify-between gap-2', entry.selected === true && 'bg-slate-100 font-semibold dark:bg-slate-800'),
    },
    h('span', { className: 'min-w-0 truncate' }, entry.label),
    entry.badge !== '' ? h('span', { 'data-testid': `peek-chat-inbox-count-${entry.id}`, className: 'shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-200' }, entry.badge) : null))
  const channelRow = entry => h('li', { key: entry.id },
    h('span', { 'data-hm-keep': '', 'data-testid': `peek-channel-${entry.id}`, className: cx(ROW_BASE, 'flex min-h-[44px] items-center gap-2') },
      h('span', { 'aria-hidden': 'true', className: 'text-slate-400 dark:text-slate-500' }, '#'),
      h('span', { className: 'min-w-0 flex-1 truncate' }, entry.label),
      h('span', { className: 'shrink-0 text-[10px] font-normal text-slate-500 dark:text-slate-400' }, 'Not connected in this preview')))
  const agentRow = entry => h('li', { key: entry.id }, h('button', {
    type: 'button', 'data-hm-keep': '', 'aria-pressed': entry.selected, 'data-testid': `peek-agent-${entry.id}`, onClick: () => onAgent(entry.selected ? '' : entry.id),
    className: cx(RESET, RING, 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800', entry.selected && 'bg-slate-100 dark:bg-slate-800'),
  }, h('span', { 'aria-hidden': 'true', className: 'flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[9px] font-bold text-emerald-700 dark:bg-emerald-900 dark:text-emerald-200' }, entry.label.slice(0, 2)),
  h('span', { className: 'min-w-0 flex-1 truncate font-medium' }, entry.label),
  entry.badge !== '' ? h('span', { className: 'shrink-0 text-[10px] text-slate-500 dark:text-slate-400' }, `${entry.badge} session${entry.badge === '1' ? '' : 's'}`) : null))
  const rowNode = entry => {
    if (entry.kind === 'inbox') return inboxRow(entry)
    if (entry.kind === 'session') return sessionRow(entry)
    if (entry.kind === 'channel') return channelRow(entry)
    return agentRow(entry)
  }
  const inboxDetail = section => {
    const selected = section.id === 'inbox' ? section.rows.find(row => row.selected === true) : undefined
    const detail = selected?.detail
    if (detail === undefined) return null
    return h('div', { 'data-testid': 'rail-peek-chat-inbox-detail', 'data-hm-keep': '', role: 'region', 'aria-label': selected.label, className: 'mt-1 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800/50' },
      Array.isArray(detail.rows) && detail.rows.length > 0
        ? h('ul', { className: 'm-0 list-none space-y-0.5 p-0' }, ...detail.rows.map(sessionRow))
        : h('p', { className: 'm-0 px-1 py-0.5 text-[11px] font-normal leading-snug text-slate-600 dark:text-slate-300' }, detail.text ?? ''))
  }
  const sections = (safe.sections ?? []).flatMap(section => [
    h('p', { key: `${section.id}-label`, className: SECTION }, section.label),
    section.rows.length > 0 ? h('ul', { key: section.id, className: 'm-0 mt-1 list-none space-y-0.5 p-0' }, ...section.rows.map(rowNode)) : null,
    section.empty !== undefined && section.empty !== '' ? h('p', { key: `${section.id}-empty`, 'data-hm-section-empty': section.id, className: cx(MUTED, 'm-0 mt-0.5') }, section.empty) : null,
    section.id === 'inbox' ? inboxDetail(section) : null,
    section.id === 'inbox' && persisted === false ? h('p', { key: 'star-memory', 'data-hm-star-note': '', className: cx(MUTED, 'm-0 mt-0.5 text-[10px]') }, CHAT_STAR_MEMORY) : null,
  ])

  return h('div', { 'data-testid': 'rail-peek-chat', className: 'p-3' }, tabs, searchRow, composeMenu,
    h('div', { role: 'tabpanel', id: 'rail-peek-chat-panel', 'aria-labelledby': tabIds[(safe.tabs ?? []).indexOf(selectedTab)] },
      safe.agent !== null && safe.agent !== undefined ? h('p', { className: cx(SECTION, 'flex items-center justify-between') }, h('span', null, `Sessions · ${safe.agent.name}`), h('button', { type: 'button', 'data-hm-keep': '', onClick: () => onAgent(''), className: cx(RESET, RING, 'rounded-md px-1 text-[10px] font-semibold normal-case text-indigo-600 dark:text-indigo-400') }, 'All')) : null,
      ...sections,
      safe.empty !== null && safe.empty !== undefined ? h('p', { role: 'status', 'data-hm-chat-empty': '', className: cx(MUTED, 'mt-3') }, safe.empty.reason) : null,
      safe.note !== undefined && safe.note !== '' ? h('p', { className: MUTED }, safe.note) : null))
}

/**
 * The flyout box (the website's `sidebar-peek-flyout`): fixed at the rail's right edge, its top beside the hovered item (the container computes `top` / `maxHeight` with
 * railFlyoutPlacement and passes `boxRef` to measure the box), above the host sidebar, below dialogs. Entering it holds it (sticky), leaving closes it,
 * a click on an item closes it (an element marked data-hm-keep, such as the search box or a tab, does not).
 */
export function railFlyoutShell(h, { panel, theme, left = 64, top = 8, maxHeight, onEnter, onLeave, onPick, children, boxRef }) {
  return h('div', { 'data-dsh-studio': '', 'data-hm-host-scope': 'flyout', 'data-theme': theme === 'dark' ? 'dark' : 'light', style: { display: 'contents' } }, h('div', {
    'data-testid': 'sidebar-peek-flyout', 'data-hm-flyout': panel, role: 'menu', 'aria-label': RAIL_FLYOUT_LABELS[panel] ?? 'Menu', ref: boxRef, style: maxHeight === undefined || maxHeight === null ? { left, top, zIndex: 60 } : { left, top, zIndex: 60, maxHeight },
    onMouseEnter: onEnter, onMouseLeave: onLeave,
    onClick: event => { if (typeof event.target?.closest === 'function' && event.target.closest('[data-hm-keep]') !== null && event.target.closest('a') === null) return; onPick() },
    className: 'fixed max-h-[calc(100svh-16px)] w-[280px] overflow-y-auto rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
  }, children))
}

/**
 * The PINNED Chat panel in the host column (the click state of the rail's Chat item; the flyout above is the hover peek). It takes the place of the host's Workspaces / session browser, under the
 * column's own brand and New Session rows, so it fills the column (`w-full`, NO fixed 280px box: the column is 216px beside the 64px rail) and scrolls with the sidebar viewport the host gives
 * the region. `children` is railChatContent(...): the SAME stateful panel the flyout draws, never a second copy of its markup. No `data-hm-pinned-panel` here: that attribute keeps a peek open while
 * the pointer is over it (the Apps panel's rule), and the column panel must not hold a flyout open.
 */
export function railColumnShell(h, { theme, children }) {
  return h('div', { 'data-dsh-studio': '', 'data-hm-host-scope': 'column', 'data-theme': theme === 'dark' ? 'dark' : 'light', style: { display: 'contents' } },
    h('section', { 'data-testid': 'rail-column-chat', 'data-hm-column-panel': 'chat', 'aria-label': RAIL_FLYOUT_LABELS.chat, className: 'w-full min-w-0 flex-1 text-slate-900 dark:text-slate-100' }, children))
}

/**
 * The pinned Apps panel INSIDE our own page region (left of the Apps page). Pinned through the pin store by a click on the rail's Apps item; unpinned by the same item or the
 * Close button here. It renders only on an Apps route and only while Apps is pinned, so every other page is untouched. Built from the Studio page's React (client()).
 */
export function RailPinnedPanel({ route, navigate, scope }) {
  const { h, React } = client()
  const [query, setQuery] = React.useState('')
  const pin = React.useSyncExternalStore(pinStore.subscribe, pinStore.getState, pinStore.getState)
  if (pin.pinned !== true || pin.panel !== 'apps' || !['apps', 'app', 'app-page'].includes(route?.surfaceId)) return null
  return h('aside', {
    'data-hm-pinned-panel': 'apps', 'aria-label': RAIL_FLYOUT_LABELS.apps,
    className: 'flex w-[240px] shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
  }, h('div', { className: 'flex items-center justify-between px-3 pt-2' },
    h('span', { className: 'text-xs font-bold' }, 'Apps'),
    h('button', { type: 'button', 'data-hm-pinned-close': '', 'aria-label': 'Close the Apps panel', onClick: () => pinStore.setPinnedPanel(null), className: cx(RESET, RING, 'rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800') }, 'Close')),
  railAppsContent(h, { model: railAppsModel({ scope, query, activeTab: railAppsActiveTab(route) }), query, onQuery: setQuery, onOpen: (path, event) => { if (railPlainClick(event)) { event.preventDefault(); navigate(path) } } }))
}
