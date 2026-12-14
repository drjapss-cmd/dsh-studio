// v8 contract: registries, lanes, Stage/Status mapping, 34-column row, job resolution, reviewer pairing, model fallback.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COLUMN_TO_V8, DEFAULT_AGENT_PROFILES, DEFAULT_JOBS, DEFAULT_TOOLS, JOB_TOOL_MAX, JOB_TOOL_MIN, MAX_CONTEXT_PCT, RETRY_CAP,
  auditRegistry, columnForV8, defaultV8Config, isReviewJob, normalizeLane, sanitizeAgentProfiles, sanitizeJobs, sanitizeV8Config, v8PositionOf,
} from '../src/host/v8-contract.js'
import {
  V8_COLUMNS, breakerAction, cardSha256, defaultJobId, mayStartRun, modelForRun, pickReviewerProfile, preflight, publicV8, resolveJob, resolveProfile,
  riskOf, sanitizeAcceptanceCriteria, sanitizeBoundaries, sanitizeV8Card, toV8Row,
} from '../src/host/v8-card.js'

const cfg = defaultV8Config()

test('registry: every default Job mounts 3-5 known tools and stays within a 50% context slice', () => {
  assert.deepEqual(auditRegistry(cfg), [])
  for (const job of cfg.jobs) {
    assert.ok(job.tools.length >= JOB_TOOL_MIN && job.tools.length <= JOB_TOOL_MAX, `${job.id} mounts ${job.tools.length} tools`)
    assert.ok(job.maxContextPct <= MAX_CONTEXT_PCT, `${job.id} max_context_pct ${job.maxContextPct}`)
  }
  assert.equal(DEFAULT_JOBS.length, 11)
  assert.equal(DEFAULT_TOOLS.find(tool => tool.id === 'TOOL-11').enabled, false, 'raw admin HTTP is disabled by default')
})

test('registry: Agent/Model profiles are decoupled from Jobs and carry a primary + fallback model', () => {
  for (const agent of cfg.agents) {
    assert.ok(agent.primary !== '' && agent.fallback !== '', `${agent.id} needs a primary and a fallback model`)
    assert.equal(agent.directBoardWrite, false, 'agents never write the board directly')
    for (const jobId of agent.jobs) assert.ok(cfg.jobs.some(job => job.id === jobId), `${agent.id} lists unknown job ${jobId}`)
  }
  for (const job of cfg.jobs) assert.ok(cfg.agents.some(agent => agent.id === job.agent), `${job.id} points at a missing profile`)
})

test('registry: reviewers and every Review / QA job are isolated with memory.enabled=false, and no setting can turn that off', () => {
  const hostile = sanitizeAgentProfiles(DEFAULT_AGENT_PROFILES.map(agent => ({ ...agent, memory: { enabled: true } })))
  for (const agent of hostile.filter(entry => entry.role === 'reviewer')) assert.equal(agent.memory.enabled, false, `${agent.id} must stay stateless`)
  const jobs = sanitizeJobs(DEFAULT_JOBS.map(job => ({ ...job, isolated: false })))
  for (const job of jobs.filter(entry => isReviewJob(entry))) assert.equal(job.isolated, true, `${job.id} must stay isolated`)
})

test('registry: too many / too few tools and an over-large context slice are clamped, unknown tools dropped', () => {
  const [job] = sanitizeJobs([{ ...DEFAULT_JOBS[2], tools: ['TOOL-01', 'TOOL-02', 'TOOL-03', 'TOOL-04', 'TOOL-05', 'TOOL-06', 'TOOL-99'], maxContextPct: 0.9 }])
  assert.ok(job.tools.length <= JOB_TOOL_MAX && !job.tools.includes('TOOL-99'))
  assert.equal(job.maxContextPct, MAX_CONTEXT_PCT)
  const [thin] = sanitizeJobs([{ ...DEFAULT_JOBS[2], tools: ['TOOL-02'] }])
  assert.ok(thin.tools.length >= JOB_TOOL_MIN, 'a job cannot be left with fewer than 3 tools')
  const sanitized = sanitizeV8Config({ retryCap: 9, memory: { timeoutMs: 99999 } })
  assert.equal(sanitized.retryCap, RETRY_CAP, 'the breaker cap can be tightened but never loosened past 3')
  assert.ok(sanitized.memory.timeoutMs <= 30_000)
  assert.equal(sanitizeV8Config({ retryCap: 2 }).retryCap, 2)
  assert.equal(sanitizeV8Config({}).autoAccept, false, 'production release stays a human step by default')
  assert.equal(sanitizeV8Config({}).enforceEvents, true)
})

