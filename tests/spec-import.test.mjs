// Spec Importer: structured Markdown (or .md files inside a .zip) -> v8 cards.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import test from 'node:test'

import { defaultConfig } from '../src/host/domain.js'
import { applyImport, creationOrder, parseSpecFile, parseSpecUpload, planImport, previewImport } from '../src/host/spec-import.js'
import { readZipTextFiles, safeEntryName } from '../src/host/zip-read.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'

const SPEC = `---
domain: Software
priority: P1
---
# Billing export spec

## Card: Add date-range filter to usage CSV export API
- work_type: Feature
- id: CARD-102
- epic: EPIC-01
- release: REL-2.4
- context_tags: api, csv-export
- run_id: run-8845
- evidence_ref: PR #418

**Goal:** Support start_date and end_date ISO-8601 params on /api/v2/export/usage.

### Deliverables
- API endpoint update
- OpenAPI schema diff

### Acceptance Criteria
1. Existing + 6 new tests pass
2. Invalid date returns HTTP 400

### Boundaries
- Always: validate ISO dates and run lint
- Ask: breaking API change
- Never: alter auth middleware

### Subtask: Validate start_date and end_date
- priority: P2

**Goal:** Reject malformed or reversed ranges.

### Acceptance Criteria
- end_date < start_date is rejected

### Boundaries
- Never: bypass auth

## Card: Draft launch blog post
- domain: Marketing
- work_type: Task
- priority: P0

**Goal:** Publish a 900-word launch post draft.

### Acceptance Criteria
1. Matches brand voice rubric
`

function config(gate = false) {
  const base = defaultConfig()
  base.design.enabled = gate
  return base
}

test('parse: cards, sub-cards, fields, sections and front-matter defaults', () => {
  const { cards } = parseSpecFile(SPEC, 'docs/spec.md')
  assert.equal(cards.length, 3)
  const [parent, child, blog] = cards
  assert.equal(parent.title, 'Add date-range filter to usage CSV export API')
  assert.equal(parent.key, 'CARD-102')
  assert.match(parent.goal, /start_date and end_date/)
  assert.deepEqual(parent.deliverables, ['API endpoint update', 'OpenAPI schema diff'])
  assert.deepEqual(parent.acceptance, ['Existing + 6 new tests pass', 'Invalid date returns HTTP 400'])
  assert.match(parent.boundaries, /Always: validate ISO dates/)
  assert.equal(child.parent_key, 'CARD-102', 'a deeper card heading is a sub-card of the enclosing card')
  assert.equal(blog.parent_key, '')
  assert.equal(parent.defaults.domain, 'Software')
})

