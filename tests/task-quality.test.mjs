// Regression for the project check (local quality command): data shape, command resolution, a real run, the exit gate.
// The criteria here must come from what the machine really ran, so the tests spawn real child processes too.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { qualityTargetFor, sanitizeQuality } from '../src/host/card-quality.js'
import { defaultConfig } from '../src/host/domain.js'
import { configureExecutor, runTaskQuality, taskExitGate } from '../src/host/executor.js'
import { runQualityCommand } from '../src/host/quality-runner.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

// The gate uses host capabilities (service dependencies / parallel conflicts); this gives a minimal "none" implementation.
configureExecutor(new Proxy({}, { get: () => () => undefined }))

const node = process.execPath
const runNode = script => `"${node}" -e "${script}"`

const project = (overrides = {}) => ({
  id: 'proj-1',
  name: 'Order Center',
  key: 'ORD',
  repoPath: '',
  baseBranch: 'main',
  qualityCmd: '',
  qualityTimeoutMs: 120000,
  services: [],
  iterations: [],
  repos: [],
  ...overrides,
})

const card = (overrides = {}) => ({
  id: 't-q1',
  code: 'DEV-001',
  title: '(self-check) project check takes part in the exit',
  type: 'dev',
  status: 'test',
  role: 'dev',
  project: 'proj-1',
  service: 'svc-1',
  requirementId: '',
  checklist: [],
  // A card that can pass the case gate: each of the three lines has one executable, passing case
  // (the case gate is on by default and blocks a dev card with zero cases; the three-tier gate requires runnable unit / integration / end-to-end cases)
  cases: [
    { id: 'c1', title: 'Smoke', http: { method: 'GET', url: 'http://127.0.0.1:9/health', expectStatus: 200 }, result: 'pass' },
    { id: 'c2', title: 'Unit test', shell: { command: 'node --test', expectExit: 0 }, result: 'pass' },
    { id: 'c3', title: 'Page', browser: { url: '/' }, result: 'pass' },
  ],
  artifacts: [],
  comments: [],
  history: [],
  blocked: null,
  signoff: { by: 'Zhang San', at: Date.now(), note: 'verified', actorKind: 'human', source: 'session' },
  coding: {
    agent: 'claude-code',
    model: 'deepseek-v4.1-flash',
    branch: 'feat/quality',
    unitTests: { total: 3, passed: 3 },
    review: { status: 'approved', by: 'Architect', note: 'fine' },
  },
  ...overrides,
})

test('sanitizeQuality: never run is null, output keeps only the tail, ok only accepts true', () => {
  assert.equal(sanitizeQuality(null), null)
  assert.equal(sanitizeQuality({ cmd: '   ' }), null)
  const long = 'x'.repeat(6000) + 'tail-marker'
  const quality = sanitizeQuality({ cmd: 'npm run check', exitCode: 1, ok: 'yes', output: long })
  assert.equal(quality.ok, false, 'ok only accepts boolean true')
  assert.equal(quality.exitCode, 1)
  assert.ok(quality.output.length <= 4000, `output should be truncated, actual ${quality.output.length}`)
  assert.ok(quality.output.endsWith('tail-marker'), 'truncation must keep the tail, not the head')
  assert.equal(sanitizeQuality({ cmd: 'x', exitCode: 'boom' }).exitCode, null, 'a non-numeric exit code is recorded as null')
})

test('qualityTargetFor: the service command wins, the project is the fallback; unset returns null; cwd prefers the worktree', () => {
  const config = defaultConfig()
  config.projects = [
    project({
      qualityCmd: 'npm run check',
      services: [
        { id: 'svc-1', name: 'order-service', repoPath: '/srv/order', baseBranch: 'main', qualityCmd: 'pnpm test' },
        { id: 'svc-2', name: 'pay-service', repoPath: '/srv/pay', baseBranch: 'main', qualityCmd: '' },
      ],
    }),
  ]
  const svc1 = qualityTargetFor(config, card({ service: 'svc-1' }))
  assert.equal(svc1.cmd, 'pnpm test')
  assert.equal(svc1.source, 'service')
  assert.equal(svc1.cwd, '/srv/order')

  const svc2 = qualityTargetFor(config, card({ service: 'svc-2' }))
  assert.equal(svc2.cmd, 'npm run check', 'when the service has none, use the project one')
  assert.equal(svc2.source, 'project')
  assert.equal(svc2.cwd, '/srv/pay')

  const withWorktree = qualityTargetFor(config, card({ service: 'svc-1', worktree: { path: '/tmp/wt-1' } }))
  assert.equal(withWorktree.cwd, '/tmp/wt-1', 'with a worktree, check the worktree, not the main directory')

  // The card has no project but the requirement does: it must still be found (when splitting cards the project is often only on the requirement)
  const inherited = qualityTargetFor(config, card({ project: '', requirementId: 'req-1' }), [{ id: 'req-1', project: 'proj-1' }])
  assert.equal(inherited.service, 'order-service', 'with a single service, use it as the fallback')

  // Nobody configured it = null (not a failure)
  const empty = defaultConfig()
  empty.projects = [project()]
  assert.equal(qualityTargetFor(empty, card()), null)

  // timeout clamping
  const clamped = qualityTargetFor(config, card({ service: 'svc-1', project: 'proj-1' }))
  assert.equal(clamped.timeoutMs, 120000)
})

