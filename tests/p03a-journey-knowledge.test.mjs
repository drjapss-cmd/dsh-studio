// P03A cross-app journey + the Knowledge surface (checklist section 5, P06 tests 40-41 and the lifecycle rows Integrate / Disable / Reactivate, P03A section 4 + tests 9-11).
//
//   Apps registry -> Chat thread -> its canonical Project / card -> the run's evidence (run-1042) -> the SAME Drive artifact -> a Knowledge entry referencing that exact artifact@version
//
// Everything here is the shared canonical library: a REAL library (the checked-in manifest registered by the host code into a temp store, the demonstration links added by seedDemoLinks, read back the
// way GET /state publishes it). No second store, no browser-local record, no network beyond temp files, no ~/.dsh, no Drive, no provider. Clicks, focus, light/dark and 390px need a browser: the
// built-bundle smoke (tools/visual job, recorded in the worker report) covers them; nothing here claims it.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DEMO_LINKS, addRef, seedDemoLinks, syncLibrary } from '../src/host/artifact-library.js'
import * as meta from '../src/host/artifact-meta.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { createAppRegistry, appTarget } from '../web/src/studio/hm/app-registry.js'
import * as links from '../web/src/studio/hm/doc-links.js'
import * as model from '../web/src/studio/hm/doc-model.js'
import { buildPath, parsePath, SURFACES } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const ROOT = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, ROOT), 'utf8')
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const route = (surfaceId, params = {}, query = {}) => { const parsed = parsePath(buildPath({ ...S, surfaceId, params, query })); assert.equal(parsed.ok, true, surfaceId); return parsed }
const html = element => renderToStaticMarkup(element)
const noop = () => {}
const LIB = links.LIBRARY_REQUIREMENT_ID
const THREAD = 't-runtime-handoff'
const manifest = JSON.parse(read('docs/heymogul-parity/MANIFEST.json'))
const readCopy = path => (existsSync(new URL(path, ROOT)) ? readFileSync(new URL(path, ROOT)) : null)
const card = (id, project, extra = {}) => ({ id, title: id, status: 'dev', project, history: [], comments: [], checklist: [], cases: [], artifacts: [], tags: [], v8: { prior_run_ids: [] }, ...extra })

