/* Board Table view: the same cards as the Kanban columns, one row per card, with the v8 board columns:
   Card ID · Parent ID · Work Type · Title · Execution Lane · Stage / Status · Current Job · Model · Revisions · Evidence Ref.

   Two parts:
   - tableRows / sortRows / TABLE_COLUMNS: pure functions (no React, no BoardUI), unit-tested in Node;
   - createBoardTable({ h, React }): the component, built with the host's `h` like the other studio pages.
   The server computes work type, lane, job, stage/status and the resolved model in `task.v8view` (src/host/v8-card.js publicV8);
   this module only reads it, so the table can never disagree with the Kanban card or with GET /studio-api/v8/board. */

import { CopyId } from './hm/copy-id.js'
import { NARROW_WIDTH, cardModels, sortAnnouncement, sortOptions } from './hm/board-table-cards.js'

/** Column definitions in display order. `sort` returns the comparable value of a row. */
export const TABLE_COLUMNS = [
  { id: 'code', label: 'Card ID', sort: row => row.code },
  { id: 'parent', label: 'Parent ID', sort: row => row.parent },
  { id: 'workType', label: 'Work Type', sort: row => row.workType },
  { id: 'title', label: 'Title', sort: row => row.title.toLowerCase() },
  { id: 'lane', label: 'Execution Lane', sort: row => row.lane },
  { id: 'status', label: 'Stage / Status', sort: row => row.columnIndex },
  { id: 'job', label: 'Current Job', sort: row => row.job },
  { id: 'model', label: 'Configured model', sort: row => row.model },
  { id: 'revisions', label: 'Revisions', sort: row => row.revisions },
  { id: 'evidence', label: 'Evidence Ref', sort: row => row.evidence },
]

const LANE_SHORT = { 'Fast Lane': 'Fast', 'Slow Lane': 'Slow' }

/** The first http(s) URL in an evidence string ("PR #418 | https://ci/run/1 | https://test.example"), or ''. */
export function firstUrl(text) {
  const match = /https?:\/\/[^\s|)]+/i.exec(String(text ?? ''))
  return match === null ? '' : match[0]
}

/** One display row per card. `state` supplies the column order / labels and the card list (for parent lookup). */
export function tableRows(tasks, state = {}) {
  const statuses = Array.isArray(state.statuses) ? state.statuses : []
  const order = new Map(statuses.map((entry, index) => [entry.id, index]))
  const label = id => statuses.find(entry => entry.id === id)?.label ?? id
  const all = Array.isArray(state.tasks) ? state.tasks : tasks
  const byRef = new Map()
  for (const task of all) { byRef.set(task.id, task); if (task.code) byRef.set(task.code, task) }
  return (tasks ?? []).map(task => {
    const view = task.v8view ?? {}
    const v8 = task.v8 ?? {}
    const parentRef = String(v8.parent_card_id || task.parent || '')
    const parent = parentRef === '' ? null : byRef.get(parentRef)
    const lane = String(view.execution_lane || v8.execution_lane || '')
    const model = view.model ?? null
    const evidence = String(v8.evidence_ref ?? '')
    return {
      id: task.id,
      code: String(task.code || task.id),
      parent: parentRef === '' ? '' : String(parent?.code || parentRef),
      parentTitle: parent?.title ?? '',
      workType: String(view.work_type || v8.work_type || ''),
      title: String(task.title ?? ''),
      lane,
      laneShort: LANE_SHORT[lane] ?? lane,
      stage: String(view.stage ?? ''),
      status: String(view.v8_status ?? ''),
      columnId: String(task.status ?? ''),
      columnLabel: label(task.status),
      columnIndex: order.has(task.status) ? order.get(task.status) : 99,
      job: String(view.current_job_id || v8.current_job_id || ''),
      agent: String(view.agent_id ?? ''),
      model: model === null ? '' : String(model.current ?? ''),
      modelDetail: model === null ? '' : `${model.gateway}: ${model.primary} (primary) / ${model.fallback} (fallback)${model.usedFallback ? ' · fallback model in use' : ''}`,
      usedFallback: model?.usedFallback === true,
      revisions: Number(v8.revision_count) || 0,
      retries: Number(v8.retry_count) || 0,
      evidence,
      evidenceUrl: firstUrl(evidence),
      blocked: (task.blocked ?? null) !== null && task.status !== 'done',
      task,
    }
  })
}