test('runQualityCommand: pass / fail / timeout are all reported honestly without throwing', async () => {
  const okRun = await runQualityCommand({ cmd: runNode("console.log('all good')") })
  assert.equal(okRun.ok, true)
  assert.equal(okRun.exitCode, 0)
  assert.match(okRun.output, /all good/)

  const badRun = await runQualityCommand({ cmd: runNode('process.exit(3)') })
  assert.equal(badRun.ok, false)
  assert.equal(badRun.exitCode, 3)

  const missing = await runQualityCommand({ cmd: 'definitely-not-a-command-xyz' })
  assert.equal(missing.ok, false, 'a non-existent command is also a failure and must not pretend to pass')

  const slow = await runQualityCommand({ cmd: runNode('setTimeout(()=>{},10000)'), timeoutMs: 1200 })
  assert.equal(slow.ok, false)
  assert.equal(slow.timedOut, true, 'a timeout must be flagged, otherwise "stuck" is read as "failed"')
  assert.equal(slow.exitCode, null)
})

test('exit: a configured command that was never run blocks, a failing run blocks, only a run that passes lets through', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-quality-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.projects = [
        project({
          services: [{ id: 'svc-1', name: 'order-service', repoPath: dir, baseBranch: 'main', qualityCmd: runNode("console.log('checked')"), qualityTimeoutMs: 30000 }],
        }),
      ]
      state.tasks.push(card())
    })
    const before = store.snapshot()
    const gateBefore = taskExitGate(before, before.tasks[0])
    assert.ok(gateBefore.blockers.some(text => text.includes('has not been run on this card')), `a configured command that was never run should block: ${gateBefore.blockers.join('; ')}`)

    const passed = await runTaskQuality(store, 't-q1', { by: 'Developer' })
    assert.equal(passed.quality.ok, true)
    assert.equal(passed.target.service, 'order-service')
    const afterPass = store.snapshot()
    assert.equal(afterPass.tasks[0].quality.ok, true, 'the result must be persisted')
    assert.equal(taskExitGate(afterPass, afterPass.tasks[0]).blockers.length, 0, `once passed there should be no blockers: ${taskExitGate(afterPass, afterPass.tasks[0]).blockers.join('; ')}`)

    // Switch to a command that fails: running again must block
    await store.mutate(state => {
      state.config.projects[0].services[0].qualityCmd = runNode("console.log('boom'); process.exit(2)")
    })
    const failed = await runTaskQuality(store, 't-q1', { by: 'Developer' })
    assert.equal(failed.quality.ok, false)
    assert.equal(failed.quality.exitCode, 2)
    const afterFail = store.snapshot()
    const blockers = taskExitGate(afterFail, afterFail.tasks[0]).blockers
    assert.ok(blockers.some(text => text.includes('Project check failed')), `a failing run must block: ${blockers.join('; ')}`)
    assert.ok(afterFail.tasks[0].history.some(entry => String(entry.note ?? '').includes('Project check failed')), 'history must keep a trace')

    // No command configured: report an explicit error, not a silent pass
    await store.mutate(state => { state.config.projects[0].services[0].qualityCmd = '' })
    await assert.rejects(() => runTaskQuality(store, 't-q1', { by: 'Developer' }), /no project check command configured/)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exit: product / design cards (no run record) must not be blocked by the code check', () => {
  const state = {
    tasks: [],
    config: { ...defaultConfig(), projects: [project({ qualityCmd: 'npm run check', services: [{ id: 'svc-1', name: 's', repoPath: '/srv/s', baseBranch: 'main' }] })] },
  }
  const design = card({ coding: null, type: 'design', role: 'architect' })
  const gate = taskExitGate(state, design)
  assert.ok(!gate.blockers.some(text => text.includes('Project check')), `a card without code changes must not be blocked: ${gate.blockers.join('; ')}`)
})

test('exit: a code/test card with zero cases is blocked (the case gate is on by default); product cards are not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-casegate-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push(card({ id: 't-dev', code: 'DEV-010', type: 'dev', cases: [] }))
      state.tasks.push(card({ id: 't-doc', code: 'REQ-010', type: 'requirement', cases: [] }))
    })
    const snapshot = store.snapshot()
    const devGate = taskExitGate(snapshot, snapshot.tasks.find(item => item.id === 't-dev'))
    assert.ok(devGate.blockers.some(text => text.includes('has no test case at all')), `a dev card with zero cases should be blocked: ${devGate.blockers.join('; ')}`)

    const docGate = taskExitGate(snapshot, snapshot.tasks.find(item => item.id === 't-doc'))
    assert.equal(docGate.blockers.some(text => text.includes('has no test case at all')), false, 'product / requirement cards must not be blocked by the case gate')

    // With the gate off it falls back to a warning
    await store.mutate(state => { state.config.caseGate = { enabled: false } })
    const off = store.snapshot()
    const offGate = taskExitGate(off, off.tasks.find(item => item.id === 't-dev'))
    assert.equal(offGate.blockers.some(text => text.includes('has no test case at all')), false, 'with the gate off it must not block')
    assert.ok(offGate.warnings.some(text => text.includes('has no test cases')), 'with the gate off a warning is still given')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
