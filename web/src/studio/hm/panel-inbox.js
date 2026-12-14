/* The HeyMogul COMMAND destination (the website's Inbox · Approvals & Tasks; surface id `inbox`, route /w/:ws/l/:loc/inbox[?filter=all][&item=<id>]).

   A near-verbatim port of pages/WorkPillar.tsx + PillarPage.tsx + ScopeRowPills.tsx: a queue of cards, each with its title, area chip, source chip, relative time,
   summary and its own Dismiss / Approve; a two-part filter with counts; the selected card (`?item=`) carries its inline audit trail, so a decided card stays in view
   under All Inbox. Class names and spacing are the website's, each lit colour with a dark: partner.

   HONESTY. The rows are a SYNTHETIC FIXTURE (inbox-fixtures.js), not DSH records. A decision runs the pure decision (panel-inbox-model.js) on a fixture store kept in
   this browser's localStorage and writes the audit entry; it never touches the board, a run, a release or a deploy, and the page says so every time. The website's
   run release/halt step is skipped (no processes in this build) and reported as skipped. This file never calls the board / task APIs.

   Rendering only: every count, label and sentence comes from panel-inbox-model.js. No BoardUI, no router (navigation is the shell's `navigate(path)`); `h` / `React`
   come from client(), so Node renders it with react-dom/server. */

import { client } from '../context.js'
import { inboxFixtureItems, inboxFixtureNote } from './inbox-fixtures.js'
import {
  inboxDecide, inboxEmptyStore, inboxLoadStore, inboxQueryFor, inboxSaveStore, inboxScopeMode, inboxScopePills, inboxViewModel,
} from './panel-inbox-model.js'
import { SyntheticChip } from './project-tabs.js'
import { buildPath, toHash } from './routes.js'
import { DEFAULT_SCOPE, DEMO_USER, scopeLabels } from './scope.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
/* 44px on a phone (the owner's rule), the website's compact size from sm up */
const TARGET = 'inline-flex min-h-11 min-w-11 sm:min-h-8 sm:min-w-0 items-center justify-center'
const SEG_ON = `${TARGET} rounded-lg bg-white dark:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 shadow-sm ${FOCUS}`
const SEG_OFF = `${TARGET} rounded-lg px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 ${FOCUS}`
const DISMISS = `${TARGET} rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 ${FOCUS}`
/* the website's green approve (emerald-600) is emerald-700 here: white on emerald-600 is 3.8:1, below the 4.5:1 text minimum */
const APPROVE = `${TARGET} gap-1 rounded-lg bg-emerald-700 dark:bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 dark:hover:bg-emerald-700 ${FOCUS}`
const TITLE_LINK = `inline-flex min-h-11 items-center sm:min-h-0 rounded text-xs font-bold text-slate-900 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-indigo-300 ${FOCUS}`
const NOTE = 'min-w-0 break-words rounded-lg bg-slate-50 dark:bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200'
const NOTE_ERROR = 'min-w-0 break-words rounded-lg bg-rose-50 dark:bg-rose-950 px-2 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300'

const scopeOf = route => ({ workspaceId: route?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: route?.locationId ?? DEFAULT_SCOPE.locationId })
const inboxPath = (route, query) => buildPath({ ...scopeOf(route), surfaceId: 'inbox', query })

/** The browser's storage, resolved lazily; `null` when there is none (server render, a refusing browser). */
function browserStorage() {
  try { const storage = globalThis.localStorage; return storage !== null && storage !== undefined && typeof storage.getItem === 'function' ? storage : null } catch { return null }
}
const NO_STORAGE = Object.freeze({ getItem: () => { throw new Error('browser storage is unavailable') }, setItem: () => { throw new Error('browser storage is unavailable') } })

/* ── ScopeRowPills.tsx ─────────────────────────────────────────────────────── */

/** The context pills a row carries in a rollup: nothing for one location. Colours and sizes are the website's. */
export function inboxScopeRowPills({ pills }) {
  const { h } = client()
  if (pills === null || pills === undefined) return null
  return h('span', { 'data-hm-row-scope-pills': '', className: 'inline-flex flex-wrap items-center gap-1' },
    pills.workspace === null ? null : h('span', { 'data-hm-row-workspace-pill': '', className: 'rounded bg-violet-50 dark:bg-violet-950 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300' }, pills.workspace),
    h('span', { 'data-hm-row-location-pill': '', title: pills.location.title, className: 'rounded bg-rose-50 dark:bg-rose-950 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300' }, pills.location.text))
}

function CheckIcon() {
  const { h } = client()
  return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'h-3.5 w-3.5', 'aria-hidden': 'true', focusable: 'false' }, h('path', { d: 'M20 6 9 17l-5-5' }))
}

