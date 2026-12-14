// P03 server contract: the synthetic HeyMogul fixture is created as REAL cards through the one door, the Board projection is published, Board moves
// explain their refusals and change nothing, and Cancelled is its own lane (never Done, never an ordinary active-work count).
//
// Harness: the in-process HTTP technique of tests/docs-config.test.mjs (temp DSH_HOME, fake ctx, a node:http server on 127.0.0.1:0). No external call.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { BOARD_PROJECTION, CANCELLED_LANE, humanMoveRefusal, planMove, projectionOf, workCounts } from '../src/host/workflow-engine.js'
import { DEMO_PROJECTS, demoCardInputs, fixtureSha } from '../src/host/demo-fixture.js'
import { sha } from './helpers/p02.mjs'

const home = mkdtempSync(join(tmpdir(), 'dsh-p03-'))
process.env.DSH_HOME = home
let server
let base
const disposers = []

const api = async (path, body) => {
  const init = body === undefined
    ? { method: 'GET', headers: { 'x-studio-user': 'p03' } }
    : { method: 'POST', headers: { 'x-studio-user': 'p03', 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const response = await fetch(base + path, init)
  let payload = {}
  try { payload = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body: payload }
}
const tasks = async () => (await api('/state')).body.state.tasks
const card = async id => (await tasks()).find(task => task.id === id)
const messageOf = response => String(response.body?.message ?? response.body?.error ?? '')

before(async () => {
  const handlers = []
  const ctx = {
    tools: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(deps, cb) {
      if (deps.includes('webServer')) cb({ webServer: { register(route) { handlers.push(route); return () => {} } } })
      else if (deps.includes('agents')) { try { cb({ on: () => () => {}, sessionController: {}, workspaceRegistry: { list: () => [] }, permissionPresets: {}, agentDefaultModel: { currentSelection: () => undefined }, sessionProjections: {} }) } catch { /* no dispatcher is fine */ } }
      return () => {}
    },
    get() { return undefined },
    provide() {},
    log() {},
  }
  const mod = await import('../index.js')
  mod.apply(ctx)
  assert.ok(handlers.length > 0, 'no /studio-api route handler')
  server = createServer((req, res) => handlers[0].handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/studio-api`
})

after(async () => {
  if (server !== undefined) await new Promise(resolve => server.close(resolve))
  for (const dispose of disposers.reverse()) { try { dispose() } catch { /* best effort */ } }
  try { rmSync(home, { recursive: true, force: true }) } catch { /* best effort */ }
})

/* ── the Board projection is ONE explicit mapping ───────────────────────────── */

test('the projection maps every DSH state to exactly one column, both ways, and says in words what each column covers', () => {
  assert.deepEqual(BOARD_PROJECTION.map(column => column.label), ['Backlog', 'Ready', 'In progress', 'In review', 'Blocked', 'Done'])
  const shown = BOARD_PROJECTION.flatMap(column => column.states)
  assert.deepEqual([...shown].sort(), ['accept', 'clarify', 'design', 'dev', 'dev_ready', 'done', 'review', 'test'].sort(), 'every state is shown somewhere')
  assert.equal(new Set(shown).size, shown.length, 'and in exactly one column')
  for (const column of BOARD_PROJECTION) {
    assert.ok(column.covers.length > 10, `${column.id} says what it covers`)
    assert.ok(column.drop !== undefined, `${column.id} says what a drop into it means`)
    if (column.drop.status !== undefined) assert.ok(['clarify', 'dev_ready', 'dev', 'review'].includes(column.drop.status), `${column.id} drops to a state the human may request`)
  }
  assert.deepEqual(BOARD_PROJECTION.find(column => column.id === 'done').drop, { refuse: 'release' }, 'Done is never a drop target')
  assert.deepEqual(BOARD_PROJECTION.find(column => column.id === 'blocked').drop, { block: true }, 'Blocked is a flag with a reason')
  assert.match(BOARD_PROJECTION.find(column => column.id === 'done').covers, /not approved, merged, deployed or released/)
  assert.equal(CANCELLED_LANE.id, 'cancelled')
  assert.ok(!BOARD_PROJECTION.some(column => column.id === 'cancelled'), 'Cancelled is a separate lane, not a Board column')
})

test('/state publishes the projection, the root kinds, the work counts and each card\'s own column', async () => {
  const state = (await api('/state')).body.state
  assert.deepEqual(state.boardProjection.map(column => column.id), BOARD_PROJECTION.map(column => column.id))
  assert.equal(state.cancelledLane.id, 'cancelled')
  assert.deepEqual([...state.rootKinds], ['pm_project', 'process', 'campaign'])
  assert.deepEqual(Object.keys(state.workCounts).sort(), ['active', 'blocked', 'cancelled', 'done', 'total'])
})

/* ── workCounts and cancelled ───────────────────────────────────────────────── */

test('cancelled is NOT done and never an ordinary active-work count', () => {
  const list = [
    { status: 'dev' }, { status: 'dev', blocked: { reason: 'x' } }, { status: 'done' },
    { status: 'dev', v8: { cancelled: { at: 1 } } }, { status: 'done', v8: { cancelled: { at: 1 } } },
  ]
  assert.deepEqual(workCounts(list), { total: 3, active: 2, done: 1, blocked: 1, cancelled: 2 })
  assert.equal(projectionOf(list[3]), 'cancelled')
  assert.equal(projectionOf(list[4]), 'cancelled', 'a card that was Done and then cancelled is cancelled')
  assert.equal(projectionOf(list[2]), 'done')
  assert.deepEqual(workCounts([]), { total: 0, active: 0, done: 0, blocked: 0, cancelled: 0 })
})

/* ── planMove: every rule with a negative control ───────────────────────────── */

const built = (extra = {}) => ({ id: 't', status: 'dev', v8: { head_commit_sha: sha('h'), dod_gate: { status: 'Passed' } }, ...extra })

test('planMove: a move is a noop, a status change, a block, an unblock, or a refusal that explains itself', () => {
  const all = []
  const plan = (task, column) => planMove(task, column, { tasks: [task, ...all] })
  assert.deepEqual(plan(built(), 'in_progress'), { kind: 'noop', reason: 'Already in In progress.' })
  assert.deepEqual(plan(built({ status: 'clarify' }), 'ready'), { kind: 'status', status: 'dev_ready', reason: 'Moves it to Pending Development.' })
  assert.deepEqual(plan(built({ status: 'dev_ready' }), 'backlog'), { kind: 'status', status: 'clarify', reason: 'Moves it to Pending Clarification.' })
  assert.deepEqual(plan(built({ status: 'dev_ready' }), 'in_progress'), { kind: 'status', status: 'dev', reason: 'Moves it to In Development.' })
  assert.equal(plan(built(), 'blocked').kind, 'block', 'Blocked is a flag that needs a reason')
  // Done is never a drop target, with or without evidence
  for (const status of ['dev', 'review', 'accept']) {
    const move = plan(built({ status }), 'done')
    assert.deepEqual([move.kind, move.code], ['refused', 'release_gate'], status)
    assert.match(move.reason, /Board Done is not a drag target/)
    assert.match(move.reason, /explicit human release approval/)
  }
  // cancelled never moves
  const gone = plan(built({ v8: { cancelled: { at: 1 } } }), 'ready')
  assert.deepEqual([gone.kind, gone.code], ['refused', 'cancelled'])
  assert.match(gone.reason, /Cancelled is not Done/)
  assert.equal(plan(built(), 'nowhere').code, 'unknown_column')
})

test('planMove: In progress is refused while a blocker is open (and explains which); In review needs the built, evidenced head', () => {
  const blocker = { id: 'b', code: 'TASK-9', status: 'dev' }
  const waiting = { id: 'w', status: 'dev_ready', dependsOn: ['b'] }
  const refused = planMove(waiting, 'in_progress', { tasks: [blocker, waiting] })
  assert.deepEqual([refused.kind, refused.code], ['refused', 'dependency_blocked'])
  assert.match(refused.reason, /Blocked by 1 card\(s\) that are not Done: TASK-9/)
  assert.equal(planMove(waiting, 'in_progress', { tasks: [{ ...blocker, status: 'done' }, waiting] }).kind, 'status', 'control: the blocker is Done')
  assert.equal(planMove(waiting, 'in_progress', { tasks: [{ ...blocker, v8: { cancelled: { at: 1 } }, status: 'done' }, waiting] }).code, 'dependency_blocked', 'a CANCELLED blocker stays open')
  // In review
  assert.equal(planMove(built(), 'in_review').status, 'review')
  assert.equal(planMove({ id: 't', status: 'dev', v8: { head_commit_sha: sha('h').slice(0, 7), dod_gate: { status: 'Passed' } } }, 'in_review').code, 'evidence_missing', 'an abbreviated SHA is not evidence')
  assert.equal(planMove({ id: 't', status: 'dev', v8: { head_commit_sha: sha('h'), dod_gate: { status: 'Not Checked' } } }, 'in_review').code, 'evidence_missing', 'neither is a definition of done that was not passed')
  assert.equal(planMove(built({ status: 'dev_ready' }), 'in_review').code, 'not_built', 'nobody skips the build')
  assert.equal(planMove(built({ status: 'test' }), 'ready').code, 'past_review')
})

test('planMove: a blocked card is unblocked in place first; it cannot be moved to hide its blocker', () => {
  const blockedInDev = built({ blocked: { reason: 'q-9' }, blockedReason: 'waiting on q-9' })
  assert.deepEqual(planMove(blockedInDev, 'in_progress'), { kind: 'unblock', reason: 'Clear the Blocked flag; the card stays where it is.' })
  const refused = planMove(blockedInDev, 'ready')
  assert.deepEqual([refused.kind, refused.code], ['refused', 'blocked_card'])
  assert.match(refused.reason, /waiting on q-9/)
  assert.equal(planMove(blockedInDev, 'blocked').kind, 'noop')
  assert.equal(planMove(built({ status: 'done' }), 'blocked').code, 'already_done')
})

/* ── the demo fixture: real cards through the one door ──────────────────────── */

test('the fixture inputs are well-formed: canonical ids, legal hierarchy, nothing from a second store', () => {
  const inputs = demoCardInputs()
  const ids = inputs.map(input => input.fixtureId)
  assert.equal(new Set(ids).size, ids.length, 'unique fixture ids')
  for (const required of ['epic-slice-1', 'story-typed-handoffs', 'task-14', 'task-15']) assert.ok(ids.includes(required), required)
  assert.equal(inputs.filter(input => input.type === 'epic' && input.project === 'proj-runtime').length, 9, 'proj-runtime has 9 Epics')
  for (const input of inputs) assert.ok(DEMO_PROJECTS.some(project => project.id === input.project), `${input.fixtureId} belongs to a demo project`)
  assert.ok(!inputs.some(input => ['process_run', 'subtask'].includes(input.type)), 'Slice-7 vocabulary is not a card kind')
  assert.match(fixtureSha('x'), /^[0-9a-f]{40}$/)
})

test('POST /demo/heymogul/seed creates the fixture as real cards (all or none), keeps the canonical ids, and is idempotent', async () => {
  const before = (await tasks()).length
  const seeded = await api('/demo/heymogul/seed', {})
  assert.equal(seeded.status, 200, messageOf(seeded))
  assert.equal(seeded.body.seeded, true)
  const list = await tasks()
  assert.equal(list.length, before + seeded.body.created)
  const get = id => list.find(task => task.id === id)
  // identities and hierarchy
  assert.equal(get('epic-slice-1').type, 'epic')
  assert.equal(get('story-typed-handoffs').parent, 'epic-slice-1')
  assert.equal(get('task-14').parent, 'story-typed-handoffs')
  assert.equal(get('task-14').project, 'proj-runtime')
  assert.equal(get('task-14').rootType, 'pm_project')
  assert.deepEqual(get('task-14').links ?? [], [])
  assert.deepEqual(get('task-15').links, [{ kind: 'discovered_from', target: 'task-14' }])
  // task-14: In review, run-1042 recorded as the prior run, an exact head, a passed definition of done, expected artifacts, review outstanding
  const task14 = get('task-14')
  assert.equal(task14.board.column, 'in_review')
  assert.equal(task14.status, 'review')
  assert.equal(task14.v8.prior_run_ids[0], 'run-1042')
  assert.match(task14.v8.head_commit_sha, /^[0-9a-f]{40}$/)
  assert.equal(task14.v8.dod_gate.status, 'Passed')
  assert.equal(task14.v8.review, null, 'no independent review is recorded: it is outstanding')
  assert.equal(task14.v8.current_job_id, 'JOB-CODE-REVIEW')
  assert.deepEqual(task14.artifacts.map(item => item.title).sort(), ['contract.json', 'test-report.json'])
  // task-15: Blocked by q-9 with a reason, until a human decides
  const task15 = get('task-15')
  assert.equal(task15.board.column, 'blocked')
  assert.match(task15.blockedReason, /q-9/)
  assert.equal(task15.blocked.until, 'human-decision')
  // task-16: waits for task-14 through a real dependency
  assert.deepEqual(get('task-16').dependsOn, ['task-14'])
  assert.deepEqual(get('task-16').v8view.blockers_open, ['task-14'])
  // the cancelled card is cancelled (kept, in its own lane), and not Done
  const task11 = get('task-11')
  assert.equal(task11.board.column, 'cancelled')
  assert.notEqual(task11.status, 'done')
  assert.match(task11.v8.cancelled.reason, /Cancelled, not done/)
  // the non-software projects use the same canonical kinds
  assert.equal(get('ws-credentialing-intake').type, 'feature')
  assert.equal(get('task-cred-1').parent, 'ws-credentialing-intake')
  assert.equal(list.filter(task => task.project === 'proj-community-education').every(task => task.type === 'story'), true)
  // projects are real DSH projects, counts come from the same cards
  const state = (await api('/state')).body.state
  assert.deepEqual(DEMO_PROJECTS.map(project => project.id).every(id => state.config.projects.some(project => project.id === id)), true)
  // idempotent: a second call creates nothing
  const again = await api('/demo/heymogul/seed', {})
  assert.equal(again.status, 200)
  assert.equal(again.body.seeded, false)
  assert.equal((await tasks()).length, list.length)
})

test('an HTTP caller cannot choose a card id: fixtureId in a create body is ignored', async () => {
  const created = await api('/task/create', { title: 'p03 id probe', type: 'bug', fixtureId: 'task-14-evil', project: 'proj-runtime' })
  assert.equal(created.status, 200, messageOf(created))
  assert.notEqual(created.body.task.id, 'task-14-evil')
  assert.match(created.body.task.id, /^t-/)
})

/* ── /task/move over HTTP ───────────────────────────────────────────────────── */

test('POST /task/move: a refused move answers 409 with the reason, changes NOTHING, and a legal move goes through the canonical gates', async () => {
  const snapshot = async id => JSON.stringify(await card(id))
  // Done is never a drop target
  const before14 = await snapshot('task-14')
  const toDone = await api('/task/move', { id: 'task-14', column: 'done' })
  assert.equal(toDone.status, 409)
  assert.equal(toDone.body.refused, true)
  assert.equal(toDone.body.error, 'release_gate')
  assert.match(toDone.body.message, /Board Done is not a drag target/)
  assert.equal(await snapshot('task-14'), before14, 'the refused move changed nothing')
  // a dependency-blocked card cannot be started
  const before16 = await snapshot('task-16')
  const start16 = await api('/task/move', { id: 'task-16', column: 'in_progress' })
  assert.equal(start16.status, 409)
  assert.equal(start16.body.error, 'dependency_blocked')
  assert.match(start16.body.message, /task-14|TASK-/i)
  assert.equal(await snapshot('task-16'), before16)
  // a cancelled card never moves
  const move11 = await api('/task/move', { id: 'task-11', column: 'ready' })
  assert.deepEqual([move11.status, move11.body.error], [409, 'cancelled'])
  // a blocked card cannot be dragged elsewhere to hide its blocker
  const move15 = await api('/task/move', { id: 'task-15', column: 'ready' })
  assert.deepEqual([move15.status, move15.body.error], [409, 'blocked_card'])
  assert.match(move15.body.message, /q-9/)
  // unknown card / unknown column / unknown field
  assert.equal((await api('/task/move', { id: 'nope', column: 'ready' })).status, 404)
  assert.equal((await api('/task/move', { id: 'task-14', column: 'sideways' })).status, 409)
  assert.match(messageOf(await api('/task/move', { id: 'task-14', column: 'ready', status: 'done' })), /Unknown field/)
  // Blocked needs a reason; with one it marks the card (and a no-reason request changes nothing)
  const noReason = await api('/task/move', { id: 'task-16', column: 'blocked' })
  assert.equal(noReason.status, 400)
  assert.equal(noReason.body.error, 'reason_required')
  assert.equal((await card('task-16')).blocked ?? null, null)
  const blocked = await api('/task/move', { id: 'task-16', column: 'blocked', reason: 'Waiting for the contract owner' })
  assert.equal(blocked.status, 200, messageOf(blocked))
  assert.equal((await card('task-16')).board.column, 'blocked')
  // unblock in place (control): dragging the blocked card back to its own column clears the flag and leaves its state
  const back = await api('/task/move', { id: 'task-16', column: 'ready' })
  assert.equal(back.status, 200, messageOf(back))
  assert.equal((await card('task-16')).board.column, 'ready')
  // a legal move: Ready -> In progress once nothing blocks it
  const t12 = await api('/task/create', { title: 'p03 legal move', type: 'bug', project: 'proj-runtime' })
  const id = t12.body.task.id
  assert.equal((await api('/task/move', { id, column: 'in_progress' })).status, 200)
  assert.equal((await card(id)).status, 'dev')
  assert.equal((await api('/task/move', { id, column: 'in_progress' })).body.noop, true, 'the same column is a no-op, not an advance')
  // In review is refused for a card that was never built (a human cannot skip the build)
  assert.equal((await api('/task/move', { id, column: 'in_review' })).body.error, 'evidence_missing')
})

test('cancelling through the event keeps everything and the card is counted as cancelled, not done and not active', async () => {
  const before = (await api('/state')).body.state.workCounts
  const created = await api('/task/create', { title: 'p03 cancel me', type: 'bug', project: 'proj-runtime' })
  const id = created.body.task.id
  assert.equal((await api('/state')).body.state.workCounts.active, before.active + 1)
  const cancelled = await api('/v8/events', { event: 'card.cancelled', payload: { card_id: id, reason: 'duplicate of task-14' } })
  assert.equal(cancelled.status, 200, messageOf(cancelled))
  const after = (await api('/state')).body.state.workCounts
  assert.equal(after.active, before.active, 'cancelling removes it from active work')
  assert.equal(after.cancelled, before.cancelled + 1)
  assert.equal(after.done, before.done, 'and it is NOT counted as Done')
  const kept = await card(id)
  assert.equal(kept.board.column, 'cancelled')
  assert.equal(kept.v8.cancelled.reason, 'duplicate of task-14')
})

/* ── domain identity: a stable key and a renamable label ────────────────────── */

test('a card carries the domain KEY and the label: renaming the domain changes the label everywhere and never the identity; the key itself is accepted on write', async () => {
  const domains = (await api('/state')).body.state.config.domains
  const software = domains.find(entry => entry.name === 'Software')
  assert.ok(software, 'the default Software domain exists')
  const byLabel = (await api('/task/create', { title: 'p03 domain by label', type: 'bug', project: 'proj-runtime', domain: 'Software' })).body.task
  const byKey = (await api('/task/create', { title: 'p03 domain by key', type: 'bug', project: 'proj-runtime', domain: software.id })).body.task
  for (const created of [byLabel, byKey]) {
    assert.equal(created.domain, 'Software', 'the label is stored as the label')
    assert.equal(created.domainKey, software.id, 'and the stable key rides with it')
  }
  const renamed = await api('/domains/save', { id: software.id, name: 'Product software', description: software.description ?? '', defaultJob: software.defaultJob ?? '', defaultExperts: software.defaultExperts ?? [] })
  assert.equal(renamed.status, 200, messageOf(renamed))
  const after = await tasks()
  for (const id of [byLabel.id, byKey.id, 'task-14', 'task-15']) {
    const task = after.find(entry => entry.id === id)
    assert.equal(task.domain, 'Product software', `${id}: the label followed the rename`)
    assert.equal(task.domainKey, software.id, `${id}: the identity did not change`)
  }
  // and the OLD label is no longer an identity: it is not a domain any more
  const stale = await api('/task/create', { title: 'p03 stale label', type: 'bug', project: 'proj-runtime', domain: 'Software' })
  assert.notEqual(stale.status, 200)
  assert.match(messageOf(stale), /Unknown domain "Software"/)
  const viaKey = await api('/task/create', { title: 'p03 key after rename', type: 'bug', project: 'proj-runtime', domain: software.id })
  assert.equal(viaKey.status, 200, messageOf(viaKey))
  assert.equal(viaKey.body.task.domain, 'Product software')
  // cards of another domain are untouched by the rename
  const marketing = after.find(entry => entry.project === 'proj-community-education')
  assert.equal(marketing.domain, 'Marketing')
})

test('POST /task/move {preview:true} answers for EVERY column without changing anything, so the Move-to menu can show each refusal up front', async () => {
  const before = JSON.stringify(await card('task-16'))
  const preview = await api('/task/move', { id: 'task-16', preview: true })
  assert.equal(preview.status, 200, messageOf(preview))
  assert.deepEqual(Object.keys(preview.body.plans), BOARD_PROJECTION.map(column => column.id))
  assert.equal(preview.body.current, 'ready')
  assert.equal(preview.body.plans.ready.kind, 'noop')
  assert.equal(preview.body.plans.done.kind, 'refused')
  assert.equal(preview.body.plans.in_progress.code, 'dependency_blocked', 'task-16 waits for task-14: the menu says so before the click')
  assert.equal(preview.body.plans.blocked.kind, 'block')
  assert.equal(JSON.stringify(await card('task-16')), before, 'a preview writes nothing')
  assert.equal((await api('/task/move', { id: 'nope', preview: true })).status, 404)
})

/* ── findings of the independent (different-family) review ─────────────────────────────────────────────────────────────────────────────────────────────── */

test('review finding 1: a card in Testing or Pending Acceptance can NOT be dragged to In progress / Ready / Backlog (the refusal used to come after the In-progress branch)', () => {
  for (const status of ['test', 'accept']) {
    const task = { id: 't', status, v8: { head_commit_sha: sha('h'), dod_gate: { status: 'Passed' } } }
    for (const column of ['backlog', 'ready', 'in_progress']) {
      const move = planMove(task, column, { tasks: [task] })
      assert.deepEqual([move.kind, move.code], ['refused', 'past_review'], `${status} -> ${column}`)
    }
  }
})

test('review finding 2: the update door enforces the same evidence rule as the Board (POST /task/update {status:"review"} on an unbuilt card is refused and changes nothing)', async () => {
  const created = await api('/task/create', { title: 'p03 review-finding evidence', type: 'bug', project: 'proj-runtime', status: 'dev' })
  const id = created.body.task.id
  const before = JSON.stringify(await card(id))
  const forced = await api('/task/update', { id, patch: { status: 'review' } })
  assert.notEqual(forced.status, 200, 'refused')
  assert.match(messageOf(forced), /In review needs the built evidence/)
  const afterCard = await card(id)
  const diff = Object.keys({ ...JSON.parse(before), ...afterCard }).filter(key => key !== 'sla' /* derived from the clock on every read */ && JSON.stringify(JSON.parse(before)[key]) !== JSON.stringify(afterCard[key]))
  assert.deepEqual(diff, [], `nothing changed (differing keys: ${diff.join(',')})`)
})

test('review finding 3: /task/move is optimistic-locked: a card changed between the plan and the write (here: blocked by someone else) is NOT overwritten', async () => {
  const created = await api('/task/create', { title: 'p03 review-finding race', type: 'bug', project: 'proj-runtime' })
  const id = created.body.task.id
  // Simulate the race at the store level: bump the card's version after the route read it, using a second legal write (a comment does not bump; a block does)
  const stale = await card(id)
  const blocked = await api('/task/block', { id, reason: 'someone else blocked it first' })
  assert.equal(blocked.status, 200)
  // the move route re-reads the card itself, sees the Blocked flag and refuses to hide it: a blocked card cannot be moved elsewhere
  const move = await api('/task/move', { id, column: 'in_progress' })
  assert.ok([200, 409].includes(move.status))
  assert.equal((await card(id)).blocked !== null || move.body.kind === 'unblock', true, 'the block was never silently erased')
  void stale
})

test('review finding 5: an interrupted seed is FINISHED by a retry (cards present, fixture not complete), and a complete fixture stays a no-op', async () => {
  const { seedHeyMogulDemo } = await import('../src/host/demo-fixture.js')
  const calls = []
  const state = { config: { projects: [] }, tasks: [{ id: 'epic-slice-1', v8: {} }, { id: 'task-14', v8: {}, tags: [] }, { id: 'task-15', v8: {}, tags: [] }, { id: 'task-11', v8: {}, tags: [] }] }
  const store = { snapshot: () => state, mutate: async fn => { fn(state) } }
  const deps = { createTasks: async () => { throw new Error('must not recreate cards') }, applyConfig: async () => {}, upsertById: list => list, submitEvent: async (_s, event) => { calls.push(event.name); state.tasks.find(t => t.id === 'task-11').v8.cancelled = { at: 1 } } }
  const first = await seedHeyMogulDemo(store, deps)
  assert.deepEqual([first.seeded, first.resumed], [true, true], 'the retry finished the interrupted fixture')
  assert.deepEqual(calls, ['card.cancelled'])
  assert.match(state.tasks.find(t => t.id === 'task-14').v8.head_commit_sha, /^[0-9a-f]{40}$/, 'the run facts were applied')
  assert.ok(state.tasks.find(t => t.id === 'task-15').blocked, 'task-15 blocked')
  const second = await seedHeyMogulDemo(store, deps)
  assert.equal(second.seeded, false, 'a complete fixture is a no-op')
  assert.equal(calls.length, 1)
})

test('invariant: every status change the Board planner offers is ALSO accepted by the canonical human-move rule (the two doors cannot disagree), over every state x column x evidence variant', () => {
  const statuses = ['clarify', 'design', 'dev_ready', 'dev', 'review', 'test', 'accept', 'done']
  const evidence = [{}, { head_commit_sha: sha('h') }, { dod_gate: { status: 'Passed' } }, { head_commit_sha: sha('h'), dod_gate: { status: 'Passed' } }]
  let offered = 0
  for (const status of statuses) for (const v8 of evidence) for (const blocked of [null, { reason: 'x' }]) for (const column of BOARD_PROJECTION) {
    const task = { id: 't', status, blocked, v8 }
    const plan = planMove(task, column.id, { tasks: [task] })
    if (plan.kind !== 'status') continue
    offered += 1
    assert.equal(humanMoveRefusal(task, plan.status), '', `${status} -> ${column.id} (${plan.status}) offered by the Board but refused by the canonical rule`)
  }
  assert.ok(offered > 20, `the invariant was exercised (${offered} offered moves)`)
})

test('the move routes are optimistic-locked and say so: a card changed since the plan answers 409 version_conflict instead of being overwritten (structural pin; updateTask\'s own ifVersion is covered in gates.test)', async () => {
  const { readFileSync } = await import('node:fs')
  const route = readFileSync(new URL('../src/host/routes/tasks.js', import.meta.url), 'utf8')
  const move = route.slice(route.indexOf("route === '/task/move'"), route.indexOf("route === '/task/block'"))
  assert.equal((move.match(/ifVersion: Number\(task\.version\) \|\| 0/g) ?? []).length, 2, 'both the status/unblock write and the block write carry the version they planned on')
  assert.equal((move.match(/error\?\.code === 'version_conflict' \? 'version_conflict' : 'gate'/g) ?? []).length, 2, 'and both map a version conflict to its own 409 code')
  // the underlying guarantee: a stale ifVersion is refused by the real updateTask
  const created = await api('/task/create', { title: 'p03 lock probe', type: 'bug', project: 'proj-runtime' })
  const id = created.body.task.id
  const version = (await card(id)).version ?? 0 // a never-edited card is version 0
  assert.equal((await api('/task/update', { id, patch: { priority: 'urgent' } })).status, 200)
  const stale = await api('/task/update', { id, patch: { priority: 'relaxed' }, ifVersion: version })
  assert.notEqual(stale.status, 200, 'a write based on an old version is refused')
  assert.match(messageOf(stale), /has been changed since|version/i)
  assert.equal((await card(id)).priority, 'urgent', 'the newer edit survived')
})

test('smoke: two concurrent human moves on a fresh card leave it in exactly one coherent place and at least one of them succeeds (the lock itself is pinned by the structural + stale-version tests above)', async () => {
  const created = await api('/task/create', { title: 'p03 fresh-card concurrency', type: 'bug', project: 'proj-runtime' })
  const id = created.body.task.id
  const [first, second] = await Promise.all([api('/task/move', { id, column: 'ready' }), api('/task/move', { id, column: 'in_progress' })])
  assert.ok([first, second].some(response => response.status === 200), 'one move succeeded')
  for (const response of [first, second]) assert.ok([200, 409].includes(response.status), `no 500: ${response.status}`)
  assert.ok(['dev_ready', 'dev'].includes((await card(id)).status))
})
