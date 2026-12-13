// P1 contract tests: review enters the exit gate, no self-review, signer source
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { resolveSigner } from '../src/host/access.js'
import { designPullBack, designRedirect } from '../src/host/design.js'
import { isSelfReview } from '../src/host/quality.js'
import { configureExecutor, taskExitGate, updateTask } from '../src/host/executor.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

configureExecutor(new Proxy({}, { get: () => () => undefined }))

const baseCard = {
  id: 't-1', code: 'DEV-001', title: 'Login lockout', status: 'accept',
  cases: [{ id: 'c1', title: 'x', result: 'pass', http: { url: '/x', expectStatus: 200 } }],
  checklist: [], artifacts: [{ kind: 'doc', title: 'Report', status: 'ready' }],
  blocked: null, gitlabMR: null,
  signoff: { by: 'Zhang San', at: 1, note: 'Looked over by a human', actorKind: 'human' },
}
const gate = card => taskExitGate({ tasks: [card], config: { experts: [] } }, card)
const blocked = (result, keyword) => result.blockers.some(item => item.includes(keyword))

test('exit gate: blocks when code review has no verdict (previously review did not take part in the exit gate)', () => {
  const pending = { ...baseCard, coding: { agent: 'Developer', review: { status: 'pending', by: '', at: 0, note: '' } } }
  assert.equal(blocked(gate(pending), 'Code review has no verdict yet'), true, 'pending must block')
  const empty = { ...baseCard, coding: { agent: 'Developer', review: null } }
  assert.equal(blocked(gate(empty), 'Code review'), true, 'no review record must also block')
  const rejected = { ...baseCard, coding: { agent: 'Developer', review: { status: 'changes_requested', by: 'Architect', at: 1, note: 'The API is not idempotent' } } }
  assert.equal(blocked(gate(rejected), 'Code review requires changes'), true, 'changes_requested must block')
  const approved = { ...baseCard, coding: { agent: 'Developer', review: { status: 'approved', by: 'Architect', at: 1, note: 'ok' } } }
  assert.equal(blocked(gate(approved), 'Code review'), false, 'approved passes')
  const noCoding = { ...baseCard, coding: null }
  assert.equal(blocked(gate(noCoding), 'Code review'), false, 'a card with no execution record is not affected by this rule')
})

test('no self-review: author and reviewer being the same (or names containing each other) counts as self-review', () => {
  assert.equal(isSelfReview('Developer', 'Developer'), true)
  assert.equal(isSelfReview('Dev', 'Developer'), true, 'names containing each other also count')
  assert.equal(isSelfReview('Developer', 'Architect'), false)
  assert.equal(isSelfReview('', 'Architect'), false, 'no author info does not count (old records)')
  assert.equal(isSelfReview('Developer', ''), false)
})

test('signer source: login session takes precedence over self-reported request body', () => {
  assert.deepEqual(resolveSigner({ session: 'admin', body: 'Li Si' }), { by: 'admin', source: 'session' })
  assert.deepEqual(resolveSigner({ header: 'proxy-user', body: 'Li Si' }), { by: 'proxy-user', source: 'header' })
  assert.deepEqual(resolveSigner({ body: 'Li Si' }), { by: 'Li Si', source: 'body' }, 'self-report only applies in standalone no-login mode')
  assert.deepEqual(resolveSigner({}), { by: 'User', source: 'none' })
  assert.deepEqual(resolveSigner({ session: '  ', body: ' Li Si ' }), { by: 'Li Si', source: 'body' }, 'blank counts as absent')
})

test('sign-off route: override must be declared before store.mutate (between 0.4.0 and 0.9.0 this was a runtime ReferenceError)', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../src/host/routes/requirements.js', import.meta.url), 'utf8')
  const declared = source.indexOf('const override = String(body.override')
  const used = source.indexOf('if (override !== \'\') target.override')
  assert.ok(declared > 0, 'the sign-off route should declare override')
  assert.ok(used > 0, 'the sign-off route should write the record with override')
  assert.ok(declared < used, 'override must be declared before use (it used to be declared inside an if block, and using it in mutate threw ReferenceError)')
})

