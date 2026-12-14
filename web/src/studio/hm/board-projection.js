/* The HeyMogul view of the ONE unified Board (P03): which cards sit in which of the six columns, the Cancelled lane, the counts, and the text a person reads
   when they move a card. PURE (no React, no window), so Node tests import it directly.

   There is no second lifecycle here. The columns, the DSH states each one shows and what a drop into it means are the server's own definition
   (src/host/workflow-engine.js BOARD_PROJECTION, published on /state as `boardProjection`); this module only GROUPS cards by the `board.column` the server already
   derived for each card, and falls back to the same mapping when a card (an old payload) has none. Board Done never means approved, merged, deployed or released.
   Cancelled is not Done: it is its own lane, hidden by default, kept with its evidence and rationale, and excluded from every ordinary count. */

import { filterByRootType } from './root-type.js'

/** The columns, as the server publishes them. A built-in copy is the fallback so the Board still renders from an older /state; it is checked against the
 *  server's list by tests/p03-board-projection.test.mjs so the two cannot drift. */
export const FALLBACK_PROJECTION = Object.freeze([
  Object.freeze({ id: 'backlog', label: 'Backlog', states: Object.freeze(['clarify', 'design']), covers: 'Pending Clarification and Pending Design' }),
  Object.freeze({ id: 'ready', label: 'Ready', states: Object.freeze(['dev_ready']), covers: 'Pending Development' }),
  Object.freeze({ id: 'in_progress', label: 'In progress', states: Object.freeze(['dev']), covers: 'In Development' }),
  Object.freeze({ id: 'in_review', label: 'In review', states: Object.freeze(['review', 'test', 'accept']), covers: 'Pending Review, Pending Testing and Pending Acceptance' }),
  Object.freeze({ id: 'blocked', label: 'Blocked', states: Object.freeze([]), flag: 'blocked', covers: 'any card marked Blocked, whatever state it is in' }),
  Object.freeze({ id: 'done', label: 'Done', states: Object.freeze(['done']), covers: 'Done (completion conditions met: not approved, merged, deployed or released)' }),
])
export const CANCELLED = Object.freeze({ id: 'cancelled', label: 'Cancelled', covers: 'cancelled cards (kept with their evidence and rationale; NOT Done)' })

export const columnsOf = state => (Array.isArray(state?.boardProjection) && state.boardProjection.length > 0 ? state.boardProjection : FALLBACK_PROJECTION)

/** The column a card shows in: the server's derivation when present, else the same mapping computed here. */
export function columnOf(task, projection = FALLBACK_PROJECTION) {
  const given = String(task?.board?.column ?? '')
  if (given !== '') return given
  if (task?.v8?.cancelled) return CANCELLED.id
  if (task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false) return 'blocked'
  return projection.find(column => column.states.includes(String(task?.status ?? '')))?.id ?? projection[0]?.id ?? 'backlog'
}

const WEIGHT = { urgent: 0, normal: 1, relaxed: 2 }
const byImportance = (a, b) => (WEIGHT[a.priority] ?? 1) - (WEIGHT[b.priority] ?? 1) || Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0)

/**
 * Group the (already filtered) cards into the six columns plus the Cancelled lane.
 * `showCancelled` only decides whether the lane's cards are LISTED; the lane's count is always known so the toggle can say "Show cancelled (N)".
 * Active counts never include a cancelled card, and a cancelled card is never counted as Done.
 */
export function projectBoard(tasks, { projection = FALLBACK_PROJECTION, showCancelled = false } = {}) {
  const cols = projection.map(column => ({ ...column, tasks: [] }))
  const byId = new Map(cols.map(column => [column.id, column]))
  const cancelled = []
  for (const task of tasks ?? []) {
    const id = columnOf(task, projection)
    if (id === CANCELLED.id) { cancelled.push(task); continue }
    ;(byId.get(id) ?? cols[0]).tasks.push(task)
  }
  for (const column of cols) column.tasks.sort(byImportance)
  cancelled.sort(byImportance)
  const doneColumn = byId.get('done')
  const active = cols.filter(column => column.id !== 'done').reduce((sum, column) => sum + column.tasks.length, 0)
  return {
    columns: cols.map(column => ({ id: column.id, label: column.label, covers: column.covers, count: column.tasks.length, tasks: column.tasks })),
    cancelled: { ...CANCELLED, count: cancelled.length, tasks: showCancelled ? cancelled : [], hidden: !showCancelled && cancelled.length > 0 },
    counts: { total: (tasks ?? []).length - cancelled.length, active, done: doneColumn?.tasks.length ?? 0, cancelled: cancelled.length },
  }
}

