// P03 Board projection model: grouping into the six columns + the Cancelled lane, counts, the mobile column selector and the move texts. Pure, deterministic.
import assert from 'node:assert/strict'
import test from 'node:test'

import { BOARD_PROJECTION, CANCELLED_LANE, planMove } from '../src/host/workflow-engine.js'
import { CANCELLED, FALLBACK_PROJECTION, cardStatusText, columnOf, columnsOf, mobileColumns, moveOutcomeText, projectBoard, scopeTasks } from '../web/src/studio/hm/board-projection.js'

const card = (id, extra = {}) => ({ id, code: id.toUpperCase(), title: id, status: 'dev', priority: 'normal', updatedAt: 1, v8: {}, ...extra })

test('the web fallback equals the server projection exactly (ids, labels, states, coverage), so an older /state renders the same Board', () => {
  assert.deepEqual(FALLBACK_PROJECTION.map(column => [column.id, column.label, [...column.states], column.covers, column.flag ?? null]),
    BOARD_PROJECTION.map(column => [column.id, column.label, [...column.states], column.covers, column.flag ?? null]))
  assert.deepEqual([CANCELLED.id, CANCELLED.label, CANCELLED.covers], [CANCELLED_LANE.id, CANCELLED_LANE.label, CANCELLED_LANE.covers])
  assert.equal(columnsOf({ boardProjection: [{ id: 'x', label: 'X', states: [] }] })[0].id, 'x', 'the server list wins when /state carries it')
  assert.equal(columnsOf({}), FALLBACK_PROJECTION)
  assert.equal(columnsOf({ boardProjection: [] }), FALLBACK_PROJECTION)
})

test('every DSH state lands in exactly one column, via the server field or the same mapping', () => {
  const expected = { clarify: 'backlog', design: 'backlog', dev_ready: 'ready', dev: 'in_progress', review: 'in_review', test: 'in_review', accept: 'in_review', done: 'done' }
  for (const [status, column] of Object.entries(expected)) assert.equal(columnOf(card('c', { status })), column, status)
  assert.equal(columnOf(card('c', { status: 'dev', board: { column: 'in_review' } })), 'in_review', 'the server\'s own column wins')
  assert.equal(columnOf(card('c', { status: 'dev', blocked: { reason: 'q' } })), 'blocked')
  assert.equal(columnOf(card('c', { status: 'done', v8: { cancelled: { at: 1 } } })), 'cancelled')
  assert.equal(columnOf(card('c', { status: 'weird' })), 'backlog', 'an unknown state falls back to the first column rather than vanishing')
})

