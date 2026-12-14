// The four hardening changes: (1) v8 runs get only the Job's skill, (3) conditional security / HIPAA review, (4) hardened sandbox default.
// (2, the collapsible web panels, is covered by tests/disclosure.test.mjs.)
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Dispatcher, buildExpertPrompt, configureDispatcher } from '../src/host/dispatcher.js'
import { configureExecutor } from '../src/host/executor.js'
import { configureIntegrations } from '../src/host/integrations.js'
import { defaultConfig, mergeConfig } from '../src/host/domain.js'
import { effectiveSandbox, sanitizeEscalation } from '../src/host/escalation.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { routeLane } from '../src/host/execution-policy.js'
import { securityPassed, securityPending, securityReason, sanitizeV8Card } from '../src/host/v8-card.js'
import { applyEvent, applyHeadUpdate, GatewayError } from '../src/host/v8-events.js'
import { mountedStudioTools } from '../src/host/v8-prompt.js'
import { submitEvent } from '../src/host/v8-gateway.js'
import { sha, withProvenReviewers } from './helpers/p02.mjs'

const SHA = sha('head-1')
const SHA2 = sha('head-2')

/* ── (1) progressive disclosure at the agent level ─────────────────────────── */

test('v8 run prompt: only the Job\'s own skill instructions, never the expert-wide skill list; chat and legacy prompts keep it', () => {
  configureDispatcher({ serviceOf: () => undefined, workProjectOf: () => undefined, serviceConflicts: () => undefined, listWorkspaces: () => [] })
  const config = defaultConfig()
  const expert = { id: 'dev', name: 'Developer', role: 'dev', skills: ['qa-duplicate-bug-triage', 'dev-contract-drift-revert-and-port', 'weknora-selfhost-retrieval'] }
  const task = { id: 't-1', code: 'DEV-001', title: 'x', status: 'dev', domain: 'Software', comments: [], history: [], checklist: [], v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'] }) }
  const job = config.v8.jobs.find(entry => entry.id === 'JOB-CODE-API')
  const profile = config.v8.agents.find(entry => entry.id === 'AGT-CODEX-BUILDER')
  const column = { id: 'dev', label: 'In Development' }
  const legacy = buildExpertPrompt(task, expert, column, config, undefined, '', undefined, { requirements: [], tasks: [] }, [], null)
  assert.match(legacy, /Skills you can use: .*qa-duplicate-bug-triage/, 'a run without a Job keeps the expert skill list')
  const v8 = buildExpertPrompt(task, expert, column, config, undefined, '', undefined, { requirements: [], tasks: [] }, [], { job, profile, model: { model: 'm' }, memory: { safetyRules: [], lessons: '', status: 'empty', phase: 'build', missing: [] }, isolated: false })
  assert.doesNotMatch(v8, /Skills you can use/)
  assert.doesNotMatch(v8, /qa-duplicate-bug-triage|weknora-selfhost-retrieval/, 'none of the expert\'s skills is listed')
  assert.ok(v8.includes(job.skill), 'the mounted Job\'s skill instructions are present')
  assert.match(v8, /the only skill instructions you are given; the skill library is not mounted for this job/)
  assert.match(v8, /Tools mounted for this job:/)
})

test('job tool mounts: no job can browse the skill library through a studio tool', () => {
  for (const job of defaultConfig().v8.jobs) {
    const mounted = mountedStudioTools(job)
    assert.ok(!mounted.includes('studio_skill_list') && !mounted.includes('studio_skill_get'), `${job.id} must not mount the skill library`)
    assert.ok(mounted.includes('studio_emit_event'), `${job.id} can always report an event`)
  }
})

/* ── (3) conditional security / HIPAA review ───────────────────────────────── */

const slow = (title, extra = {}) => ({ id: 't-1', title, status: 'review', domain: 'Software', type: 'dev', tags: [], project: '', v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', ...(extra.v8 ?? {}) }), ...extra, ...(extra.v8 === undefined ? {} : { v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', ...extra.v8 }) }) })
const config = defaultConfig()