test('lanes: the workbook labels normalise to Fast Lane / Slow Lane', () => {
  assert.equal(normalizeLane('Fast Lane (Deterministic / Cheap)'), 'Fast Lane')
  assert.equal(normalizeLane('slow'), 'Slow Lane')
  assert.equal(normalizeLane('???'), 'Slow Lane')
})

test('board position: the 8 legacy columns map one-to-one onto v8 Stage + Status, blocked / cancelled are flags', () => {
  for (const [column, pos] of Object.entries(COLUMN_TO_V8)) assert.equal(columnForV8(pos.stage, pos.status), column)
  assert.deepEqual(v8PositionOf({ status: 'accept' }), { stage: 'Review / Validate', status: 'Waiting for Human' })
  assert.equal(v8PositionOf({ status: 'dev', blocked: { reason: 'x' } }).status, 'Blocked')
  assert.equal(v8PositionOf({ status: 'dev', v8: { cancelled: { by: 'x' } } }).status, 'Cancelled')
})

test('card block: brief fields are sanitised; runtime fields default to empty / zero', () => {
  const card = sanitizeV8Card({ card_goal: ' Ship it ', context_tags: 'a, b', acceptance_criteria: '1) one\n2) two', execution_lane: 'Fast Lane (Deterministic / Cheap)', boundaries: 'Always: lint. Ask: schema. Never: prod.' })
  assert.equal(card.card_goal, 'Ship it')
  assert.deepEqual(card.context_tags, ['a', 'b'])
  assert.deepEqual(card.acceptance_criteria.map(item => item.text), ['one', 'two'])
  assert.equal(card.execution_lane, 'Fast Lane')
  assert.deepEqual(card.boundaries, { always: 'lint', ask: 'schema', never: 'prod' })
  for (const key of ['run_id', 'evidence_ref', 'reviewed_by', 'head_commit_sha']) assert.equal(card[key], '')
  for (const key of ['claimed_at', 'revision_count', 'retry_count']) assert.equal(card[key], 0)
  assert.equal(card.run_state, 'Idle')
  assert.equal(card.dod_gate.status, 'Not Checked', 'the DoD gate is separate from the acceptance criteria')
})

test('34-column v8 row: every workbook column is present and filled from the card', () => {
  assert.equal(V8_COLUMNS.length, 34)
  const task = {
    id: 't-1', code: 'CARD-102A', title: 'Validate dates', status: 'dev', domain: 'Software', priority: 'normal', type: 'dev', parent: 'CARD-102', dependsOn: ['t-0'],
    artifacts: [{ title: 'validator module' }], checklist: [], blocked: null,
    v8: sanitizeV8Card({ parent_card_id: 'CARD-102', work_type: 'Requirement / Subtask', card_goal: 'Reject bad dates', context_index_ref: 'docs/SPEC.md#§3.1-validation', context_tags: ['api'], acceptance_criteria: ['returns 400'], boundaries: { always: 'run pytest' }, current_job_id: 'JOB-CODE-API', execution_lane: 'Fast Lane', revision_count: 0 }),
  }
  const row = toV8Row(task, cfg)
  assert.deepEqual(Object.keys(row), V8_COLUMNS)
  assert.equal(row['Parent Card ID'], 'CARD-102')
  assert.equal(row.Stage, 'Build / Draft')
  assert.equal(row.Status, 'In Progress')
  assert.equal(row['Execution Lane'], 'Fast Lane')
  assert.equal(row['Current Job ID'], 'JOB-CODE-API')
  assert.match(row['Acceptance Criteria (Pass/Fail)'], /1\) returns 400/)
  assert.equal(row['Context Index Ref (Progressive Disclosure)'], 'docs/SPEC.md#§3.1-validation')
  assert.equal(row.Deliverables, 'validator module')
})

