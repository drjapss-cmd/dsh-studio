/* Canonical document / artifact links: the READ side every surface shares (P03A section 4).

   ONE canonical artifact = one id, one version, one SHA-256, with many references. Project -> Artifacts, a card's Relations / Artifacts, Project -> Decisions,
   Runs & Handoffs evidence, a Chat reference and a Drive / Knowledge listing all call the functions below over the SAME library built from `/state`, so they
   cannot disagree about what `art-parity-spec@v1` is. There is no copy of a document here and no browser-local record: the library is derived from
   `state.requirements[<library>].docs[].artifact` (persisted by the host, src/host/artifact-library.js) and the content is read with POST /requirement/get.

   Pure: no React, no window, no clock, no storage. The reference grammar mirrors src/host/artifact-meta.js (the web layer cannot import src/);
   tests/p03a-traceability.test.mjs runs both against the same vectors so they cannot drift. */

export const LIBRARY_REQUIREMENT_ID = 'req-heymogul-parity-docs'
/** Mirror of LINK_SHAPE_VERSION in src/host/artifact-meta.js (tests/p03a-journey-knowledge.test.mjs pins them equal). */
export const LINK_SHAPE_VERSION = 'dsh-studio.artifact-link@2'
export const DEMO_PROVENANCE_LABEL = 'Demonstration provenance'
export const DEMO_PROVENANCE_NOTE = 'Demonstration provenance: the link comes from the synthetic HeyMogul fixture. It is not the real HeyMogul implementation backlog; real cards link to these same canonical versions later.'

export const TYPE_LABEL = Object.freeze({
  specification: 'Specification', prompt: 'Prompt', guide: 'Guide', design_reference: 'Design reference', review_report: 'Review report', run_report: 'Run result report',
  test_evidence: 'Test evidence', provenance: 'Provenance', screenshot: 'Screenshot', decision_record: 'Decision record',
})
export const EVIDENCE_SLOTS = Object.freeze([
  Object.freeze({ kind: 'result_report', label: 'Result report', missing: 'No result report is recorded for this run.' }),
  Object.freeze({ kind: 'test_output', label: 'Test output', missing: 'No test output is recorded for this run. Nothing is shown as passed.' }),
  Object.freeze({ kind: 'screenshot', label: 'Screenshots', missing: 'No screenshot is recorded for this run.' }),
  Object.freeze({ kind: 'review', label: 'Review evidence', missing: 'Independent review is outstanding: no review evidence exists, so none is shown (never shown as passed).' }),
])

/** Where Drive, Knowledge, Project Artifacts and the card each stand (P03A "Future Drive boundary"). Words only: nothing here uploads or connects. */
export const DRIVE_KNOWLEDGE_BOUNDARY = Object.freeze({
  drive: 'Drive is a storage and retrieval adapter and the global library of canonical artifacts. It is not a second source of truth: ids, versions, hashes and links stay in the shared control plane.',
  knowledge: 'Knowledge is a curated presentation of reusable guidance. An entry references a canonical artifact id and version; it never holds a copy of the content.',
  project: 'Project -> Artifacts is a project-filtered projection of the same library.',
  card: 'A card shows only the documents linked to that card.',
  placement: 'More -> Drive is the proposed global-library destination, not locked placement authority. No external Drive connection or upload is made.',
})

/* ── reference grammar (mirror of src/host/artifact-meta.js) ────────────────────────────────────────────────────────────────────────────────────── */

const REF_TEXT = /^artifact:\/\/(art-[a-z0-9]+(?:-[a-z0-9]+)*)@(v[1-9][0-9]{0,2})#sha256:([0-9a-f]{12})$/
const ADDRESS = /^(art-[a-z0-9]+(?:-[a-z0-9]+)*)@(v[1-9][0-9]{0,2})$/
export const formatRef = ({ artifactId, version, sha256 }) => `artifact://${artifactId}@${version}#sha256:${String(sha256 ?? '').slice(0, 12)}`
export const formatAddress = ({ artifactId, version }) => `${artifactId}@${version}`
export function parseRef(text) {
  const match = REF_TEXT.exec(String(text ?? '').trim())
  return match === null ? { ok: false } : { ok: true, artifactId: match[1], version: match[2], hash12: match[3] }
}
export function parseAddress(text) {
  const match = ADDRESS.exec(String(text ?? '').trim())
  return match === null ? { ok: false } : { ok: true, artifactId: match[1], version: match[2] }
}
export const shortHash = hash => String(hash ?? '').slice(0, 12)

