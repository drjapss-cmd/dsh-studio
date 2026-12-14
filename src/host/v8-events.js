// v8 Board Gateway: the ONLY place agents' intentions become board state.
//
// Agents never mutate the board. They emit structured events (<= 16 KB); `applyEvent` validates them
// deterministically (schema, source policy, run lease, SHA binding, circuit breaker, dependencies)
// and only then edits the task. No LLM is involved in any decision here.
//
// `applyEvent` runs INSIDE `store.mutate(draft => …)`. It throws GatewayError to reject (the mutation
// rolls back with no partial write) and returns { task, effects } on success. Effects (alerts, GitHub
// comments, child-card creation) are performed by the caller AFTER the commit.

import { randomBytes } from 'node:crypto'
import { blockerMessage } from './card-graph.js'
import {
  EVENT_MAX_BYTES, JOB_DELIVERY_MGR, JOB_SECURITY, RETRY_CAP, columnForV8, isReviewJob,
} from './v8-contract.js'
import {
  cardSha256, defaultJobId, pickReviewerProfile, preflight, resolveJob,
  sanitizeAcceptanceCriteria, sanitizeBoundaries, sanitizeV8Card, syncLegacyFields,
} from './v8-card.js'
import { routeLane, securityPassed, securityPending, securityReason } from './execution-policy.js'
import {
  evidenceCurrent, invalidateOnHeadMove, isSha40, reviewerMemoryProblem, reviewerMemoryStatus, sameCommit, separationProblem, shaProblem, writeSetViolations,
} from './evidence-gates.js'
import { breakerAction, humanMoveRefusal, mayStartRun, projectOfTask, reviewEvidenceKind } from './workflow-engine.js'

export class GatewayError extends Error {
  constructor(code, message, status = 422) {
    super(message)
    this.name = 'GatewayError'
    this.code = code
    this.status = status
  }
}

const SOURCES = ['agent', 'scheduler', 'control-plane', 'ci', 'human']

/**
 * Event catalogue: required JSON fields and who may emit each event (Who May Trigger).
 * `ids` ties each event to its EVT-/STATE- row in the workbook.
 */
export const EVENTS = {
  'spec.ready': { ids: 'STATE-01', required: ['card_id', 'card_goal', 'acceptance_criteria'], sources: ['agent', 'human', 'control-plane'] },
  'preflight.passed': { ids: 'STATE-02', required: ['card_id'], sources: ['agent', 'human', 'control-plane'] },
  'card.claim': { ids: 'EVT-01', required: ['card_id', 'job_id', 'agent_id', 'run_id'], sources: ['scheduler', 'control-plane'] },
  'build.submitted': { ids: 'EVT-02', required: ['card_id', 'run_id', 'head_commit_sha', 'evidence_ref', 'dod_exit_code'], sources: ['agent'] },
  'review.verdict': { ids: 'EVT-03', required: ['card_id', 'run_id', 'head_commit_sha', 'verdict'], sources: ['agent'] },
  'security.verdict': { ids: 'EVT-03b', required: ['card_id', 'run_id', 'head_commit_sha', 'verdict'], sources: ['agent'] },
  'ci.e2e_result': { ids: 'EVT-04', required: ['card_id', 'head_commit_sha', 'ci_status', 'e2e_passed'], sources: ['ci', 'control-plane'] },
  'test.deployed': { ids: 'EVT-04b', required: ['card_id', 'head_commit_sha', 'deploy_ok'], sources: ['ci', 'control-plane'] },
  'escalate.delivery_mgr': { ids: 'EVT-05', required: ['card_id', 'retry_count'], sources: ['control-plane'] },
  'delivery.resolved': { ids: 'STATE-07', required: ['card_id', 'run_id', 'action'], sources: ['agent'] },
  'human.release_approved': { ids: 'EVT-06', required: ['card_id', 'reviewed_by'], sources: ['human'] },
  'human.rejected': { ids: 'STATE-09', required: ['card_id', 'reviewed_by', 'feedback'], sources: ['human'] },
  'run.heartbeat_or_fail': { ids: 'EVT-07', required: ['card_id', 'run_id', 'run_state'], sources: ['agent', 'scheduler', 'control-plane'] },
  'card.cancelled': { ids: 'STATE-10', required: ['card_id', 'reason'], sources: ['human', 'control-plane', 'agent'] },
}

/** Tool-call wire format: agents see the event names and field lists without importing this module. */
export function eventCatalogue() {
  return Object.entries(EVENTS).map(([name, spec]) => ({ name, id: spec.ids, required: spec.required, sources: spec.sources }))
}

const HISTORY_CAP = 200

/* ── Envelope validation ──────────────────────────────────────────────────── */

