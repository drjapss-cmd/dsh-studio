// v8 card model: the extra fields every card carries (task.v8), the Stage/Status projection,
// Job resolution, reviewer pairing, model fallback, pre-flight checks and the 34-column board row.
//
// Pure functions only. The control plane (v8-events.js) and the dispatcher call into this module;
// nothing here writes to the store.

import { createHash } from 'node:crypto'
import { findDomain } from './domains.js'
import {
  JOB_SECURITY, DEPENDENCY_TYPES, DOD_STATUSES, JOB_DELIVERY_MGR, RETRY_CAP, RUN_STATES, V8_DOMAINS, WORK_TYPES,
  isReviewJob, modelFamily, normalizeLane, v8PositionOf,
} from './v8-contract.js'

/** The 34 columns of "Agent Execution Board" in workbook order. */
export const V8_COLUMNS = [
  'Card ID', 'Parent Card ID', 'Work Type', 'Domain', 'Title', 'Priority', 'Initiative ID', 'Epic ID', 'Release ID',
  'Wave / Slice ID', 'Status', 'Stage', 'Current Job ID', 'Execution Lane', 'Run State', 'Owner / Assigned Agent',
  'Depends On IDs', 'Dependency Type', 'Related Links (Idea/PR/Doc)', 'Card Goal / Objective (Observable Outcome)',
  'Context Index Ref (Progressive Disclosure)', 'Context Tags', 'Deliverables', 'Boundaries (Always / Ask / Never)',
  'Acceptance Criteria (Pass/Fail)', 'DoD Checklist Ref / Gate', 'Run ID', 'Claimed At', 'Est. Duration (min)',
  'Blocker Note', 'Evidence Ref', 'Review Owner', 'Reviewed By', 'Revision Count',
]

const str = (value, max) => String(value ?? '').trim().slice(0, max)
const idList = (value, max = 20) => (Array.isArray(value) ? value : []).map(item => str(item, 60)).filter(Boolean).slice(0, max)

/** Acceptance Criteria are pass/fail statements. Strings are accepted and numbered. */
export function sanitizeAcceptanceCriteria(input) {
  const list = Array.isArray(input) ? input : (typeof input === 'string' && input.trim() !== '' ? input.split(/\n+/) : [])
  const out = []
  for (const [index, raw] of list.slice(0, 30).entries()) {
    const textValue = typeof raw === 'string' ? raw : raw?.text
    const text = str(String(textValue ?? '').replace(/^\s*\d+[).]\s*/, ''), 300)
    if (text === '') continue
    const result = ['pass', 'fail', 'pending'].includes(raw?.result) ? raw.result : 'pending'
    out.push({ id: str(raw?.id, 30) || `ac${index + 1}`, text, result })
  }
  return out
}

/** Boundaries: the Always / Ask / Never triple. A "Always: x. Ask: y. Never: z." string is parsed. */
export function sanitizeBoundaries(input) {
  const empty = { always: '', ask: '', never: '' }
  if (typeof input === 'string') {
    const out = { ...empty }
    for (const key of ['always', 'ask', 'never']) {
      const match = new RegExp(`${key}\\s*:\\s*(.*?)(?=\\b(?:always|ask|never)\\s*:|$)`, 'is').exec(input)
      if (match !== null) out[key] = str(match[1].replace(/[.\s]+$/, ''), 300)
    }
    return out
  }
  if (input === null || typeof input !== 'object') return empty
  return { always: str(input.always, 300), ask: str(input.ask, 300), never: str(input.never, 300) }
}

/** `dod_gate` is the BOARD-level Definition-of-Done status. It is not the Acceptance Criteria. */
export function sanitizeDodGate(input) {
  const status = DOD_STATUSES.includes(input?.status) ? input.status : 'Not Checked'
  return { status, ref: str(input?.ref, 200) }
}

/* ── Allowed write set ─────────────────────────────────────────────────────── */

/**
 * The paths a builder may change for this card (globs: `*` within a segment, `**` across segments, `?` one character).
 * Relative to the repository root only; absolute paths, drive letters and `..` are refused. Accepts an array or a comma / newline list.
 */
