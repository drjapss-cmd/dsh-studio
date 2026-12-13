// Regression tests for issue #107 / #108 / #109 / #110 / #111.
//
// These are all "tool layer semantics differ from routes/executor" problems: the tool can write and the data is visible, but fields are missing or semantics differ,
// and mostly nothing errors -- only assertions can pin the behavior down.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'
import { requirementMatrix } from '../src/host/requirement-gate.js'
import { runShellCase } from '../src/host/shell-runner.js'

const withTools = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-issues-'))
  const store = new StudioStore(join(dir, 'state.json'), {
    dbFile: join(dir, 'state.db'),
    secrets: new SecretStore(join(dir, '.secrets.json')),
  })
  try {
    await store.ready
    const tools = []
    const ctx = { tools: { register: tool => { tools.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }),
      recordAudit: async () => {},
      getActiveDispatcher: () => undefined,
      getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    const find = name => tools.find(tool => tool.name === name)
    return await fn({ store, tools, find })
  } finally {
    // On Windows rmSync raises EPERM while the SQLite handle is not yet released: a cleanup failure must not mask the assertion result
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

const seedTask = (store, extra = {}) => store.mutate(state => {
  state.tasks.push({
    id: 't-issue-1', code: 'DEV-901', title: '(self-check) issue regression', type: 'dev',
    status: 'dev', role: 'dev', comments: [], history: [], checklist: [], cases: [], artifacts: [],
    updatedAt: Date.now(), ...extra,
  })
})

test('#107 when only the title changes, ref / content / stage / by of the deliverable must not be cleared', async () => {
  await withTools(async ({ store, find }) => {
    await seedTask(store)
    const tool = find('studio_task_artifact')
    await tool.execute({ id: 't-issue-1', action: 'add', kind: 'design', title: 'Design draft', ref: 'docs/design/evidence.md', content: 'This is a body.', stage: 'dev', by: 'Developer', sync: false })
    const before = store.snapshot().tasks[0].artifacts[0]
    assert.equal(before.ref, 'docs/design/evidence.md')
    assert.equal(before.by, 'Developer')

    await tool.execute({ id: 't-issue-1', action: 'update', artifactId: before.id, title: 'Design draft (title changed)', sync: false })
    const after = store.snapshot().tasks[0].artifacts[0]
    assert.equal(after.id, before.id, 'the deliverable id must not change')
    assert.equal(after.title, 'Design draft (title changed)', 'the title must be changed')
    assert.equal(after.ref, before.ref, 'ref must not be cleared')
    assert.equal(after.content, before.content, 'content must not be cleared')
    assert.equal(after.stage, before.stage, 'stage must not be cleared')
    assert.equal(after.by, before.by, 'by must not be changed to agent')
    assert.equal(after.kind, before.kind, 'kind must not be reset to other')
  })
})

test('#108 the case tool can write acceptanceId / db; update can also change pointId and acceptanceId', async () => {
  await withTools(async ({ store, find }) => {
    await seedTask(store)
    const tool = find('studio_task_case')
    await tool.execute({
      id: 't-issue-1', action: 'add', by: 'QA',
      cases: [{
        title: 'Lock after 5 failed logins', expected: '6th attempt returns 423',
        pointId: 'p1', acceptanceId: 'a1',
        url: 'http://127.0.0.1:1/api/login', method: 'POST', expectStatus: 423,
      }],
    })
    let card = store.snapshot().tasks[0].cases[0]
    assert.equal(card.pointId, 'p1', 'pointId must land on the case')
    assert.equal(card.acceptanceId, 'a1', 'acceptanceId must land on the case')

    await tool.execute({ id: 't-issue-1', action: 'update', caseId: card.id, pointId: 'p2', acceptanceId: 'a2', by: 'QA' })
    card = store.snapshot().tasks[0].cases[0]
    assert.equal(card.pointId, 'p2')
    assert.equal(card.acceptanceId, 'a2')
  })
})

test('#109 coverageRate and coveredPoints no longer contradict each other', () => {
  const tasks = [{
    id: 't-1', code: 'DEV-1', title: 'Card', status: 'dev', requirementId: 'req-1', pointId: 'p1', cases: [
      { id: 'c1', title: 'defined but never run', result: 'pending', http: { method: 'GET', url: 'http://127.0.0.1:1/x', expectStatus: 200 } },
    ], artifacts: [],
  }]
  const requirement = {
    id: 'req-1', code: 'REQ-2026-901', title: 'Requirement', status: 'active',
    points: [{ id: 'p1', title: 'Feature point one', acceptance: [{ id: 'a1', text: 'Acceptance one' }] }],
  }
  const matrix = requirementMatrix({ tasks, requirements: [requirement] }, requirement)
  const summary = matrix.summary
  assert.equal(summary.points, 1)
  assert.equal(summary.pointsWithoutCases, 0, 'has a case -> does not count as "no cases at all"')
  assert.equal(summary.pointsWithCasesRate, 100, 'feature points with cases make up 100%')
  assert.equal(summary.coveredPoints, 0, 'not passing yet -> coverage 0')
  assert.equal(summary.coverageRate, 0, 'coverageRate must agree with coveredPoints (it used to be 100 here)')
})

test('#110 clarifying questions have a tool entry: ask -> answer -> read back', async () => {
  await withTools(async ({ store, find }) => {
    await store.mutate(state => {
      state.requirements.push({ id: 'req-issue-1', code: 'REQ-2026-902', title: '(self-check) requirement', status: 'draft', points: [], questions: [], changes: [], history: [], docs: [], updatedAt: Date.now() })
    })
    const tool = find('studio_requirement_questions')
    assert.ok(tool !== undefined, 'studio_requirement_questions should be registered')
    await tool.execute({ id: 'REQ-2026-902', action: 'ask', text: 'Should LDAP be supported?', owner: 'Product' })
    let questions = store.snapshot().requirements[0].questions
    assert.equal(questions.length, 1)
    assert.equal(questions[0].status, 'open')
    await tool.execute({ id: 'REQ-2026-902', action: 'answer', questionId: questions[0].id, answer: 'Not in this phase' })
    questions = store.snapshot().requirements[0].questions
    assert.equal(questions[0].status, 'answered')
    assert.equal(questions[0].answer, 'Not in this phase')
  })
})

test('#111 a shell case timeout must report "Timeout", not "exit code 1"', async () => {
  const caseItem = {
    title: 'Slow command',
    shell: { command: 'node -e "setTimeout(()=>{}, 5000)"', cwd: '', timeoutMs: 300, expectExit: 0, expectContains: '', expectNotContains: '' },
  }
  const result = await runShellCase(caseItem, { testing: { allowShell: true } })
  assert.equal(result.ok, false)
  assert.match(result.error, /Timeout/, `it must clearly say timeout, actual: ${result.error}`)
  assert.doesNotMatch(result.error, /Exit code 1 \(expected 0\)/, 'a timeout must not be reported as a wrong exit code')
})

test('#112 when registering a deliverable, the card id at the top level of the request body is not taken as the deliverable id', async () => {
  const { artifactInputFromBody, sanitizeArtifact } = await import('../src/host/domain.js')
  const body = { id: 't-f330bbe9', action: 'add', kind: 'design', title: 'Requirement source', ref: 'docs/x.md', by: 'Developer' }
  const input = artifactInputFromBody(body)
  assert.equal(input.id, undefined, 'the card id must not be taken as the deliverable id')
  const created = sanitizeArtifact(input, 2)
  assert.match(created.id, /^a3-[0-9a-f]{4}$/, `wrong deliverable id shape: ${created.id}`)
  // When explicitly wrapped in artifact it is still passed through unchanged
  assert.equal(artifactInputFromBody({ artifact: { title: 'carried in the wrapper' }, id: 't-1' }).title, 'carried in the wrapper')
})

test('#113 archive file name: after a long title is truncated it must still end with .md', async () => {
  const { artifactFileName } = await import('../src/host/executor.js')
  const long = 'A very long title '.repeat(40)
  const name = artifactFileName({ code: 'BUG-014', id: 't-1' }, { kind: 'report', title: long })
  assert.match(name, /\.md$/, `must end with .md, actual: ${name.slice(-8)}`)
  assert.ok(name.length <= 128, `the file name must not be too long: ${name.length}`)
  // A normal title stays as is
  assert.equal(artifactFileName({ code: 'DEV-1', id: 't-1' }, { kind: 'design', title: 'Design draft' }), 'DEV-1-Design-Design draft.md')
})