/** Size + shape + required-field check. Pure; the caller supplies the parsed object and its raw byte size. */
export function validateEnvelope(name, payload, rawBytes = null) {
  const spec = EVENTS[name]
  if (spec === undefined) throw new GatewayError('unknown_event', `Unknown event "${name}". Known events: ${Object.keys(EVENTS).join(', ')}`, 400)
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new GatewayError('bad_payload', 'Event payload must be a JSON object', 400)
  const bytes = rawBytes ?? Buffer.byteLength(JSON.stringify(payload), 'utf8')
  if (bytes > EVENT_MAX_BYTES) throw new GatewayError('payload_too_large', `Event payload is ${bytes} bytes; the cap is ${EVENT_MAX_BYTES} (16 KB)`, 413)
  const missing = spec.required.filter(key => payload[key] === undefined || payload[key] === null || payload[key] === '')
  if (missing.length > 0) throw new GatewayError('missing_fields', `${name} requires: ${missing.join(', ')}`, 422)
  return spec
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */

/** Every commit binding is a full lowercase 40-hex SHA: short, uppercase, padded and malformed values are refused before anything else looks at them. */
function requireSha(value, field = 'head_commit_sha') {
  const problem = shaProblem(value, field)
  if (problem !== '') throw new GatewayError('bad_sha', problem, 422)
  return value
}

/** A REAL review runs only on a reviewer whose provider memory is proven disabled; anything else is an unverified execution path and fails closed. */
function requireVerifiedReviewer(profile, id) {
  if (profile === undefined || profile === null) throw new GatewayError('unknown_agent', `Reviewer profile ${id || '(none)'} is not configured; a review cannot run on an unknown agent`, 403)
  const problem = reviewerMemoryProblem(profile)
  if (problem !== '') throw new GatewayError(reviewerMemoryStatus(profile) === 'enabled' ? 'memory_enabled' : 'memory_unverified', problem, 403)
}

function findCard(state, id) {
  const wanted = String(id ?? '')
  const task = state.tasks.find(entry => entry.id === wanted || entry.code === wanted)
  if (task === undefined) throw new GatewayError('no_such_card', `No card ${wanted}`, 404)
  return task
}

function note(task, now, by, text) {
  if (!Array.isArray(task.history)) task.history = []
  task.history.push({ at: now, by, status: task.status, note: String(text).slice(0, 400) })
  if (task.history.length > HISTORY_CAP) task.history.splice(0, task.history.length - HISTORY_CAP)
}

function comment(task, now, author, body) {
  if (!Array.isArray(task.comments)) task.comments = []
  task.comments.push({ id: `c-${now.toString(36)}-${randomBytes(2).toString('hex')}`, author, body: String(body).slice(0, 4000), at: now })
}

const COLUMN_ROLE = { clarify: 'product', design: 'architect', dev_ready: 'dev', dev: 'dev', review: 'architect', test: 'qa', accept: 'product', done: 'product' }

/** Move a card to a legacy column and reset the dispatch stamp so the next tick treats it as fresh work. */
function moveTo(task, column, now, by, why) {
  const from = task.status
  // Leaving a column ends the run that held the lease: a stale run_id must never block the next claim.
  if (task.v8 !== undefined && task.v8 !== null) {
    task.v8.run_id = ''
    if (task.v8.run_state === 'Running') task.v8.run_state = 'Succeeded'
  }
  task.status = column
  if (COLUMN_ROLE[column] !== undefined) task.role = COLUMN_ROLE[column]
  task.dispatch = null
  task.updatedAt = now
  note(task, now, by, `${from} → ${column}: ${why}`)
}

function v8Of(task) {
  if (task.v8 === undefined || task.v8 === null) task.v8 = sanitizeV8Card(null, task)
  return task.v8
}

function requireColumn(task, columns, event) {
  if (!columns.includes(task.status)) throw new GatewayError('wrong_column', `${event} is not valid while the card is in "${task.status}" (expected ${columns.join(' / ')})`, 409)
}

function notBlocked(task) {
  if (task.v8?.cancelled) throw new GatewayError('cancelled', 'Card is Cancelled; cancelled cards never move again', 409)
}

/** The run lease: only the run that claimed the card may report on it. */
function requireLease(task, runId, { allowIdle = false } = {}) {
  const v8 = v8Of(task)
  if (v8.run_id === '' && allowIdle) return
  if (v8.run_id !== String(runId)) throw new GatewayError('lease_mismatch', `run_id ${runId} does not hold the lease on ${task.code || task.id} (active run: ${v8.run_id || 'none'})`, 409)
}

/** Agent identity is NOT taken on faith: the profile must exist, be enabled, and be allowed to mount the job. */
function requireAgentIdentity(config, task, payload) {
  const v8cfg = config.v8
  const agentId = String(payload.agent_id ?? payload.reviewer_agent ?? '')
  const job = resolveJob(v8cfg, task, config.domains)
  if (job === null) throw new GatewayError('no_job', `No enabled Job resolves for ${task.code || task.id}`, 409)
  if (payload.job_id !== undefined && String(payload.job_id) !== job.id) {
    throw new GatewayError('job_mismatch', `Card's current job is ${job.id}, the event says ${payload.job_id}`, 409)
  }
  if (agentId === '') return { job, profile: v8cfg.agents.find(agent => agent.id === job.agent) ?? null }
  const profile = v8cfg.agents.find(agent => agent.id === agentId && agent.enabled !== false)
  if (profile === undefined) throw new GatewayError('unknown_agent', `Unknown or disabled agent profile ${agentId}`, 403)
  if (!profile.jobs.includes(job.id)) throw new GatewayError('agent_not_allowed', `${profile.id} may not run ${job.id}`, 403)
  return { job, profile }
}

/* ── Failure handling: the circuit breaker ────────────────────────────────── */

/**
 * One failure of any kind (run crash, review REVISE, E2E red, human-visible TEST failure).
 *   retry_count 1 → fallback model + /revise (card goes back to the builder)
 *   retry_count 2 → flip Current Job to JOB-DELIVERY-MGR (rewrite the brief / split the card)
 *   retry_count ≥ cap → Blocked + human alert, no further automatic run
 * Returns the action taken so the caller can report it.
 */
export function failCard(task, { now, by, reason, runId = '', fixes = [], cap = RETRY_CAP, config = null, to = null }) {
  const v8 = v8Of(task)
  v8.retry_count += 1
  v8.run_state = 'Failed'
  if (runId !== '' && !v8.prior_run_ids.includes(runId)) v8.prior_run_ids = [...v8.prior_run_ids, runId].slice(-10)
  v8.failure_reasons = [...v8.failure_reasons, String(reason).slice(0, 300)].slice(-10)
  const action = breakerAction(v8.retry_count, cap)
  const effects = []
  if (action === 'fallback_revise') {
    // 1st failure: the same column retries on the Agent's fallback model; a rejection (review / E2E) sends the card
    // back to the builder with numbered fixes (`to`).
    v8.revision_count += 1
    v8.run_state = 'Idle'
    v8.run_id = ''
    const target = to ?? task.status
    v8.current_job_id = ''
    if (target !== task.status) moveTo(task, target, now, by, `/revise (failure ${v8.retry_count}/${cap - 1}): ${reason}`)
    else { task.dispatch = null; task.updatedAt = now; note(task, now, by, `run failed (failure ${v8.retry_count}/${cap - 1}); retrying on the fallback model: ${reason}`) }
    const list = fixes.length > 0 ? fixes.map((fix, index) => `${index + 1}. ${fix.loc ? `${fix.loc}: ` : ''}${fix.msg}`).join('\n') : String(reason)
    comment(task, now, by, `/revise\n${list}\n\nThe next attempt uses the agent's fallback model.`)
  } else if (action === 'delivery_manager') {
    // 2nd failure: humans stay out. The Delivery Manager rewrites the brief or splits the card.
    v8.current_job_id = JOB_DELIVERY_MGR
    v8.run_state = 'Idle'
    v8.run_id = ''
    moveTo(task, 'design', now, by, `circuit breaker: failure ${v8.retry_count} → ${JOB_DELIVERY_MGR} (rewrite the brief or split the card)`)
    comment(task, now, by, `Failure ${v8.retry_count}: handing the card to the Delivery Manager to clarify the brief or split it. Reasons so far:\n${v8.failure_reasons.map((item, index) => `${index + 1}. ${item}`).join('\n')}`)
    effects.push({ type: 'alert', kind: 'circuit_breaker', card: task.id, detail: `Failure ${v8.retry_count}: ${JOB_DELIVERY_MGR} took over (${reason})`, level: 'info' })
  } else {
    // Budget spent: stop automatic runs and wake a human.
    v8.run_id = ''
    task.blocked = { at: now, by: 'System', reason: `Circuit breaker: retry budget spent (${v8.retry_count}/${cap}). ${reason}`.slice(0, 500), until: 'human-decision' }
    task.blockedReason = task.blocked.reason
    task.dispatch = null
    task.updatedAt = now
    note(task, now, by, `circuit breaker tripped (${v8.retry_count}/${cap}): card Blocked, human needed`)
    effects.push({ type: 'alert', kind: 'blocked', card: task.id, detail: `Circuit breaker tripped after ${v8.retry_count} failures: ${reason}`, level: 'critical' })
  }
  return { action, effects }
}

/* ── Event handlers ───────────────────────────────────────────────────────── */

/** The commit an event talks about must be the card's head commit AND carry a valid cross-family PASS. */
function requireVerifiedHead(task, sha, label) {
  const v8 = v8Of(task)
  if (!sameCommit(sha, v8.head_commit_sha)) throw new GatewayError('stale_sha', `${label} is for ${sha.slice(0, 10)} but the card's head is ${(v8.head_commit_sha || 'not set').slice(0, 10)}`, 409)
  if (v8.review === null || v8.review.verdict !== 'PASS' || !evidenceCurrent(v8.review, sha)) {
    throw new GatewayError('review_not_passed', 'No valid cross-family PASS is bound to this commit; it cannot advance toward the Human Gate', 409)
  }
}

/**
 * TEST is live and verified: store its URL in evidence_ref and open the single Human Gate
 * (Pending Acceptance = Waiting for Human). The alert carries the PR link, the commit and the TEST URL.
 */
function completeDeploy(task, { url, sha, now, by, via }) {
  const v8 = v8Of(task)
  if (!/^https?:\/\/\S+$/i.test(url) && !/^test-deploy:\/\/\S+$/i.test(url)) {
    throw new GatewayError('bad_deploy_url', 'test_deploy_url must be an http(s) URL of the TEST deployment', 422)
  }
  v8.deploy = { state: 'deployed', at: now, url: url.slice(0, 400), sha, error: '' }
  v8.ci = { ...v8.ci, test_deploy_url: url.slice(0, 400) }
  v8.evidence_ref = [v8.evidence_ref, v8.ci.e2e_report_uri || v8.ci.url, url].filter(Boolean).join(' | ').slice(0, 400)
  const pr = task.githubPr?.url ?? ''
  moveTo(task, 'accept', now, by, `TEST deployed (${via}) @ ${sha.slice(0, 10)}: Waiting for Human (Gate 2)`)
  return {
    effects: [{
      type: 'alert', kind: 'waiting_for_human', card: task.id, level: 'attention',
      detail: `CI and Test-Env E2E passed and TEST is deployed. Verify on TEST, then approve. Production stays manual.`,
      pr_url: pr, head_commit_sha: sha, test_deploy_url: url,
    }],
  }
}

/**
 * Hand a code-reviewed card to the security review: it stays in Pending Review with JOB-SEC-HIPAA as its current job,
 * and its dispatch stamp is cleared so the next scheduler tick dispatches that job right away.
 */
function routeToSecurity(task, now, by, why) {
  const v8 = v8Of(task)
  v8.current_job_id = JOB_SECURITY
  v8.run_state = 'Idle'
  v8.run_id = ''
  task.dispatch = null
  task.updatedAt = now
  note(task, now, by, `code review passed; security / HIPAA review required before testing (${why})`)
  return [{ type: 'alert', kind: 'notice', card: task.id, level: 'info', detail: `Code review passed. Security / HIPAA review is next: ${why}.` }]
}

/** Same hand-off for a card that was already in Pending Testing when the security flag appeared. */
function routeToSecurityFromTest(task, now, by, why) {
  const v8 = v8Of(task)
  moveTo(task, 'review', now, by, `security / HIPAA review required before the Human Gate (${why})`)
  v8.current_job_id = JOB_SECURITY
  v8.run_state = 'Idle'
  return [{ type: 'alert', kind: 'notice', card: task.id, level: 'info', detail: `CI result held: a security / HIPAA review is owed first (${why}).` }]
}

const handlers = {
  'spec.ready'({ task, payload, now, by }) {
    requireColumn(task, ['clarify'], 'spec.ready')
    const v8 = v8Of(task)
    const criteria = sanitizeAcceptanceCriteria(payload.acceptance_criteria)
    if (String(payload.card_goal).trim() === '' || criteria.length === 0) throw new GatewayError('incomplete_brief', 'spec.ready needs a card_goal and at least one acceptance criterion', 422)
    v8.card_goal = String(payload.card_goal).trim().slice(0, 600)
    v8.acceptance_criteria = criteria
    if (payload.boundaries !== undefined) v8.boundaries = sanitizeBoundaries(payload.boundaries)
    if (payload.context_index_ref !== undefined) v8.context_index_ref = String(payload.context_index_ref).slice(0, 300)
    if (Array.isArray(payload.context_tags)) v8.context_tags = payload.context_tags.map(tag => String(tag).slice(0, 40)).slice(0, 20)
    v8.current_job_id = ''
    moveTo(task, 'design', now, by, 'spec.ready: brief drafted')
    return { effects: [] }
  },

  'preflight.passed'({ task, state, config, now, by }) {
    requireColumn(task, ['design'], 'preflight.passed')
    // The agent's claim is irrelevant: the control plane re-runs the deterministic checks itself.
    const result = preflight(task, { siblings: state.tasks })
    if (!result.ok) {
      const failing = result.checks.filter(check => !check.ok).map(check => `${check.id}: ${check.detail}`)
      throw new GatewayError('preflight_failed', `Pre-flight failed — ${failing.join('; ')}`, 422)
    }
    // Lane routing: decided here, deterministically, unless the card already carries an explicit lane.
    const v8 = v8Of(task)
    const routed = routeLane({ ...task, v8: { ...v8, risk: result.risk } }, { config, hasChildren: state.tasks.some(entry => entry.id !== task.id && (entry.parent === task.id || entry.v8?.parent_card_id === task.id)) })
    if (v8.execution_lane === '' || routed.overridden) v8.execution_lane = routed.lane
    // config.design.enabled is the ONE Design Gate toggle (off by default). A high-risk card is always gated; a Fast Lane
    // (small, low-risk) card is never gated.
    const gateRequired = result.risk === 'high' || (config.design?.enabled === true && v8.execution_lane !== 'Fast Lane')
    if (gateRequired && task.design?.status !== 'approved') {
      throw new GatewayError('design_gate', `Design Gate: ${result.risk === 'high' ? 'this card is high risk' : 'the Design Gate is on'} and the design is not approved yet`, 409)
    }
    v8.card_sha256 = result.sha256
    v8.risk = result.risk
    v8.retry_count = Math.max(0, v8.retry_count)
    v8.current_job_id = ''
    moveTo(task, 'dev_ready', now, by, `preflight.passed (risk ${result.risk}, ${v8.execution_lane}: ${routed.reason}, lock ${result.sha256.slice(0, 12)})`)
    return { effects: [] }
  },

  'card.claim'({ task, state, config, payload, now, by, source }) {
    requireColumn(task, ['clarify', 'design', 'dev_ready', 'dev', 'review', 'test'], 'card.claim')
    notBlocked(task)
    const v8 = v8Of(task)
    const cap = config.v8.retryCap
    if (!mayStartRun(task, cap)) throw new GatewayError('circuit_breaker', `retry_count is ${v8.retry_count} (cap ${cap}); no further automatic runs. A human must decide.`, 409)
    if (task.blocked) throw new GatewayError('blocked', 'Card is Blocked', 409)
    // Blocking dependencies: the card cannot be claimed while any blocker is not Done (an unknown blocker counts as open).
    const held = blockerMessage(state.tasks, task)
    if (held !== '') throw new GatewayError('unmet_dependency', held, 409)
    if (v8.run_state === 'Running' && v8.run_id !== '' && v8.run_id !== String(payload.run_id)) {
      // Only the scheduler may supersede a lease, and only because it knows no live session holds it (it checked first).
      if (source !== 'scheduler') throw new GatewayError('already_claimed', `${task.code || task.id} is already claimed by ${v8.run_id}`, 409)
      v8.prior_run_ids = [...v8.prior_run_ids, v8.run_id].slice(-10)
      note(task, now, by, `stale lease ${v8.run_id} superseded (its session ended without reporting)`)
    }
    // The lock covers title, goal, acceptance criteria, boundaries and context slice: change any and the build is refused.
    if (v8.card_sha256 !== '' && (cardSha256(task) !== v8.card_sha256 || (payload.card_sha256 !== undefined && payload.card_sha256 !== v8.card_sha256))) {
      throw new GatewayError('card_changed', 'The card changed after its SHA-256 lock; re-run pre-flight before building', 409)
    }
    const job = config.v8.jobs.find(entry => entry.id === String(payload.job_id) && entry.enabled !== false)
    if (job === undefined) throw new GatewayError('unknown_job', `Unknown or disabled job ${payload.job_id}`, 404)
    const agent = config.v8.agents.find(entry => entry.id === String(payload.agent_id) && entry.enabled !== false)
    if (agent === undefined || !agent.jobs.includes(job.id)) throw new GatewayError('agent_not_allowed', `${payload.agent_id} may not run ${job.id}`, 403)
    if (isReviewJob(job)) {
      requireVerifiedReviewer(agent, agent.id)
      // Reviewer ≠ builder, and never the same model family.
      const paired = pickReviewerProfile(config.v8, job, v8.builder_agent)
      if (v8.builder_agent !== '' && (agent.id === v8.builder_agent || agent.family === config.v8.agents.find(entry => entry.id === v8.builder_agent)?.family)) {
        throw new GatewayError('self_review', `${agent.id} is in the builder's model family; reviews must be cross-family${paired.profile ? ` (use ${paired.profile.id})` : ''}`, 403)
      }
    } else if (job.id !== JOB_DELIVERY_MGR) {
      v8.builder_agent = agent.id
    }
    // Move first (moving releases any lease), then take the lease.
    if (task.status === 'dev_ready') moveTo(task, 'dev', now, by, `card.claim ${payload.run_id} by ${agent.id}`)
    else note(task, now, by, `card.claim ${payload.run_id} (${job.id}, ${agent.id})`)
    v8.current_job_id = job.id
    v8.execution_lane = v8.execution_lane || job.lane
    v8.run_id = String(payload.run_id)
    v8.run_state = 'Running'
    v8.claimed_at = now
    return { effects: [] }
  },

  'build.submitted'({ task, config, payload, now, by, ctx }) {
    requireColumn(task, ['dev'], 'build.submitted')
    notBlocked(task)
    requireLease(task, payload.run_id)
    requireAgentIdentity(config, task, payload)
    if (Number(payload.dod_exit_code) !== 0) throw new GatewayError('dod_failed', `Local DoD exited ${payload.dod_exit_code}; fix and resubmit`, 422)
    if (String(payload.evidence_ref).trim() === '') throw new GatewayError('no_evidence', 'evidence_ref is required', 422)
    const sha = requireSha(payload.head_commit_sha)
    const v8 = v8Of(task)
    // Allowed write set: judged on the paths the commit REALLY changed (the gateway reads them from local git before this runs), plus anything the
    // builder itself admits to. If the real changes cannot be established the build is NOT accepted: an unverifiable change is not an allowed one.
    if ((v8.write_set ?? []).length > 0) {
      const actual = ctx?.actualChanges
      if (actual === undefined || actual === null || actual.ok !== true) {
        throw new GatewayError('changed_paths_unverified', `This card has an allowed write set (${v8.write_set.join(', ')}) but what ${sha.slice(0, 10)} really changed could not be read (${actual?.reason ?? 'no change reader available'}). A build is accepted only when its real changes can be checked against the write set`, 409)
      }
      const reported = Array.isArray(payload.changed_files) ? payload.changed_files.map(file => String(file ?? '')) : (task.coding?.files ?? []).map(file => String(file?.path ?? ''))
      const outside = [...new Set(writeSetViolations(v8.write_set, [...actual.files, ...reported]))]
      if (outside.length > 0) throw new GatewayError('write_set_violation', `Changed files outside the allowed write set (${v8.write_set.join(', ')}): ${outside.slice(0, 5).join(', ')}${outside.length > 5 ? ', …' : ''}`, 422)
    }
    // A new head commit voids every earlier review, security verdict, CI result and TEST deployment: each was bound to a different SHA.
    invalidateOnHeadMove(v8, sha)
    v8.head_commit_sha = sha
    v8.evidence_ref = String(payload.evidence_ref).slice(0, 400)
    v8.dod_gate = { status: 'Passed', ref: v8.dod_gate.ref }
    v8.run_state = 'Succeeded'
    v8.run_id = ''
    v8.ci = { ...v8.ci, status: '', e2e_passed: false, head_commit_sha: '' }
    v8.current_job_id = ''
    v8.current_job_id = (resolveJob(config.v8, { ...task, status: 'review', v8: { ...v8, current_job_id: '' } }, config.domains)?.id) ?? 'JOB-CODE-REVIEW'
    moveTo(task, 'review', now, by, `build.submitted @ ${sha.slice(0, 10)} (${v8.evidence_ref})`)
    return { effects: [] }
  },

  'review.verdict'({ task, config, payload, now, by }) {
    requireColumn(task, ['review'], 'review.verdict')
    notBlocked(task)
    requireLease(task, payload.run_id)
    const v8 = v8Of(task)
    const { job, profile } = requireAgentIdentity(config, task, payload)
    const reviewer = String(payload.reviewer_agent ?? payload.agent_id ?? profile?.id ?? '')
    if (reviewer === '' || reviewer === v8.builder_agent) throw new GatewayError('self_review', 'A builder can never review its own card', 403)
    const reviewerProfile = config.v8.agents.find(entry => entry.id === reviewer)
    const builderProfile = config.v8.agents.find(entry => entry.id === v8.builder_agent)
    const separation = separationProblem(builderProfile, reviewerProfile)
    if (separation !== '') throw new GatewayError('self_review', `Reviews must be cross-agent and cross-family: ${separation}`, 403)
    requireVerifiedReviewer(reviewerProfile, reviewer)
    const sha = requireSha(payload.head_commit_sha)
    if (!sameCommit(sha, v8.head_commit_sha)) throw new GatewayError('stale_sha', `Verdict is bound to ${sha.slice(0, 10)} but the card's head is ${v8.head_commit_sha.slice(0, 10)}; the verdict is void`, 409)
    const verdict = String(payload.verdict).toUpperCase()
    if (!['PASS', 'REVISE'].includes(verdict)) throw new GatewayError('bad_verdict', 'verdict must be PASS or REVISE', 422)
    const fixes = (Array.isArray(payload.fixes) ? payload.fixes : []).slice(0, 30).map(fix => ({ loc: String(fix?.loc ?? '').slice(0, 160), msg: String(fix?.msg ?? '').slice(0, 400) })).filter(fix => fix.msg !== '')
    if (verdict === 'REVISE' && fixes.length === 0) throw new GatewayError('no_fixes', 'A REVISE verdict needs a numbered list of fixes', 422)
    v8.review = { verdict, head_commit_sha: sha, run_id: String(payload.run_id), reviewer_agent: reviewer, at: now, fixes, voided: false }
    v8.review_owner = v8.review_owner || reviewer
    v8.reviewed_by = reviewer
    v8.run_state = verdict === 'PASS' ? 'Succeeded' : 'Failed'
    if (verdict === 'PASS') {
      v8.run_id = ''
      // Legacy gate bookkeeping: a cross-family PASS is the code review.
      if (task.coding !== null && typeof task.coding === 'object') task.coding.review = { ...(task.coding.review ?? {}), status: 'approved', by: reviewer, at: now, note: `PASS @ ${sha.slice(0, 10)}` }
      const owed = securityPending(task, config) ? securityReason(task, config) : ''
      if (owed !== '') {
        // A flagged Slow Lane card owes a security / HIPAA review of THIS commit before it may go to testing and the Human Gate.
        // It stays in Pending Review; the scheduler dispatches JOB-SEC-HIPAA next (fresh, cross-family, memory off).
        return { effects: [...routeToSecurity(task, now, by, owed), { type: 'github_status', card: task.id, sha, state: 'success', context: 'studio/review', description: `Cross-family review PASS (${reviewer})` }, { type: 'github_status', card: task.id, sha, state: 'pending', context: 'studio/security', description: 'Security / HIPAA review pending' }] }
      }
      v8.current_job_id = 'JOB-ACCEPTANCE'
      moveTo(task, 'test', now, by, `review.verdict PASS @ ${sha.slice(0, 10)} by ${reviewer}`)
      return { effects: [{ type: 'github_status', card: task.id, sha, state: 'success', context: 'studio/review', description: `Cross-family review PASS (${reviewer})` }] }
    }
    const failed = failCard(task, { now, by, reason: `Review REVISE: ${fixes.map(fix => fix.msg).join('; ')}`.slice(0, 300), runId: String(payload.run_id), fixes, config, to: 'dev' })
    return { effects: [{ type: 'github_status', card: task.id, sha, state: 'failure', context: 'studio/review', description: `Review REVISE (${reviewer})` }, { type: 'github_comment', card: task.id, body: `/revise @ ${sha.slice(0, 10)}\n${fixes.map((fix, index) => `${index + 1}. ${fix.loc ? `${fix.loc}: ` : ''}${fix.msg}`).join('\n')}` }, ...failed.effects] }
  },

  'security.verdict'({ task, config, payload, now, by }) {
    requireColumn(task, ['review'], 'security.verdict')
    notBlocked(task)
    const v8 = v8Of(task)
    if (v8.current_job_id !== JOB_SECURITY) throw new GatewayError('wrong_job', `${task.code || task.id} is not with ${JOB_SECURITY}`, 409)
    requireLease(task, payload.run_id)
    const { profile } = requireAgentIdentity(config, task, payload)
    const reviewer = String(payload.reviewer_agent ?? payload.agent_id ?? profile?.id ?? '')
    const reviewerProfile = config.v8.agents.find(entry => entry.id === reviewer)
    const builderProfile = config.v8.agents.find(entry => entry.id === v8.builder_agent)
    const separation = reviewer === '' ? 'no reviewer was named' : separationProblem(builderProfile, reviewerProfile)
    if (separation !== '') throw new GatewayError('self_review', `The security reviewer must be a different agent and model family than the builder: ${separation}`, 403)
    requireVerifiedReviewer(reviewerProfile, reviewer)
    const sha = requireSha(payload.head_commit_sha)
    if (!sameCommit(sha, v8.head_commit_sha)) throw new GatewayError('stale_sha', `Security verdict is bound to ${sha.slice(0, 10)} but the card's head is ${v8.head_commit_sha.slice(0, 10)}; the verdict is void`, 409)
    // The security review judges code that already passed code review; a voided or missing code-review PASS means the card must go back first.
    if (v8.review === null || v8.review.verdict !== 'PASS' || !evidenceCurrent(v8.review, sha)) {
      throw new GatewayError('review_not_passed', 'The security review runs after a valid code-review PASS on this commit', 409)
    }
    const verdict = String(payload.verdict).toUpperCase()
    if (!['PASS', 'REVISE'].includes(verdict)) throw new GatewayError('bad_verdict', 'verdict must be PASS or REVISE', 422)
    const fixes = (Array.isArray(payload.fixes) ? payload.fixes : []).slice(0, 30).map(fix => ({ loc: String(fix?.loc ?? '').slice(0, 160), msg: String(fix?.msg ?? '').slice(0, 400) })).filter(fix => fix.msg !== '')
    if (verdict === 'REVISE' && fixes.length === 0) throw new GatewayError('no_fixes', 'A REVISE verdict needs a numbered list of security findings', 422)
    v8.security = { verdict, head_commit_sha: sha, run_id: String(payload.run_id), reviewer_agent: reviewer, at: now, fixes, voided: false }
    v8.run_state = verdict === 'PASS' ? 'Succeeded' : 'Failed'
    if (verdict === 'PASS') {
      v8.run_id = ''
      v8.current_job_id = 'JOB-ACCEPTANCE'
      moveTo(task, 'test', now, by, `security.verdict PASS @ ${sha.slice(0, 10)} by ${reviewer}`)
      return { effects: [{ type: 'github_status', card: task.id, sha, state: 'success', context: 'studio/security', description: `Security / HIPAA review PASS (${reviewer})` }] }
    }
    // A security REVISE is a failure like any other: it counts against the circuit breaker and goes back to the builder.
    const failed = failCard(task, { now, by, reason: `Security REVISE: ${fixes.map(fix => fix.msg).join('; ')}`.slice(0, 300), runId: String(payload.run_id), fixes, config, to: 'dev' })
    return { effects: [{ type: 'github_status', card: task.id, sha, state: 'failure', context: 'studio/security', description: `Security / HIPAA REVISE (${reviewer})` }, { type: 'github_comment', card: task.id, body: `/revise (security) @ ${sha.slice(0, 10)}\n${fixes.map((fix, index) => `${index + 1}. ${fix.loc ? `${fix.loc}: ` : ''}${fix.msg}`).join('\n')}` }, ...failed.effects] }
  },

  'ci.e2e_result'({ task, config, payload, now, by, ctx }) {
    requireColumn(task, ['test'], 'ci.e2e_result')
    notBlocked(task)
    const v8 = v8Of(task)
    const sha = requireSha(payload.head_commit_sha)
    requireVerifiedHead(task, sha, 'CI result')
    // Never reach the Human Gate with a security review still owed (the flag may have been added after code review).
    if (securityPending(task, config)) {
      v8.ci = { ...v8.ci, status: '', e2e_passed: false, head_commit_sha: '' }
      return { effects: routeToSecurityFromTest(task, now, by, securityReason(task, config)) }
    }
    const status = String(payload.ci_status).toLowerCase()
    const green = status === 'green' || status === 'success'
    const casesFailed = ctx?.casesFailed?.(task) ?? 0
    v8.ci = {
      status: green ? 'green' : String(payload.ci_status).slice(0, 20),
      url: String(payload.ci_run_url ?? payload.ci_url ?? '').slice(0, 400),
      test_deploy_url: '',
      e2e_report_uri: String(payload.e2e_report_uri ?? '').slice(0, 400),
      e2e_passed: payload.e2e_passed === true && casesFailed === 0,
      head_commit_sha: sha,
      at: now,
    }
    if (!(green && payload.e2e_passed === true && casesFailed === 0)) {
      const reason = !green ? `CI is ${v8.ci.status || 'not green'}` : casesFailed > 0 ? `${casesFailed} executable test case(s) failed` : 'Test-environment E2E suite failed'
      const failed = failCard(task, { now, by, reason, config, to: 'dev' })
      return { effects: [{ type: 'github_status', card: task.id, sha, state: 'failure', context: 'studio/e2e', description: reason.slice(0, 120) }, ...failed.effects] }
    }
    // CI green + Test-Env E2E green on the verified head commit. Only now may the card be deployed to TEST.
    v8.run_state = 'Succeeded'
    const reported = String(payload.test_deploy_url ?? '').trim()
    if (reported !== '') return completeDeploy(task, { url: reported, sha, now, by, via: 'ci' })
    if (ctx?.deployConfigured?.(task) === true) {
      v8.deploy = { state: 'requested', at: now, url: '', sha, error: '' }
      note(task, now, by, `ci.e2e_result green @ ${sha.slice(0, 10)}: requesting TEST deployment (TEST only; never production)`)
      return { effects: [{ type: 'github_status', card: task.id, sha, state: 'success', context: 'studio/e2e', description: 'CI + Test-Env E2E passed' }, { type: 'test_deploy', card: task.id, sha }] }
    }
    task.blocked = { at: now, by: 'System', reason: 'CI and E2E passed, but no TEST deployment is configured (GitHub → TEST deploy) and CI reported no test_deploy_url.', until: 'human-decision' }
    task.blockedReason = task.blocked.reason
    note(task, now, by, 'ci.e2e_result green but TEST deployment is not configured: Blocked')
    return { effects: [{ type: 'alert', kind: 'blocked', card: task.id, detail: task.blocked.reason, level: 'critical' }] }
  },

  'test.deployed'({ task, config, payload, now, by }) {
    requireColumn(task, ['test'], 'test.deployed')
    notBlocked(task)
    const v8 = v8Of(task)
    const sha = requireSha(payload.head_commit_sha)
    requireVerifiedHead(task, sha, 'TEST deploy result')
    if (securityPending(task, config)) throw new GatewayError('security_not_passed', 'This card owes a security / HIPAA review of this commit before it can reach the Human Gate', 409)
    if (v8.ci.e2e_passed !== true || v8.ci.status !== 'green' || v8.ci.head_commit_sha !== sha) {
      throw new GatewayError('e2e_not_green', 'A TEST deployment result is only accepted after CI + Test-Env E2E passed on this exact commit', 409)
    }
    // TEST only. A payload that names any other environment is refused outright.
    const environment = String(payload.environment ?? 'test').toLowerCase()
    if (environment !== 'test') throw new GatewayError('not_test_env', `Only the TEST environment may be deployed automatically (got "${environment}"). Production is always a manual human step.`, 403)
    if (payload.deploy_ok !== true) {
      const reason = String(payload.error ?? payload.blocker_note ?? 'TEST deployment failed').slice(0, 300)
      v8.deploy = { state: 'failed', at: now, url: '', sha, error: reason }
      task.blocked = { at: now, by: 'System', reason: `TEST deployment failed (rolled back): ${reason}`, until: 'human-decision' }
      task.blockedReason = task.blocked.reason
      v8.evidence_ref = [v8.evidence_ref, `incident: ${reason}`].filter(Boolean).join(' | ').slice(0, 400)
      note(task, now, by, `test.deployed failed: ${reason}`)
      return { effects: [{ type: 'alert', kind: 'blocked', card: task.id, detail: task.blocked.reason, level: 'critical' }] }
    }
    return completeDeploy(task, { url: String(payload.test_deploy_url ?? '').trim(), sha, now, by, via: 'deploy' })
  },

  'escalate.delivery_mgr'({ task, payload, now, by, config }) {
    const v8 = v8Of(task)
    v8.retry_count = Math.max(v8.retry_count, Number(payload.retry_count) || 0)
    v8.prior_run_ids = [...new Set([...v8.prior_run_ids, ...(Array.isArray(payload.prior_run_ids) ? payload.prior_run_ids.map(String) : [])])].slice(-10)
    if (Array.isArray(payload.failure_reasons)) v8.failure_reasons = [...v8.failure_reasons, ...payload.failure_reasons.map(item => String(item).slice(0, 300))].slice(-10)
    v8.current_job_id = JOB_DELIVERY_MGR
    v8.run_state = 'Idle'
    v8.run_id = ''
    if (config.v8.jobs.find(job => job.id === JOB_DELIVERY_MGR) === undefined) throw new GatewayError('no_job', `${JOB_DELIVERY_MGR} is not configured`, 409)
    moveTo(task, 'design', now, by, `escalate.delivery_mgr (retry_count ${v8.retry_count})`)
    return { effects: [{ type: 'alert', kind: 'circuit_breaker', card: task.id, detail: `Escalated to ${JOB_DELIVERY_MGR} (retry_count ${v8.retry_count})`, level: 'info' }] }
  },

  'delivery.resolved'({ task, config, payload, now, by, state }) {
    const v8 = v8Of(task)
    if (v8.current_job_id !== JOB_DELIVERY_MGR) throw new GatewayError('wrong_job', `${task.code || task.id} is not with ${JOB_DELIVERY_MGR}`, 409)
    requireLease(task, payload.run_id, { allowIdle: true })
    requireAgentIdentity(config, task, payload)
    const action = String(payload.action)
    if (action === 'rewrite_brief') {
      const criteria = sanitizeAcceptanceCriteria(payload.acceptance_criteria)
      const goal = String(payload.card_goal ?? v8.card_goal).trim()
      if (goal === '' || (criteria.length === 0 && v8.acceptance_criteria.length === 0)) throw new GatewayError('incomplete_brief', 'rewrite_brief needs a card_goal and acceptance_criteria', 422)
      v8.card_goal = goal.slice(0, 600)
      if (criteria.length > 0) v8.acceptance_criteria = criteria
      if (payload.boundaries !== undefined) v8.boundaries = sanitizeBoundaries(payload.boundaries)
      if (payload.context_index_ref !== undefined) v8.context_index_ref = String(payload.context_index_ref).slice(0, 300)
      // Back through pre-flight: the brief changed, so the SHA-256 lock must be recomputed before anyone builds.
      v8.card_sha256 = ''
      v8.current_job_id = ''
      v8.run_state = 'Idle'
      v8.run_id = ''
      // The budget is NOT reset: one more attempt remains, then the breaker trips for a human.
      task.dispatch = null
      task.updatedAt = now
      note(task, now, by, 'delivery.resolved: brief rewritten; re-queued to Pending Design (Ready) for pre-flight')
      comment(task, now, by, `Brief rewritten by the Delivery Manager.\nGoal: ${v8.card_goal}\n${v8.acceptance_criteria.map((item, index) => `${index + 1}) ${item.text}`).join('\n')}`)
      return { effects: [] }
    }
    if (action === 'split_card') {
      const children = (Array.isArray(payload.children) ? payload.children : []).slice(0, 5)
      if (children.length < 2) throw new GatewayError('bad_split', 'split_card needs 2-5 children', 422)
      for (const child of children) {
        if (String(child?.title ?? '').trim() === '' || String(child?.card_goal ?? '').trim() === '' || sanitizeAcceptanceCriteria(child?.acceptance_criteria).length === 0) {
          throw new GatewayError('bad_split', 'Every child needs a title, a card_goal and acceptance_criteria', 422)
        }
      }
      task.blocked = { at: now, by: 'System', reason: `Split into ${children.length} sub-cards by the Delivery Manager; waiting for them to finish`, until: 'sub-cards-done' }
      task.blockedReason = task.blocked.reason
      v8.run_state = 'Idle'
      v8.run_id = ''
      task.updatedAt = now
      note(task, now, by, `delivery.resolved: split into ${children.length} sub-cards`)
      return { effects: [{ type: 'create_children', parent: task.id, children: children.map(child => ({
        title: String(child.title).slice(0, 200),
        v8: { card_goal: child.card_goal, acceptance_criteria: child.acceptance_criteria, boundaries: child.boundaries ?? v8.boundaries, context_index_ref: child.context_index_ref ?? v8.context_index_ref, context_tags: v8.context_tags },
      })) }] }
    }
    if (action === 'needs_human') {
      const reason = String(payload.reason ?? '').trim()
      if (reason === '') throw new GatewayError('no_reason', 'needs_human requires the missing decision or credential in `reason`', 422)
      task.blocked = { at: now, by: 'System', reason: reason.slice(0, 500), until: 'human-decision' }
      task.blockedReason = task.blocked.reason
      task.updatedAt = now
      note(task, now, by, `delivery.resolved: needs a human (${reason.slice(0, 100)})`)
      return { effects: [{ type: 'alert', kind: 'escalation', card: task.id, detail: `Delivery Manager needs a human decision: ${reason}`, level: 'critical' }] }
    }
    throw new GatewayError('bad_action', 'action must be rewrite_brief | split_card | needs_human', 422)
  },

  'human.release_approved'({ task, payload, now, by, ctx }) {
    requireColumn(task, ['accept'], 'human.release_approved')
    notBlocked(task)
    const v8 = v8Of(task)
    if (v8.ci.e2e_passed !== true || v8.ci.status !== 'green') throw new GatewayError('e2e_not_green', 'The Human Gate opens only after CI + TEST E2E passed', 409)
    if (String(payload.reviewed_by).trim() === '') throw new GatewayError('no_reviewer', 'reviewed_by is required', 422)
    if (ctx?.humanName !== undefined && ctx.humanName !== '' && String(payload.reviewed_by) !== ctx.humanName) {
      throw new GatewayError('reviewer_mismatch', 'reviewed_by must be the authenticated human', 403)
    }
    const merge = String(payload.merge_commit_sha ?? '')
    if (merge !== '') requireSha(merge, 'merge_commit_sha')
    v8.reviewed_by = String(payload.reviewed_by).slice(0, 80)
    v8.approval = { reviewed_by: v8.reviewed_by, note: String(payload.approval_note ?? '').slice(0, 400), merge_commit_sha: merge, at: now }
    v8.run_state = 'Succeeded'
    task.signoff = { by: v8.reviewed_by, at: now, note: v8.approval.note || 'Verified on TEST', actorKind: 'human' }
    moveTo(task, 'done', now, v8.reviewed_by, `human.release_approved${v8.approval.merge_commit_sha ? ` (merge ${v8.approval.merge_commit_sha.slice(0, 10)})` : ''}`)
    return { effects: [] }
  },

  'human.rejected'({ task, payload, now, config }) {
    requireColumn(task, ['accept'], 'human.rejected')
    const v8 = v8Of(task)
    v8.revision_count += 1
    v8.run_state = 'Idle'
    v8.run_id = ''
    if (v8.review !== null) v8.review = { ...v8.review, voided: true }
    v8.ci = { ...v8.ci, status: '', e2e_passed: false }
    v8.current_job_id = resolveJob(config.v8, { ...task, status: 'dev', v8: { ...v8, current_job_id: '' } }, config.domains)?.id ?? 'JOB-CODE-API'
    comment(task, now, String(payload.reviewed_by), `Rejected on TEST:\n${String(payload.feedback).slice(0, 2000)}`)
    moveTo(task, 'dev', now, String(payload.reviewed_by), 'human.rejected: feedback posted, back to Build / Draft')
    return { effects: [] }
  },

  'run.heartbeat_or_fail'({ task, config, payload, now, by }) {
    notBlocked(task)
    const v8 = v8Of(task)
    requireLease(task, payload.run_id)
    const state = String(payload.run_state)
    if (!['Running', 'Succeeded', 'Failed'].includes(state)) throw new GatewayError('bad_run_state', 'run_state must be Running | Succeeded | Failed', 422)
    if (state !== 'Failed') {
      v8.run_state = state
      return { effects: [] }
    }
    const reason = String(payload.blocker_note ?? payload.error_code ?? 'run failed').slice(0, 300)
    const failed = failCard(task, { now, by, reason, runId: String(payload.run_id), config })
    return { effects: failed.effects }
  },

  'card.cancelled'({ task, payload, now, by }) {
    const v8 = v8Of(task)
    if (task.status === 'done') throw new GatewayError('already_done', 'A Done card cannot be cancelled', 409)
    v8.cancelled = { at: now, by, reason: String(payload.reason).slice(0, 300) }
    v8.run_state = 'Idle'
    v8.run_id = ''
    task.dispatch = null
    task.updatedAt = now
    note(task, now, by, `card.cancelled: ${String(payload.reason).slice(0, 200)} (evidence preserved; cards are never deleted)`)
    return { effects: [] }
  },
}

