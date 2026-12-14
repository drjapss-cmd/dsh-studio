// Evidence gates (HeyMogul parity P02): what makes a piece of delivery evidence acceptable, and when it stops being valid.
//
// PURE: no SQLite, HTTP, provider sessions, clock or random ids. The gateway (v8-events.js) calls these before it writes anything.
//
//   commit bindings   every head / review / security / CI / TEST-deploy / merge binding is a full lowercase 40-hex SHA (card-contract.isSha40)
//   head movement     a new head voids every verdict and receipt that was bound to the old one (review, security, CI, TEST deploy)
//   write set         the paths a build really changed must lie inside the authorized write set
//   separation        the reviewer is a different agent AND a different model family than the builder
//   reviewer memory   provider-level memory must be PROVEN disabled; a claim in a profile is not proof (see reviewerMemoryStatus)

import { isSha40 } from './card-contract.js'

export { isSha40 }

/* ── commit SHA bindings ──────────────────────────────────────────────────── */

/** Why a value is not an acceptable commit binding, or '' when it is a full lowercase 40-hex SHA. The reason names the specific defect. */
export function shaProblem(value, field = 'head_commit_sha') {
  if (typeof value !== 'string') return `${field} must be a string (a full 40-character lowercase hex commit SHA)`
  if (isSha40(value)) return ''
  const text = value
  if (text === '') return `${field} is required (a full 40-character lowercase hex commit SHA)`
  if (text !== text.trim()) return `${field} has surrounding whitespace; send the bare 40-character lowercase hex SHA`
  if (!/^[0-9a-fA-F]+$/.test(text)) return `${field} is not hexadecimal; a commit binding is a full 40-character lowercase hex SHA`
  if (text.length < 40) return `${field} "${text.slice(0, 12)}" is only ${text.length} characters: abbreviated SHAs are not accepted, send the full 40`
  if (text.length > 40) return `${field} is ${text.length} characters; a commit SHA is exactly 40 (SHA-256 object ids are not accepted)`
  return `${field} must be lowercase hex; "${text.slice(0, 12)}…" contains uppercase letters`
}

/** True when two bindings are the same full SHA. Both must be valid: two equal malformed values are not a match. */
export const sameCommit = (a, b) => isSha40(a) && isSha40(b) && a === b

/**
 * A verdict, CI result or deploy receipt is VALID only for the card's current head commit and only when it was not voided.
 * `evidence` is the stored object ({ head_commit_sha, voided?, ... }) or null.
 */
export function evidenceCurrent(evidence, head) {
  return evidence !== null && evidence !== undefined && evidence.voided !== true && sameCommit(evidence.head_commit_sha, head)
}

/**
 * The card's head commit moved. Voids every earlier review, security verdict, CI result and TEST deploy receipt by mutating the v8 object it
 * is given (pure aside from that mutation). Returns the list of evidence kinds that were invalidated, for the history note.
 */
export function invalidateOnHeadMove(v8, nextSha) {
  const voided = []
  if (v8.review !== null && v8.review !== undefined && v8.review.head_commit_sha !== nextSha && v8.review.voided !== true) { v8.review = { ...v8.review, voided: true }; voided.push('review') }
  if (v8.security !== null && v8.security !== undefined && v8.security.head_commit_sha !== nextSha && v8.security.voided !== true) { v8.security = { ...v8.security, voided: true }; voided.push('security review') }
  const ci = v8.ci ?? {}
  if ((ci.status ?? '') !== '' || ci.e2e_passed === true || (ci.head_commit_sha ?? '') !== '') { v8.ci = { ...ci, status: '', e2e_passed: false, head_commit_sha: '', test_deploy_url: '' }; voided.push('CI / E2E result') }
  const deploy = v8.deploy
  if (deploy !== null && deploy !== undefined && typeof deploy === 'object' && deploy.sha !== undefined && deploy.sha !== '' && deploy.sha !== nextSha) {
    v8.deploy = { ...deploy, state: deploy.state === 'deployed' ? 'stale' : deploy.state, stale: true }
    voided.push('TEST deployment')
  }
  return voided
}

/* ── allowed write set ────────────────────────────────────────────────────── */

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

const normalizePath = file => String(file ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')

/** True when `file` is covered by a write-set pattern (a pattern without glob characters also covers everything under that directory). */
export function inWriteSet(file, writeSet) {
  const path = normalizePath(file)
  if (path.split('/').includes('..') || path.startsWith('/')) return false
  return (writeSet ?? []).some(pattern => (/[*?]/.test(pattern) ? globToRegExp(pattern).test(path) : (path === pattern || path.startsWith(`${pattern.replace(/\/$/, '')}/`))))
}

/** Files that fall outside the write set ([] when the set is empty: no restriction). Escaping paths (`..`, absolute) are always violations. */
export function writeSetViolations(writeSet, files) {
  if (!Array.isArray(writeSet) || writeSet.length === 0) return []
  return (files ?? []).map(normalizePath).filter(file => file !== '' && !inWriteSet(file, writeSet))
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

/* ── builder / reviewer separation ────────────────────────────────────────── */

/** Reviewer and builder must be different agents AND different model families. Returns '' when separated, else the refusal reason. */
export function separationProblem(builder, reviewer) {
  if (reviewer === undefined || reviewer === null) return 'the reviewer profile is unknown'
  if (builder === undefined || builder === null) return ''
  if (builder.id === reviewer.id) return 'a builder can never review its own card'
  if (String(builder.family ?? '') !== '' && builder.family === reviewer.family) return `reviewer ${reviewer.id} and builder ${builder.id} share the model family "${reviewer.family}"`
  return ''
}

/* ── reviewer provider memory ─────────────────────────────────────────────── */

/**
 * Is provider-level memory PROVEN disabled for this reviewer profile?
 *   'verified'    memory.enabled === false AND a provider receipt exists (memory.proof = { provider_enforced: true, checked_at, evidence_ref })
 *   'unverified'  memory is declared off but nothing proves the PROVIDER enforces it (prompt text or a config flag is not proof)
 *   'enabled'     memory is on, or not declared off
 * Only 'verified' may run a real review; the other two fail closed.
 */
export function reviewerMemoryStatus(profile) {
  const memory = profile?.memory
  if (memory === undefined || memory === null || memory.enabled !== false) return 'enabled'
  const proof = memory.proof
  const proven = proof !== undefined && proof !== null && proof.provider_enforced === true
    && String(proof.evidence_ref ?? '').trim() !== '' && Number(proof.checked_at) > 0
  return proven ? 'verified' : 'unverified'
}

/** The refusal for a real review execution whose reviewer memory is not proven disabled, or '' when it may run. */
export function reviewerMemoryProblem(profile) {
  const status = reviewerMemoryStatus(profile)
  if (status === 'verified') return ''
  return status === 'enabled'
    ? `reviewer ${profile?.id ?? ''} has memory enabled; reviews must run with provider memory off`
    : `reviewer ${profile?.id ?? ''} is UNVERIFIED: provider-level memory is declared off but no provider receipt proves it (memory.proof). A review will not run on an unproven path`
}
