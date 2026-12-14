/* The NARROW presentation of the Board's Table view (P03, spec §13: "Convert wide tables to cards or an equivalent accessible presentation").
   Below 640px the ten-column table is replaced by ONE CARD PER ROW; this file is the PURE model of those cards (no React, no window, no BoardUI), so Node tests
   import it directly. board-table.js draws it.

   It adds no second source of truth: every value comes from the same rows the wide table shows (tableRows), the order from the same sortRows, and the one-line
   status from the Kanban's cardStatusText. Done here never means approved, merged, deployed or released, and Cancelled is not Done.

   board-table.js imports this module and this module imports board-table.js's pure exports. Each side only uses the other's exports inside functions (never at
   module top level), so the ES-module cycle is safe whichever file is loaded first. */

import { TABLE_COLUMNS, sortRows, tableRows } from '../board-table.js'
import { CANCELLED, cardStatusText, columnsOf } from './board-projection.js'

export const NARROW_WIDTH = 640
export const UNASSIGNED = 'Unassigned'
export const NOT_SET = 'Not set'

const text = value => String(value ?? '').trim()

/** The owner as words: the card's owner (a string, or an object with a label), else "Unassigned". */
function ownerOf(task) {
  const owner = task?.owner
  const label = typeof owner === 'string' ? owner : text(owner?.label ?? owner?.name)
  return text(label) === '' ? UNASSIGNED : text(label)
}

/** The Board column as TEXT: the server's `board.column` when present (labelled from the projection), else the status label the wide table shows. */
function columnOf(task, row, state) {
  const given = text(task?.board?.column)
  if (given === '') return { id: row.columnId, label: row.columnLabel }
  if (given === CANCELLED.id) return { id: given, label: CANCELLED.label }
  const found = columnsOf(state).find(column => column.id === given)
  return { id: given, label: found?.label ?? given }
}

/** The "Sort by" choices: the same ten columns the wide table can sort by, in the same order. */
export function sortOptions() {
  return TABLE_COLUMNS.map(column => ({ value: column.id, label: column.label }))
}

/** The one-line status. A narrow card has no Board card above it that prints the blocked reason, so the reason is said here in words; every other rule is the Kanban's own. */
function statusOf(task, all) {
  if (task?.v8?.cancelled) return 'Cancelled — not Done'
  if (task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false) {
    return `Blocked: ${text(task.blockedReason ?? task.blocked?.reason ?? 'waiting for a decision').slice(0, 90)}`
  }
  return cardStatusText(task, all)
}

/** One card per row. `tasks` is the whole card list (parent and blocker lookup); `state` carries the column labels. */
export function cardRowModel(task, tasks, state = {}) {
  const all = Array.isArray(tasks) ? tasks : (Array.isArray(state?.tasks) ? state.tasks : [])
  const context = { ...(state ?? {}), tasks: all }
  const row = tableRows([task], context)[0]
  const cancelled = Boolean(task?.v8?.cancelled)
  const dash = value => (text(value) === '' ? NOT_SET : String(value))
  return {
    code: row.code,
    id: String(task?.id ?? ''),
    title: row.title,
    column: columnOf(task, row, context),
    workType: row.workType,
    owner: ownerOf(task),
    statusText: statusOf(task, all),
    details: [
      { label: 'Execution lane', value: dash(row.lane) },
      { label: 'Current job', value: dash(row.job) },
      { label: 'Revisions', value: String(row.revisions) },
      { label: 'Evidence ref', value: dash(row.evidence), ...(row.evidenceUrl === '' ? {} : { href: row.evidenceUrl }) },
      { label: 'Configured model', value: dash(row.model) + (row.usedFallback ? ' (fallback model in use)' : '') },
      { label: 'Parent ID', value: dash(row.parent) },
    ],
    cancelled,
    blocked: row.blocked,
  }
}

/** The cards in the order the wide table would list them for the same sort state ({ column, direction }). */
export function cardModels(tasks, state, sort = { column: 'status', direction: 'asc' }) {
  const all = Array.isArray(state?.tasks) ? state.tasks : tasks
  const rows = sortRows(tableRows(tasks, state), sort.column, sort.direction)
  return rows.map(row => cardRowModel(row.task, all, state))
}

/** The sentence a screen reader hears after the sort changes. */
export function sortAnnouncement(sort) {
  const label = TABLE_COLUMNS.find(column => column.id === sort.column)?.label ?? sort.column
  return `Sorted by ${label}, ${sort.direction === 'desc' ? 'descending' : 'ascending'}.`
}
