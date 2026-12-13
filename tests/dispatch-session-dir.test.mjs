// Which directory a dispatch session lands in — goes through the real Dispatcher.ensureSession and only replaces the host's agents /
// workspaceRegistry with stubs: asserts the session cwd, the registered workspace name and whether it was attached to the workspace member list.
//
// This chain decides which workspace in the DSH sidebar a dispatch session appears in: running in the right directory solves only half,
// the other half is workspace.attachSession() (the host's membership is an explicit list that is bootstrapped only once).
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Dispatcher, configureDispatcher } from '../src/host/dispatcher.js'

const EXPERT = { id: 'dev', name: 'Developer', role: 'dev', model: 'acme/flash' }

function harness({ config, worktree, attachFails = 0 }) {
  const calls = { workspaces: [], created: [], attached: [] }
  configureDispatcher({ ensureWorktree: async () => worktree })
  const store = {
    snapshot: () => ({ config, tasks: [], requirements: [] }),
    mutate: async fn => fn({}),
  }
  const failures = new Map()
  const workspaceFor = dir => ({
    id: `ws:${dir}`,
    path: dir,
    sessionIds: [],
    attachSession: async sessionId => {
      const already = failures.get(sessionId) ?? 0
      if (already < attachFails) {
        failures.set(sessionId, already + 1)
        calls.attached.push({ dir, sessionId, ok: false })
        throw new Error('session header not on disk yet')
      }
      calls.attached.push({ dir, sessionId, ok: true })
    },
  })
  const ctx = {
    agents: {
      get: () => undefined,
      create: async options => {
        calls.created.push(options)
        return { agent: { session: {} }, dispose: async () => {} }
      },
    },
    workspaceRegistry: {
      create: async (dir, title) => {
        calls.workspaces.push({ dir, title })
        return workspaceFor(dir)
      },
    },
    permissionPresets: { set: () => {} },
    sessionController: { rename: async () => {} },
    get: () => undefined,
  }
  return { dispatcher: new Dispatcher(ctx, store), calls }
}

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-dispatch-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  return dir
}

test('project has a code directory: the session cwd is the repo, the workspace is named after the project and the session is attached to it', async t => {
  const repo = await tempDir(t)
  const scratch = join(repo, 'scratch')
  const { dispatcher, calls } = harness({
    config: {
      agents: { workspaceDir: scratch, isolation: 'none', agentPreset: 'standard' },
      projects: [{ id: 'p1', name: 'Order Center', repoPath: repo }],
    },
  })
  const task = { id: 't-1', code: 'DEV-001', project: 'p1' }
  await dispatcher.ensureSession('studio-t-1-dev', task, EXPERT, dispatcher.config().agents)
  assert.equal(calls.created.length, 1)
  assert.equal(calls.created[0].meta.cwd, repo, 'the session must run inside the project repo, otherwise the sidebar can only show it as "Ungrouped"')
  assert.deepEqual(calls.workspaces, [{ dir: repo, title: 'Order Center' }])
  assert.deepEqual(calls.attached, [{ dir: repo, sessionId: 'studio-t-1-dev', ok: true }], 'registering the directory is not enough, the session must be on the workspace list')
})

test('project code directory missing: do not create an empty directory as a repo, fall back to the fallback directory', async t => {
  const root = await tempDir(t)
  const missing = join(root, 'repo-that-does-not-exist')
  const scratch = join(root, 'scratch')
  const { dispatcher, calls } = harness({
    config: {
      agents: { workspaceDir: scratch, isolation: 'none' },
      projects: [{ id: 'p1', name: 'Order Center', repoPath: missing }],
    },
  })
  await dispatcher.ensureSession('studio-t-2-dev', { id: 't-2', code: 'DEV-002', project: 'p1' }, EXPERT, dispatcher.config().agents)
  assert.equal(calls.created[0].meta.cwd, scratch)
  assert.deepEqual(calls.workspaces, [{ dir: scratch, title: 'Studio workspace' }])
  assert.deepEqual(calls.attached, [{ dir: scratch, sessionId: 'studio-t-2-dev', ok: true }])
  assert.ok(dispatcher.log.some(entry => entry.line.includes('Project code directory does not exist')), 'a log line must explain why it fell back')
})

