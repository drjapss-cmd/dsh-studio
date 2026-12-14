// Execution policy (HeyMogul parity P02): risk, lane routing, required review handling, intake screening policy and the acceptance policy.
//
// PURE: no SQLite, HTTP, provider sessions, clock or random ids. Everything is a function of the card and the config it is given.
//
// The one rule that matters here: an EXPLICIT Fast Lane is a request for a cheap execution profile, never permission to skip handling the
// work requires. A card that is regulated / PHI / security / auth / database-migration / harness / high-risk is Slow Lane and owes the
// security review, whatever lane it asked for (explicit Fast Lane cannot suppress required handling, parity spec §10.1).

import { normalizeLane } from './v8-contract.js'

export const FAST_LANE_CONTEXT_PCT = 0.25
export const SLOW_LANE_MIN_CRITERIA = 7
export const SLOW_LANE_MIN_MINUTES = 30

/**
 * Automatic "System" acceptance is DISABLED for this demonstration (parity spec §10.4): Done is reached only through an explicit human release
 * approval after TEST. This is a constant, not a setting: no config value, event or route can turn it back on.
 */
export const AUTO_ACCEPT_ENABLED = false
export const autoAcceptAllowed = () => AUTO_ACCEPT_ENABLED

/* ── risk and required handling ───────────────────────────────────────────── */

const HIGH_RISK = /\b(schema|migration|auth|oauth|password|secret|credential|production|prod\b|billing|payment|phi|hipaa|delete data)/

/** Risk is deterministic: schema / auth / prod / secrets / migrations words in the brief → high. An explicit `low` never lowers it. */
export function riskOf(task) {
  const v8 = task?.v8 ?? {}
  if (['low', 'medium', 'high'].includes(v8.risk) && v8.risk !== 'low') return v8.risk
  const hay = `${task?.title ?? ''} ${v8.card_goal ?? ''} ${(v8.context_tags ?? []).join(' ')} ${(task?.tags ?? []).join(' ')}`.toLowerCase()
  if (HIGH_RISK.test(hay)) return 'high'
  return v8.risk ?? 'low'
}

/** Words that make a card owe the security / HIPAA review. Each maps to the reason shown to people. */
/* MANDATORY triggers (`always: true`) can never be switched off by anyone: a regulated project, PHI / HIPAA, authentication, database migration, the
   harness itself, and high risk. The ONLY optional trigger is the generic word "security": `config.v8.securityReview = false` relaxes that one and
   nothing else (owner decision 2026-12-13). */
const FLAGS = [
  { id: 'phi', re: /(^|[^a-z0-9])(phi|hipaa)([^a-z0-9]|$)/i, label: kind => `the card is flagged "${kind}"`, always: true },
  { id: 'security', re: /(^|[^a-z0-9])(security)([^a-z0-9]|$)/i, label: kind => `the card is flagged "${kind}"` },
  { id: 'migration', re: /(^|[^a-z0-9])((database|db|schema)[ _-]?migrations?)([^a-z0-9]|$)/i, label: kind => `the card is flagged "${kind}"`, always: true },
  { id: 'auth', re: /(^|[^a-z0-9])(auth|authn|authz|authentication|authorization|oauth|sso|login)([^a-z0-9]|$)/i, label: kind => `the card is flagged "${kind}"`, always: true },
  { id: 'harness', re: /(^|[^a-z0-9])(harness)([^a-z0-9]|$)/i, label: kind => `the card is flagged "${kind}"`, always: true },
]

/**
 * Everything that makes the work require extra handling, in a stable order. `always` (mandatory) triggers cannot be switched off by
 * `config.v8.securityReview = false`: that setting only relaxes the one optional trigger (generic "security" wording).
 * @returns {{ id: string, reason: string, always: boolean }[]}
 */
export function requiredHandling(task, config) {
  const out = []
  const project = (config?.projects ?? []).find(entry => entry.id === String(task?.project ?? ''))
  if (project?.project_regulated === true) out.push({ id: 'regulated', reason: 'the project is regulated (project_regulated)', always: true })
  const haystack = [task?.title, task?.v8?.card_goal, ...(task?.tags ?? []), ...(task?.v8?.context_tags ?? [])].join(' ')
  for (const flag of FLAGS) {
    const hit = flag.re.exec(haystack)
    if (hit === null) continue
    const word = (hit[2] ?? hit[1] ?? flag.id).toLowerCase().replace(/\s+/g, ' ')
    out.push({ id: flag.id, reason: flag.label(word), always: flag.always === true })
  }
  if (riskOf(task) === 'high') out.push({ id: 'high_risk', reason: 'the card is high risk (schema / auth / production / billing / PHI)', always: true })
  // The admin switch removes the OPTIONAL triggers (and only those) from the list, so lane routing and the review rule always agree.
  return config?.v8?.securityReview === false ? out.filter(trigger => trigger.always) : out
}

/* ── lane routing ─────────────────────────────────────────────────────────── */

function workKindOf(task) {
  const explicit = String(task?.v8?.work_type ?? '')
  if (explicit !== '') return explicit
  return { bug: 'Bug', epic: 'Epic', feature: 'Feature', story: 'Story', spike: 'Spike' }[String(task?.type ?? '')] ?? ''
}

/**
 * Deterministic lane routing (no LLM). Required handling forces the Slow Lane even over an EXPLICIT Fast Lane; otherwise an explicit lane wins.
 *   Slow Lane when the card needs required handling, is high risk, a Feature / Research / Epic / Spike item, has a large brief
 *   (>= 7 acceptance criteria), a long estimate (>= 30 min) or sub-cards. Fast Lane for everything else.
 * Returns { lane, reason, overridden } where `overridden` is true when an explicit Fast Lane was refused.
 */
