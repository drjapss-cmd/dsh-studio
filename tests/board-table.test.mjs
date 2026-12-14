// Board Table view: pure row model + the wiring contract (Kanban | Table toggle on the Board).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { TABLE_COLUMNS, firstUrl, sortRows, tableRows } from '../web/src/studio/board-table.js'
import { defaultConfig } from '../src/host/domain.js'
import { publicV8, sanitizeV8Card } from '../src/host/v8-card.js'

const config = defaultConfig()
const statuses = [{ id: 'clarify', label: 'Pending Clarification' }, { id: 'dev', label: 'In Development' }, { id: 'review', label: 'Pending Review' }, { id: 'done', label: 'Done' }]
function card(id, overrides = {}) {
  const task = { id, code: id.toUpperCase(), title: `Card ${id}`, status: 'dev', domain: 'Software', type: 'dev', blocked: null, tags: [], ...overrides }
  task.v8 = sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, ...(overrides.v8 ?? {}) }, task)
  task.v8view = publicV8(task, config.v8)
  return task
}

test('the table has exactly the requested columns, in order', () => {
  assert.deepEqual(TABLE_COLUMNS.map(column => column.label), ['Card ID', 'Parent ID', 'Work Type', 'Title', 'Execution Lane', 'Stage / Status', 'Current Job', 'Configured model', 'Revisions', 'Evidence Ref'])
})

test('rows are built from the server-computed v8 view: parent code, lane, stage/status, job, model, revisions, evidence', () => {
  const parent = card('p1', { code: 'CARD-102', title: 'Date filter', status: 'review' })
  const child = card('c1', { code: 'CARD-102A', parent: 'p1', title: 'Validate dates', v8: { parent_card_id: 'p1', work_type: 'Requirement / Subtask', execution_lane: 'Fast Lane', revision_count: 2, retry_count: 1, evidence_ref: 'PR #418 | https://github.com/acme/app/pull/418' } })
  const state = { statuses, tasks: [parent, child] }
  const [row] = tableRows([child], state)
  assert.equal(row.code, 'CARD-102A')
  assert.equal(row.parent, 'CARD-102', 'the parent shows its card code, not its internal id')
  assert.equal(row.parentTitle, 'Date filter')
  assert.equal(row.workType, 'Requirement / Subtask')
  assert.equal(row.lane, 'Fast Lane')
  assert.equal(row.laneShort, 'Fast')
  assert.equal(row.stage, 'Build / Draft')
  assert.equal(row.status, 'In Progress')
  assert.equal(row.columnLabel, 'In Development')
  assert.equal(row.job, 'JOB-CODE-API')
  assert.equal(row.model, 'anthropic/claude-sonnet-5.5', 'after one failure the fallback model is in use')
  assert.equal(row.usedFallback, true)
  assert.match(row.modelDetail, /openai\/codex \(primary\) \/ anthropic\/claude-sonnet-5\.5 \(fallback\)/)
  assert.equal(row.revisions, 2)
  assert.equal(row.evidenceUrl, 'https://github.com/acme/app/pull/418')
})

test('a legacy card without a v8 view still renders (empty cells, never a crash)', () => {
  const [row] = tableRows([{ id: 'old', title: 'Legacy', status: 'done' }], { statuses })
  assert.deepEqual([row.code, row.parent, row.workType, row.lane, row.job, row.model, row.revisions, row.evidence], ['old', '', '', '', '', '', 0, ''])
  assert.equal(row.columnLabel, 'Done')
})

test('sorting: by column order, text, numbers; empty values always last; stable for ties', () => {
  const a = card('a', { title: 'Bravo', status: 'review', v8: { revision_count: 3 } })
  const b = card('b', { title: 'alpha', status: 'clarify', v8: { revision_count: 1 } })
  const c = card('c', { title: 'Charlie', status: 'dev', v8: { revision_count: 1, parent_card_id: 'a' }, parent: 'a' })
  const rows = tableRows([a, b, c], { statuses, tasks: [a, b, c] })
  assert.deepEqual(sortRows(rows, 'status').map(row => row.id), ['b', 'c', 'a'], 'column order, not alphabetical')
  assert.deepEqual(sortRows(rows, 'status', 'desc').map(row => row.id), ['a', 'c', 'b'])
  assert.deepEqual(sortRows(rows, 'title').map(row => row.id), ['b', 'a', 'c'], 'case-insensitive')
  assert.deepEqual(sortRows(rows, 'revisions').map(row => row.id), ['b', 'c', 'a'], 'ties keep the incoming order')
  assert.deepEqual(sortRows(rows, 'parent').map(row => row.id), ['c', 'a', 'b'], 'cards without a parent sort last')
  assert.deepEqual(sortRows(rows, 'parent', 'desc').map(row => row.id), ['c', 'a', 'b'], '... in both directions')
  assert.equal(sortRows(rows, 'nope'), rows)
  assert.equal(firstUrl('PR #1 | https://ci.example/run/9) done'), 'https://ci.example/run/9')
})

test('wiring: the Board has a Kanban | Table toggle, remembers it, and the Table reuses the filtered cards', () => {
  const board = readFileSync(new URL('../web/src/studio/board.js', import.meta.url), 'utf8')
  assert.match(board, /createBoardTable\(\{ h, React \}\)/)
  assert.match(board, /data-board-view-toggle/)
  assert.match(board, /'aria-pressed': view === mode/)
  assert.match(board, /mode === 'kanban' \? 'Kanban' : 'Table'/)
  assert.match(board, /localStorage\.setItem\(VIEW_KEY, next\)/)
  // classic mode: exactly the cards the Kanban columns hold; HeyMogul projection mode: the same filtered set, in projection order, with the cancelled lane only when shown
  assert.match(board, /view === 'table'\s*\? h\(BoardTable, \{\s*tasks: projection\s*\? projected\.columns\.flatMap\(column => column\.tasks\)\.concat\(showCancelled \? projected\.cancelled\.tasks : \[\]\)\s*: \(state\.statuses \?\? \[\]\)\.flatMap\(column => byStatus\.get\(column\.id\) \?\? \[\]\)/, 'the Table shows the same filtered cards as the Kanban columns')
  const table = readFileSync(new URL('../web/src/studio/board-table.js', import.meta.url), 'utf8')
  assert.match(table, /'aria-sort'/, 'sortable headers expose their state')
  assert.match(table, /data-open-card/, 'a row opens the card drawer')
  assert.ok(!/from '\.\.\/boardui/.test(table), 'the row model must stay importable in plain Node')
})

test('narrow presentation: the table keeps its sortable wide form and gains a measured, card-per-row narrow form', () => {
  const table = readFileSync(new URL('../web/src/studio/board-table.js', import.meta.url), 'utf8')
  assert.match(table, /from '\.\/hm\/board-table-cards\.js'/, 'the narrow model lives in hm/board-table-cards.js')
  assert.match(table, /new ResizeObserver\(measure\)/, 'the element measures its OWN width')
  assert.match(table, /typeof forceNarrow === 'boolean'/, 'forceNarrow is the server-render test seam')
  assert.match(table, /'data-open-card': model\.id/, 'a narrow card opens the same drawer')
  assert.match(table, /'aria-pressed': sort\.direction === 'desc'/, 'the narrow direction button exposes its state')
  assert.deepEqual(TABLE_COLUMNS.map(column => column.id), ['code', 'parent', 'workType', 'title', 'lane', 'status', 'job', 'model', 'revisions', 'evidence'], 'column ids (the narrow Sort by options) are unchanged')
})