/* ── the library, derived from /state ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

const list = value => (Array.isArray(value) ? value : [])
const versionNo = version => Number(String(version ?? '').slice(1)) || 0

function flatten(doc) {
  const meta = doc.artifact
  return {
    recordId: doc.id, title: String(doc.title ?? ''), docKind: String(doc.kind ?? ''), contentLength: Number(doc.contentLength) || 0,
    artifactId: meta.artifactId, version: meta.version, sha256: meta.sha256, hash12: shortHash(meta.sha256), bytes: meta.bytes, type: meta.type,
    typeLabel: TYPE_LABEL[meta.type] ?? meta.type, state: meta.state, inline: meta.inline !== false, synthetic: meta.synthetic === true,
    source: { path: meta.source?.path ?? '', rel: meta.source?.rel ?? '', copy: meta.source?.copy ?? '' },
    supersedes: meta.supersedes ?? '', supersededBy: meta.supersededBy ?? '', supersededAt: meta.supersededAt ?? 0, invalidatedReason: meta.invalidatedReason ?? '',
    createdAt: meta.createdAt ?? 0, updatedAt: meta.updatedAt ?? 0, routes: list(meta.routes), surfaces: list(meta.surfaces),
    ref: formatRef(meta), address: formatAddress(meta), refs: list(meta.refs),
  }
}

/** Build the library from `/state`. `present: false` is an honest "not loaded / not registered", never an empty claim of success. */
export function libraryFromState(state) {
  const requirement = list(state?.requirements).find(item => item?.id === LIBRARY_REQUIREMENT_ID)
  if (requirement === undefined) return { present: false, requirementId: LIBRARY_REQUIREMENT_ID, records: [], byArtifact: new Map(), reason: 'The canonical document library is not registered in this store.' }
  const records = list(requirement.docs).filter(doc => doc?.artifact !== undefined && doc?.artifact !== null).map(flatten)
    .sort((a, b) => (a.artifactId < b.artifactId ? -1 : a.artifactId > b.artifactId ? 1 : versionNo(a.version) - versionNo(b.version)))
  const byArtifact = new Map()
  for (const record of records) byArtifact.set(record.artifactId, [...(byArtifact.get(record.artifactId) ?? []), record])
  return { present: true, requirementId: requirement.id, records, byArtifact, reason: '' }
}

export const currentOf = (library, artifactId) => list(library.byArtifact.get(artifactId)).filter(record => record.state !== 'superseded').pop()
export const recordFor = (library, artifactId, version) => list(library.byArtifact.get(artifactId)).find(record => record.version === version)

/* ── resolution: an id + version (+ hash) names ONE exact record, or explains why it cannot ───────────────────────────────────────────────── */

/** input: a reference string, an address string, or { artifactId, version, hash12? | sha256? }. */
export function resolveRef(library, input) {
  let want = input
  if (typeof input === 'string') {
    const parsed = parseRef(input)
    const address = parsed.ok ? parsed : parseAddress(input)
    if (!address.ok) return { status: 'malformed', open: false, record: null, message: 'Not an artifact reference (artifact://<id>@<version>#sha256:<12 hex>).' }
    want = address
  }
  if (library?.present !== true) return { status: 'library_absent', open: false, record: null, message: library?.reason || 'The canonical document library is not loaded: no document is claimed.' }
  const versions = list(library.byArtifact.get(want?.artifactId))
  if (versions.length === 0) return { status: 'missing_artifact', open: false, record: null, message: `No artifact ${want?.artifactId ?? ''} is registered.` }
  const record = versions.find(item => item.version === want.version)
  if (record === undefined) return { status: 'missing_version', open: false, record: null, current: currentOf(library, want.artifactId) ?? null, message: `${want.artifactId} has no ${want.version}. Registered: ${versions.map(item => item.version).join(', ')}.` }
  const hash = String(want.hash12 ?? want.sha256 ?? '')
  if (hash !== '' && !record.sha256.startsWith(hash.slice(0, 12))) return { status: 'hash_mismatch', open: false, record, message: `${record.address} is ${record.hash12}, not ${hash.slice(0, 12)}: the reference names different bytes, so it is not opened.` }
  if (record.state === 'invalidated') return { status: 'invalidated', open: true, record, message: `Invalidated: ${record.invalidatedReason || 'marked wrong'}. The exact bytes are shown for the record, not as valid evidence.` }
  if (record.state === 'superseded') {
    const next = parseRef(record.supersededBy)
    return { status: 'superseded', open: true, record, current: currentOf(library, record.artifactId) ?? null, message: `Superseded${next.ok ? ` by ${next.version}` : ''}. This link still opens the exact version it names; the newer version needs an explicit re-point.` }
  }
  return { status: 'current', open: true, record, message: 'Current version.' }
}