export function sanitizeWriteSet(input) {
  const list = Array.isArray(input) ? input : (typeof input === 'string' ? input.split(/[\n,]+/) : [])
  const out = []
  for (const raw of list.slice(0, 60)) {
    const path = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').slice(0, 200)
    if (path === '' || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..') || /[\0]/.test(path)) continue
    if (!out.includes(path)) out.push(path)
  }
  return out.slice(0, 30)
}

function globToRegExp(glob) {
  let source = ''
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') { source += '.*'; i += 1; if (glob[i + 1] === '/') i += 1 } else source += '[^/]*'
    } else if (c === '?') source += '[^/]'
    else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

/** True when `file` is covered by one of the write-set patterns (a pattern without glob characters also covers everything under that directory). */
export function inWriteSet(file, writeSet) {
  const path = String(file ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
  return (writeSet ?? []).some(pattern => (/[*?]/.test(pattern) ? globToRegExp(pattern).test(path) : (path === pattern || path.startsWith(`${pattern.replace(/\/$/, '')}/`))))
}

/** Files that fall outside the write set ([] when the set is empty: no restriction). */
export function writeSetViolations(writeSet, files) {
  if (!Array.isArray(writeSet) || writeSet.length === 0) return []
  return (files ?? []).map(file => String(file ?? '').trim()).filter(file => file !== '' && !inWriteSet(file, writeSet))
}

/** Two write sets overlap when some pair of patterns could touch the same file (conservative: compares the literal prefix before the first glob). */
export function writeSetsOverlap(a, b) {
  const literal = pattern => pattern.split(/[*?]/)[0]
  return (a ?? []).some(left => (b ?? []).some(right => {
    const x = literal(left)
    const y = literal(right)
    return x.startsWith(y) || y.startsWith(x)
  }))
}

/** Fresh v8 block. Unknown / invalid input collapses to safe defaults. */
export function sanitizeV8Card(raw, task = {}) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const retry = Number(input.retry_count)
  const revision = Number(input.revision_count)
  const est = Number(input.est_duration_min)
  const cancelled = input.cancelled !== null && typeof input.cancelled === 'object'
    ? { at: Number(input.cancelled.at) || 0, by: str(input.cancelled.by, 60), reason: str(input.cancelled.reason, 300) }
    : null
  const ci = input.ci !== null && typeof input.ci === 'object' ? input.ci : {}
  const review = input.review !== null && typeof input.review === 'object' ? input.review : null
  return {
    // `parent_card_id` is the v8 name for task.parent; the board keeps both in sync (see syncLegacyFields).
    parent_card_id: str(input.parent_card_id ?? task.parent, 60),
    work_type: WORK_TYPES.includes(input.work_type) ? input.work_type : '',
    epic_id: str(input.epic_id, 60),
    initiative_id: str(input.initiative_id, 60),
    wave_id: str(input.wave_id, 60),
    current_job_id: str(input.current_job_id, 40).toUpperCase(),
    execution_lane: input.execution_lane === undefined ? '' : normalizeLane(input.execution_lane, ''),
    run_state: RUN_STATES.includes(input.run_state) ? input.run_state : 'Idle',
    run_id: str(input.run_id, 60),
    claimed_at: Number(input.claimed_at) || 0,
    est_duration_min: Number.isFinite(est) && est > 0 ? Math.min(Math.round(est), 10_000) : 0,
    card_goal: str(input.card_goal, 600),
    context_index_ref: str(input.context_index_ref, 300),
    write_set: sanitizeWriteSet(input.write_set),
    context_tags: (Array.isArray(input.context_tags) ? input.context_tags : (typeof input.context_tags === 'string' ? input.context_tags.split(',') : []))
      .map(tag => str(tag, 40)).filter(Boolean).slice(0, 20),
    boundaries: sanitizeBoundaries(input.boundaries),
    acceptance_criteria: sanitizeAcceptanceCriteria(input.acceptance_criteria),
    dod_gate: sanitizeDodGate(input.dod_gate),
    dependency_type: DEPENDENCY_TYPES.includes(input.dependency_type) ? input.dependency_type : '',
    related_links: idList(input.related_links, 20),
    evidence_ref: str(input.evidence_ref, 400),
    review_owner: str(input.review_owner, 80),
    reviewed_by: str(input.reviewed_by, 80),
    revision_count: Number.isInteger(revision) && revision >= 0 ? Math.min(revision, 99) : 0,
    // Circuit breaker counter. 0, 1, 2 are live; 3 means the budget is spent (RETRY_CAP).
    retry_count: Number.isInteger(retry) && retry >= 0 ? Math.min(retry, 99) : 0,
    risk: ['low', 'medium', 'high'].includes(input.risk) ? input.risk : 'low',
    head_commit_sha: str(input.head_commit_sha, 64),
    card_sha256: str(input.card_sha256, 64),
    builder_agent: str(input.builder_agent, 40),
    prior_run_ids: idList(input.prior_run_ids, 10),
    failure_reasons: (Array.isArray(input.failure_reasons) ? input.failure_reasons : []).map(item => str(item, 300)).filter(Boolean).slice(0, 10),
    // Latest reviewer verdict, bound to the exact commit it judged. A new head commit voids it.
    review: review === null ? null : {
      verdict: ['PASS', 'REVISE'].includes(review.verdict) ? review.verdict : 'REVISE',
      head_commit_sha: str(review.head_commit_sha, 64),
      run_id: str(review.run_id, 60),
      reviewer_agent: str(review.reviewer_agent, 40),
      at: Number(review.at) || 0,
      fixes: (Array.isArray(review.fixes) ? review.fixes : []).slice(0, 30).map(fix => ({ loc: str(fix?.loc, 160), msg: str(fix?.msg, 400) })),
      voided: review.voided === true,
    },
    // Conditional security / HIPAA verdict (JOB-SEC-HIPAA), bound to the commit it judged like the code review.
    security: input.security !== null && typeof input.security === 'object'
      ? {
          verdict: ['PASS', 'REVISE'].includes(input.security.verdict) ? input.security.verdict : 'REVISE',
          head_commit_sha: str(input.security.head_commit_sha, 64),
          run_id: str(input.security.run_id, 60),
          reviewer_agent: str(input.security.reviewer_agent, 40),
          at: Number(input.security.at) || 0,
          fixes: (Array.isArray(input.security.fixes) ? input.security.fixes : []).slice(0, 30).map(fix => ({ loc: str(fix?.loc, 160), msg: str(fix?.msg, 400) })),
          voided: input.security.voided === true,
        }
      : null,
    ci: {
      status: str(ci.status, 20),
      url: str(ci.url, 400),
      test_deploy_url: str(ci.test_deploy_url, 400),
      e2e_report_uri: str(ci.e2e_report_uri, 400),
      e2e_passed: ci.e2e_passed === true,
      head_commit_sha: str(ci.head_commit_sha, 64),
      at: Number(ci.at) || 0,
    },
    // Last human gate decision (Waiting for Human → Done).
    approval: input.approval !== null && typeof input.approval === 'object'
      ? { reviewed_by: str(input.approval.reviewed_by, 80), note: str(input.approval.note, 400), merge_commit_sha: str(input.approval.merge_commit_sha, 64), at: Number(input.approval.at) || 0 }
      : null,
    // TEST deployment (the only environment the control plane may deploy to).
    deploy: input.deploy !== null && typeof input.deploy === 'object'
      ? { state: ['requested', 'deployed', 'failed'].includes(input.deploy.state) ? input.deploy.state : 'requested', at: Number(input.deploy.at) || 0, url: str(input.deploy.url, 400), sha: str(input.deploy.sha, 64), error: str(input.deploy.error, 300) }
      : null,
    cancelled,
    // Idempotency: event ids already applied to this card (bounded).
    applied_events: idList(input.applied_events, 50),
  }
}

/**
 * Fields a caller may set through the normal card API (create / update). Everything else in task.v8 is owned
 * by the control plane (retry_count, run_state, run_id, head_commit_sha, review, ci, deploy, evidence_ref,
 * reviewed_by, revision_count, card_sha256, builder_agent...) and can only change through gateway events.
 */
export const V8_PATCH_KEYS = [
  'parent_card_id', 'work_type', 'epic_id', 'initiative_id', 'wave_id', 'current_job_id', 'execution_lane', 'card_goal',
  'context_index_ref', 'write_set', 'context_tags', 'boundaries', 'acceptance_criteria', 'dod_gate', 'dependency_type', 'related_links',
  'est_duration_min', 'review_owner', 'risk',
]

/** Brief-level fields a human or planner may set. Returns null when the input carries none. */
export function pickV8Fields(input) {
  if (input === null || typeof input !== 'object') return null
  const nested = input.v8 !== null && typeof input.v8 === 'object' ? input.v8 : {}
  const merged = { ...nested }
  for (const key of V8_PATCH_KEYS) if (input[key] !== undefined) merged[key] = input[key]
  const present = V8_PATCH_KEYS.filter(key => merged[key] !== undefined)
  if (present.length === 0) return null
  const clean = sanitizeV8Card(merged)
  return Object.fromEntries(present.map(key => [key, clean[key]]))
}

/** Keep v8's `parent_card_id` and the legacy `parent` field aligned. v8 wins when both are set. */
export function syncLegacyFields(task) {
  if (task.v8 === undefined || task.v8 === null) return task
  if (task.v8.parent_card_id !== '') task.parent = task.v8.parent_card_id
  else if (typeof task.parent === 'string' && task.parent !== '') task.v8.parent_card_id = task.parent
  return task
}

/* ── Job resolution ───────────────────────────────────────────────────────── */

function isMarketing(task) {
  return /marketing/i.test(String(task?.domain ?? '')) || task?.v8?.work_type === 'Marketing'
}

function looksFrontend(task) {
  const hay = `${task?.title ?? ''} ${(task?.tags ?? []).join(' ')} ${(task?.v8?.context_tags ?? []).join(' ')}`.toLowerCase()
  return /\b(ui|frontend|front-end|react|css|component|a11y|accessib)/.test(hay)
}

/**
 * Which Job a card should run next. An explicit current_job_id wins (that is how the circuit
 * breaker flips a card to JOB-DELIVERY-MGR); otherwise the column and domain pick one.
 */
export function defaultJobId(task) {
  const column = String(task?.status ?? 'clarify')
  const marketing = isMarketing(task)
  switch (column) {
    case 'clarify': return String(task?.v8?.card_goal ?? '') === '' ? 'JOB-INTAKE' : 'JOB-PLAN'
    case 'design': return 'JOB-PLAN'
    case 'dev_ready':
    case 'dev': return marketing ? 'JOB-MKTG-WRITE' : (looksFrontend(task) ? 'JOB-CODE-UI' : 'JOB-CODE-API')
    case 'review': return marketing ? 'JOB-MKTG-REVIEW' : 'JOB-CODE-REVIEW'
    case 'test': return 'JOB-ACCEPTANCE'
    case 'accept':
    case 'done': return 'JOB-DEPLOY'
    default: return 'JOB-PLAN'
  }
}

/** The Job a card's domain prefers for Build (Settings -> Domains -> default job), when that job is enabled. */
function domainBuildJob(v8Config, task, domains) {
  if (!['dev_ready', 'dev'].includes(String(task?.status ?? ''))) return ''
  const wanted = findDomain(domains, task?.domain)?.defaultJob ?? ''
  return wanted !== '' && (v8Config?.jobs ?? []).some(job => job.id === wanted && job.enabled !== false) ? wanted : ''
}

export function resolveJob(v8Config, task, domains = []) {
  const jobs = v8Config?.jobs ?? []
  const wanted = String(task?.v8?.current_job_id ?? '') || domainBuildJob(v8Config, task, domains) || defaultJobId(task)
  return jobs.find(job => job.id === wanted && job.enabled !== false)
    ?? jobs.find(job => job.id === defaultJobId(task) && job.enabled !== false)
    ?? null
}

export function resolveProfile(v8Config, job) {
  if (job === null || job === undefined) return null
  return (v8Config?.agents ?? []).find(agent => agent.id === job.agent && agent.enabled !== false) ?? null
}

/**
 * Cross-family review pairing: the reviewer must come from a different model family than the
 * builder, and may never be the builder itself. Returns { profile } or { error }.
 */
export function pickReviewerProfile(v8Config, job, builderProfileId) {
  const agents = (v8Config?.agents ?? []).filter(agent => agent.enabled !== false)
  const builder = agents.find(agent => agent.id === builderProfileId)
  const builderFamily = builder?.family ?? ''
  const preferred = agents.find(agent => agent.id === job.agent)
  const pool = [preferred, ...agents.filter(agent => agent.role === 'reviewer' && agent.jobs.includes(job.id))]
    .filter(Boolean)
  for (const candidate of pool) {
    if (candidate.id === builderProfileId) continue
    if (builderFamily !== '' && candidate.family === builderFamily) continue
    return { profile: candidate }
  }
  return { error: `no cross-family reviewer is available for ${job.id} (builder family: ${builderFamily || 'unknown'})` }
}

/**
 * Model for one run. Run 0 uses the primary model; after the first failure (retry_count >= 1) the
 * profile's fallback model takes over. `failedModel` lets a caller skip a model that just errored.
 */
export function modelForRun(profile, retryCount = 0, failedModel = '') {
  if (profile === null || profile === undefined) return null
  const wantFallback = retryCount >= 1 || (failedModel !== '' && failedModel === profile.primary)
  const model = wantFallback && profile.fallback !== '' ? profile.fallback : profile.primary
  return { gateway: profile.gateway, model, family: modelFamily(model), temperature: profile.temperature, usedFallback: model === profile.fallback && model !== profile.primary }
}

/* ── Circuit breaker ──────────────────────────────────────────────────────── */

/**
 * What happens when a run fails / a review rejects, as a pure function of the new retry_count.
 *   1 → switch to the fallback model and post /revise
 *   2 → flip Current Job to JOB-DELIVERY-MGR (rewrite the brief or split the card, humans stay out)
 *   ≥ cap → the budget is spent: Blocked + human alert
 */
export function breakerAction(retryCountAfterFailure, cap = RETRY_CAP) {
  const count = Number(retryCountAfterFailure) || 0
  if (count >= cap) return 'halt'
  if (count === 2) return 'delivery_manager'
  return 'fallback_revise'
}

/** A card may only start a run while its retry budget is not spent. */
export function mayStartRun(task, cap = RETRY_CAP) {
  return (Number(task?.v8?.retry_count) || 0) < cap
}

/* ── Pre-flight checks + SHA-256 card lock ───────────────────────────────── */

/** Lock covers what the builder is allowed to rely on: change any of it and the lock no longer matches. */
export function cardSha256(task) {
  const v8 = task?.v8 ?? {}
  const body = JSON.stringify({
    title: task?.title ?? '',
    card_goal: v8.card_goal ?? '',
    acceptance_criteria: (v8.acceptance_criteria ?? []).map(item => item.text),
    boundaries: v8.boundaries ?? {},
    context_index_ref: v8.context_index_ref ?? '',
    write_set: v8.write_set ?? [],
    parent_card_id: v8.parent_card_id ?? '',
  })
  return createHash('sha256').update(body).digest('hex')
}

/** Risk is deterministic: schema / auth / prod / secrets / migrations words in the brief → high. */
export function riskOf(task) {
  const v8 = task?.v8 ?? {}
  if (['low', 'medium', 'high'].includes(v8.risk) && v8.risk !== 'low') return v8.risk
  const hay = `${task?.title ?? ''} ${v8.card_goal ?? ''} ${(v8.context_tags ?? []).join(' ')} ${(task?.tags ?? []).join(' ')}`.toLowerCase()
  if (/\b(schema|migration|auth|oauth|password|secret|credential|production|prod\b|billing|payment|phi|hipaa|delete data)/.test(hay)) return 'high'
  return v8.risk ?? 'low'
}

/**
 * The five zero-LLM pre-flight checks: Structure, Size, Risk, Collision, Base git.
 * `siblings` = the other cards in the same project (for write-set collisions).
 */
export function preflight(task, { siblings = [], baseGitOk = true } = {}) {
  const v8 = task?.v8 ?? {}
  const checks = []
  const missing = []
  if (str(v8.card_goal, 10) === '') missing.push('card_goal')
  if ((v8.acceptance_criteria ?? []).length === 0) missing.push('acceptance_criteria')
  if (str(v8.boundaries?.never, 10) === '' && str(v8.boundaries?.always, 10) === '') missing.push('boundaries')
  checks.push({ id: 'structure', ok: missing.length === 0, detail: missing.length === 0 ? 'required brief fields present' : `missing: ${missing.join(', ')}` })

  const size = JSON.stringify({ g: v8.card_goal, a: v8.acceptance_criteria, b: v8.boundaries, t: task?.title }).length
  checks.push({ id: 'size', ok: size <= 8000 && (v8.acceptance_criteria ?? []).length <= 12, detail: `brief ${size} chars, ${(v8.acceptance_criteria ?? []).length} acceptance criteria` })

  const risk = riskOf(task)
  checks.push({ id: 'risk', ok: true, risk, detail: risk === 'high' ? 'high risk: design approval required before build' : `risk ${risk}` })

  const ref = str(v8.context_index_ref, 300)
  const mine = v8.write_set ?? []
  const collisions = siblings.filter(other => other.id !== task.id && other.status === 'dev' && ((ref !== '' && other.v8?.context_index_ref === ref) || (mine.length > 0 && writeSetsOverlap(mine, other.v8?.write_set ?? []))))
  checks.push({ id: 'collision', ok: collisions.length === 0, detail: collisions.length === 0 ? 'no other in-progress card shares this slice or write set' : `shares a context slice or write set with ${collisions.map(other => other.code || other.id).join(', ')}` })

  checks.push({ id: 'base_git', ok: baseGitOk === true, detail: baseGitOk === true ? 'base branch readable' : 'base branch not readable' })
  return { ok: checks.every(check => check.ok), risk, checks, sha256: cardSha256(task) }
}

/* ── Fast Lane vs Slow Lane routing ───────────────────────────────────────── */

export const FAST_LANE_CONTEXT_PCT = 0.25
export const SLOW_LANE_MIN_CRITERIA = 7
export const SLOW_LANE_MIN_MINUTES = 30

/**
 * Deterministic lane routing (no LLM). An explicit lane on the card always wins. Otherwise:
 *   Slow Lane (reasoning / E2E) when the card is high risk, a Feature or Research item, has a large brief
 *   (>= 7 acceptance criteria), a long estimate (>= 30 min) or sub-cards.
 *   Fast Lane (deterministic / cheap) for everything else: small, low-risk work.
 * The lane is stored on the card when pre-flight passes (or at import) and then drives three things:
 *   - the Design Gate: a Fast Lane, low-risk card never waits for design approval even when the gate is on;
 *   - the context budget: a Fast Lane run gets at most FAST_LANE_CONTEXT_PCT of the window;
 *   - what the board shows (lane column, importer preview).
 * Returns { lane, reason }.
 */
export function routeLane(task, { hasChildren = false } = {}) {
  const v8 = task?.v8 ?? {}
  const explicit = normalizeLane(v8.execution_lane, '')
  if (explicit !== '') return { lane: explicit, reason: 'set on the card' }
  const risk = riskOf(task)
  if (risk === 'high') return { lane: 'Slow Lane', reason: 'high risk (schema / auth / production / billing / PHI)' }
  const type = workTypeOf(task)
  if (type === 'Feature' || type === 'Research' || type === 'Epic' || type === 'Spike') return { lane: 'Slow Lane', reason: `${type.toLowerCase()} work needs reasoning and E2E` }
  if ((v8.acceptance_criteria ?? []).length >= SLOW_LANE_MIN_CRITERIA) return { lane: 'Slow Lane', reason: `large brief (${v8.acceptance_criteria.length} acceptance criteria)` }
  if ((Number(v8.est_duration_min) || 0) >= SLOW_LANE_MIN_MINUTES) return { lane: 'Slow Lane', reason: `long estimate (${v8.est_duration_min} min)` }
  if (hasChildren) return { lane: 'Slow Lane', reason: 'has sub-cards' }
  return { lane: 'Fast Lane', reason: 'small, low-risk work' }
}

/* ── Conditional security / HIPAA review ───────────────────────────────────── */

const SECURITY_FLAG = /(^|[^a-z0-9])(phi|hipaa|security|(database|db|schema)[ _-]?migrations?)([^a-z0-9]|$)/i

/**
 * Why a card needs the security review, or '' when it does not. Required for SLOW LANE cards only, and only when
 *   - the card's project is flagged `project_regulated`, or
 *   - the title, tags or context tags say PHI / HIPAA / security / database migration.
 * A Fast Lane card is never routed here (small, low-risk work); `config.v8.securityReview = false` turns the whole gate off.
 */
export function securityReason(task, config) {
  if (config?.v8?.securityReview === false) return ''
  if (routeLane(task).lane !== 'Slow Lane') return ''
  const project = (config?.projects ?? []).find(entry => entry.id === String(task?.project ?? ''))
  if (project?.project_regulated === true) return 'the project is regulated (project_regulated)'
  const haystack = [task?.title, ...(task?.tags ?? []), ...(task?.v8?.context_tags ?? [])].join(' ')
  const hit = SECURITY_FLAG.exec(haystack)
  return hit === null ? '' : `the card is flagged "${hit[2].toLowerCase()}"`
}

/** A security PASS that is still valid: for the card's current head commit and not voided. */
export function securityPassed(task) {
  const security = task?.v8?.security
  return security !== null && security !== undefined && security.verdict === 'PASS' && security.voided !== true
    && security.head_commit_sha !== '' && security.head_commit_sha === task.v8.head_commit_sha
}

/** True while a flagged card still owes a security PASS before it may reach the Human Gate. */
export function securityPending(task, config) {
  return securityReason(task, config) !== '' && !securityPassed(task)
}

/** A Fast Lane card that is not high risk is exempt from the Design Gate. */
export function exemptFromDesignGate(task) {
  return normalizeLane(task?.v8?.execution_lane, '') === 'Fast Lane' && riskOf(task) !== 'high'
}

/** The share of the context window a run may use: the Job's ceiling, tightened on the Fast Lane. */
export function laneContextPct(job, lane) {
  const ceiling = Number(job?.maxContextPct) || 0.5
  return normalizeLane(lane, '') === 'Fast Lane' ? Math.min(ceiling, FAST_LANE_CONTEXT_PCT) : ceiling
}

/* ── DoD ──────────────────────────────────────────────────────────────────── */

/** Effective DoD status: an explicit Passed/Failed wins; otherwise a fully ticked checklist reads as Passed. */
export function dodStatusOf(task) {
  const explicit = task?.v8?.dod_gate?.status
  if (explicit === 'Passed' || explicit === 'Failed') return explicit
  const list = Array.isArray(task?.checklist) ? task.checklist : []
  if (list.length > 0 && list.every(item => item.done === true)) return 'Passed'
  return 'Not Checked'
}

/* ── 34-column board row ─────────────────────────────────────────────────── */

const PRIORITY_LABEL = { urgent: 'P0', normal: 'P1', relaxed: 'P2' }

export function workTypeOf(task) {
  if (task?.v8?.work_type !== undefined && task.v8.work_type !== '') return task.v8.work_type
  const TYPE_WORK = { bug: 'Bug', epic: 'Epic', feature: 'Feature', story: 'Story', spike: 'Spike' }
  if (TYPE_WORK[task?.type] !== undefined) return TYPE_WORK[task.type]
  const nested = String(task?.parent ?? task?.v8?.parent_card_id ?? '') !== ''
  if (isMarketing(task)) return nested ? 'Subtask' : 'Task'
  if (nested) return 'Requirement / Subtask'
  return task?.type === 'requirement' ? 'Feature' : 'Task'
}

/** One card as a v8 board row. Keys are the workbook headers, so the row exports straight to CSV/XLSX. */
export function toV8Row(task, v8Config = null, domains = []) {
  const v8 = task.v8 ?? sanitizeV8Card(null, task)
  const position = v8PositionOf(task)
  const job = v8Config === null ? null : resolveJob(v8Config, task, domains)
  const jobId = v8.current_job_id || job?.id || defaultJobId(task)
  const lane = v8.execution_lane || job?.lane || 'Slow Lane'
  const boundaries = ['always', 'ask', 'never'].map(key => (v8.boundaries[key] === '' ? '' : `${key[0].toUpperCase()}${key.slice(1)}: ${v8.boundaries[key]}`)).filter(Boolean).join('. ')
  const deliverables = (task.artifacts ?? []).map(item => item.title).filter(Boolean).join('; ')
  const acceptance = v8.acceptance_criteria.map((item, index) => `${index + 1}) ${item.text}`).join('; ')
  const dod = dodStatusOf(task)
  return {
    'Card ID': task.code || task.id,
    'Parent Card ID': v8.parent_card_id || task.parent || '',
    'Work Type': workTypeOf(task),
    'Domain': V8_DOMAINS.find(name => name.toLowerCase() === String(task.domain ?? '').toLowerCase()) ?? (task.domain || 'Software'),
    'Title': task.title,
    'Priority': task.type === 'bug' && task.severity ? task.severity.toUpperCase() : (PRIORITY_LABEL[task.priority] ?? 'P1'),
    'Initiative ID': v8.initiative_id,
    'Epic ID': v8.epic_id,
    'Release ID': task.releaseId ?? '',
    'Wave / Slice ID': v8.wave_id,
    'Status': position.status,
    'Stage': position.stage,
    'Current Job ID': jobId,
    'Execution Lane': lane,
    'Run State': v8.run_state,
    'Owner / Assigned Agent': task.expert || task.owner || '',
    'Depends On IDs': (task.dependsOn ?? []).join(', '),
    'Dependency Type': v8.dependency_type,
    'Related Links (Idea/PR/Doc)': [...v8.related_links, task.gitlabIssue, task.githubPr?.url, ...(task.links ?? []).map(link => `${link.kind} ${link.target}`)].filter(Boolean).join(' | '),
    'Card Goal / Objective (Observable Outcome)': v8.card_goal,
    'Context Index Ref (Progressive Disclosure)': v8.context_index_ref,
    'Context Tags': v8.context_tags.join(','),
    'Deliverables': deliverables,
    'Boundaries (Always / Ask / Never)': boundaries,
    'Acceptance Criteria (Pass/Fail)': acceptance,
    'DoD Checklist Ref / Gate': v8.dod_gate.ref === '' ? dod : `${dod} (${v8.dod_gate.ref})`,
    'Run ID': v8.run_id,
    'Claimed At': v8.claimed_at > 0 ? new Date(v8.claimed_at).toISOString() : '',
    'Est. Duration (min)': v8.est_duration_min || '',
    'Blocker Note': v8.cancelled !== null ? (v8.cancelled.reason || 'Cancelled') : (task.blocked?.reason ?? task.blockedReason ?? ''),
    'Evidence Ref': v8.evidence_ref,
    'Review Owner': v8.review_owner,
    'Reviewed By': v8.reviewed_by,
    'Revision Count': v8.revision_count,
  }
}

/** Public view for the API/UI: the v8 block plus the derived position, job and lane. */
export function publicV8(task, v8Config = null, projects = [], domains = []) {
  const v8 = task.v8 ?? sanitizeV8Card(null, task)
  const position = v8PositionOf(task)
  const job = v8Config === null ? null : resolveJob(v8Config, task, domains)
  const profile = (() => {
    if (job === null) return null
    if (isReviewJob(job)) return pickReviewerProfile(v8Config, job, v8.builder_agent).profile ?? resolveProfile(v8Config, job)
    return resolveProfile(v8Config, job)
  })()
  const model = profile === null ? null : modelForRun(profile, v8.retry_count)
  return {
    ...v8,
    // HeyMogul names for the same relations (stored as type / parent / dependsOn / links).
    item_type_key: String(task.type ?? ''),
    parent_id: String(task.parent ?? v8.parent_card_id ?? ''),
    edges: (Array.isArray(task.dependsOn) ? task.dependsOn : []).map(blocker => ({ blocked_item_id: task.id, blocker_item_id: blocker })),
    work_type: workTypeOf(task),
    agent_id: profile?.id ?? '',
    model: model === null ? null : { gateway: model.gateway, current: model.model, primary: profile.primary, fallback: profile.fallback, usedFallback: model.usedFallback },
    stage: position.stage,
    v8_status: position.status,
    current_job_id: v8.current_job_id || job?.id || defaultJobId(task),
    execution_lane: v8.execution_lane || job?.lane || 'Slow Lane',
    dod_status: dodStatusOf(task),
    security_required: securityReason(task, v8Config === null ? {} : { v8: v8Config, projects }) !== '',
    security_passed: securityPassed(task),
    retry_budget_left: Math.max(0, RETRY_CAP - v8.retry_count),
    isolated: job === null ? false : (job.isolated === true || isReviewJob(job)),
  }
}

export { JOB_DELIVERY_MGR }
