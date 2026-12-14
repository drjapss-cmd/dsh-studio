/* The universal RIGHT WORKBENCH of the HeyMogul shell, ported near-verbatim from the website (rollup-switcher, branch feat/team-dm-panel:
   workbench/RightWorkbench.tsx, workbench/InspectorPanel.tsx, workbench/AskMogulPill.tsx, chat/ChatThreadView.tsx, and the toggle + count badge of WorkspaceTopBar.tsx).

   What is the website's: the 380px panel with a tab bar (+ and close), ten tab kinds with the website's labels, the Inspector's Screen | Browser | Data | Files, the
   Side chat thread view (per-thread messages, @mention-only agent reply, suggestion chips, composer), the header toggle with its tab-count badge, and the Ask MOGUL pill that
   exists only while the panel is closed.
   What is OURS: no router (the address is the `#hm:` route query: workbench-route.js; the tab list is workbench-store.js), every mock labelled "Sample content, not connected",
   no real iframe in the Browser views, and a full-height SHEET (with a close button, Escape closes it) below 1100px of shell width and on a phone, where the website has none.

   Plain JS over the host React via client(); no router, no shadcn, no lucide (the two icons are inline SVG so this module loads in plain Node). Every colour has a dark: partner; every
   <button> carries a rounded-* class (the Studio button reset strips padding / background from any button without one) and states its own background / border / padding. */

import { client } from '../context.js'
import { buildPath } from './routes.js'
import { WORKBENCH_TABS, WORKBENCH_TAB_LABELS, workbenchParse, workbenchQuery } from './workbench-route.js'
import { workbenchStore } from './workbench-store.js'
import { workbenchChat } from './workbench-chat.js'
import { DocChatReferences } from './doc-views.js'
import { CHAT_FIXTURE } from './fixtures.js'
import {
  WORKBENCH_SAMPLE_AGENTS, WORKBENCH_SAMPLE_FILES, WORKBENCH_SAMPLE_THREADS, WORKBENCH_SAMPLE_LABEL, WORKBENCH_SAMPLE_MEMBERS, WORKBENCH_SAMPLE_SUGGESTIONS, workbenchSampleThread,
} from './workbench-sample.js'

/** Below this much shell width (or on a phone) the panel is a sheet over the page instead of a 380px column beside it. OUR addition: the website has no mobile version. */
export const WORKBENCH_SHEET_BELOW = 1100
export const WORKBENCH_PANEL_ID = 'hm-workbench'

const cx = (...parts) => parts.filter(Boolean).join(' ')
const BTN = 'm-0 appearance-none [font-family:inherit] cursor-pointer'
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1'
const MOTION = 'transition-colors motion-reduce:transition-none'
const MUTED = 'text-slate-500 dark:text-slate-400'
const HOVER = 'hover:bg-slate-100 dark:hover:bg-slate-800'

/** 'column' (380px beside the page) or 'sheet' (over the page). An unmeasured width is a column, like the shell's own default. */
export function workbenchPresentation(width, layout) {
  if (layout === 'mobile') return 'sheet'
  const measured = Number(width)
  return Number.isFinite(measured) && measured > 0 && measured < WORKBENCH_SHEET_BELOW ? 'sheet' : 'column'
}

/** Escape closes the SHEET always, and the COLUMN while focus is in the workbench, on one of its two openers (the header toggle) or nowhere in particular (the Ask MOGUL pill that opened it is gone, so focus
 *  fell to the page body): independent review M8, Escape did nothing at 1440. Never while a shell menu is open: that menu takes the key first, and never while focus is on another page control. */
export function workbenchEscapeCloses({ key, open, presentation, menuOpen, focus = 'none' }) {
  if (key !== 'Escape' || open !== true || menuOpen === true) return false
  return presentation === 'sheet' || focus === 'inside' || focus === 'none'
}

