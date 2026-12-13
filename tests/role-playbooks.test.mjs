// Four-step working playbooks (product / architecture / development / review): role prompts, column-specific playbooks, the collaboration agreement, and
// the gate "a feature point without verifiable acceptance criteria may not be split into cards". This group pins down "experts act more like experts with distinct responsibilities".
import assert from 'node:assert/strict'
import test from 'node:test'

import { COLLABORATION_BRIEF, DEFAULT_ROLES, rolePlaybookFor } from '../src/host/role-playbooks.js'
import { splitRequirement } from '../src/host/split.js'

test('default role prompts: every role states "what it owns + what it delivers + who it hands off to"', () => {
  assert.match(DEFAULT_ROLES.product.prompt, /six sections/)
  assert.match(DEFAULT_ROLES.product.prompt, /verifiable/)
  assert.match(DEFAULT_ROLES.product.prompt, /@Architect/)
  assert.match(DEFAULT_ROLES.architect.prompt, /interface contract/)
  assert.match(DEFAULT_ROLES.architect.prompt, /Preview for QA/)
  assert.match(DEFAULT_ROLES.dev.prompt, /change mapping/)
  assert.match(DEFAULT_ROLES.dev.prompt, /studio_task_coding/)
  assert.match(DEFAULT_ROLES.qa.prompt, /three lines/)
})

test('collaboration agreement: read upstream first, respond to open questions, three sentences for the next step, @ the other party instead of doing it for them', () => {
  assert.match(COLLABORATION_BRIEF, /Read upstream first/)
  assert.match(COLLABORATION_BRIEF, /open question/)
  assert.match(COLLABORATION_BRIEF, /three sentences/)
  assert.match(COLLABORATION_BRIEF, /@/)
  assert.match(COLLABORATION_BRIEF, /handoff/)
})

test('product playbook: carries the facts of "what the current requirement lacks" and names feature points missing acceptance criteria', () => {
  const requirement = {
    code: 'REQ-2026-001',
    points: [
      { id: 'p1', title: 'Has acceptance', acceptance: [{ id: 'a1', text: 'Returns 200' }] },
      { id: 'p2', title: 'No acceptance', acceptance: [] },
    ],
    discovery: { server: 'Has a server side', auth: '', boundary: 'Backend API' },
    questions: [{ status: 'open', text: 'How long is the lockout?' }],
  }
  const text = rolePlaybookFor('clarify', {}, requirement)
  assert.match(text, /six sections/)
  assert.match(text, /verifiable/)
  assert.match(text, /Feature points missing acceptance criteria.*p2/)
  assert.match(text, /Discovery questions still missing: who handles authorization/)
  assert.match(text, /1 open question\(s\) to confirm/)
})

test('architecture playbook: design elements + test-line suggestions for QA + current finalization status', () => {
  const task = { design: { status: 'approved', chosenId: 'd2', drafts: [{ id: 'd2', name: 'Design Two' }], note: '' } }
  const text = rolePlaybookFor('design', task, undefined)
  for (const keyword of ['change boundary', 'Data model and migration', 'Interface contract', 'Failure and rollback', 'Concurrency and consistency', 'Performance and capacity', 'Compatibility and staged rollout', 'Alternatives and trade-offs']) {
    assert.match(text, new RegExp(keyword), `design elements are missing ${keyword}`)
  }
  assert.match(text, /unit \/ integration \/ e2e/)
  assert.match(text, /final choice "Design Two"/)
})

test('development playbook: change mapping + layered self-test + run record and current run status', () => {
  const task = {
    design: { chosenId: 'd1', drafts: [{ id: 'd1', name: 'Design One' }] },
    coding: { branch: 'feat/x', commits: [{ sha: 'abc' }], files: [{ path: 'a.js' }], unitTests: { total: 3, passed: 3 }, review: { status: 'pending' } },
    quality: { ok: true },
  }
  const text = rolePlaybookFor('dev', task, undefined)
  assert.match(text, /change mapping/)
  assert.match(text, /Self-test in layers/)
  assert.match(text, /studio_task_coding/)
  assert.match(text, /branch feat\/x/)
  assert.match(text, /unit tests 3\/3/)
  assert.match(text, /Project check: passed/)
})

