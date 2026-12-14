// Canonical artifact identity: the PURE rules (P03A section 4, durable document and artifact traceability).
//
// WHAT THIS IS. A canonical artifact is ONE document with a stable id, a version and a SHA-256, referenced from many places (a Project, a card, a decision,
// a run, a Chat thread, a test case, a release). The content and the identity live in the store DSH Studio already owns: a version is a requirement document
// (`requirement.docs[]`, persisted with the rest of the state, published on /state, content read through POST /requirement/get). This file adds only the
// metadata that makes a document record an ARTIFACT VERSION (`doc.artifact`) and the rules around it. There is no second store.
//
// THE RULES (every one is covered by tests/p03a-traceability.test.mjs):
//   1. ID.       `artifactId` is stable: `art-<slug>`, assigned once in the registry (tools/parity-manifest.mjs), never derived from content and never reused.
//                A renamed or moved source file keeps its id.
//   2. VERSION.  `vN`, contiguous per artifact. A new version exists exactly when the SHA-256 of the content differs from the CURRENT version's; the same
//                bytes are the same version (registering them again is a no-op). A version number is never reused for different bytes.
//   3. REFERENCE. `artifact://<id>@<version>#sha256:<first 12 hex>`. A reference names an EXACT version. It never floats to "latest".
//   4. SUPERSEDE. Registering v(N+1) marks vN `superseded` (and records `supersededBy`); the records of vN stay readable and every reference on vN stays
//                where it is, marked stale. Moving a reference to the new version is an explicit act (`repointRef`) that leaves the old reference in place.
//   5. INVALIDATE. A version found wrong is marked `invalidated` with a reason; its references resolve as invalidated. Never deleted.
//   6. IMMUTABLE. A version record is not edited or removed through the ordinary document routes. Content that no longer hashes to the recorded SHA-256 is
//                reported as an integrity failure, never silently accepted.
//
// Pure: no store, no clock, no HTTP. Only node:crypto for hashing.

import { createHash } from 'node:crypto'

export const ARTIFACT_SCHEMA = 'dsh-studio.artifact-manifest@1'
export const LIBRARY_REQUIREMENT_ID = 'req-heymogul-parity-docs'
export const LIBRARY_REQUIREMENT_TITLE = 'HeyMogul parity package: canonical document library (demonstration)'
export const CONTENT_LIMIT = 60000

export const ARTIFACT_TYPES = Object.freeze(['specification', 'prompt', 'guide', 'design_reference', 'review_report', 'run_report', 'test_evidence', 'provenance', 'screenshot', 'decision_record'])
export const TYPE_LABEL = Object.freeze({
  specification: 'Specification', prompt: 'Prompt', guide: 'Guide', design_reference: 'Design reference', review_report: 'Review report', run_report: 'Run result report',
  test_evidence: 'Test evidence', provenance: 'Provenance', screenshot: 'Screenshot', decision_record: 'Decision record',
})
/** The existing requirement-document kind each type is stored as (REQ_DOC_KINDS: prd | proto | acceptance | other). */
export const TYPE_DOC_KIND = Object.freeze({
  specification: 'prd', prompt: 'other', guide: 'other', design_reference: 'proto', review_report: 'other', run_report: 'other',
  test_evidence: 'acceptance', provenance: 'other', screenshot: 'proto', decision_record: 'other',
})
export const ARTIFACT_STATES = Object.freeze(['current', 'superseded', 'invalidated'])
export const REF_KINDS = Object.freeze(['project', 'card', 'decision', 'run', 'chat', 'test_case', 'release', 'knowledge'])
/** The shape of one reference (the link model every surface reads). @2 (P03A journey): a `chat` reference MAY carry `cardId` (+ `runId`), the canonical card / run the thread is about, validated against the
 *  store; a `knowledge` reference is a curated entry: target = the entry id, `label` = the curated title, `note` = why it was curated, `project` empty (global). Neither holds content. @1 stored data stays valid. */
export const LINK_SHAPE_VERSION = 'dsh-studio.artifact-link@2'
export const REF_STATES = Object.freeze(['active', 'superseded', 'invalidated'])
export const EVIDENCE_KINDS = Object.freeze(['result_report', 'test_output', 'screenshot', 'review'])

export const ARTIFACT_ID = /^art-[a-z0-9]+(?:-[a-z0-9]+)*$/
export const ARTIFACT_ID_MAX = 30
export const VERSION = /^v[1-9][0-9]{0,2}$/
export const SHA256 = /^[0-9a-f]{64}$/
export const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
const REFS_PER_VERSION = 80

export const isArtifactId = value => typeof value === 'string' && value.length <= ARTIFACT_ID_MAX && ARTIFACT_ID.test(value)
export const isVersion = value => typeof value === 'string' && VERSION.test(value)
export const isSha256 = value => typeof value === 'string' && SHA256.test(value)
export const versionNumber = version => (isVersion(version) ? Number(version.slice(1)) : 0)

