// issue #21: the tool layer gains discovery / points / card splitting.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { splitRequirement } from '../src/host/split.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

const requirement = (overrides = {}) => ({
  id: 'req-1', code: 'REQ-2026-001', title: 'Bulk export of favourites', status: 'active', project: '',
  review: { status: 'approved', by: 'Product', at: 1, note: '' },
  discovery: { server: 'No server, pure front-end localStorage', auth: 'No authentication', boundary: 'Deliver the UI only' },
  points: [
    { id: 'p1', title: 'Multi-select JSON export on the list page', description: '', acceptance: [{ id: 'a1', text: 'After ticking 3 items, the exported JSON contains 3 items' }, { id: 'a2', text: 'The file name contains the date' }] },
    { id: 'p2', title: 'Empty-state hint for export', description: '', acceptance: [{ id: 'a3', text: 'When nothing is ticked, prompt to tick first' }] },
  ],
  docs: [], questions: [], dependsOn: [], history: [], ...overrides,
})

const withStore = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-split-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    return await fn(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Card creation in tests: write straight into the store and return the card just created. */
const makeCreateTask = store => async (target, input) => {
  let created
  await target.mutate(state => {
    const id = `t-${state.tasks.length + 1}`
    created = {
      id, code: `DEV-00${state.tasks.length + 1}`, title: input.title, type: input.type, status: input.status,
      role: 'product', requirementId: input.requirementId, pointId: input.pointId,
      checklist: (input.checklist ?? []).map((item, index) => ({ id: `c${index + 1}`, text: item.text, done: false, by: '', at: 0, note: '' })),
      comments: [], history: [], cases: [], artifacts: [], blocked: null,
    }
    state.tasks.push(created)
  })
  void store
  return created
}

test('splitting: one card per feature point, card acceptance checklist = feature point acceptance criteria', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.requirements.push(requirement()) })
    const out = await splitRequirement(store, { id: 'REQ-2026-001' }, makeCreateTask(store))
    assert.equal(out.created.length, 2)
    const first = store.snapshot().tasks.find(item => item.pointId === 'p1')
    assert.equal(first.title, 'p1 Multi-select JSON export on the list page')
    assert.equal(first.checklist.length, 2, 'both acceptance criteria must enter the checklist')
    assert.match(first.checklist[0].text, /ticking 3 items/)
    assert.equal(first.status, 'clarify', 'defaults to the clarify column')
    assert.ok(Array.isArray(out.warnings), 'warnings must be returned (the tool layer used to miss them)')
  })
})

test('splitting: feature points that already have cards are skipped; throws when all of them do', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.requirements.push(requirement()) })
    await splitRequirement(store, { id: 'req-1', pointIds: ['p1'] }, makeCreateTask(store))
    const second = await splitRequirement(store, { id: 'req-1', pointIds: ['p1', 'p2'] }, makeCreateTask(store))
    assert.equal(second.created.length, 1, 'split only the one without a card')
    assert.equal(second.created[0].pointId, 'p2')
    await assert.rejects(() => splitRequirement(store, { id: 'req-1' }, makeCreateTask(store)), /already have cards/)
  })
})

test('split gate: refused while the requirement is not approved or clarification is unanswered (the message says what to do next)', async () => {
  await withStore(async store => {
    // status=draft: neither approved nor started → splitting must be blocked (active/delivered/closed count as started and can be split directly)
    await store.mutate(state => { state.requirements.push(requirement({ status: 'draft', review: { status: 'pending' } })) })
    await assert.rejects(() => splitRequirement(store, { id: 'req-1' }, makeCreateTask(store)), /get it reviewed before splitting/)

    await store.mutate(state => {
      const target = state.requirements[0]
      target.review = { status: 'approved' }
      target.discovery = { server: '', auth: '', boundary: '' }
    })
    await assert.rejects(() => splitRequirement(store, { id: 'req-1' }, makeCreateTask(store)), /Finish the clarification questions/)

    // the code can be passed too
    await store.mutate(state => { state.requirements[0].discovery = { server: 'None', auth: 'None', boundary: 'UI' } })
    const out = await splitRequirement(store, { id: 'REQ-2026-001' }, makeCreateTask(store))
    assert.equal(out.created.length, 2)
  })
})

test('tool layer: requirement_save can write discovery / points and requirement_split can split', async () => {
  await withStore(async store => {
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check', toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async () => {},
      publicConfig: config => config, getActiveDispatcher: () => undefined, getActiveSkills: () => undefined,
      createTask: makeCreateTask(store),
    })
    registerTools(ctx, store)
    const save = registered.find(tool => tool.name === 'studio_requirement_save')
    const split = registered.find(tool => tool.name === 'studio_requirement_split')
    assert.ok(split !== undefined, 'there should be a studio_requirement_split tool')

    const text = await save.execute({
      title: 'Bulk export of favourites',
      discovery: { server: 'No server', auth: 'No authentication', boundary: 'Deliver the UI only' },
      points: [{ id: 'p1', title: 'Multi-select JSON export', acceptance: [{ id: 'a1', text: 'The export contains a JSON with 3 items' }] }],
    }, {})
    assert.match(String(text), /Saved requirement/)
    const saved = store.snapshot().requirements[0]
    assert.equal(saved.discovery.server, 'No server', 'discovery must really be stored (the tool layer used to be unable to pass it)')
    assert.equal(saved.points.length, 1, 'points must really be stored')

    // splitting before review → error (the gate applies at the tool layer too)
    await assert.rejects(() => split.execute({ id: saved.id }, {}), /get it reviewed before splitting/)
    /* approval → **automatic split** (2026-12-02): approve used to only change the status and splitting needed another click. */
    const review = registered.find(tool => tool.name === 'studio_requirement_review')
    const approved = await review.execute({ id: saved.id, decision: 'approve', by: 'Product' }, {})
    assert.match(String(approved), /1 cards? created automatically/)
    assert.equal(store.snapshot().tasks.length, 1, 'approval creates the card')
    assert.equal(store.snapshot().tasks[0].pointId, 'p1')
    // splitting again by hand: the feature point already has a card, the existing gate refuses and nothing is created twice
    await assert.rejects(() => split.execute({ id: saved.id }, {}), /already have cards/)
  })
})
