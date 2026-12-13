// Three-tier testing (unit / integration / end-to-end): tier inference, progress summary, gap detection, test plan, exit gate and prompt.
// This group is the yardstick for "tested thoroughly": cases that run but have no tiers verify only one line.
import assert from 'node:assert/strict'
import test from 'node:test'

import { configureDispatcher, buildExpertPrompt } from '../src/host/dispatcher.js'
import { configureExecutor, taskExitGate } from '../src/host/executor.js'
import { publicCases, sanitizeCase } from '../src/host/domain.js'
import {
  applyTierDeclarations,
  inferTier,
  planLine,
  sanitizeTestPlan,
  testPlanGaps,
  testPlanSummary,
  tierOf,
  tierRows,
} from '../src/host/test-plan.js'

configureDispatcher(new Proxy({}, { get: () => () => undefined }))
configureExecutor(new Proxy({}, { get: () => () => undefined }))

const http = (extra = {}) => ({ http: { method: 'GET', url: '/health', expectStatus: 200 }, result: 'pass', ...extra })
const shell = (command, extra = {}) => ({ shell: { command, expectExit: 0 }, result: 'pass', ...extra })
const browser = (extra = {}) => ({ browser: { url: '/' }, result: 'pass', ...extra })
const db = (extra = {}) => ({ db: { file: '/tmp/x.db', sql: 'select 1' }, result: 'pass', ...extra })

test('tier inference: judged by the executable definition, not the case title', () => {
  assert.equal(inferTier(browser()), 'e2e')
  assert.equal(inferTier(http()), 'integration')
  assert.equal(inferTier({ http: { method: 'POST', url: '', steps: [{ method: 'GET', url: '/a' }] } }), 'integration', 'a multi-step case with only steps is also integration')
  assert.equal(inferTier(db()), 'integration')
  assert.equal(inferTier(shell('node --test tests/login.test.mjs')), 'unit')
  assert.equal(inferTier(shell('npm test')), 'unit')
  assert.equal(inferTier(shell('pytest -q tests/')), 'unit')
  assert.equal(inferTier(shell('npm run test:e2e')), 'e2e', 'e2e must match first, not be grabbed by npm test')
  assert.equal(inferTier(shell('npx playwright test')), 'e2e')
  assert.equal(inferTier(shell('curl -s http://127.0.0.1:8080/api/x')), 'integration', 'curl against an API is integration in essence')
  assert.equal(inferTier(shell('echo hello')), 'other')
  assert.equal(inferTier({ title: 'draft with only a title' }), 'other', 'a case that cannot run belongs to no tier')
})

test('tier: an explicit tier wins over inference; an invalid value counts as unset', () => {
  assert.equal(tierOf({ ...shell('echo hi'), tier: 'e2e' }), 'e2e')
  assert.equal(tierOf({ ...http(), tier: 'nope' }), 'integration')
  const saved = sanitizeCase({ title: 'x', tier: 'E2E', http: { method: 'GET', url: '/x', expectStatus: 200 } }, 0)
  assert.equal(saved.tier, 'e2e', 'case is normalized')
  assert.equal(sanitizeCase({ title: 'y', tier: 'smoke' }, 0).tier, '', 'an unknown tier is stored as an empty string (= auto)')
})

test('tiered progress: each line counts pass/fail/executable on its own; a draft without assertions is not executable', () => {
  const rows = tierRows([
    { ...shell('node --test a.test.mjs'), result: 'pass' },
    { title: 'Draft: boundary values', result: 'pending' },
    { ...http(), result: 'fail' },
    { ...browser(), result: 'pending' },
    { ...db(), result: 'pass' },
  ])
  const byTier = Object.fromEntries(rows.map(row => [row.tier, row]))
  assert.deepEqual([byTier.unit.total, byTier.unit.executable, byTier.unit.pass], [1, 1, 1])
  assert.deepEqual([byTier.integration.total, byTier.integration.executable, byTier.integration.fail], [2, 2, 1])
  assert.deepEqual([byTier.e2e.total, byTier.e2e.pending], [1, 1])
  assert.deepEqual([byTier.other.total, byTier.other.executable], [1, 0], 'a title-only draft lands in other and is not counted as executable')
  assert.deepEqual(rows.map(row => row.tier), ['unit', 'integration', 'e2e', 'other'], 'fixed order, the UI need not sort again')
})