test('securityReason: cards that are regulated or flagged PHI / HIPAA / security / database migration (in ANY lane, even an explicit Fast Lane); nothing else', () => {
  assert.equal(securityReason(slow('Add a filter'), config), '')
  assert.match(securityReason(slow('Update PHI export'), config), /"phi"/)
  assert.match(securityReason(slow('Harden login', { tags: ['Security'] }), config), /"security"/)
  assert.match(securityReason(slow('Rework billing', { v8: { context_tags: ['database_migration'] } }), config), /database_migration/)
  assert.match(securityReason(slow('Run the db-migration for orders'), config), /db-migration/)
  assert.match(securityReason(slow('HIPAA audit trail'), config), /hipaa/)
  assert.equal(securityReason(slow('Photo gallery'), config), '', 'a substring is not a flag (phi inside "photo" does not match)')
  const regulated = { ...config, projects: [{ id: 'clinic', project_regulated: true }] }
  assert.match(securityReason(slow('Add a filter', { project: 'clinic' }), regulated), /regulated/)
  assert.equal(securityReason(slow('Add a filter', { project: 'other' }), regulated), '')
  // An explicit Fast Lane never suppresses required handling: the flagged / regulated card is refused the Fast Lane and still owes the review.
  const fastPhi = slow('Update PHI export', { v8: { execution_lane: 'Fast Lane' } })
  assert.equal(fastPhi.v8.execution_lane, 'Fast Lane', 'the card really asks for the Fast Lane')
  assert.match(securityReason(fastPhi, config), /"phi"/, 'an explicit Fast Lane does NOT suppress the security review of a flagged card')
  assert.equal(securityPending(fastPhi, config), true)
  const fastRoute = routeLane(fastPhi, { config })
  assert.equal(fastRoute.lane, 'Slow Lane')
  assert.equal(fastRoute.overridden, true, 'the explicit Fast Lane was refused')
  assert.match(fastRoute.reason, /^Fast Lane refused: .*"phi"/)
  const fastRegulated = routeLane(slow('Add a filter', { project: 'clinic', v8: { execution_lane: 'Fast Lane' } }), { config: regulated })
  assert.deepEqual({ lane: fastRegulated.lane, overridden: fastRegulated.overridden }, { lane: 'Slow Lane', overridden: true })
  assert.match(securityReason(slow('Add a filter', { project: 'clinic', v8: { execution_lane: 'Fast Lane' } }), regulated), /regulated/)
  const fastPlain = routeLane(slow('Add a filter', { v8: { execution_lane: 'Fast Lane' } }), { config })
  assert.deepEqual({ lane: fastPlain.lane, overridden: fastPlain.overridden }, { lane: 'Fast Lane', overridden: false }, 'an unflagged explicit Fast Lane is honoured')
  assert.equal(securityReason(slow('Add a filter', { v8: { execution_lane: 'Fast Lane' } }), config), '')
  // The admin switch relaxes ONLY the optional generic "security" wording. Every mandatory trigger (PHI / HIPAA, regulated, authentication,
  // database migration, harness, high risk) is always reviewed: the exhaustive matrix is in tests/p02-canonical-card-contract.test.mjs.
  const off = { ...config, v8: { ...config.v8, securityReview: false } }
  assert.equal(securityReason(slow('Tidy the headers', { tags: ['Security'] }), off), '', 'admin switch relaxes the generic security flag')
  assert.match(securityReason(slow('Harden login'), off), /"login"/, 'authentication wording is mandatory: the switch cannot relax it')
  assert.match(securityReason(slow('Rework billing', { v8: { context_tags: ['database_migration'] } }), off), /"database_migration"|migration/, 'database migration is mandatory too')
  assert.match(securityReason(slow('Update PHI export'), off), /"phi"/, 'admin switch cannot switch off PHI / HIPAA review')
  assert.match(securityReason(slow('Add a filter', { project: 'clinic' }), { ...regulated, v8: { ...config.v8, securityReview: false } }), /regulated/, 'nor a regulated project')
  assert.equal(securityPending(slow('Update PHI export'), config), true)
})