/** Stable sort by a column id; ties keep the incoming order (priority / recency from the Kanban ordering). */
export function sortRows(rows, columnId, direction = 'asc') {
  const column = TABLE_COLUMNS.find(entry => entry.id === columnId)
  if (column === undefined) return rows
  const sign = direction === 'desc' ? -1 : 1
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const a = column.sort(left.row)
      const b = column.sort(right.row)
      // Empty values sort last in both directions, so "no parent" does not crowd the top.
      const aEmpty = a === '' || a === null || a === undefined
      const bEmpty = b === '' || b === null || b === undefined
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
      const order = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true })
      return order !== 0 ? order * sign : left.index - right.index
    })
    .map(entry => entry.row)
}

const WRAP = 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-4 pb-4 pt-2'
const SCROLL = 'min-h-0 flex-1 overflow-auto rounded-xl border border-separator-border bg-background-primary-default'
const TABLE = 'w-full min-w-[1100px] border-collapse text-left text-caption-1-regular text-text-primary'
const TH = 'sticky top-0 z-10 border-b border-separator-border bg-background-secondary-default px-3 py-2 text-caption-1-medium text-text-secondary'
const TD = 'border-b border-separator-border px-3 py-2 align-top'
const LINK = 'min-w-0 max-w-full truncate text-left text-accent-600 hover:underline focus-visible:underline'
const MUTED = 'text-text-tertiary'
const PAGE = 100

/* Narrow presentation (below NARROW_WIDTH): one card per row. Every control is a 44px touch target; colours carry a dark: partner. */
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
const TOUCH = '[&_button]:min-h-11 [&_button]:min-w-11 [&_select]:min-h-11 [&_summary]:min-h-11 [&_a]:min-h-11'
const CARD = 'flex min-w-0 max-w-full flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900'
const CARD_CANCELLED = 'flex min-w-0 max-w-full flex-col gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-100 p-3 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
const CONTROL = `inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 ${FOCUS}`

/** True while the element is narrower than `limit` px. Uses the element's OWN width (not the window), so the Phone preview frame behaves like a phone. */
function useNarrow(React, ref, limit = NARROW_WIDTH) {
  const [narrow, setNarrow] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (el === null || el === undefined) return undefined
    const measure = () => setNarrow(el.getBoundingClientRect().width < limit)
    measure()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure) }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, limit])
  return narrow
}