test('plan: Design Gate OFF puts complete cards in Pending Development with a job, lane and resolved models; ON starts at Pending Clarification', () => {
  const drafts = parseSpecUpload({ name: 'docs/spec.md', text: SPEC }).drafts
  const off = planImport(drafts, { config: config(false), tasks: [] })
  const parent = off.find(item => item.key === 'CARD-102')
  assert.equal(parent.column, 'dev_ready')
  assert.equal(parent.current_job_id, 'JOB-CODE-API')
  assert.equal(parent.execution_lane, 'Slow Lane')
  assert.equal(parent.work_type, 'Feature')
  assert.equal(parent.priority, 'normal')
  assert.equal(parent.epic_id, 'EPIC-01')
  assert.equal(parent.release_id, 'REL-2.4')
  assert.deepEqual(parent.context_tags, ['api', 'csv-export'])
  assert.equal(parent.context_index_ref, 'docs/spec.md#§add-date-range-filter-to-usage-csv-export-api', 'auto progressive-disclosure anchor')
  assert.deepEqual(parent.model, { gateway: 'openrouter', primary: 'openai/codex', fallback: 'anthropic/claude-sonnet-5.5' }, 'primary/fallback come from the registry, nobody picks a model')
  const child = off.find(item => item.parent_key === 'CARD-102')
  assert.equal(child.work_type, 'Requirement / Subtask', 'Software sub-card nesting')
  assert.equal(child.priority, 'relaxed')
  const blog = off.find(item => item.title === 'Draft launch blog post')
  assert.equal(blog.domain, 'Marketing')
  assert.equal(blog.priority, 'urgent')
  assert.equal(blog.current_job_id, 'JOB-PLAN', 'an incomplete card sits in Pending Clarification, where the planner job runs')
  const readyBlog = '## Card: Write the launch email\n- domain: Marketing\n**Goal:** a 5-email drip\n### Acceptance Criteria\n1. CSV validates\n### Boundaries\n- Never: send test blasts\n'
  const [email] = planImport(parseSpecUpload({ name: 'm.md', text: readyBlog }).drafts, { config: config(false), tasks: [] })
  assert.equal(email.column, 'dev_ready')
  assert.equal(email.current_job_id, 'JOB-MKTG-WRITE')
  assert.equal(email.work_type, 'Task')
  assert.equal(email.model.primary, 'anthropic/claude-sonnet-5.5')
  assert.equal(blog.column, 'clarify', 'no Always/Never boundaries: the brief is incomplete, so it must be clarified first')
  assert.ok(blog.warnings.some(text => /boundaries/i.test(text)))

  const on = planImport(drafts, { config: config(true), tasks: [] })
  assert.ok(on.every(item => item.column === 'clarify'), 'Design Gate ON: everything starts at Pending Clarification')
  assert.equal(on.find(item => item.key === 'CARD-102').current_job_id, 'JOB-PLAN')
})

test('plan: runtime / proof fields stay empty unless the card is explicitly historical', () => {
  const drafts = parseSpecUpload({ name: 'a.md', text: SPEC }).drafts
  const live = planImport(drafts, { config: config(), tasks: [] }).find(item => item.key === 'CARD-102')
  assert.equal(live.proof, null)
  assert.ok(live.warnings.some(text => /ignored/.test(text)), 'run_id / evidence_ref are reported as ignored')
  const archived = planImport(drafts, { config: config(), tasks: [], options: { historical: true } }).find(item => item.key === 'CARD-102')
  assert.equal(archived.column, 'done')
  assert.equal(archived.proof.run_id, 'run-8845')
  assert.equal(archived.proof.evidence_ref, 'PR #418')
  assert.equal(archived.proof.revision_count, 0)
})

test('plan: an incomplete brief or a high-risk card never reaches a builder directly', () => {
  const thin = '## Card: Do something\n**Goal:** vague\n'
  const [item] = planImport(parseSpecUpload({ name: 't.md', text: thin }).drafts, { config: config(false), tasks: [] })
  assert.equal(item.column, 'clarify')
  assert.ok(item.warnings.some(text => /acceptance criteria/i.test(text)))
  const risky = '## Card: Change the billing schema\n**Goal:** migrate\n### Acceptance Criteria\n1. migrated\n### Boundaries\n- Never: lose data\n'
  const [high] = planImport(parseSpecUpload({ name: 'r.md', text: risky }).drafts, { config: config(false), tasks: [] })
  assert.equal(high.risk, 'high')
  assert.equal(high.column, 'clarify')
  assert.match(high.status_reason, /high-risk/)
})

test('plan: re-importing the same spec is idempotent (duplicates are detected)', () => {
  const drafts = parseSpecUpload({ name: 'docs/spec.md', text: SPEC }).drafts
  const first = planImport(drafts, { config: config(), tasks: [] })
  const tasks = first.map((item, index) => ({ id: `t-${index}`, code: `C-${index}`, importKey: item.import_key }))
  const again = planImport(drafts, { config: config(), tasks })
  assert.ok(again.every(item => item.duplicate !== null))
})

