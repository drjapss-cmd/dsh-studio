// P03A section 4 + section 5 tests 9, 10, 11: the UI wiring of the canonical document / artifact library (the documents worker's backend and pure API are tested in
// p03a-traceability.test.mjs). Here: the pure models behind every surface, a server render (react-dom/server + provideClient with a fake client) of Project -> Artifacts,
// Decisions, Runs & Handoffs, the card's Relations, a Chat reference, the Drive page, the detail view, and the structural pins (every surface calls the doc-links.js API
// over the SAME library; nothing is a local copy; nothing is browser-local). Clicks, focus and the persisted round trip need a browser: tools/visual smoke job.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DEMO_LINKS, invalidateVersion, seedDemoLinks, syncLibrary } from '../src/host/artifact-library.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import * as links from '../web/src/studio/hm/doc-links.js'
import * as model from '../web/src/studio/hm/doc-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const ROOT = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, ROOT), 'utf8')
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const route = (surfaceId, params = {}, query = {}) => { const parsed = parsePath(buildPath({ ...S, surfaceId, params, query })); assert.equal(parsed.ok, true); return parsed }
const html = element => renderToStaticMarkup(element)
const noop = () => {}
const LIB = links.LIBRARY_REQUIREMENT_ID

/* ── a REAL library: the manifest registered and linked by the host code into a temp store, then read back as /state would publish it ───────────────────────────────────── */

const manifest = JSON.parse(read('docs/heymogul-parity/MANIFEST.json'))
const readCopy = path => (existsSync(new URL(path, ROOT)) ? readFileSync(new URL(path, ROOT)) : null)
const card = (id, project, extra = {}) => ({ id, title: id, status: 'dev', project, history: [], comments: [], checklist: [], cases: [], artifacts: [], tags: [], v8: { prior_run_ids: [] }, ...extra })