test('projectBoard: six columns in order, priority then recency inside a column, and cancelled cards are their own lane', () => {
  const tasks = [
    card('a', { status: 'clarify', priority: 'relaxed', updatedAt: 9 }), card('b', { status: 'clarify', priority: 'urgent', updatedAt: 1 }), card('c', { status: 'clarify', priority: 'urgent', updatedAt: 5 }),
    card('d', { status: 'dev_ready' }), card('e', { status: 'review' }), card('f', { status: 'dev', blocked: { reason: 'q-9' } }), card('g', { status: 'done' }),
    card('h', { status: 'dev', v8: { cancelled: { at: 1, by: 'u', reason: 'superseded' } } }), card('i', { status: 'done', v8: { cancelled: { at: 2 } } }),
  ]
  const board = projectBoard(tasks)
  assert.deepEqual(board.columns.map(column => column.id), ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done'])
  assert.deepEqual(board.columns[0].tasks.map(task => task.id), ['c', 'b', 'a'], 'urgent first, newest first within a priority')
  assert.deepEqual(board.columns.map(column => column.count), [3, 1, 0, 1, 1, 1])
  assert.deepEqual(board.counts, { total: 7, active: 6, done: 1, cancelled: 2 }, 'cancelled is in NEITHER total, active nor done')
  assert.equal(board.cancelled.count, 2)
  assert.deepEqual(board.cancelled.tasks, [], 'hidden by default: listed only when asked for')
  assert.equal(board.cancelled.hidden, true)
  assert.ok(!board.columns.some(column => column.tasks.some(task => task.v8.cancelled)), 'a cancelled card is in no column, not even Done')
  const shown = projectBoard(tasks, { showCancelled: true })
  assert.deepEqual(shown.cancelled.tasks.map(task => task.id).sort(), ['h', 'i'])
  assert.equal(shown.cancelled.hidden, false)
  assert.deepEqual(shown.counts, board.counts, 'showing the lane does not change any count')
  assert.deepEqual(projectBoard([]).counts, { total: 0, active: 0, done: 0, cancelled: 0 })
})

test('scopeTasks applies Root Type, including the campaign projection, before anything is counted', () => {
  const tasks = [card('p', { rootType: 'pm_project' }), card('q', { rootType: 'process' }), card('r', { rootType: 'campaign' }), card('s')]
  assert.deepEqual(scopeTasks(tasks, 'campaign').map(task => task.id), ['r'])
  assert.deepEqual(scopeTasks(tasks, 'pm_project').map(task => task.id), ['p', 's'])
  assert.equal(projectBoard(scopeTasks(tasks, 'campaign')).counts.total, 1)
  assert.equal(scopeTasks(tasks, '').length, 4)
})

test('mobile column selector: one column at a time, counts in the accessible name, Cancelled offered only when there is one, a sensible default', () => {
  const board = projectBoard([card('a', { status: 'clarify' }), card('b', { status: 'dev' }), card('c', { status: 'dev' }), card('g', { status: 'done' }), card('x', { v8: { cancelled: { at: 1 } } })])
  const { options, active } = mobileColumns(board)
  assert.deepEqual(options.map(option => option.id), ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'])
  assert.equal(active, 'backlog', 'the default is the first non-Done column that has cards')
  assert.equal(options.find(option => option.id === 'in_progress').text, 'In progress, 2 cards')
  assert.equal(options.find(option => option.id === 'backlog').text, 'Backlog, 1 card')
  assert.equal(options.find(option => option.id === 'cancelled').text, 'Cancelled, 1 card (not Done)')
  assert.equal(mobileColumns(board, 'in_progress').active, 'in_progress')
  assert.equal(mobileColumns(board, 'nope').active, 'backlog', 'an unknown wish falls back, it does not break')
  assert.ok(!mobileColumns(projectBoard([card('a')])).options.some(option => option.id === 'cancelled'), 'no Cancelled option when nothing is cancelled')
  assert.equal(mobileColumns(projectBoard([])).active, 'backlog', 'an empty Board still has an active column')
  assert.match(options.find(option => option.id === 'done').covers, /not approved, merged, deployed or released/)
})

test('move texts: a refusal is shown verbatim and disabled, a no-op is marked current, a block asks for a reason', () => {
  const task = { id: 't', status: 'dev', v8: { head_commit_sha: 'a'.repeat(40), dod_gate: { status: 'Passed' } } }
  const refused = moveOutcomeText(planMove(task, 'done'), 'Done')
  assert.equal(refused.enabled, false)
  assert.match(refused.reason, /Board Done is not a drag target/)
  const current = moveOutcomeText(planMove(task, 'in_progress'), 'In progress')
  assert.deepEqual([current.enabled, current.current], [false, true])
  const block = moveOutcomeText(planMove(task, 'blocked'), 'Blocked')
  assert.deepEqual([block.enabled, block.needsReason, block.label], [true, true, 'Blocked (needs a reason)'])
  const toReview = moveOutcomeText(planMove(task, 'in_review'), 'In review')
  assert.equal(toReview.enabled, true)
  assert.match(toReview.reason, /^Moves it to Pending Review/, 'an ordinary enabled move says what it does')
  assert.match(moveOutcomeText(planMove({ ...task, status: 'dev_ready' }, 'backlog'), 'Backlog').reason, /^Moves it to Pending Clarification\.$/, 'including a plain Backlog move (it had no text before)')
  assert.equal(moveOutcomeText(undefined, 'X').enabled, false, 'until the preview answers nothing is offered')
  const unblock = moveOutcomeText(planMove({ ...task, blocked: { reason: 'q' } }, 'in_progress'), 'In progress')
  assert.match(unblock.label, /clears Blocked/)
})

test('card status text says what a card waits on in WORDS (never colour alone), and cancelled is never "Done"', () => {
  const blocker = { id: 'b1', code: 'TASK-14', status: 'review' }
  assert.equal(cardStatusText(card('c', { v8view: { blockers_open: ['b1'] } }), [blocker]), 'Waiting for TASK-14')
  assert.equal(cardStatusText(card('c', { v8view: { blockers_open: ['b1', 'x', 'y'] } }), [blocker]), 'Waiting for TASK-14, x +1')
  assert.equal(cardStatusText(card('c', { blocked: { reason: 'q-9' }, blockedReason: 'Blocked by q-9' })), '', 'the tile already prints a blocked card\'s reason: not repeated')
  assert.equal(cardStatusText(card('c', { v8: { cancelled: { at: 1 } } })), 'Cancelled — not Done')
  assert.equal(cardStatusText(card('c', { status: 'done' })), 'Done (not released)', 'Board Done is stated as not released')
  assert.equal(cardStatusText(card('c')), '')
})

test('after a move the toast names where the card REALLY landed: a gate redirect (Design Gate sends Ready to Design) is said out loud, a plain move is not', async () => {
  const { describeMoveResult } = await import('../web/src/studio/hm/board-projection.js')
  const ask = { requestedId: 'ready', requestedLabel: 'Ready', code: 'TASK-16' }
  assert.deepEqual(describeMoveResult({ ok: true, kind: 'status', task: { status: 'dev_ready' } }, ask), { landedId: 'ready', redirected: false, text: 'TASK-16 → Ready' })
  const redirected = describeMoveResult({ ok: true, kind: 'status', task: { status: 'design' } }, ask)
  assert.deepEqual([redirected.landedId, redirected.redirected], ['backlog', true])
  assert.equal(redirected.text, 'TASK-16 → Backlog (you asked for Ready; a gate redirected it)')
  assert.equal(describeMoveResult({ ok: true, noop: true, message: 'Already in Ready.' }, ask).text, 'Already in Ready.', 'a no-op repeats the server sentence')
  assert.equal(describeMoveResult({ ok: true, kind: 'unblock', task: { status: 'dev' } }, { requestedId: 'in_progress', requestedLabel: 'In progress', code: '' }).text, 'In progress', 'unblocking stays where it was asked')
  assert.equal(describeMoveResult({ ok: true, kind: 'status', task: { status: 'dev' } }, { requestedId: 'in_progress', requestedLabel: 'In progress', code: '' }).text, 'In progress')
})