export const sha256Hex = content => createHash('sha256').update(typeof content === 'string' ? Buffer.from(content, 'utf8') : content).digest('hex')

/** The id of the requirement-document record that holds ONE version. Stays stable under the store's own slug rule (cleanId) and within its 40 characters. */
export const docRecordId = (artifactId, version) => `${artifactId}-${version}`

/** `art-parity-spec@v2#sha256:9f2cea5dd0cf` */
export function formatRef({ artifactId, version, sha256 }) {
  return `artifact://${artifactId}@${version}#sha256:${String(sha256 ?? '').slice(0, 12)}`
}
const REF_TEXT = /^artifact:\/\/(art-[a-z0-9]+(?:-[a-z0-9]+)*)@(v[1-9][0-9]{0,2})#sha256:([0-9a-f]{12})$/
export function parseRef(text) {
  const match = REF_TEXT.exec(String(text ?? '').trim())
  if (match === null) return { ok: false, reason: 'not an artifact reference (artifact://<id>@<version>#sha256:<12 hex>)' }
  if (match[1].length > ARTIFACT_ID_MAX) return { ok: false, reason: 'artifact id is too long' }
  return { ok: true, artifactId: match[1], version: match[2], hash12: match[3] }
}
/** The short address a person types or a link carries: `art-parity-spec@v2`. */
export const formatAddress = ({ artifactId, version }) => `${artifactId}@${version}`
export function parseAddress(text) {
  const match = /^(art-[a-z0-9]+(?:-[a-z0-9]+)*)@(v[1-9][0-9]{0,2})$/.exec(String(text ?? '').trim())
  return match === null ? { ok: false } : { ok: true, artifactId: match[1], version: match[2] }
}

/** The version rule. `previous` is the current entry (`{version, sha256}`) or undefined. Same bytes: unchanged. Different bytes: the next number. */
export function nextVersion(previous, sha256) {
  if (previous === undefined || previous === null) return { version: 'v1', changed: true, supersedes: '' }
  if (previous.sha256 === sha256) return { version: previous.version, changed: false, supersedes: '' }
  const next = `v${versionNumber(previous.version) + 1}`
  return { version: next, changed: true, supersedes: previous.version }
}

/** What registering `incoming` ({version, sha256}) means against the versions already registered for that artifact (any order). Never rewrites history. */
export function planRegistration(existing, incoming) {
  if (!isVersion(incoming?.version) || !isSha256(incoming?.sha256)) return { action: 'refuse', code: 'malformed', reason: 'a version needs a vN number and a 64-hex sha256' }
  const list = [...existing].sort((a, b) => versionNumber(a.version) - versionNumber(b.version))
  const same = list.find(entry => entry.version === incoming.version)
  if (same !== undefined) {
    return same.sha256 === incoming.sha256
      ? { action: 'noop', reason: 'this exact version is already registered' }
      : { action: 'refuse', code: 'version_reused', reason: `${incoming.version} is already registered with different bytes; a version number is never reused (register the next version instead)` }
  }
  const latest = list[list.length - 1]
  if (latest === undefined) return { action: 'add', supersedes: '' }
  if (versionNumber(incoming.version) < versionNumber(latest.version)) {
    return { action: 'refuse', code: 'older_version', reason: `${incoming.version} is older than the registered ${latest.version}; history is append-only` }
  }
  if (latest.sha256 === incoming.sha256) {
    return { action: 'refuse', code: 'same_bytes', reason: `${incoming.version} has the same bytes as ${latest.version}; a new version needs different content` }
  }
  return { action: 'supersede', supersedes: latest.version }
}

/** A deterministic id for one reference: the same link is the same link (idempotent seeding, no duplicates). */
export function refId({ kind, target, project, artifactId, version }) {
  return `ref-${createHash('sha1').update([kind, target, project ?? '', artifactId, version].join('\u0000')).digest('hex').slice(0, 10)}`
}

const str = (value, max) => String(value ?? '').trim().slice(0, max)
const list = (value, max, each) => (Array.isArray(value) ? value.map(item => str(item, each)).filter(Boolean).slice(0, max) : [])
const number = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.trunc(Number(value)) : 0)

