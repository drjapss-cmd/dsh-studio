// P03 Projects destination: the pure models (list, tree, overview, runs, artifacts, decisions, the 11 preview states), the frame / tab model, and a
// server render (react-dom/server + provideClient with a fake client) of ProjectsPage, the New Project review and every project tab.
// State objects are built inline: the test never depends on the server.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { projectFrameModel } from '../web/src/studio/hm/project-model.js'
import {
  CREATE_DISABLED_REASON, PREVIEW_IDS, SEED_DISABLED_REASON, createPreviewStore, dataStatus, isCancelled, newProjectModel, previewProjectState, projectArtifactsModel,
  projectDecisionsModel, projectOverviewModel, projectRunsModel, projectTree, projectViewModel, projectViewsFor, projectWorkSummary, projectsModel, visibleRows,
} from '../web/src/studio/hm/projects-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import { PREVIEW_STATES } from '../web/src/studio/hm/work-item-fixtures.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SHA = 'a'.repeat(40)
const HASH64 = /[0-9a-f]{64}/

/* ── a realistic state, shaped like GET /studio-api/state after the demo seed ── */

const card = (id, extra = {}) => ({
  id, code: `RUN-${id}`, title: `Card ${id}`, type: 'task', parent: '', project: 'proj-runtime', status: 'dev', blocked: null, blockedReason: '', dependsOn: [], links: [], rootType: 'pm_project',
  board: { column: 'in_progress' }, artifacts: [], updatedAt: 1_800_000_000_000, v8: { head_commit_sha: '', dod_gate: { status: '' }, prior_run_ids: [], cancelled: null, current_job_id: '' }, v8view: { blockers_open: [] }, ...extra,
})
const cancelledCard = (id, reason, extra = {}) => card(id, { status: 'dev', board: { column: 'cancelled' }, v8: { cancelled: { at: 1_800_000_500_000, by: 'Demo fixture', reason }, prior_run_ids: [] }, ...extra })

const tasks = () => [
  card('epic-slice-2', { code: 'RUN-002', title: 'Slice 2: claims, fencing', type: 'epic', status: 'clarify', board: { column: 'backlog' } }),
  card('epic-slice-1', { code: 'RUN-001', title: 'Slice 1: typed handoffs', type: 'epic', status: 'dev' }),
  card('story-typed-handoffs', { code: 'RUN-010', title: 'Typed handoffs with a return contract', type: 'story', parent: 'epic-slice-1' }),
  card('task-12', { code: 'RUN-012', title: 'Draft the contract.json schema', parent: 'story-typed-handoffs', status: 'done', board: { column: 'done' } }),
  card('task-14', {
    code: 'RUN-014', title: 'Implement return-handoff contract', parent: 'story-typed-handoffs', status: 'review', board: { column: 'in_review' },
    artifacts: [{ kind: 'doc', title: 'contract.json', status: 'delivered' }, { kind: 'report', title: 'test-report.json', status: 'delivered' }],
    v8: { head_commit_sha: SHA, dod_gate: { status: 'Passed' }, prior_run_ids: ['run-1042'], cancelled: null, current_job_id: 'JOB-CODE-REVIEW' },
  }),
  card('task-15', {
    code: 'RUN-015', title: 'Remediate review finding', parent: 'story-typed-handoffs', blocked: { reason: 'Blocked by question q-9', until: 'human-decision' }, blockedReason: 'Blocked by question q-9: which return target applies to a rejected handoff?',
    board: { column: 'blocked' }, links: [{ kind: 'discovered_from', target: 'task-14' }],
  }),
  card('task-16', { code: 'RUN-016', title: 'Wire the return handoff into the Chat thread', parent: 'story-typed-handoffs', status: 'dev_ready', board: { column: 'ready' }, dependsOn: ['task-14'], v8view: { blockers_open: ['task-14'] } }),
  cancelledCard('task-11', 'Superseded by the typed handoff target (task-14). Cancelled, not done.', { code: 'RUN-011', title: 'Free-text handoff target (superseded)', parent: 'story-typed-handoffs' }),
  card('ws-credentialing-intake', { code: 'CRED-001', title: 'Workstream: provider intake', type: 'feature', project: 'proj-q4-credentialing' }),
  card('ws-credentialing-verification', { code: 'CRED-002', title: 'Workstream: primary-source verification', type: 'feature', project: 'proj-q4-credentialing', status: 'clarify', board: { column: 'backlog' } }),
  card('task-cred-1', { code: 'CRED-003', title: 'Collect missing intake documents', parent: 'ws-credentialing-intake', project: 'proj-q4-credentialing' }),
  card('deliverable-edu-1', { code: 'EDU-001', title: 'Deliverable: Event flyer', type: 'story', project: 'proj-community-education', status: 'review', board: { column: 'in_review' } }),
  card('deliverable-edu-2', { code: 'EDU-002', title: 'Deliverable: Newsletter feature', type: 'story', project: 'proj-community-education', status: 'clarify', board: { column: 'backlog' } }),
]
const projects = () => [
  { id: 'proj-runtime', key: 'RUN', name: 'HeyMogul Agent Runtime', lead: 'PM Coordinator', description: 'software_delivery · synthetic fixture', status: 'active' },
  { id: 'proj-q4-credentialing', key: 'CRED', name: 'Q4 Provider Credentialing', lead: 'Credentialing lead', description: 'business_operations · synthetic fixture', status: 'active' },
  { id: 'proj-community-education', key: 'EDU', name: 'Spring Community Education', lead: 'Marketing lead', description: 'marketing_campaign · synthetic fixture', status: 'active' },
]
const stateOf = (extra = {}) => ({ tasks: tasks(), config: { projects: projects() }, ...extra })

const route = (surfaceId, params = {}, query = {}) => { const parsed = parsePath(buildPath({ ...S, surfaceId, params, query })); assert.equal(parsed.ok, true); return parsed }
const projectRoute = (projectId, query = {}) => route('project', { projectId }, query)

/* ── pure models ─────────────────────────────────────────────────────────── */

test('projectWorkSummary: cancelled is its own number and is never inside total, active or done', () => {
  const summary = projectWorkSummary(tasks(), 'proj-runtime')
  assert.deepEqual(summary, { active: 6, done: 1, blocked: 1, cancelled: 1, total: 7 })
  assert.equal(summary.total, summary.active + summary.done, 'total = active + done, cancelled excluded')
  assert.deepEqual(projectWorkSummary(tasks(), 'proj-q4-credentialing'), { active: 3, done: 0, blocked: 0, cancelled: 0, total: 3 })
  assert.deepEqual(projectWorkSummary([], 'proj-runtime'), { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 })
  assert.deepEqual(projectWorkSummary(undefined, 'proj-runtime'), { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 })
  // a cancelled card that is ALSO flagged done or blocked still counts only as cancelled
  const odd = [cancelledCard('x', 'r', { status: 'done', blocked: { reason: 'b' } })]
  assert.deepEqual(projectWorkSummary(odd, 'proj-runtime'), { active: 0, done: 0, blocked: 0, cancelled: 1, total: 0 })
  assert.equal(isCancelled(odd[0]), true)
})

test('dataStatus: loading, error, denied and ready are four distinct states (a missing list is loading, never zero)', () => {
  assert.equal(dataStatus(undefined).kind, 'loading')
  assert.equal(dataStatus({ config: { projects: [] } }).kind, 'loading')
  assert.equal(dataStatus({ loading: true, tasks: [] }).kind, 'loading')
  assert.equal(dataStatus({ error: 'x', tasks: [] }).kind, 'error')
  assert.equal(dataStatus({ status: 'denied', tasks: [] }).kind, 'denied')
  assert.equal(dataStatus({ tasks: [], config: { projects: [] } }).kind, 'ready')
})

