// P03A section 4: durable document and artifact traceability. P03A section 5 tests 6, 7, 9, 10, 11 as far as they can be proved before the UI wiring.
//
//   - the manifest (stable id, version, source, SHA-256, times, surfaces) and the ID / version / supersede rule
//   - ONE canonical artifact, resolved by Project Artifacts, a card, a Decision, a Run and a Chat reference to the SAME id, version and hash
//   - a changed hash or version supersedes / invalidates explicitly; history is never rewritten
//   - persistence in the store DSH Studio already owns (reopened store, a second reader, a real HTTP round trip); nothing browser-local
// Everything is local: temp directories, no network beyond 127.0.0.1, no ~/.dsh, no Drive.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { addRef, DEMO_LINKS, invalidateVersion, recordsOf, repointRef, seedDemoLinks, syncLibrary } from '../src/host/artifact-library.js'
import * as meta from '../src/host/artifact-meta.js'
import { mutateReqDoc } from '../src/host/executor.js'
import { ADMIN_ROUTES } from '../src/host/domain.js'
import { accessLevelFor } from '../src/host/access.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { REGISTRY, buildManifest, factOf, verifyManifest } from '../tools/lib/parity-manifest.mjs'
import * as web from '../web/src/studio/hm/doc-links.js'

const ROOT = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, ROOT))
const readText = path => readFileSync(new URL(path, ROOT), 'utf8')
const manifest = JSON.parse(readText('docs/heymogul-parity/MANIFEST.json'))
const readCopy = path => (existsSync(new URL(path, ROOT)) ? read(path) : null)
const SOURCE = process.env.PARITY_SOURCE ?? '/Users/mogulos/mogul-os/.kimi-work/dsh-heymogul-parity-20261213'
const LIB = web.LIBRARY_REQUIREMENT_ID

const EXPECTED_IDS = [
  'art-parity-readme', 'art-parity-spec', 'art-prompt-p00', 'art-prompt-p01', 'art-prompt-p02', 'art-prompt-p03', 'art-prompt-p03a', 'art-prompt-p04', 'art-prompt-p05', 'art-prompt-p06',
  'art-review-p03', 'art-design-comms', 'art-design-refs', 'art-prov-license', 'art-prov-package', 'art-demo-run-result', 'art-demo-run-tests',
]