/** Where focus is, as workbenchEscapeCloses wants it: 'inside' (the panel or its header toggle), 'none' (the document body: nothing in particular) or 'page' (another control). */
export function workbenchFocusKind(doc) {
  try {
    const active = doc?.activeElement
    if (active === null || active === undefined || active === doc.body || active === doc.documentElement) return 'none'
    return typeof active.closest === 'function' && active.closest(`#${WORKBENCH_PANEL_ID}, [data-hm-workbench-toggle]`) !== null ? 'inside' : 'page'
  } catch { return 'page' }
}

/** What the Ask MOGUL pill's number means and where it leads: the unread DIRECT chat messages (the SAME fixture the rail's Chat badge counts, fixtures.js), and the first chat that has some. No unread = no
 *  number and the pill reopens the panel where it was. Independent review M8: the pill said "3 unread" and opened a "Phase 1 skeleton" with nothing unread in it. */
export function workbenchPillTarget(chat = CHAT_FIXTURE) {
  const unread = chat.filter(thread => thread.kind === 'direct' && Number(thread.unread) > 0)
  const total = unread.reduce((sum, thread) => sum + Number(thread.unread), 0)
  const first = unread[0]
  return { count: total, target: first === undefined ? null : { threadId: first.id, participantId: first.id, participantKind: 'agent', title: first.name } }
}

/** The side chat's thread list (the Side chat tab with no thread chosen): every sample conversation, the unread counts from the same fixture as the pill. */
export function workbenchThreadList(chat = CHAT_FIXTURE) {
  return WORKBENCH_SAMPLE_THREADS.map(thread => {
    const entry = chat.find(candidate => candidate.id === thread.id)
    return { id: thread.id, title: thread.title, unread: entry === undefined ? 0 : Number(entry.unread) || 0, agent: thread.type === 'chief' || thread.type === 'dm_agent' }
  })
}

/** The `#hm:` path of this route with the workbench state changed and every other query key kept. state: see workbenchQuery. */
export function workbenchPathFor(route, state) {
  return buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId: route.surfaceId, params: route.params ?? {}, query: workbenchQuery(route.query ?? {}, state) })
}

/** What reopening should show: the tab (and chat thread) the panel last showed, else the address's own tab. Closing removes `wbTab`, so only the store can answer. */
export function workbenchReopenState(route, store = workbenchStore) {
  const tab = store.lastTab() ?? workbenchParse(route.query ?? {}).tab
  return { open: true, tab, threadId: tab === 'side_chat' ? store.lastChatThread() : null }
}

/** Open the right workbench on one person's / agent's chat (the Team roster's "Chat 1-on-1", a pinned row): reuse or add its tab, then write the address. */
export function workbenchOpenChat({ route, navigate, target, store = workbenchStore }) {
  store.openChatTab(target)
  navigate(workbenchPathFor(route, { open: true, tab: 'side_chat', threadId: target.threadId }))
}

const svg = (h, children, size) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false', className: 'shrink-0' }, ...children)

