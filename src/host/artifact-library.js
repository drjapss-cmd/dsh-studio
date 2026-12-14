// The canonical document library: registering artifact VERSIONS and the REFERENCES to them, in the store DSH Studio already owns (P03A section 4).
//
// WHY THIS IS THE EXISTING MECHANISM, NOT A PARALLEL ONE
//   - The host's own deliverable / resource packages (dsh-client-ui-deliverables, dsh-deliverable-file-references, dsh-client-resources, the document-preview
//     sidebar) are SESSION-scoped: they present files a Session produced and open them by a Session file path. They have no registry a Studio panel can
//     register into, no version, no hash and no cross-record link, and a `present`ed file is not durable across sessions or browsers.
//   - Studio's own durable, versioned, content-bearing document records are the requirement documents (`requirement.docs[]`: id, kind, title, version, status,
//     content; persisted in the SQLite state, published on /state, content read through POST /requirement/get) and the per-card deliverables
//     (`task.artifacts[]`, bound to ONE card). A document shared by many cards and projects cannot live on one card, so a canonical artifact version is a
//     requirement document with `doc.artifact` metadata (src/host/artifact-meta.js). Nothing new is persisted: no new table, no new top-level state key, no
//     browser-local copy. A different browser reads the same records from /state and /requirement/get.
//   - Registration is deterministic and offline: it reads the checked-in copies under docs/heymogul-parity/ and their MANIFEST.json. No Drive, no network.
//
// Nothing in here calls saveRequirement (it would also try to create a Drive folder); the library requirement is created through the store directly.

import { LIBRARY_REQUIREMENT_ID, LIBRARY_REQUIREMENT_TITLE, CONTENT_LIMIT, TYPE_DOC_KIND, docRecordId, formatRef, isArtifactId, isSha256, isVersion, planRegistration, refId, sanitizeArtifactMeta, sha256Hex, validateRefInput, versionNumber } from './artifact-meta.js'
import { nextRequirementCode, sanitizeReqDoc, sanitizeRequirement } from './domain.js'

const DOC_CAP = 200
const REFS_CAP = 80

export const libraryOf = state => (state.requirements ?? []).find(item => item.id === LIBRARY_REQUIREMENT_ID)
export const artifactRecords = state => (libraryOf(state)?.docs ?? []).filter(doc => doc.artifact !== undefined)
export const recordsOf = (state, artifactId) => artifactRecords(state).filter(doc => doc.artifact.artifactId === artifactId).sort((a, b) => versionNumber(a.artifact.version) - versionNumber(b.artifact.version))
export const currentRecord = (state, artifactId) => recordsOf(state, artifactId).filter(doc => doc.artifact.state !== 'superseded').pop()
const findRecord = (state, artifactId, version) => recordsOf(state, artifactId).find(doc => doc.artifact.version === version)

function ensureLibrary(state, at) {
  let library = libraryOf(state)
  if (library !== undefined) return library
  library = sanitizeRequirement({
    id: LIBRARY_REQUIREMENT_ID, title: LIBRARY_REQUIREMENT_TITLE, status: 'draft', source: 'agent', owner: '', project: '',
    description: 'The ONE canonical store of the parity package documents and demonstration evidence. Each document version is a requirement document with artifact metadata (id, version, SHA-256, state, references). Project Artifacts, card Relations, Decisions, Runs & Handoffs and Chat resolve the same ids from here; nothing is copied. This record is a library holder, not a deliverable requirement.',
    createdAt: at, updatedAt: at,
  })
  library.code = nextRequirementCode(state.requirements)
  state.requirements.unshift(library)
  return library
}

/* ── registering versions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Register the manifest's current version of every entry. Idempotent: the same bytes are a no-op; different bytes under the next number supersede the previous
 * version (it stays, readable, with its references marked stale); a reused or older number, a copy that does not hash to its entry, and a full library are
 * REFUSED and reported, never repaired. `readCopy(path)` returns a Buffer or null.
 */