/* ── references: every surface asks the same question ───────────────────────────────────────────────────────────────────────────────────────── */

/** Every reference in the library with its record: [{ ref, record }]. */
export function allRefs(library) {
  const out = []
  for (const record of library.records) for (const ref of record.refs) out.push({ ref, record })
  return out
}
const wrap = ({ ref, record }, library) => ({ ref, record, resolution: resolveRef(library, record.ref), refState: ref.state, stale: ref.state !== 'active', provenance: ref.synthetic === true || record.synthetic ? DEMO_PROVENANCE_LABEL : 'Recorded link', synthetic: ref.synthetic === true })

/** The references of one kind and target: `linksFor(lib, 'card', 'task-14')`, `('decision', 'q-9')`, `('run', 'run-1042')`, `('chat', 't-runtime-handoff')`. */
export function linksFor(library, kind, target) {
  if (library?.present !== true) return []
  return allRefs(library).filter(({ ref }) => ref.kind === kind && ref.target === String(target)).map(item => wrap(item, library))
}
export const cardLinks = (library, cardId) => linksFor(library, 'card', cardId)
export const decisionLinks = (library, decisionId) => linksFor(library, 'decision', decisionId)
export const chatLinks = (library, threadId) => linksFor(library, 'chat', threadId)
export const testCaseLinks = (library, cardId, caseId) => linksFor(library, 'test_case', `${cardId}::${caseId}`)
export const releaseLinks = (library, releaseId) => linksFor(library, 'release', releaseId)
export const knowledgeLinks = (library, entryId) => linksFor(library, 'knowledge', entryId)

/** Run evidence: the four slots, each either with the exact linked documents or an honest "not recorded" reason. Never a passing placeholder. */
export function runEvidence(library, runId) {
  const links = linksFor(library, 'run', runId)
  return EVIDENCE_SLOTS.map(slot => {
    const entries = links.filter(item => item.ref.evidenceKind === slot.kind)
    return { kind: slot.kind, label: slot.label, status: entries.length > 0 ? 'recorded' : 'not_recorded', entries, reason: entries.length > 0 ? '' : (library?.present === true ? slot.missing : 'The canonical document library is not loaded: nothing is claimed.') }
  })
}

const KIND_COUNT = Object.freeze({ card: 'cards', decision: 'decisions', run: 'runs', chat: 'chats', test_case: 'tests', release: 'releases', knowledge: 'knowledge' })
/** Linked-record counts of ONE version. `projectId` filters to the references shown under that project; `projects` always counts the projects across the library. */
export function linkedCounts(record, projectId = '') {
  const counts = { cards: 0, decisions: 0, runs: 0, chats: 0, tests: 0, releases: 0, knowledge: 0, total: 0, projects: new Set(record.refs.map(ref => ref.project).filter(Boolean)).size }
  const seen = new Set()
  for (const ref of record.refs) {
    if (ref.kind === 'project' || (projectId !== '' && ref.project !== projectId) || KIND_COUNT[ref.kind] === undefined) continue
    const key = `${ref.kind}:${ref.target}`
    if (seen.has(key)) continue
    seen.add(key)
    counts[KIND_COUNT[ref.kind]] += 1
    counts.total += 1
  }
  return counts
}