async function seeded() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-p03a-journey-'))
  const open = () => new StudioStore(join(dir, 's.json'), { dbFile: join(dir, 's.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  const store = open()
  await store.ready
  await store.mutate(state => {
    state.config.projects = ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'].map(id => ({ id, key: id.slice(5, 8).toUpperCase(), name: id, lead: '', description: '', status: 'active', iterations: [] }))
    state.tasks.push(card('task-14', 'proj-runtime', { v8: { prior_run_ids: ['run-1042'] } }), card('task-15', 'proj-runtime'), card('task-16', 'proj-runtime'), card('story-typed-handoffs', 'proj-runtime'), card('task-cred-1', 'proj-q4-credentialing'))
  })
  await syncLibrary(store, manifest, readCopy, { now: () => 1_800_000_000_000 })
  const first = await seedDemoLinks(store, { now: () => 1_800_000_001_000 })
  return { dir, store, first, open, snapshot: () => JSON.parse(JSON.stringify(store.snapshot())) }
}
/** What GET /state publishes of a requirement document: the length, not the body. */
const published = snapshot => ({ ...snapshot, requirements: snapshot.requirements.map(requirement => ({ ...requirement, docs: requirement.docs.map(doc => ({ ...doc, contentLength: String(doc.content ?? '').length, content: '' })) })) })
const ctx = await seeded()
const full = ctx.snapshot()
const STATE = { ...published(full), tasks: [], config: { projects: full.config.projects } }
const LIBRARY = links.libraryFromState(STATE)
const post = async (path, body) => { assert.equal(path, '/requirement/get'); return { ok: true, requirement: full.requirements.find(item => item.id === body.id) } }
const addr = record => `${record.artifactId}@${record.version}`

async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {}, api: post })
  const views = await import('../web/src/studio/hm/doc-views.js')
  const knowledge = await import('../web/src/studio/hm/panel-knowledge.js')
  const drive = await import('../web/src/studio/hm/panel-drive.js')
  return { ...views, ...knowledge, ...drive }
}
const attr = (markup, name) => [...markup.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map(match => match[1])

/* ═══ 1. the canonical link model: chat -> project / card / run, and curated Knowledge, in the ONE library ═══════════════════════════════════════════════════ */

test('link shape: host and web agree on the version; chat may carry card + run, Knowledge carries title + why and no content', () => {
  assert.equal(links.LINK_SHAPE_VERSION, meta.LINK_SHAPE_VERSION)
  assert.match(meta.LINK_SHAPE_VERSION, /@2$/)
  assert.ok(meta.REF_KINDS.includes('knowledge'))
  const chatRefs = DEMO_LINKS.filter(link => link.ref.kind === 'chat' && link.ref.cardId !== undefined)
  assert.deepEqual(chatRefs.map(link => [link.artifact, link.ref.target, link.ref.project, link.ref.cardId, link.ref.runId]), [
    ['art-demo-run-result', THREAD, 'proj-runtime', 'task-14', 'run-1042'], ['art-demo-run-tests', THREAD, 'proj-runtime', 'task-14', 'run-1042'],
  ], 'the thread cites the run evidence of task-14 / run-1042')
  const entries = DEMO_LINKS.filter(link => link.ref.kind === 'knowledge')
  assert.ok(entries.length >= 4)
  for (const link of entries) {
    assert.equal(link.ref.project, '', 'a Knowledge entry is global')
    assert.ok(link.ref.label !== '' && link.ref.note !== '', `${link.ref.target} has a title and a why`)
    assert.deepEqual(Object.keys(link.ref).sort(), ['kind', 'label', 'note', 'project', 'synthetic', 'target'], 'no content field can exist on the input')
    assert.equal(link.ref.synthetic, true, 'labelled demonstration provenance')
  }
  assert.equal(new Set(entries.map(link => link.ref.target)).size, entries.length)
})

test('the host seeds every link (chat -> card, run, Knowledge) and seeding again adds nothing: no duplicate links or records', async () => {
  assert.equal(ctx.first.refused.length, 0, JSON.stringify(ctx.first.refused))
  assert.equal(ctx.first.added, DEMO_LINKS.length)
  const again = await seedDemoLinks(ctx.store, { now: () => 1_800_000_002_000 })
  assert.deepEqual([again.added, again.existed, again.refused.length], [0, DEMO_LINKS.length, 0], 'reactivation / re-seed: every link already exists')
  const lib = ctx.snapshot().requirements.find(item => item.id === LIB)
  assert.equal(lib.docs.length, manifest.entries.length, 'the library holds exactly one record per registered artifact version: Knowledge and chat links added no document')
  const ids = lib.docs.map(doc => doc.artifact.refs.map(ref => ref.id)).flat()
  assert.equal(new Set(ids).size, ids.length, 'no reference id appears twice')
})

test('the host refuses a chat link that disagrees with the canonical card / run, and a Knowledge entry without a title, a why, or with a copy', async () => {
  const c = await seeded()
  try {
    const add = (artifact, input) => addRef(c.store, { artifactId: artifact, version: 'v1', ref: input })
    const refused = async (input, code, artifact = 'art-prompt-p04') => { const result = await add(artifact, input); assert.equal(result.ok, false, JSON.stringify(input)); assert.equal(result.code, code, JSON.stringify(input)) }
    await refused({ kind: 'chat', target: 't-x-1', project: 'proj-runtime', cardId: 'task-nope' }, 'unknown_card')
    await refused({ kind: 'chat', target: 't-x-2', project: 'proj-runtime', cardId: 'task-cred-1' }, 'card_project_mismatch')
    await refused({ kind: 'chat', target: 't-x-3', project: 'proj-runtime', cardId: 'task-14', runId: 'run-9999' }, 'run_not_on_card')
    await refused({ kind: 'chat', target: 't-x-4', project: 'proj-runtime', runId: 'run-1042' }, 'run_needs_card')
    await refused({ kind: 'knowledge', target: 'kn-x-1', label: 'Title only' }, 'why_required')
    await refused({ kind: 'knowledge', target: 'kn-x-2', note: 'why only' }, 'title_required')
    await refused({ kind: 'knowledge', target: 'kn-x-3', label: 'T', note: 'W', cardId: 'task-14' }, 'malformed')
    await refused({ kind: 'knowledge', target: 'kn-x-4', label: 'T', note: 'W', project: 'proj-nope' }, 'unknown_project')
    const ok = await add('art-prompt-p04', { kind: 'knowledge', target: 'kn-x-5', label: 'T', note: 'W', content: 'COPIED CONTENT MUST NOT BE STORED', body: 'x' })
    assert.equal(ok.ok, true)
    assert.ok(!('content' in ok.ref) && !('body' in ok.ref), 'unknown fields (a content copy) are dropped by the sanitizer, not stored')
    const stored = c.snapshot().requirements.find(item => item.id === LIB).docs.flatMap(doc => doc.artifact.refs).find(ref => ref.target === 'kn-x-5')
    assert.deepEqual(Object.keys(stored).filter(key => /content|body|text|copy/i.test(key)), [])
    assert.equal((await add('art-prompt-p04', { kind: 'knowledge', target: 'kn-x-5', label: 'T', note: 'W' })).existed, true, 'the same entry twice is one entry')
  } finally { await c.store.chain; await rm(c.dir, { recursive: true, force: true }) }
})

/* ═══ 2. the journey: every step resolves the SAME canonical id / version / hash ════════════════════════════════════════════════════════════════════════════ */

test('journey (checklist section 5, P06 test 40): chat thread -> project / card -> run-1042 evidence -> the same artifact -> Knowledge, all one id + version + hash', () => {
  const journey = links.journeyFor(LIBRARY, THREAD)
  assert.equal(journey.status, 'complete', JSON.stringify(journey))
  const byStep = Object.fromEntries(journey.steps.map(item => [item.step, item]))
  assert.deepEqual([byStep.chat.id, byStep.project.id, byStep.card.id, byStep.run.id], [THREAD, 'proj-runtime', 'task-14', 'run-1042'])
  assert.deepEqual(byStep.artifact.items.map(item => item.address).sort(), ['art-demo-run-result@v1', 'art-demo-run-tests@v1'])
  for (const item of byStep.artifact.items) {
    const record = links.currentOf(LIBRARY, item.artifactId)
    const manifestEntry = manifest.entries.find(entry => entry.artifactId === item.artifactId)
    const hash = record.sha256
    assert.equal(hash, manifestEntry.sha256, 'the registered bytes are the manifest bytes')
    // every surface that names this artifact names the same version and hash
    const seen = {
      evidence: byStep.evidence.items.find(entry => entry.address === item.address),
      chat: links.chatLinks(LIBRARY, THREAD).find(link => link.record.address === item.address)?.record,
      card: links.cardLinks(LIBRARY, 'task-14').find(link => link.record.address === item.address)?.record,
      run: links.runEvidence(LIBRARY, 'run-1042').flatMap(slot => slot.entries).find(entry => entry.record.address === item.address)?.record,
      project: links.projectArtifactRows(LIBRARY, 'proj-runtime').find(row => row.address === item.address),
      drive: links.libraryRows(LIBRARY).find(row => row.address === item.address),
      knowledge: links.knowledgeCatalog(LIBRARY).find(entry => `${entry.artifactId}@${entry.version}` === item.address),
      resolved: links.resolveRef(LIBRARY, item.ref).record,
    }
    for (const [surface, found] of Object.entries(seen)) {
      assert.ok(found !== undefined, `${item.address} is reachable from ${surface}`)
      assert.equal(found.version ?? 'v1', 'v1', surface)
      assert.equal(found.hash12 ?? found.sha256.slice(0, 12), hash.slice(0, 12), `${surface} names the same hash`)
    }
    assert.ok(seen.drive.counts.knowledge >= 1 && seen.drive.counts.chats >= 1 && seen.drive.counts.runs >= 1 && seen.drive.counts.cards >= 1, 'Drive counts every surface that references it')
  }
  assert.deepEqual(byStep.knowledge.items.map(item => item.address).sort(), ['art-demo-run-result@v1', 'art-demo-run-tests@v1'], 'the Knowledge entries reference exactly the evidence the run recorded')
  // run evidence is honest: the slots with nothing recorded say so; nothing absent is passed
  const slots = Object.fromEntries(links.runEvidence(LIBRARY, 'run-1042').map(slot => [slot.kind, slot.status]))
  assert.deepEqual(slots, { result_report: 'recorded', test_output: 'recorded', screenshot: 'not_recorded', review: 'not_recorded' })
  // unknown threads and absent libraries do not invent a journey
  assert.equal(links.journeyFor(LIBRARY, 't-dm-avery').status, 'missing')
  assert.equal(links.journeyFor(links.libraryFromState({ requirements: [] }), THREAD).status, 'missing')
})

test('journey routes: each step opens a real canonical route BY ID (Apps registry -> Chat -> Project card -> runs -> Drive -> Knowledge)', () => {
  const registry = createAppRegistry()
  const apps = registry.getSnapshot().apps
  for (const id of ['chat', 'projects', 'processes', 'drive', 'knowledge']) assert.ok(apps.some(app => app.id === id), `${id} is a registered app`)
  assert.equal(apps.filter(app => app.id === 'chat').length, 1, 'the registry lists Chat once')
  for (const id of ['chat', 'drive', 'knowledge']) {
    const target = appTarget(registry.get(id), S)
    const parsed = parsePath(target.path)
    assert.equal(parsed.ok, true, id)
    assert.equal(parsed.surfaceId, registry.get(id).surface)
  }
  const contexts = model.docThreadContextModels(LIBRARY, THREAD, S)
  assert.equal(contexts.length, 1, 'the project-only reference is implied by the card reference: one row')
  const [context] = contexts
  assert.deepEqual([context.projectId, context.cardId, context.runId], ['proj-runtime', 'task-14', 'run-1042'])
  const parsed = path => { const result = parsePath(path); assert.equal(result.ok, true, path); return result }
  assert.equal(parsed(context.project.path).params.projectId, 'proj-runtime')
  const cardRoute = parsed(context.card.path)
  assert.deepEqual([cardRoute.surfaceId, cardRoute.params.projectId, cardRoute.query.view, cardRoute.query.workItem], ['project', 'proj-runtime', 'work-items', 'task-14'])
  const runRoute = parsed(context.run.path)
  assert.deepEqual([runRoute.surfaceId, runRoute.params.projectId, runRoute.query.view], ['project', 'proj-runtime', 'runs'])
  // the chat thread opens its own page by id; the artifact's references reach Knowledge and Chat again by id
  const result = links.currentOf(LIBRARY, 'art-demo-run-result')
  const detail = model.docDetailModel({ ok: true, resolution: links.resolveRef(LIBRARY, result.ref), record: result, content: '', verified: true }, LIBRARY, S)
  const kinds = Object.fromEntries(detail.references.map(reference => [reference.kind, reference]))
  assert.equal(parsed(kinds.knowledge.path).query.entry, kinds.knowledge.target)
  assert.equal(parsed(kinds.knowledge.path).surfaceId, 'knowledge')
  assert.equal(parsed(kinds.chat.path).params.threadId, THREAD)
  assert.equal(kinds.chat.cardId, 'task-14')
  assert.equal(parsed(kinds.chat.cardPath).query.workItem, 'task-14', 'a chat reference in the detail also opens its card')
  assert.equal(kinds.knowledge.why !== '', true)
  assert.equal(parsed(kinds.run.path).query.view, 'runs')
  assert.equal(parsed(kinds.card.path).query.workItem, 'task-14')
})

test('the journey survives a restart and a second reader: the same ids, versions and hashes', async () => {
  const c = await seeded()
  try {
    const before = links.journeyFor(links.libraryFromState(published(c.snapshot())), THREAD)
    await c.store.chain
    const again = c.open()
    await again.ready
    const after = links.journeyFor(links.libraryFromState(published(JSON.parse(JSON.stringify(again.snapshot())))), THREAD)
    assert.deepEqual(after, before)
    assert.equal(after.status, 'complete')
  } finally { await c.store.chain; await rm(c.dir, { recursive: true, force: true }) }
})

/* ═══ 3. integrate / disable / reactivate (lifecycle rows) as far as the canonical-data layer can prove them ═════════════════════════════════════════════════ */

test('no competing store: an app that carries its own documents / artifacts / evidence is refused by the registry; the library derives only from /state', () => {
  const registry = createAppRegistry()
  for (const key of ['documents', 'artifacts', 'evidence', 'cards', 'runs']) {
    const attempt = registry.register({ id: `panel:acme-${key}`, label: 'Acme', panelId: `acme-${key}`, [key]: [] })
    assert.equal(attempt.ok, false, key)
    assert.match(attempt.reason, /contributes routes, panels and actions only/)
  }
  assert.equal(registry.getSnapshot().apps.some(app => app.id.startsWith('panel:acme-')), false)
  for (const file of ['doc-links.js', 'doc-model.js', 'panel-knowledge.js']) assert.doesNotMatch(read(`web/src/studio/hm/${file}`).replace(/\/\*[\s\S]*?\*\//g, ''), /localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest/, `${file}: nothing browser-local, no network of its own`)
})

test('disable: a dependent link fails closed WITH a reason and the shared records are untouched; reactivate restores the same routes with no duplicates', () => {
  const signature = model.docLibrarySignature(LIBRARY)
  const threadLinks = () => model.docThreadContextModels(LIBRARY, THREAD, S)
  const enabled = threadLinks()
  const paths = enabled.flatMap(context => [context.project, context.card, context.run].filter(Boolean).map(entry => entry.path))
  assert.ok(paths.length === 3 && paths.every(path => path !== ''))
  // the host says the Chat and Knowledge apps are disabled
  const off = new Set(['chat-group', 'chat', 'knowledge'])
  const reason = surface => (off.has(surface) ? `The ${surface} app is disabled. Its records are unchanged; enable it from Apps to open this link.` : true)
  const disabledScope = { ...S, isAvailable: reason }
  const chatRef = LIBRARY.records.flatMap(record => record.refs).find(ref => ref.kind === 'chat' && ref.target === THREAD)
  const knowledgeRef = LIBRARY.records.flatMap(record => record.refs).find(ref => ref.kind === 'knowledge')
  for (const ref of [chatRef, knowledgeRef]) {
    const destination = model.docRefDestination(ref, disabledScope)
    assert.equal(destination.enabled, false)
    assert.equal(destination.path, '', 'the shortcut is withheld, never a silent navigation into nothing')
    assert.match(destination.reason, /disabled\. Its records are unchanged/)
    assert.equal(model.docRefPath(ref, disabledScope), '')
  }
  // the Projects destination is not disabled: the card and run links still work from the same thread
  const projectsOnly = model.docThreadContextModels(LIBRARY, THREAD, disabledScope)
  assert.ok(projectsOnly[0].card.enabled && projectsOnly[0].card.path === enabled[0].card.path)
  // the canonical library is derived from /state, so disabling an app cannot touch it
  assert.equal(model.docLibrarySignature(LIBRARY), signature)
  assert.equal(links.journeyFor(LIBRARY, THREAD).status, 'complete', 'the evidence chain is intact while the apps are off')
  // reactivation: the same links come back, once each
  const back = threadLinks()
  assert.deepEqual(back.flatMap(context => [context.project, context.card, context.run].map(entry => entry.path)), paths)
  assert.equal(new Set(paths).size, paths.length)
  assert.equal(model.docRefDestination(chatRef, { ...S, isAvailable: () => true }).enabled, true)
  // a registry round trip of a plugin app: exactly one entry before, during and after
  const registry = createAppRegistry()
  const app = { id: 'panel:acme-notes', label: 'Acme Notes', panelId: 'acme-notes' }
  assert.equal(registry.register(app).ok, true)
  registry.unregister('panel:acme-notes')
  assert.equal(registry.getSnapshot().apps.filter(entry => entry.id === 'panel:acme-notes').length, 0)
  assert.equal(registry.register(app).ok, true)
  assert.equal(registry.register(app).ok, true, 'a repeat registration is not a second app')
  assert.equal(registry.getSnapshot().apps.filter(entry => entry.id === 'panel:acme-notes').length, 1)
  assert.equal(model.docLibrarySignature(LIBRARY), signature, 'the library is unchanged across the round trip')
})

test('direct link / fragment bypass cannot create a copy or open different bytes', async () => {
  const before = LIBRARY.records.length
  // a forged hash is refused
  const spec = links.currentOf(LIBRARY, 'art-demo-run-result')
  const forged = links.resolveRef(LIBRARY, `artifact://${spec.artifactId}@${spec.version}#sha256:aaaaaaaaaaaa`)
  assert.equal(forged.status, 'hash_mismatch')
  assert.equal(forged.open, false)
  const result = await links.fetchArtifactVersion(post, LIBRARY, `artifact://${spec.artifactId}@${spec.version}#sha256:aaaaaaaaaaaa`)
  assert.equal(result.ok, false)
  assert.equal(result.content, '')
  assert.equal(links.resolveRef(LIBRARY, 'artifact://art-nope@v1#sha256:aaaaaaaaaaaa').status, 'missing_artifact')
  assert.equal(links.resolveRef(LIBRARY, `${spec.artifactId}@v9`).status, 'missing_version')
  assert.equal(links.resolveRef(LIBRARY, 'not a reference').status, 'malformed')
  // a knowledge deep link names an entry; an unknown, hostile or oversized one opens nothing and creates nothing
  const ok = parsePath(buildPath({ ...S, surfaceId: 'knowledge', query: { entry: 'kn-run-result-report' } }))
  assert.equal(ok.query.entry, 'kn-run-result-report')
  for (const hostile of ['<script>', 'a b', '../x', 'x'.repeat(130)]) assert.equal(parsePath(`/w/${S.workspaceId}/l/${S.locationId}/knowledge?entry=${encodeURIComponent(hostile)}`).query.entry, undefined, hostile)
  const unknown = model.docKnowledgeModel(LIBRARY, { entry: 'kn-does-not-exist' })
  assert.deepEqual(unknown.selected, { id: 'kn-does-not-exist', found: false })
  assert.equal(unknown.total, links.knowledgeCatalog(LIBRARY).length, 'an unknown entry id creates no entry')
  assert.equal(LIBRARY.records.length, before)
  // the route cannot smuggle content in: only `entry` is allow-listed on Knowledge
  assert.deepEqual(Object.keys(parsePath(`/w/${S.workspaceId}/l/${S.locationId}/knowledge?entry=kn-run-result-report&content=hello&tab=wiki`).query), ['entry'])
})

/* ═══ 4. the Knowledge model and page ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

test('Knowledge model: entries REFERENCE canonical versions (title, artifact id, version, hash, why), grouped by document type, with no content', () => {
  const knowledge = model.docKnowledgeModel(LIBRARY)
  assert.equal(knowledge.status, 'ready')
  assert.ok(knowledge.total >= 4 && knowledge.groups.length >= 3)
  assert.equal(knowledge.groups.reduce((sum, group) => sum + group.entries.length, 0), knowledge.total)
  for (const entry of knowledge.entries) {
    assert.ok(!('content' in entry) && !('text' in entry) && !('body' in entry))
    const record = links.recordFor(LIBRARY, entry.artifactId, entry.version)
    assert.ok(record !== undefined, `${entry.id} points at a registered version`)
    assert.equal(entry.hash12, record.hash12)
    assert.equal(entry.open, record.ref)
    assert.equal(links.resolveRef(LIBRARY, entry.open).open, true)
    assert.ok(entry.why.length > 20 && entry.title !== entry.docTitle, 'a curated title and a real why')
    assert.equal(entry.provenance, 'Demonstration provenance')
  }
  assert.equal(knowledge.boundary, links.DRIVE_KNOWLEDGE_BOUNDARY)
  assert.match(knowledge.notCopy, /stores no content/)
  assert.equal(model.docKnowledgeModel(null).status, 'absent')
  assert.equal(model.docKnowledgeModel(null).total, 0)
  assert.match(model.docKnowledgeModel(null).message, /not registered/)
  assert.deepEqual(model.docKnowledgeModel(LIBRARY, { entry: 'kn-parity-contract' }).selected, { id: 'kn-parity-contract', found: true })
})

test('Knowledge entries go stale with the version they name: superseded and invalidated are said in words and still open exactly that version', async () => {
  const c = await seeded()
  try {
    await c.store.mutate(state => {
      const record = state.requirements.find(item => item.id === LIB).docs.find(doc => doc.artifact.artifactId === 'art-parity-spec')
      record.artifact.state = 'superseded'
      record.artifact.supersededBy = 'artifact://art-parity-spec@v2#sha256:aaaaaaaaaaaa'
      for (const ref of record.artifact.refs) if (ref.state === 'active') { ref.state = 'superseded'; ref.supersededBy = record.artifact.supersededBy }
      const other = state.requirements.find(item => item.id === LIB).docs.find(doc => doc.artifact.artifactId === 'art-parity-readme')
      other.artifact.state = 'invalidated'
      other.artifact.invalidatedReason = 'synthetic test'
      for (const ref of other.artifact.refs) ref.state = 'invalidated'
    })
    const library = links.libraryFromState(published(c.snapshot()))
    const entries = model.docKnowledgeModel(library).entries
    const spec = entries.find(entry => entry.id === 'kn-parity-contract')
    const readme = entries.find(entry => entry.id === 'kn-owner-decisions')
    assert.equal(spec.stale, true)
    assert.match(spec.staleText, /superseded/)
    assert.equal(spec.state.text, 'Superseded')
    assert.equal(readme.state.text, 'Invalidated')
    assert.equal(spec.openable, true, 'a superseded version still opens exactly the version the entry names')
    assert.equal(entries.find(entry => entry.id === 'kn-run-result-report').stale, false)
  } finally { await c.store.chain; await rm(c.dir, { recursive: true, force: true }) }
})

test('Knowledge page (server render): entries, why, exact address + hash, boundary, provenance, an Open button per entry, and NO copied document text', async () => {
  const ui = await load()
  ui.docLibraryPublish(STATE)
  const page = html(h(ui.KnowledgePage, { route: route('knowledge'), navigate: noop, state: STATE }))
  const knowledge = model.docKnowledgeModel(LIBRARY)
  assert.match(page, /data-hm-knowledge-page="ready"/)
  assert.deepEqual(attr(page, 'data-hm-knowledge-entry').sort(), knowledge.entries.map(entry => entry.id).sort())
  for (const entry of knowledge.entries) {
    assert.ok(page.includes(`data-hm-knowledge-address="${entry.address}"`), entry.address)
    assert.ok(page.includes(`data-hm-knowledge-hash="${entry.hash12}"`), entry.hash12)
    assert.ok(page.includes(`Open ${entry.docTitle}, ${entry.version}, sha256 ${entry.hash12}, referenced by the Knowledge entry ${entry.title}`.replace(/&/g, '&amp;')), `an accessible Open for ${entry.id}`)
    assert.ok(page.includes(entry.why.replace(/"/g, '&quot;').replace(/'/g, '&#x27;')), `why curated is shown: ${entry.id}`)
  }
  for (const phrase of Object.values(links.DRIVE_KNOWLEDGE_BOUNDARY)) assert.ok(page.includes(phrase.replace(/&/g, '&amp;').replace(/>/g, '&gt;').replace(/</g, '&lt;')), `the boundary note is shown: ${phrase.slice(0, 40)}`)
  assert.match(page, /data-hm-knowledge-provenance/)
  assert.ok(page.includes(links.DEMO_PROVENANCE_NOTE))
  assert.match(page, /data-hm-knowledge-unconnected/)
  assert.match(page, /nothing can be connected or uploaded here/)
  assert.doesNotMatch(page, /Later · not scaffold|not scheduled|Future actions \(disabled/, 'no longer a scaffold')
  // no document content is rendered by the list: take a distinctive line of every referenced document
  for (const entry of knowledge.entries) {
    const body = full.requirements.find(item => item.id === LIB).docs.find(doc => doc.artifact.artifactId === entry.artifactId && doc.artifact.version === entry.version).content
    const line = body.split('\n').map(text => text.trim()).find(text => text.length > 50 && !/[<>&'"]/.test(text))
    if (line !== undefined) assert.ok(!page.includes(line), `${entry.id}: the page holds no copy of "${line.slice(0, 40)}..."`)
  }
  // heading structure and the deep link
  assert.equal(attr(page, 'aria-labelledby').includes('hm-title-knowledge'), true)
  const selected = html(h(ui.KnowledgePage, { route: route('knowledge', {}, { entry: 'kn-run-result-report' }), navigate: noop, state: STATE }))
  assert.deepEqual(attr(selected, 'data-hm-knowledge-selected').length, 1)
  assert.match(selected, /data-hm-knowledge-entry="kn-run-result-report"[^>]*data-hm-knowledge-selected/)
  const unknown = html(h(ui.KnowledgePage, { route: route('knowledge', {}, { entry: 'kn-nope' }), navigate: noop, state: STATE }))
  assert.match(unknown, /data-hm-knowledge-unknown-entry="kn-nope"/)
  assert.match(unknown, /role="alert"/)
  assert.equal(attr(unknown, 'data-hm-knowledge-selected').length, 0)
})

test('Knowledge page states: library absent is stated (never an empty success); registered but empty is a real zero', async () => {
  const ui = await load()
  const absent = html(h(ui.KnowledgePage, { route: route('knowledge'), navigate: noop, state: { requirements: [] } }))
  assert.match(absent, /data-hm-knowledge-page="absent"/)
  assert.match(absent, /data-hm-doc-absent/)
  assert.match(absent, /not registered in this store/)
  assert.doesNotMatch(absent, /data-hm-knowledge-entry=/)
  assert.doesNotMatch(absent, /data-hm-knowledge-empty/)
  const emptied = published(JSON.parse(JSON.stringify(full)))
  for (const doc of emptied.requirements.find(item => item.id === LIB).docs) doc.artifact.refs = doc.artifact.refs.filter(ref => ref.kind !== 'knowledge')
  const empty = html(h(ui.KnowledgePage, { route: route('knowledge'), navigate: noop, state: emptied }))
  assert.match(empty, /data-hm-knowledge-page="ready"/)
  assert.match(empty, /data-hm-knowledge-empty/)
  assert.match(empty, /data-hm-knowledge-total="0"/)
})

test('Chat surface: a thread shows its linked Project, card and run (open by id) next to the documents it cites; Side chat shows the same', async () => {
  const ui = await load()
  ui.docLibraryPublish(STATE)
  const opened = []
  const chat = html(h(ui.DocChatReferences, { threadId: THREAD, route: route('chat-group', { threadId: THREAD }), navigate: path => opened.push(path) }))
  assert.match(chat, new RegExp(`data-hm-doc-thread-context="${THREAD}"`))
  assert.deepEqual(attr(chat, 'data-hm-doc-context-open').sort(), ['card:task-14', 'project:proj-runtime', 'run:run-1042'])
  assert.match(chat, /Open work item task-14 in project proj-runtime/)
  assert.match(chat, /Open run run-1042 evidence/)
  assert.ok(chat.includes('art-demo-run-result@v1 (sha256 '), 'the exact versions cited at that card')
  // the all-threads Chat page shows the context of every thread that has one
  const all = html(h(ui.DocChatReferences, { threadId: '', route: route('chat'), navigate: noop }))
  assert.ok(attr(all, 'data-hm-doc-thread-context').includes(THREAD))
  assert.ok(attr(all, 'data-hm-doc-thread-context').includes('thread-runtime-planning'), 'a project-only reference opens its Project')
  // disabled destinations are explained, not silently dead
  const off = html(h(ui.DocChatReferences, { threadId: THREAD, route: route('chat-group', { threadId: THREAD }), navigate: noop, isAvailable: surface => (surface === 'project' ? 'The Projects app is disabled; the records are unchanged.' : true) }))
  assert.match(off, /data-hm-doc-link-unavailable="card:task-14"/)
  assert.match(off, /The Projects app is disabled; the records are unchanged\./)
  assert.doesNotMatch(off, /data-hm-doc-context-open="card:task-14"/)
  // the workbench thread view mounts the same component
  const { WorkbenchChatThread } = await import('../web/src/studio/hm/workbench-views.js')
  const wb = html(h(WorkbenchChatThread, { thread: { id: THREAD, type: 'group_hybrid', title: 'Runtime handoff review', hasMention: false }, route: route('chat-group', { threadId: THREAD }), navigate: noop }))
  assert.match(wb, /data-hm-doc-context-open="card:task-14"/)
})

test('the document detail lists the chat thread (with its card) and the Knowledge entry that reference this exact version', async () => {
  const ui = await load()
  const record = links.currentOf(LIBRARY, 'art-demo-run-result')
  const detail = model.docDetailModel({ ok: true, resolution: links.resolveRef(LIBRARY, record.ref), record, content: 'x', verified: true }, LIBRARY, S)
  const rendered = html(h(ui.DocDetail, { model: detail, loading: false, onClose: noop, onOpenVersion: noop, onNavigate: noop, closeRef: null }))
  assert.match(rendered, /data-hm-doc-reference="knowledge:kn-run-result-report"/)
  assert.match(rendered, /Why curated: /)
  assert.match(rendered, /data-hm-doc-reference="chat:t-runtime-handoff"/)
  assert.match(rendered, /About work item task-14, run run-1042\./)
  assert.match(rendered, /data-hm-doc-open-record="card:task-14"/)
  assert.match(rendered, /data-hm-doc-open-record="knowledge:kn-run-result-report"/)
  // Drive counts the Knowledge entry
  const drive = html(h(ui.DrivePage, { route: route('drive'), navigate: noop, state: STATE }))
  assert.match(drive, /1 knowledge entry/)
})

/* ═══ 5. structure: honest metadata, wiring, accessibility pins ══════════════════════════════════════════════════════════════════════════════════════════ */

test('structure: Knowledge is a real page (route metadata honest), dispatched in the entry, imported by the build, reachable from More, registered in the test script', () => {
  const surface = SURFACES.find(item => item.id === 'knowledge')
  assert.equal(surface.status, 'shell')
  assert.equal(surface.phase, 'P03A')
  assert.doesNotMatch(surface.summary, /scaffold|LATER|placeholder/i)
  assert.ok(surface.query.includes('entry'))
  assert.match(read('client.src.js'), /if \(surfaceId === 'knowledge'\) return h\(KnowledgePage, \{ route: hmRoute, navigate: hmNavigate, state, onReload:/)
  assert.match(read('web/scripts/make-legacy.mjs'), /import \{ KnowledgePage \} from '\.\/studio\/hm\/panel-knowledge\.js'/)
  const nav = read('web/src/studio/hm/nav.js')
  assert.match(nav, /id: 'knowledge', label: 'Knowledge', surface: 'knowledge'/, 'the account menu More module still opens the Knowledge route')
  assert.match(read('package.json'), /tests\/p03a-journey-knowledge\.test\.mjs/)
  assert.match(read('web/src/studio/hm/capability-map.js'), /overflow-knowledge', group: 'overflow', label: 'Knowledge \(curated references/)
})

test('structure: panel-knowledge.js reads the shared library only, has no storage / network / hex colour, dark partners, 44px targets and visible focus', () => {
  const strip = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const code = strip(read('web/src/studio/hm/panel-knowledge.js'))
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|\bfetch\s*\(|XMLHttpRequest|\/studio-api|WebSocket/)
  assert.doesNotMatch(code, /^import[^\n]*(BoardUI|react-router|@radix|lucide)/m)
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b(?![\w-])(?<!&#)/)
  assert.match(code, /useDocLibrary\(state\)/)
  assert.match(code, /useDocViewer\(/)
  assert.match(code, /docKnowledgeModel\(/)
  assert.doesNotMatch(code, /artifactId:\s*['"]art-|owner-dec-|kn-[a-z]/, 'no artifact, entry or decision id is hard-coded in the page')
  for (const literal of code.matchAll(/(['`])([^'`\n]*\b(?:bg|text|border)-(?:slate|indigo|emerald|rose|amber|violet)-(?:50|100|200|300|600|700|800|900)\b[^'`\n]*)\1/g)) assert.match(literal[2], /dark:/, `a lit colour without a dark: partner: ${literal[2].slice(0, 60)}`)
  assert.match(code, /min-h-11 min-w-11/, '44px buttons')
  assert.match(code, /focus-visible:ring-2/)
  assert.match(code, /min-w-0/)
  assert.match(code, /break-words/)
  const model_ = strip(read('web/src/studio/hm/doc-model.js'))
  assert.doesNotMatch(model_, /\bimport[^\n]*(react|context\.js)|\bwindow\b|\bDate\.now\b|Math\.random/, 'the model stays pure')
})