export async function syncLibrary(store, manifest, readCopy, { by = 'artifact-library', now = Date.now } = {}) {
  const report = { requirement: LIBRARY_REQUIREMENT_ID, created: [], unchanged: [], superseded: [], refused: [] }
  const prepared = []
  for (const entry of manifest?.entries ?? []) {
    const refuse = (code, message) => report.refused.push({ artifactId: entry.artifactId, version: entry.version, code, message })
    if (!isArtifactId(entry.artifactId) || !isVersion(entry.version) || !isSha256(entry.sha256)) { refuse('malformed', 'entry needs a valid artifact id, version and sha256'); continue }
    let content = ''
    if (entry.inline !== false) {
      const bytes = readCopy(entry.copy)
      if (bytes === null || bytes === undefined) { refuse('copy_missing', `the copy ${entry.copy} is missing`); continue }
      if (bytes.length > CONTENT_LIMIT) { refuse('too_large', `${bytes.length} bytes exceeds the ${CONTENT_LIMIT}-character record limit: register it reference-only (inline: false)`); continue }
      content = Buffer.from(bytes).toString('utf8')
      if (Buffer.from(content, 'utf8').equals(Buffer.from(bytes)) === false) { refuse('not_utf8', 'the copy is not valid UTF-8 text'); continue }
      if (sha256Hex(bytes) !== entry.sha256) { refuse('copy_hash_mismatch', `the copy ${entry.copy} does not hash to the manifest entry`); continue }
    }
    prepared.push({ entry, content })
  }
  const at = now()
  await store.mutate(state => {
    for (const { entry, content } of prepared) {
      const existing = recordsOf(state, entry.artifactId).map(doc => doc.artifact)
      const plan = planRegistration(existing, { version: entry.version, sha256: entry.sha256 })
      if (plan.action === 'refuse') { report.refused.push({ artifactId: entry.artifactId, version: entry.version, code: plan.code, message: plan.reason }); continue }
      if (plan.action === 'noop') { report.unchanged.push(`${entry.artifactId}@${entry.version}`); continue }
      const library = ensureLibrary(state, at)
      if (library.docs.length >= DOC_CAP) { report.refused.push({ artifactId: entry.artifactId, version: entry.version, code: 'library_full', message: `the library holds ${DOC_CAP} records; nothing is dropped silently` }); continue }
      const history = entry.versions ?? []
      const before = history.find(item => item.version === plan.supersedes) ?? history[history.findIndex(item => item.version === entry.version) - 1]
      const current = history.find(item => item.version === entry.version)
      const ref = formatRef(entry)
      const meta = sanitizeArtifactMeta({
        artifactId: entry.artifactId, version: entry.version, sha256: entry.sha256, bytes: entry.bytes, type: entry.type, state: 'current', inline: entry.inline !== false,
        synthetic: entry.synthetic === true, source: { path: entry.source?.path, rel: entry.source?.rel, copy: entry.copy },
        supersedes: before === undefined ? '' : formatRef({ artifactId: entry.artifactId, version: before.version, sha256: before.sha256 }),
        createdAt: Date.parse(entry.createdAt), updatedAt: Date.parse(current?.at ?? entry.updatedAt), routes: entry.routes, surfaces: entry.surfaces, refs: [],
      })
      const record = sanitizeReqDoc({ id: docRecordId(entry.artifactId, entry.version), kind: TYPE_DOC_KIND[entry.type] ?? 'other', title: entry.title, version: entry.version, status: 'draft', content, by, at: Date.parse(current?.at ?? entry.updatedAt) || at, artifact: meta }, library.docs.length)
      if (record === undefined || record.artifact === undefined) { report.refused.push({ artifactId: entry.artifactId, version: entry.version, code: 'malformed', message: 'the record was not accepted by the sanitizer' }); continue }
      if (plan.action === 'supersede') {
        const prior = recordsOf(state, entry.artifactId).pop()
        if (prior.artifact.state === 'current') prior.artifact.state = 'superseded'
        prior.artifact.supersededBy = ref
        prior.artifact.supersededAt = at
        for (const item of prior.artifact.refs) if (item.state === 'active') { item.state = 'superseded'; item.supersededBy = ref }
        report.superseded.push({ artifactId: entry.artifactId, from: prior.artifact.version, to: entry.version })
      }
      library.docs.push(record)
      library.updatedAt = at
      report.created.push(`${entry.artifactId}@${entry.version}`)
    }
  })
  return report
}