test('work type: the Work Type column shows the CANONICAL kind (legacy kinds map onto it); the old "Requirement / Subtask" vocabulary is gone', () => {
  const soft = toV8Row({ id: 'a', code: 'S-1', title: 'x', status: 'dev', domain: 'Software', type: 'dev', parent: 'S-0', v8: sanitizeV8Card({ parent_card_id: 'S-0' }) }, cfg)
  const mkt = toV8Row({ id: 'b', code: 'M-1', title: 'x', status: 'dev', domain: 'Marketing', type: 'ops', parent: 'M-0', v8: sanitizeV8Card({ parent_card_id: 'M-0' }) }, cfg)
  // dev and ops are legacy kinds, stored as-is and presented as the canonical `story` (card-contract LEGACY_TYPE_MAP); nesting no longer renames them
  assert.equal(soft['Work Type'], 'Story')
  assert.equal(mkt['Work Type'], 'Story')
  for (const type of ['epic', 'feature', 'story', 'task', 'bug', 'spike', 'idea', 'process', 'campaign', 'request']) {
    const row = toV8Row({ id: 'c', code: 'C-1', title: 'x', status: 'dev', domain: 'Software', type, parent: 'C-0', v8: sanitizeV8Card({ parent_card_id: 'C-0' }) }, cfg)
    assert.equal(row['Work Type'], type[0].toUpperCase() + type.slice(1), `${type} shows as itself, nested or not`)
  }
  for (const row of [soft, mkt]) assert.ok(!/subtask/i.test(row['Work Type']), 'no Subtask vocabulary in the Work Type column')
})

test('job resolution: the card mounts exactly one Job, by explicit current_job_id or by column + domain', () => {
  assert.equal(defaultJobId({ status: 'dev', domain: 'Software', title: 'API', v8: {} }), 'JOB-CODE-API')
  assert.equal(defaultJobId({ status: 'dev', domain: 'Software', title: 'Build the React UI table', v8: {} }), 'JOB-CODE-UI')
  assert.equal(defaultJobId({ status: 'dev', domain: 'Marketing', title: 'Blog', v8: {} }), 'JOB-MKTG-WRITE')
  assert.equal(defaultJobId({ status: 'review', domain: 'Marketing', v8: {} }), 'JOB-MKTG-REVIEW')
  assert.equal(resolveJob(cfg, { status: 'dev', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }).id, 'JOB-DELIVERY-MGR')
  assert.equal(resolveProfile(cfg, resolveJob(cfg, { status: 'design', v8: {} })).id, 'AGT-CODEX-BUILDER')
})

test('cross-family review: the reviewer is never the builder and never from the builder\'s model family', () => {
  const job = cfg.jobs.find(entry => entry.id === 'JOB-CODE-REVIEW')
  for (const builder of ['AGT-CODEX-BUILDER', 'AGT-GROK-REVIEW', 'AGT-CLAUDE-REVIEW']) {
    const family = cfg.agents.find(agent => agent.id === builder).family
    const { profile } = pickReviewerProfile(cfg, job, builder)
    assert.notEqual(profile.id, builder)
    assert.notEqual(profile.family, family, `reviewer for ${builder} must be a different family`)
  }
  const none = pickReviewerProfile({ ...cfg, agents: cfg.agents.filter(agent => agent.family === 'openai') }, job, 'AGT-CODEX-BUILDER')
  assert.match(none.error, /cross-family/)
})

test('model routing: primary first, the fallback model after the first failure', () => {
  const builder = cfg.agents.find(agent => agent.id === 'AGT-CODEX-BUILDER')
  assert.equal(modelForRun(builder, 0).model, builder.primary)
  assert.equal(modelForRun(builder, 1).model, builder.fallback)
  assert.equal(modelForRun(builder, 1).usedFallback, true)
  assert.equal(modelForRun(builder, 0, builder.primary).model, builder.fallback, 'a model that just errored is skipped')
})

test('circuit breaker: 1st failure fallback+revise, 2nd Delivery Manager, 3rd stop; retry_count < 3 gates every run', () => {
  assert.equal(breakerAction(1), 'fallback_revise')
  assert.equal(breakerAction(2), 'delivery_manager')
  assert.equal(breakerAction(3), 'halt')
  assert.equal(mayStartRun({ v8: { retry_count: 2 } }), true)
  assert.equal(mayStartRun({ v8: { retry_count: 3 } }), false)
})