test('projectsModel: rows, per-row summaries equal projectWorkSummary, options, filters and the six page states', () => {
  const model = projectsModel(stateOf(), {})
  assert.equal(model.pageState, 'populated')
  assert.deepEqual(model.rows.map(row => row.id), ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education'])
  for (const row of model.rows) assert.deepEqual(row.summary, projectWorkSummary(tasks(), row.id), `${row.id}: the list uses the same summary`)
  const runtime = model.rows[0]
  assert.equal(runtime.templateLabel, 'Software delivery')
  assert.equal(runtime.primaryApp, 'Hey Mogul Command Center')
  assert.equal(runtime.owner, 'PM Coordinator')
  assert.equal(runtime.isFixture, true)
  assert.equal(runtime.lastUpdated, 1_800_000_000_000, 'last updated is the newest card update')
  assert.match(runtime.lastUpdatedLabel, /UTC$/)
  assert.deepEqual(model.counts.work, { active: 6 + 3 + 2, done: 1, blocked: 1, cancelled: 1 })
  assert.deepEqual(model.options.templates.map(item => item.value).sort(), ['business_operations', 'marketing_campaign', 'software_delivery'])
  assert.ok(model.options.apps.some(item => item.value === 'Mogul Credentialing' && item.count === 1))
  // filters narrow; options do not
  const narrowed = projectsModel(stateOf(), { template: 'business_operations' })
  assert.deepEqual(narrowed.rows.map(row => row.id), ['proj-q4-credentialing'])
  assert.equal(narrowed.options.templates.length, 3, 'options come from all projects')
  assert.deepEqual(narrowed.filtersApplied.map(item => item.key), ['template'])
  assert.equal(projectsModel(stateOf(), { app: 'Mogul Marketing' }).rows[0].id, 'proj-community-education')
  assert.equal(projectsModel(stateOf(), { owner: 'Marketing lead' }).rows.length, 1)
  assert.equal(projectsModel(stateOf(), { location: 'loc-qa-sandbox' }).rows.length, 3)
  assert.equal(projectsModel(stateOf(), { status: 'archived' }).pageState, 'filtered_empty')
  assert.equal(projectsModel(stateOf(), { search: 'CRED' }).rows[0].id, 'proj-q4-credentialing')
  assert.equal(projectsModel(stateOf(), { search: '  runtime ' }).rows.length, 1)
  assert.equal(projectsModel(stateOf(), { search: 'zzz-nothing' }).pageState, 'filtered_empty')
  assert.equal(projectsModel(stateOf(), { search: 'zzz-nothing' }).counts.projects, 3, 'a filtered-empty list still knows how many projects exist')
  // distinct states
  assert.equal(projectsModel({ tasks: [], config: { projects: [] } }).pageState, 'empty')
  assert.equal(projectsModel(undefined).pageState, 'loading')
  assert.equal(projectsModel({ error: 'boom', tasks: [] }).pageState, 'error')
  assert.equal(projectsModel({ denied: true, tasks: [] }).pageState, 'denied')
  for (const bad of [undefined, { error: 'x', tasks: [] }, { denied: true, tasks: [] }]) {
    const hidden = projectsModel(bad)
    assert.equal(hidden.rows.length, 0)
    assert.equal(hidden.counts.projects, null, 'not zero: unknown')
    assert.equal(hidden.counts.work, null)
  }
  // a project DSH knows nothing more about is `custom`
  const odd = projectsModel({ tasks: [], config: { projects: [{ id: 'order-center', name: 'Order Center', key: 'ORD' }] } })
  assert.equal(odd.rows[0].template, 'custom')
  assert.equal(odd.rows[0].isFixture, false)
  assert.equal(odd.rows[0].primaryApp, '')
})

test('projectTree: tree order from card.parent, vocabulary labels per template, cancelled hidden by default and never invented', () => {
  const flat = projectTree(tasks(), 'proj-runtime')
  assert.deepEqual(flat.map(node => node.id), ['epic-slice-1', 'story-typed-handoffs', 'task-12', 'task-14', 'task-15', 'task-16', 'epic-slice-2'])
  assert.deepEqual(flat.map(node => node.depth), [0, 1, 2, 2, 2, 2, 0])
  assert.deepEqual(flat.map(node => node.level), [1, 2, 3, 3, 3, 3, 1])
  assert.deepEqual(flat.slice(0, 3).map(node => node.label), ['Epic', 'Story', 'Task'])
  assert.ok(!flat.some(node => node.id === 'task-11'), 'cancelled is hidden by default')
  assert.ok(flat.every(node => tasks().some(task => task.id === node.id)), 'every node is a card of state.tasks')
  assert.ok(flat.every(node => node.task.project === 'proj-runtime'), 'no card of another project')
  const story = flat.find(node => node.id === 'story-typed-handoffs')
  assert.deepEqual(story.children, ['task-12', 'task-14', 'task-15', 'task-16'])
  assert.equal(story.descendantCount, 4)
  const t15 = flat.find(node => node.id === 'task-15')
  assert.equal(t15.blocked, true)
  assert.match(t15.blockedReason, /q-9/)
  const t16 = flat.find(node => node.id === 'task-16')
  assert.deepEqual(t16.openBlockerCodes, ['task-14'])
  const shown = projectTree(tasks(), 'proj-runtime', { showCancelled: true })
  const t11 = shown.find(node => node.id === 'task-11')
  assert.equal(t11.cancelled, true)
  assert.equal(t11.depth, 2)
  assert.match(t11.rationale.reason, /Superseded by the typed handoff target/)
  assert.equal(t11.rationale.by, 'Demo fixture')
  assert.equal(shown.length, flat.length + 1)
  // vocabularies over the SAME kinds
  assert.deepEqual(projectTree(tasks(), 'proj-q4-credentialing').map(node => `${node.label}:${node.id}`), ['Workstream:ws-credentialing-intake', 'Task:task-cred-1', 'Workstream:ws-credentialing-verification'])
  assert.deepEqual(projectTree(tasks(), 'proj-community-education').map(node => node.label), ['Deliverable', 'Deliverable'])
  assert.equal(projectTree([card('c1', { project: 'p-x', type: 'epic' })], 'p-x')[0].label, 'Epic', 'a custom project shows the canonical kind name')
  assert.equal(projectTree([card('c2', { type: 'dev' })], 'proj-runtime')[0].kind, 'story', 'a legacy type maps to its canonical kind')
  // a parent outside the project, a cancelled parent, a cycle: nothing is dropped, nothing is invented
  const cross = projectTree([card('a', { parent: 'elsewhere' })], 'proj-runtime')
  assert.equal(cross[0].foreignParent, 'elsewhere')
  const lifted = projectTree([cancelledCard('p', 'r'), card('k', { parent: 'p' })], 'proj-runtime')
  assert.deepEqual(lifted.map(node => [node.id, node.depth]), [['k', 0]], 'a live child of a hidden cancelled card moves up')
  const cycle = projectTree([card('x1', { parent: 'x2' }), card('x2', { parent: 'x1' })], 'proj-runtime')
  assert.deepEqual(cycle.map(node => node.id).sort(), ['x1', 'x2'])
  assert.deepEqual(projectTree([], 'proj-runtime'), [])
  assert.deepEqual(projectTree(undefined, 'proj-runtime'), [])
  // aria set sizes
  assert.deepEqual(flat.filter(node => node.depth === 2).map(node => [node.posInSet, node.setSize]), [[1, 4], [2, 4], [3, 4], [4, 4]])
})

test('visibleRows: a collapsed node hides all of its descendants', () => {
  const flat = projectTree(tasks(), 'proj-runtime')
  assert.deepEqual(visibleRows(flat, ['story-typed-handoffs']).map(node => node.id), ['epic-slice-1', 'story-typed-handoffs', 'epic-slice-2'])
  assert.deepEqual(visibleRows(flat, ['epic-slice-1']).map(node => node.id), ['epic-slice-1', 'epic-slice-2'])
  assert.equal(visibleRows(flat, []).length, flat.length)
})

test('projectOverviewModel: header facts, the SAME counts as the list, plan artifact, blocked cards and decisions (no invented card)', () => {
  const overview = projectOverviewModel(stateOf(), 'proj-runtime', S)
  assert.deepEqual(overview.counts, projectsModel(stateOf()).rows[0].summary)
  assert.equal(overview.name, 'HeyMogul Agent Runtime')
  assert.equal(overview.templateLabel, 'Software delivery')
  assert.equal(overview.owner, 'PM Coordinator')
  assert.equal(overview.plan.revision, 3)
  assert.equal(overview.plan.supersedes, 2)
  assert.match(overview.plan.hash, HASH64)
  assert.deepEqual(overview.needsPerson.blocked.map(item => item.id), ['task-15'])
  assert.match(overview.needsPerson.blocked[0].reason, /q-9/)
  assert.deepEqual(overview.needsPerson.waiting.map(item => item.id), ['task-16'])
  assert.deepEqual(overview.needsPerson.decisions.map(item => item.id), ['q-9', 'ai-req-7'])
  assert.equal(overview.needsPerson.total, 3)
  assert.ok(parsePath(overview.planningThread.path).ok)
  assert.equal(parsePath(overview.planningThread.path).surfaceId, 'chat')
  assert.ok(overview.paths.board.includes('view=board'))
  assert.match(overview.boardDoneNote, /Board Done is not release/)
  // the credentialing project has no plan, no runtime decisions and no Board tab
  const cred = projectOverviewModel(stateOf(), 'proj-q4-credentialing', S)
  assert.equal(cred.plan, null)
  assert.equal(cred.planningThread, null)
  assert.equal(cred.needsPerson.total, 0)
  assert.match(cred.paths.board, /view=board/, 'P03A G4: a business project now has the template Board')
  // a cancelled blocked card is never "needing a person"
  const withCancelledBlocked = stateOf({ tasks: [...tasks(), cancelledCard('task-99', 'r', { blocked: { reason: 'x' } })] })
  assert.ok(!projectOverviewModel(withCancelledBlocked, 'proj-runtime', S).needsPerson.blocked.some(item => item.id === 'task-99'))
})

test('projectRunsModel / projectArtifactsModel / projectDecisionsModel: fixtures are labelled, joined to real cards by id, and never invent one', () => {
  const runs = projectRunsModel(stateOf(), 'proj-runtime', S)
  assert.equal(runs.synthetic, true)
  assert.equal(runs.runs[0].id, 'run-1042')
  assert.equal(runs.runs[0].synthetic, true)
  assert.equal(runs.runs[0].card.id, 'task-14')
  assert.equal(runs.runs[0].review.state, 'outstanding')
  assert.deepEqual(runs.runs[0].expectedArtifacts.map(item => item.name), ['contract.json', 'test-report.json', 'exact commit'])
  assert.equal(parsePath(runs.runs[0].threadPath).surfaceId, 'chat-group')
  assert.equal(parsePath(runs.runs[0].processesPath).surfaceId, 'processes')
  assert.ok(runs.rules.some(rule => /chat message or a file upload never satisfies a handoff/.test(rule)))
  assert.ok(runs.rules.some(rule => /OUTSTANDING/.test(rule) && /no provider receipt|No provider receipt/.test(rule) && /refused/.test(rule)))
  assert.deepEqual(runs.recorded.map(item => [item.cardId, item.headSha, item.runIds]), [['task-14', SHA, ['run-1042']]])
  // without task-14 in state the run names the card but invents no card
  const without = projectRunsModel(stateOf({ tasks: tasks().filter(task => task.id !== 'task-14') }), 'proj-runtime', S)
  assert.equal(without.runs[0].card, null)
  assert.equal(without.runs[0].cardMissing, true)
  assert.deepEqual(projectRunsModel(stateOf(), 'proj-q4-credentialing', S).runs, [])
  const art = projectArtifactsModel(stateOf(), 'proj-runtime', S)
  assert.equal(art.plan.revision, 3)
  assert.equal(art.plan.supersedes, 2)
  assert.match(art.planNote, /ONE versioned artifact/)
  assert.deepEqual(art.cards.map(item => [item.cardId, item.title, item.kind, item.status]), [['task-14', 'contract.json', 'doc', 'delivered'], ['task-14', 'test-report.json', 'report', 'delivered']])
  assert.equal(art.expected.length, 3)
  assert.ok(art.expected.every(item => item.synthetic === true))
  const legacy = projectArtifactsModel(stateOf({ tasks: [card('a', { artifacts: ['plain-string.md'] })] }), 'proj-runtime', S)
  assert.deepEqual(legacy.cards.map(item => [item.title, item.kind, item.status]), [['plain-string.md', 'other', '']])
  assert.equal(projectArtifactsModel(stateOf(), 'proj-q4-credentialing', S).plan, null)
  const dec = projectDecisionsModel(stateOf(), 'proj-runtime', S)
  assert.deepEqual(dec.items.map(item => [item.id, item.stateLabel, item.card?.id ?? null]), [['q-9', 'Needs You', 'task-15'], ['ai-req-7', 'Needs You', null]])
  assert.equal(dec.items[1].requestVersion, 7)
  for (const item of dec.items) { const path = parsePath(item.inboxLink); assert.equal(path.surfaceId, 'inbox'); assert.equal(path.query.item, item.inboxItem) }
  assert.match(dec.rule, /Decisions are made in Command: approval and execution are separate events/)
  assert.deepEqual(projectDecisionsModel(stateOf(), 'proj-q4-credentialing', S).items, [])
  const missing = projectDecisionsModel(stateOf({ tasks: tasks().filter(task => task.id !== 'task-15') }), 'proj-runtime', S)
  assert.equal(missing.items[0].card, null)
  assert.equal(missing.items[0].cardMissing, true)
})

test('project views by template: software has all six; business operations has Overview + Work items; marketing adds Artifacts (its deliverables); none has Runs & Handoffs', () => {
  assert.deepEqual(projectViewsFor('software_delivery'), ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  assert.deepEqual(projectViewsFor('business_operations'), ['overview', 'board', 'work-items'], 'P03A G4: the business template declares the shared Board with its own columns')
  assert.deepEqual(projectViewsFor('marketing_campaign'), ['overview', 'board', 'work-items', 'artifacts'], 'P03A: the marketing template declares an Artifacts tab for its deliverables and (G4) the Board with its own columns')
  assert.deepEqual(projectViewsFor('custom'), ['overview', 'board', 'work-items', 'artifacts'])
  const frame = projectFrameModel(projectRoute('proj-runtime', { view: 'runs' }), { projects: projects() })
  assert.deepEqual(frame.tabs.map(tab => tab.id), ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  assert.equal(frame.view, 'runs')
  assert.equal(frame.isFixture, true)
  const business = projectFrameModel(projectRoute('proj-q4-credentialing', { view: 'overview' }), { projects: projects() })
  assert.deepEqual(business.tabs.map(tab => tab.label), ['Overview', 'Board', 'Work items'])
  assert.ok(business.tabs.every(tab => parsePath(tab.path).ok), 'no dead link')
  assert.equal(business.templateLabel, 'Business operations')
  const hidden = projectFrameModel(projectRoute('proj-community-education', { view: 'runs' }), { projects: projects() })
  assert.equal(hidden.view, 'overview', 'a hidden view falls back to Overview')
  assert.match(hidden.viewNotice, /Runs & Handoffs is not part of the Marketing campaign project type/)
})

test('newProjectModel: the template vocabularies, custom shows only declared types, Create is disabled with its reason', () => {
  const byId = id => newProjectModel('software_delivery', [], S).templates.find(entry => entry.id === id)
  assert.equal(byId('software_delivery').hierarchy, 'Epic → Story → Task')
  assert.equal(byId('marketing_campaign').hierarchy, 'Phase → Deliverable → Task')
  assert.equal(byId('business_operations').hierarchy, 'Workstream → Task')
  assert.equal(byId('custom').hierarchy, 'No types declared yet')
  assert.equal(newProjectModel('custom', ['task', 'epic'], S).current.hierarchy, 'Declared types: Epic, Task')
  assert.equal(newProjectModel('custom', ['epic', 'story'], S).current.hierarchy.includes('Feature'), false)
  assert.equal(newProjectModel('nonsense', [], S).selected, 'software_delivery')
  const model = newProjectModel('software_delivery', [], S)
  assert.equal(model.createDisabledReason, CREATE_DISABLED_REASON)
  assert.equal(CREATE_DISABLED_REASON, 'Creating a project needs the DSH project settings (Workspace Settings → Projects & Iterations): this prototype does not create records here')
  const settings = parsePath(model.settingsPath)
  assert.equal(settings.surfaceId, 'workspace-settings')
  assert.equal(settings.query.section, 'projects')
  assert.match(model.scope.workspace, /HeyMogul/)
})

test('previewProjectState: all 11 states name themselves as a preview; error and denied are never zero; the input is not mutated', () => {
  assert.equal(PREVIEW_IDS.length, 11)
  assert.deepEqual(PREVIEW_IDS, PREVIEW_STATES.map(entry => entry.id))
  const base = projectViewModel(stateOf(), 'proj-runtime', S)
  const frozen = JSON.stringify(base)
  assert.equal(base.status, 'ready')
  assert.equal(base.preview, null)
  for (const entry of PREVIEW_STATES) {
    const variant = previewProjectState(base, entry.id)
    assert.equal(variant.preview.id, entry.id)
    assert.ok(variant.banner.includes(entry.label), `${entry.id} banner names the state`)
    assert.match(variant.banner, /Preview state \(development only\)/)
    assert.match(variant.banner, /preview/)
    assert.match(variant.banner, /no server data changed/)
    assert.equal(JSON.stringify(base), frozen, `${entry.id} did not mutate its input`)
  }
  const unchanged = previewProjectState(base, 'populated')
  assert.equal(unchanged.status, 'ready')
  assert.deepEqual(unchanged.summary, base.summary)
  for (const id of ['error', 'denied', 'loading']) {
    const variant = previewProjectState(base, id)
    assert.equal(variant.status, id)
    assert.equal(variant.summary, null, `${id} carries no counts: unknown is not zero`)
    assert.equal(variant.overview, null)
    assert.deepEqual(variant.tasks, [])
    assert.equal(variant.empty, false, `${id} is never an empty project`)
    assert.notEqual(variant.message, '')
  }
  assert.match(previewProjectState(base, 'error').message, /error, not zero work items/)
  assert.match(previewProjectState(base, 'denied').message, /not zero work items/)
  const empty = previewProjectState(base, 'empty_backlog')
  assert.equal(empty.status, 'ready')
  assert.equal(empty.empty, true)
  assert.deepEqual(empty.summary, { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 })
  assert.deepEqual(projectTree(empty.tasks, 'proj-runtime'), [])
  assert.equal(empty.overview.needsPerson.total, 0)
  assert.ok(previewProjectState(base, 'dependency_blocked').attention.some(item => /task-16 waits for task-14/.test(item.text)))
  const capacity = previewProjectState(base, 'waiting_capacity')
  assert.equal(capacity.runs.runs[0].state, 'waiting_capacity')
  assert.ok(capacity.runs.runs[0].candidates.every(candidate => candidate.state !== 'selected'))
  assert.equal(previewProjectState(base, 'in_review').runs.runs[0].state, 'in_review')
  const evidence = previewProjectState(base, 'evidence_missing')
  assert.equal(evidence.runs.recorded[0].headSha, '')
  assert.ok(evidence.attention.length > 0)
  assert.ok(previewProjectState(base, 'late_completion').attention[0].text.includes('not accepted'))
  const stale = previewProjectState(base, 'stale_plan')
  assert.equal(stale.overview.plan.stale, true)
  assert.equal(stale.overview.plan.shownRevision, 2)
  assert.equal(base.overview.plan.shownRevision, 3)
  assert.equal(previewProjectState(base, 'no-such-state').preview, null)
  // a project the data could not load stays unloaded under a preview of populated: nothing is made up
  assert.equal(previewProjectState(projectViewModel(undefined, 'proj-runtime', S), 'populated').summary, null)
})

test('createPreviewStore: holds only a known preview id and notifies subscribers', () => {
  const store = createPreviewStore()
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  store.set('error')
  store.set('error')
  store.set('not-a-state')
  assert.equal(store.get(), 'error')
  assert.equal(calls, 1)
  off()
  store.set('populated')
  assert.equal(calls, 1)
})

/* ── server render ───────────────────────────────────────────────────────── */

async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  const page = await import('../web/src/studio/hm/projects-page.js')
  const tabs = await import('../web/src/studio/hm/project-tabs.js')
  const frame = await import('../web/src/studio/hm/project-frame.js')
  return { ...page, ...tabs, ...frame }
}
const html = element => renderToStaticMarkup(element)
const noop = () => {}
const countsOf = markup => Object.fromEntries(['active', 'done', 'blocked', 'cancelled'].map(key => [key, Number(new RegExp(`data-hm-count="${key}"[^>]*>(\\d+)<`).exec(markup)?.[1])]))
const rowOf = (markup, id) => new RegExp(`<article\\b[^>]*data-hm-project-row="${id}"[\\s\\S]*?</article>`).exec(markup)?.[0] ?? ''
const buttons = markup => [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(match => ({ attrs: match[1], text: match[2].replace(/<[^>]+>/g, '').trim() }))
const props = (projectId, extra = {}) => ({ route: projectRoute(projectId, extra.query ?? {}), navigate: noop, state: stateOf(), projectId, ...extra })

test('ProjectsPage: populated list, the SAME counts as the project overview, cancelled kept apart, honest labels', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: stateOf() }))
  assert.match(markup, /data-hm-projects-page="populated"/)
  assert.equal((markup.match(/data-hm-project-row="/g) ?? []).length, 3)
  for (const id of ['proj-runtime', 'proj-q4-credentialing', 'proj-community-education']) {
    const row = rowOf(markup, id)
    const overview = html(h(ui.ProjectOverview, props(id)))
    assert.deepEqual(countsOf(row), countsOf(overview), `${id}: the list row and the overview show the same counts`)
    const expected = projectWorkSummary(tasks(), id)
    assert.deepEqual(countsOf(row), { active: expected.active, done: expected.done, blocked: expected.blocked, cancelled: expected.cancelled })
  }
  const runtime = countsOf(rowOf(markup, 'proj-runtime'))
  assert.equal(runtime.cancelled, 1)
  assert.equal(runtime.active, 6, 'the cancelled card is NOT inside active')
  assert.equal(runtime.done, 1, 'and not inside done')
  const row = rowOf(markup, 'proj-runtime')
  for (const text of ['HeyMogul Agent Runtime', 'RUN', 'Software delivery', 'Primary: Hey Mogul Command Center', 'PM Coordinator', 'QA Business type Sandbox', 'synthetic fixture', 'Pinned (local)', 'UTC']) assert.ok(row.includes(text), `row shows ${text}`)
  assert.ok(markup.includes('Showing 3 of 3 projects'))
  assert.ok(markup.includes('Pinning is kept in this browser only') && markup.includes('data-hm-pinned-section="1"') && markup.includes('Pinned (1)'), 'pinning says it is local only and the pinned project sits under its own Pinned heading')
  // the shell owns the persistent prototype label: this screen does not repeat it
  assert.ok(!markup.includes('Prototype — synthetic data'))
  // every filter has a label and a hook
  for (const key of ['app', 'template', 'status', 'owner', 'location', 'search']) {
    assert.match(markup, new RegExp(`data-hm-filter="${key}"`))
    assert.match(markup, new RegExp(`<label for="hm-filter-${key}"`))
  }
  assert.match(markup, /data-hm-clear-filters/)
  assert.match(markup, /aria-disabled="true"[^>]*data-hm-clear-filters|data-hm-clear-filters[^>]*aria-disabled="true"/, 'Clear filters is disabled with a reason when nothing is applied')
  assert.ok(markup.includes('No filter is applied.'))
})

test('ProjectsPage: filtered-empty, empty, loading, error and denied are five distinct states, none of them zero', async () => {
  const ui = await load()
  const page = (state, extra = {}) => html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state, ...extra }))
  const filtered = page(stateOf(), { initialFilters: { search: 'zzz-nothing' } })
  assert.match(filtered, /data-hm-projects-state="filtered-empty"/)
  assert.match(filtered, /data-hm-clear-filters-empty/)
  assert.ok(filtered.includes('3 projects exist'))
  assert.ok(filtered.includes('Showing 0 of 3 projects'))
  const narrowed = page(stateOf(), { initialFilters: { template: 'marketing_campaign' } })
  assert.equal((narrowed.match(/data-hm-project-row="/g) ?? []).length, 1)
  assert.ok(narrowed.includes('Showing 1 of 3 projects'))
  const empty = page({ tasks: [], config: { projects: [] } })
  assert.match(empty, /data-hm-projects-state="empty"/)
  assert.ok(empty.includes('POST /demo/heymogul/seed'))
  assert.match(empty, /data-hm-seed-fixture/)
  // the seed action is a REAL admin action since P03A section 4 (one click = the three admin POSTs, fail-closed: tests/p03a-traceability-ui.test.mjs): enabled, with its admin note
  assert.doesNotMatch(empty, /aria-disabled="true"[^>]*data-hm-seed-fixture|data-hm-seed-fixture[^>]*aria-disabled="true"/)
  assert.match(empty, /<button type="button"[^>]*aria-busy="false"[^>]*data-hm-seed-fixture/)
  assert.ok(empty.includes(SEED_DISABLED_REASON))
  const loading = page(undefined)
  assert.match(loading, /data-hm-view-state="loading"/)
  assert.match(loading, /motion-safe:animate-pulse/)
  assert.doesNotMatch(loading, /data-hm-count=|Showing 0 of/)
  const error = page({ error: 'boom', tasks: [] })
  assert.match(error, /data-hm-view-state="error"/)
  assert.match(error, /role="alert"/)
  assert.match(error, /data-hm-retry/)
  assert.ok(!error.includes('boom'), 'the raw error text is not shown')
  assert.doesNotMatch(error, /data-hm-count=|Showing 0 of|No projects yet/)
  const denied = page({ denied: true, tasks: [], config: { projects: projects() } })
  assert.match(denied, /data-hm-view-state="denied"/)
  assert.ok(denied.includes('not zero projects'))
  assert.doesNotMatch(denied, /HeyMogul Agent Runtime|data-hm-count=|No projects yet|data-hm-project-row/, 'denied hides the details')
  for (const markup of [empty, loading, error, denied, filtered]) assert.equal((markup.match(/data-hm-projects-page="([^"]+)"/) ?? [])[1] !== undefined, true)
  const states = [empty, loading, error, denied, filtered].map(markup => /data-hm-projects-page="([^"]+)"/.exec(markup)[1])
  assert.equal(new Set(states).size, 5)
})

test('ProjectsPage: the New Project review lists the three vocabularies; Create is disabled with its reason and a settings link', async () => {
  const ui = await load()
  const closed = html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: stateOf() }))
  assert.doesNotMatch(closed, /data-hm-newproject=/)
  assert.match(closed, /data-hm-new-project/)
  const open = html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: stateOf(), initialNewProject: true }))
  assert.match(open, /role="dialog"/)
  assert.match(open, /aria-modal="true"/)
  assert.match(open, /aria-labelledby="hm-newproject-title"/)
  assert.ok(open.includes('Epic → Story → Task'))
  assert.ok(open.includes('Phase → Deliverable → Task'))
  assert.ok(open.includes('Workstream → Task'))
  assert.ok(open.includes('No types declared yet'), 'custom shows only declared types (none yet)')
  assert.equal((open.match(/data-hm-template-option=/g) ?? []).length, 4)
  assert.match(open, /data-hm-newproject-hierarchy[^>]*>Epic → Story → Task</)
  assert.match(open, /data-hm-newproject-scope[^>]*>HeyMogul Inc\. · QA Business type Sandbox</)
  assert.match(open, /aria-disabled="true"[^>]*data-hm-create-project|data-hm-create-project[^>]*aria-disabled="true"/)
  assert.ok(open.includes(CREATE_DISABLED_REASON.replace('&', '&amp;')))
  assert.match(open, /aria-describedby="hm-newproject-reason"/)
  assert.match(open, /data-hm-open-project-settings/)
  assert.match(open, /data-hm-newproject-cancel/)
  assert.doesNotMatch(open, /<button[^>]*data-hm-create-project[^>]*\sdisabled(=|\s|>)/, 'stays focusable and explained, not silently dead')
})