export function routeLane(task, { hasChildren = false, config = null } = {}) {
  const v8 = task?.v8 ?? {}
  const explicit = normalizeLane(v8.execution_lane, '')
  const required = requiredHandling(task, config)
  if (required.length > 0) {
    return {
      lane: 'Slow Lane',
      reason: explicit === 'Fast Lane' ? `Fast Lane refused: ${required[0].reason}` : required[0].reason,
      overridden: explicit === 'Fast Lane',
    }
  }
  if (explicit !== '') return { lane: explicit, reason: 'set on the card', overridden: false }
  const kind = workKindOf(task)
  if (kind === 'Feature' || kind === 'Research' || kind === 'Epic' || kind === 'Spike') return { lane: 'Slow Lane', reason: `${kind.toLowerCase()} work needs reasoning and E2E`, overridden: false }
  if ((v8.acceptance_criteria ?? []).length >= SLOW_LANE_MIN_CRITERIA) return { lane: 'Slow Lane', reason: `large brief (${v8.acceptance_criteria.length} acceptance criteria)`, overridden: false }
  if ((Number(v8.est_duration_min) || 0) >= SLOW_LANE_MIN_MINUTES) return { lane: 'Slow Lane', reason: `long estimate (${v8.est_duration_min} min)`, overridden: false }
  if (hasChildren) return { lane: 'Slow Lane', reason: 'has sub-cards', overridden: false }
  return { lane: 'Fast Lane', reason: 'small, low-risk work', overridden: false }
}

/* ── conditional security / HIPAA review ───────────────────────────────────── */

/**
 * Why a card needs the security review, or '' when it does not. Required whenever the card needs handling (above), whatever lane it asked for.
 * `config.v8.securityReview = false` relaxes ONLY the optional generic "security" wording; every mandatory trigger (regulated project, PHI / HIPAA,
 * authentication, database migration, harness, high risk) is always reviewed, whatever lane the card asked for.
 */
export function securityReason(task, config) {
  const triggers = requiredHandling(task, config)
  return triggers.length === 0 ? '' : triggers[0].reason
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

/** Only a card with NO required handling and an explicit Fast Lane skips the Design Gate. Anything that routes to Slow Lane is gated. */
export function exemptFromDesignGate(task, config = null) {
  return normalizeLane(task?.v8?.execution_lane, '') === 'Fast Lane' && routeLane(task, { config }).lane === 'Fast Lane' && riskOf(task) !== 'high'
}

/** The share of the context window a run may use: the Job's ceiling, tightened on the Fast Lane. */
export function laneContextPct(job, lane) {
  const ceiling = Number(job?.maxContextPct) || 0.5
  return normalizeLane(lane, '') === 'Fast Lane' ? Math.min(ceiling, FAST_LANE_CONTEXT_PCT) : ceiling
}

/* ── intake screening policy ──────────────────────────────────────────────── */

const TEXT_LIMIT = 200_000

const collect = (value, out, depth = 0) => {
  if (value === null || value === undefined || depth > 6) return
  if (typeof value === 'string') { if (value.trim() !== '') out.push(value); return }
  if (typeof value === 'number' || typeof value === 'boolean') return
  if (Array.isArray(value)) { for (const item of value.slice(0, 200)) collect(item, out, depth + 1); return }
  if (typeof value === 'object') for (const key of Object.keys(value).slice(0, 200)) collect(value[key], out, depth + 1)
}

/**
 * The COMPLETE untrusted text of a card creation / brief payload: every field a person or an agent could put words in (title, body, tags,
 * brief goal / criteria / boundaries / deliverables / context, checklist, handoff, comments, artifacts, test cases, links), in one string for
 * the single boundary screen. Ids, numbers and flags are not text. Bounded, so a huge payload cannot make the screen unbounded.
 */
export function intakeScreenText(payload) {
  const parts = []
  const input = payload !== null && typeof payload === 'object' ? payload : {}
  const skip = new Set(['screened', 'id', 'by', 'project', 'service', 'iteration', 'requirementId', 'parent', 'dependsOn', 'rootType', 'originProcessRunId'])
  for (const key of Object.keys(input)) if (!skip.has(key)) collect(input[key], parts)
  return parts.join('\n').slice(0, TEXT_LIMIT)
}

/** Does this project require boundary screening of untrusted content? (only a regulated project is screened) */
export const mustScreen = (config, projectId) => (config?.projects ?? []).find(entry => entry.id === String(projectId ?? ''))?.project_regulated === true

/**
 * Generated children (a Delivery Manager split, an import, an agent proposal) are untrusted exactly like a person's intake. For a regulated project
 * EVERY child's complete payload must pass the screen, and a child that was not screened - or whose screen could not run - is REFUSED, never created.
 * Returns { screen: boolean, refuseUnscreened: boolean }.
 */
export function generatedChildPolicy(config, projectId) {
  const screen = mustScreen(config, projectId)
  return { screen, refuseUnscreened: screen }
}

/** The one explanation of an all-or-none refusal (used by the requirement split and by the Delivery Manager split). */
export function partialRefusalMessage(refused, proposed) {
  const list = refused.map(item => `${item.title || `card ${item.index + 1}`}: ${item.message}`).join(' | ')
  return `Partial-content refusal: none of the ${proposed} proposed card(s) were created, because ${refused.length} of them ${refused.length === 1 ? 'was' : 'were'} refused (${list}). Fix them and propose the split again.`.slice(0, 900)
}