/** One reference, as stored. Unknown kinds and malformed ids are dropped, never repaired. */
export function sanitizeArtifactRef(raw, owner = {}) {
  if (raw === null || typeof raw !== 'object') return undefined
  const kind = REF_KINDS.includes(String(raw.kind)) ? String(raw.kind) : ''
  const target = str(raw.target, 80)
  if (kind === '' || !OPAQUE_ID.test(target.replace('::', ':'))) return undefined
  const project = str(raw.project, 60)
  const out = {
    id: str(raw.id, 20) || (isArtifactId(owner.artifactId) && isVersion(owner.version) ? refId({ kind, target, project, artifactId: owner.artifactId, version: owner.version }) : ''),
    kind, target, project,
    label: str(raw.label, 200),
    note: str(raw.note, 300),
    synthetic: raw.synthetic === true,
    state: REF_STATES.includes(String(raw.state)) ? String(raw.state) : 'active',
    supersededBy: str(raw.supersededBy, 160),
    supersedes: str(raw.supersedes, 20),
    at: number(raw.at),
    by: str(raw.by, 40),
  }
  if (out.id === '') return undefined
  if (EVIDENCE_KINDS.includes(String(raw.evidenceKind))) out.evidenceKind = String(raw.evidenceKind)
  if (str(raw.cardId, 80) !== '') out.cardId = str(raw.cardId, 80)
  if (str(raw.runId, 64) !== '') out.runId = str(raw.runId, 64)
  const cardIds = list(raw.cardIds, 40, 80)
  if (cardIds.length > 0) out.cardIds = cardIds
  const affects = list(raw.affects, 8, 40)
  if (affects.length > 0) out.affects = affects
  return out
}

/** The metadata that makes a requirement-document record an artifact version. `undefined` when it is not one (an ordinary requirement document). */
export function sanitizeArtifactMeta(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const artifactId = str(raw.artifactId, ARTIFACT_ID_MAX)
  const version = str(raw.version, 8)
  const sha256 = str(raw.sha256, 64)
  if (!isArtifactId(artifactId) || !isVersion(version) || !isSha256(sha256)) return undefined
  const source = raw.source !== null && typeof raw.source === 'object' ? raw.source : {}
  const owner = { artifactId, version }
  const seen = new Set()
  const refs = []
  for (const item of Array.isArray(raw.refs) ? raw.refs : []) {
    const ref = sanitizeArtifactRef(item, owner)
    if (ref === undefined || seen.has(ref.id)) continue
    seen.add(ref.id)
    refs.push(ref)
    if (refs.length >= REFS_PER_VERSION) break
  }
  return {
    artifactId, version, sha256,
    bytes: number(raw.bytes),
    type: ARTIFACT_TYPES.includes(String(raw.type)) ? String(raw.type) : 'guide',
    state: ARTIFACT_STATES.includes(String(raw.state)) ? String(raw.state) : 'current',
    inline: raw.inline !== false,
    synthetic: raw.synthetic === true,
    source: { path: str(source.path, 500), rel: str(source.rel, 300), copy: str(source.copy, 300) },
    supersedes: str(raw.supersedes, 160),
    supersededBy: str(raw.supersededBy, 160),
    supersededAt: number(raw.supersededAt),
    invalidatedReason: str(raw.invalidatedReason, 300),
    createdAt: number(raw.createdAt),
    updatedAt: number(raw.updatedAt),
    routes: list(raw.routes, 16, 80),
    surfaces: list(raw.surfaces, 16, 80),
    refs,
  }
}

/** Does stored content still hash to the recorded SHA-256? Records that are not inline (reference-only) have no content to check. */
export function contentIntegrity(content, meta) {
  if (meta === undefined || meta === null) return { ok: false, reason: 'not an artifact record' }
  if (meta.inline === false) return { ok: true, referenceOnly: true }
  const actual = sha256Hex(String(content ?? ''))
  return actual === meta.sha256 ? { ok: true } : { ok: false, reason: `content hashes to ${actual.slice(0, 12)}, the record says ${meta.sha256.slice(0, 12)}`, actual }
}

/* ── reference validation (identity preservation: test 7 and 9 of P03A section 5) ───────────────────────────────────────────────────────────────────── */

/**
 * Validate a reference against the records it names. `ctx` = { projects: [id], tasks: [card], releases: [release] } (pure arrays, no store).
 * Returns { ok: true, ref } with the sanitized reference, or { ok: false, code, message }. A reference carries the CANONICAL ids: a card by its id (not its
 * code), a run by the id on that card, a test case as `<cardId>::<caseId>`, a release by its id. It is refused, never repaired, when those do not agree.
 */