/** Project -> Artifacts: one row per (artifact, version) that the project references. A superseded version the project still points at stays visible, flagged. */
export function projectArtifactRows(library, projectId) {
  if (library?.present !== true) return []
  return library.records.filter(record => record.refs.some(ref => ref.project === projectId)).map(record => {
    const own = record.refs.filter(ref => ref.project === projectId)
    return {
      artifactId: record.artifactId, version: record.version, address: record.address, ref: record.ref, recordId: record.recordId, title: record.title, type: record.type, typeLabel: record.typeLabel,
      hash: record.sha256, hash12: record.hash12, bytes: record.bytes, source: record.source.rel || record.source.path, sourcePath: record.source.path, copy: record.source.copy, inline: record.inline,
      state: record.state, stale: record.state !== 'current', supersededBy: record.supersededBy, counts: linkedCounts(record, projectId),
      staleRefs: own.filter(ref => ref.state !== 'active').length,
      provenance: own.some(ref => ref.synthetic) || record.synthetic ? DEMO_PROVENANCE_LABEL : 'Recorded link', synthetic: own.some(ref => ref.synthetic) || record.synthetic,
      routes: record.routes, surfaces: record.surfaces,
    }
  })
}

/** Project -> Decisions: the owner decisions the project's artifacts evidence, grouped by decision id, with the exact versions that back each one. */
export function projectDecisionRecords(library, projectId) {
  if (library?.present !== true) return []
  const byId = new Map()
  for (const item of allRefs(library)) {
    if (item.ref.kind !== 'decision' || item.ref.project !== projectId) continue
    const entry = byId.get(item.ref.target) ?? { id: item.ref.target, title: item.ref.label, affects: [], links: [] }
    for (const area of list(item.ref.affects)) if (!entry.affects.includes(area)) entry.affects.push(area)
    entry.links.push(wrap(item, library))
    byId.set(item.ref.target, entry)
  }
  return [...byId.values()]
}

/** The global library (More -> Drive, proposed): every artifact, ONE row each, with how many projects and records reference it. A projection of the same records. */
export function libraryRows(library) {
  if (library?.present !== true) return []
  return [...library.byArtifact.values()].map(versions => {
    const current = versions.filter(record => record.state !== 'superseded').pop() ?? versions[versions.length - 1]
    return { artifactId: current.artifactId, title: current.title, typeLabel: current.typeLabel, version: current.version, address: current.address, hash12: current.hash12, state: current.state, versions: versions.length, source: current.source.rel, counts: linkedCounts(current), synthetic: current.synthetic }
  })
}

/** A Knowledge entry REFERENCES an artifact: this is what it may store. There is deliberately no `content` field. */
export const knowledgeEntry = (record, curatedTitle) => ({ title: String(curatedTitle ?? record.title), artifactId: record.artifactId, version: record.version, hash12: record.hash12, ref: record.ref })

/** A Knowledge entry as the Knowledge page lists it: knowledgeEntry() (title, artifactId, version, hash12, ref: NO content) plus its own id and why it was curated. Derived from the `knowledge` references
 *  in the library, so an entry is bound to ONE exact artifact version and goes stale with it; there is no separate entry store. */
