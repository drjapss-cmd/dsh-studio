/* The HeyMogul Kanban of the ONE unified Board (P03): six columns over the single DSH lifecycle, a Cancelled lane, a keyboard-and-touch "Move to" menu that shows every
   refusal BEFORE it is chosen, and an accessible one-column-at-a-time presentation on a narrow screen. It renders the cards the Board hands it (already scoped by Root
   Type and the shared filters) with the Board's own Card, so card detail and every write path are the same whichever sidebar projection opened the Board.

   All rules live elsewhere: grouping in board-projection.js (pure, tested), what a move means in src/host/workflow-engine.js (planMove) behind POST /task/move.
   This file only draws them. Board Done never means approved, merged, deployed or released, and Cancelled is not Done. */

import { client } from '../context.js'
import { CANCELLED, cardStatusText, columnsOf, describeMoveResult, mobileColumns, moveOutcomeText, projectBoard } from './board-projection.js'
import { CopyId } from './copy-id.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
const CHIP = 'inline-flex max-w-full items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold'
const NARROW = 640

/** Accent per column: a top bar plus the column NAME, so colour is never the only signal. */
const ACCENT = {
  backlog: 'border-t-zinc-400', ready: 'border-t-blue-500', in_progress: 'border-t-cyan-500', in_review: 'border-t-yellow-500', blocked: 'border-t-rose-500', done: 'border-t-zinc-600', cancelled: 'border-t-slate-400',
}

/** True while the element is narrower than `limit` px. Uses the element's own width (not the window), so the Phone preview frame behaves like a phone. */
function useNarrow(ref, limit = NARROW) {
  const { React } = client()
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

/** One full sentence for a refused move, shown as text in a live region AND as a toast. */
const refusalOf = error => String(error?.payload?.message ?? error?.message ?? 'The move was refused.')

/** The "Move to" menu of ONE card. Each row says what would happen; a refusal is shown in words and disabled. The preview is read-only (writes nothing). */
function MoveMenu({ task, columns, narrow, onMoved, announce }) {
  const { h, React, api, toast } = client()
  const [open, setMenuOpen] = React.useState(false)
  const [plans, setPlans] = React.useState(null)
  const [error, setError] = React.useState('')
  const [reasonFor, setReasonFor] = React.useState('')
  const [reason, setReason] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const trigger = React.useRef(null)
  const menu = React.useRef(null)
  const close = React.useCallback((restore = true) => {
    setMenuOpen(false); setReasonFor(''); setReason('')
    if (restore && trigger.current !== null) trigger.current.focus()
  }, [])
  React.useEffect(() => {
    if (!open) return undefined
    let alive = true
    setPlans(null); setError('')
    api('/task/move', { id: task.id, preview: true })
      .then(result => { if (alive) setPlans(result.plans ?? {}) })
      .catch(cause => { if (alive) setError(refusalOf(cause)) })
    const onKey = event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(true); return }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const items = [...(menu.current?.querySelectorAll('[role="menuitem"]') ?? [])]
      if (items.length === 0) return
      event.preventDefault()
      const at = items.indexOf(document.activeElement)
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus()
    }
    const onDown = event => { if (menu.current !== null && !menu.current.contains(event.target) && event.target !== trigger.current) close(false) }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    return () => { alive = false; document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown, true) }
  }, [open, task.id])
  React.useEffect(() => {
    if (open && plans !== null) menu.current?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus()
  }, [open, plans === null])

  const choose = async (column, outcome) => {
    if (!outcome.enabled || busy) return
    if (outcome.needsReason && reasonFor !== column.id) { setReasonFor(column.id); return }
    setBusy(true)
    try {
      const result = await api('/task/move', { id: task.id, column: column.id, ...(outcome.needsReason ? { reason: reason.trim() } : {}) })
      const { text } = describeMoveResult(result, { requestedId: column.id, requestedLabel: column.label, code: task.code || task.id, projection: columns })
      announce(text); toast(text)
      close(false)
      await onMoved()
    } catch (cause) {
      const text = refusalOf(cause)
      announce(`Not moved. ${text}`); toast(text, 'error'); setError(text)
    } finally { setBusy(false) }
  }

  const targetSize = narrow ? 'min-h-11' : 'min-h-9'
  return h('div', { className: 'relative' },
    h('button', {
      ref: trigger, type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': open ? 'true' : 'false', 'data-hm-move': task.id,
      className: `inline-flex ${targetSize} w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 ${FOCUS}`,
      'aria-label': `Move ${task.code || task.id} to another column`,
      onClick: () => (open ? close(true) : setMenuOpen(true)),
    }, 'Move to…'),
    open
      ? h('div', {
        ref: menu, role: 'menu', 'aria-label': `Move ${task.code || task.id} to`, 'data-hm-move-menu': task.id,
        className: 'absolute left-0 right-0 z-30 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900',
      },
      error !== '' ? h('div', { role: 'alert', className: 'm-1 rounded-lg bg-rose-50 px-2 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950 dark:text-rose-200', 'data-hm-move-error': '' }, error) : null,
      plans === null && error === '' ? h('div', { role: 'status', className: 'px-2 py-2 text-[11px] text-slate-500 dark:text-slate-400' }, 'Checking what each column would do…') : null,
      plans === null ? null : columns.map(column => {
        const outcome = moveOutcomeText(plans[column.id], column.label)
        return h('div', { key: column.id, className: 'px-1 py-0.5' },
          h('button', {
            type: 'button', role: 'menuitem', 'aria-disabled': outcome.enabled ? undefined : 'true', 'data-hm-move-option': column.id, 'data-hm-move-state': outcome.enabled ? 'allowed' : (outcome.current ? 'current' : 'refused'),
            className: `flex ${targetSize} w-full flex-col items-start justify-center rounded-lg px-2 py-1 text-left ${outcome.enabled ? 'text-slate-900 hover:bg-indigo-50 dark:text-slate-100 dark:hover:bg-indigo-950' : 'cursor-not-allowed text-slate-500 dark:text-slate-400'} ${FOCUS}`,
            onClick: () => void choose(column, outcome),
          },
          h('span', { className: 'text-xs font-semibold' }, `${outcome.label}${outcome.current ? ' · current' : ''}`),
          outcome.reason !== '' ? h('span', { className: 'text-[11px] font-normal leading-snug text-slate-600 dark:text-slate-300', 'data-hm-move-reason': '' }, outcome.enabled ? outcome.reason : `Not available: ${outcome.reason}`) : null),
          reasonFor === column.id
            ? h('div', { className: 'flex flex-col gap-1 px-2 pb-2' },
              h('label', { className: 'text-[11px] font-semibold text-slate-700 dark:text-slate-200', htmlFor: `hm-block-${task.id}` }, 'Where is it stuck?'),
              h('input', { id: `hm-block-${task.id}`, type: 'text', value: reason, maxLength: 500, autoFocus: true, onChange: event => setReason(event.target.value), 'data-hm-block-reason': '',
                className: `min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 ${FOCUS}` }),
              h('button', { type: 'button', disabled: reason.trim() === '' || busy, onClick: () => void choose(column, outcome), 'data-hm-block-confirm': '',
                className: `min-h-11 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 ${FOCUS}` }, reason.trim() === '' ? 'Say where it is stuck to continue' : 'Mark Blocked'))
            : null)
      }))
      : null)
}