async function newStore() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-p03a-'))
  const open = () => new StudioStore(join(dir, 's.json'), { dbFile: join(dir, 's.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  const store = open()
  await store.ready
  return { store, dir, reopen: async () => { await store.chain; const again = open(); await again.ready; return again } }
}
const card = (id, project, extra = {}) => ({ id, title: id, status: 'dev', project, history: [], comments: [], checklist: [], cases: [], artifacts: [], tags: [], v8: { prior_run_ids: [] }, ...extra })
/** A store that has the demo's projects and the cards the demonstration links point at (a stand-in for the seeded fixture; the HTTP test below uses the real one). */
async function seededStore() {
  const ctx = await newStore()
  await ctx.store.mutate(state => {
    state.config.projects = ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'].map(id => ({ id, key: id.slice(5, 8).toUpperCase(), name: id, lead: '', description: '', status: 'active', iterations: [] }))
    state.tasks.push(
      card('task-14', 'proj-runtime', { v8: { prior_run_ids: ['run-1042'] }, cases: [{ id: 'c1-aaaa', title: 'contract validates' }], releaseId: 'rel-1' }),
      card('task-15', 'proj-runtime'), card('task-16', 'proj-runtime'), card('story-typed-handoffs', 'proj-runtime'),
      card('task-cred-1', 'proj-q4-credentialing'),
    )
    state.releases.push({ id: 'rel-1', version: 'v0.1.0', name: 'demo', status: 'draft' })
  })
  const sync = await syncLibrary(ctx.store, manifest, readCopy, { now: () => 1_800_000_000_000 })
  const links = await seedDemoLinks(ctx.store, { now: () => 1_800_000_001_000 })
  return { ...ctx, sync, links }
}
const libraryOf = store => web.libraryFromState({ requirements: store.snapshot().requirements.map(item => ({ ...item, docs: item.docs.map(doc => ({ ...doc, content: '', contentLength: doc.content.length })) })) })

/* ═══ 1. the manifest and the ID / version rule ═════════════════════════════════════════════════════════════════════════════════════════════════ */

test('manifest: stable ids, one entry per registry item, every field the P03A manifest asks for', () => {
  assert.deepEqual(manifest.entries.map(entry => entry.artifactId), EXPECTED_IDS, 'ids are stable and in registry order')
  assert.deepEqual(REGISTRY.map(item => item.id), EXPECTED_IDS)
  for (const entry of manifest.entries) {
    assert.ok(meta.isArtifactId(entry.artifactId) && entry.artifactId.length <= 30, entry.artifactId)
    assert.match(entry.version, /^v[1-9]\d*$/)
    assert.match(entry.sha256, /^[0-9a-f]{64}$/)
    assert.ok(entry.bytes > 0)
    assert.ok(entry.source.path !== '' && entry.source.rel !== '', `${entry.artifactId} names its source`)
    assert.ok(!Number.isNaN(Date.parse(entry.createdAt)) && !Number.isNaN(Date.parse(entry.updatedAt)), `${entry.artifactId} has times`)
    assert.ok(Array.isArray(entry.routes) && Array.isArray(entry.surfaces) && entry.routes.length + entry.surfaces.length > 0, `${entry.artifactId} names affected routes or surfaces`)
    assert.equal(entry.ref, meta.formatRef(entry))
    assert.equal(entry.versions.at(-1).sha256, entry.sha256)
    assert.ok(meta.ARTIFACT_TYPES.includes(entry.type))
  }
  const ids = new Set(manifest.entries.map(entry => entry.artifactId))
  assert.equal(ids.size, manifest.entries.length)
  for (const must of ['specification', 'prompt', 'design_reference', 'review_report', 'test_evidence', 'guide']) assert.ok(manifest.entries.some(entry => entry.type === must), `type ${must} is present`)
})

test('manifest: every copy under docs/heymogul-parity hashes to its entry (the hashes match the copies)', () => {
  assert.deepEqual(verifyManifest(manifest, readCopy), [])
  const inline = manifest.entries.filter(entry => entry.inline)
  assert.equal(inline.length, 14)
  for (const entry of inline) assert.equal(meta.sha256Hex(read(entry.copy)), entry.sha256, entry.artifactId)
  for (const entry of manifest.entries.filter(item => !item.inline)) assert.equal(entry.copy, '', `${entry.artifactId} is reference-only: no copy, no inlined content`)
})

test('manifest: the package was COPIED, not moved or edited (originals still hash to the manifest, when the package is on this machine)', { skip: !existsSync(SOURCE) && 'the parity package is not on this machine' }, () => {
  for (const entry of manifest.entries.filter(item => item.origin === 'package')) {
    assert.ok(existsSync(join(SOURCE, entry.source.rel)), `${entry.source.rel} still exists at the source`)
    assert.equal(meta.sha256Hex(readFileSync(join(SOURCE, entry.source.rel))), entry.sha256, `${entry.source.rel} is unmodified`)
  }
})

test('manifest: the frozen design reference is hash-only and agrees with the README and the design-reference manifest', () => {
  const comms = manifest.entries.find(entry => entry.artifactId === 'art-design-comms')
  assert.equal(comms.inline, false)
  assert.equal(comms.sha256, '04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774')
  assert.ok(readText('docs/heymogul-parity/README.md').includes(comms.sha256), 'the README states the same SHA-256')
  const refs = JSON.parse(readText('docs/heymogul-parity/references/design-references.manifest.json'))
  assert.equal(refs.references[0].sha256, comms.sha256)
  assert.equal(refs.references[0].frozenSha256, comms.sha256)
  assert.deepEqual([refs.references[0].inlined, refs.references[0].copied], [false, false])
})

test('manifest: a tampered copy is reported, and the report says a regeneration becomes a NEW version', () => {
  const tampered = path => (path.endsWith('P03A-STUDIO-DESTINATIONS-PROJECT-TEMPLATES-AND-TRACEABILITY.md') ? Buffer.from('changed') : readCopy(path))
  const problems = verifyManifest(manifest, tampered)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /art-prompt-p03a: the copy .* hashes to/)
  assert.match(problems[0], /new version/)
  assert.ok(verifyManifest({ entries: [{ ...manifest.entries[0], copy: 'docs/heymogul-parity/nope.md' }] }, readCopy)[0].includes('missing'))
  assert.ok(verifyManifest({ entries: [manifest.entries[0], manifest.entries[0]] }, readCopy).some(problem => problem.includes('duplicate')))
})

test('version rule: same bytes keep the entry byte for byte; changed bytes become the NEXT version and the old one is superseded, never edited', () => {
  const files = new Map(manifest.entries.map(entry => [entry.artifactId, { sha256: entry.sha256, bytes: entry.bytes, at: Date.parse(entry.updatedAt) }]))
  const same = buildManifest({ files, previous: manifest, sourceRoot: manifest.sourceRoot })
  assert.deepEqual(same.entries, manifest.entries, 'an unchanged package regenerates the identical manifest')

  const changed = new Map(files)
  const at = Date.parse('2026-12-20T10:00:00Z')
  changed.set('art-prompt-p03a', factOf(Buffer.from('a revised amendment'), at))
  const next = buildManifest({ files: changed, previous: manifest, sourceRoot: manifest.sourceRoot })
  const entry = next.entries.find(item => item.artifactId === 'art-prompt-p03a')
  const old = manifest.entries.find(item => item.artifactId === 'art-prompt-p03a')
  const oldNum = Number(old.version.slice(1))
  assert.equal(entry.version, 'v' + (oldNum + 1), 'the next number after the current one')
  assert.equal(entry.versions.length, old.versions.length + 1)
  const penultimate = entry.versions.length - 2
  assert.deepEqual(entry.versions[penultimate], { ...old.versions[penultimate], state: 'superseded', supersededAt: '2026-12-20T10:00:00.000Z', supersededBy: meta.formatRef({ artifactId: 'art-prompt-p03a', version: 'v' + (oldNum + 1), sha256: entry.sha256 }) })
  assert.equal(entry.versions[penultimate].sha256, old.sha256, 'the superseded version keeps its bytes hash')
  assert.equal(entry.createdAt, old.createdAt, 'the artifact keeps its creation time')
  assert.equal(entry.updatedAt, '2026-12-20T10:00:00.000Z')
  assert.equal(entry.artifactId, old.artifactId, 'the id is stable across versions')
  assert.deepEqual(verifyManifest(next, () => Buffer.from('a revised amendment')).filter(problem => !problem.includes('hashes to')), [], 'history stays contiguous and consistent')
  assert.deepEqual(next.entries.filter(item => item.artifactId !== 'art-prompt-p03a'), manifest.entries.filter(item => item.artifactId !== 'art-prompt-p03a'), 'no other entry moved')
  const back = new Map(changed)
  back.set('art-prompt-p03a', { sha256: old.sha256, bytes: old.bytes, at: at + 1000 })
  assert.equal(buildManifest({ files: back, previous: next }).entries.find(item => item.artifactId === 'art-prompt-p03a').version, 'v' + (oldNum + 2), 'reverting the content is a new version too, not a rewrite of an old one')
})

test('version rule (pure): nextVersion and planRegistration', () => {
  assert.deepEqual(meta.nextVersion(undefined, 'a'.repeat(64)), { version: 'v1', changed: true, supersedes: '' })
  assert.deepEqual(meta.nextVersion({ version: 'v2', sha256: 'a'.repeat(64) }, 'a'.repeat(64)), { version: 'v2', changed: false, supersedes: '' })
  assert.deepEqual(meta.nextVersion({ version: 'v2', sha256: 'a'.repeat(64) }, 'b'.repeat(64)), { version: 'v3', changed: true, supersedes: 'v2' })
  const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64)
  assert.equal(meta.planRegistration([], { version: 'v1', sha256: a }).action, 'add')
  assert.equal(meta.planRegistration([{ version: 'v1', sha256: a }], { version: 'v1', sha256: a }).action, 'noop')
  assert.equal(meta.planRegistration([{ version: 'v1', sha256: a }], { version: 'v2', sha256: b }).action, 'supersede')
  assert.equal(meta.planRegistration([{ version: 'v1', sha256: a }], { version: 'v1', sha256: b }).code, 'version_reused')
  assert.equal(meta.planRegistration([{ version: 'v1', sha256: a }, { version: 'v2', sha256: b }], { version: 'v1', sha256: c }).code, 'version_reused')
  assert.equal(meta.planRegistration([{ version: 'v2', sha256: a }], { version: 'v1', sha256: b }).code, 'older_version')
  assert.equal(meta.planRegistration([{ version: 'v1', sha256: a }], { version: 'v2', sha256: a }).code, 'same_bytes')
  assert.equal(meta.planRegistration([], { version: '1', sha256: a }).code, 'malformed')
})