/** A link to a route that goes through the shell's navigate() (the address is the truth), and keeps a real href for new-tab / copy-link. */
function RouteLink({ path, navigate, className, children, ...rest }) {
  const { h } = client()
  const onClick = event => {
    if (event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(path)
  }
  return h('a', { href: toHash(path), onClick, className, ...rest }, children)
}

/* ── one card ──────────────────────────────────────────────────────────────── */

function CommandCard({ row, filter, route, navigate, outcome, agentActor, onDecide, scopeMode }) {
  const { h, React } = client()
  const { item } = row
  const pills = inboxScopePills({ mode: scopeMode, workspaceId: item.workspaceId, locationId: item.locationId })
  const titleQuery = inboxQueryFor(filter, item.id)
  const reasonId = `hm-command-agent-reason`
  const cardOutcome = outcome !== null && outcome.id === item.id ? outcome : null
  return h('li', {
    'data-hm-command-card': item.id, 'data-hm-item-type': item.type, 'data-status': row.status, 'data-hm-selected': row.selected ? 'true' : 'false',
    className: row.selected
      ? 'rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
      : 'rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4',
  },
  h('div', { className: 'flex flex-wrap items-start justify-between gap-3' },
    h('div', { className: 'min-w-0 space-y-1' },
      /* Title first, then the chips: the prototype's order, so a row reads as "what" before "where from". */
      h('div', { className: 'flex flex-wrap items-center gap-1.5' },
        h(RouteLink, { path: inboxPath(route, titleQuery), navigate, className: `${TITLE_LINK} min-w-0 break-words`, 'data-hm-command-title': item.id, 'aria-current': row.selected ? 'true' : undefined }, item.title),
        item.area ? h('span', { 'data-hm-command-area': '', className: 'rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300' }, item.area) : null,
        h('span', { 'data-hm-command-source': '', className: 'rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300' }, item.source),
        h(inboxScopeRowPills, { pills }),
        item.at ? h('span', { 'data-hm-command-at': '', className: 'text-[10px] text-slate-500 dark:text-slate-400' }, item.at) : null),
      h('p', { 'data-hm-command-summary': '', className: 'min-w-0 break-words text-xs leading-relaxed text-slate-500 dark:text-slate-400' }, item.summary)),
    h('div', { className: 'flex shrink-0 items-center gap-2' },
      row.decidable
        ? h(React.Fragment, null,
          h('button', { type: 'button', 'data-hm-command-reject': item.id, className: DISMISS, 'aria-label': `Dismiss: ${item.title}`, 'aria-disabled': agentActor ? 'true' : undefined, 'aria-describedby': agentActor ? reasonId : undefined, onClick: () => onDecide(item.id, 'rejected') }, 'Dismiss'),
          /* Green, like the prototype: approving is the positive action, and indigo stays the navigation colour. */
          h('button', { type: 'button', 'data-hm-command-approve': item.id, className: APPROVE, 'aria-label': `Approve: ${item.title}`, 'aria-disabled': agentActor ? 'true' : undefined, 'aria-describedby': agentActor ? reasonId : undefined, onClick: () => onDecide(item.id, 'approved') }, h(CheckIcon, null), ' Approve'))
        : h('span', { 'data-hm-command-status': row.status, className: `rounded-full px-2.5 py-1 text-[11px] font-semibold ${row.chip}` }, row.statusLabel))),
  cardOutcome === null ? null : h('p', { role: cardOutcome.ok ? 'status' : 'alert', 'data-hm-command-outcome': cardOutcome.ok ? 'recorded' : cardOutcome.reason, className: `mt-3 ${cardOutcome.ok ? NOTE : NOTE_ERROR}` },
    cardOutcome.message,
    cardOutcome.ok && cardOutcome.hadRun ? ` ${cardOutcome.processNote}` : '',
    cardOutcome.ok && !cardOutcome.persisted ? ' Browser storage is unavailable, so this decision is kept in memory for this tab only.' : ''),
  row.selected
    ? h('div', { 'data-hm-command-detail': '', className: 'mt-3 border-t border-slate-100 dark:border-slate-700 pt-2' },
      h('ul', { 'data-hm-command-audit': '', 'aria-label': `Audit trail of ${item.title}`, className: 'm-0 list-none space-y-0.5 p-0 text-[11px] text-slate-500 dark:text-slate-400' },
        row.auditLines.length === 0
          ? h('li', null, 'No decision on this item yet.')
          : row.auditLines.map((line, index) => h('li', { key: `${index}-${line}`, className: 'min-w-0 break-words' }, line))))
    : null)
}

/* ── the page (PillarPage + WorkPillar) ────────────────────────────────────── */

/**
 * CommandPage({ route, navigate }). Optional props (tests / hosts): `actor` ({id,type}; default the demo person), `storage` ({getItem,setItem}), `now` (() => ms),
 * `items` (rows to show; default the synthetic fixture of this scope), `scopeMode` (default `single`: the shell has no rollup address).
 */
export function CommandPage({ route, navigate, actor, storage, now, items, scopeMode }) {
  const { h, React } = client()
  const scope = scopeOf(route)
  const person = actor ?? { id: DEMO_USER.id, type: 'human' }
  const agentActor = person.type === 'agent'
  const mode = scopeMode ?? inboxScopeMode(route)
  const rows = items ?? inboxFixtureItems(scope.workspaceId, scope.locationId)
  const [state, setState] = React.useState(() => inboxLoadStore(storage ?? browserStorage() ?? NO_STORAGE))
  const [outcome, setOutcome] = React.useState(null)
  const go = typeof navigate === 'function' ? navigate : () => {}
  const model = inboxViewModel({ items: rows, store: state.store ?? inboxEmptyStore(), query: route?.query, scopeMode: mode })
  const labels = scopeLabels(scope.workspaceId, scope.locationId)

  const onDecide = (itemId, decision) => {
    const clock = typeof now === 'function' ? now() : Date.now()
    const result = inboxDecide({ store: state.store, items: rows, itemId, decision, actor: person, now: clock })
    if (!result.ok) { setOutcome({ id: itemId, ok: false, reason: result.reason, message: result.message }); return }
    const saved = inboxSaveStore(storage ?? browserStorage() ?? NO_STORAGE, result.store)
    setState({ store: result.store, persisted: saved.ok })
    setOutcome({ id: itemId, ok: true, message: result.message, processNote: result.processNote, hadRun: result.hadRun, persisted: saved.ok })
    /* The decided card leaves the Needs You queue; keep it in view with its audit by showing All Inbox at that item. */
    go(inboxPath(route, inboxQueryFor('all', itemId)))
  }

  const header = h('header', { className: 'flex min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between' },
    h('div', { className: 'min-w-0' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        /* The prototype's title: 18px bold, 12px subtitle. */
        h('h1', { id: 'hm-title-command', className: 'min-w-0 break-words text-[18px] font-bold leading-tight text-slate-900 dark:text-slate-100' }, 'Command'),
        h(SyntheticChip, null)),
      h('p', { className: 'mt-1 min-w-0 break-words text-[12px] leading-relaxed text-slate-500 dark:text-slate-400' },
        'Human-in-the-loop approvals, handoffs, and standalone tasks.',
        labels.known ? h(React.Fragment, null, ' · ', h('strong', { className: 'font-semibold text-slate-700 dark:text-slate-200', 'data-hm-command-scope': '' }, labels.summary)) : null)),
    h('div', { className: 'w-full min-w-0 overflow-x-auto lg:w-auto lg:shrink-0' },
      h('div', { 'data-hm-command-filters': model.filter, role: 'group', 'aria-label': 'Filter the Command queue', className: 'flex w-fit overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5' },
        model.filters.map(filter => h(RouteLink, { key: filter.id, path: inboxPath(route, filter.query), navigate: go, 'data-hm-command-filter': filter.id, 'aria-current': filter.current ? 'page' : undefined, className: filter.current ? SEG_ON : SEG_OFF }, filter.label)))))

  const notes = [
    h('p', { key: 'fixture', role: 'note', 'data-hm-command-fixture-note': '', className: NOTE }, inboxFixtureNote),
    agentActor ? h('p', { key: 'agent', id: 'hm-command-agent-reason', role: 'note', 'data-hm-command-agent-note': '', className: NOTE_ERROR }, 'You are acting as an agent. Only a person can approve or dismiss, so the buttons will refuse.') : null,
    model.selectedMissing ? h('p', { key: 'missing', role: 'note', 'data-hm-command-missing': model.selectedId, className: NOTE }, `The item "${model.selectedId}" is not in this synthetic fixture for this location.`) : null,
    model.hiddenSelection === null ? null : h('p', { key: 'hidden', role: 'note', 'data-hm-command-hidden-selection': model.hiddenSelection.id, className: `${NOTE} flex min-w-0 flex-wrap items-center gap-2` },
      `"${model.hiddenSelection.title}" is ${model.hiddenSelection.status.replace('_', ' ')}, so Needs You does not list it.`,
      h(RouteLink, { path: inboxPath(route, model.hiddenSelection.query), navigate: go, className: `${TARGET} rounded-lg px-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 underline ${FOCUS}`, 'data-hm-command-show-all': '' }, 'Show it in All Inbox')),
  ].filter(Boolean)

  const list = h('ul', { 'data-hm-command-items': String(model.rows.length), 'aria-label': 'Command queue', className: 'm-0 list-none space-y-3 p-0' },
    model.emptyState === null
      ? model.rows.map(row => h(CommandCard, { key: `${row.item.workspaceId}:${row.item.locationId}:${row.item.id}`, row, filter: model.filter, route, navigate: go, outcome, agentActor, onDecide, scopeMode: model.scopeMode }))
      : h('li', { 'data-hm-command-empty': model.emptyState.kind, className: 'rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-sm text-slate-500 dark:text-slate-400' },
        h('p', { className: 'm-0 font-medium text-slate-700 dark:text-slate-200' }, model.emptyState.title),
        h('p', { className: 'm-0 mt-1 text-xs' }, model.emptyState.body)))

  return h('section', { 'data-hm-command-page': model.filter, 'data-hm-command-counts': `${model.counts.needsYou}/${model.counts.all}`, 'aria-labelledby': 'hm-title-command', className: 'mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6' },
    header, ...notes, list)
}
