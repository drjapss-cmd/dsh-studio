// P03A versioned Project Templates: the registry (project-templates.js), the Project surface wired to it, and the rules that keep it ONE backend / ONE Board engine.
// Pure models plus a server render (react-dom/server + a fake client). Nothing here reaches a server, a provider or the network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { BOARD_PROJECTION, STATE_KEYS, humanMoveRefusal, planMove, projectionOf as enginePlacement, workCounts } from '../src/host/workflow-engine.js'
import { projectFrameModel } from '../web/src/studio/hm/project-model.js'
import {
  ACTION_LABELS, CANON_DROP, CANON_STATES, CORE_GATES, PROJECT_SETTINGS, REGISTRY, SOFTWARE_ONLY, TEMPLATE_IDS, approveMigration, columnIdForState, diffTemplates,
  latestTemplate, latestVersion, migrationDecision, projectionOf, resolveTemplate, validateTemplate,
} from '../web/src/studio/hm/project-templates.js'
import {
  columnOf, newProjectModel, projectColumnsModel, projectOverviewModel, projectTree, projectViewsFor, projectWorkSummary, projectsModel, templateDefOf, templateRefOf, workItemPath,
} from '../web/src/studio/hm/projects-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const clone = value => JSON.parse(JSON.stringify(value))
const SOFTWARE = 'proj-runtime'
const BUSINESS = 'proj-q4-credentialing'
const MARKETING = 'proj-community-education'
const SHA = 'b'.repeat(40)

const card = (id, project, extra = {}) => ({
  id, code: id.toUpperCase(), title: `Card ${id}`, type: 'task', parent: '', project, status: 'dev', blocked: null, blockedReason: '', dependsOn: [], links: [], rootType: 'pm_project',
  board: { column: 'in_progress' }, artifacts: [], updatedAt: 1_800_000_000_000, v8: { head_commit_sha: '', dod_gate: { status: '' }, prior_run_ids: [], cancelled: null, current_job_id: '' }, v8view: { blockers_open: [] }, ...extra,
})
const tasks = () => [
  card('epic-1', SOFTWARE, { type: 'epic', status: 'dev' }),
  card('story-1', SOFTWARE, { type: 'story', parent: 'epic-1', status: 'review', board: { column: 'in_review' } }),
  card('task-1', SOFTWARE, { parent: 'story-1', status: 'done', board: { column: 'done' } }),
  card('task-2', SOFTWARE, { parent: 'story-1', status: 'dev', blocked: { reason: 'q' }, blockedReason: 'q', board: { column: 'blocked' } }),
  card('task-gone', SOFTWARE, { status: 'dev', board: { column: 'cancelled' }, v8: { cancelled: { at: 1, by: 'x', reason: 'r' }, prior_run_ids: [] } }),
  card('ws-1', BUSINESS, { type: 'feature', status: 'dev_ready', board: { column: 'ready' } }),
  card('ws-2', BUSINESS, { type: 'feature', status: 'clarify', board: { column: 'backlog' } }),
  card('task-b1', BUSINESS, { parent: 'ws-1', status: 'review', board: { column: 'in_review' } }),
  card('deliv-1', MARKETING, { type: 'story', status: 'dev_ready', board: { column: 'ready' } }),
  card('deliv-2', MARKETING, { type: 'story', status: 'dev', board: { column: 'in_progress' } }),
  card('other-1', 'proj-elsewhere', { status: 'dev' }),
  card('loose-1', '', { status: 'clarify', board: { column: 'backlog' } }),
]
const PROJECTS = [
  { id: SOFTWARE, key: 'RUN', name: 'HeyMogul Agent Runtime', lead: 'PM', description: 'software_delivery · synthetic fixture', status: 'active' },
  { id: BUSINESS, key: 'CRED', name: 'Q4 Provider Credentialing', lead: 'Lead', description: 'business_operations · synthetic fixture', status: 'active' },
  { id: MARKETING, key: 'EDU', name: 'Spring Community Education', lead: 'Lead', description: 'marketing_campaign · synthetic fixture', status: 'active' },
  { id: 'proj-elsewhere', key: 'ELS', name: 'Elsewhere', lead: '', description: '', status: 'active' },
]
const stateOf = (extra = {}) => ({ tasks: tasks(), config: { projects: PROJECTS }, ...extra })
const route = (projectId, query = {}) => parsePath(buildPath({ ...S, surfaceId: 'project', params: { projectId }, query }))
const html = element => renderToStaticMarkup(element)
const noop = () => {}
async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  return { ...(await import('../web/src/studio/hm/project-tabs.js')), ...(await import('../web/src/studio/hm/project-frame.js')), ...(await import('../web/src/studio/hm/projects-page.js')) }
}
const props = (projectId, query = {}) => ({ route: route(projectId, query), navigate: noop, state: stateOf(), projectId })
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const SOFTWARE_WORDS = /Epic|Release gate|code run|Code run|head commit|Independent code review|Runs & Handoffs|Board Done is not release/i