test('gaps: only a tier that should have executable cases but has none is a gap; "not applicable" needs a reason', () => {
  const onlyHttp = testPlanSummary([http()], null)
  assert.deepEqual(onlyHttp.gaps.map(gap => gap.tier), ['unit', 'e2e'])
  assert.match(planLine(onlyHttp), /Unit tests passed 0\/0/)

  const excluded = testPlanSummary([http()], { excluded: { e2e: 'This change only touches backend APIs, no frontend change' } })
  assert.deepEqual(excluded.gaps.map(gap => gap.tier), ['unit'])
  assert.match(planLine(excluded), /End-to-end tests not applicable \(This change only touches backend APIs/)

  const all = testPlanSummary([shell('npm test'), http(), browser()], null)
  assert.deepEqual(all.gaps, [], 'no gaps when all three lines have executable cases')

  const emptyReason = sanitizeTestPlan({ excluded: { e2e: '   ' } })
  assert.equal(emptyReason, null, 'an empty reason equals not written and cannot count as "not applicable"')
})

test('test plan: an invalid declaration is rejected as a whole; applicable=true restores applicability', () => {
  const badTier = applyTierDeclarations(null, [{ tier: 'smoke', reason: 'x' }])
  assert.equal(badTier.changed, 0)
  assert.match(badTier.errors.join(), /Unknown test tier/)

  const noReason = applyTierDeclarations(null, [{ tier: 'unit', applicable: false }])
  assert.match(noReason.errors.join(), /requires a reason/, '"not applicable" without a reason cannot be told apart from "forgot to test"')

  const ok = applyTierDeclarations(null, [{ tier: 'unit', applicable: false, reason: 'config-only change, no executable code' }], { by: 'QA Engineer', at: 123 })
  assert.equal(ok.changed, 1)
  assert.deepEqual(ok.plan.excluded, { unit: 'config-only change, no executable code' })
  assert.equal(ok.plan.by, 'QA Engineer')

  const restored = applyTierDeclarations(ok.plan, [{ tier: 'unit', applicable: true }], { by: 'QA Engineer', at: 456 })
  assert.equal(restored.changed, 1)
  assert.deepEqual(restored.plan.excluded, {})
})

test('gap wording says how to fill it: add cases or state not applicable', () => {
  const gaps = testPlanGaps([{ tier: 'unit', total: 0, executable: 0, applicable: true }])
  assert.equal(gaps.length, 1)
  assert.match(gaps[0].why, /No test case at all/)
  const summary = testPlanSummary([], null)
  assert.equal(summary.rate, null, 'with no cases the coverage rate is null, not 0')
})

// Exit gate: on code-type cards each of the three lines needs executable cases (or a reasoned not-applicable).
const devCard = {
  id: 't-1', code: 'DEV-001', title: 'Login lockout', type: 'dev', status: 'accept',
  cases: [{ id: 'c1', title: 'API 200', result: 'pass', http: { method: 'GET', url: '/x', expectStatus: 200 } }],
  checklist: [], artifacts: [{ kind: 'report', title: 'Test report', status: 'delivered' }],
  blocked: null, gitlabMR: null, coding: null,
  signoff: { by: 'Zhang San', at: 1, note: 'reviewed by a human', actorKind: 'human' },
}
const gateOf = (card, config = {}) => taskExitGate({ tasks: [card], config: { experts: [], ...config } }, card)
const has = (gate, keyword) => gate.blockers.some(item => item.includes(keyword))

test('exit: with only integration cases, the unit / end-to-end gaps block', () => {
  const gate = gateOf(devCard)
  assert.equal(has(gate, 'The three test tiers still have gaps'), true)
  assert.equal(has(gate, 'Unit tests'), true)
  assert.equal(has(gate, 'End-to-end tests'), true)
})

test('exit: stating not applicable stops the block (the gate accepts reasons, not silence)', () => {
  const card = { ...devCard, testPlan: { excluded: { unit: 'config-only change', e2e: 'only backend APIs changed' }, by: 'QA Engineer', at: 1 } }
  assert.equal(has(gateOf(card), 'The three test tiers still have gaps'), false)
})

test('exit: passes when all three lines have executable cases; product cards are exempt', () => {
  const full = { ...devCard, cases: [shell('npm test'), http(), browser()] }
  assert.equal(has(gateOf(full), 'The three test tiers still have gaps'), false)
  const product = { ...devCard, type: 'requirement' }
  assert.equal(has(gateOf(product), 'The three test tiers still have gaps'), false)
  assert.equal(has(gateOf(devCard, { caseGate: { tiers: false } }), 'The three test tiers still have gaps'), false, 'only blocks unless turned off in settings')
})

test('exit: with no cases at all the original "zero cases" block still applies, without double-reporting the tiers', () => {
  const gate = gateOf({ ...devCard, cases: [] })
  assert.equal(has(gate, 'has no test case at all'), true)
  assert.equal(has(gate, 'The three test tiers still have gaps'), false)
})

test('/state summary carries tiered progress (an object, not an array)', () => {
  const slim = publicCases({ cases: [shell('npm test'), http()] })
  assert.deepEqual(slim.caseSummary, { total: 2, pass: 2, fail: 0 })
  assert.equal(Array.isArray(slim.caseTiers), false, '/state contract: no case array is sent down')
  assert.equal(slim.caseTiers.unit.total, 1)
  assert.equal(slim.caseTiers.integration.executable, 1)
  assert.equal(slim.caseTiers.e2e.total, 0)
})

test('test prompt: the three lines, real commands, the test-plan tool and the requirement acceptance criteria must all be present', () => {
  const expert = { id: 'e-qa', name: 'QA Engineer', emoji: '🧪', role: 'qa', skills: [] }
  const requirement = {
    id: 'req-1', code: 'REQ-001', title: 'Login lockout',
    links: {},
    points: [{ id: 'p1', title: 'Failure count limit', acceptance: [{ id: 'a1', text: 'The 5th failure returns 429 and locks for 10 minutes' }] }],
  }
  const task = { id: 't-1', code: 'TEST-001', title: 'Login lockout test', type: 'test', comments: [], project: '', checklist: [], artifacts: [], cases: [http({ title: 'API 200' })], requirement: '' }
  const prompt = String(buildExpertPrompt(task, expert, { id: 'test', label: 'To Test' }, { experts: [expert], projects: [] }, undefined, '', requirement, {}, []))
  assert.match(prompt, /Unit tests/)
  assert.match(prompt, /Integration tests/)
  assert.match(prompt, /End-to-end tests/)
  assert.match(prompt, /studio_task_test_plan/, 'must tell the expert how to declare "this tier is not applicable"')
  assert.match(prompt, /node --test/, 'the unit line must give a real example of how to run it')
  assert.match(prompt, /The 5th failure returns 429/, 'the requirement feature points and acceptance criteria must be in the prompt')
  assert.match(prompt, /Gaps: .*Unit tests/, 'current gaps must be echoed so the expert knows which tier is still missing')
})