function board(title, overrides = {}, cfg = withProvenReviewers(defaultConfig())) {
  const task = { id: 't-1', code: 'DEV-001', title, status: 'dev_ready', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [], domain: 'Software', type: 'dev', tags: [], project: '', githubPr: { number: 9, url: 'https://github.com/acme/app/pull/9', head_commit_sha: SHA }, ...overrides }
  task.v8 = sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', ...(overrides.v8 ?? {}) })
  return { config: cfg, tasks: [task] }
}
const emit = (state, name, payload, source = 'agent', options) => applyEvent(state, { name, payload, source, actor: 't' }, options)
const code = fn => { try { fn(); return null } catch (error) { assert.ok(error instanceof GatewayError, String(error?.stack)); return error.code } }
const card = state => state.tasks[0]
const claim = (state, job, agent, run) => emit(state, 'card.claim', { card_id: 't-1', job_id: job, agent_id: agent, run_id: run }, 'scheduler')

function throughCodeReview(state, verdict = 'PASS') {
  claim(state, 'JOB-CODE-API', 'AGT-CODEX-BUILDER', 'run-1')
  emit(state, 'build.submitted', { card_id: 't-1', run_id: 'run-1', head_commit_sha: SHA, evidence_ref: 'PR #9', dod_exit_code: 0 })
  claim(state, 'JOB-CODE-REVIEW', 'AGT-CLAUDE-REVIEW', 'run-2')
  return emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: SHA, verdict, fixes: verdict === 'PASS' ? [] : [{ loc: 'a', msg: 'bad' }], agent_id: 'AGT-CLAUDE-REVIEW', job_id: 'JOB-CODE-REVIEW' })
}
const securityVerdict = (state, verdict, sha = SHA, agent = 'AGT-SEC-HIPAA', run = 'run-3') => emit(state, 'security.verdict', { card_id: 't-1', run_id: run, head_commit_sha: sha, verdict, fixes: verdict === 'PASS' ? [] : [{ loc: 'db/m.sql:3', msg: 'PHI column is not encrypted' }], agent_id: agent, job_id: 'JOB-SEC-HIPAA' })

test('a flagged Slow Lane card is held in Pending Review for JOB-SEC-HIPAA after the code review PASS (it does not reach testing)', () => {
  const state = board('Update PHI export')
  const out = throughCodeReview(state)
  assert.equal(card(state).status, 'review', 'still Pending Review')
  assert.equal(card(state).v8.current_job_id, 'JOB-SEC-HIPAA')
  assert.equal(card(state).dispatch, null, 'the dispatch stamp is cleared so the scheduler dispatches the security job on its next tick')
  assert.equal(card(state).v8.review.verdict, 'PASS')
  assert.ok(out.effects.some(effect => effect.context === 'studio/security' && effect.state === 'pending'))
  assert.equal(code(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'ci')), 'wrong_column')
})

test('security PASS (fresh cross-family reviewer, this commit) moves the card to Pending Testing; then CI / E2E / TEST reach the Human Gate', () => {
  const state = board('Update PHI export')
  throughCodeReview(state)
  assert.equal(code(() => claim(state, 'JOB-SEC-HIPAA', 'AGT-CODEX-BUILDER', 'run-3')), 'agent_not_allowed', 'only the security profile may run the job')
  claim(state, 'JOB-SEC-HIPAA', 'AGT-SEC-HIPAA', 'run-3')
  assert.equal(code(() => securityVerdict(state, 'PASS', SHA2)), 'stale_sha', 'bound to the exact head commit')
  assert.equal(code(() => emit(state, 'security.verdict', { card_id: 't-1', run_id: 'run-3', head_commit_sha: SHA, verdict: 'REVISE', fixes: [], agent_id: 'AGT-SEC-HIPAA', job_id: 'JOB-SEC-HIPAA' })), 'no_fixes')
  securityVerdict(state, 'PASS')
  assert.equal(card(state).status, 'test')
  assert.equal(card(state).v8.current_job_id, 'JOB-ACCEPTANCE')
  assert.equal(securityPassed(card(state)), true)
  assert.equal(card(state).v8.security.reviewer_agent, 'AGT-SEC-HIPAA')
  emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'ci', { ctx: { deployConfigured: () => true } })
  emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true, test_deploy_url: 'https://pr-9.test.example.com' }, 'control-plane')
  assert.equal(card(state).status, 'accept', 'Pending Acceptance only after the security PASS')
})