/** A cancelled card in its own lane: distinct, muted, with the rationale and "evidence kept"; opening it shows the full record. Never draggable. */
function CancelledTile({ task, onOpen }) {
  const { h } = client()
  const why = task.v8?.cancelled ?? {}
  return h('div', { className: 'flex flex-col gap-1 rounded-xl border border-dashed border-slate-300 bg-slate-100/70 p-3 dark:border-slate-600 dark:bg-slate-800/60', 'data-hm-cancelled-card': task.id },
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      h('span', { className: `${CHIP} bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100` }, 'Cancelled — not Done'),
      h('span', { className: 'text-[11px] text-slate-600 dark:text-slate-300' }, task.code || task.id)),
    h('button', { type: 'button', onClick: () => onOpen(task.id), 'data-kanban-card': task.id,
      className: `min-h-11 rounded-lg px-1 text-left text-sm font-semibold text-slate-700 underline decoration-slate-400 decoration-dotted underline-offset-2 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white ${FOCUS}` }, task.title),
    h('p', { className: 'text-[11px] leading-snug text-slate-700 dark:text-slate-300' }, `Why: ${String(why.reason ?? 'no reason recorded')}`),
    h('p', { className: 'text-[11px] text-slate-600 dark:text-slate-400' }, `${why.by ? `By ${why.by}. ` : ''}Its evidence, history and run ids are kept. A cancelled card never moves again.`),
    h(CopyId, { value: task.id, head: 24, label: 'card id' }))
}