/* ── Public entry point ───────────────────────────────────────────────────── */

/**
 * Validate and apply one event to a state DRAFT.
 *
 * @param {object} state   store draft (inside store.mutate)
 * @param {{name:string,payload:object,source:string,actor?:string,rawBytes?:number}} event
 * @param {{now?:number, ctx?:object}} options
 *        ctx.casesFailed(task) → count of failed executable cases; ctx.humanName → authenticated human
 */
export function applyEvent(state, event, options = {}) {
  const now = options.now ?? Date.now()
  const spec = validateEnvelope(event.name, event.payload, event.rawBytes ?? null)
  if (!SOURCES.includes(event.source) || !spec.sources.includes(event.source)) {
    throw new GatewayError('source_not_allowed', `${event.name} may only be emitted by: ${spec.sources.join(', ')} (got ${event.source})`, 403)
  }
  const config = state.config
  if (config.v8 === undefined) throw new GatewayError('v8_disabled', 'config.v8 is missing', 500)
  const task = findCard(state, event.payload.card_id)
  syncLegacyFields(v8Of(task) && task)
  const v8 = v8Of(task)
  // Idempotency: the same event (name + run + commit, or an explicit event_id) applies once.
  const key = String(event.payload.event_id ?? `${event.name}:${event.payload.run_id ?? ''}:${event.payload.head_commit_sha ?? ''}:${event.payload.verdict ?? ''}:${event.payload.run_state ?? ''}`)
  if (event.payload.event_id !== undefined || (event.payload.run_id !== undefined && event.payload.run_id !== '' && event.name !== 'run.heartbeat_or_fail')) {
    if (v8.applied_events.includes(key)) return { task, effects: [], duplicate: true }
  }
  const by = event.actor || (event.source === 'agent' ? String(event.payload.agent_id ?? event.payload.reviewer_agent ?? 'agent') : event.source === 'human' ? String(event.payload.reviewed_by ?? 'User') : 'System')
  const result = handlers[event.name]({ task, state, config, payload: event.payload, now, by, source: event.source, ctx: options.ctx ?? {} })
  v8.applied_events = [...v8.applied_events, key].slice(-50)
  task.updatedAt = now
  return { task, effects: result.effects ?? [], duplicate: false, column: task.status, name: event.name, id: spec.ids }
}