test('worktree ready: the session runs inside the worktree and the workspace name carries the project and card number', async t => {
  const repo = await tempDir(t)
  const worktree = join(repo, '.agents', 'worktrees', 'DEV-001-t1')
  const { dispatcher, calls } = harness({
    config: {
      agents: { workspaceDir: join(repo, 'scratch'), isolation: 'worktree' },
      projects: [{ id: 'p1', name: 'Order Center', repoPath: repo }],
    },
    worktree: { path: worktree, branch: 'task/DEV-001-t1', repo },
  })
  await dispatcher.ensureSession('studio-t-3-dev', { id: 't-3', code: 'DEV-001', project: 'p1' }, EXPERT, dispatcher.config().agents)
  assert.equal(calls.created[0].meta.cwd, worktree)
  assert.deepEqual(calls.workspaces, [{ dir: worktree, title: 'Order Center · DEV-001' }])
  assert.deepEqual(calls.attached, [{ dir: worktree, sessionId: 'studio-t-3-dev', ok: true }])
})

test('card without a project: fall back to the fallback directory with a fixed workspace name (not named after whichever card was dispatched first)', async t => {
  const scratch = await tempDir(t)
  const { dispatcher, calls } = harness({
    config: { agents: { workspaceDir: scratch, isolation: 'none' }, projects: [] },
  })
  await dispatcher.ensureSession('studio-t-4-dev', { id: 't-4', code: 'DEV-004' }, EXPERT, dispatcher.config().agents)
  assert.equal(calls.created[0].meta.cwd, scratch)
  assert.deepEqual(calls.workspaces, [{ dir: scratch, title: 'Studio workspace' }])
  assert.deepEqual(calls.attached, [{ dir: scratch, sessionId: 'studio-t-4-dev', ok: true }])
})

test('session header not on disk yet: attach after retrying; if it keeps failing only log it and dispatch proceeds as usual', async t => {
  const scratch = await tempDir(t)
  const flaky = harness({
    config: { agents: { workspaceDir: scratch, isolation: 'none' }, projects: [] },
    attachFails: 2,
  })
  await flaky.dispatcher.ensureSession('studio-t-5-dev', { id: 't-5', code: 'DEV-005' }, EXPERT, flaky.dispatcher.config().agents)
  assert.deepEqual(flaky.calls.attached.map(item => item.ok), [false, false, true], 'the first two reads cannot find the session header, the third succeeds')

  const broken = harness({
    config: { agents: { workspaceDir: scratch, isolation: 'none' }, projects: [] },
    attachFails: 99,
  })
  const agent = await broken.dispatcher.ensureSession('studio-t-6-dev', { id: 't-6', code: 'DEV-006' }, EXPERT, broken.dispatcher.config().agents)
  assert.equal(broken.calls.created.length, 1, 'failing to attach to a workspace does not stop the session being created')
  assert.ok(agent !== undefined)
  assert.ok(broken.dispatcher.log.some(entry => entry.line.includes('Ungrouped')), 'a log line must say the sidebar will still show "Ungrouped"')
})