/* ── references ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const contextOf = state => ({ projects: (state.config?.projects ?? []).map(item => item.id), tasks: state.tasks ?? [], releases: state.releases ?? [] })

/** Add one reference to a CURRENT version, inside an open mutation. Returns { ok, ref?, existed?, code?, message? }. */
export function addRefInState(state, { artifactId, version, hash12 = '', ref: input }, { by = 'artifact-library', now = Date.now } = {}) {
  const record = findRecord(state, artifactId, version)
  if (record === undefined) return { ok: false, code: 'unknown_version', message: `${artifactId}@${version} is not registered` }
  const meta = record.artifact
  if (hash12 !== '' && !meta.sha256.startsWith(hash12)) return { ok: false, code: 'hash_mismatch', message: `${artifactId}@${version} is ${meta.sha256.slice(0, 12)}, not ${hash12}: the reference names different bytes` }
  if (meta.state !== 'current') return { ok: false, code: `target_${meta.state}`, message: `${artifactId}@${version} is ${meta.state}; reference the current version${meta.supersededBy === '' ? '' : ` (${meta.supersededBy})`}` }
  const checked = validateRefInput(input, contextOf(state))
  if (checked.ok !== true) return checked
  const id = refId({ kind: checked.ref.kind, target: checked.ref.target, project: checked.ref.project, artifactId, version })
  const existed = meta.refs.find(item => item.id === id)
  if (existed !== undefined) return { ok: true, existed: true, ref: existed }
  if (meta.refs.length >= REFS_CAP) return { ok: false, code: 'refs_full', message: `${artifactId}@${version} already has ${REFS_CAP} references` }
  const ref = { ...checked.ref, id, state: 'active', supersedes: input?.supersedes ?? '', supersededBy: '', at: now(), by: String(by).slice(0, 40) }
  meta.refs.push(ref)
  const library = libraryOf(state)
  if (library !== undefined) library.updatedAt = now()
  return { ok: true, ref }
}

export async function addRef(store, args, opts = {}) {
  let result
  await store.mutate(state => { result = addRefInState(state, args, opts) })
  return result
}

/** Move a reference to the next version EXPLICITLY: the old reference stays where it is (superseded, pointing forward); the new one points back. */
export async function repointRef(store, { artifactId, fromVersion, refId: oldId, toVersion }, opts = {}) {
  let result
  await store.mutate(state => {
    const from = findRecord(state, artifactId, fromVersion)
    const old = from?.artifact.refs.find(item => item.id === oldId)
    if (old === undefined) { result = { ok: false, code: 'unknown_ref', message: `no reference ${oldId} on ${artifactId}@${fromVersion}` }; return }
    if (old.state === 'invalidated') { result = { ok: false, code: 'ref_invalidated', message: 'an invalidated reference is not moved; add a new one deliberately' }; return }
    const to = findRecord(state, artifactId, toVersion)
    if (to === undefined || versionNumber(toVersion) <= versionNumber(fromVersion)) { result = { ok: false, code: 'bad_target', message: `${toVersion} is not a later registered version of ${artifactId}` }; return }
    const { id, state: _s, supersedes: _p, supersededBy: _b, at: _a, by: _y, ...fields } = old
    const added = addRefInState(state, { artifactId, version: toVersion, ref: { ...fields, supersedes: old.id } }, opts)
    if (added.ok !== true) { result = added; return }
    old.state = 'superseded'
    old.supersededBy = formatRef({ artifactId, version: toVersion, sha256: to.artifact.sha256 })
    result = { ok: true, ref: added.ref, from: old }
  })
  return result
}

/** Mark a version wrong. Its references resolve as invalidated; nothing is deleted. */
export async function invalidateVersion(store, { artifactId, version, reason }, { now = Date.now } = {}) {
  let result
  await store.mutate(state => {
    const record = findRecord(state, artifactId, version)
    if (record === undefined) { result = { ok: false, code: 'unknown_version', message: `${artifactId}@${version} is not registered` }; return }
    if (String(reason ?? '').trim() === '') { result = { ok: false, code: 'reason_required', message: 'a reason is required to invalidate a version' }; return }
    record.artifact.state = 'invalidated'
    record.artifact.invalidatedReason = String(reason).trim().slice(0, 300)
    record.artifact.supersededAt = record.artifact.supersededAt || now()
    for (const item of record.artifact.refs) item.state = 'invalidated'
    result = { ok: true }
  })
  return result
}