export function validateRefInput(input, ctx = {}) {
  const ref = sanitizeArtifactRef({ ...input, id: input?.id ?? 'x' })
  if (ref === undefined) return { ok: false, code: 'malformed', message: 'a reference needs a kind (project | card | decision | run | chat | test_case | release | knowledge) and a target id' }
  delete ref.id
  const projects = Array.isArray(ctx.projects) ? ctx.projects : []
  const tasks = Array.isArray(ctx.tasks) ? ctx.tasks : []
  const releases = Array.isArray(ctx.releases) ? ctx.releases : []
  const cardOf = id => tasks.find(task => task.id === id)
  const fail = (code, message) => ({ ok: false, code, message })
  if (ref.kind === 'knowledge') {
    /* A Knowledge entry is a curated REFERENCE to this exact version: a title and why it was curated, never content. It is global (no project) unless it names one that exists. */
    if (ref.label === '') return fail('title_required', 'a Knowledge entry needs the curated title (label)')
    if (ref.note === '') return fail('why_required', 'a Knowledge entry needs why it was curated (note)')
    if (ref.cardId !== undefined || ref.runId !== undefined) return fail('malformed', 'a Knowledge entry references an artifact version only; it carries no card or run')
    return ref.project !== '' && !projects.includes(ref.project) ? fail('unknown_project', `project "${ref.project}" does not exist`) : { ok: true, ref }
  }
  if (ref.project !== '' && !projects.includes(ref.project)) return fail('unknown_project', `project "${ref.project}" does not exist`)
  if (ref.kind === 'project') {
    if (!projects.includes(ref.target)) return fail('unknown_project', `project "${ref.target}" does not exist`)
    ref.project = ref.target
  } else if (ref.project === '') {
    if (ref.kind === 'card') {
      const card = cardOf(ref.target)
      if (card === undefined) return fail('unknown_card', `card "${ref.target}" does not exist (a card is referenced by its id, not by its code)`)
      ref.project = String(card.project ?? '')
    } else return fail('project_required', `a ${ref.kind} reference names the project it is shown under`)
  }
  if (ref.kind === 'card') {
    const card = cardOf(ref.target)
    if (card === undefined) return fail('unknown_card', `card "${ref.target}" does not exist (a card is referenced by its id, not by its code)`)
    if (String(card.project ?? '') !== ref.project) return fail('card_project_mismatch', `card "${ref.target}" belongs to project "${card.project}", not "${ref.project}"`)
    ref.cardId = card.id
  } else if (ref.kind === 'run') {
    const card = cardOf(ref.cardId ?? '')
    if (card === undefined) return fail('unknown_card', 'a run reference carries the card it belongs to (cardId)')
    const runs = [...(card.v8?.prior_run_ids ?? []), card.v8?.run_id].filter(Boolean)
    if (!runs.includes(ref.target)) return fail('run_not_on_card', `run "${ref.target}" is not a run of card "${card.id}" (known runs: ${runs.join(', ') || 'none'})`)
    ref.runId = ref.target
    if (String(card.project ?? '') !== ref.project) return fail('card_project_mismatch', `card "${card.id}" belongs to project "${card.project}", not "${ref.project}"`)
  } else if (ref.kind === 'test_case') {
    const [cardId, caseId] = ref.target.split('::')
    const card = cardOf(cardId)
    if (card === undefined || !caseId) return fail('malformed', 'a test-case reference is `<cardId>::<caseId>` and the card must exist')
    if (!(card.cases ?? []).some(entry => entry.id === caseId)) return fail('unknown_case', `card "${cardId}" has no test case "${caseId}"`)
    ref.cardId = card.id
    if (ref.runId !== undefined) {
      const runs = [...(card.v8?.prior_run_ids ?? []), card.v8?.run_id].filter(Boolean)
      if (!runs.includes(ref.runId)) return fail('run_not_on_card', `run "${ref.runId}" is not a run of card "${card.id}"`)
    }
  } else if (ref.kind === 'chat') {
    /* A chat thread may point at the canonical card (and run) it is about. The card must exist, belong to the project the reference is shown under, and own the run. */
    if (ref.runId !== undefined && ref.cardId === undefined) return fail('run_needs_card', 'a chat reference that names a run also names the card that owns it (cardId)')
    if (ref.cardId !== undefined) {
      const card = cardOf(ref.cardId)
      if (card === undefined) return fail('unknown_card', `card "${ref.cardId}" does not exist (a card is referenced by its id, not by its code)`)
      if (String(card.project ?? '') !== ref.project) return fail('card_project_mismatch', `card "${ref.cardId}" belongs to project "${card.project}", not "${ref.project}"`)
      if (ref.runId !== undefined && ![...(card.v8?.prior_run_ids ?? []), card.v8?.run_id].filter(Boolean).includes(ref.runId)) return fail('run_not_on_card', `run "${ref.runId}" is not a run of card "${card.id}"`)
    }
  } else if (ref.kind === 'release') {
    const release = releases.find(entry => entry.id === ref.target)
    if (release === undefined) return fail('unknown_release', `release "${ref.target}" does not exist`)
    for (const id of ref.cardIds ?? []) {
      const card = cardOf(id)
      if (card === undefined) return fail('unknown_card', `release reference names card "${id}", which does not exist`)
      if (String(card.releaseId ?? '') !== release.id) return fail('card_not_in_release', `card "${id}" is not attached to release "${release.id}"`)
    }
  }
  return { ok: true, ref }
}