test('a security REVISE is a failure like any other: back to the builder with numbered findings, and it counts against the breaker', () => {
  const state = board('Update PHI export')
  throughCodeReview(state)
  claim(state, 'JOB-SEC-HIPAA', 'AGT-SEC-HIPAA', 'run-3')
  const out = securityVerdict(state, 'REVISE')
  assert.equal(card(state).status, 'dev')
  assert.equal(card(state).v8.retry_count, 1)
  assert.equal(card(state).v8.security.verdict, 'REVISE')
  assert.match(card(state).comments.at(-1).body, /\/revise[\s\S]*PHI column is not encrypted/)
  assert.ok(out.effects.some(effect => effect.type === 'github_comment' && /security/.test(effect.body)))
  // The next build is a new commit: both the code review and the security review must run again.
  assert.equal(securityPassed(card(state)), false)
})

test('a new head commit sends a card waiting for its security review back to the code review first', () => {
  const state = board('Update PHI export')
  throughCodeReview(state)
  assert.equal(card(state).v8.current_job_id, 'JOB-SEC-HIPAA')
  applyHeadUpdate(card(state), SHA2, 5, 'GitHub')
  assert.equal(card(state).v8.review.voided, true)
  assert.equal(card(state).v8.current_job_id, '', 'the security job no longer applies: the new commit has not been code-reviewed')
  assert.equal(card(state).dispatch, null)
  // A PASS recorded for the old commit does not count for the new one.
  const done = board('Update PHI export')
  throughCodeReview(done); claim(done, 'JOB-SEC-HIPAA', 'AGT-SEC-HIPAA', 'run-3'); securityVerdict(done, 'PASS')
  applyHeadUpdate(card(done), SHA2, 9, 'GitHub')
  assert.equal(card(done).v8.security.voided, true)
  assert.equal(securityPassed(card(done)), false)
  assert.equal(card(done).status, 'review')
})

test('the Human Gate can never be reached with a security review owed, even if the flag appears late (CI is held and the card is routed back)', () => {
  const state = board('Update PHI export')
  // The card passed code review before it was flagged, so it sits in Pending Testing without a security PASS.
  const plain = board('Add a filter')
  throughCodeReview(plain)
  assert.equal(card(plain).status, 'test')
  card(plain).title = 'Add a filter (HIPAA)'
  const held = emit(plain, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true, test_deploy_url: 'https://t.example.com' }, 'ci')
  assert.equal(card(plain).status, 'review')
  assert.equal(card(plain).v8.current_job_id, 'JOB-SEC-HIPAA')
  assert.equal(card(plain).v8.ci.e2e_passed, false, 'the CI result is discarded: it must be re-run after the security review')
  assert.ok(held.effects.some(effect => effect.kind === 'notice'))
  // Defence in depth: the TEST deployment result is refused too.
  const late = board('Add a filter')
  throughCodeReview(late)
  emit(late, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'ci', { ctx: { deployConfigured: () => true } })
  card(late).title = 'Add a filter (security)'
  assert.equal(code(() => emit(late, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true, test_deploy_url: 'https://t.example.com' }, 'control-plane')), 'security_not_passed')
  assert.equal(card(late).status, 'test')
  void state
})

