// Regression tests for two real-machine problems, "stops in place after finishing" and "does not resume after restart" (user feedback 2026-11-25).
//
// Background: settle() used to wipe dispatch.status as well - the tick thought "this column was never dispatched" and
// ran the same session again immediately; and restart reconcile only picked up state=running, with the tick still stuck on the
// autoStatuses allowlist, so interrupted cards in the dev / review / accept columns did not move at all after a restart.
//
// Uses a real Dispatcher + a fake host (no dsh connection, no tokens spent) to assert four shapes:
//   ① normal completion is not re-dispatched immediately; ② nudge once after the cooldown; ③ block once nudges are used up; ④ restart resume is not limited by the auto-column allowlist.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Dispatcher, RUN_LOG, configureDispatcher, nudgeInstruction, recordRun, settleRun } from '../src/host/dispatcher.js'
import { configureExecutor, updateTask } from '../src/host/executor.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

const EXPERTS = [
  { id: 'product', name: 'Product', role: 'product', enabled: true, model: 'acme/flash' },
  { id: 'dev', name: 'Developer', role: 'dev', enabled: true, model: 'acme/flash' },
  { id: 'qa', name: 'QA', role: 'qa', enabled: true, model: 'acme/flash' },
]

function makeStore(state) {
  return {
    snapshot: () => state,
    mutate: async fn => { fn(state); return state },
    readSide: async () => undefined,
    writeSide: async () => undefined,
  }
}

function task(overrides = {}) {
  return {
    id: 't-1',
    code: 'DEV-001',
    title: 'A card',
    status: 'test',
    role: 'qa',
    expert: '',
    blocked: null,
    retryAt: 0,
    agentFailures: 0,
    dispatch: null,
    comments: [],
    history: [],
    requirements: [],
    coding: null,
    ...overrides,
  }
}

async function harness(t, { tasks, autoStatuses = [], worktree = undefined } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-continue-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const deliveries = []
  const state = {
    config: {
      roles: ['product', 'architect', 'dev', 'qa'],
      experts: EXPERTS,
      teams: [],
      columns: {
        dev: { kind: 'role', id: 'dev' },
        test: { kind: 'role', id: 'qa' },
        accept: { kind: 'role', id: 'product' },
      },
      agents: {
        enabled: true,
        maxConcurrent: 1,
        autoStatuses,
        isolation: 'none',
        sandbox: 'workspace-write',
        workspaceDir: dir,
        retry: { max: 2, baseMs: 60_000, factor: 2 },
      },
      projects: [],
      requirements: [],
    },
    tasks: tasks.map(entry => task(entry)),
    requirements: [],
  }
  const store = makeStore(state)
  configureDispatcher({
    ensureWorktree: async () => worktree,
    commentTask: async () => {},
    notifyHumans: async () => {},
    bugSla: () => null,
    broadcastChange: () => {},
    serviceOf: () => undefined,
    workProjectOf: () => undefined,
    serviceConflicts: () => undefined,
    listWorkspaces: () => [],
  })
  const live = new Set()
  const ctx = {
    agents: {
      get: id => (live.has(id) ? { abort: () => {} } : undefined),
      create: async () => {
        const agent = {
          session: { requestContext: () => ({ provider: 'acme', model: 'flash' }) },
          inject: () => {},
          followup: () => { deliveries.push(state.tasks[0]?.id) },
          abort: () => {},
          dispose: async () => {},
        }
        return { agent, dispose: async () => {} }
      },
    },
    workspaceRegistry: {
      create: async path => ({ id: `ws:${path}`, path, sessionIds: [], attachSession: async () => {} }),
    },
    permissionPresets: { set: () => {} },
    sessionController: { rename: async () => {} },
    get: () => undefined,
  }
  const dispatcher = new Dispatcher(ctx, store)
  return { dispatcher, state, store, deliveries, live, dir }
}

/** Move the "last dispatch" time outside the cooldown window (tick uses Date.now()). */
function ageDispatch(state, ms = 90_000) {
  if (state.tasks[0].dispatch === null || state.tasks[0].dispatch === undefined) return
  state.tasks[0].dispatch.at = Date.now() - ms
}