// issue #9 item 3: the review gate used to be checked only at "Done", so Awaiting Review → Pending Testing passed straight through.
test('review gate: code review must have a verdict before Pending Testing (on by default)', async () => {
  const { reviewGate } = await import('../src/host/quality.js')
  const pending = { coding: { review: { status: 'pending' } } }
  const approved = { coding: { review: { status: 'approved' } } }
  const changes = { coding: { review: { status: 'changes_requested', note: 'The API is not idempotent' } } }

  const on = { reviewGate: { enabled: true } }
  assert.equal(reviewGate(on, pending, 'test').needed, true)
  assert.equal(reviewGate(on, pending, 'test').ready, false)
  assert.match(reviewGate(on, pending, 'test').blockers.join(), /has not passed/)
  assert.equal(reviewGate(on, changes, 'test').ready, false)
  assert.match(reviewGate(on, changes, 'test').blockers.join(), /requested changes/)
  assert.equal(reviewGate(on, approved, 'test').ready, true, 'approved review passes')
  assert.equal(reviewGate(on, pending, 'review').needed, false, 'other columns are not covered')
  assert.equal(reviewGate(on, { coding: null }, 'test').ready, false, 'no execution record must also block')

  // Default (not in config) = on; only explicit false turns it off
  assert.equal(reviewGate({}, pending, 'test').needed, true, 'on by default; omitting config does not turn it off')
  assert.equal(reviewGate({ reviewGate: { enabled: false } }, pending, 'test').needed, false, 'only explicitly turning it off stops blocking')
  assert.equal(reviewGate({ reviewGate: { enabled: true, columns: ['accept'] } }, pending, 'test').needed, false, 'other configured columns are honoured too')
})

test('review gate config: on by default, only explicit false turns it off, columns fall back to test', async () => {
  const { sanitizeReviewGate } = await import('../src/host/domain.js')
  assert.deepEqual(sanitizeReviewGate(undefined), { enabled: true, columns: ['test'] })
  assert.deepEqual(sanitizeReviewGate(null), { enabled: true, columns: ['test'] })
  assert.equal(sanitizeReviewGate({ enabled: false }).enabled, false, 'only explicit false counts as off')
  assert.equal(sanitizeReviewGate({ enabled: 'false' }).enabled, true, 'a string does not count as off, so a misconfiguration cannot silently disable the gate')
  assert.deepEqual(sanitizeReviewGate({ columns: [] }).columns, ['test'], 'an empty array falls back to the default column')
  assert.deepEqual(sanitizeReviewGate({ columns: ['accept', 'done'] }).columns, ['accept', 'done'])
})

test('when the design gate is off, advancing into the gate column leaves a trace in history (no block, but not unnoticed)', async () => {
  const { updateTask, configureExecutor } = await import('../src/host/executor.js')
  const { StudioStore, SecretStore } = await import('../src/host/store.js')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  configureExecutor(new Proxy({ serviceDependencies: () => [], serviceConflicts: () => undefined }, { get: (t, k) => (k in t ? t[k] : () => undefined) }))
  const dir = mkdtempSync(join(tmpdir(), 'dsh-gate-trace-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.design = { enabled: false, columns: ['dev'] }
      state.tasks.push({ id: 't-g1', code: 'DEV-001', title: 'x', status: 'design', role: 'architect', requirement: '', priority: 'normal', history: [], comments: [], checklist: [], cases: [], artifacts: [], blocked: null })
    })
    await updateTask(store, 't-g1', { status: 'dev', by: 'Architect' })
    const task = store.snapshot().tasks.find(item => item.id === 't-g1')
    assert.ok((task.history ?? []).some(entry => String(entry.note ?? '').includes('The design gate was off at the time')), 'a trace must be left even when it is off')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('while a child card is unfinished the parent card cannot close (childTaskBlockers); sign-off no longer takes part', async () => {
  const { childTaskBlockers, taskExitGate } = await import('../src/host/executor.js')
  const parent = { id: 'p1', type: 'dev', status: 'accept', checklist: [], cases: [], signoff: null }
  const openBug = { id: 'b1', code: 'BUG-001', parent: 'p1', status: 'accept', signoff: null }
  const state = (tasks) => ({ tasks, config: {}, requirements: [] })

  // Child card still in Pending Acceptance → blocked
  let blockers = childTaskBlockers(state([parent, openBug]), parent)
  assert.equal(blockers.length, 1)
  assert.match(blockers[0], /1 child cards are not finished.*BUG-001/)

  // Child card done, no sign-off → passes (since 2026-12-02 card level no longer requires a human sign-off)
  blockers = childTaskBlockers(state([parent, { ...openBug, status: 'done', signoff: null }]), parent)
  assert.deepEqual(blockers, [])

  // No child cards → not blocked
  assert.deepEqual(childTaskBlockers(state([parent]), parent), [])

  // The exit gate must also include this item (the agent reads the gate and knows to close out child cards first)
  const gate = taskExitGate(state([parent, openBug]), parent)
  assert.ok(gate.blockers.some(line => /child cards are not finished/.test(line)), JSON.stringify(gate.blockers))
  assert.ok(!gate.blockers.some(line => /sign-off/i.test(line)), 'the exit gate should no longer contain a sign-off requirement: ' + JSON.stringify(gate.blockers))
})

test('a same-column submit is not an advance: does not clear the block and does not re-run design/review gates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-same-status-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push({
        id: 't-same', code: 'DEV-009', title: 'Same-column drag', status: 'test', role: 'qa',
        requirementId: '', checklist: [], artifacts: [], comments: [], cases: [], history: [],
        blocked: { at: 1, by: 'User', reason: 'Waiting for environment' },
        coding: { agent: '', review: { status: 'pending', by: '', at: 0, note: '' } },
      })
    })
    // Target column = current column: the review gate would normally block (review pending), but a same-column submit must pass.
    const task = await updateTask(store, 't-same', { status: 'test', by: 'User' })
    assert.equal(task.status, 'test')
    assert.notEqual(task.blocked, null, 'a same-column submit must not incidentally clear the block')
    assert.equal(task.history.some(entry => String(entry.note ?? '') === 'unblocked'), false, 'must not write a fake unblock history entry')

    // Really moving to the Pending Testing column: the gate applies as usual.
    await store.mutate(state => {
      state.tasks.push({
        id: 't-move', code: 'DEV-010', title: 'Real column move', status: 'dev', role: 'dev',
        requirementId: '', checklist: [], artifacts: [], comments: [], cases: [], history: [], blocked: null,
        coding: { agent: '', review: { status: 'pending', by: '', at: 0, note: '' } },
      })
    })
    await assert.rejects(() => updateTask(store, 't-move', { status: 'test' }), /Blocked from entering test/)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('exit gate: deliverables with only a title and no link are blocked (those with a link only warn)', () => {
  const hollow = { ...baseCard, artifacts: [{ kind: 'doc', title: 'API description', ref: '', content: '', status: 'ready' }] }
  assert.equal(blocked(gate(hollow), 'only a title and no link'), true, 'a deliverable whose content cannot be read does not count as delivered')
  const linked = { ...baseCard, artifacts: [{ kind: 'doc', title: 'Lark doc', ref: 'https://example.com/doc', content: '', status: 'ready' }] }
  assert.equal(blocked(gate(linked), 'only a title and no link'), false, 'ones with a link are not blocked (the content lives elsewhere)')
  assert.equal(gate(linked).warnings.some(item => item.includes('no body')), true, 'but the warning must mention it')
  const withBody = { ...baseCard, artifacts: [{ kind: 'doc', title: 'Report', ref: '', content: '# Body', status: 'ready' }] }
  assert.equal(blocked(gate(withBody), 'only a title and no link'), false, 'ones with a body pass normally')
})