test('every enabled control navigates to a valid route, opens a work item, or changes declared local state', async () => {
  await load()
  const { provideClient } = await import('../web/src/studio/context.js')
  const hooks = { ...React, useState: init => [typeof init === 'function' ? init() : init, () => {}], useRef: () => ({ current: null }), useEffect() {}, useMemo: factory => factory(), useCallback: fn => fn, useSyncExternalStore: (subscribe, snapshot) => snapshot() }
  provideClient({ h, React: hooks, toast: () => {} })
  const ui = { ...(await import('../web/src/studio/hm/projects-page.js')), ...(await import('../web/src/studio/hm/project-tabs.js')), ...(await import('../web/src/studio/hm/project-frame.js')) }
  const expand = element => (typeof element?.type === 'function' ? expand(element.type(element.props)) : element)
  const resolve = node => {
    if (node === null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(resolve)
    const done = typeof node.type === 'function' ? expand(node) : node
    if (done === null || typeof done !== 'object') return done
    return { ...done, props: { ...done.props, children: resolve(done.props?.children) } }
  }
  const press = (element, { opened = [] } = {}) => {
    const calls = []
    const navigate = path => calls.push(path)
    const tree = resolve(element(navigate, id => opened.push(id)))
    let pressed = 0
    const walk = node => {
      if (node === null || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (node.type === 'button' && typeof node.props.onClick === 'function' && node.props['aria-disabled'] !== 'true' && node.props['data-hm-copy'] === undefined) { node.props.onClick({ preventDefault() {}, target: node.props }); pressed += 1 }
      walk(node.props?.children)
    }
    walk(tree)
    return { calls, pressed }
  }
  const surfaces = [
    ['ProjectsPage', (navigate) => h(ui.ProjectsPage, { route: route('projects'), navigate, state: stateOf() })],
    ['ProjectsPage (new project)', (navigate) => h(ui.ProjectsPage, { route: route('projects'), navigate, state: stateOf(), initialNewProject: true })],
    ['ProjectOverview', (navigate, onOpenWorkItem) => h(ui.ProjectOverview, { ...props('proj-runtime'), navigate, onOpenWorkItem })],
    ['ProjectWorkItems', (navigate, onOpenWorkItem) => h(ui.ProjectWorkItems, { ...props('proj-runtime'), navigate, onOpenWorkItem, defaultShowCancelled: true })],
    ['ProjectRuns', (navigate, onOpenWorkItem) => h(ui.ProjectRuns, { ...props('proj-runtime'), navigate, onOpenWorkItem })],
    ['ProjectArtifacts', (navigate, onOpenWorkItem) => h(ui.ProjectArtifacts, { ...props('proj-runtime'), navigate, onOpenWorkItem })],
    ['ProjectDecisions', (navigate, onOpenWorkItem) => h(ui.ProjectDecisions, { ...props('proj-runtime'), navigate, onOpenWorkItem })],
    ['ProjectFrame', (navigate, onOpenWorkItem) => h(ui.ProjectFrame, { route: projectRoute('proj-runtime', { view: 'overview' }), navigate, onOpenWorkItem, projects: projects(), state: stateOf() })],
  ]
  for (const [name, make] of surfaces) {
    const opened = []
    const { calls, pressed } = press(make, { opened })
    assert.ok(pressed > 0, `${name}: has enabled controls`)
    assert.ok(calls.every(path => parsePath(path).ok), `${name}: every navigation target is a valid route: ${calls.filter(path => !parsePath(path).ok)}`)
  }
  // the list opens a project with view=overview and its Work items view; the tree opens a card through the callback AND the workItem param
  const list = press(navigate => h(ui.ProjectsPage, { route: route('projects'), navigate, state: stateOf() }))
  const views = list.calls.map(path => parsePath(path)).filter(parsed => parsed.surfaceId === 'project')
  assert.ok(views.some(parsed => parsed.params.projectId === 'proj-q4-credentialing' && parsed.query.view === 'overview'))
  assert.ok(views.some(parsed => parsed.params.projectId === 'proj-q4-credentialing' && parsed.query.view === 'work-items'))
  const opened = []
  const tree = press((navigate, onOpen) => h(ui.ProjectWorkItems, { ...props('proj-runtime'), navigate, onOpenWorkItem: onOpen }), { opened })
  assert.deepEqual([...new Set(opened)].sort(), ['epic-slice-1', 'epic-slice-2', 'story-typed-handoffs', 'task-12', 'task-14', 'task-15', 'task-16'])
  const selected = tree.calls.map(path => parsePath(path)).filter(parsed => parsed.query.workItem !== undefined)
  assert.ok(selected.length >= 7 && selected.every(parsed => parsed.surfaceId === 'project' && parsed.query.view === 'work-items'), 'selecting a row updates the workItem param')
  // New project: the settings button leads to Workspace Settings → Projects, Create is not pressable
  const dialog = press(navigate => h(ui.ProjectsPage, { route: route('projects'), navigate, state: stateOf(), initialNewProject: true }))
  assert.ok(dialog.calls.some(path => { const parsed = parsePath(path); return parsed.surfaceId === 'workspace-settings' && parsed.query.section === 'projects' }))
  provideClient({ h, React, toast: () => {} })
})

test('project tabs: a hidden tab is hidden (no dead link) and a direct render says the view is not part of the type', async () => {
  const ui = await load()
  const business = html(h(ui.ProjectFrame, { route: projectRoute('proj-q4-credentialing', { view: 'overview' }), navigate: noop, projects: projects(), state: stateOf(), showPreview: false }))
  assert.equal((business.match(/role="tab"/g) ?? []).length, 3)
  for (const tab of ['overview', 'board', 'work-items']) assert.match(business, new RegExp(`data-hm-project-tab="${tab}"`))
  for (const tab of ['runs', 'artifacts', 'decisions']) assert.doesNotMatch(business, new RegExp(`data-hm-project-tab="${tab}"`))
  assert.match(business, /role="tabpanel"/)
  assert.match(business, /data-hm-project-template="business_operations"/)
  const direct = html(h(ui.ProjectRuns, props('proj-q4-credentialing')))
  assert.match(direct, /data-hm-not-offered="runs"/)
  assert.ok(direct.includes('Business operations project type'))
  assert.match(direct, /data-hm-back-overview/)
  const software = html(h(ui.ProjectFrame, { route: projectRoute('proj-runtime', { view: 'runs' }), navigate: noop, projects: projects(), state: stateOf() }))
  assert.equal((software.match(/role="tab"/g) ?? []).length, 6)
  assert.match(software, /data-hm-run="run-1042"/)
  const board = html(h(ui.ProjectFrame, { route: projectRoute('proj-runtime', { view: 'board' }), navigate: noop, projects: projects(), state: stateOf() }, h('div', { 'data-board-slot': '' }, 'the board')))
  assert.match(board, /data-board-slot/)
  const noState = html(h(ui.ProjectFrame, { route: projectRoute('proj-runtime'), navigate: noop, projects: projects() }))
  assert.match(noState, /data-hm-view-state="loading"/, 'a frame without data says loading, never zero')
  assert.doesNotMatch(noState, /data-hm-count=/)
})

test('ProjectOverview: facts, counts, plan with CopyId hashes, who needs a person, the planning thread and the Board-Done line', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectOverview, props('proj-runtime')))
  for (const text of ['HeyMogul Agent Runtime', 'Software delivery — Epic → Story → Task', 'PM Coordinator', 'Hey Mogul Command Center', 'Revision 3 — supersedes revision 2', 'runtime-plan-v3.md', 'Board Done is not release']) assert.ok(markup.includes(text), text)
  assert.ok(markup.includes('Owner (synthetic fixture)'))
  assert.match(markup, /data-hm-plan="runtime-plan-v3\.md"/)
  assert.match(markup, /data-hm-copy-id="9f2cea5dd0cf5ca64e409a9150a1edd4d00af65748c33169d24021640ad6a104"/, 'the plan hash is copyable in full')
  assert.match(markup, /data-hm-copy-id="0b7119cb57a71100c9b66421d88fedc3137420bac1510ece45a3b20b96c25e3d"/, 'so is the superseded hash')
  assert.match(markup, /data-hm-blocked-item="task-15"/)
  assert.match(markup, /Blocked by question q-9/)
  assert.match(markup, /data-hm-decision-item="q-9"/)
  assert.ok(markup.includes('request v7'))
  assert.match(markup, /data-hm-link="planning-thread"/)
  assert.match(markup, /data-hm-link="board"/)
  assert.match(markup, /data-hm-link="inbox"/)
  assert.ok(markup.includes('Needs You'))
  // relations and evidence come BEFORE the consequential links
  assert.ok(markup.indexOf('data-hm-plan=') < markup.indexOf('data-hm-overview-links'))
  assert.ok(markup.indexOf('data-hm-needs-person') < markup.indexOf('data-hm-overview-links'))
  const cred = html(h(ui.ProjectOverview, props('proj-q4-credentialing')))
  assert.match(cred, /data-hm-plan="none"/)
  assert.doesNotMatch(cred, /data-hm-link="planning-thread"/)
  assert.match(cred, /data-hm-link="board"/, 'the template Board is offered (G4)')
  assert.ok(!/Epic|Story/.test(cred.replace(/<[^>]+>/g, ' ')), 'a business project shows no Epic / Story vocabulary')
})