test('unflagged, unflagged Fast Lane and switched-off (generic flag) cards go straight to testing; an explicit Fast Lane never skips the review of a flagged card', () => {
  const plain = board('Add a filter'); throughCodeReview(plain)
  assert.equal(card(plain).status, 'test')
  const fastPlain = board('Add a filter', { v8: { execution_lane: 'Fast Lane' } }); throughCodeReview(fastPlain)
  assert.equal(card(fastPlain).status, 'test', 'an unflagged Fast Lane card is not held')
  const fast = board('Update PHI export', { v8: { execution_lane: 'Fast Lane' } }); throughCodeReview(fast)
  assert.equal(card(fast).status, 'review', 'a flagged card is held for the security review even when it explicitly asked for the Fast Lane')
  assert.equal(card(fast).v8.current_job_id, 'JOB-SEC-HIPAA')
  const off = board('Tidy the headers', { tags: ['Security'] }); off.config.v8.securityReview = false; throughCodeReview(off)
  assert.equal(card(off).status, 'test', 'the admin switch relaxes the optional generic security flag')
  const offAuth = board('Harden login'); offAuth.config.v8.securityReview = false; throughCodeReview(offAuth)
  assert.equal(card(offAuth).status, 'review', 'but never authentication')
  const offPhi = board('Update PHI export'); offPhi.config.v8.securityReview = false; throughCodeReview(offPhi)
  assert.equal(card(offPhi).status, 'review', 'but never PHI / HIPAA')
  assert.equal(card(offPhi).v8.current_job_id, 'JOB-SEC-HIPAA')
  const regulatedConfig = withProvenReviewers(defaultConfig()); regulatedConfig.projects = [{ id: 'clinic', project_regulated: true }]
  const regulated = board('Add a filter', { project: 'clinic' }, regulatedConfig); throughCodeReview(regulated)
  assert.equal(card(regulated).status, 'review', 'a regulated project holds every Slow Lane card for the security review')
  assert.equal(card(regulated).v8.current_job_id, 'JOB-SEC-HIPAA')
})

/* ── dispatch: the scheduler really runs JOB-SEC-HIPAA, in a fresh cross-family session ── */

async function harness(t, { tasks, agents = {} }) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-v8-hard-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  t.after(async () => { store.db?.close?.(); await rm(dir, { recursive: true, force: true }) })
  await store.ready
  const created = []
  const delivered = []
  const presets = []
  await store.mutate(state => {
    Object.assign(state.config.agents, { enabled: true, maxConcurrent: 2, workspaceDir: dir, isolation: 'none', ...agents })
    state.tasks = tasks
    withProvenReviewers(state.config)
  })
  configureExecutor({ commentTask: async () => {}, getDispatcher: () => undefined })
  configureIntegrations({ getStore: () => store, serviceOf: () => undefined })
  configureDispatcher({ ensureWorktree: async () => undefined, commentTask: async () => {}, notifyHumans: async () => {}, submitEvent, bugSla: () => null, broadcastChange: () => {}, serviceOf: () => undefined, workProjectOf: () => undefined, serviceConflicts: () => undefined, listWorkspaces: () => [] })
  const live = new Set()
  const ctx = {
    agents: {
      get: id => (live.has(id) ? { abort: () => {} } : undefined),
      create: async options => {
        created.push(options); live.add(options.sessionId)
        return { agent: { session: { requestContext: () => ({ provider: options.agentOptions?.provider, model: options.agentOptions?.model }) }, inject: () => {}, followup: message => { delivered.push({ sessionId: options.sessionId, text: message.content[0].text }) }, abort: () => {}, dispose: async () => {} }, dispose: async () => {} }
      },
    },
    workspaceRegistry: { create: async path => ({ id: `ws:${path}`, path, sessionIds: [], attachSession: async () => {} }) },
    permissionPresets: { set: (_session, preset) => { presets.push(preset) } },
    sessionController: { rename: async () => {} },
    get: () => undefined,
  }
  return { dispatcher: new Dispatcher(ctx, store), store, created, delivered, presets, task: () => store.snapshot().tasks[0] }
}
const reviewedTask = (overrides = {}) => ({
  id: 't-1', code: 'DEV-001', title: 'Update PHI export', type: 'dev', status: 'review', role: 'architect', expert: '', domain: 'Software', project: '', requirementId: '', blocked: null, blockedReason: '', retryAt: 0, agentFailures: 0, dispatch: null,
  comments: [{ id: 'c1', author: 'Developer', body: 'BUILDER SECRET', at: 1 }, { id: 'c2', author: 'Architect', body: 'CODE REVIEW SECRET', at: 2 }], history: [], checklist: [], cases: [], artifacts: [], dependsOn: [], createdAt: 1, updatedAt: 1, priority: 'normal', tags: [],
  v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', builder_agent: 'AGT-CODEX-BUILDER', head_commit_sha: SHA, current_job_id: 'JOB-SEC-HIPAA', review: { verdict: 'PASS', head_commit_sha: SHA, reviewer_agent: 'AGT-CLAUDE-REVIEW' } }),
  ...overrides,
})