test('exit gate: blocks when the developer wrote code but registered no unit tests (unless the test plan declares them not applicable)', () => {
  const noTests = {
    ...baseCard,
    coding: { agent: 'Developer', commits: [{ sha: 'abc', message: 'x' }], unitTests: { total: 0, passed: 0 }, review: { status: 'approved', by: 'Architect', at: 1, note: 'ok' } },
  }
  assert.equal(blocked(gate(noTests), 'has not registered unit tests'), true, 'commits with zero unit tests must block')
  const withTests = { ...noTests, coding: { ...noTests.coding, unitTests: { total: 90, passed: 90 } } }
  assert.equal(blocked(gate(withTests), 'has not registered unit tests'), false, 'registering unit tests passes')
  const declared = { ...noTests, testPlan: { tiers: [{ tier: 'unit', applicable: false, reason: 'Config-only change, no testable functions' }] } }
  assert.equal(blocked(gate(declared), 'has not registered unit tests'), false, 'passes when the test plan declares unit tests not applicable')
  const noCommits = { ...noTests, coding: { ...noTests.coding, commits: [] } }
  assert.equal(blocked(gate(noCommits), 'has not registered unit tests'), false, 'no commits (no code changed) is not blocked')
})

test('design pull-back: an unsettled design goes back to the design column so development does not start on a wrong premise', () => {
  const config = { design: { enabled: true, columns: ['dev'] } }
  const approved = { status: 'approved', drafts: [{ id: 'd1', name: 'A', link: 'x' }], chosenId: 'd1' }
  const rejected = { status: 'changes_requested', drafts: [{ id: 'd1', name: 'A', link: 'x' }], chosenId: 'd1' }
  assert.equal(designPullBack(config, { status: 'dev', design: approved }), '', 'a settled design is not pulled back')
  assert.equal(designPullBack(config, { status: 'dev', design: rejected }), 'design', 'in development but the design was rejected → back to design')
  assert.equal(designPullBack(config, { status: 'review', design: rejected }), 'design', 'also pulled back from review')
  assert.equal(designPullBack(config, { status: 'design', design: rejected }), '', 'already in the design column, no need to pull back')
  assert.equal(designPullBack(config, { status: 'clarify', design: rejected }), '', 'not yet at the design column, no need to pull back')
  assert.equal(designPullBack({ design: { enabled: false } }, { status: 'dev', design: rejected }), 'design', 'gate off but the design explicitly requests changes: pulled back to design as well (this is the path that used to deadlock both sides)')
  assert.equal(designPullBack({ design: { enabled: false } }, { status: 'dev', design: approved }), '', 'gate off, design approved: not blocked')
  assert.equal(designPullBack(config, { status: 'dev', design: null }), '', 'legacy cards that never had a design are not retroactively pulled back')
  assert.equal(designPullBack(config, { status: 'done', design: rejected }), 'design', 'a done card changed back to needs-changes: pulled back to redo as well')
})

