/* The PURE models behind the document / artifact surfaces (P03A section 4). Every fact comes from doc-links.js, the one read API over the canonical library derived from `/state`;
   nothing here parses a record a second way, stores a copy, or touches the browser. Project -> Artifacts, a card's linked documents, Decisions, Runs & Handoffs, a Chat reference
   and the Drive library all build their rows with the functions below, so one artifact id + version + hash reads the same everywhere.

   Pure: no React, no window, no storage, no clock. The seeding chain takes its `post` as an argument and is the only async function. */

import {
  DEMO_PROVENANCE_NOTE, DRIVE_KNOWLEDGE_BOUNDARY, cardLinks, chatContext, chatLinks, currentOf, decisionLinks, knowledgeCatalog, libraryFromState, libraryRows, projectArtifactRows, projectDecisionRecords, runEvidence,
} from './doc-links.js'
import { buildPath } from './routes.js'

export const DOC_NOT_RECORDED = 'not recorded'
export const DOC_PROVENANCE_NOTE = DEMO_PROVENANCE_NOTE
export const DOC_BOUNDARY = DRIVE_KNOWLEDGE_BOUNDARY
export const DOC_ABSENT_TEXT = 'The canonical document library is not registered in this store, so no document is claimed here.'
export const DOC_REFERENCE_ONLY = 'Reference-only'

const list = value => (Array.isArray(value) ? value : [])
const text = value => String(value ?? '')

/** The state of a version as WORDS (colour is never the only signal). */
export function docStateWords(state) {
  if (state === 'superseded') return { id: 'superseded', text: 'Superseded', tone: 'warn' }
  if (state === 'invalidated') return { id: 'invalidated', text: 'Invalidated', tone: 'alert' }
  if (state === 'current') return { id: 'current', text: 'Current version', tone: 'plain' }
  return { id: 'unknown', text: DOC_NOT_RECORDED, tone: 'warn' }
}

/** `2026-12-14 16:36 UTC`, or "not recorded". */
export function docUtc(ms) {
  const n = Number(ms)
  return Number.isFinite(n) && n > 0 ? `${new Date(n).toISOString().slice(0, 16).replace('T', ' ')} UTC` : DOC_NOT_RECORDED
}