export function createProjectedKanban({ Card }) {
  function ProjectedKanban({ state, tasks, showCancelled, onOpen, onChanged, onPickRequirement, onPickProject, config, forceNarrow }) {
    const { h, React, api, toast } = client()
    const root = React.useRef(null)
    const measured = useNarrow(root)
    const narrow = typeof forceNarrow === 'boolean' ? forceNarrow : measured // forceNarrow is a test seam: server render cannot measure a width
    const projection = columnsOf(state)
    const board = React.useMemo(() => projectBoard(tasks, { projection, showCancelled }), [tasks, state?.boardProjection, showCancelled])
    const [picked, setPicked] = React.useState('')
    const [announcement, setAnnouncement] = React.useState('')
    const [dragOver, setDragOver] = React.useState('')
    const mobile = mobileColumns(board, picked)
    const requirements = state.requirements ?? []
    const allTasks = state.tasks ?? []

    const moveTo = async (id, column) => {
      try {
        const result = await api('/task/move', { id, column })
        const label = projection.find(entry => entry.id === column)?.label ?? column
        const { text } = describeMoveResult(result, { requestedId: column, requestedLabel: label, code: '', projection })
        setAnnouncement(text); toast(text)
        await onChanged()
      } catch (cause) {
        const text = refusalOf(cause)
        setAnnouncement(`Not moved. ${text}`); toast(text, 'error')
      }
    }

    const tile = (task, { inMobile }) => h('div', { key: task.id, className: 'flex flex-col gap-1', 'data-hm-card': task.id, 'data-hm-card-column': board.columns.find(column => column.tasks.includes(task))?.id ?? '' },
      h(Card, { task, onOpen, config, requirements, onPickRequirement, onPickProject }),
      (() => {
        const status = cardStatusText(task, allTasks)
        return status === '' ? null : h('p', { className: 'px-1 text-[11px] leading-snug text-slate-700 dark:text-slate-300', 'data-hm-card-status': '' }, status)
      })(),
      h(MoveMenu, { task, columns: projection, narrow: inMobile, onMoved: onChanged, announce: setAnnouncement }))

    const columnBody = column => (column.tasks.length === 0
      ? h('p', { className: 'px-2 py-6 text-center text-xs text-slate-600 dark:text-slate-400', 'data-hm-column-empty': column.id },
        column.id === 'done' ? 'Nothing is Done yet. Done is not release.' : 'No cards here.')
      : column.tasks.map(task => tile(task, { inMobile: narrow })))

    const lane = board.cancelled.count === 0 ? null : h('section', { className: 'rounded-2xl border border-dashed border-slate-300 p-3 dark:border-slate-600', 'aria-label': 'Cancelled cards', 'data-hm-cancelled-lane': '' },
      h('h3', { className: 'text-sm font-bold text-slate-800 dark:text-slate-100' }, `Cancelled (${board.cancelled.count}) — not Done`),
      h('p', { className: 'mb-2 text-[11px] text-slate-600 dark:text-slate-300' }, CANCELLED.covers),
      showCancelled
        ? h('div', { className: 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3' }, board.cancelled.tasks.map(task => h(CancelledTile, { key: task.id, task, onOpen })))
        : h('p', { className: 'text-xs text-slate-700 dark:text-slate-300' }, `${board.cancelled.count} cancelled card${board.cancelled.count === 1 ? ' is' : 's are'} hidden by default and ${board.cancelled.count === 1 ? 'is' : 'are'} not counted as active work or as Done. Use "Show cancelled" above to list them.`))

    const summary = h('p', { className: 'px-4 pt-2 text-[11px] text-slate-700 dark:text-slate-300', 'data-hm-board-summary': '' },
      `Active ${board.counts.active} · Done ${board.counts.done} (Done is not release) · Cancelled ${board.counts.cancelled}${showCancelled || board.counts.cancelled === 0 ? '' : ' (hidden)'}`)

    const live = h('div', { className: 'sr-only', role: 'status', 'aria-live': 'polite', 'data-hm-board-live': '' }, announcement)

    if (narrow) {
      const active = board.columns.find(column => column.id === mobile.active)
      return h('div', { ref: root, className: 'flex min-h-0 flex-1 flex-col', 'data-hm-kanban': 'mobile', 'data-hm-board': 'projection' },
        summary, live,
        h('div', { role: 'tablist', 'data-hm-tabs': 'board-columns', 'aria-label': 'Board columns', className: 'sticky top-0 z-10 flex flex-none gap-2 overflow-x-auto bg-white px-4 py-2 dark:bg-slate-900' },
          mobile.options.map(option => h('button', {
            key: option.id, type: 'button', role: 'tab', id: `hm-col-tab-${option.id}`, 'aria-selected': option.id === mobile.active ? 'true' : 'false', 'aria-controls': 'hm-col-panel', 'aria-label': option.text, 'data-hm-column-tab': option.id,
            tabIndex: option.id === mobile.active ? 0 : -1,
            onKeyDown: event => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
              event.preventDefault()
              const at = mobile.options.findIndex(item => item.id === mobile.active)
              const next = mobile.options[(at + (event.key === 'ArrowRight' ? 1 : mobile.options.length - 1)) % mobile.options.length].id
              setPicked(next)
              // roving tabindex: the focus follows the selection, otherwise a keyboard user keeps pressing a tab that is no longer the active one
              window.requestAnimationFrame(() => document.getElementById(`hm-col-tab-${next}`)?.focus())
            },
            className: `inline-flex min-h-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold ${option.id === mobile.active ? 'border-indigo-600 bg-indigo-600 text-white dark:bg-indigo-500' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'} ${FOCUS}`,
            onClick: () => setPicked(option.id),
          }, option.label, h('span', { className: 'rounded-full bg-black/10 px-1.5 text-[10px] tabular-nums dark:bg-white/15' }, String(option.count))))),
        h('div', { id: 'hm-col-panel', role: 'tabpanel', 'aria-labelledby': `hm-col-tab-${mobile.active}`, className: 'min-h-0 flex-1 overflow-y-auto px-4 pb-4', 'data-hm-column-panel': mobile.active },
          mobile.active === CANCELLED.id
            ? (showCancelled ? h('div', { className: 'flex flex-col gap-2' }, board.cancelled.tasks.map(task => h(CancelledTile, { key: task.id, task, onOpen }))) : h('p', { className: 'py-4 text-xs text-slate-700 dark:text-slate-300' }, 'Cancelled cards are hidden. Use "Show cancelled" above to list them.'))
            : h('div', { className: 'flex flex-col gap-3' },
              h('p', { className: 'text-[11px] text-slate-600 dark:text-slate-300' }, `${active.label} covers ${active.covers}.`),
              columnBody(active))))
    }

    return h('div', { ref: root, className: 'flex min-h-0 flex-1 flex-col', 'data-hm-kanban': 'desktop', 'data-hm-board': 'projection' },
      summary, live,
      h('div', { className: 'flex min-h-0 flex-1 items-stretch gap-2 overflow-x-auto overflow-y-auto p-4', tabIndex: 0, 'aria-label': 'Board columns, scroll horizontally or use the arrow keys',
        onKeyDown: event => { if (event.target === event.currentTarget && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) { event.preventDefault(); event.currentTarget.scrollBy({ left: event.key === 'ArrowRight' ? 260 : -260, behavior: 'smooth' }) } } },
      board.columns.map(column => h('section', {
        key: column.id, 'aria-labelledby': `hm-col-${column.id}`, 'data-board-column': column.id, 'data-hm-board-column': column.id, 'data-col': column.id,
        className: `flex min-w-[160px] max-w-[320px] flex-[1_1_0] flex-col overflow-hidden rounded-2xl border border-t-2 border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 ${ACCENT[column.id] ?? ''} ${dragOver === column.id ? 'ring-2 ring-indigo-500' : ''}`,
        onDragOver: event => { event.preventDefault(); if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'; setDragOver(column.id) },
        onDragLeave: () => setDragOver(''),
        onDrop: event => {
          event.preventDefault(); setDragOver('')
          const id = event.dataTransfer === null ? '' : event.dataTransfer.getData('text/plain')
          if (id !== '' && id !== undefined) void moveTo(id, column.id)
        },
      },
      h('header', { className: 'flex flex-none flex-col gap-0.5 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900' },
        h('div', { className: 'flex items-center gap-2' },
          h('h3', { id: `hm-col-${column.id}`, className: 'min-w-0 truncate text-sm font-bold text-slate-900 dark:text-slate-100' }, column.label),
          h('span', { className: 'ml-auto min-w-6 rounded-full border border-slate-200 px-2 text-center text-xs font-semibold tabular-nums text-slate-700 dark:border-slate-600 dark:text-slate-200', 'data-hm-column-count': column.id, 'aria-label': `${column.count} card${column.count === 1 ? '' : 's'}` }, String(column.count))),
        h('p', { className: 'text-[11px] leading-snug text-slate-600 dark:text-slate-300', 'data-hm-column-covers': '' }, column.covers)),
      h('div', { className: 'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-2', 'data-board-column-body': '' }, columnBody(column))))),
      lane ? h('div', { className: 'max-h-[45%] flex-none overflow-y-auto px-4 pb-4' }, lane) : null)
  }
  return ProjectedKanban
}