test('normal completion is not re-dispatched immediately: settle keeps the column name, tick does not deliver inside the cooldown window', async t => {
  const { dispatcher, state, deliveries } = await harness(t, { tasks: [{}], autoStatuses: ['test'] })
  await dispatcher.tick()
  assert.equal(deliveries.length, 1, 'the first round is dispatched')
  assert.equal(state.tasks[0].dispatch.state, 'running')

  dispatcher.settle('studio-t-1-qa')
  const dispatch = state.tasks[0].dispatch
  assert.equal(dispatch.state, 'done', 'normal completion is recorded as done, not an idle that wipes status')
  assert.equal(dispatch.status, 'test', 'status must be kept, otherwise tick treats it as "this column was never dispatched"')
  assert.equal(dispatch.advanced, false, 'the card did not change column')

  await dispatcher.tick()
  assert.equal(deliveries.length, 1, 'no re-dispatch inside the cooldown window (it used to rerun every 5 seconds forever)')
})

test('finished without advancing: nudge once after the cooldown, the instruction says "must advance or block"', async t => {
  const { dispatcher, state, deliveries } = await harness(t, { tasks: [{}], autoStatuses: ['test'] })
  await dispatcher.tick()
  dispatcher.settle('studio-t-1-qa')
  ageDispatch(state, 90_000)
  await dispatcher.tick()
  assert.equal(deliveries.length, 2, 'automatically dispatched once more after the cooldown')
  assert.equal(state.tasks[0].dispatch.state, 'running')
  assert.equal(state.tasks[0].dispatch.attempts, 2, 'attempts is +1 on top of the existing count')
  // The agent can no longer move cards (studio_task_update has no status field): the nudge tells it to REPORT an event
  // with studio_emit_event, and to fail loudly with run.heartbeat_or_fail instead of explaining in one sentence and stopping.
  const instruction = nudgeInstruction({ label: 'Pending Testing' }, { attempts: 1 })
  assert.match(instruction, /Pending Testing/, 'the nudge instruction must carry the column name')
  assert.match(instruction, /takeover #2/, 'and the takeover number (attempts + 1)')
  assert.match(instruction, /studio_emit_event/, 'it must clearly tell it to report the outcome as an event')
  assert.match(instruction, /you cannot move cards yourself/)
  assert.match(instruction, /run\.heartbeat_or_fail/, 'if it cannot finish, fail the run - do not just explain in one sentence')
  assert.match(instruction, /run_state "Failed"/)
  assert.match(instruction, /blocker_note/)
  assert.doesNotMatch(instruction, /studio_task_update|studio_task_block/, 'the old advance-by-tool-call wording is gone')
})

test('nudge with the card and its job names the exact event the column ends with', () => {
  const dev = nudgeInstruction({ label: 'In Development' }, { attempts: 0 }, { id: 't-1', code: 'DEV-001', status: 'dev' }, { id: 'JOB-DEV' })
  assert.match(dev, /^The previous round of this card has ended, but it is still in the "In Development" column without moving forward \(takeover #1\)\. /)
  assert.match(dev, /studio_emit_event/)
  assert.match(dev, /event="build\.submitted"/, 'the dev column ends with build.submitted')
  assert.match(dev, /head_commit_sha/)
  assert.match(dev, /run\.heartbeat_or_fail/)
  assert.match(dev, /do not just explain and stop/)
  const review = nudgeInstruction({ label: 'Pending Review' }, { attempts: 2 }, { id: 't-1', code: 'DEV-001', status: 'review' }, { id: 'JOB-REVIEW' })
  assert.match(review, /takeover #3/)
  assert.match(review, /event="review\.verdict"/)
  assert.doesNotMatch(review + dev, /studio_task_update/)
  assert.equal(nudgeInstruction(null, {}).includes('Current column'), true, 'a missing column still produces a usable sentence')
})

test('nudge limit reached: park as blocked and wait for a human, stop spinning', async t => {
  const { dispatcher, state, deliveries } = await harness(t, { tasks: [{}], autoStatuses: ['test'] })
  // Shape = already dispatched 3 rounds (retry.max 2 → limit 3), the last round finished without advancing
  state.tasks[0].dispatch = {
    key: 't-1:test', status: 'test', expert: 'qa', sessionId: 'studio-t-1-qa',
    state: 'done', advanced: false, attempts: 3, at: Date.now() - 200_000,
  }
  await dispatcher.tick()
  assert.equal(deliveries.length, 0, 'once used up there must be no more dispatch')
  assert.ok(state.tasks[0].blocked !== null, 'must be blocked, otherwise a human does not know to step in')
  assert.equal(state.tasks[0].blocked.by, 'System')
  assert.match(state.tasks[0].blocked.reason, /without advancing/)
  assert.ok(state.tasks[0].history.some(entry => /without advancing/.test(entry.note)), 'the card history must leave a trace')
})

test('column changed: the stamp records advanced=true, the next column is dispatched as a new leg (attempts restart from 1)', async t => {
  const { dispatcher, state, deliveries } = await harness(t, {
    tasks: [{}],
    autoStatuses: ['test', 'dev'],
  })
  await dispatcher.tick()
  assert.equal(state.tasks[0].dispatch.attempts, 1)
  // While the agent is running it advances the card to "In Development"
  state.tasks[0].status = 'dev'
  state.tasks[0].role = 'dev'
  dispatcher.settle('studio-t-1-qa')
  assert.equal(state.tasks[0].dispatch.state, 'done')
  assert.equal(state.tasks[0].dispatch.advanced, true, 'the column changed')
  await dispatcher.tick()
  assert.equal(deliveries.length, 2, 'the new column must be dispatched')
  assert.equal(state.tasks[0].dispatch.status, 'dev')
  assert.equal(state.tasks[0].dispatch.attempts, 1, 'column change = new leg, count restarts')
})

test('restart: a card still running when the process ended is dispatched again even if it is not in an auto column', async t => {
  // "Pending Acceptance" (accept / Waiting for Human) used to be the example, but it now belongs to the human gate and is never
  // dispatched (see the next test). In Development is a normal agent column that is not in this config's auto list.
  const { dispatcher, state, deliveries, live } = await harness(t, {
    tasks: [{ status: 'dev' }],
    autoStatuses: ['design', 'dev_ready', 'test'],
  })
  state.tasks[0].dispatch = {
    key: 't-1:dev', status: 'dev', expert: 'dev', sessionId: 'studio-t-1-dev',
    state: 'running', attempts: 0, at: Date.now() - 3 * 60_000,
  }
  live.clear() // In the new process the old sessions are all gone
  await dispatcher.reconcile()
  assert.equal(state.tasks[0].dispatch.status, '', 'clear the stamp, allow re-dispatch')
  assert.equal(state.tasks[0].dispatch.resume, true, 'set the resume flag: not limited by the auto-column allowlist')
  await dispatcher.tick()
  assert.equal(deliveries.length, 1, 'dev is not an auto column, but it must keep running')
})

test('restart: the Human Gate column (Pending Acceptance / Waiting for Human) is never auto-dispatched, not even as a resume', async t => {
  const { dispatcher, state, deliveries, live } = await harness(t, {
    tasks: [{ status: 'accept' }],
    autoStatuses: ['design', 'dev_ready', 'test', 'accept'], // even if an admin ticks it
  })
  state.tasks[0].dispatch = {
    key: 't-1:accept', status: 'accept', expert: 'dev', sessionId: 'studio-t-1-dev',
    state: 'running', attempts: 0, at: Date.now() - 3 * 60_000,
  }
  live.clear()
  await dispatcher.reconcile()
  await dispatcher.tick()
  assert.equal(deliveries.length, 0, 'only a human moves a card out of the gate; an agent must not be woken for it')
})

test('restart: a card whose previous round ended normally without advancing is dispatched once more', async t => {
  const { dispatcher, state, deliveries } = await harness(t, {
    tasks: [{ status: 'dev' }],
    autoStatuses: ['design', 'dev_ready', 'test'],
  })
  state.tasks[0].dispatch = {
    key: 't-1:dev', status: 'dev', expert: 'dev', sessionId: 'studio-t-1-dev',
    state: 'done', advanced: false, attempts: 1, at: Date.now() - 3600_000,
  }
  await dispatcher.reconcile()
  assert.equal(state.tasks[0].dispatch.resume, true)
  await dispatcher.tick()
  assert.equal(deliveries.length, 1, 'continue dispatching after restart, not limited by the auto-column allowlist')
  assert.equal(state.tasks[0].dispatch.attempts, 2, 'a resume counts as the next attempt of the same leg')
})

test('restart: a card a human deliberately "stopped" is left alone (that is the human\'s intent)', async t => {
  const { dispatcher, state, deliveries } = await harness(t, {
    tasks: [{ status: 'test' }],
    autoStatuses: ['test'],
  })
  state.tasks[0].dispatch = {
    key: 't-1:test', status: 'test', expert: 'qa', sessionId: 'studio-t-1-qa',
    state: 'stopped', attempts: 1, at: Date.now() - 10 * 60_000,
  }
  await dispatcher.reconcile()
  assert.equal(state.tasks[0].dispatch.state, 'stopped', 'must not turn "stopped" into a resume')
  await dispatcher.tick()
  assert.equal(deliveries.length, 0, 'a card stopped by a human does not run on its own after restart')
})

test('not in an auto column and no resume flag: tick does not dispatch', async t => {
  const { dispatcher, deliveries } = await harness(t, {
    tasks: [{ status: 'dev' }],
    autoStatuses: ['test'],
  })
  await dispatcher.tick()
  assert.equal(deliveries.length, 0)
})

// ------------------------------------------------------------------ column change / unblock
// Column change = new leg: the old stamp must be cleared, otherwise when the card is sent back to the original column it is treated as "already dispatched" and never moves.

async function realStore(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-continue-store-'))
  const store = new StudioStore(join(dir, 'dsh-studio.json'), {
    dbFile: join(dir, 'dsh-studio.db'),
    secrets: new SecretStore(join(dir, '.secrets.json')),
  })
  await store.ready
  t.after(async () => {
    try { store?.db?.close?.() } catch { /* already closed */ }
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {})
  })
  configureExecutor(new Proxy({}, { get: () => () => undefined }))
  // Gates are irrelevant in this test; turn them off so "blocked from entering development" does not skew the assertions.
  await store.mutate(state => {
    state.config.design = { enabled: false, columns: ['dev'] }
    state.config.reviewGate = { enabled: false, columns: ['test'] }
    state.tasks.push({
      id: 't-move1', code: 'DEV-009', title: 'Column change resets stamp', type: 'dev', status: 'test',
      priority: 'normal', requirementId: '', pointId: '', comments: [], history: [], checklist: [],
      cases: [], artifacts: [], tags: [], links: {}, acceptance: [],
      dispatch: { status: 'test', state: 'done', advanced: true, attempts: 3, at: Date.now() },
    })
  })
  return store
}

test('column change clears the old stamp: a card sent back to the original column can be dispatched again', async t => {
  const store = await realStore(t)
  await updateTask(store, 't-move1', { status: 'dev', by: 'User' })
  const task = store.snapshot().tasks.find(entry => entry.id === 't-move1')
  assert.equal(task.status, 'dev')
  assert.equal(task.dispatch.status, '', 'the old column stamp must be cleared')
  assert.equal(task.dispatch.attempts, 0, 'the new leg counts from scratch')
  assert.equal(task.dispatch.state, 'queued')
})

test('unblocking resets the nudge count: otherwise it hits the limit again immediately and is parked by the system again', async t => {
  const store = await realStore(t)
  await store.mutate(state => {
    const task = state.tasks.find(entry => entry.id === 't-move1')
    task.blocked = { by: 'System', at: Date.now(), reason: 'The AI ran 3 rounds in a row without advancing' }
    task.dispatch = { status: 'test', state: 'done', advanced: false, attempts: 3, at: Date.now() }
  })
  await updateTask(store, 't-move1', { blocked: false, by: 'User' })
  const task = store.snapshot().tasks.find(entry => entry.id === 't-move1')
  assert.equal(task.blocked, null)
  assert.equal(task.dispatch.attempts, 0, 'unblock = carry on, count restarts')
})

test('the "Done" column is never dispatched: not even when ticked into auto-dispatch', async t => {
  const { dispatcher, deliveries } = await harness(t, {
    tasks: [{ status: 'done' }],
    autoStatuses: ['done', 'test'],
  })
  await dispatcher.tick()
  assert.equal(deliveries.length, 0, 'a done card must not make the AI run again')
})

// ---------------------------------------------------------------- concurrency slots and dispatch log
// 2026-11-26 real machine: a product @Architect dispatch + a tick each started a session, settle only marked the latest run,
// the earlier one stayed at doneAt=0 forever; and @-dispatch / "Handle now" completely bypassed the concurrency limit, so with isolation=none
// two cards could change code in the same directory at the same time.

test('settleRun: all unfinished dispatches of the same session are settled, leaving no doneAt=0 ghost records', () => {
  RUN_LOG.length = 0
  try {
    recordRun({ taskId: 't-x', sessionId: 'studio-t-x-dev', expert: 'dev' })
    recordRun({ taskId: 't-x', sessionId: 'studio-t-x-dev', expert: 'dev' })
    settleRun('studio-t-x-dev')
    const mine = RUN_LOG.filter(entry => entry.sessionId === 'studio-t-x-dev')
    assert.equal(mine.length, 2)
    assert.ok(mine.every(entry => entry.doneAt > 0), 'both must have doneAt (it used to mark only the latest)')
  } finally {
    RUN_LOG.length = 0
  }
})

test('manual dispatch is rejected when concurrency slots are full; re-dispatch on the same slot passes', async t => {
  const { dispatcher } = await harness(t, {
    tasks: [{ id: 't-1' }, { id: 't-2' }],
    autoStatuses: ['test'],
  })
  await dispatcher.tick()
  assert.equal(dispatcher.running.size, 1, 'the first card holds the only slot (isolation=none → effective concurrency 1)')
  await assert.rejects(() => dispatcher.launchNow('t-2'), /Concurrency is full/)
  await dispatcher.launchNow('t-1')
  assert.equal(dispatcher.running.size, 1, 'the same expert on the same card is a replacement and does not take a new slot')
})

test('the same card is already running: manual dispatch does not start a second session (manual vs tick collision)', async t => {
  const { dispatcher, state } = await harness(t, { tasks: [{ id: 't-1', status: 'design', role: 'architect' }], autoStatuses: ['design'] })
  state.config.columns.design = { kind: 'pool', id: '', members: [{ kind: 'role', id: 'architect' }], strategy: 'round_robin' }
  state.config.experts = [...state.config.experts, { id: 'arch1', name: 'Architect One', role: 'architect', enabled: true, model: 'acme/flash' }, { id: 'arch2', name: 'Architect Two', role: 'architect', enabled: true, model: 'acme/flash' }]
  await dispatcher.tick()
  assert.equal(dispatcher.running.size, 1, 'tick starts one first')
  /* The round-robin may have just picked arch2: switching to "the other" expert is what exposes the conflict. */
  const runningExpert = String([...dispatcher.running.values()][0]?.expert ?? '')
  const other = runningExpert === 'arch2' ? 'arch1' : 'arch2'
  await assert.rejects(
    () => dispatcher.launchNow('t-1', other),
    /already has a round running/,
    'dispatching the same card to someone else also does not work: two sessions would change the same card',
  )
  assert.equal(dispatcher.running.size, 1, 'a rejection must not leave a second slot behind')
})

test('/agents/stop by sessionId can also stop a card-dispatch session (no more stopped:false)', async t => {
  const { dispatcher, state } = await harness(t, { tasks: [{ id: 't-1' }], autoStatuses: ['test'] })
  await dispatcher.tick()
  const sessionId = String([...dispatcher.running.values()][0]?.sessionId ?? '')
  assert.notEqual(sessionId, '', 'there should be a session after tick')
  const stopped = dispatcher.abortSession(sessionId, 'Super Admin')
  assert.equal(stopped, true, 'it must be stoppable by sessionId')
  assert.equal(dispatcher.running.size, 0, 'the slot must be released')
  assert.equal(state.tasks[0].dispatch?.state, 'stopped')
  assert.equal(state.tasks[0].dispatch?.by, 'Super Admin', 'who stopped it must be recorded')
})

test('conditional block: once the human sign-off arrives, tick unblocks automatically and dispatches normally', async t => {
  const { dispatcher, store, state } = await harness(t, {
    tasks: [{
      id: 't-1',
      blocked: { by: 'agent', at: 1, reason: 'Exit gate only lacks the human sign-off', until: 'human-signoff' },
      signoff: { by: 'Zhang San', at: 2, note: 'ok', actorKind: 'human' },
    }],
    autoStatuses: ['test'],
  })
  await dispatcher.tick()
  const task = store.snapshot().tasks.find(entry => entry.id === 't-1')
  assert.equal(task.blocked, null, 'once the condition is met the block must be cleared automatically')
  assert.ok((task.history ?? []).some(row => /System unblocked automatically/.test(String(row.note ?? ''))), 'history must keep one line for the automatic system unblock')
  assert.ok(dispatcher.running.size >= 1 || (task.dispatch !== null && task.dispatch !== undefined), 'after unblocking this round should be dispatched')
  assert.equal(state.tasks.length, 1)
})

test('stop trace: abortTask records who stopped it and writes a line in history', async t => {
  const { dispatcher, store } = await harness(t, { tasks: [{ id: 't-1' }], autoStatuses: ['test'] })
  await dispatcher.tick()
  assert.equal(dispatcher.running.size, 1)
  const stopped = dispatcher.abortTask('t-1', undefined, 'User')
  assert.equal(stopped, 1)
  const task = store.snapshot().tasks.find(entry => entry.id === 't-1')
  assert.equal(task.dispatch.state, 'stopped')
  assert.equal(task.dispatch.by, 'User')
  assert.ok((task.history ?? []).some(row => /Stopped: /.test(String(row.note ?? ''))), 'history must say "Stopped: …"')
})