test('ProjectWorkItems: accessible tree, vocabulary per template, cancelled hidden by default and shown (with its rationale) on toggle', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectWorkItems, props('proj-runtime')))
  assert.match(markup, /role="tree"/)
  assert.equal((markup.match(/role="treeitem"/g) ?? []).length, 7)
  const levels = [...markup.matchAll(/role="treeitem" aria-level="(\d)"/g)].map(match => Number(match[1]))
  assert.deepEqual(levels, [1, 2, 3, 3, 3, 3, 1], 'aria-level follows the tree order')
  const order = [...markup.matchAll(/data-hm-tree-row="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(order, ['epic-slice-1', 'story-typed-handoffs', 'task-12', 'task-14', 'task-15', 'task-16', 'epic-slice-2'])
  assert.equal((markup.match(/role="treeitem"[^>]*tabindex="0"/g) ?? []).length, 1, 'one roving tab stop')
  assert.equal((markup.match(/aria-expanded="true"/g) ?? []).length, 2, 'the epic and the story are expanded parents')
  assert.ok(markup.includes('Epic') && markup.includes('Story') && markup.includes('Task'))
  assert.ok(markup.includes('Show cancelled (1)'))
  assert.doesNotMatch(markup, /task-11|Free-text handoff target/, 'cancelled is hidden by default')
  assert.match(markup, /data-hm-cancelled-hidden="1"/)
  assert.match(markup, /data-hm-column-chip="in_review"[^>]*>In review</)
  assert.match(markup, /data-hm-marker="blocked"/)
  assert.match(markup, /data-hm-marker="dependency"/)
  assert.ok(markup.includes('Waiting on task-14 (open blocking dependency)'))
  assert.match(markup, /Blocked: Blocked by question q-9/)
  const counts = countsOf(markup)
  assert.deepEqual(counts, { active: 6, done: 1, blocked: 1, cancelled: 1 })
  const shown = html(h(ui.ProjectWorkItems, { ...props('proj-runtime'), defaultShowCancelled: true }))
  assert.equal((shown.match(/role="treeitem"/g) ?? []).length, 8)
  assert.match(shown, /data-hm-cancelled="true"/)
  assert.match(shown, /data-hm-column-chip="cancelled"[^>]*>Cancelled \(not Done\)</)
  assert.ok(shown.includes('Hide cancelled (1)'))
  assert.match(shown, /data-hm-rationale="task-11"[^>]*>Rationale \(cancelled by Demo fixture[^<]*\): Superseded by the typed handoff target \(task-14\)\. Cancelled, not done\. Cancelled is not Done\./)
  assert.deepEqual(countsOf(shown), counts, 'showing cancelled never changes the counts')
  // selection comes from the URL and is exposed
  const selected = html(h(ui.ProjectWorkItems, props('proj-runtime', { query: { view: 'work-items', workItem: 'task-14' } })))
    assert.equal((selected.match(/aria-selected="true"/g) ?? []).length, 1)
  // template vocabularies: no Epic / Story for business operations; Deliverable for marketing
  const text = markupText => markupText.replace(/<[^>]+>/g, ' ')
  const business = html(h(ui.ProjectWorkItems, props('proj-q4-credentialing')))
  assert.ok(text(business).includes('Workstream') && text(business).includes('Task'))
  assert.ok(!/Epic|Story|Run /.test(text(business)), 'business operations never shows Epic / Story / Run vocabulary')
  assert.ok(business.includes('Hierarchy: Workstream → Task'))
  const marketing = html(h(ui.ProjectWorkItems, props('proj-community-education')))
  assert.ok(text(marketing).includes('Deliverable'))
  assert.ok(!/Epic|Story/.test(text(marketing)))
  assert.ok(marketing.includes('Hierarchy: Phase → Deliverable → Task'))
  assert.ok(marketing.includes('No cancelled work items in this project.'))
  // a project with no cards is a real empty, distinct from loading
  const none = html(h(ui.ProjectWorkItems, props('proj-runtime', { state: stateOf({ tasks: [] }) })))
  assert.match(none, /data-hm-tree-empty="no-work"/)
  assert.ok(none.includes('No work items yet'))
  assert.doesNotMatch(none, /role="tree"/)
})

