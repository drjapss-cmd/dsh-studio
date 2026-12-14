// Regression for the consistency batch (issue #13 / #15 / #16 / #17 / #19).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { removeTaskComment, updateTaskComment } from '../src/host/comments.js'
import { isAiSignoff, signoffActorKind } from '../src/host/intervention.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

const card = () => ({
  id: 't-c1', code: 'DEV-001', title: 'Comment', status: 'dev', role: 'dev',
  comments: [{ id: 'c-111', at: 1, author: 'QA Engineer', kind: 'agent', body: 'the original sentence' }],
  checklist: [], artifacts: [], history: [], cases: [], blocked: null,
})

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-consistency-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    return await fn(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('#19 comments are editable: editing leaves history; a new body identical to the old one must error', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.tasks.push(card()) })
    await updateTaskComment(store, 't-c1', 'c-111', 'revised conclusion', 'Architect')
    const task = store.snapshot().tasks.find(item => item.id === 't-c1')
    assert.equal(task.comments[0].body, 'revised conclusion')
    assert.equal(task.comments[0].editedBy, 'Architect')
    assert.ok(task.comments[0].editedAt > 0)
    assert.ok(task.history.some(entry => String(entry.note ?? '').includes('Edited comment c-111')), 'editing must leave history')
    await assert.rejects(() => updateTaskComment(store, 't-c1', 'c-111', 'revised conclusion'), /same as the original/)
    await assert.rejects(() => updateTaskComment(store, 't-c1', 'c-404', 'x'), /no comment/)
  })
})

test('#19 comments are deletable: deleting leaves history; a missing comment errors', async () => {
  await withStore(async store => {
    await store.mutate(state => { state.tasks.push(card()) })
    await removeTaskComment(store, 't-c1', 'c-111', 'Architect')
    const task = store.snapshot().tasks.find(item => item.id === 't-c1')
    assert.equal(task.comments.length, 0)
    assert.ok(task.history.some(entry => String(entry.note ?? '').includes('Deleted comment c-111')))
    await assert.rejects(() => removeTaskComment(store, 't-c1', 'c-111'), /no comment/)
  })
})

test('#15 unified sign-off rule: expert names count as AI, ordinary people as humans; the record and the gate no longer conflict', () => {
  const config = { experts: [{ id: 'pm', name: 'Product Manager' }] }
  assert.equal(signoffActorKind('Product Manager', config), 'ai', 'a name in the expert roster = AI')
  assert.equal(signoffActorKind('Zhang San', config), 'human')
  assert.equal(signoffActorKind('studio-t-1-dev', config), 'ai', 'studio-* session name = AI')
  assert.equal(signoffActorKind('', config), 'unknown')
  // The gate judges by what the record says: previously the record said human while the gate judged AI because the name was in the roster
  assert.equal(isAiSignoff({ by: 'Product Manager', actorKind: signoffActorKind('Product Manager', config) }, config), true)
  assert.equal(isAiSignoff({ by: 'Zhang San', actorKind: signoffActorKind('Zhang San', config) }, config), false)
  assert.equal(isAiSignoff({ by: 'agent', actorKind: 'agent' }, config), true, 'the agent value hard-coded by tools still counts as AI')
})

test('#13 review verdict accepts both parameters; missing or wrong values must error (no more silent pending)', async () => {
  await withStore(async store => {
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check', toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async () => {},
      publicConfig: config => config, getActiveDispatcher: () => undefined, getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    const coding = registered.find(tool => tool.name === 'studio_task_coding')
    await store.mutate(state => {
      state.tasks.push({ ...card(), coding: { agent: 'claude-code', branch: 'x', files: [], commits: [], review: { status: 'pending', by: '', at: 0, note: '' } } })
    })
    // the tool uses reviewStatus (old style)
    await coding.execute({ id: 't-c1', action: 'review', reviewStatus: 'approved', by: 'Architect' }, {})
    assert.equal(store.snapshot().tasks[0].coding.review.status, 'approved')
    // status is also accepted (HTTP style)
    await coding.execute({ id: 't-c1', action: 'review', status: 'changes_requested', by: 'Architect' }, {})
    assert.equal(store.snapshot().tasks[0].coding.review.status, 'changes_requested')
    // neither given / wrong value -> error, instead of landing as pending
    await assert.rejects(() => coding.execute({ id: 't-c1', action: 'review', by: 'Architect' }, {}), /A review needs a verdict/)
    await assert.rejects(() => coding.execute({ id: 't-c1', action: 'review', status: 'looks-good', by: 'Architect' }, {}), /Unknown review verdict/)
  })
})