test('plan: unknown job / parent / domain are warned about, never trusted', () => {
  const text = '## Card: A\n- job: JOB-NOPE\n- parent: Missing card\n- domain: Legal\n**Goal:** g\n### Acceptance Criteria\n1. x\n### Boundaries\n- Never: y\n'
  const [item] = planImport(parseSpecUpload({ name: 'w.md', text }).drafts, { config: config(), tasks: [] })
  assert.equal(item.domain, '', 'an unregistered domain is not invented: the card is imported without one')
  assert.ok(item.warnings.some(text => /Unknown or archived domain "Legal".*Settings -> Domains/.test(text)))
  assert.equal(item.current_job_id, 'JOB-CODE-API', 'falls back to the registry choice')
  assert.ok(item.warnings.length >= 2, 'job + domain are warned about')
  assert.equal(item.parent_unresolved, 'Missing card', 'an unresolved parent is NOT silently dropped: it is carried to placement, which REFUSES the card (see tests/p02-import-dry-run)')
  assert.ok(!item.warnings.some(text => /imported without a parent/.test(text)), 'the card is never imported detached from a parent it named')
  // A registered domain (Settings -> Domains) is used under its canonical name; an archived one is refused.
  const registered = planImport(parseSpecUpload({ name: 'w.md', text: text.replace('Legal', 'payments') }).drafts, { config: config(), tasks: [] })[0]
  assert.equal(registered.domain, 'Payments')
  const archivedConfig = config()
  archivedConfig.domains = archivedConfig.domains.map(entry => (entry.id === 'payments' ? { ...entry, status: 'archived' } : entry))
  assert.equal(planImport(parseSpecUpload({ name: 'w.md', text: text.replace('Legal', 'Payments') }).drafts, { config: archivedConfig, tasks: [] })[0].domain, '')
})

test('creation order: parents are always created before their children', () => {
  const items = planImport(parseSpecUpload({ name: 's.md', text: SPEC }).drafts, { config: config(), tasks: [] })
  const order = creationOrder([...items].reverse()).map(item => item.key)
  assert.ok(order.indexOf('CARD-102') < order.indexOf('c2'))
})

function zip(files) {
  const locals = []
  const central = []
  let offset = 0
  for (const [name, text, method = 8] of files) {
    const raw = Buffer.from(text)
    const data = method === 8 ? deflateRawSync(raw) : raw
    const nameBuf = Buffer.from(name)
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26)
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(nameBuf.length, 28); entry.writeUInt32LE(offset, 42)
    locals.push(local, nameBuf, data); central.push(entry, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dir, end])
}

test('zip: reads .md files (deflate and stored), skips junk and unsafe paths', () => {
  const result = readZipTextFiles(zip([['specs/a.md', '## Card: A\n**Goal:** g\n'], ['specs/b.md', '## Card: B\n**Goal:** g\n', 0], ['__MACOSX/._a.md', 'junk'], ['notes.txt', 'no'], ['../evil.md', 'x']]))
  assert.equal(result.ok, true)
  assert.deepEqual(result.files.map(file => file.name), ['specs/a.md', 'specs/b.md'])
  assert.ok(result.skipped.some(entry => /unsafe path/.test(entry)))
  assert.equal(safeEntryName('/abs/x.md'), 'abs/x.md')
  assert.equal(safeEntryName('a/../../b.md'), '')
  assert.equal(readZipTextFiles(Buffer.from('not a zip at all, definitely not')).ok, false)
})

test('upload: a .zip with several spec files becomes one card list with per-file keys and anchors', () => {
  const buffer = zip([['specs/a.md', '## Card: Alpha\n**Goal:** g\n### Acceptance Criteria\n1. ok\n### Boundaries\n- Never: x\n'], ['specs/b.md', '## Card: Beta\n**Goal:** g\n### Acceptance Criteria\n1. ok\n### Boundaries\n- Never: x\n']])
  const parsed = parseSpecUpload({ name: 'pack.zip', buffer })
  assert.equal(parsed.ok, true)
  assert.equal(parsed.drafts.length, 2)
  const items = planImport(parsed.drafts, { config: config(), tasks: [] })
  assert.deepEqual(items.map(item => item.context_index_ref), ['specs/a.md#§alpha', 'specs/b.md#§beta'])
  assert.equal(parseSpecUpload({ name: 'x.zip', buffer: zip([['readme.txt', 'x']]) }).ok, false)
  assert.equal(parseSpecUpload({ name: 'empty.md', text: '   ' }).ok, false)
  assert.equal(parseSpecUpload({ name: 'plain.md', text: 'just prose with no headings at all' }).ok, true, 'a headingless file is one card')
})