test('ProjectWorkItems: a project with only cancelled cards says so and never counts them as work', async () => {
  const ui = await load()
  const only = html(h(ui.ProjectWorkItems, props('proj-runtime', { state: stateOf({ tasks: [cancelledCard('task-11', 'Superseded.')] }) })))
  assert.match(only, /data-hm-tree-empty="only-cancelled"/)
  assert.deepEqual(countsOf(only), { active: 0, done: 0, blocked: 0, cancelled: 1 })
  assert.ok(only.includes('Show cancelled (1)'))
})

test('ProjectRuns: run, handoff links, expected artifacts, the outstanding review and the handoff rules, all labelled synthetic', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectRuns, props('proj-runtime')))
  assert.match(markup, /data-hm-copy-id="run-1042"/)
  assert.match(markup, /data-hm-run-state="in_review"[^>]*>In review</)
  assert.ok(markup.includes('software-builders') && markup.includes('builder-two@2'))
  for (const name of ['contract.json', 'test-report.json', 'exact commit']) assert.ok(markup.includes(name), name)
  assert.match(markup, /data-hm-copy-id="4db8a324c318e5fa8b69e46275b46b540b9efd05e6a8cc3c87814716994ec21e"/, 'the bound hash is copyable in full')
  assert.ok(markup.includes('Independent review: OUTSTANDING'))
  assert.ok(markup.includes('a real review would be refused (memory_unverified)'))
  assert.ok(markup.includes('A chat message or a file upload never satisfies a handoff'))
  assert.ok(markup.includes('synthetic fixture'))
  assert.match(markup, /data-hm-open-thread="t-runtime-handoff"/)
  assert.match(markup, /data-hm-open-processes/)
  assert.match(markup, new RegExp(`data-hm-copy-id="${SHA}"`), 'the exact head commit recorded on the card is copyable in full')
  assert.match(markup, /data-hm-recorded-card="task-14"/)
  assert.doesNotMatch(markup, /review (passed|approved|complete)/i)
})