test('review playbook: four-layer check + cross-check against the run record, give an actionable verdict', () => {
  const task = { coding: { branch: 'feat/x', commits: [{}, {}], files: [{}, {}], unitTests: { total: 4, passed: 4 } }, quality: { ok: false } }
  const text = rolePlaybookFor('review', task, undefined)
  assert.match(text, /correctness/)
  assert.match(text, /boundaries and exceptions/)
  assert.match(text, /readability and consistency/)
  assert.match(text, /performance and security/)
  assert.match(text, /2 commit\(s\) · 2 file\(s\)/)
  assert.match(text, /project check: failed\/incomplete/)
})

test('unknown columns do not get a role playbook (custom columns are not collateral damage)', () => {
  assert.equal(rolePlaybookFor('custom', {}, undefined), '')
})

// ---------------------------------------------------------------- split-card gate
const baseRequirement = acceptance => ({
  id: 'req-1',
  code: 'REQ-2026-009',
  title: 'Test requirement',
  status: 'active',
  review: { status: 'approved' },
  discovery: { server: 'Has a server side', auth: 'Login exists', boundary: 'Backend API' },
  points: [{ id: 'p1', title: 'Login lockout', acceptance }],
})

const fakeStore = (requirement, config = { requirementGate: { requireAcceptance: true } }) => ({
  snapshot: () => ({ config, tasks: [], requirements: [requirement] }),
})

test('split gate: refuses to split when a feature point has no acceptance criteria and names which feature point', async () => {
  const store = fakeStore(baseRequirement([]))
  await assert.rejects(
    splitRequirement(store, { id: 'req-1' }, async () => { throw new Error('should not create a card') }),
    /no verifiable acceptance criteria yet.*p1 Login lockout/,
  )
})

test('split gate: passes when acceptance criteria exist (created cards inherit the checklist)', async () => {
  const store = fakeStore(baseRequirement([{ id: 'a1', text: 'The 5th failure returns 429' }]))
  const created = []
  const result = await splitRequirement(store, { id: 'req-1' }, async (_store, input) => {
    created.push(input)
    return { id: 't-1', ...input }
  })
  assert.equal(result.created.length, 1)
  assert.equal(result.created[0].pointId, 'p1')
  assert.deepEqual(result.created[0].checklist.map(item => item.text), ['The 5th failure returns 429'])
})

test('split gate: splitting is allowed when requireAcceptance is explicitly off (escape hatch for legacy requirements)', async () => {
  const store = fakeStore(baseRequirement([]), { requirementGate: { requireAcceptance: false } })
  const result = await splitRequirement(store, { id: 'req-1' }, async (_store, input) => ({ id: 't-1', ...input }))
  assert.equal(result.created.length, 1)
})
test('issue #225 + 2026-12-02: splitting writes order by feature-point sequence and by default does not chain dependencies (parallel dispatch)', async () => {
  const requirement = {
    ...baseRequirement([{ id: 'a1', text: 'Can be fetched' }]),
    status: 'active',
    points: [
      { id: 'p1', title: 'Fetch', acceptance: [{ id: 'a1', text: 'Can be fetched' }] },
      { id: 'p2', title: 'Map', acceptance: [{ id: 'a2', text: 'Fields line up' }] },
      { id: 'p3', title: 'Report', acceptance: [{ id: 'a3', text: 'All three kinds of detail are present' }] },
    ],
  }
  const store = fakeStore(requirement)
  const seen = []
  await splitRequirement(store, { id: 'req-1' }, async (_store, input) => {
    const task = { id: 't-' + input.pointId, ...input }
    seen.push(task)
    return task
  })
  assert.equal(seen.length, 3)
  assert.deepEqual(seen.map(item => item.order), [0, 1, 2], 'order increases by feature-point sequence')
  /* Previously p2 automatically depended on p1 → one requirement could only run serially; now parallel by default, and when there is an ordering contract a human writes dependsOn on the card. */
  assert.deepEqual(seen.map(item => item.dependsOn ?? []), [[], [], []], 'dependencies are not chained by default, so concurrency slots get used')
})