/* ── header toggle (WorkspaceTopBar.tsx): opens the panel and stays on screen to close it; the number is how many tabs are open ─────────────────────────────────────────── */
export function WorkbenchToggle({ route, navigate, mobile = false }) {
  const { h, React } = client()
  const state = React.useSyncExternalStore(workbenchStore.subscribe, workbenchStore.getState, workbenchStore.getState)
  const wb = workbenchParse(route.query ?? {})
  const tabs = state.tabs.length
  const label = wb.open ? 'Close the workbench' : 'Open the workbench'
  return h('button', {
    type: 'button', 'data-hm-workbench-toggle': wb.open ? 'open' : 'closed', 'aria-label': label, title: `${label}${tabs > 0 ? ` (${tabs} tab${tabs === 1 ? '' : 's'})` : ''}`,
    'aria-expanded': wb.open, 'aria-controls': WORKBENCH_PANEL_ID,
    onClick: () => navigate(workbenchPathFor(route, wb.open ? { open: false } : workbenchReopenState(route))),
    className: cx(BTN, FOCUS, MOTION, 'flex shrink-0 items-center justify-center rounded-lg border-0', mobile ? 'min-h-[44px] min-w-[44px] p-0' : 'h-9 w-9 p-0',
      wb.open ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'),
  }, tabs > 0
    ? h('span', { 'data-hm-workbench-count': '', className: 'flex h-[22px] min-w-[22px] items-center justify-center rounded-md border border-slate-300 dark:border-slate-600 px-1 text-[12px] font-semibold text-slate-700 dark:text-slate-200' }, String(tabs))
    : svg(h, [h('rect', { key: 'r', x: 3, y: 3, width: 18, height: 18, rx: 2 }), h('path', { key: 'p', d: 'M15 3v18' })], 20))
}

/* ── the Ask MOGUL pill (AskMogulPill.tsx): only while the panel is CLOSED ("there is never both a workbench and a pill"), opens it on the tab last shown ─────────────────── */
export function WorkbenchPill({ route, navigate, count: shown = null, chat = CHAT_FIXTURE, dock = false }) {
  const { h } = client()
  const wb = workbenchParse(route.query ?? {})
  if (wb.open) return null
  const unread = workbenchPillTarget(chat)
  // The number is the unread count of the chat it opens: a caller-supplied count (the rail's Chat badge, the same fixture's number) or, when none is given, that fixture's. No unread chat = no number.
  const count = typeof shown === 'number' ? (unread.target === null ? 0 : shown) : unread.count
  const opens = count > 0 && unread.target !== null
  return h('button', {
    type: 'button', 'data-hm-ask-mogul': '', 'aria-label': count > 0 ? `Ask MOGUL, ${count} unread${opens ? `. Opens the chat with ${unread.target.title}` : ''}` : 'Ask MOGUL',
    onClick: () => { if (opens) workbenchOpenChat({ route, navigate, target: unread.target }); else navigate(workbenchPathFor(route, workbenchReopenState(route))) },
    /* floating at the bottom-right on a desktop; docked in its own row on a phone (the shell passes dock), so it never covers a filter or a card's Move to… (review M9) */
    className: cx(BTN, FOCUS, dock ? 'flex' : 'absolute bottom-4 right-5 z-30 flex', 'min-h-[44px] items-center gap-2 rounded-full border-0 bg-gradient-to-r from-indigo-600 to-violet-600 dark:from-indigo-500 dark:to-violet-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg'),
  },
  svg(h, [h('path', { key: 'a', d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z' }), h('path', { key: 'b', d: 'M19 3v4M17 5h4' })], 14),
  h('span', null, 'Ask MOGUL'),
  typeof count === 'number' && count > 0
    ? h('span', { 'data-hm-ask-mogul-count': '', className: 'flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white' }, String(count))
    : null)
}

const sampleNote = h => h('p', { 'data-hm-wb-sample': '', className: 'text-[10px] font-semibold text-amber-800 dark:text-amber-200' }, WORKBENCH_SAMPLE_LABEL)

/* ── Inspector (InspectorPanel.tsx): Screen | Browser | Data | Files, mock only ───────────────────────────────────────────────────────────────────────────────────────────── */
const PANELS = ['screen', 'browser', 'data', 'files']
const PANEL_LABELS = { screen: 'Screen', browser: 'Browser', data: 'Data', files: 'Files' }

export function WorkbenchInspector({ route, navigate, panel, agentName = 'Chief of Staff', files = WORKBENCH_SAMPLE_FILES, compact = false }) {
  const { h, React } = client()
  // The prototype has the browser on by default; the switch still governs it. It only flips local state: nothing is fetched and nothing is written.
  const [browserAllowed, setBrowserAllowed] = React.useState(true)
  const frame = 'flex items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs text-slate-500 dark:text-slate-400'
  return h('div', { 'data-hm-wb-inspector': panel, className: 'flex min-h-0 flex-1 flex-col' },
    h('nav', { 'aria-label': 'Inspector panels', className: 'flex gap-1 border-b border-slate-200 dark:border-slate-700 px-2 py-1' },
      ...PANELS.map(candidate => h('button', {
        key: candidate, type: 'button', 'data-hm-wb-inspector-tab': candidate, 'aria-current': panel === candidate ? 'page' : undefined,
        onClick: () => navigate(workbenchPathFor(route, { open: true, tab: 'inspector', panel: candidate })),
        className: cx(BTN, FOCUS, MOTION, 'rounded-md border-0 px-2 py-1 text-[11px]', compact ? 'min-h-[44px] px-3' : '',
          panel === candidate ? 'bg-slate-100 dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100' : cx('bg-transparent', MUTED, HOVER)),
      }, PANEL_LABELS[candidate]))),
    h('div', { className: 'min-h-0 flex-1 overflow-auto p-3 text-sm' },
      panel === 'screen' ? h('div', { 'data-hm-wb-screen': '' },
        sampleNote(h),
        h('p', { className: cx('mt-1 text-xs', MUTED) }, `Live view of ${agentName}`),
        h('div', { className: cx('mt-2 h-40', frame) }, 'Screen capture appears here')) : null,
      panel === 'browser' ? h('div', { 'data-hm-wb-browser': '' },
        sampleNote(h),
        h('label', { className: cx('mt-1 flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300', compact ? 'min-h-[44px]' : '') },
          'Let this agent use a browser',
          h('input', { type: 'checkbox', 'data-hm-wb-browser-toggle': '', checked: browserAllowed, onChange: event => setBrowserAllowed(event.target.checked), className: compact ? 'h-5 w-5' : 'h-4 w-4' })),
        browserAllowed
          ? h('div', { className: 'mt-2 overflow-hidden rounded-xl bg-slate-900 dark:bg-slate-950' },
            h('div', { className: 'flex items-center gap-2 border-b border-slate-700 px-3 py-2 text-[10px] text-slate-300' },
              h('span', { className: 'h-1.5 w-1.5 rounded-full bg-rose-400' }), h('span', { className: 'h-1.5 w-1.5 rounded-full bg-amber-400' }), h('span', { className: 'h-1.5 w-1.5 rounded-full bg-emerald-400' }),
              h('span', { className: 'ml-2 truncate font-mono' }, 'https://proview.caqh.org/psv-portal')),
            h('div', { className: 'flex h-56 flex-col items-center justify-center gap-2 text-slate-400' },
              h('span', { className: 'text-xs font-semibold text-slate-200' }, 'Live Agent Browser Sandbox'),
              h('span', { className: 'max-w-[220px] text-center text-[10px] leading-relaxed' }, `${agentName} is inspecting endpoints in real time. Sample view; no page is loaded.`)),
            h('div', { className: 'flex items-center justify-between border-t border-slate-700 px-3 py-2 text-[10px]' },
              h('span', { className: 'text-slate-400' }, 'Watching · Take control'), h('span', { className: 'text-slate-300' }, 'Open full tab ↗')))
          : h('div', { className: cx('mt-2 h-40', frame) }, 'Switch it on to give this agent a browser'),
        h('p', { 'data-hm-wb-inspector-footer': '', className: 'mt-2 flex items-center justify-between text-[10px] font-medium' },
          h('span', { className: browserAllowed ? 'text-emerald-700 dark:text-emerald-300' : MUTED }, browserAllowed ? '● Connected (sample)' : '○ Not connected'),
          h('span', { className: MUTED }, browserAllowed ? 'Latency: 38ms (sample)' : ''))) : null,
      panel === 'data' ? h('div', { 'data-hm-wb-data': '' },
        sampleNote(h),
        h('textarea', { readOnly: true, rows: 3, 'aria-label': 'Sample query, read only', value: 'SELECT title, updated FROM knowledge LIMIT 5;', className: 'mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-2 font-mono text-[11px] text-slate-700 dark:text-slate-300' }),
        h('p', { className: cx('mt-2 text-[10px]', MUTED) }, 'Sample rows only; no database is connected in this build.')) : null,
      panel === 'files' ? h('div', { 'data-hm-wb-files': '' },
        sampleNote(h),
        h('ul', { className: 'mt-1 space-y-1' },
          files.length === 0
            ? h('li', { className: cx('text-xs', MUTED) }, 'No files in scope.')
            : files.map(file => h('li', { key: file.id, className: 'flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs' },
              h('span', { className: 'truncate text-slate-800 dark:text-slate-200' }, file.title), h('span', { className: MUTED }, file.category))))) : null))
}

/* ── Side chat (ChatThreadView.tsx): one conversation. Sample messages; an agent replies only when @mentioned, with the website's simulated line ──────────────────────── */
const nameOf = (id, members, agents) => (id === 'me' ? 'You' : (members.find(entry => entry.id === id)?.name ?? agents.find(entry => entry.id === id)?.name ?? 'Unknown'))
const TYPE_TONE = {
  dm_human: 'bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200',
  group_hybrid: 'bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-200',
}
/** The human label of a thread's type (a raw id such as dm_human is never drawn: review m3). */
export const THREAD_TYPE_LABELS = Object.freeze({ dm_human: 'Direct message', dm_agent: 'Agent chat', chief: 'Chief of Staff', group_hybrid: 'Group chat' })
const TYPE_TONE_DEFAULT = 'bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200'

export function WorkbenchChatThread({ thread, members = WORKBENCH_SAMPLE_MEMBERS, agents = WORKBENCH_SAMPLE_AGENTS, onOpenInspector, compact = false, initialDraft = '', initialNote = false, route, navigate }) {
  const { h, React } = client()
  const chat = React.useSyncExternalStore(workbenchChat.subscribe, workbenchChat.getState, workbenchChat.getState)
  const [draft, setDraft] = React.useState(initialDraft)
  const [note, setNote] = React.useState(initialNote)
  const shown = chat.messages[thread.id] ?? []
  const send = () => {
    if (draft.trim() === '') return
    workbenchChat.send({ threadId: thread.id, body: draft, agents })
    setDraft('')
  }
  const chip = 'rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-indigo-200 dark:hover:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950 hover:text-indigo-700 dark:hover:text-indigo-300'
  const headBtn = 'rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:border-indigo-200 dark:hover:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950 hover:text-indigo-700 dark:hover:text-indigo-300'
  return h('section', { 'data-hm-wb-chat': thread.id, className: 'flex min-h-0 flex-1 flex-col' },
    h('header', { className: 'shrink-0 border-b border-slate-200 dark:border-slate-700 px-4 py-2' },
      h('div', { className: 'flex flex-wrap items-center gap-2' },
        h('h2', { className: 'truncate text-sm font-semibold text-slate-900 dark:text-slate-100' }, thread.title),
        h('span', { className: cx('rounded-full px-2 py-0.5 text-[10px] font-semibold', TYPE_TONE[thread.type] ?? TYPE_TONE_DEFAULT) }, (THREAD_TYPE_LABELS[thread.type] ?? 'Chat')),
        thread.hasMention ? h('span', { className: 'text-[10px] font-semibold text-indigo-700 dark:text-indigo-300' }, 'mentioned you') : null,
        h('span', { className: 'ml-auto flex items-center gap-1.5' },
          h('button', { type: 'button', 'data-hm-wb-chat-inspector': '', onClick: () => { if (typeof onOpenInspector === 'function') onOpenInspector() }, className: cx(BTN, FOCUS, MOTION, headBtn, compact ? 'min-h-[44px]' : '') }, 'Inspector'),
          h('button', {
            type: 'button', 'data-hm-wb-chat-handoff': '', 'aria-disabled': 'true', title: 'Handoff to Work is not connected in this build',
            onClick: () => setNote(true), className: cx(BTN, FOCUS, MOTION, headBtn, 'opacity-80', compact ? 'min-h-[44px]' : ''),
          }, 'Handoff to Work'))),
      h('p', { className: 'mt-1' }, sampleNote(h)),
      note ? h('p', { 'data-hm-wb-chat-handoff-note': '', role: 'status', className: cx('mt-1 text-[10px]', MUTED) }, 'Handoff to Work is not connected in this build: no work item was created.') : null),
    /* The documents this thread references: the SAME artifact id and version Project Artifacts, the cards and Drive open (doc-views.js). Shown only when the thread references one. */
    h(DocChatReferences, { threadId: thread.id, route, navigate, hideEmpty: true, className: 'max-h-[45%] shrink-0 overflow-auto border-b border-slate-200 dark:border-slate-700 px-4 py-2' }),
    h('ol', { 'data-hm-wb-chat-messages': '', className: 'min-h-0 flex-1 space-y-3 overflow-auto bg-white dark:bg-slate-900 p-4' },
      ...shown.map(message => h('li', { key: message.id, className: 'text-sm' },
        h('div', { className: 'flex items-baseline gap-2' },
          h('span', { className: 'font-medium text-slate-900 dark:text-slate-100' }, nameOf(message.senderId, members, agents)),
          message.senderType === 'agent' ? h('span', { className: 'rounded bg-indigo-50 dark:bg-indigo-950 px-1 text-[10px] font-medium text-indigo-700 dark:text-indigo-300' }, 'agent') : null,
          h('span', { className: cx('text-[10px]', MUTED) }, message.createdAt)),
        h('p', { className: cx('mt-1 inline-block rounded-xl px-3 py-2', message.senderType === 'agent' ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200' : 'bg-indigo-600 text-white') }, message.body),
        message.seenBy.length > 0 ? h('p', { className: cx('mt-0.5 text-[10px]', MUTED) }, `Seen by ${message.seenBy.map(id => nameOf(id, members, agents)).join(', ')}`) : null))),
    h('div', { 'data-hm-wb-chat-suggestions': '', className: 'flex shrink-0 flex-wrap gap-2 border-t border-slate-200 dark:border-slate-700 px-3 pt-3' },
      ...WORKBENCH_SAMPLE_SUGGESTIONS.map(suggestion => h('button', { key: suggestion, type: 'button', onClick: () => setDraft(suggestion), className: cx(BTN, FOCUS, MOTION, chip, compact ? 'min-h-[44px]' : '') }, suggestion))),
    h('form', {
      'data-hm-wb-chat-composer': '', className: 'flex shrink-0 items-end gap-2 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3',
      onSubmit: event => { event.preventDefault(); send() },
    },
    h('label', { className: 'sr-only', htmlFor: 'hm-wb-chat-draft' }, 'Message'),
    h('button', {
      type: 'button', disabled: true, 'data-hm-wb-chat-attach': '', title: 'Attachments arrive with the file service', 'aria-label': 'Attach a file (attachments arrive with the file service — not available yet)',
      className: cx(BTN, 'flex h-10 w-9 shrink-0 cursor-not-allowed items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0 text-slate-400 dark:text-slate-500'),
    }, '＋'),
    h('textarea', {
      id: 'hm-wb-chat-draft', value: draft, onChange: event => setDraft(event.target.value), rows: 1, placeholder: 'Message — @ an agent to involve it',
      onKeyDown: event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } },
      className: 'min-h-10 flex-1 resize-none rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-400',
    }),
    h('button', { type: 'submit', 'data-hm-wb-chat-send': '', className: cx(BTN, FOCUS, MOTION, 'flex h-10 items-center gap-1.5 rounded-xl border-0 bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700', compact ? 'min-h-[44px]' : '') }, 'Send')))
}

/* ── the panel (RightWorkbench.tsx) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
export function WorkbenchPanel({ route, navigate, presentation = 'column' }) {
  const { h, React } = client()
  const state = React.useSyncExternalStore(workbenchStore.subscribe, workbenchStore.getState, workbenchStore.getState)
  const wb = workbenchParse(route.query ?? {})
  const sheet = presentation === 'sheet'
  const closeRef = React.useRef(null)

  // Remember only a tab React actually committed (a discarded concurrent render must not change what the toggle or the pill reopens). The thread goes with it.
  React.useEffect(() => {
    if (wb.open) workbenchStore.remember(wb.tab, wb.tab === 'side_chat' ? (wb.threadId ?? null) : null)
  }, [wb.open, wb.tab, wb.threadId])
  // A sheet covers the page: it takes focus on open, so Escape (shell) and the close button are one key away.
  React.useEffect(() => {
    if (wb.open && sheet && closeRef.current !== null && typeof closeRef.current.focus === 'function') closeRef.current.focus()
  }, [wb.open, sheet])

  if (!wb.open) return null

  // Two side-chat tabs can be open at once (one per person / agent), so the tab type is not enough to pick the active one: the address's thread is.
  const chatTab = wb.tab === 'side_chat' && wb.threadId !== undefined ? state.tabs.find(tab => tab.chat?.threadId === wb.threadId) : undefined
  const active = chatTab ?? state.tabs.find(tab => tab.type === wb.tab) ?? state.tabs[0]
  const chatThread = wb.tab === 'side_chat' && wb.threadId !== undefined ? workbenchSampleThread(wb.threadId) : undefined

  const setOpen = (open, tab = wb.tab, threadId = null) => navigate(workbenchPathFor(route, { open, tab, threadId }))
  // Closing a chat tab must not leave the address pointing at the thread it just removed: move to the remaining tab (or close the panel) in the same click.
  const closeTab = tabId => {
    const closing = state.tabs.find(tab => tab.id === tabId)
    workbenchStore.closeTab(tabId)
    if (closing?.chat !== undefined && closing.chat.threadId === wb.threadId) {
      const next = state.tabs.find(tab => tab.id !== tabId)
      if (next === undefined) setOpen(false)
      else setOpen(true, next.type, next.chat?.threadId ?? null)
    }
  }
  const small = 'rounded-md border-0 bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
  const target = sheet ? 'min-h-[44px] min-w-[44px]' : 'h-7 w-7'

  const bar = h('div', { className: cx('flex shrink-0 items-center gap-1 border-b border-slate-200 dark:border-slate-700 px-2', sheet ? 'min-h-[52px]' : 'h-[44px]') },
    h('div', { className: 'flex min-w-0 flex-1 items-center gap-1 overflow-x-auto' },
      ...state.tabs.map(tab => h('button', {
        key: tab.id, type: 'button', 'data-hm-wb-tab': tab.type, 'data-hm-wb-chat-tab': tab.chat === undefined ? undefined : `${tab.chat.participantKind}-${tab.chat.participantId}`, 'data-thread-id': tab.chat?.threadId,
        'aria-current': active?.id === tab.id ? 'page' : undefined,
        onClick: () => { workbenchStore.setActive(tab.id); setOpen(true, tab.type, tab.chat?.threadId ?? null) },
        className: cx(BTN, FOCUS, MOTION, 'shrink-0 whitespace-nowrap rounded-md border-0 px-2 py-1 text-xs', sheet ? 'min-h-[44px] px-3' : '',
          active?.id === tab.id ? 'bg-slate-100 dark:bg-slate-800 font-medium text-slate-900 dark:text-slate-100' : cx('bg-transparent', MUTED, HOVER)),
      }, tab.title))),
    h('button', {
      type: 'button', 'aria-label': 'Open a new tab', 'data-hm-wb-add-tab': '',
      onClick: () => { const next = workbenchStore.openTab({ type: 'new_page', title: WORKBENCH_TAB_LABELS.new_page }); setOpen(true, next.type, null) },
      className: cx(BTN, FOCUS, MOTION, 'shrink-0 p-0 text-sm', small, target),
    }, '+'),
    h('button', {
      ref: closeRef, type: 'button', 'aria-label': 'Close the workbench', 'data-hm-wb-close': '', onClick: () => setOpen(false),
      className: cx(BTN, FOCUS, MOTION, 'shrink-0 p-0 text-sm', small, target),
    }, '×'))

  let body
  if (chatThread !== undefined) {
    body = h('div', { className: 'flex min-h-0 flex-1 flex-col' },
      h(WorkbenchChatThread, { key: chatThread.id, thread: chatThread, compact: sheet, route, navigate, onOpenInspector: () => navigate(workbenchPathFor(route, { open: true, tab: 'inspector' })) }))
  } else if (wb.tab === 'inspector') {
    body = h(WorkbenchInspector, { route, navigate, panel: wb.panel, compact: sheet })
  } else if (wb.tab === 'side_chat' && wb.threadId === undefined) {
    const threads = workbenchThreadList()
    body = h('div', { 'data-hm-wb-body': 'side_chat', 'data-hm-wb-thread-list': '', className: 'min-h-0 flex-1 overflow-auto p-4' },
      h('h2', { className: 'text-sm font-semibold text-slate-900 dark:text-slate-100' }, WORKBENCH_TAB_LABELS.side_chat),
      sampleNote(h),
      h('ul', { className: 'mt-3 space-y-1' }, ...threads.map(thread => h('li', { key: thread.id },
        h('button', {
          type: 'button', 'data-hm-wb-open-thread': thread.id,
          onClick: () => workbenchOpenChat({ route, navigate, target: { threadId: thread.id, participantId: thread.id, participantKind: thread.agent ? 'agent' : 'human', title: thread.title } }),
          className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-left text-sm text-slate-900 dark:text-slate-100', HOVER),
        }, h('span', { className: 'min-w-0 truncate' }, thread.title),
        thread.unread > 0 ? h('span', { 'data-hm-wb-thread-unread': thread.id, className: 'shrink-0 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white' }, `${thread.unread} unread`) : null)))))
  } else {
    body = h('div', { 'data-hm-wb-body': wb.tab, className: 'min-h-0 flex-1 overflow-auto p-4' },
      h('h2', { className: 'text-sm font-semibold text-slate-900 dark:text-slate-100' }, WORKBENCH_TAB_LABELS[wb.tab]),
      // What the browser tab was asked to open. The body is a skeleton, so the address is SHOWN, not loaded (no iframe, no fetch) — but it is carried, so "Open" from Sites lands on THAT address.
      wb.tab === 'browser' && wb.url !== undefined
        ? h('p', { 'data-hm-wb-requested-url': '', className: 'mt-1 break-all font-mono text-xs text-slate-700 dark:text-slate-300' }, wb.url) : null,
      wb.tab === 'browser' && wb.url !== undefined ? h('p', { className: cx('mt-1 text-[10px]', MUTED) }, 'Requested address, shown only: no page is loaded here.') : null,
      wb.tab === 'side_chat' && wb.threadId !== undefined ? h('p', { 'data-hm-wb-unknown-thread': '', className: 'mt-1 text-xs text-amber-800 dark:text-amber-200' }, `The thread "${wb.threadId}" is not part of the sample data.`) : null,
      wb.tab === 'side_chat' && wb.threadId !== undefined ? h(DocChatReferences, { key: wb.threadId, threadId: wb.threadId, route, navigate, className: 'mt-3 flex min-w-0 flex-col gap-2' }) : null,
      h('p', { className: cx('mt-1 text-sm', MUTED) }, 'Phase 1 skeleton. The contents of this tab arrive in a later phase.'),
      state.tabs.length > 1 ? h('ul', { className: cx('mt-4 space-y-1 text-xs', MUTED) },
        ...state.tabs.map(tab => h('li', { key: tab.id, className: 'flex items-center justify-between gap-2' },
          h('span', null, tab.title),
          h('button', {
            type: 'button', 'aria-label': `Close ${tab.title}`, 'data-hm-wb-close-tab': tab.id, onClick: () => closeTab(tab.id),
            className: cx(BTN, FOCUS, MOTION, 'rounded-md border-0 bg-transparent p-0 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100', sheet ? 'min-h-[44px] min-w-[44px]' : 'h-6 w-6'),
          }, '×')))) : null,
      h('p', { className: cx('mt-6 text-xs', MUTED) }, `Tabs available in the full workbench: ${WORKBENCH_TABS.map(tab => WORKBENCH_TAB_LABELS[tab]).join(', ')}.`))
  }

  return h('aside', {
    id: WORKBENCH_PANEL_ID, 'data-hm-workbench': presentation, 'data-hm-wb-active': wb.tab, 'aria-label': 'Workbench',
    className: cx('flex min-h-0 flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100',
      sheet ? 'absolute inset-0 z-40 w-full' : 'w-[380px] shrink-0 border-l border-slate-200 dark:border-slate-700'),
  }, bar, body)
}