test('dispatch: the security job runs with the security profile, a fresh session and no builder / code-review history', async t => {
  const { dispatcher, created, delivered, task } = await harness(t, { tasks: [reviewedTask()] })
  await dispatcher.tick()
  assert.equal(delivered.length, 1)
  const entry = [...dispatcher.running.values()][0]
  assert.equal(entry.jobId, 'JOB-SEC-HIPAA')
  assert.equal(entry.profileId, 'AGT-SEC-HIPAA')
  assert.equal(created[0].agentOptions.model, 'x-ai/grok-4.6', 'a different model family than the builder (openai)')
  assert.match(created[0].sessionId, /-g\d+$/, 'a new session generation: the code reviewer\'s session is not resumed')
  assert.match(delivered[0].text, /security\.verdict/)
  assert.match(delivered[0].text, /memory\.enabled=false/)
  assert.doesNotMatch(delivered[0].text, /BUILDER SECRET|CODE REVIEW SECRET/)
  assert.equal(task().v8.run_state, 'Running')
})

test('dispatch: a second code review of the same card (after /revise) also starts a fresh session', async t => {
  const first = await harness(t, { tasks: [reviewedTask({ dispatch: null, v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, builder_agent: 'AGT-CODEX-BUILDER', head_commit_sha: SHA }) })] })
  await first.dispatcher.tick()
  assert.equal([...first.dispatcher.running.values()][0].jobId, 'JOB-CODE-REVIEW')
  assert.match(first.created[0].sessionId, /-g1$/, 'previously a cleared dispatch stamp meant the old reviewer session id (and its history) was reused')
})

/* ── (4) hardened sandbox default ──────────────────────────────────────────── */

test('sandbox default: Auto-deny + workspace-write; unknown or missing values never widen it; full access is explicit', () => {
  assert.equal(defaultConfig().agents.escalation, 'deny')
  assert.equal(defaultConfig().agents.sandbox, 'workspace-write')
  assert.equal(effectiveSandbox({ globalSandbox: defaultConfig().agents.sandbox, escalation: defaultConfig().agents.escalation }), 'workspace-write')
  for (const bad of [undefined, null, '', 'ask', 'ALLOWED', 'yes', 0]) assert.equal(sanitizeEscalation(bad), 'deny', `${String(bad)} must not mean full access`)
  assert.equal(effectiveSandbox({ globalSandbox: 'workspace-write', escalation: 'allow' }), 'danger-full-access', 'explicit opt-in still works')
  assert.equal(mergeConfig({}).agents.escalation, 'deny')
})