test('ProjectArtifacts: the single versioned plan, expected artifacts and the artifacts the cards carry', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectArtifacts, props('proj-runtime')))
  assert.ok(markup.includes('Revision 3 — supersedes revision 2'))
  assert.match(markup, /data-hm-copy-id="9f2cea5d/)
  assert.match(markup, /data-hm-plan-note/)
  assert.ok(markup.includes('ONE versioned artifact'))
  assert.match(markup, /data-hm-expected-artifact="contract\.json"/)
  assert.match(markup, /data-hm-card-artifacts="2"/)
  assert.match(markup, /data-hm-card-artifact="task-14"/)
  assert.ok(markup.includes('Delivered'))
  const empty = html(h(ui.ProjectArtifacts, props('proj-runtime', { state: stateOf({ tasks: [card('only')] }) })))
  assert.ok(empty.includes('No card of this project carries an artifact yet.'))
})

test('ProjectDecisions: Needs You decisions link to the Inbox and the card; nothing can be approved here', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectDecisions, props('proj-runtime')))
  assert.ok(markup.includes('Decisions are made in Command: approval and execution are separate events.'))
  assert.match(markup, /data-hm-decision="q-9"/)
  assert.match(markup, /data-hm-decision="ai-req-7"/)
  assert.ok(markup.includes('request v7'))
  assert.equal((markup.match(/Needs You/g) ?? []).length >= 2, true)
  assert.equal((markup.match(/data-hm-open-inbox="/g) ?? []).length, 2)
  assert.doesNotMatch(markup, /Approve|Reject|Approved|Execute/, 'no approve / reject / execute control or claim')
  const none = html(h(ui.ProjectDecisions, props('proj-runtime', { state: stateOf({ tasks: [] }) })))
  assert.match(none, /data-hm-decisions-header/)
})

test('Preview state selector: only when asked for, labelled, with every state; a preview banner and the error / denied states are never zero', async () => {
  const ui = await load()
  assert.equal(html(h(ui.PreviewStateBar, { showPreview: false })), '')
  const bar = html(h(ui.PreviewStateBar, { showPreview: true, previewState: 'populated' }))
  assert.ok(bar.includes('Preview state (development only)'))
  assert.match(bar, /<label for="hm-preview-state"/)
  assert.equal((bar.match(/<option /g) ?? []).length, 11)
  assert.ok(bar.includes('the server is never changed'))
  const withoutBar = html(h(ui.ProjectOverview, props('proj-runtime', { showPreview: false, previewState: 'error' })))
  assert.doesNotMatch(withoutBar, /data-hm-preview-banner/, 'without showPreview the preview is ignored')
  for (const id of PREVIEW_IDS) {
    for (const Tab of [ui.ProjectOverview, ui.ProjectWorkItems, ui.ProjectRuns, ui.ProjectArtifacts, ui.ProjectDecisions]) {
      const markup = html(h(Tab, props('proj-runtime', { showPreview: true, previewState: id })))
      assert.match(markup, new RegExp(`data-hm-preview-banner="${id}"`), `${id}: banner present`)
      if (id === 'error') { assert.match(markup, /data-hm-view-state="error"/); assert.doesNotMatch(markup, /data-hm-count=|No work items yet|role="tree"/, 'error is never an empty or zero project') }
      if (id === 'denied') { assert.match(markup, /data-hm-view-state="denied"/); assert.doesNotMatch(markup, /data-hm-count=|No work items yet|HeyMogul Agent Runtime/, 'denied hides the details and is never zero') }
      if (id === 'loading') { assert.match(markup, /data-hm-view-state="loading"/); assert.doesNotMatch(markup, /data-hm-count=/) }
    }
  }
  const empty = html(h(ui.ProjectWorkItems, props('proj-runtime', { showPreview: true, previewState: 'empty_backlog' })))
  assert.match(empty, /data-hm-tree-empty="no-work"/)
  assert.deepEqual(countsOf(empty), { active: 0, done: 0, blocked: 0, cancelled: 0 })
  const stale = html(h(ui.ProjectOverview, props('proj-runtime', { showPreview: true, previewState: 'stale_plan' })))
  assert.match(stale, /data-hm-plan-stale/)
  assert.ok(stale.includes('Revision 2'))
})

test('every control has a hook and an accessible name, is at least 44px, and carries rounded-* (the Studio button reset) and a focus ring', async () => {
  const ui = await load()
  const surfaces = [
    html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: stateOf(), initialNewProject: true })),
    html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: { error: 'x', tasks: [] } })),
    html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: { tasks: [], config: { projects: [] } } })),
    html(h(ui.ProjectOverview, props('proj-runtime'))),
    html(h(ui.ProjectWorkItems, { ...props('proj-runtime'), defaultShowCancelled: true })),
    html(h(ui.ProjectRuns, props('proj-runtime'))),
    html(h(ui.ProjectArtifacts, props('proj-runtime'))),
    html(h(ui.ProjectDecisions, props('proj-runtime'))),
    html(h(ui.ProjectFrame, { route: projectRoute('proj-runtime', { view: 'work-items' }), navigate: noop, projects: projects(), state: stateOf(), showPreview: true })),
  ]
  let seen = 0
  for (const markup of surfaces) {
    for (const button of buttons(markup)) {
      seen += 1
      const label = /aria-label="([^"]+)"/.exec(button.attrs)?.[1] ?? button.text
      assert.ok(label.length > 0, `a button without an accessible name: ${button.attrs.slice(0, 100)}`)
      const isCopy = /data-hm-copy=""/.test(button.attrs)
      if (isCopy) continue // CopyId owns its own hook and aria-label
      assert.match(button.attrs, /data-hm-[a-z-]+/, `a button without a hook: ${button.text}`)
      assert.match(button.attrs, /\brounded-/, `a button without rounded-*: ${button.text}`)
      assert.match(button.attrs, /\bmin-h-11\b/, `a button under 44px: ${button.text}`)
      assert.match(button.attrs, /focus-visible:ring-2/, `a button without a visible focus ring: ${button.text}`)
    }
    for (const select of markup.matchAll(/<(select|input)\b([^>]*)>/g)) {
      const id = /\bid="([^"]+)"/.exec(select[2])?.[1]
      if (/type="(radio|checkbox)"/.test(select[2])) { assert.ok(id !== undefined && markup.includes(`for="${id}"`), `${id} has a label`); continue }
      assert.ok(id !== undefined && markup.includes(`for="${id}"`), `a form field without a label: ${select[2].slice(0, 80)}`)
      assert.match(select[2], /\bmin-h-11\b/)
    }
  }
  assert.ok(seen > 40, `exercised ${seen} buttons`)
})