test('#16 deleting a non-existent item must error (routes check existence), #17 read-only routes do not bump the revision mark', () => {
  const tasksRoute = source('src/host/routes/tasks.js')
  const releasesRoute = source('src/host/routes/releases.js')
  const codingRoute = source('src/host/routes/coding.js')
  const reqRoute = source('src/host/routes/requirements.js')
  assert.match(tasksRoute, /no expert \$\{id\}/)
  assert.match(tasksRoute, /no team \$\{id\}/)
  assert.match(tasksRoute, /no suite \$\{wanted\}/)
  assert.match(releasesRoute, /no release \$\{id\}/)
  assert.match(codingRoute, /no project \$\{id\}/)
  // #17: pure-read routes must carry the read-only mark (otherwise the /state ETag is broken by its own reads)
  assert.match(reqRoute, /route === '\/task\/gate'\) \{[\s\S]{0,200}__studioReadOnly = true/, 'task/gate must be marked read-only')
  assert.match(reqRoute, /route === '\/requirement\/matrix'\) \{[\s\S]{0,200}__studioReadOnly = true/, 'requirement/matrix must be marked read-only')
  assert.match(reqRoute, /route === '\/requirement\/impact'\) \{[\s\S]{0,200}__studioReadOnly = true/, 'requirement/impact must be marked read-only')
})

test('#18 idempotency concurrency gate: only one request per key at a time; re-enterable after release', async () => {
  const { createIdempotencyGate } = await import('../src/host/idempotency.js')
  const gate = createIdempotencyGate()
  assert.equal(gate.claim('route:k1'), true)
  assert.equal(gate.claim('route:k1'), false, 'a concurrent second request must be turned back (previously both ran -> two writes)')
  assert.equal(gate.claim('route:k2'), true, 'different keys do not affect each other')
  gate.release('route:k1')
  assert.equal(gate.claim('route:k1'), true, 'after release the same key may come again (normal retry)')
  assert.equal(gate.claim(''), true, 'an empty scope does not take part in locking')
})

test('drawer feedback wiring: toast is passed to createDrawer, the advance buttons go through advanceTo with override', () => {
  const drawer = source('web/src/studio/drawer.js')
  const client = source('client.src.js')
  assert.match(drawer, /export function createDrawer\(\{[^}]*MentionPicker, toast \}\)/, 'createDrawer must accept toast')
  assert.match(drawer, /if \(typeof toast === 'function'\) toast\(String\(error\), 'error'\)/, 'a failure must show a visible toast')
  assert.match(drawer, /const advanceTo = async/, 'advancing needs its own entry point')
  assert.match(drawer, /advanceTo\(forward\.id, forward\.role\)/, 'the main advance button must be able to force')
  assert.match(drawer, /advanceTo\(target\.id, target\.role\)/, 'advancing to other statuses must be able to force too')
  assert.match(client, /MentionPicker, toast \}\)/, 'the composition root must really pass toast in')
})

test('read-only route detection sits before the permission check in the request pipeline (otherwise action=get never takes effect)', () => {
  const index = source('index.js')
  assert.match(index, /import \{[^}]*isReadOnlyPost[^}]*\} from '\.\/src\/host\/access\.js'/)
  assert.match(index, /const readOnlyPost = isReadOnlyPost\(route, req\.__studioBody \?\? \{\}\)/)
  const order = index.indexOf('req.__studioBody = await readJsonBody(req)')
  const levelAt = index.indexOf('const level = route.startsWith')
  assert.ok(order > 0 && levelAt > order, 'body must be parsed before the permission level is computed')
})

test('requirements page: feature point ids do not collide, acceptance merge keeps evidence, deliverables are listed, refresh after writing', () => {
  const page = source('web/src/studio/pages/requirements.js')
  assert.match(page, /const nextPointId = \(\) =>/, 'feature point id must use max number + 1')
  assert.match(page, /const mergeAcceptance = \(texts, previous = \[\]\) =>/, 'acceptance criteria must be aligned to old ones by text')
  assert.match(page, /data-req-artifacts/, 'the deliverables tab must list items')
  assert.match(page, /if \(typeof onChanged === 'function'\) await onChanged\(\)/, 'the parent state must be refreshed after a write')
  assert.ok(!/p\$\(current\.points \?\? \[\]\)\.length \+ 1\)/.test(page), 'must not generate ids with "count + 1" any more')
})

test('the @ list matches the popup; a dispatch that did not start must be reported honestly', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /filterRoster\(roster, picker\.query\)\.filter\(item => item\.group !== 'Role slot'/, 'Enter in the input must use the same list as the popup')
  assert.match(drawer, /dispatch did not start/, 'failed entries in dispatched must be shown')
})

test('the project "view these cards" opens the board with the filter', () => {
  const client = source('client.src.js')
  const board = source('web/src/studio/board.js')
  assert.match(client, /initialProject: (opts\.project \?\? )?boardProject/, 'the Board still receives boardProject (a project taken from a HeyMogul route may take precedence)')
  assert.match(client, /onOpenBoard: filter => \{ setBoardIssue\(String\(filter\?\.issue \?\? ''\)\); setBoardProject\(''\); setTab\('board'\) \}/, 'the dashboard still opens the Board with its risk filter')
  assert.ok(!/ProjectsOverview|createProjectsPage/.test(client), 'the Classic projects overview is gone: Projects is the HeyMogul ProjectsPage (D22)')
  assert.match(board, /initialProject = ''/)
})

test('case library: browser cases have their own type label (no longer shown as "No assertions")', () => {
  const host = source('src/host/cases.js')
  const page = source('web/src/studio/pages/cases.js')
  assert.match(host, /browser: item\.browser !== null && item\.browser !== undefined/)
  assert.match(page, /row\.browser[\s\S]{0,60}'Browser'/)
})