export function createBoardTable({ h, React }) {
  /** One card of the narrow list: code + full id, the title that opens the card, column / type / owner as text, a one-line status, the rest inside "More". */
  function NarrowCard({ model, onOpen }) {
    const open = () => onOpen(model.id)
    const meta = [['Column', model.column.label], ['Work type', model.workType === '' ? 'Not set' : model.workType], ['Owner', model.owner]]
    return h('li', { className: model.cancelled ? CARD_CANCELLED : CARD, 'data-board-table-card': model.id, 'data-column': model.column.id, 'data-cancelled': model.cancelled ? '1' : undefined },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1' },
        model.code !== model.id ? h('span', { className: 'text-xs font-bold text-slate-900 dark:text-slate-100', 'data-board-table-card-code': '' }, model.code) : null,
        h(CopyId, { value: model.id, head: 12, label: 'card id' })),
      h('button', {
        type: 'button', className: `min-w-0 max-w-full break-words rounded-lg px-1 text-left text-sm font-semibold text-indigo-700 underline decoration-slate-400 underline-offset-2 hover:text-indigo-600 dark:hover:text-indigo-400 dark:text-indigo-300 ${FOCUS}`,
        onClick: open, 'data-open-card': model.id, title: model.title,
      }, model.title),
      h('p', { className: 'text-xs text-slate-700 dark:text-slate-300', 'data-board-table-card-meta': '' },
        meta.map(([label, value], index) => h(React.Fragment, { key: label }, index === 0 ? null : ' · ', `${label}: ${value}`))),
      model.statusText === '' ? null : h('p', { className: 'text-xs font-semibold text-slate-800 dark:text-slate-200', 'data-board-table-card-status': '' }, model.statusText),
      h('details', { className: 'min-w-0 text-xs text-slate-700 dark:text-slate-300', 'data-board-table-card-more': '' },
        h('summary', { className: `flex cursor-pointer items-center rounded-lg px-1 font-semibold ${FOCUS}` }, 'More'),
        h('dl', { className: 'mt-1 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1' },
          model.details.map(detail => h(React.Fragment, { key: detail.label },
            h('dt', { className: 'font-semibold' }, detail.label),
            h('dd', { className: 'min-w-0 break-all' }, detail.href === undefined ? detail.value
              : h('a', { href: detail.href, target: '_blank', rel: 'noreferrer noopener', className: `inline-flex items-center rounded-lg text-indigo-700 underline dark:text-indigo-300 ${FOCUS}` }, detail.value)))))))
  }

  function BoardTable({ tasks, state, onOpen, emptyHint = '', forceNarrow }) {
    const root = React.useRef(null)
    const measured = useNarrow(React, root)
    const narrow = typeof forceNarrow === 'boolean' ? forceNarrow : measured // forceNarrow is a test seam: server render cannot measure a width
    const [sort, setSort] = React.useState({ column: 'status', direction: 'asc' })
    const [limit, setLimit] = React.useState(PAGE)
    const rows = React.useMemo(() => sortRows(tableRows(tasks, state), sort.column, sort.direction), [tasks, state, sort])
    const cards = React.useMemo(() => (narrow ? cardModels(tasks, state, sort) : []), [narrow, tasks, state, sort])
    const shown = rows.slice(0, limit)
    const toggle = id => setSort(current => (current.column === id ? { column: id, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { column: id, direction: 'asc' }))
    // the page's handler stores a card ID (the Kanban Card passes task.id); passing the task object opened nothing
    const open = row => { if (typeof onOpen === 'function') onOpen(row.task.id) }

    if (rows.length === 0) {
      return h('div', { ref: root, className: WRAP, 'data-board-table': '' },
        h('div', { className: `${SCROLL} flex items-center justify-center p-8 ${MUTED}`, 'data-board-table-empty': '' }, emptyHint || 'No cards match the current filters.'))
    }
    if (narrow) {
      const shownCards = cards.slice(0, limit)
      return h('div', { ref: root, className: `${WRAP} ${TOUCH}`, 'data-board-table': '', 'data-board-table-mode': 'narrow' },
        h('div', { className: 'flex flex-none flex-wrap items-end gap-2 pb-2', role: 'group', 'aria-label': 'Sort the cards' },
          h('label', { className: 'flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300', htmlFor: 'board-table-sort-by' }, 'Sort by',
            h('select', {
              id: 'board-table-sort-by', value: sort.column, 'data-board-table-sort': '',
              className: `min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 ${FOCUS}`,
              onChange: event => setSort(current => ({ column: event.target.value, direction: current.direction })),
            }, sortOptions().map(option => h('option', { key: option.value, value: option.value }, option.label)))),
          h('button', {
            type: 'button', className: CONTROL, 'aria-pressed': sort.direction === 'desc' ? 'true' : 'false', 'data-board-table-direction': '',
            onClick: () => setSort(current => ({ column: current.column, direction: current.direction === 'asc' ? 'desc' : 'asc' })),
          }, sort.direction === 'desc' ? 'Descending ▼' : 'Ascending ▲'),
          h('span', { className: 'sr-only', role: 'status', 'aria-live': 'polite' }, sortAnnouncement(sort))),
        h('div', { className: 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden', 'data-board-table-cards': '' },
          h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'aria-label': 'Cards' },
            shownCards.map(model => h(NarrowCard, { key: model.id, model, onOpen: id => { const row = rows.find(entry => entry.id === id); if (row !== undefined) open(row) } }))),
          cards.length > shownCards.length
            ? h('div', { className: 'flex justify-center p-3' },
              h('button', { type: 'button', className: CONTROL, onClick: () => setLimit(current => current + PAGE), 'data-board-table-more': '' }, `Show more (+${cards.length - shownCards.length})`))
            : null),
        h('div', { className: `px-1 pt-2 ${MUTED}`, 'data-board-table-stat': '' }, `${rows.length} card(s)`))
    }
    return h('div', { ref: root, className: WRAP, 'data-board-table': '' },
      h('div', { className: SCROLL, tabIndex: 0, 'aria-label': 'Cards table, scroll to see all columns' },
        h('table', { className: TABLE },
          h('thead', {},
            h('tr', {}, TABLE_COLUMNS.map(column => {
              const active = sort.column === column.id
              return h('th', {
                key: column.id, scope: 'col', className: TH,
                'aria-sort': active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none',
                'data-board-table-col': column.id,
              }, h('button', {
                type: 'button', className: 'inline-flex items-center gap-1 hover:text-text-primary focus-visible:underline',
                onClick: () => toggle(column.id), title: `Sort by ${column.label}`,
              }, column.label, active ? h('span', { 'aria-hidden': 'true' }, sort.direction === 'asc' ? ' ▲' : ' ▼') : null))
            }))),
          h('tbody', {}, shown.map(row => h('tr', { key: row.id, 'data-board-table-row': row.id, 'data-column': row.columnId, 'data-blocked': row.blocked ? '1' : undefined, className: 'hover:bg-background-secondary-default' },
            h('td', { className: `${TD} whitespace-nowrap font-medium` },
              h('button', { type: 'button', className: LINK, onClick: () => open(row), 'data-open-card': row.id }, row.code)),
            h('td', { className: `${TD} whitespace-nowrap`, title: row.parentTitle }, row.parent === '' ? h('span', { className: MUTED }, '—') : row.parent),
            h('td', { className: `${TD} whitespace-nowrap` }, row.workType === '' ? h('span', { className: MUTED }, '—') : row.workType),
            h('td', { className: `${TD} min-w-[220px] max-w-[420px]` },
              h('button', { type: 'button', className: `${LINK} block w-full whitespace-normal`, onClick: () => open(row), title: row.title }, row.title),
              row.blocked ? h('span', { className: 'text-text-error-primary' }, 'Blocked') : null),
            h('td', { className: `${TD} whitespace-nowrap`, 'data-lane': row.lane }, row.lane === '' ? h('span', { className: MUTED }, '—') : row.laneShort),
            h('td', { className: `${TD} whitespace-nowrap` },
              h('div', {}, row.stage === '' ? row.columnLabel : `${row.stage} · ${row.status}`),
              h('div', { className: MUTED }, row.columnLabel)),
            h('td', { className: `${TD} whitespace-nowrap`, title: row.agent === '' ? undefined : `Agent profile: ${row.agent}` }, row.job === '' ? h('span', { className: MUTED }, '—') : row.job),
            h('td', { className: `${TD} whitespace-nowrap`, title: row.modelDetail, 'data-fallback': row.usedFallback ? '1' : undefined },
              row.model === '' ? h('span', { className: MUTED }, '—') : row.model, row.usedFallback ? h('span', { className: MUTED }, ' (fallback)') : null),
            h('td', { className: `${TD} text-right tabular-nums`, title: row.retries > 0 ? `${row.retries} failure(s) so far` : undefined }, String(row.revisions)),
            h('td', { className: `${TD} min-w-[160px] max-w-[320px]`, title: row.evidence },
              row.evidence === '' ? h('span', { className: MUTED }, '—')
                : row.evidenceUrl !== '' ? h('a', { className: LINK, href: row.evidenceUrl, target: '_blank', rel: 'noreferrer noopener' }, row.evidence)
                  : h('span', { className: 'block truncate' }, row.evidence)),
          )))),
        rows.length > shown.length
          ? h('div', { className: 'flex justify-center p-3' },
            h('button', { type: 'button', className: LINK, onClick: () => setLimit(current => current + PAGE), 'data-board-table-more': '' }, `Show more (+${rows.length - shown.length})`))
          : null),
      h('div', { className: `px-1 pt-2 ${MUTED}`, 'data-board-table-stat': '' }, `${rows.length} card(s)`))
  }
  return BoardTable
}