test('sandbox: dispatch sessions run in workspace-write by default and in danger-full-access only after an explicit opt-in', async t => {
  const dflt = await harness(t, { tasks: [reviewedTask({ status: 'dev_ready', role: 'dev', v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' } }) })] })
  await dflt.dispatcher.tick()
  assert.deepEqual(dflt.presets, ['workspace-write'], 'default')
  const optIn = await harness(t, { agents: { escalation: 'allow' }, tasks: [reviewedTask({ status: 'dev_ready', role: 'dev', v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' } }) })] })
  await optIn.dispatcher.tick()
  assert.deepEqual(optIn.presets, ['danger-full-access'], 'explicit opt-in')
})

test('sandbox: worktree isolation no longer silently raises the sandbox; it does so only when full access was chosen explicitly', async t => {
  const make = overrides => harness(t, { agents: { isolation: 'worktree', ...overrides }, tasks: [reviewedTask({ status: 'dev_ready', role: 'dev', v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' } }) })] })
  const denied = await make({})
  await denied.dispatcher.tick()
  assert.deepEqual(denied.presets, ['workspace-write'], 'worktree + deny stays inside the sandbox')
  const allowed = await make({ escalation: 'allow' })
  await allowed.dispatcher.tick()
  assert.deepEqual(allowed.presets, ['danger-full-access'])
})

test('migration: a database that stored the old default (allow) is hardened once, audited, and a later explicit opt-in sticks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-v8-mig-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  await writeFile(file, JSON.stringify({ revision: 3, updatedAt: Date.now(), config: { schema: 10, agents: { enabled: true, escalation: 'allow', sandbox: 'workspace-write' } }, tasks: [], requirements: [], releases: [], audit: [] }), 'utf8')
  let store = new StudioStore(file, { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  await store.ready
  assert.equal(store.snapshot().config.schema, 12)
  assert.equal(store.snapshot().config.agents.escalation, 'deny', 'hardened once')
  assert.match(store.snapshot().audit[0].summary, /Hardened default.*Auto-approve.*Auto-deny/, 'the change is recorded in the audit log')
  await store.mutate(state => { state.config.agents.escalation = 'allow' }) // an admin opts in explicitly (e.g. inside a VM)
  store.db?.close?.()
  store = new StudioStore(file, { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  await store.ready
  assert.equal(store.snapshot().config.agents.escalation, 'allow', 'the explicit opt-in survives a restart: the migration runs only once')
  store.db?.close?.()
})

test('UI: the escalation select presents Auto-deny as the default and Auto-approve as a dangerous opt-in', async () => {
  const { readFileSync } = await import('node:fs')
  const panes = readFileSync(new URL('../web/src/studio/panels/settings-panes.js', import.meta.url), 'utf8')
  assert.match(panes, /\['deny', 'Auto-deny \(default, recommended\)/)
  assert.match(panes, /\['allow', 'Auto-approve \(opt-in, DANGEROUS\)/)
  assert.ok(!/Auto-approve \(recommended\)/.test(panes))
  assert.match(readFileSync(new URL('../client.src.js', import.meta.url), 'utf8'), /agentsEscalation: config\.agents\?\.escalation \?\? 'deny'/)
})

test('Delivery summary tells a human why a card is waiting: security review owed / PASS / voided', async () => {
  const { deliverySummary } = await import('../web/src/studio/disclosure.js')
  const base = { v8: { head_commit_sha: SHA, acceptance_criteria: [], review: { verdict: 'PASS', voided: false } }, v8view: { security_required: true } }
  assert.match(deliverySummary(base).evidence, /review PASS · security review owed/)
  assert.match(deliverySummary({ ...base, v8: { ...base.v8, security: { verdict: 'PASS', voided: false } } }).evidence, /security PASS/)
  assert.match(deliverySummary({ ...base, v8: { ...base.v8, security: { verdict: 'PASS', voided: true } } }).evidence, /security PASS \(voided\)/)
  assert.doesNotMatch(deliverySummary({ v8: base.v8, v8view: {} }).evidence, /security/, 'a card that owes none shows nothing')
})