test('reference grammar: host and web agree on every vector, and malformed references are refused', () => {
  const sha = meta.sha256Hex('x')
  const cases = [{ artifactId: 'art-parity-spec', version: 'v1', sha256: sha }, { artifactId: 'art-a', version: 'v12', sha256: sha }]
  for (const input of cases) {
    const text = meta.formatRef(input)
    assert.equal(web.formatRef(input), text)
    assert.deepEqual(meta.parseRef(text), { ok: true, artifactId: input.artifactId, version: input.version, hash12: sha.slice(0, 12) })
    assert.deepEqual(web.parseRef(text), { ok: true, artifactId: input.artifactId, version: input.version, hash12: sha.slice(0, 12) })
    assert.equal(web.formatAddress(input), meta.formatAddress(input))
  }
  for (const bad of ['', 'art-x@v1', 'artifact://art-x@v1', 'artifact://art-x@v0#sha256:aaaaaaaaaaaa', 'artifact://ART-x@v1#sha256:aaaaaaaaaaaa', 'artifact://art-x@v1#sha256:AAAAAAAAAAAA', 'artifact://art-x@v1#sha256:aaaaaaaaaaa', 'artifact://../x@v1#sha256:aaaaaaaaaaaa']) {
    assert.equal(meta.parseRef(bad).ok, false, bad)
    assert.equal(web.parseRef(bad).ok, false, bad)
  }
  assert.equal(meta.parseAddress('art-parity-spec@v2').ok, true)
  assert.equal(web.parseAddress('art-parity-spec@v2').ok, true)
  assert.equal(web.parseAddress('art-parity-spec').ok, false)
})

test('the browser-side SHA-256 equals node crypto (plain http has no crypto.subtle)', () => {
  for (const text of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'héllo wörld ✓ 日本語', 'line\nbreak\r\n', readText('docs/heymogul-parity/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md')]) {
    assert.equal(web.sha256Text(text), meta.sha256Hex(text), JSON.stringify(text.slice(0, 20)))
  }
})

/* ═══ 2. one canonical artifact, five surfaces ══════════════════════════════════════════════════════════════════════════════════════════════════ */