test('pre-flight: structure / size / risk / collision / base git, plus a SHA-256 lock that changes with the brief', () => {
  const card = { id: 't-1', title: 'Add filter', status: 'design', v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' } }) }
  const ok = preflight(card)
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.checks.map(check => check.id), ['structure', 'size', 'risk', 'collision', 'base_git'])
  const lock = cardSha256(card)
  assert.equal(lock, ok.sha256)
  card.v8.card_goal = 'changed'
  assert.notEqual(cardSha256(card), lock, 'any change to the brief breaks the lock')
  assert.equal(preflight({ id: 't-2', title: 't', v8: sanitizeV8Card({}) }).ok, false, 'an empty brief fails the structure check')
  assert.equal(riskOf({ title: 'Change the billing schema', v8: sanitizeV8Card({}) }), 'high')
})

test('public view: derived stage/status, resolved job + lane and the retry budget', () => {
  const view = publicV8({ status: 'accept', domain: 'Software', title: 't', v8: sanitizeV8Card({ retry_count: 1 }) }, cfg)
  assert.equal(view.stage, 'Review / Validate')
  assert.equal(view.v8_status, 'Waiting for Human')
  assert.equal(view.retry_budget_left, RETRY_CAP - 1)
})

test('acceptance criteria and boundaries parse from plain text', () => {
  assert.deepEqual(sanitizeAcceptanceCriteria('1) a\n2) b').map(item => item.text), ['a', 'b'])
  assert.deepEqual(sanitizeBoundaries('Always: a. Ask: b. Never: c.'), { always: 'a', ask: 'b', never: 'c' })
})

// ── Fast Lane vs Slow Lane routing ────────────────────────────────────────────
import { FAST_LANE_CONTEXT_PCT, exemptFromDesignGate, laneContextPct, routeLane, workTypeOf } from '../src/host/v8-card.js'
import { designGate } from '../src/host/design.js'
import { jobBlock } from '../src/host/v8-prompt.js'

const laneCard = (title, v8 = {}, extra = {}) => ({ id: 't-1', title, status: 'design', domain: 'Software', type: 'dev', tags: [], v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, ...v8 }), ...extra })

test('lane routing: small low-risk work is Fast Lane; risk, features, big briefs, long estimates and parents are Slow Lane', () => {
  assert.deepEqual(routeLane(laneCard('Fix typo in export header', { work_type: 'Task' })), { lane: 'Fast Lane', reason: 'small, low-risk work', overridden: false })
  assert.equal(routeLane(laneCard('Fix null currency crash', {}, { type: 'bug' })).lane, 'Fast Lane')
  assert.match(routeLane(laneCard('Change the billing schema', { work_type: 'Task' })).reason, /high risk/)
  assert.equal(routeLane(laneCard('Change the billing schema', { work_type: 'Task' })).lane, 'Slow Lane')
  assert.equal(routeLane(laneCard('Date filter', { work_type: 'Feature' })).lane, 'Slow Lane')
  assert.equal(routeLane(laneCard('x', { work_type: 'Task', acceptance_criteria: Array.from({ length: 7 }, (_, i) => `c${i}`) })).lane, 'Slow Lane')
  assert.equal(routeLane(laneCard('x', { work_type: 'Task', est_duration_min: 30 })).lane, 'Slow Lane')
  assert.equal(routeLane(laneCard('x', { work_type: 'Task' }), { hasChildren: true }).lane, 'Slow Lane')
  assert.deepEqual(routeLane(laneCard('x', { work_type: 'Task', execution_lane: 'Slow Lane' })), { lane: 'Slow Lane', reason: 'set on the card', overridden: false }, 'an explicit lane wins when nothing requires handling')
  assert.deepEqual(routeLane(laneCard('x', { work_type: 'Task', execution_lane: 'Fast Lane' })), { lane: 'Fast Lane', reason: 'set on the card', overridden: false }, 'an explicit Fast Lane is honoured for small, unflagged work')
  // ...but an explicit Fast Lane can NEVER suppress required handling
  const fast = routeLane(laneCard('Change the billing schema', { work_type: 'Task', execution_lane: 'Fast Lane' }))
  assert.deepEqual([fast.lane, fast.overridden], ['Slow Lane', true])
  assert.match(fast.reason, /^Fast Lane refused: /)
  assert.equal(workTypeOf(laneCard('x', {}, { domain: 'Marketing', type: 'ops' })), 'Story', 'legacy ops presents as its canonical kind (story)')
  assert.equal(workTypeOf(laneCard('x', {}, { type: 'task' })), 'Task')
})