export function knowledgeCatalog(library) {
  if (library?.present !== true) return []
  return allRefs(library).filter(({ ref }) => ref.kind === 'knowledge').map(item => {
    const link = wrap(item, library)
    return { ...knowledgeEntry(item.record, item.ref.label), id: item.ref.target, why: item.ref.note ?? '', record: item.record, resolution: link.resolution, refState: item.ref.state, stale: link.stale, synthetic: link.synthetic, provenance: link.provenance }
  }).sort((a, b) => (a.record.type < b.record.type ? -1 : a.record.type > b.record.type ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
}

/** The canonical records a chat thread is about, read from its `chat` references: the Project the reference is shown under, and (when the reference names them) the card and the run. Deep links by id, never
 *  copies. One entry per distinct (project, card, run); `via` lists the exact artifact versions that thread cites at that record. */
export function chatContext(library, threadId) {
  const out = new Map()
  for (const item of chatLinks(library, threadId)) {
    const { ref, record } = item
    const key = `${ref.project}\u0000${ref.cardId ?? ''}\u0000${ref.runId ?? ''}`
    const entry = out.get(key) ?? { projectId: ref.project, cardId: ref.cardId ?? '', runId: ref.runId ?? '', via: [] }
    if (!entry.via.some(via => via.address === record.address)) entry.via.push({ address: record.address, ref: record.ref, hash12: record.hash12, title: record.title })
    out.set(key, entry)
  }
  return [...out.values()]
}

/**
 * The cross-app journey as DATA (P03A section 5): chat thread -> its Project / card / run -> the run's recorded evidence -> the same artifact versions -> the Knowledge entries that reference them.
 * Every step carries the canonical id, version and hash it resolved, so one test can prove all surfaces name the same bytes. `status` is honest: a missing link is `missing`, never filled in.
 */
export function journeyFor(library, threadId) {
  const contexts = chatContext(library, threadId).filter(entry => entry.cardId !== '' && entry.runId !== '')
  if (library?.present !== true || contexts.length === 0) return { present: library?.present === true, threadId, status: 'missing', message: library?.present === true ? 'This thread names no card and run.' : (library?.reason || 'The canonical library is not loaded.'), steps: [] }
  const context = contexts[0]
  const evidence = runEvidence(library, context.runId)
  const recorded = evidence.flatMap(slot => slot.entries.map(entry => ({ slot: slot.kind, address: entry.record.address, ref: entry.record.ref, hash12: entry.record.hash12, version: entry.record.version, artifactId: entry.record.artifactId })))
  const onCard = new Set(cardLinks(library, context.cardId).map(link => link.record.address))
  const cited = new Set(context.via.map(via => via.address))
  const shared = recorded.filter(item => cited.has(item.address) && onCard.has(item.address))
  const knowledge = knowledgeCatalog(library).filter(entry => shared.some(item => item.address === `${entry.artifactId}@${entry.version}`))
  return {
    present: true, threadId, status: shared.length > 0 && knowledge.length > 0 ? 'complete' : 'partial', message: '',
    steps: [
      { step: 'chat', id: threadId },
      { step: 'project', id: context.projectId },
      { step: 'card', id: context.cardId },
      { step: 'run', id: context.runId },
      { step: 'evidence', items: recorded },
      { step: 'artifact', items: shared },
      { step: 'knowledge', items: knowledge.map(entry => ({ id: entry.id, address: `${entry.artifactId}@${entry.version}`, hash12: entry.hash12, ref: entry.ref })) },
    ],
  }
}

/** What a surface should show for an unresolved or unavailable link, so no empty list reads as success. */
export const linkStateText = resolution => resolution.message

/* ── content: read the exact version, verify it, never trust it blindly ──────────────────────────────────────────────────────────────────────── */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])
/** SHA-256 of a string's UTF-8 bytes, in plain JS: `crypto.subtle` does not exist on an insecure (plain http) origin, which is how this GUI is often served. */
export function sha256Text(text) {
  const data = new TextEncoder().encode(String(text ?? ''))
  const bits = data.length * 8
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000))
  view.setUint32(padded.length - 4, bits >>> 0)
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const rotr = (x, n) => (x >>> n) | (x << (32 - n))
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0
  }
  return [...h].map(x => x.toString(16).padStart(8, '0')).join('')
}

/**
 * Open the EXACT linked version: resolve, read the record's content from the store (`post` = the panel's own POST helper, `post('/requirement/get', { id })`),
 * and verify the content hashes to the recorded SHA-256. A reference-only record (a large design reference, a licence) has no content to show: it says so
 * and shows the hash and source. Returns { ok, resolution, record, content, verified, message }.
 */
export async function fetchArtifactVersion(post, library, input) {
  const resolution = resolveRef(library, input)
  if (!resolution.open) return { ok: false, resolution, record: resolution.record, content: '', verified: false, message: resolution.message }
  const record = resolution.record
  if (!record.inline) return { ok: true, resolution, record, content: '', verified: false, referenceOnly: true, message: `Reference-only: the content is not stored here. Source ${record.source.rel}; sha256 ${record.sha256}.` }
  let payload
  try { payload = await post('/requirement/get', { id: library.requirementId }) } catch (error) { return { ok: false, resolution, record, content: '', verified: false, message: `The document could not be read: ${String(error?.message ?? error)}` } }
  const doc = list((payload?.requirement ?? payload)?.docs).find(item => item?.id === record.recordId)
  if (doc === undefined) return { ok: false, resolution, record, content: '', verified: false, message: `The store has no record ${record.recordId}.` }
  const content = String(doc.content ?? '')
  const verified = sha256Text(content) === record.sha256
  return { ok: verified, resolution, record, content: verified ? content : '', verified, message: verified ? resolution.message : `Integrity failure: the stored content hashes to ${shortHash(sha256Text(content))}, the record says ${record.hash12}. It is not shown as this version.` }
}