test('when the design requests changes and the card is pushed toward development: redirect back to the design column', () => {
  const config = { design: { enabled: false, columns: ['dev'] } }
  const rejected = { status: 'changes_requested', drafts: [{ id: 'd1', name: 'A', link: 'x' }], chosenId: 'd1' }
  const approvedDesign = { status: 'approved', drafts: [{ id: 'd1', name: 'A', link: 'x' }], chosenId: 'd1' }
  assert.equal(designRedirect(config, { status: 'design', design: rejected }, 'dev')?.status, 'design', 'pushed toward dev → redirected back to design')
  assert.equal(designRedirect(config, { status: 'design', design: rejected }, 'test'), null, 'other columns are not blocked')
  assert.equal(designRedirect(config, { status: 'design', design: approvedDesign }, 'dev'), null, 'approved design passes')
  assert.equal(designRedirect(config, { status: 'design', design: null }, 'dev'), null, 'no design record is not blocked')
})

test('auto-acceptance: Pending Acceptance + green exit gate closes out and writes a system acceptance record', async () => {
  const { AUTO_ACCEPTOR, autoAcceptNote, runAutoComplete, shouldAutoComplete } = await import('../src/host/auto-accept.js')
  const card = {
    id: 't1', code: 'DEV-001', status: 'accept', blocked: null,
    checklist: [{ done: true }],
    cases: [{ id: 'c', result: 'pass', http: { url: '/x', expectStatus: 200 } }],
    artifacts: [{ content: 'Body' }],
    coding: { review: { status: 'approved' } },
  }
  assert.equal(shouldAutoComplete(card, { ready: true }), true)
  assert.equal(shouldAutoComplete({ ...card, status: 'dev' }, { ready: true }), false, 'only cards in Pending Acceptance are closed')
  assert.equal(shouldAutoComplete(card, { ready: false }), false, 'not closed when the exit gate has not passed')
  assert.equal(shouldAutoComplete({ ...card, blocked: { reason: 'x' } }, { ready: true }), false, 'blocked cards are not closed')
  assert.equal(shouldAutoComplete(card, { ready: true }, { live: true }), false, 'leave it alone while the session is still running')
  assert.equal(shouldAutoComplete(card, { ready: true }, { busy: true }), false, 'leave it alone while it holds a slot')
  assert.match(autoAcceptNote(card), /Checklist 1\/1/)
  assert.match(autoAcceptNote(card), /Test cases 1\/1 passed/)
  assert.match(autoAcceptNote(card), /Deliverables 1\/1 readable/)

  const tasks = [{ ...card, history: [] }]
  const store = { mutate: fn => { fn({ tasks }); return { tasks } } }
  const engine = { store, busy: () => false, hasLiveSession: () => false, note: () => {} }
  const exitGate = () => ({ ready: true, blockers: [] })
  assert.equal(await runAutoComplete(engine, { tasks }, exitGate), 1)
  assert.equal(tasks[0].status, 'done')
  assert.equal(tasks[0].signoff.actorKind, 'system')
  assert.equal(tasks[0].signoff.by, AUTO_ACCEPTOR)
  assert.match(tasks[0].signoff.note, /Checklist 1\/1/)
  assert.ok(tasks[0].history.some(entry => String(entry.note ?? '').startsWith('Auto-acceptance')))
  assert.equal(await runAutoComplete(engine, { tasks }, exitGate), 0, 'done cards are not processed again')

  // A card a human stopped (dispatch.state=stopped): with all gates green it should still be closed out, instead of waiting for a session that will not come back
  const stoppedTasks = [{ ...card, id: 't2', history: [], dispatch: { status: 'accept', state: 'stopped', at: 1 } }]
  const stoppedStore = { mutate: fn => { fn({ tasks: stoppedTasks }); return { tasks: stoppedTasks } } }
  assert.equal(await runAutoComplete({ ...engine, store: stoppedStore }, { tasks: stoppedTasks }, exitGate), 1, 'stopped cards are closed as usual')
})