test('lane routing: pre-flight stores the lane; the Design Gate (when on) only holds Slow Lane or high-risk cards', async () => {
  const { defaultConfig } = await import('../src/host/domain.js')
  const { applyEvent } = await import('../src/host/v8-events.js')
  const make = (title, v8 = {}) => ({ config: (() => { const c = defaultConfig(); c.design.enabled = true; return c })(), tasks: [laneCard(title, { work_type: 'Task', ...v8 }, { code: 'D-1', comments: [], history: [], dependsOn: [], blocked: null })] })
  const small = make('Fix typo in header')
  applyEvent(small, { name: 'preflight.passed', payload: { card_id: 't-1' }, source: 'control-plane' })
  assert.equal(small.tasks[0].status, 'dev_ready', 'Fast Lane card skips the Design Gate even though it is on')
  assert.equal(small.tasks[0].v8.execution_lane, 'Fast Lane')
  assert.match(small.tasks[0].history.at(-1).note, /Fast Lane: small, low-risk work/)
  const big = make('Build the export feature', { work_type: 'Feature' })
  assert.throws(() => applyEvent(big, { name: 'preflight.passed', payload: { card_id: 't-1' }, source: 'control-plane' }), /Design Gate/)
  big.tasks[0].design = { status: 'approved' }
  applyEvent(big, { name: 'preflight.passed', payload: { card_id: 't-1' }, source: 'control-plane' })
  assert.equal(big.tasks[0].v8.execution_lane, 'Slow Lane')
  const forcedFast = make('Change the billing schema', { execution_lane: 'Fast Lane' })
  assert.throws(() => applyEvent(forcedFast, { name: 'preflight.passed', payload: { card_id: 't-1' }, source: 'control-plane' }), /high risk/, 'high risk is gated even with an explicit Fast Lane')
})

test('lane routing: the legacy move path honours the same exemption, and a Fast Lane run gets a smaller context budget', () => {
  const gateOn = { design: { enabled: true, columns: ['dev'] } }
  const fast = laneCard('Fix typo', { execution_lane: 'Fast Lane' })
  const slow = laneCard('Fix typo', { execution_lane: 'Slow Lane' })
  assert.equal(exemptFromDesignGate(fast), true)
  assert.equal(designGate(gateOn, fast, 'dev').needed, false)
  assert.equal(designGate(gateOn, slow, 'dev').needed, true)
  assert.equal(designGate(gateOn, laneCard('Change the billing schema', { execution_lane: 'Fast Lane' }), 'dev').needed, true)
  const job = cfg.jobs.find(entry => entry.id === 'JOB-CODE-API')
  assert.equal(laneContextPct(job, 'Slow Lane'), 0.5)
  assert.equal(laneContextPct(job, 'Fast Lane'), FAST_LANE_CONTEXT_PCT)
  assert.match(jobBlock(job, cfg.agents[0], laneCard('x', { execution_lane: 'Fast Lane' })), /use at most 25% of your context window; Fast Lane/)
  assert.match(jobBlock(job, cfg.agents[0], laneCard('x', { execution_lane: 'Slow Lane' })), /use at most 50% of your context window\)/)
})

test('public view exposes what the Table view needs: work type, resolved agent and model (primary / fallback / current)', () => {
  const task = laneCard('x', { retry_count: 0 }, { status: 'dev', domain: 'Software' })
  const view = publicV8(task, cfg)
  assert.equal(view.work_type, 'Story', 'the fixture card is a legacy dev card, presented as its canonical kind')
  assert.equal(view.agent_id, 'AGT-CODEX-BUILDER')
  assert.deepEqual([view.model.gateway, view.model.current, view.model.primary, view.model.fallback, view.model.usedFallback], ['openrouter', 'openai/codex', 'openai/codex', 'anthropic/claude-sonnet-5.5', false])
  const retried = publicV8({ ...task, v8: { ...task.v8, retry_count: 1 } }, cfg)
  assert.equal(retried.model.current, 'anthropic/claude-sonnet-5.5')
  assert.equal(retried.model.usedFallback, true)
  const review = publicV8({ ...task, status: 'review', v8: { ...task.v8, builder_agent: 'AGT-CODEX-BUILDER' } }, cfg)
  assert.notEqual(review.agent_id, 'AGT-CODEX-BUILDER', 'a review card shows the cross-family reviewer')
})