async function seeded() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-p03a-ui-'))
  const store = new StudioStore(join(dir, 's.json'), { dbFile: join(dir, 's.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  await store.ready
  await store.mutate(state => {
    state.config.projects = ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'].map(id => ({ id, key: id.slice(5, 8).toUpperCase(), name: id, lead: '', description: '', status: 'active', iterations: [] }))
    state.tasks.push(card('task-14', 'proj-runtime', { v8: { prior_run_ids: ['run-1042'] } }), card('task-15', 'proj-runtime'), card('task-16', 'proj-runtime'), card('story-typed-handoffs', 'proj-runtime'))
  })
  await syncLibrary(store, manifest, readCopy, { now: () => 1_800_000_000_000 })
  await seedDemoLinks(store, { now: () => 1_800_000_001_000 })
  return { store, snapshot: () => JSON.parse(JSON.stringify(store.snapshot())) }
}
/** What GET /state publishes of a requirement document: the length, not the body. */
const published = snapshot => ({
  ...snapshot,
  requirements: snapshot.requirements.map(requirement => ({ ...requirement, docs: requirement.docs.map(doc => ({ ...doc, contentLength: String(doc.content ?? '').length, content: '' })) })),
})
const ctx = await seeded()
const fullSnapshot = ctx.snapshot()
const STATE = { ...published(fullSnapshot), tasks: [], config: { projects: fullSnapshot.config.projects } }
const LIBRARY = links.libraryFromState(STATE)
const post = async (path, body) => {
  assert.equal(path, '/requirement/get')
  return { ok: true, requirement: fullSnapshot.requirements.find(item => item.id === body.id) }
}
const spec = links.currentOf(LIBRARY, 'art-parity-spec')

async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {}, api: post })
  const views = await import('../web/src/studio/hm/doc-views.js')
  const drive = await import('../web/src/studio/hm/panel-drive.js')
  const tabs = await import('../web/src/studio/hm/project-tabs.js')
  const detail = await import('../web/src/studio/hm/card-detail.js')
  const page = await import('../web/src/studio/hm/projects-page.js')
  const scaffolds = await import('../web/src/studio/hm/scaffolds.js')
  const workbench = await import('../web/src/studio/hm/workbench-views.js')
  return { ...views, ...drive, ...tabs, ...detail, ...page, ...scaffolds, ...workbench }
}
const attr = (markup, name) => [...markup.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map(match => match[1])
const opened = markup => [...new Set(attr(markup, 'data-hm-doc-open'))]
const hash12Of = markup => [...markup.matchAll(/sha256 ([0-9a-f]{12})/g)].map(match => match[1])

/* ═══ 1. the pure models ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

test('models: state words are text, counts are words, times are UTC or "not recorded"', () => {
  assert.deepEqual(model.docStateWords('current'), { id: 'current', text: 'Current version', tone: 'plain' })
  assert.equal(model.docStateWords('superseded').text, 'Superseded')
  assert.equal(model.docStateWords('invalidated').text, 'Invalidated')
  assert.equal(model.docStateWords('nonsense').text, model.DOC_NOT_RECORDED, 'an unknown state is never "current"')
  assert.equal(model.docCountsText({ cards: 2, decisions: 1, runs: 0, chats: 1, tests: 0, releases: 0 }), '2 cards · 1 decision · 1 chat thread')
  assert.equal(model.docCountsText({ cards: 0 }), 'no linked record')
  assert.equal(model.docUtc(0), 'not recorded')
  assert.equal(model.docUtc(Date.UTC(2026, 11, 14, 16, 36)), '2026-12-14 16:36 UTC')
  assert.equal(model.docLibraryStatus(null).present, false)
  assert.match(model.docLibraryStatus(null).message, /not registered/)
  assert.equal(model.docLibraryStatus(LIBRARY).status, 'ready')
})

test('models: the signature changes with a record, a state or a reference, and not with the poll', () => {
  const a = model.docLibrarySignature(links.libraryFromState(STATE))
  assert.equal(a, model.docLibrarySignature(links.libraryFromState({ ...STATE })), 'a new state object with the same library is the same signature')
  assert.equal(model.docLibrarySignature(links.libraryFromState({ requirements: [] })), 'absent')
  const changed = published(JSON.parse(JSON.stringify(fullSnapshot)))
  changed.requirements.find(item => item.id === LIB).docs[0].artifact.state = 'invalidated'
  assert.notEqual(model.docLibrarySignature(links.libraryFromState(changed)), a)
})

test('models: every surface builds its rows from the SAME records (id + version + hash12 agree across project, card, decision, run, chat and drive)', () => {
  const want = { id: spec.artifactId, version: spec.version, hash12: spec.hash12 }
  const project = model.docProjectArtifactModels(LIBRARY, 'proj-runtime').find(row => row.artifactId === 'art-parity-spec')
  const card14 = model.docCardModels(LIBRARY, 'task-14').find(row => row.address === spec.address)
  const decision = model.docDecisionLinkModels(LIBRARY, 'q-9').find(row => row.address === spec.address)
  const chat = model.docThreadModels(LIBRARY, 'thread-runtime-planning').find(row => row.address === spec.address)
  const drive = model.driveModel(LIBRARY).rows.find(row => row.artifactId === 'art-parity-spec')
  for (const row of [project, card14, decision, chat, drive]) {
    assert.ok(row !== undefined)
    assert.equal(row.address, `${want.id}@${want.version}`)
    assert.equal(row.hash12, want.hash12)
  }
  assert.equal(new Set([project.ref, card14.open, decision.open, chat.open, drive.ref]).size, 1, 'every surface opens the ONE reference artifact://id@version#sha256:hash12')
  assert.equal(project.ref, links.formatRef({ artifactId: spec.artifactId, version: spec.version, sha256: spec.sha256 }))
})

test('models: project rows are only that project\'s documents, with counts, source, and reference-only called out', () => {
  const rows = model.docProjectArtifactModels(LIBRARY, 'proj-runtime')
  assert.deepEqual(rows.map(row => row.artifactId), links.projectArtifactRows(LIBRARY, 'proj-runtime').map(row => row.artifactId))
  assert.ok(rows.length >= 10)
  const spec = rows.find(row => row.artifactId === 'art-parity-spec')
  assert.ok(spec.counts.cards >= 2 && spec.counts.decisions >= 1 && spec.counts.chats >= 1)
  assert.match(spec.countsText, /cards/)
  assert.equal(spec.provenance, 'Demonstration provenance')
  assert.ok(spec.source.endsWith('.md'))
  assert.deepEqual(model.docProjectArtifactModels(LIBRARY, 'proj-q4-credentialing').map(row => row.artifactId), ['art-prompt-p03a'], 'another project sees only its own link')
  assert.deepEqual(model.docProjectArtifactModels(LIBRARY, 'proj-nope'), [])
  assert.deepEqual(model.docProjectArtifactModels(links.libraryFromState(null), 'proj-runtime'), [], 'an absent library lists nothing')
  const referenceOnly = LIBRARY.records.filter(record => !record.inline)
  assert.ok(referenceOnly.length > 0, 'the manifest has reference-only entries (design references, licence)')
  assert.ok(model.driveModel(LIBRARY).rows.filter(row => row.referenceOnly).length > 0)
})

test('models: run evidence is recorded or "not recorded" per slot, never passed by default', () => {
  const slots = model.docRunEvidenceModel(LIBRARY, 'run-1042')
  assert.deepEqual(slots.map(slot => [slot.kind, slot.recorded]), [['result_report', true], ['test_output', true], ['screenshot', false], ['review', false]])
  assert.deepEqual(slots.filter(slot => !slot.recorded).map(slot => slot.status), ['not recorded', 'not recorded'])
  assert.match(slots[3].reason, /never shown as passed/)
  assert.equal(slots[0].entries[0].evidenceKind, 'result_report')
  const none = model.docRunEvidenceModel(LIBRARY, 'run-nope')
  assert.ok(none.every(slot => !slot.recorded && slot.status === 'not recorded'))
  const absent = model.docRunEvidenceModel(links.libraryFromState(null), 'run-1042')
  assert.ok(absent.every(slot => !slot.recorded && /not loaded/.test(slot.reason)))
})

test('models: decisions, chat threads and refs resolve to a destination only where one exists', () => {
  const decisions = model.docDecisionModels(LIBRARY, 'proj-runtime')
  assert.deepEqual(decisions.map(item => item.id).sort(), ['ai-req-7', 'owner-dec-doc-traceability', 'owner-dec-no-production', 'owner-dec-studio-placement', 'owner-dec-template-boundary', 'q-9'])
  assert.ok(decisions.find(item => item.id === 'owner-dec-template-boundary').affects.includes('templates'))
  assert.deepEqual(model.docChatThreadModels(LIBRARY).map(item => item.threadId).sort(), ['t-runtime-handoff', 'thread-runtime-planning'])
  const at = (kind, target, project = 'proj-runtime') => model.docRefPath({ kind, target, project }, S)
  assert.match(at('card', 'task-14'), /\/projects\/proj-runtime\?view=work-items&workItem=task-14$/)
  assert.match(at('run', 'run-1042'), /\/projects\/proj-runtime\?view=runs$/)
  assert.match(at('chat', 't-runtime-handoff'), /\/chat\/group\/t-runtime-handoff$/)
  assert.match(at('decision', 'q-9'), /\/inbox\?tab=needs-you&item=q-9$/)
  assert.equal(at('decision', 'owner-dec-no-production'), '', 'an owner decision has no inbox item: no fabricated destination')
  assert.equal(at('test_case', 'a::b'), '')
  assert.equal(model.docRefPath({ kind: 'card', target: 'x y', project: 'proj-runtime' }, S), '', 'an id that cannot be routed has no path')
})

test('detail model: the exact version, verified content, reference-only, an integrity failure, superseded and invalidated, a missing version', async () => {
  const verified = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, spec.ref), LIBRARY, S)
  assert.equal(verified.content.kind, 'verified')
  assert.equal(links.sha256Text(verified.content.text), spec.sha256, 'the shown content hashes to the recorded SHA-256')
  assert.equal(verified.facts.find(([label]) => label === 'SHA-256')[1], spec.sha256)
  assert.equal(verified.facts.find(([label]) => label === 'Reference')[1], spec.ref)
  assert.ok(verified.references.length >= 5)
  assert.ok(verified.provenance.startsWith('Demonstration provenance'))

  const refOnly = LIBRARY.records.find(record => !record.inline)
  const detail = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, refOnly.ref), LIBRARY, S)
  assert.equal(detail.content.kind, 'reference_only')
  assert.equal(detail.content.label, 'Reference-only')
  assert.equal(detail.content.text, '')
  assert.match(detail.content.message, /sha256 [0-9a-f]{64}/)

  // tampered store content: the bytes are NOT shown as this version
  const tampered = async () => ({ ok: true, requirement: { ...fullSnapshot.requirements.find(item => item.id === LIB), docs: fullSnapshot.requirements.find(item => item.id === LIB).docs.map(doc => (doc.id === spec.recordId ? { ...doc, content: `${doc.content}x` } : doc)) } })
  const failed = model.docDetailModel(await links.fetchArtifactVersion(tampered, LIBRARY, spec.ref), LIBRARY, S)
  assert.equal(failed.content.kind, 'failed')
  assert.equal(failed.content.text, '')
  assert.match(failed.content.message, /Integrity failure/)

  // a reference that names a different hash is not opened
  const wrong = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, `artifact://${spec.artifactId}@${spec.version}#sha256:${'0'.repeat(12)}`), LIBRARY, S)
  assert.equal(wrong.record.address, spec.address)
  assert.equal(wrong.status, 'hash_mismatch')
  assert.equal(wrong.content.kind, 'failed')
  const missing = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, 'art-parity-spec@v9'), LIBRARY, S)
  assert.equal(missing.status, 'unavailable')
  assert.match(missing.message, /no v9/)
  const malformed = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, 'not a ref'), LIBRARY, S)
  assert.equal(malformed.record, null)
  const absent = model.docDetailModel(await links.fetchArtifactVersion(post, links.libraryFromState(null), spec.ref), links.libraryFromState(null), S)
  assert.equal(absent.record, null)
  assert.match(absent.message, /not loaded|not registered/)
})

test('detail model: a version that is invalidated or superseded opens the exact bytes WITH the explicit state (history is not rewritten)', async () => {
  const fresh = await seeded()
  await invalidateVersion(fresh.store, { artifactId: 'art-prompt-p04', version: 'v1', reason: 'the contract was wrong' })
  const snap = fresh.snapshot()
  const state = published(snap)
  const library = links.libraryFromState(state)
  const read = async (path, body) => ({ ok: true, requirement: snap.requirements.find(item => item.id === body.id) })
  const record = links.recordFor(library, 'art-prompt-p04', 'v1')
  const detail = model.docDetailModel(await links.fetchArtifactVersion(read, library, record.ref), library, S)
  assert.equal(detail.status, 'invalidated')
  assert.equal(detail.state.id, 'invalidated')
  assert.equal(detail.content.kind, 'verified', 'the exact bytes are still readable')
  assert.match(detail.message, /Invalidated: the contract was wrong/)
  assert.equal(detail.facts.find(([label]) => label === 'Invalidated because')[1], 'the contract was wrong')
  const row = model.docProjectArtifactModels(library, 'proj-runtime').find(item => item.artifactId === 'art-prompt-p04') ?? model.docCardModels(library, 'task-16').find(item => item.address === 'art-prompt-p04@v1')
  assert.equal(row.state.id, 'invalidated')
  assert.ok(row.refStale === true || row.stale === true)
})

/* ═══ 2. the seeding chain: one click, three admin POSTs in order, idempotent, fail-closed ══════════════════════════════════════════════════════════════════════ */

test('seeding: the chain posts seed, sync, links in that order and reports each step', async () => {
  const calls = []
  const reply = { '/demo/heymogul/seed': { ok: true, seeded: true, created: 23 }, '/artifact-library/sync': { ok: true, report: { created: new Array(17).fill(0), unchanged: [], refused: [] } }, '/demo/heymogul/artifact-links': { ok: true, added: 33, existed: 0, refused: [] } }
  const done = await model.docSeedChain(async path => { calls.push(path); return reply[path] })
  assert.deepEqual(calls, ['/demo/heymogul/seed', '/artifact-library/sync', '/demo/heymogul/artifact-links'])
  assert.equal(done.ok, true)
  assert.deepEqual(done.steps.map(step => [step.id, step.status]), [['fixture', 'done'], ['sync', 'done'], ['links', 'done']])
  assert.match(done.steps[1].message, /17 registered/)
  assert.deepEqual(model.DOC_SEED_STEPS.map(step => step.path), calls, 'the steps ARE the three admin routes in order')
  // the documents-only variant (the fixture already exists)
  const again = []
  const docs = await model.docSeedChain(async path => { again.push(path); return reply[path] }, { fixture: false })
  assert.deepEqual(again, ['/artifact-library/sync', '/demo/heymogul/artifact-links'])
  assert.equal(docs.ok, true)
  // idempotent: an "already present" answer is a success, said as such
  const idem = await model.docSeedChain(async path => (path === '/demo/heymogul/seed' ? { ok: true, seeded: false, reason: 'The HeyMogul demo fixture is already present.' } : reply[path]))
  assert.equal(idem.ok, true)
  assert.match(idem.steps[0].message, /already present/)
})

test('seeding: FAIL-CLOSED. A refused or failing step stops the chain, the later steps are "not run", and the message names the step (a non-admin is told so)', async () => {
  const calls = []
  const denied = Object.assign(new Error('admin only'), { status: 403 })
  const out = await model.docSeedChain(async path => { calls.push(path); if (path === '/artifact-library/sync') throw denied; return { ok: true, seeded: true, created: 1 } })
  assert.deepEqual(calls, ['/demo/heymogul/seed', '/artifact-library/sync'], 'the links step was never called')
  assert.equal(out.ok, false)
  assert.deepEqual(out.steps.map(step => step.status), ['done', 'failed', 'not_run'])
  assert.match(out.steps[1].message, /admin action/)
  assert.match(out.message, /Register the canonical document library/)
  assert.match(out.message, /Running it again is safe/)
  // an ok:false body and a body with refused items are failures too (HTTP 200 is not enough)
  const refused = await model.docSeedChain(async path => (path === '/demo/heymogul/artifact-links' ? { ok: true, added: 1, refused: [{ artifact: 'x', code: 'unknown_artifact' }] } : { ok: true, seeded: false, reason: 'already', report: { created: [], unchanged: [], refused: [] } }))
  assert.equal(refused.ok, false)
  assert.equal(refused.steps[2].status, 'failed')
  const nothing = await model.docSeedChain(async () => { throw new Error('offline') })
  assert.deepEqual(nothing.steps.map(step => step.status), ['failed', 'not_run', 'not_run'])
  assert.match(nothing.steps[0].message, /^Failed: offline/)
  assert.equal(model.docSeedFailure(Object.assign(new Error('x'), { status: 401 })).startsWith('Refused: seeding is an admin action'), true)
})

/* ═══ 3. server render of every surface ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

const tabProps = (projectId, extra = {}) => ({ route: route('project', { projectId }, { view: 'artifacts' }), navigate: noop, state: STATE, projectId, ...extra })
const withTasks = (state = STATE) => ({
  ...state,
  tasks: [
    { id: 'task-14', code: 'RUN-014', title: 'Implement return-handoff contract', type: 'task', parent: '', project: 'proj-runtime', status: 'review', blocked: null, blockedReason: '', dependsOn: [], links: [], rootType: 'pm_project', board: { column: 'in_review' }, artifacts: [], updatedAt: 1_800_000_000_000, v8: { head_commit_sha: 'a'.repeat(40), dod_gate: { status: 'Passed' }, prior_run_ids: ['run-1042'], cancelled: null, current_job_id: 'JOB-CODE-REVIEW' }, v8view: { blockers_open: [] } },
  ],
  config: { projects: [{ id: 'proj-runtime', key: 'RUN', name: 'HeyMogul Agent Runtime', lead: 'PM Coordinator', description: 'software_delivery · synthetic fixture', status: 'active' }, { id: 'proj-community-education', key: 'EDU', name: 'Spring Community Education', lead: 'Marketing lead', description: 'marketing_campaign · synthetic fixture', status: 'active' }] },
})

test('Project -> Artifacts: type, version, hash, source and linked-record counts, labelled demonstration provenance; each row opens its exact version', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectArtifacts, tabProps('proj-runtime', { state: withTasks() })))
  const rows = model.docProjectArtifactModels(LIBRARY, 'proj-runtime')
  assert.match(markup, new RegExp(`data-hm-doc-artifacts="${rows.length}"`))
  assert.equal(attr(markup, 'data-hm-doc-row').length, rows.length)
  assert.deepEqual(attr(markup, 'data-hm-doc-row').sort(), rows.map(row => row.address).sort())
  for (const row of rows) {
    assert.ok(markup.includes(`sha256 ${row.hash12}`), `${row.address}: the hash is shown`)
    assert.ok(markup.includes(row.countsText), `${row.address}: the linked-record counts are shown`)
    assert.ok(markup.includes(row.typeLabel))
  }
  assert.ok(markup.includes(links.DEMO_PROVENANCE_NOTE), 'the demonstration provenance note is on the list')
  assert.match(markup, /Demonstration provenance/)
  assert.ok(markup.includes('Reference-only'), 'reference-only entries say so')
  // every row's Open button names the exact version and hash
  for (const row of rows) assert.ok(markup.includes(`Open ${row.title}, ${row.version}, sha256 ${row.hash12}`), `${row.address}: its Open button names the exact version`)
  // other project: only its own documents; the marketing project declares Artifacts too
  const marketing = html(h(ui.ProjectArtifacts, tabProps('proj-community-education', { state: withTasks() })))
  assert.deepEqual(attr(marketing, 'data-hm-doc-row'), ['art-prompt-p03a@' + manifest.entries.find(entry => entry.artifactId === 'art-prompt-p03a').version])
  // the software-only plan and expected-artifact panels are still there (nothing was replaced)
  assert.match(markup, /data-hm-plan-note/)
})

test('Project -> Artifacts: an unregistered library is an honest notice, never an empty list; an admin can register it', async () => {
  const ui = await load()
  const state = withTasks({ requirements: [], tasks: [], config: { projects: [] } })
  const markup = html(h(ui.ProjectArtifacts, tabProps('proj-runtime', { state, onRetry: noop })))
  assert.match(markup, /data-hm-doc-artifacts="absent"/)
  assert.match(markup, /data-hm-doc-absent/)
  assert.ok(markup.includes('not registered in this store'))
  assert.ok(markup.includes('not zero documents'))
  assert.match(markup, /data-hm-doc-register/)
  assert.doesNotMatch(markup, /data-hm-doc-row=/)
  assert.doesNotMatch(markup, /data-hm-doc-empty/)
})

test('Project -> Decisions: the owner decisions and the exact document that records each; q-9 and ai-req-7 link their documents too', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectDecisions, tabProps('proj-runtime', { state: withTasks() })))
  assert.match(markup, /data-hm-doc-decisions="6"/)
  for (const id of ['owner-dec-template-boundary', 'owner-dec-studio-placement', 'owner-dec-doc-traceability', 'owner-dec-no-production', 'q-9', 'ai-req-7']) assert.match(markup, new RegExp(`data-hm-doc-decision="${id}"`), id)
  for (const area of ['templates', 'routes', 'gates', 'lifecycle']) assert.ok(markup.includes(`>${area}<`), `affects ${area}`)
  const readme = links.currentOf(LIBRARY, 'art-parity-readme')
  assert.ok(markup.includes(`Open ${readme.title}, ${readme.version}, sha256 ${readme.hash12}`), 'the owner decisions open the README version that records them')
  assert.ok(markup.includes(links.DEMO_PROVENANCE_NOTE))
  // the decisions this tab already listed (inbox items) keep their button and now also link their document
  const specOpen = `Open ${spec.title}, ${spec.version}, sha256 ${spec.hash12}`
  assert.ok(markup.includes(specOpen), 'q-9 opens the spec version')
})

test('Runs & Handoffs: the four evidence slots of run-1042; absent evidence says "not recorded" and nothing absent is shown as passed', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectRuns, tabProps('proj-runtime', { state: withTasks() })))
  assert.match(markup, /data-hm-doc-evidence="run-1042"/)
  assert.deepEqual(attr(markup, 'data-hm-doc-slot-status'), ['recorded', 'recorded', 'not_recorded', 'not_recorded'])
  for (const text of ['Result report', 'Test output', 'Screenshots', 'Review evidence', 'No screenshot is recorded for this run.', 'never shown as passed']) assert.ok(markup.includes(text), text)
  const result = links.currentOf(LIBRARY, 'art-demo-run-result')
  assert.ok(markup.includes(`Open ${result.title}, ${result.version}, sha256 ${result.hash12}`))
  assert.doesNotMatch(markup, /data-hm-doc-slot="screenshot"[^>]*>(?:(?!<\/li>)[\s\S])*Open document/, 'an absent slot has no Open button')
})

const V8 = { parent_card_id: '', work_type: '', epic_id: '', initiative_id: '', wave_id: '', current_job_id: '', execution_lane: '', run_state: 'Idle', run_id: '', claimed_at: 0, est_duration_min: 0, card_goal: '', context_index_ref: '', write_set: [], context_tags: [], boundaries: { always: '', ask: '', never: '' }, acceptance_criteria: [], dod_gate: { status: 'Not Checked', ref: '' }, related_links: [], evidence_ref: '', review_owner: '', reviewed_by: '', revision_count: 0, retry_count: 0, risk: 'low', head_commit_sha: '', card_sha256: '', builder_agent: '', prior_run_ids: [], failure_reasons: [], review: null, security: null, ci: { status: '', url: '', test_deploy_url: '', e2e_report_uri: '', e2e_passed: false, head_commit_sha: '', at: 0 }, approval: null, deploy: null, cancelled: null }
const task = (id, extra = {}) => ({ id, code: id.toUpperCase(), title: id, type: 'task', parent: '', project: 'proj-runtime', status: 'dev', blocked: null, blockedReason: '', dependsOn: [], links: [], artifacts: [], rootType: 'pm_project', board: { column: 'in_progress' }, domain: 'Software', domainKey: 'dom-software', owner: '', priority: 'normal', tags: [], version: 1, createdAt: 1, updatedAt: 2, v8: V8, v8view: { stage: '', blockers_open: [], retry_budget_left: 3 }, originProcessRunId: '', ...extra })

test('Card detail -> Relations: only the documents linked to THAT card, each opening the exact version; a card with none says so; an absent library says "not recorded"', async () => {
  const ui = await load()
  const state = { ...STATE, tasks: [task('task-14'), task('task-15'), task('task-12')] }
  const t14 = html(h(ui.CardDetail, { task: state.tasks[0], tasks: state.tasks, state, route: route('project', { projectId: 'proj-runtime' }), navigate: noop }))
  const expected = model.docCardModels(LIBRARY, 'task-14')
  assert.match(t14, /data-hm-relations="documents"/)
  assert.match(t14, new RegExp(`data-hm-doc-card="${expected.length}"`))
  assert.deepEqual(attr(t14, 'data-hm-doc-link').sort(), expected.map(row => row.address).sort())
  assert.ok(expected.length >= 3)
  assert.ok(t14.includes(`Open ${spec.title}, ${spec.version}, sha256 ${spec.hash12}`), 'the card opens the SAME version Project Artifacts does')
  assert.ok(t14.includes(links.DEMO_PROVENANCE_NOTE))
  const t12 = html(h(ui.CardDetail, { task: state.tasks[2], tasks: state.tasks, state, route: route('project', { projectId: 'proj-runtime' }), navigate: noop }))
  assert.match(t12, /data-hm-doc-card="0"/)
  assert.ok(t12.includes('No document is linked to this card.'))
  assert.doesNotMatch(t12, /data-hm-doc-link=/)
  const noLibrary = { ...state, requirements: [] }
  const t14b = html(h(ui.CardDetail, { task: noLibrary.tasks[0], tasks: noLibrary.tasks, state: noLibrary, route: route('project', { projectId: 'proj-runtime' }), navigate: noop }))
  assert.match(t14b, /data-hm-doc-card="absent"/)
  assert.ok(t14b.includes('Linked documents: not recorded'))
  // the documents block sits in the Relations section
  const relations = /<details[^>]*data-hm-detail-section="relations"[\s\S]*?<\/details>/.exec(t14)?.[0] ?? ''
  assert.match(relations, /data-hm-relations="documents"/)
})

test('Chat references: a thread opens the SAME artifact id and version (the workbench Side chat, the Chat pages); a thread with none is hidden in the thread view', async () => {
  const ui = await load()
  ui.docLibraryPublish(STATE)
  const handoff = html(h(ui.DocChatReferences, { threadId: 't-runtime-handoff', route: route('chat-group', { threadId: 't-runtime-handoff' }), navigate: noop }))
  const expected = model.docThreadModels(LIBRARY, 't-runtime-handoff')
  assert.ok(expected.length >= 3)
  assert.deepEqual(attr(handoff, 'data-hm-doc-link').sort(), expected.map(row => row.address).sort())
  const planning = html(h(ui.DocChatReferences, { threadId: 'thread-runtime-planning', route: route('chat', {}, { thread: 'thread-runtime-planning' }), navigate: noop }))
  assert.ok(planning.includes(`Open ${spec.title}, ${spec.version}, sha256 ${spec.hash12}`), 'the planning thread cites the same spec version')
  assert.equal(html(h(ui.DocChatReferences, { threadId: 't-dm-avery', hideEmpty: true })), '', 'a sample thread with no reference shows nothing')
  const none = html(h(ui.DocChatReferences, { threadId: 't-dm-avery' }))
  assert.ok(none.includes('This thread references no document.'))
  const all = html(h(ui.DocChatReferences, { threadId: '' }))
  assert.deepEqual(attr(all, 'data-hm-doc-thread').sort(), ['t-runtime-handoff', 'thread-runtime-planning'])
  // the workbench thread view carries the same block (only when the thread references a document)
  const wb = html(h(ui.WorkbenchChatThread, { thread: { id: 't-dm-avery', type: 'dm_human', title: 'Avery', hasMention: false }, route: route('inbox'), navigate: noop }))
  assert.doesNotMatch(wb, /data-hm-doc-chat-refs/)
  // the Chat scaffolds mount it too
  const scaffold = html(h(ui.SurfaceScaffold, { route: route('chat-group', { threadId: 't-runtime-handoff' }), navigate: noop }))
  assert.match(scaffold, /data-hm-doc-chat-refs="t-runtime-handoff"/)
  assert.ok(scaffold.includes(`Open ${model.docThreadModels(LIBRARY, 't-runtime-handoff')[0].title}`))
  ui.docLibraryPublish({ requirements: [] })
})

test('Drive: the same canonical records, one row per artifact (17 in the seeded demo), the same hash, the Drive / Knowledge boundary, no external Drive', async () => {
  const ui = await load()
  const markup = html(h(ui.DrivePage, { route: route('drive'), navigate: noop, state: STATE }))
  assert.match(markup, /data-hm-drive-page="ready"/)
  assert.match(markup, /data-hm-drive-total="17"/)
  assert.equal(attr(markup, 'data-hm-drive-row').length, 17)
  assert.deepEqual(attr(markup, 'data-hm-drive-row').sort(), [...LIBRARY.byArtifact.keys()].sort())
  for (const row of model.driveModel(LIBRARY).rows) assert.ok(markup.includes(`sha256 ${row.hash12}`) && markup.includes(`Open ${row.title}, ${row.version}, sha256 ${row.hash12}`), row.artifactId)
  assert.ok(markup.includes('17 artifacts · 17 versions'))
  for (const key of ['drive', 'knowledge', 'project', 'card', 'placement']) assert.ok(markup.includes(links.DRIVE_KNOWLEDGE_BOUNDARY[key].replace(/&/g, '&amp;').replace(/>/g, '&gt;').replace(/</g, '&lt;')), `the boundary note: ${key}`)
  assert.ok(markup.includes(links.DEMO_PROVENANCE_NOTE))
  assert.ok(markup.includes('Reference-only'))
  assert.ok(markup.includes('No external Drive is connected and nothing is uploaded here.'))
  assert.doesNotMatch(markup, /<input[^>]*type="file"|upload (a|your) file|connect (your )?(google|dropbox|onedrive)/i)
  assert.match(markup, /<h1 id="hm-title-drive"[^>]*>Drive<\/h1>/)
  // the project rows are a projection of these same records
  const project = html(h(ui.ProjectArtifacts, tabProps('proj-runtime', { state: withTasks() })))
  for (const address of attr(project, 'data-hm-doc-row')) assert.ok(attr(markup, 'data-hm-drive-address').includes(address), `${address} is in Drive too`)
  // absent library: a notice, not an empty list
  const absent = html(h(ui.DrivePage, { route: route('drive'), navigate: noop, state: { requirements: [] }, onReload: noop }))
  assert.match(absent, /data-hm-drive-page="absent"/)
  assert.match(absent, /data-hm-doc-absent/)
  assert.doesNotMatch(absent, /data-hm-drive-row=|data-hm-drive-list/)
  assert.match(absent, /data-hm-doc-register/)
})

test('one artifact id + version + hash on every surface: project, card, decision, run, chat and drive all open the SAME reference', async () => {
  const ui = await load()
  ui.docLibraryPublish(STATE)
  const label = `Open ${spec.title}, ${spec.version}, sha256 ${spec.hash12}`
  const state = { ...withTasks(), tasks: [task('task-14'), task('task-15')] }
  const surfaces = {
    project: html(h(ui.ProjectArtifacts, tabProps('proj-runtime', { state }))),
    decision: html(h(ui.ProjectDecisions, tabProps('proj-runtime', { state }))),
    card: html(h(ui.CardDetail, { task: state.tasks[0], tasks: state.tasks, state, route: route('project', { projectId: 'proj-runtime' }), navigate: noop })),
    chat: html(h(ui.DocChatReferences, { threadId: 'thread-runtime-planning' })),
    drive: html(h(ui.DrivePage, { route: route('drive'), navigate: noop, state: STATE })),
  }
  for (const [name, markup] of Object.entries(surfaces)) {
    assert.ok(markup.includes(label), `${name} opens ${spec.address} sha256 ${spec.hash12}`)
    assert.ok(attr(markup, 'data-hm-doc-open').includes(spec.address), `${name}: the open hook is the address ${spec.address}`)
  }
  const run = html(h(ui.ProjectRuns, tabProps('proj-runtime', { state })))
  const result = links.currentOf(LIBRARY, 'art-demo-run-result')
  assert.ok(run.includes(`Open ${result.title}, ${result.version}, sha256 ${result.hash12}`) && surfaces.drive.includes(`Open ${result.title}, ${result.version}, sha256 ${result.hash12}`), 'a run evidence document is the same record Drive lists')
  ui.docLibraryPublish({ requirements: [] })
})

test('the detail view: the exact version with hash, source, content, linked records and versions; reference-only; failure; accessible dialog', async () => {
  const ui = await load()
  const props = { onClose: noop, onOpenVersion: noop, onNavigate: noop }
  const verified = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, spec.ref), LIBRARY, S)
  const markup = html(h(ui.DocDetail, { model: verified, loading: false, ...props }))
  assert.match(markup, new RegExp(`data-hm-doc-detail="${spec.address}"`))
  assert.match(markup, new RegExp(`data-hm-doc-hash="${spec.hash12}"`))
  assert.ok(markup.includes(spec.sha256), 'the FULL SHA-256 is shown (and copyable)')
  assert.ok(markup.includes(spec.ref), 'the exact reference is shown')
  assert.match(markup, /data-hm-doc-content="verified"/)
  assert.ok(markup.includes('Content verified against the recorded SHA-256'))
  assert.match(markup, /<pre[^>]*tabindex="0"/, 'the scrollable content is keyboard reachable')
  assert.match(markup, /data-hm-doc-references="/)
  assert.match(markup, /data-hm-doc-open-record="card:task-14"/, 'a linked card opens its own page')
  assert.match(markup, /aria-label="Close the document detail"/)
  assert.match(markup, /id="hm-doc-detail-title"/)
  const refOnly = model.docDetailModel(await links.fetchArtifactVersion(post, LIBRARY, LIBRARY.records.find(record => !record.inline).ref), LIBRARY, S)
  const ro = html(h(ui.DocDetail, { model: refOnly, loading: false, ...props }))
  assert.match(ro, /data-hm-doc-content="reference_only"/)
  assert.match(ro, /data-hm-doc-reference-only/)
  assert.doesNotMatch(ro, /<pre/)
  const failed = html(h(ui.DocDetail, { model: model.docDetailModel({ ok: false, resolution: { open: false, status: 'missing_version', message: 'no v9' }, record: null, message: 'no v9' }, LIBRARY, S), loading: false, ...props }))
  assert.match(failed, /role="alert"/)
  assert.match(failed, /data-hm-doc-detail="unavailable"/)
  assert.match(html(h(ui.DocDetail, { model: { record: null, title: '', message: '' }, loading: true, ...props })), /role="status"/)
})

test('Projects page: the Seed demo fixture action is a real, enabled admin action that says what it does (and never claims success by itself)', async () => {
  const ui = await load()
  const empty = html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: { tasks: [], config: { projects: [] } } }))
  assert.match(empty, /data-hm-projects-state="empty"/)
  assert.match(empty, /data-hm-doc-seed="fixture"/)
  assert.ok(empty.includes('seed the synthetic fixture, register the canonical documents, link them to the demonstration records'))
  assert.doesNotMatch(empty, /data-hm-doc-seed-result/, 'nothing is reported before a click')
  assert.doesNotMatch(empty, /aria-disabled="true"[^>]*data-hm-seed-fixture/)
})

/* ═══ 4. structural pins ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

const strip = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const UI_FILES = ['doc-model.js', 'doc-views.js', 'panel-drive.js']

test('structure: the UI calls the doc-links.js API; there is no local copy, no browser storage, no network call of its own', () => {
  for (const file of UI_FILES) {
    const code = strip(read(`web/src/studio/hm/${file}`))
    assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|\bfetch\s*\(|XMLHttpRequest|\/studio-api|WebSocket/, `${file}: nothing browser-local, no network of its own`)
    assert.doesNotMatch(code, /^import[^\n]*(BoardUI|react-router|@radix|lucide)/m, `${file}: no BoardUI, router, Radix or icon library`)
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b(?![\w-])(?<!&#)/, `${file}: no hex colour`)
    for (const match of code.matchAll(/^export (?:const|function|async function) (\w+)/gm)) assert.match(match[1], /^(doc|Doc|drive|Drive|useDoc|DOC_)/, `${file}: export ${match[1]} is doc* / Doc* / drive* / Drive* prefixed (sibling-import scanner)`)
    for (const literal of code.matchAll(/(['`])([^'`\n]*\b(?:bg|text|border)-(?:slate|indigo|emerald|rose|amber|violet)-(?:50|100|200|300|600|700|800|900)\b[^'`\n]*)\1/g)) assert.match(literal[2], /dark:/, `${file}: a lit colour without a dark: partner: ${literal[2].slice(0, 80)}`)
  }
  const model_ = strip(read('web/src/studio/hm/doc-model.js'))
  assert.doesNotMatch(model_, /\bimport[^\n]*(react|context\.js)|\bwindow\b|\bDate\.now\b|Math\.random/, 'the model is pure: no React, no window, no clock')
  assert.match(model_, /from '\.\/doc-links\.js'/)
  // the views read the library through the one reader and the content through fetchArtifactVersion; the library is derived, never assembled here
  const views = strip(read('web/src/studio/hm/doc-views.js'))
  assert.match(views, /import \{ fetchArtifactVersion \} from '\.\/doc-links\.js'/)
  assert.match(views, /fetchArtifactVersion\(reader, libraryRef\.current, target\.input\)/)
  assert.match(views, /docLibraryOf\(/)
  assert.doesNotMatch(views, /artifactId:\s*['"]art-|\bsha256:\s*['"][0-9a-f]{12}/, 'no document identity is written into a view')
  assert.doesNotMatch(strip(read('web/src/studio/hm/doc-model.js')), /art-parity|art-prompt|art-demo|art-review|art-design|art-prov|owner-dec-/, 'no artifact or decision id is hard-coded in the model')
})

test('structure: every surface goes through doc-views / doc-model (the same detail view), and no surface keeps a document list of its own', () => {
  const needs = {
    'project-tabs.js': [/DocProjectArtifacts/, /DocDecisionRecords/, /DocRunEvidence/, /useDocViewer\(\{ library/, /useDocLibrary\(props\.state\)/],
    'card-detail.js': [/DocCardLinks/, /useDocViewer\(\{[^}]*mode: 'inline'/],
    'workbench-views.js': [/DocChatReferences/],
    'scaffolds.js': [/DocChatReferences/],
    'panel-drive.js': [/useDocViewer/, /driveModel/, /DocOpenButton/],
    'projects-page.js': [/DocSeedButton/],
  }
  for (const [file, patterns] of Object.entries(needs)) {
    const code = strip(read(`web/src/studio/hm/${file}`))
    assert.match(code, /from '\.\/doc-(views|model)\.js'/, `${file} imports the document views`)
    for (const pattern of patterns) assert.match(code, pattern, `${file}: ${pattern}`)
  }
  for (const file of ['project-tabs.js', 'card-detail.js', 'workbench-views.js', 'scaffolds.js', 'projects-page.js']) {
    assert.doesNotMatch(strip(read(`web/src/studio/hm/${file}`)), /art-parity|art-prompt|art-demo|owner-dec-|artifact:\/\//, `${file}: no document identity of its own`)
  }
  // ONE detail view: nothing else renders a document's content or opens a modal for one
  for (const file of ['project-tabs.js', 'card-detail.js', 'workbench-views.js', 'scaffolds.js', 'panel-drive.js']) assert.doesNotMatch(strip(read(`web/src/studio/hm/${file}`)), /fetchArtifactVersion|\/requirement\/get|data-hm-doc-viewer/, `${file}: opens documents only through the viewer`)
})

test('structure: the entry wires Drive and the library mirror; the seed action is the three admin routes; the build imports them; the test is registered', () => {
  const entry = read('client.src.js')
  assert.match(entry, /if \(surfaceId === 'drive'\) return h\(DrivePage, \{ route: hmRoute, navigate: hmNavigate, state, onReload: /)
  assert.match(entry, /React\.useEffect\(\(\) => \{ docLibraryPublish\(state\) \}, \[state\]\)/)
  const legacy = read('web/scripts/make-legacy.mjs')
  assert.match(legacy, /import \{ DrivePage \} from '\.\/studio\/hm\/panel-drive\.js'/)
  assert.match(legacy, /import \{ docLibraryPublish \} from '\.\/studio\/hm\/doc-views\.js'/)
  assert.deepEqual(model.DOC_SEED_STEPS.map(step => step.path), ['/demo/heymogul/seed', '/artifact-library/sync', '/demo/heymogul/artifact-links'])
  const pkg = JSON.parse(read('package.json'))
  assert.equal((pkg.scripts.test.match(/tests\/p03a-traceability-ui\.test\.mjs/g) ?? []).length, 1, 'registered exactly once')
  // the route and the app the entry serves are declared by the destinations worker, not here
  assert.match(read('web/src/studio/hm/routes.js'), /id: 'drive', segments: \['drive'\]/)
  assert.match(read('web/src/studio/hm/app-registry.js'), /id: 'drive'[^\n]*surface: 'drive'/)
})

test('structure: every HTTP write of this feature is an admin route and the demonstration links stay labelled synthetic', () => {
  const host = read('src/host/domain.js')
  for (const path of ['/demo/heymogul/seed', '/artifact-library/sync', '/demo/heymogul/artifact-links']) assert.ok(host.includes(`'${path}'`), `${path} is declared admin`)
  assert.ok(DEMO_LINKS.every(item => item.ref.synthetic === true), 'every demonstration link is labelled synthetic')
})
