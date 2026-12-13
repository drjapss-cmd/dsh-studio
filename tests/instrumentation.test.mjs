// Regression for "a ruler that was written must be wired to the UI": stalled count, share of executable cases.
//
// 背景：`dispatch-state.js` 的 isStalled / countStalled 和 `case-strength.js` 的 meetsCoverageTarget
// 一直只有单测在用 —— 尺子做了，没人量。2026-11-20 把它们接进工作台与需求准出。
import assert from 'node:assert/strict'
import test from 'node:test'

import { configureExecutor, buildDashboard, requirementProgress } from '../src/host/executor.js'

configureExecutor(new Proxy({
  bugSla: () => ({ state: 'ok', dueAt: 0, leftMs: 0 }),
  healthReport: () => ({ broken: 0 }),
  activeDispatcher: null,
  releaseGate: () => ({ blockers: [] }),
  serviceDependencies: () => undefined,
  serviceConflicts: () => undefined,
}, { get: (target, key) => (key in target ? target[key] : () => undefined) }))

const card = (overrides = {}) => ({
  id: 't-1', code: 'DEV-001', title: 'Login lockout', status: 'dev', role: 'dev',
  requirementId: 'r1', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
  ...overrides,
})

test('the dashboard counts "stalled" correctly: the dispatch stamp is still on this column but the session is no longer running', () => {
  // 真停摆 = 印记匹配这一列但没人收：用 abandoned（停止键写的是 stopped，那是人主动停的，不算故障）
  const stalled = card({ dispatch: { status: 'dev', state: 'abandoned', attempts: 2 } })
  const running = card({ id: 't-2', code: 'DEV-002', dispatch: { status: 'dev', state: 'running' } })
  const queued = card({ id: 't-3', code: 'DEV-003', dispatch: null })
  const dash = buildDashboard({ tasks: [stalled, running, queued], requirements: [], releases: [], config: { experts: [] } })
  assert.equal(dash.risks.stalled, 1, '只有那 1 张是真的停摆（running 在跑、queued 没派过）')
  assert.deepEqual(dash.list.stalled.map(item => item.id), ['t-1'])
})

test('requirement exit: an executable-case share below 60% blocks signing and gives the reading', () => {
  const requirement = { id: 'r1', code: 'REQ-2026-001', title: 'Refund ledger', points: [], status: 'active' }
  const tasks = [card({
    cases: [
      { id: 'c1', title: 'Real case', result: 'pass', http: { method: 'GET', url: '/x', expectStatus: 200 } },
      { id: 'c2', title: 'Title only 1', result: 'pending' },
      { id: 'c3', title: 'Title only 2', result: 'pending' },
      { id: 'c4', title: 'Title only 3', result: 'pending' },
    ],
  })]
  const progress = requirementProgress({ tasks, requirements: [requirement], releases: [], config: { experts: [], design: {} } }, requirement)
  const blockers = (progress.gate?.blockers ?? []).join(' ')
  assert.equal(progress.gate?.ready, false, '低于 60% 不该放行')
  assert.match(blockers, /Only 1\/4 test cases are executable/, '要把 1/4 这个数字说出来：' + blockers)
  assert.match(blockers, /60%/, '要带上目标值，否则人不知道差多少')
  assert.deepEqual(progress.coverage, { total: 4, executable: 1, draft: 3, rate: 0.25 }, '列表/详情要能直接显示覆盖率')
})

test('requirement exit: this item is not mentioned when all cases carry assertions (do not nag once the target is met)', () => {
  const requirement = { id: 'r1', code: 'REQ-2026-002', title: 'x', points: [], status: 'active' }
  const tasks = [card({
    cases: [
      { id: 'c1', title: 'a', result: 'pass', http: { method: 'GET', url: '/a', expectStatus: 200 } },
      { id: 'c2', title: 'b', result: 'pass', shell: { command: 'true', expectExit: 0 } },
    ],
  })]
  const progress = requirementProgress({ tasks, requirements: [requirement], releases: [], config: { experts: [], design: {} } }, requirement)
  assert.ok(!(progress.gate?.blockers ?? []).join(' ').includes('test cases are executable'), '达标了不该有这条')
})
test('the dashboard judges stalls by the live-session table: long-running but alive does not count, just-died counts immediately', () => {
  /* 只按「派单超过 10 分钟」兜底会把这两种情况判反：活着的长任务被标停摆、刚死的要等 10 分钟。
     这里注入一个假派单器：live-1 活着、dead-1 已经没了。 */
  configureExecutor({ activeDispatcher: { running: new Map([['slot-1', { sessionId: 'live-1' }]]), hasLiveSession: id => id === 'live-1' } })
  try {
    const longAlive = card({ id: 't-live', code: 'DEV-010', dispatch: { status: 'dev', state: 'running', sessionId: 'live-1', at: Date.now() - 30 * 60 * 1000 } })
    const justDead = card({ id: 't-dead', code: 'DEV-011', dispatch: { status: 'dev', state: 'running', sessionId: 'dead-1', at: Date.now() } })
    const dash = buildDashboard({ tasks: [longAlive, justDead], requirements: [], releases: [], config: { experts: [] } })
    assert.equal(dash.risks.stalled, 1, '活着的长任务不算停摆，刚死的立刻算')
    assert.deepEqual(dash.list.stalled.map(item => item.id), ['t-dead'])
  } finally {
    configureExecutor({ activeDispatcher: null })
  }
})