test('copy: ids and hashes use CopyId, nothing claims live / connected / approved / executed / deployed / released, and the prototype label is not duplicated', async () => {
  const ui = await load()
  const markups = [
    html(h(ui.ProjectsPage, { route: route('projects'), navigate: noop, state: stateOf(), initialNewProject: true })),
    html(h(ui.ProjectOverview, props('proj-runtime'))), html(h(ui.ProjectWorkItems, props('proj-runtime'))), html(h(ui.ProjectRuns, props('proj-runtime'))),
    html(h(ui.ProjectArtifacts, props('proj-runtime'))), html(h(ui.ProjectDecisions, props('proj-runtime'))),
  ]
  for (const markup of markups) {
    const plain = markup.replace(/<[^>]+>/g, ' ').replace(/Board Done is not release[^.]*\./g, '')
    assert.doesNotMatch(plain, /\b(is|are|was|were) (live|connected|approved|deployed|released|executed)\b/i, 'no positive claim of a real effect')
    assert.doesNotMatch(plain, /Prototype — synthetic data — no real external effects/, 'the shell owns the persistent label')
    assert.doesNotMatch(markup, /#[0-9a-fA-F]{6}\b/, 'no hex colour in the rendered styles')
  }
  assert.match(markups[3], /data-hm-copy-id=/)
  assert.match(markups[2], /data-hm-copy-id="task-14"/)
  const source = ['projects-model.js', 'projects-page.js', 'project-tabs.js'].map(file => read(`web/src/studio/hm/${file}`))
  assert.match(source[2], /import \{ CopyId \} from '\.\/copy-id\.js'/)
  assert.equal((source[2].match(/hash: true/g) ?? []).length >= 4, true, 'hashes go through CopyId')
})

test('source hygiene: no hex colours, no BoardUI import, dark: partners present, every static button class has rounded-*, motion-safe animation', () => {
  for (const file of ['projects-model.js', 'projects-page.js', 'project-tabs.js', 'project-frame.js']) {
    const source = read(`web/src/studio/hm/${file}`)
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b(?![\w-])(?<!&#)/, `${file}: no hex colour`)
    assert.doesNotMatch(source, /^import[^\n]*(BoardUI|\/board\.js)/m, `${file}: no BoardUI import`)
    assert.doesNotMatch(source, /\banimate-(pulse|spin|bounce|ping)\b(?<!motion-safe:animate-pulse)/, `${file}: animation only with motion-safe:`)
  }
  for (const file of ['projects-page.js', 'project-tabs.js']) {
    const source = read(`web/src/studio/hm/${file}`)
    assert.ok((source.match(/dark:/g) ?? []).length > 20, `${file}: dark: partners`)
    // every named class constant that styles a button carries rounded-*
    for (const name of ['BTN', 'BTN_QUIET', 'BTN_OFF']) {
      const text = new RegExp(`const ${name} = \`([^\`]+)\``).exec(read('web/src/studio/hm/project-style.js'))[1]
      assert.match(text, /\brounded-lg\b/)
      assert.match(text, /\bmin-h-11\b/)
    }
  }
  const pkg = JSON.parse(read('package.json'))
  assert.match(pkg.scripts.test, /tests\/p03-projects\.test\.mjs/, 'registered in the test script')
})