test('the library registers every manifest entry, once, as a requirement document with artifact metadata (no second store)', async () => {
  const { store, sync, links, dir } = await seededStore()
  try {
    assert.deepEqual(sync.refused, [])
    assert.equal(sync.created.length, 17)
    assert.deepEqual(links.refused, [])
    assert.equal(links.added, DEMO_LINKS.length)
    const state = store.snapshot()
    assert.deepEqual(Object.keys(state).sort(), ['audit', 'config', 'fallbackFolder', 'releases', 'requirements', 'revision', 'tasks', 'updatedAt'], 'no new top-level state key: no parallel store')
    const library = state.requirements.find(item => item.id === LIB)
    assert.equal(library.docs.length, 17)
    assert.ok(library.docs.every(doc => doc.artifact !== undefined && doc.id === meta.docRecordId(doc.artifact.artifactId, doc.artifact.version)))
    const spec = library.docs.find(doc => doc.artifact.artifactId === 'art-parity-spec')
    assert.equal(spec.content, readText('docs/heymogul-parity/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md'), 'the content is the copy, byte for byte')
    assert.equal(meta.contentIntegrity(spec.content, spec.artifact).ok, true)
    const reference = library.docs.find(doc => doc.artifact.artifactId === 'art-design-comms')
    assert.deepEqual([reference.content, reference.artifact.inline], ['', false], 'a large design reference is not inlined')
    assert.equal(reference.artifact.sha256, '04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Project Artifacts, a card, a Decision, a Run and a Chat reference resolve the SAME id, version and hash', async () => {
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    const want = library.records.find(record => record.artifactId === 'art-parity-spec')
    const specVersion = manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version
    const same = resolution => {
      assert.equal(resolution.status, 'current')
      assert.equal(resolution.record.recordId, want.recordId)
      assert.equal(resolution.record.sha256, want.sha256)
      assert.equal(resolution.record.address, `art-parity-spec@${specVersion}`)
    }
    const row = web.projectArtifactRows(library, 'proj-runtime').find(item => item.artifactId === 'art-parity-spec')
    assert.equal(row.hash, want.sha256)
    assert.equal(row.version, specVersion, 'the row carries the CURRENT version of the spec')
    same(web.resolveRef(library, row.ref))
    for (const [label, links] of [['card task-14', web.cardLinks(library, 'task-14')], ['decision q-9', web.decisionLinks(library, 'q-9')], ['chat thread', web.chatLinks(library, 'thread-runtime-planning')]]) {
      const link = links.find(item => item.record.artifactId === 'art-parity-spec')
      assert.ok(link, `${label} links the specification`)
      same(link.resolution)
      assert.equal(link.record.recordId, row.recordId, label)
    }
    // the same address text, as a Chat message or a Drive row would carry it
    same(web.resolveRef(library, `art-parity-spec@${specVersion}`))
    same(web.resolveRef(library, { artifactId: 'art-parity-spec', version: specVersion, sha256: want.sha256 }))
    assert.equal(web.libraryRows(library).find(item => item.artifactId === 'art-parity-spec').hash12, want.hash12, 'the Drive library row is the same record')
    // run evidence
    const slots = web.runEvidence(library, 'run-1042')
    assert.deepEqual(slots.map(slot => [slot.kind, slot.status]), [['result_report', 'recorded'], ['test_output', 'recorded'], ['screenshot', 'not_recorded'], ['review', 'not_recorded']])
    assert.equal(slots[0].entries[0].record.artifactId, 'art-demo-run-result')
    assert.equal(slots[1].entries[0].record.artifactId, 'art-demo-run-tests')
    assert.match(slots[3].reason, /outstanding/)
    assert.match(slots[2].reason, /No screenshot/)
    assert.ok(slots.filter(slot => slot.status === 'not_recorded').every(slot => slot.entries.length === 0), 'a missing slot never carries a passing placeholder')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('ONE canonical artifact with many references: one record, many projects, nothing duplicated', async () => {
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    const p03a = library.records.filter(record => record.artifactId === 'art-prompt-p03a')
    assert.equal(p03a.length, 1, 'one record')
    const ids = ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'].map(project => web.projectArtifactRows(library, project).find(row => row.artifactId === 'art-prompt-p03a'))
    assert.ok(ids.every(Boolean), 'all three projects list it')
    assert.equal(new Set(ids.map(row => row.recordId)).size, 1)
    assert.equal(new Set(ids.map(row => row.hash)).size, 1)
    assert.equal(ids[0].counts.projects, 3, 'the library says it is referenced from three projects')
    assert.equal(web.projectArtifactRows(library, 'proj-q4-credentialing').length, 1, 'a project sees only what it references (a filtered projection)')
    assert.equal(web.libraryRows(library).filter(row => row.artifactId === 'art-prompt-p03a').length, 1, 'the global library lists it once')
    assert.ok(web.libraryRows(library).length >= web.projectArtifactRows(library, 'proj-runtime').length)
    const row = web.projectArtifactRows(library, 'proj-runtime').find(item => item.artifactId === 'art-prompt-p03a')
    assert.equal(row.counts.decisions, 3)
    assert.equal(row.counts.cards, 1)
    for (const field of ['typeLabel', 'version', 'hash', 'source', 'counts', 'provenance', 'state']) assert.ok(row[field] !== undefined, field)
    // card detail shows ONLY its linked documents
    assert.deepEqual(web.cardLinks(library, 'task-14').map(item => item.record.artifactId).sort(), ['art-demo-run-result', 'art-demo-run-tests', 'art-parity-spec', 'art-prompt-p02'])
    assert.deepEqual(web.cardLinks(library, 'task-15').map(item => item.record.artifactId), ['art-parity-spec'])
    assert.deepEqual(web.cardLinks(library, 'task-cred-1'), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Decisions link the owner decisions that affect templates, routes, gates and lifecycle, with the exact versions behind them', async () => {
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    const decisions = web.projectDecisionRecords(library, 'proj-runtime')
    const byId = Object.fromEntries(decisions.map(item => [item.id, item]))
    assert.deepEqual(byId['owner-dec-template-boundary'].affects.sort(), ['lifecycle', 'templates'])
    assert.deepEqual(byId['owner-dec-studio-placement'].affects, ['routes'])
    assert.deepEqual(byId['owner-dec-doc-traceability'].affects.sort(), ['lifecycle', 'routes'])
    assert.deepEqual(byId['owner-dec-no-production'].affects, ['gates'])
    const cur = id => manifest.entries.find(entry => entry.artifactId === id).version
    assert.deepEqual(byId['owner-dec-template-boundary'].links.map(item => item.record.address).sort(), [`art-parity-readme@${cur('art-parity-readme')}`, `art-prompt-p03a@${cur('art-prompt-p03a')}`].sort())
    assert.ok(byId['q-9'] && byId['ai-req-7'], 'the Needs You decisions of the fixture link their documents too')
    assert.ok(decisions.every(item => item.links.every(link => link.resolution.status === 'current')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('demonstration provenance: every synthetic link and demo evidence document says so, and the real backlog is not claimed', async () => {
  assert.ok(DEMO_LINKS.every(link => link.ref.synthetic === true), 'every seeded link is labelled synthetic')
  assert.equal(web.DEMO_PROVENANCE_LABEL, 'Demonstration provenance')
  assert.match(web.DEMO_PROVENANCE_NOTE, /not the real HeyMogul implementation backlog/)
  for (const id of ['art-demo-run-result', 'art-demo-run-tests']) {
    const entry = manifest.entries.find(item => item.artifactId === id)
    assert.equal(entry.synthetic, true)
    assert.match(readText(entry.copy), /SYNTHETIC/)
  }
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    for (const row of web.projectArtifactRows(library, 'proj-runtime')) assert.equal(row.provenance, 'Demonstration provenance', row.artifactId)
    assert.ok(web.cardLinks(library, 'task-14').every(link => link.provenance === 'Demonstration provenance'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/* ═══ 3. supersede and invalidate (test 10) ═══════════════════════════════════════════════════════════════════════════════════════════════════ */

const entryOf = (version, text, history) => ({
  artifactId: 'art-test-doc', title: 'Test doc', type: 'specification', version, sha256: meta.sha256Hex(text), bytes: Buffer.byteLength(text), inline: true, synthetic: false,
  source: { path: '/src/doc.md', rel: 'doc.md' }, copy: 'docs/heymogul-parity/doc.md', createdAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z', routes: ['project'], surfaces: ['project:artifacts'],
  versions: history ?? [{ version, sha256: meta.sha256Hex(text), bytes: Buffer.byteLength(text), at: '2026-12-15T00:00:00.000Z', state: 'current' }],
})
const manifestOf = entry => ({ entries: [entry] })
const readerOf = text => () => Buffer.from(text)

test('a changed version SUPERSEDES explicitly: v1 stays readable, its references go stale, nothing is silently moved', async () => {
  const { store, dir } = await seededStore()
  try {
    const v1 = 'first text\n'
    const v2 = 'second text\n'
    assert.equal((await syncLibrary(store, manifestOf(entryOf('v1', v1)), readerOf(v1))).created[0], 'art-test-doc@v1')
    const added = await addRef(store, { artifactId: 'art-test-doc', version: 'v1', ref: { kind: 'card', target: 'task-14', label: 'cites the doc' } })
    assert.equal(added.ok, true)
    const report = await syncLibrary(store, manifestOf(entryOf('v2', v2, [
      { version: 'v1', sha256: meta.sha256Hex(v1), bytes: 11, at: '2026-12-15T00:00:00.000Z', state: 'superseded', supersededBy: 'x' },
      { version: 'v2', sha256: meta.sha256Hex(v2), bytes: 12, at: '2026-12-16T00:00:00.000Z', state: 'current' },
    ])), readerOf(v2), { now: () => 1_900_000_000_000 })
    assert.deepEqual(report.superseded, [{ artifactId: 'art-test-doc', from: 'v1', to: 'v2' }])

    const [old, next] = recordsOf(store.snapshot(), 'art-test-doc')
    assert.equal(old.content, v1, 'v1 content is untouched')
    assert.equal(next.content, v2)
    assert.equal(old.artifact.state, 'superseded')
    assert.equal(old.artifact.supersededBy, meta.formatRef(next.artifact))
    assert.equal(next.artifact.supersedes, meta.formatRef(old.artifact))
    assert.equal(old.artifact.refs[0].state, 'superseded', 'the reference on v1 is marked stale')
    assert.equal(old.artifact.refs[0].supersededBy, meta.formatRef(next.artifact))
    assert.equal(next.artifact.refs.length, 0, 'the new version has NO reference until someone moves one deliberately')

    const library = libraryOf(store)
    const stale = web.cardLinks(library, 'task-14').find(link => link.record.artifactId === 'art-test-doc')
    assert.equal(stale.record.version, 'v1', 'the card still names v1')
    assert.equal(stale.resolution.status, 'superseded')
    assert.equal(stale.resolution.open, true, 'and it still opens the EXACT old version')
    assert.match(stale.resolution.message, /Superseded by v2/)
    assert.equal(stale.stale, true)
    assert.equal(web.resolveRef(library, 'art-test-doc@v2').status, 'current')
    assert.equal(web.resolveRef(library, 'art-test-doc@v3').status, 'missing_version')
    assert.equal(web.resolveRef(library, `artifact://art-test-doc@v1#sha256:${meta.sha256Hex(v1).slice(0, 12)}`).status, 'superseded')
    assert.equal(web.resolveRef(library, `artifact://art-test-doc@v1#sha256:${meta.sha256Hex(v2).slice(0, 12)}`).status, 'hash_mismatch', 'a reference with the wrong hash is never opened')
    const projectRow = web.projectArtifactRows(library, 'proj-runtime').find(row => row.artifactId === 'art-test-doc')
    assert.deepEqual([projectRow.version, projectRow.state, projectRow.stale, projectRow.staleRefs], ['v1', 'superseded', true, 1], 'Project Artifacts flags the stale pointer')

    // a new reference to the superseded version is refused; moving one is an explicit act that keeps the old reference
    assert.equal((await addRef(store, { artifactId: 'art-test-doc', version: 'v1', ref: { kind: 'card', target: 'task-15' } })).code, 'target_superseded')
    const moved = await repointRef(store, { artifactId: 'art-test-doc', fromVersion: 'v1', refId: old.artifact.refs[0].id, toVersion: 'v2' })
    assert.equal(moved.ok, true)
    const [old2, next2] = recordsOf(store.snapshot(), 'art-test-doc')
    assert.equal(old2.artifact.refs[0].state, 'superseded')
    assert.equal(old2.artifact.refs[0].supersededBy, meta.formatRef(next2.artifact))
    assert.equal(next2.artifact.refs[0].state, 'active')
    assert.equal(next2.artifact.refs[0].supersedes, old2.artifact.refs[0].id, 'the new reference points back at the one it replaced')
    assert.deepEqual([next2.artifact.refs[0].kind, next2.artifact.refs[0].target], ['card', 'task-14'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('history is append-only: a reused number, an older number, the same bytes under a new number, a bad copy and a full library are REFUSED', async () => {
  const { store, dir } = await newStore()
  try {
    const v1 = 'one\n'
    await syncLibrary(store, manifestOf(entryOf('v1', v1)), readerOf(v1))
    const run = (entry, text) => syncLibrary(store, manifestOf(entry), readerOf(text))
    assert.equal((await run(entryOf('v1', 'different\n'), 'different\n')).refused[0].code, 'version_reused')
    assert.equal((await run(entryOf('v2', v1), v1)).refused[0].code, 'same_bytes')
    assert.equal((await run(entryOf('v1', v1), v1)).unchanged[0], 'art-test-doc@v1', 'registering the same bytes again is a no-op')
    await run(entryOf('v2', 'two\n'), 'two\n')
    assert.equal((await run(entryOf('v1', 'one again\n'), 'one again\n')).refused[0].code, 'version_reused')
    assert.equal((await syncLibrary(store, manifestOf(entryOf('v3', 'three\n')), readerOf('NOT three\n'))).refused[0].code, 'copy_hash_mismatch', 'a copy that does not hash to its entry is not registered')
    assert.equal((await syncLibrary(store, manifestOf(entryOf('v3', 'three\n')), () => null)).refused[0].code, 'copy_missing')
    assert.equal(recordsOf(store.snapshot(), 'art-test-doc').length, 2, 'refusals changed nothing')
    assert.equal((await syncLibrary(store, manifestOf({ ...entryOf('v3', 'x'), artifactId: 'bad id' }), readerOf('x'))).refused[0].code, 'malformed')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('invalidating a version marks it and its references; nothing is deleted; a reason is required', async () => {
  const { store, dir } = await seededStore()
  try {
    const specVersion = manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version
    assert.equal((await invalidateVersion(store, { artifactId: 'art-parity-spec', version: specVersion, reason: '' })).code, 'reason_required')
    assert.equal((await invalidateVersion(store, { artifactId: 'art-parity-spec', version: 'v99', reason: 'x' })).code, 'unknown_version')
    assert.equal((await invalidateVersion(store, { artifactId: 'art-parity-spec', version: specVersion, reason: 'The spec was found to contradict the owner decision' })).ok, true)
    const library = libraryOf(store)
    const link = web.cardLinks(library, 'task-14').find(item => item.record.artifactId === 'art-parity-spec')
    assert.equal(link.resolution.status, 'invalidated')
    assert.match(link.resolution.message, /contradict the owner decision/)
    assert.equal(link.refState, 'invalidated')
    assert.equal(recordsOf(store.snapshot(), 'art-parity-spec')[0].content.length > 1000, true, 'the record is kept')
    assert.equal((await addRef(store, { artifactId: 'art-parity-spec', version: specVersion, ref: { kind: 'card', target: 'task-16' } })).code, 'target_invalidated')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('version records are immutable through the ordinary document routes', async () => {
  const { store, dir } = await seededStore()
  try {
    const docId = 'art-parity-spec-' + manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version
    await assert.rejects(mutateReqDoc(store, { id: LIB, action: 'update', docId, doc: { content: 'rewritten' } }), /immutable/)
    await assert.rejects(mutateReqDoc(store, { id: LIB, action: 'remove', docId }), /cannot be removed/)
    await mutateReqDoc(store, { id: LIB, action: 'baseline', docId, by: 'x' })
    await assert.rejects(mutateReqDoc(store, { id: LIB, action: 'rollback', by: 'x' }), /immutable/)
    assert.equal(recordsOf(store.snapshot(), 'art-parity-spec')[0].content, readText('docs/heymogul-parity/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md'))
    // and if the bytes DID change underneath, it is reported, not accepted
    await store.mutate(state => { state.requirements.find(item => item.id === LIB).docs.find(doc => doc.id === docId).content += 'tampered' })
    const record = recordsOf(store.snapshot(), 'art-parity-spec')[0]
    assert.equal(meta.contentIntegrity(record.content, record.artifact).ok, false)
    const library = libraryOf(store)
    const result = await web.fetchArtifactVersion(async () => ({ requirement: store.snapshot().requirements.find(item => item.id === LIB) }), library, 'art-parity-spec@' + manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version)
    assert.deepEqual([result.ok, result.verified, result.content], [false, false, ''])
    assert.match(result.message, /Integrity failure/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/* ═══ 4. identity preservation: cards, runs, test cases, releases (tests 7 and 9) ═══════════════════════════════════════════════════════════════ */

test('test-case and release links keep the canonical card / run / artifact identity, and a link that disagrees is refused, not repaired', async () => {
  const { store, dir } = await seededStore()
  try {
    const add = ref => addRef(store, { artifactId: 'art-demo-run-tests', version: 'v1', ref })
    const ok = await add({ kind: 'test_case', target: 'task-14::c1-aaaa', project: 'proj-runtime', runId: 'run-1042', label: 'contract validates', synthetic: true })
    assert.equal(ok.ok, true)
    assert.deepEqual([ok.ref.cardId, ok.ref.runId, ok.ref.target], ['task-14', 'run-1042', 'task-14::c1-aaaa'])
    const rel = await add({ kind: 'release', target: 'rel-1', project: 'proj-runtime', cardIds: ['task-14'], synthetic: true })
    assert.equal(rel.ok, true)
    const library = libraryOf(store)
    const testLink = web.testCaseLinks(library, 'task-14', 'c1-aaaa')[0]
    assert.equal(testLink.record.address, 'art-demo-run-tests@v1')
    assert.equal(testLink.record.sha256, web.cardLinks(library, 'task-14').find(item => item.record.artifactId === 'art-demo-run-tests').record.sha256, 'the test case, the card and the run name the same bytes')
    assert.equal(web.releaseLinks(library, 'rel-1')[0].ref.cardIds[0], 'task-14')
    assert.equal(web.runEvidence(library, 'run-1042')[1].entries[0].record.recordId, testLink.record.recordId)

    const refused = async (ref, code) => assert.equal((await add(ref)).code, code, JSON.stringify(ref))
    await refused({ kind: 'card', target: 'RUN-014', project: 'proj-runtime' }, 'unknown_card')                       // a code is not an id
    await refused({ kind: 'card', target: 'task-14', project: 'proj-q4-credentialing' }, 'card_project_mismatch')     // another project's card
    await refused({ kind: 'run', target: 'run-9999', cardId: 'task-14', project: 'proj-runtime' }, 'run_not_on_card')
    await refused({ kind: 'run', target: 'run-1042', project: 'proj-runtime' }, 'unknown_card')                       // a run names its card
    await refused({ kind: 'run', target: 'run-1042', cardId: 'task-15', project: 'proj-runtime' }, 'run_not_on_card') // run of another card
    await refused({ kind: 'test_case', target: 'task-14::nope', project: 'proj-runtime' }, 'unknown_case')
    await refused({ kind: 'test_case', target: 'task-14::c1-aaaa', project: 'proj-runtime', runId: 'run-7' }, 'run_not_on_card')
    await refused({ kind: 'release', target: 'rel-404', project: 'proj-runtime' }, 'unknown_release')
    await refused({ kind: 'release', target: 'rel-1', project: 'proj-runtime', cardIds: ['task-15'] }, 'card_not_in_release')
    await refused({ kind: 'decision', target: 'q-1' }, 'project_required')
    await refused({ kind: 'decision', target: 'q-1', project: 'proj-nope' }, 'unknown_project')
    await refused({ kind: 'chat', target: 'bad id!', project: 'proj-runtime' }, 'malformed')
    await refused({ kind: 'wiki', target: 'x', project: 'proj-runtime' }, 'malformed')
    assert.equal((await addRef(store, { artifactId: 'art-demo-run-tests', version: 'v1', hash12: 'aaaaaaaaaaaa', ref: { kind: 'project', target: 'proj-runtime' } })).code, 'hash_mismatch')
    assert.equal((await addRef(store, { artifactId: 'art-demo-run-tests', version: 'v7', ref: { kind: 'project', target: 'proj-runtime' } })).code, 'unknown_version')
    assert.equal((await add({ kind: 'card', target: 'task-14', project: 'proj-runtime' })).existed, true, 'the same link twice is one link')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a Knowledge entry references an artifact and cannot hold a copy; Drive and Project rows are the same records', async () => {
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    const record = library.records.find(item => item.artifactId === 'art-parity-spec')
    const entry = web.knowledgeEntry(record, 'Parity contract (curated)')
    assert.deepEqual(Object.keys(entry).sort(), ['artifactId', 'hash12', 'ref', 'title', 'version'], 'no content field')
    assert.equal(web.resolveRef(library, entry.ref).record.recordId, record.recordId)
    assert.ok(!('content' in web.libraryRows(library)[0]))
    const text = Object.values(web.DRIVE_KNOWLEDGE_BOUNDARY).join(' ')
    for (const phrase of [/storage and retrieval adapter/, /not a second source of truth/, /never holds a copy/, /project-filtered projection/, /only the documents linked to that card/, /proposed global-library destination, not locked/, /No external Drive connection or upload/]) assert.match(text, phrase)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/* ═══ 5. persistence: nothing exists only in the browser (test 11) ══════════════════════════════════════════════════════════════════════════════ */

test('the library survives a restart and a second reader sees the same records and the same exact content', async () => {
  const { store, dir, reopen } = await seededStore()
  try {
    const before = libraryOf(store).records
    const again = await reopen()
    assert.deepEqual(libraryOf(again).records, before, 'a fresh reader of the persisted store sees identical records, references included')
    const library = libraryOf(again)
    const api = async (route, body) => { assert.equal(route, '/requirement/get'); return { ok: true, requirement: again.snapshot().requirements.find(item => item.id === body.id) } }
    const result = await web.fetchArtifactVersion(api, library, 'art-prompt-p02@v1')
    assert.equal(result.ok, true)
    assert.equal(result.verified, true)
    assert.equal(result.content, readText('docs/heymogul-parity/prompts/P02-CANONICAL-CARD-CONTRACT-AND-SAFETY.md'))
    const reference = await web.fetchArtifactVersion(api, library, 'art-design-comms@v1')
    assert.deepEqual([reference.ok, reference.referenceOnly, reference.content], [true, true, ''])
    assert.match(reference.message, /Reference-only.*04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774/)
    // idempotent re-sync and re-link on the reopened store
    const resync = await syncLibrary(again, manifest, readCopy)
    assert.deepEqual([resync.created.length, resync.unchanged.length, resync.refused.length], [0, 17, 0])
    const relink = await seedDemoLinks(again)
    assert.deepEqual([relink.added, relink.existed, relink.refused.length], [0, DEMO_LINKS.length, 0])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('absent or unavailable data is stated, never presented as an empty success', async () => {
  const none = web.libraryFromState({ requirements: [] })
  assert.equal(none.present, false)
  assert.equal(web.resolveRef(none, 'art-parity-spec@v1').status, 'library_absent')
  assert.equal(web.resolveRef(none, 'nope').status, 'malformed')
  assert.deepEqual(web.cardLinks(none, 'task-14'), [])
  assert.deepEqual(web.projectArtifactRows(none, 'proj-runtime'), [])
  assert.ok(web.runEvidence(none, 'run-1042').every(slot => slot.status === 'not_recorded' && /not loaded/.test(slot.reason)))
  const { store, dir } = await seededStore()
  try {
    const library = libraryOf(store)
    assert.equal(web.resolveRef(library, 'art-nope@v1').status, 'missing_artifact')
    const failing = await web.fetchArtifactVersion(async () => { throw new Error('denied') }, library, `art-parity-spec@${manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version}`)
    assert.deepEqual([failing.ok, failing.content], [false, ''])
    assert.match(failing.message, /could not be read: denied/)
    assert.deepEqual(web.libraryFromState(undefined).present, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('no browser-local state: the web module has no storage, no module-level collection, and no copy of any document', () => {
  const source = readText('web/src/studio/hm/doc-links.js')
  for (const banned of [/localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /window\./, /\bfetch\(/, /\bDate\.now\(/]) assert.doesNotMatch(source, banned, String(banned))
  assert.doesNotMatch(source, /^(?:export )?(?:let|var) /m, 'no mutable module state')
  assert.doesNotMatch(source, /^(?:export )?const \w+ = (?:\[\]|new (?:Map|Set)\(\))/m, 'no module-level collection a tab could fill')
  const host = readText('src/host/artifact-library.js') + readText('src/host/artifact-meta.js')
  assert.doesNotMatch(host, /localStorage|sessionStorage|indexedDB/)
  assert.doesNotMatch(host, /fetch\(|https?:\/\/(?!127)/, 'no network call, no Drive upload')
  assert.doesNotMatch(host, /saveRequirement\(|ensureReqFolder\(|syncArtifact\(|from '[^']*(?:feishu|drive-sync|doc-sink|lark)/i, 'the library never goes near a Drive folder')
})

/* ═══ 6. a real HTTP round trip against the real host (isolated DSH_HOME) ═════════════════════════════════════════════════════════════════════════ */

const home = mkdtempSync(join(tmpdir(), 'dsh-p03a-http-'))
process.env.DSH_HOME = home
let server
let base
const disposers = []
const call = async (path, body, user = 'a') => {
  const init = body === undefined ? { method: 'GET', headers: { 'x-studio-user': user } } : { method: 'POST', headers: { 'x-studio-user': user, 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const response = await fetch(base + path, init)
  let payload = {}
  try { payload = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body: payload }
}

before(async () => {
  const handlers = []
  const ctx = {
    tools: { register: () => () => {} }, systemPrompt: { section: () => () => {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(deps, cb) {
      if (deps.includes('webServer')) cb({ webServer: { register(route) { handlers.push(route); return () => {} } } })
      else if (deps.includes('agents')) { try { cb({ on: () => () => {}, sessionController: {}, workspaceRegistry: { list: () => [] }, permissionPresets: {}, agentDefaultModel: { currentSelection: () => undefined }, sessionProjections: {} }) } catch { /* no dispatcher is fine */ } }
      return () => {}
    },
    get() { return undefined }, provide() {}, log() {},
  }
  const mod = await import('../index.js')
  mod.apply(ctx)
  server = createServer((req, res) => handlers[0].handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/studio-api`
})
after(async () => {
  if (server !== undefined) await new Promise(resolve => server.close(resolve))
  for (const dispose of disposers.reverse()) { try { dispose() } catch { /* best effort */ } }
  try { rmSync(home, { recursive: true, force: true }) } catch { /* best effort */ }
})

test('HTTP: the library routes are admin-only writes; reads are the existing /state and /requirement/get', () => {
  for (const route of ['/artifact-library/sync', '/artifact-library/ref', '/artifact-library/invalidate', '/demo/heymogul/artifact-links']) {
    assert.ok(ADMIN_ROUTES.has(route), route)
    assert.equal(accessLevelFor(route, 'POST'), 'admin')
  }
  assert.equal(accessLevelFor('/requirement/get', 'POST'), 'write', 'routed as a write by method, but isReadOnlyPost lists it read-only')
})

test('HTTP: seed the demo, sync the library, link the demonstration; a DIFFERENT client reads the same exact documents', async () => {
  const seed = await call('/demo/heymogul/seed', {})
  assert.equal(seed.status, 200, JSON.stringify(seed.body).slice(0, 300))
  const empty = web.libraryFromState((await call('/state')).body.state)
  assert.equal(empty.present, false, 'before registration the library is honestly absent')

  const sync = await call('/artifact-library/sync', {})
  assert.equal(sync.status, 200, JSON.stringify(sync.body).slice(0, 400))
  assert.equal(sync.body.report.created.length, 17)
  const links = await call('/demo/heymogul/artifact-links', {})
  assert.equal(links.status, 200, JSON.stringify(links.body).slice(0, 600))
  assert.equal(links.body.refused.length, 0)
  assert.equal(links.body.added, DEMO_LINKS.length)
  const again = await call('/artifact-library/sync', {})
  assert.deepEqual([again.body.report.created.length, again.body.report.unchanged.length], [0, 17], 'idempotent')

  // a second reader: a different user, a fresh request, no shared client memory
  const state = (await call('/state', undefined, 'someone-else')).body.state
  const library = web.libraryFromState(state)
  assert.equal(library.present, true)
  assert.equal(library.records.length, 17)
  const published = state.requirements.find(item => item.id === LIB).docs.find(doc => doc.artifact?.artifactId === 'art-parity-spec')
  assert.deepEqual([published.content, published.contentLength > 30000], ['', true], '/state carries the length, not the body')
  const api = (route, body) => call(route, body, 'someone-else').then(response => response.body)
  const opened = await web.fetchArtifactVersion(api, library, `art-parity-spec@${manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version}`)
  assert.equal(opened.ok, true)
  assert.equal(opened.verified, true)
  assert.equal(opened.content, readText('docs/heymogul-parity/HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md'))
  // the real seeded cards carry the links: card, decision, run, chat, project all name one record
  const surfaces = [web.projectArtifactRows(library, 'proj-runtime').find(row => row.artifactId === 'art-parity-spec').recordId,
    web.cardLinks(library, 'task-14').find(item => item.record.artifactId === 'art-parity-spec').record.recordId,
    web.decisionLinks(library, 'q-9')[0].record.recordId, web.chatLinks(library, 'thread-runtime-planning')[0].record.recordId]
  assert.equal(new Set(surfaces).size, 1)
  assert.equal(web.runEvidence(library, 'run-1042').filter(slot => slot.status === 'recorded').length, 2)
  const task14 = state.tasks.find(task => task.id === 'task-14')
  assert.ok(task14.v8.prior_run_ids.includes('run-1042'))

  // an ordinary document route cannot rewrite a version
  const specVersion = manifest.entries.find(entry => entry.artifactId === 'art-parity-spec').version
  const rewrite = await call('/requirement/doc', { id: LIB, action: 'update', docId: `art-parity-spec-${specVersion}`, doc: { content: 'x' } })
  assert.notEqual(rewrite.status, 200)
  assert.match(JSON.stringify(rewrite.body), /immutable/)
  const after = await web.fetchArtifactVersion(api, web.libraryFromState((await call('/state')).body.state), `art-parity-spec@${specVersion}`)
  assert.equal(after.verified, true)
})