test('startup self-heal: the cwd of the old session is already in a workspace but not on its list → attach it (only studio- sessions are touched)', async () => {
  const calls = []
  const registry = {
    list: () => [
      { id: 'w-scratch', path: 'C:/scratch', sessionIds: [], attachSession: async id => { calls.push(['w-scratch', id]) } },
      { id: 'w-repo', path: 'C:/repo', sessionIds: ['studio-t-9-dev'], attachSession: async id => { calls.push(['w-repo', id]) } },
    ],
  }
  const persistence = {
    list: () => [
      { header: { id: 'studio-t-1-dev', cwd: 'C:/scratch' } },
      { header: { id: 'studio-t-9-dev', cwd: 'C:/repo' } },
      { header: { id: 'studio-t-2-dev', cwd: 'C:\\scratch\\' } },
      { header: { id: 'session-user-1', cwd: 'C:/scratch' } },
      { header: { id: 'studio-t-3-dev', cwd: 'C:/somewhere/else' } },
    ],
  }
  const ctx = {
    agents: { get: () => undefined },
    workspaceRegistry: registry,
    get: name => (name === 'sessionPersistence' ? persistence : undefined),
  }
  const store = { snapshot: () => ({ config: {}, tasks: [], requirements: [] }), mutate: async fn => fn({}) }
  const dispatcher = new Dispatcher(ctx, store)
  assert.equal(await dispatcher.healWorkspaceMembership(), 2)
  assert.deepEqual(calls, [['w-scratch', 'studio-t-1-dev'], ['w-scratch', 'studio-t-2-dev']])
})

test('startup self-heal: no blow-up when the host gives no sessionPersistence / no workspace list', async () => {
  const store = { snapshot: () => ({ config: {}, tasks: [], requirements: [] }), mutate: async fn => fn({}) }
  const bare = new Dispatcher({ agents: { get: () => undefined }, get: () => undefined }, store)
  assert.equal(await bare.healWorkspaceMembership(), 0)

  const throwing = new Dispatcher({
    agents: { get: () => undefined },
    workspaceRegistry: { list: () => { throw new Error('registry not ready') } },
    get: () => ({ list: () => [] }),
  }, store)
  assert.equal(await throwing.healWorkspaceMembership(), 0)
  assert.ok(throwing.log.some(entry => entry.line.includes('Failed to read the workspace list')))
})

// 2026-11-26 real machine: sessions are grouped by their cwd at creation, so after a card changed dispatch directory and attached again it stayed in two workspaces;
// the host startup validation failed outright (workspaceRegistry would not start → /studio-api all down, twice on .218).

test('joinWorkspace: detach the session from the old workspace first, then attach it to the new one', async () => {
  const attached = []
  const detached = []
  const oldWs = {
    id: 'ws-old', title: 'Old workspace', sessionIds: ['studio-t-9-dev'],
    attachSession: async () => {},
    detachSession: async id => { detached.push(id); oldWs.sessionIds = oldWs.sessionIds.filter(x => x !== id) },
  }
  const newWs = { id: 'ws-new', title: 'New workspace', sessionIds: [], attachSession: async id => { attached.push(id) } }
  const ctx = { workspaceRegistry: { list: () => [oldWs, newWs], resolveByPath: async () => newWs }, get: () => undefined }
  const store = { snapshot: () => ({ config: { agents: {} }, tasks: [], requirements: [] }), mutate: async fn => fn({}) }
  const dispatcher = new Dispatcher(ctx, store)
  const ok = await dispatcher.joinWorkspace({ workspace: newWs, dir: '/tmp/x', sessionId: 'studio-t-9-dev' })
  assert.equal(ok, true)
  assert.deepEqual(detached, ['studio-t-9-dev'], 'the old workspace registration must be removed first')
  assert.deepEqual(attached, ['studio-t-9-dev'], 'then attach to the new workspace')
  assert.deepEqual(oldWs.sessionIds, [])
})

test('joinWorkspace: do not detach when it is already only in the new workspace', async () => {
  const attached = []
  const detached = []
  const only = { id: 'ws-1', title: 'Only', sessionIds: ['studio-t-9-dev'], attachSession: async id => { attached.push(id) }, detachSession: async id => { detached.push(id) } }
  const ctx = { workspaceRegistry: { list: () => [only], resolveByPath: async () => only }, get: () => undefined }
  const store = { snapshot: () => ({ config: { agents: {} }, tasks: [], requirements: [] }), mutate: async fn => fn({}) }
  const dispatcher = new Dispatcher(ctx, store)
  await dispatcher.joinWorkspace({ workspace: only, dir: '/tmp/x', sessionId: 'studio-t-9-dev' })
  assert.deepEqual(detached, [], 'the target is itself, it must not detach')
  assert.deepEqual(attached, ['studio-t-9-dev'])
})