const COUNT_WORDS = Object.freeze([['cards', 'card', 'cards'], ['decisions', 'decision', 'decisions'], ['runs', 'run', 'runs'], ['chats', 'chat thread', 'chat threads'], ['tests', 'test case', 'test cases'], ['releases', 'release', 'releases'], ['knowledge', 'knowledge entry', 'knowledge entries']])
/** "2 cards · 1 decision", or "no linked record". */
export function docCountsText(counts) {
  const parts = COUNT_WORDS.filter(([key]) => Number(counts?.[key]) > 0).map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`)
  return parts.length === 0 ? 'no linked record' : parts.join(' · ')
}

/** Library status: ready, or absent with the honest reason. */
export function docLibraryStatus(library) {
  return library?.present === true
    ? { status: 'ready', present: true, count: library.records.length, message: '' }
    : { status: 'absent', present: false, count: 0, message: library?.reason || DOC_ABSENT_TEXT }
}

/** A signature that changes when (and only when) a record, its state or its references change: a viewer reloads on it, not on every poll. */
export function docLibrarySignature(library) {
  if (library?.present !== true) return 'absent'
  return library.records.map(record => `${record.recordId}:${record.state}:${record.hash12}:${record.refs.length}:${record.refs.filter(ref => ref.state !== 'active').length}`).join('|')
}

/** A Project -> Artifacts row (projectArtifactRows) as the list draws it. */
export function docProjectRowModel(row) {
  const state = docStateWords(row.state)
  return {
    key: `${row.artifactId}@${row.version}`, artifactId: row.artifactId, version: row.version, address: row.address, ref: row.ref, title: row.title, typeLabel: row.typeLabel, hash12: row.hash12, hash: row.hash,
    state, stale: row.stale, staleRefs: row.staleRefs, referenceOnly: row.inline === false, source: row.source === '' ? DOC_NOT_RECORDED : row.source, counts: row.counts,
    countsText: docCountsText(row.counts), provenance: row.synthetic ? row.provenance : '', supersededBy: row.supersededBy,
  }
}

/** Project -> Artifacts: the library's rows for ONE project (projectArtifactRows), as the list draws them. Another project's documents are never in the list. */
export const docProjectArtifactModels = (library, projectId) => projectArtifactRows(library, projectId).map(docProjectRowModel)

/** One link (a `wrap()` result of doc-links.js: card / decision / run / chat) as a row. `open` is the exact reference (id + version + hash) the detail opens. */
export function docLinkModel(item) {
  const record = item.record
  const state = docStateWords(record.state)
  const refStale = item.refState !== undefined && item.refState !== 'active'
  return {
    key: `${item.ref.kind}:${item.ref.target}:${record.address}:${item.ref.evidenceKind ?? ''}`, kind: item.ref.kind, target: item.ref.target, label: text(item.ref.label), evidenceKind: text(item.ref.evidenceKind),
    title: record.title, typeLabel: record.typeLabel, address: record.address, open: record.ref, hash12: record.hash12, version: record.version, state, refStale,
    refStateText: refStale ? `This link is ${item.refState}: it points at ${record.address}, which is not the current version.` : '', referenceOnly: record.inline === false,
    provenance: item.synthetic === true || record.synthetic === true ? item.provenance : '', openable: item.resolution.open === true, message: item.resolution.message,
  }
}
export const docLinkModels = items => list(items).map(docLinkModel)

/** The four evidence slots of one run: recorded entries, or an honest "not recorded" with the reason. Nothing absent reads as passed. */
export function docRunEvidenceModel(library, runId) {
  return runEvidence(library, runId).map(slot => ({ kind: slot.kind, label: slot.label, recorded: slot.status === 'recorded', status: slot.status === 'recorded' ? 'Recorded' : DOC_NOT_RECORDED, reason: slot.reason, entries: docLinkModels(slot.entries) }))
}

/** Project -> Decisions: the owner decisions the project's artifacts evidence. */
export function docDecisionModels(library, projectId) {
  return projectDecisionRecords(library, projectId).map(entry => ({ id: entry.id, title: text(entry.title), affects: list(entry.affects), links: docLinkModels(entry.links) }))
}

/** The distinct chat threads the library references, with their links (the Chat page without a chosen thread, and the Drive library, read this). */
export function docChatThreadModels(library) {
  if (library?.present !== true) return []
  const targets = []
  for (const record of library.records) for (const ref of record.refs) if (ref.kind === 'chat' && !targets.includes(ref.target)) targets.push(ref.target)
  return targets.map(threadId => ({ threadId, links: docLinkModels(chatLinks(library, threadId)) }))
}

export const docCardModels = (library, cardId) => docLinkModels(cardLinks(library, cardId))
export const docThreadModels = (library, threadId) => docLinkModels(chatLinks(library, threadId))

/* ── Knowledge: curated REFERENCES to canonical artifact versions (never copies) ──────────────────────────────────────────────────────────────── */

export const DOC_KNOWLEDGE_PROVENANCE_NOTE = DEMO_PROVENANCE_NOTE
export const DOC_KNOWLEDGE_NOT_COPY = 'An entry stores a title, the artifact id and version, and why it was curated. It stores no content: opening it shows the same exact version, hash and source as Drive and every Project.'
export const DOC_KNOWLEDGE_ABSENT_TEXT = 'The canonical document library is not registered in this store, so no Knowledge entry can be shown. Nothing here is a copy and nothing is claimed.'

/** One curated entry as the Knowledge page draws it. `open` is the exact reference (id + version + hash) the detail opens. */
export function docKnowledgeEntryModel(entry) {
  const state = docStateWords(entry.record.state)
  const refStale = entry.refState !== 'active'
  return {
    key: entry.id, id: entry.id, title: entry.title, why: entry.why === '' ? DOC_NOT_RECORDED : entry.why, artifactId: entry.artifactId, version: entry.version, address: `${entry.artifactId}@${entry.version}`, open: entry.ref, hash12: entry.hash12,
    docTitle: entry.record.title, typeLabel: entry.record.typeLabel, state, stale: refStale || entry.record.state !== 'current', referenceOnly: entry.record.inline === false,
    staleText: refStale ? `This entry points at ${entry.artifactId}@${entry.version}, which is ${entry.record.state === 'current' ? entry.refState : entry.record.state}; it still opens exactly that version until it is re-pointed.` : entry.record.state !== 'current' ? `The artifact version it names is ${entry.record.state}.` : '',
    openable: entry.resolution.open === true, message: entry.resolution.message, provenance: entry.synthetic ? entry.provenance : '',
  }
}

/** The Knowledge page: entries grouped by the document type of what they reference. `selected` (a deep-linked entry id) says whether it exists, so an unknown id is shown as unknown, not as empty. */
export function docKnowledgeModel(library, { entry = '' } = {}) {
  const status = docLibraryStatus(library)
  const entries = knowledgeCatalog(library).map(docKnowledgeEntryModel)
  const groups = []
  for (const item of entries) {
    const group = groups.find(candidate => candidate.label === item.typeLabel) ?? (groups.push({ label: item.typeLabel, entries: [] }), groups[groups.length - 1])
    group.entries.push(item)
  }
  const wanted = text(entry)
  return {
    ...status, entries, groups, total: entries.length, boundary: DOC_BOUNDARY, provenanceNote: DOC_KNOWLEDGE_PROVENANCE_NOTE, notCopy: DOC_KNOWLEDGE_NOT_COPY,
    countText: status.present ? `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} · ${groups.length} group${groups.length === 1 ? '' : 's'}` : '',
    selected: wanted === '' ? { id: '', found: true } : { id: wanted, found: entries.some(item => item.id === wanted) },
  }
}
export const docDecisionLinkModels = (library, decisionId) => docLinkModels(decisionLinks(library, decisionId))

/** The Drive page: the same canonical records, ONE row each (the current version), with the version count and the linked-record counts. */
export function driveModel(library) {
  const status = docLibraryStatus(library)
  const rows = libraryRows(library).map(row => {
    const current = currentOf(library, row.artifactId)
    const state = docStateWords(row.state)
    return {
      key: row.artifactId, artifactId: row.artifactId, title: row.title, typeLabel: row.typeLabel, version: row.version, address: row.address, ref: current?.ref ?? row.address, hash12: row.hash12, state, versions: row.versions,
      source: row.source === '' ? DOC_NOT_RECORDED : row.source, referenceOnly: current?.inline === false, counts: row.counts, countsText: docCountsText(row.counts), projects: row.counts.projects,
      provenance: row.synthetic ? 'Demonstration provenance' : '',
    }
  })
  return {
    ...status, rows, total: rows.length, versions: status.present ? library.records.length : 0, provenanceNote: DOC_PROVENANCE_NOTE, boundary: DOC_BOUNDARY,
    countText: status.present ? `${rows.length} artifact${rows.length === 1 ? '' : 's'} · ${library.records.length} version${library.records.length === 1 ? '' : 's'}` : '',
  }
}

/* ── the detail of ONE exact version ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const KIND_LABEL = Object.freeze({ project: 'Project', card: 'Work item', decision: 'Decision', run: 'Run', chat: 'Chat thread', test_case: 'Test case', release: 'Release', knowledge: 'Knowledge entry' })
const EVIDENCE_LABEL = Object.freeze({ result_report: 'result report', test_output: 'test output', screenshot: 'screenshot', review: 'review evidence' })
const ROUTABLE = value => /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/.test(text(value))

/**
 * Where a reference's target opens: { surfaceId, path, enabled, reason }. `path` is the correctly filtered record by canonical id (a deep link, never a copy), '' when this kind has no destination here.
 * `scope.isAvailable(surfaceId)` (optional) lets the host say a destination's app is unavailable (disabled / not installed): the link is then NOT offered as a working one, and `reason` says why. The
 * canonical record itself is untouched; only the shortcut is withheld, so a dependent action fails closed and explained instead of silently navigating into nothing.
 */
export function docRefDestination(ref, scope = {}, override = {}) {
  const base = { workspaceId: scope.workspaceId, locationId: scope.locationId }
  const safe = build => { try { return build() } catch { return '' } }
  const kind = override.kind ?? ref.kind
  const target = text(override.target ?? ref.target)
  const project = text(override.project ?? ref.project)
  const none = { surfaceId: '', path: '', enabled: true, reason: '' }
  if ((kind === 'card' || kind === 'chat' || kind === 'knowledge') && !ROUTABLE(target)) return none
  if (project !== '' && !ROUTABLE(project)) return none
  let surfaceId = ''
  let path = ''
  if (kind === 'card' && project !== '') { surfaceId = 'project'; path = safe(() => buildPath({ ...base, surfaceId, params: { projectId: project }, query: { view: 'work-items', workItem: target } })) }
  else if (kind === 'run' && project !== '') { surfaceId = 'project'; path = safe(() => buildPath({ ...base, surfaceId, params: { projectId: project }, query: { view: 'runs' } })) }
  else if (kind === 'project' && project !== '') { surfaceId = 'project'; path = safe(() => buildPath({ ...base, surfaceId, params: { projectId: project }, query: { view: 'artifacts' } })) }
  else if (kind === 'chat') { surfaceId = 'chat-group'; path = safe(() => buildPath({ ...base, surfaceId, params: { threadId: target } })) }
  else if (kind === 'knowledge') { surfaceId = 'knowledge'; path = safe(() => buildPath({ ...base, surfaceId, query: { entry: target } })) }
  else if (kind === 'decision' && /^(q|ai-req)-[A-Za-z0-9-]+$/.test(target)) { surfaceId = 'inbox'; path = safe(() => buildPath({ ...base, surfaceId, query: { tab: 'needs-you', item: target } })) }
  if (path === '') return none
  const verdict = typeof scope.isAvailable === 'function' ? scope.isAvailable(surfaceId) : true
  if (verdict === true || verdict === undefined) return { surfaceId, path, enabled: true, reason: '' }
  return { surfaceId, path: '', enabled: false, reason: typeof verdict === 'string' && verdict !== '' ? verdict : `The app that opens this ${KIND_LABEL[kind] ?? kind} is not available, so the shortcut is withheld. The record itself is unchanged and stays in the canonical library.` }
}

/** Where a reference's target opens (the correctly filtered record), or '' when it has no destination here or its app is unavailable (see docRefDestination). */
export const docRefPath = (ref, scope = {}) => docRefDestination(ref, scope).path

/** The canonical records a chat thread is about (its Project, card and run), each as a deep link BY ID with the artifact versions the thread cites there. Never a copy of a record. */
export function docThreadContextModels(library, threadId, scope = {}) {
  const contexts = chatContext(library, threadId)
  /* A project-only reference is implied by a more specific one for the same project: show the specific one. */
  const shown = contexts.filter(entry => entry.cardId !== '' || !contexts.some(other => other.projectId === entry.projectId && other.cardId !== ''))
  return shown.map(entry => {
    const project = docRefDestination({}, scope, { kind: 'project', project: entry.projectId, target: entry.projectId })
    const card = entry.cardId === '' ? null : docRefDestination({}, scope, { kind: 'card', project: entry.projectId, target: entry.cardId })
    const run = entry.runId === '' ? null : docRefDestination({}, scope, { kind: 'run', project: entry.projectId, target: entry.runId })
    return {
      key: `${entry.projectId}:${entry.cardId}:${entry.runId}`, projectId: entry.projectId, cardId: entry.cardId, runId: entry.runId, via: entry.via,
      project, card, run, linkedText: entry.cardId === '' ? `Project ${entry.projectId}` : `Project ${entry.projectId} · work item ${entry.cardId}${entry.runId !== '' ? ` · run ${entry.runId}` : ''}`,
    }
  })
}

/** What the detail shows for one record: identity, state, hash, source, references. `result` is a fetchArtifactVersion() result; `library` the library it resolved against. */
export function docDetailModel(result, library, scope = {}) {
  const resolution = result?.resolution
  const record = result?.record ?? resolution?.record ?? null
  if (record === null || record === undefined) {
    return { status: 'unavailable', title: 'Document not available', message: text(result?.message || resolution?.message || 'This reference does not name a registered document version.'), record: null, facts: [], references: [], versions: [], content: { kind: 'none', text: '' } }
  }
  const state = docStateWords(record.state)
  const refs = list(record.refs)
  const content = result?.referenceOnly === true
    ? { kind: 'reference_only', text: '', label: DOC_REFERENCE_ONLY, message: text(result.message) }
    : result?.ok === true && result.verified === true ? { kind: 'verified', text: text(result.content), label: 'Content verified against the recorded SHA-256', message: '' }
      : { kind: 'failed', text: '', label: 'Content not shown', message: text(result?.message || 'The content could not be verified.') }
  const versions = list(library?.byArtifact?.get(record.artifactId)).map(item => ({ version: item.version, address: item.address, ref: item.ref, state: docStateWords(item.state), current: item.version === record.version }))
  return {
    status: resolution?.status ?? 'unknown', open: resolution?.open === true, title: record.title, record, state, message: text(resolution?.message), content, versions, synthetic: record.synthetic === true,
    provenance: record.synthetic === true || refs.some(ref => ref.synthetic === true) ? DOC_PROVENANCE_NOTE : '',
    facts: [
      ['Type', record.typeLabel], ['Artifact ID', record.artifactId], ['Version', record.version], ['State', state.text], ['SHA-256', record.sha256], ['Reference', record.ref],
      ['Source', record.source?.rel || DOC_NOT_RECORDED], ['Checked-in copy', record.source?.copy || DOC_NOT_RECORDED], ['Size', Number.isFinite(Number(record.bytes)) && Number(record.bytes) > 0 ? `${record.bytes} bytes` : DOC_NOT_RECORDED],
      ['Registered', docUtc(record.createdAt)], ['Updated', docUtc(record.updatedAt)], ['Supersedes', record.supersedes || 'none'], ['Superseded by', record.supersededBy || 'none'],
      ...(record.invalidatedReason ? [['Invalidated because', record.invalidatedReason]] : []),
      ['Affects', list(record.surfaces).length === 0 ? DOC_NOT_RECORDED : list(record.surfaces).join(', ')],
    ],
    references: refs.map((ref, index) => ({
      key: `${ref.kind}:${ref.target}:${index}`, kind: ref.kind, kindText: KIND_LABEL[ref.kind] ?? text(ref.kind), target: text(ref.target), label: text(ref.label), project: text(ref.project),
      state: text(ref.state || 'active'), stale: ref.state !== undefined && ref.state !== 'active', synthetic: ref.synthetic === true,
      evidence: ref.evidenceKind ? EVIDENCE_LABEL[ref.evidenceKind] ?? text(ref.evidenceKind) : '', affects: list(ref.affects), why: ref.kind === 'knowledge' ? text(ref.note) : '', ...(() => {
        const to = docRefDestination(ref, scope)
        const card = ref.kind === 'chat' && ref.cardId ? docRefDestination({}, scope, { kind: 'card', project: ref.project, target: ref.cardId }) : null
        return { path: to.path, disabledReason: to.enabled ? '' : to.reason, cardId: text(ref.cardId), runId: text(ref.runId), cardPath: card?.path ?? '', cardDisabledReason: card !== null && !card.enabled ? card.reason : '' }
      })(),
    })),
  }
}

/* ── seeding: one click, three admin POSTs in order, idempotent, fail-closed ──────────────────────────────────────────────────────────────────── */

export const DOC_SEED_STEPS = Object.freeze([
  Object.freeze({ id: 'fixture', path: '/demo/heymogul/seed', label: 'Seed the synthetic demo fixture' }),
  Object.freeze({ id: 'sync', path: '/artifact-library/sync', label: 'Register the canonical document library' }),
  Object.freeze({ id: 'links', path: '/demo/heymogul/artifact-links', label: 'Link the documents to the demonstration records' }),
])

/** The sentence a failed step becomes. A refusal is shown as what it is; nothing is reported as seeded. */
export function docSeedFailure(error) {
  const status = Number(error?.status)
  const reason = text(error?.message || error?.payload?.message || error)
  if (status === 401 || status === 403) return `Refused: seeding is an admin action and this session is not an admin (${reason}).`
  if (status === 404) return `Not available: ${reason}`
  return `Failed: ${reason}`
}

/**
 * Run the chain: fixture (when `fixture` is true) -> library sync -> demonstration links. Every step is idempotent, so a repeat is harmless; the chain stops at the first failure and the
 * steps after it are reported "not run". `post(path, body)` is the panel's own authenticated POST (client().api); nothing is written from the browser itself.
 */
export async function docSeedChain(post, { fixture = true } = {}) {
  const steps = []
  let failed = false
  for (const step of DOC_SEED_STEPS) {
    if (step.id === 'fixture' && fixture !== true) continue
    if (failed) { steps.push({ id: step.id, label: step.label, status: 'not_run', message: 'Not run: an earlier step failed.' }); continue }
    try {
      const body = await post(step.path, {})
      const refused = list(body?.report?.refused).length + list(body?.refused).length
      if (body?.ok === false || refused > 0) throw Object.assign(new Error(text(body?.message || body?.reason || `${refused} item(s) refused`)), { status: 422 })
      const detail = step.id === 'fixture' ? (body?.seeded === true ? `Created ${body.created ?? 0} cards.` : text(body?.reason || 'Already present.'))
        : step.id === 'sync' ? `${list(body?.report?.created).length} registered, ${list(body?.report?.unchanged).length} unchanged.` : `${Number(body?.added) || 0} added, ${Number(body?.existed) || 0} already linked.`
      steps.push({ id: step.id, label: step.label, status: 'done', message: detail })
    } catch (error) {
      failed = true
      steps.push({ id: step.id, label: step.label, status: 'failed', message: docSeedFailure(error) })
    }
  }
  const bad = steps.find(step => step.status === 'failed')
  return { ok: !failed, steps, message: failed ? `${bad.label}: ${bad.message} Nothing after this step was run. Running it again is safe.` : 'The demonstration is seeded and its documents are registered and linked.' }
}

/** The library of a `/state` object: the same derivation (doc-links.js) every surface uses. */
export const docLibraryOf = state => libraryFromState(state)