/**
 * Track the PR's head commit (control-plane internal, called by GitHub sync and the GitHub webhook).
 * A review pass or CI result is bound to ONE commit: when the head moves, both are void. A card that
 * had already passed review (Pending Testing / Waiting for Human) goes back to Pending Review so the new code is
 * re-judged by a fresh cross-family reviewer. Returns true when the head actually changed.
 */
export function applyHeadUpdate(task, sha, now = Date.now(), by = 'GitHub') {
  const v8 = v8Of(task)
  const next = typeof sha === 'string' ? sha : ''
  if (next === '') return false
  // A head that is not a full lowercase 40-hex SHA is NEVER recorded: it could not bind any evidence. Say so on the card instead of guessing.
  const problem = shaProblem(next, 'head commit')
  if (problem !== '') {
    note(task, now, by, `ignored head update: ${problem}`)
    return false
  }
  if (v8.head_commit_sha === next) return false
  const previous = v8.head_commit_sha
  v8.head_commit_sha = next
  if (previous === '') return true // first sighting: nothing was bound to an older commit
  const hadPass = v8.review !== null && v8.review.verdict === 'PASS' && v8.review.voided !== true
  const voided = invalidateOnHeadMove(v8, next)
  // A card waiting for its security review goes back to the code review first: the new commit has not been reviewed at all.
  if (task.status === 'review' && v8.current_job_id === JOB_SECURITY) { v8.current_job_id = ''; v8.run_state = 'Idle'; v8.run_id = ''; task.dispatch = null }
  const detail = voided.length > 0 ? `; voided: ${voided.join(', ')}` : ''
  if (hadPass && ['test', 'accept'].includes(task.status)) {
    v8.current_job_id = ''
    v8.run_state = 'Idle'
    v8.run_id = ''
    moveTo(task, 'review', now, by, `head commit changed ${previous.slice(0, 10)} → ${next.slice(0, 10)}: review pass and CI result are void, re-review required${detail}`)
  } else {
    note(task, now, by, `head commit changed ${previous.slice(0, 10)} → ${next.slice(0, 10)}${detail}`)
  }
  task.updatedAt = now
  return true
}

/**
 * Guard for the legacy move path (a human dragging a card in the panel / calling /task/update).
 * The single Human Gate must stay behind GitHub CI + Test-Env E2E: neither a drag nor an agent can open it, and
 * Done is reachable only from Pending Acceptance after E2E passed. A human may still force a move by giving an
 * explicit override reason (recorded on the card); agents have no such path (the tool layer blocks them).
 * Returns '' when the move is fine, otherwise the reason.
 */
export function humanMoveBlockers(config, task, target) {
  // No override argument and no enforceEvents switch: see workflow-engine.humanMoveRefusal. The ONLY thing the project's template changes is which evidence a move into review needs (P03A G4).
  return humanMoveRefusal(task, target, { evidence: reviewEvidenceKind(projectOfTask(config, task)) })
}

/** Convenience for the dispatcher: mint a run id. */
export function newRunId() {
  return `run-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

export { columnForV8, securityPassed }