/* ── demonstration links on the SYNTHETIC proj-runtime Project ──────────────────────────────────────────────────────────────────────────────── */

const RT = 'proj-runtime'
const P = (artifact, kind, target, label, extra = {}) => ({ artifact, ref: { kind, target, project: extra.project ?? RT, label, synthetic: true, ...extra.fields } })
const DEC = {
  template: ['owner-dec-template-boundary', 'Project Templates are versioned; a Project keeps its exact template version', ['templates', 'lifecycle']],
  placement: ['owner-dec-studio-placement', 'P03A is the Studio placement authority; the software Project keeps six tabs', ['routes']],
  traceability: ['owner-dec-doc-traceability', 'One canonical artifact id; Drive is the library, Knowledge references it', ['routes', 'lifecycle']],
  noProd: ['owner-dec-no-production', 'One Human Gate; no Production deployment and no separate agent login in this phase', ['gates']],
}
/** A curated Knowledge entry: a REFERENCE to one exact version (title = label, why-curated = note), global (no project). It never holds content. */
const KN = (artifact, id, title, why) => ({ artifact, ref: { kind: 'knowledge', target: id, project: '', label: title, note: why, synthetic: true } })
const D = (artifact, key) => P(artifact, 'decision', DEC[key][0], DEC[key][1], { fields: { affects: DEC[key][2] } })

/**
 * The links, as data. EVERY one is demonstration provenance (`synthetic: true`): it says "this synthetic card / decision / run / thread points at this exact
 * document version", not that the document is that card's requirement. The real HeyMogul backlog, when it exists, links its real cards to these same
 * canonical versions; the synthetic demo backlog is never imported as the real plan.
 */