/* ── 1. exact id / version, only the declared surfaces ───────────────────────── */

test('registry: every template validates, has a stable id and an integer version, and the six software tabs are EXACTLY the owner decision', () => {
  assert.deepEqual(TEMPLATE_IDS, ['software_delivery', 'marketing_campaign', 'business_operations', 'custom'])
  for (const id of TEMPLATE_IDS) {
    const def = latestTemplate(id)
    assert.equal(def.template_id, id)
    assert.equal(def.template_version, 1)
    assert.deepEqual(validateTemplate(def), [], `${id} is a valid definition`)
    assert.ok(def.label !== '' && def.description !== '')
    assert.ok(Object.isFrozen(def) && Object.isFrozen(def.columns), `${id}: a registered definition cannot be edited in place`)
  }
  assert.deepEqual(latestTemplate('software_delivery').tabs, ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  assert.deepEqual(latestTemplate('software_delivery').hierarchy, ['epic', 'story', 'task'])
  assert.deepEqual(latestTemplate('marketing_campaign').hierarchy.map(kind => latestTemplate('marketing_campaign').kinds[kind]), ['Phase', 'Deliverable', 'Task'])
  assert.deepEqual(latestTemplate('business_operations').hierarchy.map(kind => latestTemplate('business_operations').kinds[kind]), ['Workstream', 'Task'])
  assert.throws(() => { latestTemplate('software_delivery').tabs.push('x') }, TypeError)
})

test('every Project keeps its exact template id and version, and receives only what its template declares', () => {
  for (const [id, template] of [[SOFTWARE, 'software_delivery'], [BUSINESS, 'business_operations'], [MARKETING, 'marketing_campaign'], ['proj-elsewhere', 'custom']]) {
    const project = PROJECTS.find(entry => entry.id === id)
    assert.deepEqual(templateRefOf(id, project), { template_id: template, template_version: 1 })
    const def = templateDefOf(id, project)
    assert.equal(def.template_id, template)
    const frame = projectFrameModel(route(id), { projects: PROJECTS })
    assert.deepEqual(frame.tabs.map(tab => tab.id), def.tabs, `${id}: the tabs are exactly the declared ones`)
    assert.equal(frame.templateVersion, 1)
    const overview = projectOverviewModel(stateOf(), id, S)
    assert.equal(overview.template_id, template)
    assert.equal(overview.template_version, 1)
    assert.deepEqual(overview.actions.map(action => action.id), def.actions)
    assert.deepEqual(overview.rules.gates.length, def.gates.length)
    assert.equal(overview.paths.board !== '', def.tabs.includes('board'), `${id}: a Board link only where the template has the Board`)
    assert.equal(overview.paths.runs !== '', def.tabs.includes('runs'))
  }
  assert.deepEqual(projectViewsFor('software_delivery'), ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  // the list row shows the version too
  assert.deepEqual(projectsModel(stateOf()).rows.map(row => [row.id, row.template, row.templateVersion]), [[SOFTWARE, 'software_delivery', 1], [BUSINESS, 'business_operations', 1], [MARKETING, 'marketing_campaign', 1], ['proj-elsewhere', 'custom', 1]])
  // a project record can carry its own template reference; it is kept exactly as written
  const own = { id: 'proj-x', template_id: 'marketing_campaign', template_version: 1 }
  assert.deepEqual(templateRefOf('proj-x', own), { template_id: 'marketing_campaign', template_version: 1 })
})

test('rendered: the software Project shows its six tabs and software controls; the declared header for each template', async () => {
  const ui = await load()
  for (const [id, tabs] of [[SOFTWARE, ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions']], [MARKETING, ['overview', 'board', 'work-items', 'artifacts']], [BUSINESS, ['overview', 'board', 'work-items']]]) {
    const markup = html(h(ui.ProjectFrame, { route: route(id), navigate: noop, projects: PROJECTS, state: stateOf(), showPreview: false }))
    assert.deepEqual([...markup.matchAll(/data-hm-project-tab="([^"]+)"/g)].map(match => match[1]), tabs, id)
    assert.match(markup, new RegExp(`data-hm-project-template-version="1"`))
  }
  const software = html(h(ui.ProjectFrame, { route: route(SOFTWARE), navigate: noop, projects: PROJECTS, state: stateOf() }))
  assert.deepEqual([...software.matchAll(/role="tab"[^>]*>([^<]+)</g)].map(match => match[1]), ['Overview', 'Board', 'Work items', 'Runs &amp; Handoffs', 'Artifacts', 'Decisions'])
})

/* ── 2. marketing and business cannot inherit software-only things ───────────── */

test('marketing and business: no Epics, code Runs, release gate or software evidence in the definition, the controls or the rendered text', async () => {
  const ui = await load()
  for (const id of ['marketing_campaign', 'business_operations']) {
    const def = latestTemplate(id)
    assert.equal(def.capabilities.code_runs, false)
    assert.equal(def.capabilities.release_gate, false)
    assert.deepEqual(def.mandatory, [])
    assert.equal(Object.keys(def.kinds).includes('epic'), false, `${id} declares no Epic`)
    for (const tab of SOFTWARE_ONLY.tabs) assert.equal(def.tabs.includes(tab), false)
    for (const evidence of SOFTWARE_ONLY.evidence) assert.equal(def.evidence.includes(evidence), false)
    for (const action of SOFTWARE_ONLY.actions) assert.equal(def.actions.includes(action), false)
    assert.equal(def.gates.includes('release_gate'), false)
    assert.equal(def.tabs.includes('board'), true, 'G4: both declare the shared Board (with their own columns) as a tab')
    assert.ok(def.views.includes('kanban') && def.tabs.includes('board'), 'the Board views need the Board tab: both have it')
    for (const gate of CORE_GATES) assert.ok(def.gates.includes(gate), `${id} still carries the core gate ${gate}`)
  }
  for (const id of [MARKETING, BUSINESS]) {
    for (const element of [h(ui.ProjectOverview, props(id)), h(ui.ProjectWorkItems, props(id))]) {
      const markup = html(element)
      assert.doesNotMatch(text(markup), SOFTWARE_WORDS, `${id}: no software-only wording`)
      assert.doesNotMatch(markup, /data-hm-link="(runs|planning-thread)"/)
    }
    const direct = html(h(ui.ProjectRuns, props(id)))
    assert.match(direct, /data-hm-not-offered="runs"/, 'Runs & Handoffs is not offered, even by a direct render')
    assert.doesNotMatch(direct, /data-hm-run=/)
    const frame = projectFrameModel(route(id, { view: 'runs' }), { projects: PROJECTS })
    assert.equal(frame.view, 'overview')
    assert.match(frame.viewNotice, /not part of the/)
  }
  // and the validator refuses the inheritance by construction
  const marketing = clone(latestTemplate('marketing_campaign'))
  assert.match(validateTemplate({ ...marketing, tabs: [...marketing.tabs, 'runs'] }).join(), /runs is software-only/)
  assert.match(validateTemplate({ ...marketing, evidence: ['code_run'] }).join(), /code_run is software-only/)
  assert.match(validateTemplate({ ...marketing, kinds: { epic: 'Phase', ...marketing.kinds }, hierarchy: ['epic', 'story', 'task'], mandatory: ['epic'] }).join(), /mandatory: epic is software-only/)
  assert.match(validateTemplate({ ...marketing, gates: [...marketing.gates, 'release_gate'] }).join(), /release_gate is software-only/)
  assert.match(validateTemplate({ ...marketing, gates: ['dependencies', 'evidence'] }).join(), /core gate "permissions" cannot be dropped/)
  assert.match(validateTemplate({ ...marketing, gates: ['dependencies', 'permissions', 'evidence'] }).join(), /core gate "review" cannot be dropped/)
})

test('the software Project keeps its software controls and gates', async () => {
  const ui = await load()
  const markup = html(h(ui.ProjectOverview, props(SOFTWARE)))
  for (const hook of ['board', 'runs', 'work-items', 'inbox', 'project-settings', 'planning-thread']) assert.match(markup, new RegExp(`data-hm-link="${hook}"`), hook)
  assert.ok(markup.includes('Release gate'))
  assert.ok(markup.includes('Independent code review'))
  assert.ok(markup.includes('Board Done is not release'))
})

/* ── 3. template columns map to canonical states and use the SAME engine ─────── */

test('the registry mirrors the engine: canonical states, drop states and the software columns are the engine\'s own', () => {
  assert.deepEqual([...CANON_STATES], [...STATE_KEYS])
  for (const column of BOARD_PROJECTION) assert.equal(CANON_DROP[column.id], column.drop.status ?? '', `drop state of ${column.id}`)
  const software = latestTemplate('software_delivery')
  assert.deepEqual(software.columns.map(column => [column.id, column.label, column.states]), BOARD_PROJECTION.map(column => [column.id, column.label, [...column.states]]))
  for (const status of STATE_KEYS) for (const blocked of [false, true]) {
    const task = { status, blocked: blocked ? { reason: 'x' } : null }
    assert.equal(columnIdForState(software, status, blocked), enginePlacement(task), `software ${status}${blocked ? ' + blocked' : ''}`)
  }
  assert.deepEqual(projectionOf(software).map(column => [column.id, column.label, column.states, column.flag]), BOARD_PROJECTION.map(column => [column.id, column.label, [...column.states], column.flag]))
})

test('two templates\' Board columns each cover every canonical state exactly once and drop through the engine\'s own planMove', () => {
  for (const id of ['marketing_campaign', 'business_operations']) {
    const def = latestTemplate(id)
    const covered = def.columns.filter(column => column.id !== 'blocked').flatMap(column => column.states)
    assert.deepEqual([...covered].sort(), [...STATE_KEYS].sort(), `${id}: every canonical state in exactly one column`)
    for (const column of def.columns) assert.ok(BOARD_PROJECTION.some(entry => entry.id === column.id), `${id}.${column.id} is a canonical projection column id`)
    // each state lands in a column that lists it
    for (const status of STATE_KEYS) assert.ok(def.columns.find(column => column.id === columnIdForState(def, status)).states.includes(status))
    assert.equal(columnIdForState(def, 'dev', true), 'blocked')
  }
  assert.notDeepEqual(latestTemplate('marketing_campaign').columns.map(column => column.label), latestTemplate('business_operations').columns.map(column => column.label))
  // a human move into a template column is judged by the SAME planMove for both templates and for the software Board
  const fresh = card('mv-1', MARKETING, { status: 'clarify', board: { column: 'backlog' } })
  const all = tasks()
  for (const id of ['software_delivery', 'marketing_campaign', 'business_operations']) {
    for (const column of latestTemplate(id).columns) {
      const plan = planMove(fresh, column.id, { tasks: all })
      assert.notEqual(plan.code, 'unknown_column', `${id}.${column.id} is understood by the engine`)
      if (plan.kind === 'status') assert.ok(column.states.includes(plan.status), `${id}.${column.id}: the state the engine asks for belongs to that column`)
      assert.deepEqual(plan, planMove(fresh, column.id, { tasks: all }), 'one function, one answer, whatever template drew the column')
    }
  }
  // the gates are the engine's, not the template's: no evidence -> In review is refused in EVERY template; Pending Acceptance and Done cannot be forced
  const building = card('mv-2', BUSINESS, { status: 'dev' })
  assert.equal(planMove(building, 'in_review', { tasks: all }).code, 'evidence_missing')
  assert.equal(planMove(building, 'done', { tasks: all }).kind, 'refused')
  assert.match(humanMoveRefusal(building, 'accept'), /Human Gate/)
  const built = card('mv-3', BUSINESS, { status: 'dev', v8: { head_commit_sha: SHA, dod_gate: { status: 'Passed' }, cancelled: null } })
  assert.equal(planMove(built, 'in_review', { tasks: all }).kind, 'status')
})

test('the template column a work item shows in comes from its template, and the Work items view counts per column without a Board of its own', async () => {
  const ui = await load()
  const business = latestTemplate('business_operations')
  const ready = tasks().find(task => task.id === 'ws-1') // canonical Ready (dev_ready)
  assert.equal(columnOf(ready, business), 'backlog', 'business has no Ready column: dev_ready is "To do"')
  assert.equal(columnOf(ready), 'ready', 'the canonical Board still says Ready')
  const counts = projectColumnsModel(tasks().filter(task => task.project === BUSINESS), business)
  assert.deepEqual(counts.map(column => [column.id, column.count]), [['backlog', 2], ['in_progress', 0], ['in_review', 1], ['blocked', 0], ['done', 0]])
  const tree = projectTree(tasks(), MARKETING, { def: latestTemplate('marketing_campaign') })
  assert.deepEqual(tree.map(node => [node.id, node.label, node.columnLabel]), [['deliv-1', 'Deliverable', 'In production'], ['deliv-2', 'Deliverable', 'In production']])
  const marketing = html(h(ui.ProjectWorkItems, props(MARKETING)))
  assert.match(marketing, /data-hm-column-strip="5"/)
  assert.match(marketing, /data-hm-strip-count="in_production"|data-hm-strip-count="in_progress"/)
  assert.doesNotMatch(html(h(ui.ProjectWorkItems, props(SOFTWARE))), /data-hm-column-strip/, 'the software Project uses the shared Board tab, not a strip')
  // an Epic in a marketing project is flagged as outside its template, never silently relabelled
  const odd = projectTree([card('e1', MARKETING, { type: 'epic' })], MARKETING, { def: latestTemplate('marketing_campaign') })
  assert.equal(odd[0].outOfTemplate, true)
  assert.equal(odd[0].label, 'Epic')
})

/* ── 4. template edits do not mutate Projects; migration is explicit and reviewed ─ */

const withV2 = () => {
  const v1 = latestTemplate('marketing_campaign')
  const v2 = clone(v1)
  v2.template_version = 2
  v2.tabs = ['overview', 'board', 'work-items', 'artifacts', 'decisions']
  v2.columns = [{ id: 'backlog', label: 'Ideas', states: ['clarify', 'design', 'dev_ready'] }, { id: 'in_progress', label: 'In production', states: ['dev'] }, ...v1.columns.slice(2).map(clone)]
  v2.kinds = { ...v2.kinds, story: 'Asset' }
  v2.gates = [...v2.gates]
  return { registry: { ...REGISTRY, marketing_campaign: { 1: v1, 2: v2 } }, v1, v2 }
}

test('a new template version changes no existing Project: a Project keeps resolving to the version it stored', () => {
  const { registry, v1, v2 } = withV2()
  assert.deepEqual(validateTemplate(v2), [])
  const before = JSON.stringify(v1)
  assert.equal(latestVersion('marketing_campaign', registry), 2)
  assert.equal(resolveTemplate('marketing_campaign', 1, registry), v1, 'a Project pinned to v1 still gets the v1 definition')
  assert.equal(JSON.stringify(resolveTemplate('marketing_campaign', 1, registry)), before)
  assert.notEqual(resolveTemplate('marketing_campaign', 2, registry), v1)
  // the live registry is untouched by building a registry with a v2
  assert.equal(latestVersion('marketing_campaign'), 1)
  assert.equal(templateDefOf(MARKETING, PROJECTS[2]).template_version, 1)
  assert.deepEqual(projectFrameModel(route(MARKETING), { projects: PROJECTS }).tabs.map(tab => tab.id), ['overview', 'board', 'work-items', 'artifacts'])
  assert.equal(resolveTemplate('marketing_campaign', 3, registry), null, 'an unknown version is not guessed')
  assert.throws(() => { REGISTRY.marketing_campaign[2] = v2 }, TypeError, 'the shipped registry cannot be edited in place')
  // a Project that stored a version this build does not know keeps it, shows as Custom and says so
  const stored = { id: 'proj-future', template_id: 'marketing_campaign', template_version: 9 }
  assert.deepEqual(templateRefOf('proj-future', stored), { template_id: 'marketing_campaign', template_version: 9 })
  assert.equal(templateDefOf('proj-future', stored).template_id, 'custom')
  assert.equal(projectFrameModel(route('proj-future'), { projects: [stored] }).templateVersion, 9)
  assert.equal(projectOverviewModel({ tasks: [], config: { projects: [stored] } }, 'proj-future', S).templateResolved, false)
})

test('migrationDecision says who is behind and what would change; it never applies; approval needs a named reviewer and a note', () => {
  const { registry } = withV2()
  const input = [
    { id: MARKETING, template_id: 'marketing_campaign', template_version: 1, tasks: tasks().filter(task => task.project === MARKETING).concat([card('deliv-3', MARKETING, { type: 'epic' })]) },
    { id: 'proj-new', template_id: 'marketing_campaign', template_version: 2, tasks: [] },
    { id: BUSINESS, template_id: 'business_operations', template_version: 1 },
    { id: 'proj-odd', template_id: 'content_creation', template_version: 1 },
    { id: 'proj-future', template_id: 'business_operations', template_version: 7 },
  ]
  const frozen = JSON.stringify(input)
  const plans = migrationDecision(input, registry)
  assert.equal(JSON.stringify(input), frozen, 'the decision is pure: nothing in the input changed')
  assert.deepEqual(plans.map(plan => [plan.projectId, plan.status, plan.action]), [[MARKETING, 'behind', 'review_migration'], ['proj-new', 'current', 'none'], [BUSINESS, 'current', 'none'], ['proj-odd', 'unregistered_template', 'none'], ['proj-future', 'unregistered_version', 'none']])
  for (const plan of plans) assert.deepEqual([plan.applied, plan.autoApply, plan.requiresReview], [false, false, true])
  const behind = plans[0]
  assert.equal(behind.to_version, 2)
  assert.deepEqual(behind.changes.tabs, { added: ['decisions'], removed: [] })
  assert.deepEqual(behind.changes.columns.changed, ['backlog', 'in_progress'])
  assert.deepEqual(behind.changes.kinds.changed, ['story'])
  assert.deepEqual(behind.cardImpact.columnMoves, [{ id: 'deliv-1', from: 'in_progress', to: 'backlog' }])
  assert.deepEqual(behind.cardImpact.kindsNotAllowed, ['deliv-3'])
  assert.deepEqual(diffTemplates(latestTemplate('software_delivery'), latestTemplate('software_delivery')), {})
  // review: refused without a reviewer or a note, and with nothing to migrate; granted only as a record that still applies nothing
  assert.equal(approveMigration(behind, {}).ok, false)
  assert.equal(approveMigration(behind, { reviewer: 'Pat' }).ok, false)
  assert.equal(approveMigration(behind, { note: 'ok' }).ok, false)
  assert.equal(approveMigration(plans[1], { reviewer: 'Pat', note: 'ok' }).ok, false)
  const approved = approveMigration(behind, { reviewer: 'Pat', note: 'Reviewed the column and kind changes.' })
  assert.equal(approved.ok, true)
  assert.equal(approved.applied, false)
  assert.deepEqual([approved.record.from_version, approved.record.to_version, approved.record.reviewer], [1, 2, 'Pat'])
  assert.equal(JSON.stringify(input), frozen)
})

test('a template that tries to weaken the gates, or to use a column the engine does not know, is not a valid version', () => {
  const v2 = clone(latestTemplate('business_operations'))
  assert.match(validateTemplate({ ...v2, gates: [] }).join(), /core gate/)
  assert.match(validateTemplate({ ...v2, columns: [...v2.columns, { id: 'shipping', label: 'Shipping', states: [] }] }).join(), /unknown "shipping"/)
  assert.match(validateTemplate({ ...v2, columns: v2.columns.filter(column => column.id !== 'in_review') }).join(), /state "review" must belong to exactly one column/)
  assert.match(validateTemplate({ ...v2, columns: v2.columns.map(column => (column.id === 'in_progress' ? { ...column, states: [] } : column)) }).join(), /must list dev/)
  assert.match(validateTemplate({ ...v2, template_version: 0 }).join(), /template_version/)
  assert.match(validateTemplate({ ...v2, settings: ['integrations'] }).join(), /settings: unknown "integrations"/)
})

/* ── 5. counts keep their scope and open the right records ───────────────────── */

test('project counts are filtered by project; global counts are global; the list and the Overview agree', async () => {
  const ui = await load()
  const all = tasks()
  const global = workCounts(all)
  const per = [SOFTWARE, BUSINESS, MARKETING, 'proj-elsewhere'].map(id => ({ id, ...projectWorkSummary(all, id) }))
  assert.deepEqual(per.map(entry => [entry.id, entry.total, entry.cancelled]), [[SOFTWARE, 4, 1], [BUSINESS, 3, 0], [MARKETING, 2, 0], ['proj-elsewhere', 1, 0]])
  for (const entry of per) assert.ok(entry.total < global.total, `${entry.id} is a part of the global ${global.total}, not the whole`)
  assert.equal(global.total, 12 - 1, 'global total counts every non-cancelled card, including the one with no project')
  assert.equal(per.reduce((sum, entry) => sum + entry.total, 0) + all.filter(task => task.project === '' && !task.v8.cancelled).length, global.total, 'projects + unassigned = global')
  assert.deepEqual(projectWorkSummary(all, 'proj-none'), { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 })
  // adding a card to another project changes THAT project only
  const more = [...all, card('more-1', MARKETING)]
  assert.equal(projectWorkSummary(more, SOFTWARE).total, 4)
  assert.equal(projectWorkSummary(more, MARKETING).total, 3)
  // the same numbers on the list row and in the Overview
  const page = html(h(ui.ProjectsPage, { route: parsePath(buildPath({ ...S, surfaceId: 'projects' })), navigate: noop, state: stateOf() }))
  for (const id of [SOFTWARE, BUSINESS, MARKETING]) {
    const row = new RegExp(`<article\\b[^>]*data-hm-project-row="${id}"[\\s\\S]*?</article>`).exec(page)[0]
    const counts = markup => ['active', 'done', 'blocked', 'cancelled'].map(key => Number(new RegExp(`data-hm-count="${key}"[^>]*>(\\d+)<`).exec(markup)[1]))
    assert.deepEqual(counts(row), counts(html(h(ui.ProjectOverview, props(id)))), id)
    assert.deepEqual(counts(row), ['active', 'done', 'blocked', 'cancelled'].map(key => projectWorkSummary(all, id)[key]))
  }
})

test('the links under a project count open that project\'s records, filtered, and nobody else\'s', async () => {
  const ui = await load()
  for (const id of [SOFTWARE, BUSINESS, MARKETING]) {
    const overview = projectOverviewModel(stateOf(), id, S)
    const open = parsePath(overview.paths.workItems)
    assert.equal(open.surfaceId, 'project')
    assert.equal(open.params.projectId, id)
    assert.equal(open.query.view, 'work-items')
    const markup = html(h(ui.ProjectWorkItems, { ...props(id, { view: 'work-items' }) }))
    const shown = [...markup.matchAll(/data-hm-tree-row="([^"]+)"/g)].map(match => match[1]).sort()
    assert.deepEqual(shown, tasks().filter(task => task.project === id && !task.v8.cancelled).map(task => task.id).sort(), `${id}: the opened list holds exactly this project's work items`)
    const item = parsePath(workItemPath(S, id, shown[0]))
    assert.equal(item.params.projectId, id)
    assert.equal(item.query.workItem, shown[0])
  }
  assert.equal(projectOverviewModel(stateOf(), SOFTWARE, S).paths.board !== '', true)
  assert.equal(parsePath(projectOverviewModel(stateOf(), SOFTWARE, S).paths.board).query.view, 'board')
})

/* ── 6. project-scoped settings, future templates, one backend ───────────────── */

test('project settings are an action inside the Project, scoped to project options; global settings are not template options', async () => {
  const ui = await load()
  for (const id of TEMPLATE_IDS) {
    const def = latestTemplate(id)
    for (const option of def.settings) assert.ok(PROJECT_SETTINGS.includes(option))
    for (const global of ['integrations', 'permissions', 'accounts', 'workspace', 'storage', 'deployment', 'agents', 'models']) assert.equal(def.settings.includes(global), false, `${id} offers no global setting`)
    assert.ok(def.actions.includes('project_settings'))
  }
  const overview = projectOverviewModel(stateOf(), MARKETING, S)
  const target = parsePath(overview.paths.settings)
  assert.deepEqual([target.surfaceId, target.query.view, target.params.projectId], ['project', 'settings', MARKETING], 'G2: Project settings is an action view INSIDE the project, not the global Studio Settings')
  assert.equal(overview.actions.find(action => action.id === 'project_settings').label, ACTION_LABELS.project_settings)
  for (const id of [SOFTWARE, MARKETING, BUSINESS]) assert.equal(projectFrameModel(route(id), { projects: PROJECTS }).tabs.some(tab => /settings/i.test(tab.label)), false, 'no Settings tab in any Project')
  void ui
})

test('the registry can DECLARE a future content template (a Calendar view, other columns) without a suite being built', () => {
  const content = {
    template_id: 'content_creation', template_version: 1, label: 'Content creation', description: 'Ideas to published pieces, planned on a calendar.',
    capabilities: { code_runs: false, release_gate: false },
    kinds: { feature: 'Series', story: 'Piece', task: 'Task' }, hierarchy: ['feature', 'story', 'task'], mandatory: [],
    columns: [{ id: 'backlog', label: 'Ideas', states: ['clarify', 'design'] }, { id: 'in_progress', label: 'Drafting', states: ['dev_ready', 'dev'] }, { id: 'in_review', label: 'Editing', states: ['review', 'test', 'accept'] }, { id: 'blocked', label: 'Blocked', states: [] }, { id: 'done', label: 'Done', states: ['done'] }],
    views: ['tree', 'columns', 'calendar'], tabs: ['overview', 'work-items'], sections: ['facts', 'work_summary', 'links'], fields: ['owner', 'updated'],
    actions: ['open_work_items'], evidence: ['approval_record'], review_evidence: 'completion_note', gates: [...CORE_GATES], compatible: { processes: [], pools: [], apps: [] }, dashboard: 'overview', settings: ['type'],
  }
  assert.deepEqual(validateTemplate(content), [])
  assert.equal(TEMPLATE_IDS.includes('content_creation'), false, 'declared, not shipped')
  assert.match(validateTemplate({ ...content, views: ['calendar', 'kanban'] }).join(), /kanban and table need the board tab/)
  assert.deepEqual(projectionOf(content).map(column => column.id), ['backlog', 'in_progress', 'in_review', 'blocked', 'done'])
  const plans = migrationDecision([{ id: 'p', template_id: 'content_creation', template_version: 1 }], { content_creation: { 1: content } })
  assert.equal(plans[0].status, 'current')
})

test('one backend, one Board engine: the registry has no write path and the model files add none', () => {
  for (const file of ['project-templates.js', 'projects-model.js', 'project-model.js', 'project-frame.js']) {
    const source = read(`web/src/studio/hm/${file}`)
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|localStorage\.setItem|\/task\/(update|move|create)|studio-api/, `${file} writes nothing`)
  }
  const registry = read('web/src/studio/hm/project-templates.js')
  assert.doesNotMatch(registry, /from 'react'|window\.|document\./, 'the registry is pure data and functions')
  assert.doesNotMatch(registry, /\brequirement\b\s*:/, 'no physical requirement kind is declared')
  for (const id of TEMPLATE_IDS) assert.equal(Object.keys(latestTemplate(id).kinds).includes('requirement'), false)
  assert.equal(latestTemplate('custom').kinds && Object.keys(latestTemplate('custom').kinds).length, 0, 'custom still declares nothing')
  assert.deepEqual(projectViewsFor('custom'), ['overview', 'board', 'work-items', 'artifacts'])
})

test('New Project review: each type shows its version, tabs, columns, evidence and gates, and creates nothing', () => {
  const model = newProjectModel('marketing_campaign', [], S)
  assert.equal(model.current.version, 1)
  assert.deepEqual(model.current.tabs, ['Overview', 'Board', 'Work items', 'Artifacts'])
  assert.deepEqual(model.current.columns, ['Brief', 'In production', 'Review and approval', 'Blocked', 'Done'])
  assert.equal(model.current.hierarchy, 'Phase → Deliverable → Task')
  assert.doesNotMatch([...model.current.evidence, ...model.current.gates].join(' '), /Release gate|code|commit/i)
  assert.match(newProjectModel('software_delivery', [], S).current.gates.join(' '), /Release gate/)
  assert.ok(model.createDisabledReason.startsWith('Creating a project needs'))
})