/** Root Type + the shared filters, applied the same way for Kanban, Table and the counts. `filters` mirrors the Board's own filter state. */
export function scopeTasks(tasks, rootType) {
  return filterByRootType(tasks ?? [], rootType)
}

/**
 * The accessible column selector for a narrow screen (spec §13, P35): ONE column at a time, chosen from a tablist, with the count in the label and a text
 * summary of what the column covers. Returns { options, active } where active falls back to the first column that has cards, else the first column.
 */
export function mobileColumns(board, wanted = '') {
  const options = board.columns.map(column => ({ id: column.id, label: column.label, count: column.count, text: `${column.label}, ${column.count} card${column.count === 1 ? '' : 's'}`, covers: column.covers }))
  if (board.cancelled.count > 0) options.push({ id: CANCELLED.id, label: CANCELLED.label, count: board.cancelled.count, text: `Cancelled, ${board.cancelled.count} card${board.cancelled.count === 1 ? '' : 's'} (not Done)`, covers: CANCELLED.covers })
  const known = options.some(option => option.id === wanted)
  const active = known ? wanted : (options.find(option => option.count > 0 && option.id !== 'done')?.id ?? options[0].id)
  return { options, active }
}

/** The text of each way a move can end, for the Move-to menu rows and the toast (the server's own reason is shown verbatim for a refusal). */
export function moveOutcomeText(plan, columnLabel) {
  if (plan === undefined || plan === null) return { enabled: false, label: columnLabel, reason: 'Checking…' }
  if (plan.kind === 'refused') return { enabled: false, label: columnLabel, reason: plan.reason }
  if (plan.kind === 'noop') return { enabled: false, label: columnLabel, reason: plan.reason, current: true }
  if (plan.kind === 'block') return { enabled: true, label: `${columnLabel} (needs a reason)`, reason: plan.reason, needsReason: true }
  if (plan.kind === 'unblock') return { enabled: true, label: `${columnLabel} (clears Blocked)`, reason: plan.reason }
  // an ordinary move: say what it does ("Moves it to Pending Development.") so no option is a surprise
  return { enabled: true, label: columnLabel, reason: String(plan.reason ?? '') }
}

/**
 * What to tell the person after a move came back OK. A gate can redirect a move (the Design Gate sends a card to Design instead of Ready), so the text names the
 * column the card REALLY landed in, taken from the card the server returned, and says so when it differs from the one asked for.
 */
export function describeMoveResult(result, { requestedId, requestedLabel, code, projection = FALLBACK_PROJECTION }) {
  if (result?.noop) return { text: String(result.message ?? 'Nothing to do.'), landedId: requestedId, redirected: false }
  const landedId = result?.kind === 'status' ? columnOf(result.task ?? {}, projection) : requestedId
  const landedLabel = projection.find(entry => entry.id === landedId)?.label ?? requestedLabel
  const redirected = landedId !== requestedId
  const name = code ? `${code} → ` : ''
  return {
    landedId,
    redirected,
    text: redirected ? `${name}${landedLabel} (you asked for ${requestedLabel}; a gate redirected it)` : `${name}${requestedLabel}`,
  }
}

/** A short TEXT status for a card tile (never colour alone): what it is waiting on. */
export function cardStatusText(task, tasks = []) {
  if (task?.v8?.cancelled) return 'Cancelled — not Done'
  const open = Array.isArray(task?.v8view?.blockers_open) ? task.v8view.blockers_open : []
  // A blocked card's tile already prints its reason (the Board card shows it), so repeating it here would say it twice; the column says Blocked.
  if (task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false) return ''
  if (open.length > 0) {
    const names = open.slice(0, 2).map(id => tasks.find(entry => entry.id === id)?.code || id)
    return `Waiting for ${names.join(', ')}${open.length > 2 ? ` +${open.length - 2}` : ''}`
  }
  if (String(task?.status ?? '') === 'done') return 'Done (not released)'
  return ''
}