export const DEMO_LINKS = Object.freeze([
  P('art-parity-spec', 'project', RT, 'Authoritative UX and parity contract for this demonstration'),
  P('art-parity-spec', 'card', 'task-14', 'Spec section 7 describes this synthetic continuity (return-handoff contract)'),
  P('art-parity-spec', 'card', 'task-15', 'Spec section 7: the Needs You decision q-9 blocks this card'),
  P('art-parity-spec', 'decision', 'q-9', 'Which return target applies to a rejected handoff?', { fields: { affects: ['lifecycle'] } }),
  P('art-parity-spec', 'chat', 'thread-runtime-planning', 'Runtime planning thread cites the specification'),
  P('art-parity-readme', 'project', RT, 'Owner decisions locked for the package'),
  D('art-parity-readme', 'template'), D('art-parity-readme', 'placement'), D('art-parity-readme', 'traceability'), D('art-parity-readme', 'noProd'),
  P('art-prompt-p02', 'project', RT, 'Canonical card contract and safety'),
  P('art-prompt-p02', 'card', 'task-14', 'The card contract the return handoff obeys'),
  P('art-prompt-p02', 'card', 'story-typed-handoffs', 'Typed handoffs are the card contract at work'),
  P('art-prompt-p03', 'project', RT, 'Projects, Board and card detail'),
  P('art-prompt-p03a', 'project', RT, 'Studio destinations, Project Templates and traceability'),
  P('art-prompt-p03a', 'project', 'proj-q4-credentialing', 'The template boundary also governs business-operations Projects', { project: 'proj-q4-credentialing' }),
  P('art-prompt-p03a', 'project', 'proj-community-education', 'The template boundary also governs marketing Projects', { project: 'proj-community-education' }),
  D('art-prompt-p03a', 'template'), D('art-prompt-p03a', 'placement'), D('art-prompt-p03a', 'traceability'),
  P('art-prompt-p03a', 'card', 'task-16', 'The Chat reference to a returned handoff resolves the same artifact id'),
  P('art-prompt-p04', 'chat', 't-runtime-handoff', 'Chat and Inbox contract for the handoff thread'),
  P('art-prompt-p04', 'card', 'task-16', 'The returned handoff appears in the group thread'),
  P('art-prompt-p05', 'run', 'run-1042', 'Run, claim and fencing model', { fields: { cardId: 'task-14' } }),
  P('art-prompt-p06', 'project', RT, 'Contract tests and visual verification'),
  P('art-review-p03', 'project', RT, 'Independent re-review checklist'),
  P('art-review-p03', 'decision', 'ai-req-7', 'Review request v7 before TEST evaluation', { fields: { affects: ['gates'] } }),
  P('art-design-comms', 'project', RT, 'Frozen mockup for the Chat / Spaces surface'),
  P('art-design-comms', 'chat', 't-runtime-handoff', 'The thread is drawn after this frozen mockup'),
  P('art-design-refs', 'chat', 't-runtime-handoff', 'Hash-only manifest of the frozen mockup'),
  P('art-prov-license', 'project', RT, 'Audited baseline licence (hash only)'),
  P('art-prov-package', 'project', RT, 'Audited baseline package.json (hash only)'),
  P('art-demo-run-result', 'run', 'run-1042', 'Result report (synthetic)', { fields: { cardId: 'task-14', evidenceKind: 'result_report' } }),
  P('art-demo-run-result', 'card', 'task-14', 'Result report of run-1042 (synthetic)'),
  P('art-demo-run-tests', 'run', 'run-1042', 'Test output (synthetic)', { fields: { cardId: 'task-14', evidenceKind: 'test_output' } }),
  P('art-demo-run-tests', 'card', 'task-14', 'Test output of run-1042 (synthetic)'),
  /* The cross-app journey (P03A section 5): the handoff thread names the card and the run it is about, and cites the SAME run evidence versions. The thread -> card -> run -> artifact -> Knowledge chain below
     is data in ONE library: no surface keeps its own copy of any of it. */
  P('art-demo-run-result', 'chat', 't-runtime-handoff', 'The thread cites the result report of run-1042 for task-14 (synthetic)', { fields: { cardId: 'task-14', runId: 'run-1042' } }),
  P('art-demo-run-tests', 'chat', 't-runtime-handoff', 'The thread cites the test output of run-1042 for task-14 (synthetic)', { fields: { cardId: 'task-14', runId: 'run-1042' } }),
  KN('art-demo-run-result', 'kn-run-result-report', 'How a run result is reported', 'A worked example of a result report bound to its run and exact commit: the shape a handoff result should take.'),
  KN('art-demo-run-tests', 'kn-run-test-output', 'What run test output must show', 'The reusable reference for test output: it names the run and is never summarised as a pass without the output.'),
  KN('art-parity-spec', 'kn-parity-contract', 'Parity contract', 'The authoritative UX and parity contract: read it before changing any destination.'),
  KN('art-parity-readme', 'kn-owner-decisions', 'Owner decisions for the package', 'The locked owner decisions and the handoff order: the answer to "was this decided already?".'),
  KN('art-prompt-p03a', 'kn-traceability-rules', 'Templates and document traceability rules', 'How a Project template version and a canonical artifact id and version are kept: the rules Drive, Knowledge and Chat all follow.'),
])

/** Create the demonstration links against the CURRENT version of each artifact. Idempotent. Links whose card does not exist yet are reported, not invented. */
export async function seedDemoLinks(store, { by = 'Demo fixture', now = Date.now } = {}) {
  const report = { added: 0, existed: 0, refused: [] }
  await store.mutate(state => {
    for (const link of DEMO_LINKS) {
      const record = currentRecord(state, link.artifact)
      if (record === undefined) { report.refused.push({ artifact: link.artifact, code: 'unknown_artifact', message: `${link.artifact} is not registered: run the library sync first` }); continue }
      const result = addRefInState(state, { artifactId: link.artifact, version: record.artifact.version, ref: link.ref }, { by, now })
      if (result.ok !== true) report.refused.push({ artifact: link.artifact, target: link.ref.target, code: result.code, message: result.message })
      else if (result.existed) report.existed += 1
      else report.added += 1
    }
  })
  return report
}