test('apply: parents first, hierarchy + v8 fields stored, SHA-256 lock for ready cards, proof only on historical, duplicates skipped', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-import-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  t.after(async () => { store.db?.close?.(); await rm(dir, { recursive: true, force: true }) })
  await store.ready
  let counter = 0
  const createTask = async (target, input) => {
    const task = { id: `t-${++counter}`, code: `DEV-00${counter}`, title: input.title, status: input.status, type: input.type, domain: input.domain, parent: input.parent ?? '', priority: input.priority, tags: input.tags, artifacts: input.artifacts, checklist: [], comments: [], history: [], blocked: null, dependsOn: [], v8: sanitizeV8Card({ ...input.v8, parent_card_id: input.parent ?? '' }) }
    await target.mutate(state => { state.tasks.unshift(task) })
    return task
  }
  const preview = previewImport({ name: 'docs/spec.md', text: SPEC }, { config: store.snapshot().config, tasks: [], options: {} })
  const results = await applyImport(store, preview.items, { createTask, by: 'Alex' })
  assert.equal(results.filter(item => item.id).length, 3)
  const byTitle = title => store.snapshot().tasks.find(task => task.title === title)
  const parent = byTitle('Add date-range filter to usage CSV export API')
  const child = byTitle('Validate start_date and end_date')
  assert.equal(child.parent, parent.id, 'parent_card_id nesting')
  assert.equal(child.v8.parent_card_id, parent.id)
  assert.equal(parent.status, 'dev_ready')
  assert.match(parent.v8.card_sha256, /^[0-9a-f]{64}$/, 'a ready card is locked at import')
  assert.equal(parent.v8.current_job_id, 'JOB-CODE-API')
  assert.equal(parent.v8.run_id, '', 'run_id stays empty for a live card')
  assert.equal(parent.v8.evidence_ref, '')
  assert.equal(parent.v8.revision_count, 0)
  assert.equal(parent.v8.claimed_at, 0)
  assert.equal(parent.v8.card_goal, 'Support start_date and end_date ISO-8601 params on /api/v2/export/usage.')
  assert.deepEqual(parent.artifacts.map(item => item.title), ['API endpoint update', 'OpenAPI schema diff'])
  assert.match(parent.history.at(-1).note, /Imported from docs\/spec\.md/)
  assert.match(parent.history.at(-1).note, /openrouter: openai\/codex \(fallback anthropic\/claude-sonnet-5\.5\)/)

  const again = previewImport({ name: 'docs/spec.md', text: SPEC }, { config: store.snapshot().config, tasks: store.snapshot().tasks, options: {} })
  const second = await applyImport(store, again.items, { createTask, by: 'Alex' })
  assert.equal(second.filter(item => item.skipped).length, 3, 're-import creates nothing')
  assert.equal(counter, 3)

  const archived = previewImport({ name: 'old.md', text: SPEC }, { config: store.snapshot().config, tasks: [], options: { historical: true } })
  await applyImport(store, archived.items, { createTask, by: 'Alex' })
  const old = store.snapshot().tasks.find(task => task.importKey === archived.items[0].import_key)
  assert.equal(old.v8.run_id, 'run-8845', 'historical cards keep their proof')
  assert.equal(old.v8.evidence_ref, 'PR #418')
  assert.equal(old.v8.dod_gate.status, 'Passed')
})
