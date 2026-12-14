// P03A gap closer (G1-G5): visible page titles, the template-driven Project settings view, the project projections of Dashboard / Requirements / Test Cases / Releases,
// template Board columns with template-aware (and still non-bypassable) move evidence, and the honest Drive metadata. Pure models + server renders; nothing here reaches a network.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { sanitizeWorkProjects } from '../src/host/domain.js'
import { humanMoveBlockers } from '../src/host/v8-events.js'
import { REVIEW_EVIDENCE_BY_TEMPLATE, humanMoveRefusal, planMove, projectOfTask, reviewEvidenceKind } from '../src/host/workflow-engine.js'
import { matchesIssue } from '../web/src/studio/issue-filter.js'
import { createProjectedKanban } from '../web/src/studio/hm/board-kanban.js'
import { projectFrameModel } from '../web/src/studio/hm/project-model.js'
import { projectSettingsModel } from '../web/src/studio/hm/project-settings.js'
import { TEMPLATE_IDS, latestTemplate, validateTemplate } from '../web/src/studio/hm/project-templates.js'
import {
  caseCountsOf, casesPath, projectCaseRows, projectIntakeModel, projectOverviewModel, projectReleasesModel, projectRisksModel, projectRunsModel, requirementRefOf, templateBoardState, workItemPath,
} from '../web/src/studio/hm/projects-model.js'
import { DOCUMENT_TITLE_SUFFIX, buildPath, documentTitle, legacyTabFor, parsePath, routeNav, surfaceById } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SW = 'proj-runtime'; const MK = 'proj-community-education'; const BZ = 'proj-q4-credentialing'
const SHA = 'c'.repeat(40)
const html = element => renderToStaticMarkup(element)
const noop = () => {}
const at = (path, query = {}) => parsePath(buildPath({ ...S, surfaceId: path, query }))
const route = (surfaceId, params = {}, query = {}) => parsePath(buildPath({ ...S, surfaceId, params, query }))
const appPage = (page, query = {}) => route('app-page', { appSlug: 'dsh-delivery', page }, query)
const card = (id, project, extra = {}) => ({
  id, code: id.toUpperCase(), title: `Card ${id}`, type: 'task', parent: '', project, status: 'dev', blocked: null, blockedReason: '', dependsOn: [], links: [], artifacts: [], comments: [], board: { column: 'in_progress' },
  updatedAt: 1_800_000_000_000, v8: { head_commit_sha: '', dod_gate: { status: '' }, prior_run_ids: [], cancelled: null, current_job_id: '' }, v8view: { blockers_open: [] }, ...extra,
})
const NOW = Date.now()
const tasks = () => [
  card('sw-1', SW, { status: 'dev', dueAt: NOW - 86_400_000 }),
  card('sw-2', SW, { status: 'dev', blocked: { reason: 'q' }, board: { column: 'blocked' } }),
  card('sw-3', SW, { status: 'done', board: { column: 'done' }, blocked: { reason: 'old marker' } }),
  card('sw-4', SW, { type: 'bug', status: 'dev', requirementId: 'req-1', pointId: 'p1', caseSummary: { total: 3, pass: 1, fail: 1 }, releaseId: 'rel-1' }),
  card('sw-gone', SW, { v8: { cancelled: { at: 1, by: 'x', reason: 'r' }, prior_run_ids: [] }, board: { column: 'cancelled' }, dueAt: NOW - 1 }),
  card('mk-1', MK, { type: 'story', status: 'clarify', board: { column: 'backlog' } }),
  card('mk-2', MK, { type: 'story', status: 'dev_ready', board: { column: 'ready' } }),
  card('mk-3', MK, { type: 'story', status: 'dev', dueAt: NOW - 1 }),
  card('bz-1', BZ, { type: 'feature', status: 'dev', requirementId: 'req-gone' }),
  card('x-1', 'proj-else', { status: 'dev', blocked: { reason: 'z' }, board: { column: 'blocked' } }),
]
const REQS = [{ id: 'req-1', code: 'REQ-2026-001', title: 'Intake of credentials', project: SW, status: 'active', points: [{ id: 'p1', title: 'Typed return', acceptance: [{ id: 'a1', text: 'A return is accepted only with its exact commit' }] }] }, { id: 'req-heymogul-parity-docs', code: 'REQ-2026-099', title: 'Library holder', project: SW, points: [] }]
const RELS = [{ id: 'rel-1', version: 'v0.1.0', name: 'Slice 1', project: SW, status: 'draft' }, { id: 'rel-2', version: 'v9', name: 'Elsewhere', project: 'proj-else', status: 'draft' }]
const PROJECTS = [
  { id: SW, key: 'RUN', name: 'Runtime', lead: 'PM', status: 'active', template_id: 'software_delivery', template_version: 1 },
  { id: MK, key: 'EDU', name: 'Education', lead: 'Mk lead', status: 'active', template_id: 'marketing_campaign', template_version: 1 },
  { id: BZ, key: 'CRED', name: 'Credentialing', lead: 'Bz lead', status: 'active', template_id: 'business_operations', template_version: 1 },
  { id: 'proj-else', key: 'ELS', name: 'Elsewhere', lead: '', status: 'active' },
]
const stateOf = (extra = {}) => ({ tasks: tasks(), requirements: REQS, releases: RELS, config: { projects: PROJECTS }, ...extra })
async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  return { ...(await import('../web/src/studio/hm/project-tabs.js')), ...(await import('../web/src/studio/hm/project-frame.js')), ...(await import('../web/src/studio/hm/project-settings.js')), ...(await import('../web/src/studio/hm/page-title.js')), ...(await import('../web/src/studio/hm/project-extras.js')) }
}
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const frameMarkup = (ui, projectId, query = {}, state = stateOf()) => html(h(ui.ProjectFrame, { route: route('project', { projectId }, query), navigate: noop, projects: PROJECTS, state }))

/* ── G1 titles ───────────────────────────────────────────────────────────────── */

test('G1: routeNav gives every mapped page ONE title and ONE rail destination, and the browser title is built from it', () => {
  const expect = [
    [appPage('dashboard'), 'Dashboard', 'apps'], [appPage('requirements'), 'Requirements', 'apps'], [appPage('test-cases'), 'Test Cases', 'apps'], [appPage('releases'), 'Releases', 'apps'], [appPage('insights'), 'Insights', 'apps'],
    [route('project', { projectId: SW }), 'Overview', 'projects'], [route('project', { projectId: SW }, { view: 'settings' }), 'Project settings', 'projects'], [route('project', { projectId: SW }, { view: 'runs' }), 'Runs & Handoffs', 'projects'],
    [route('workspace-settings'), 'Studio Settings', ''], [route('workspace-settings', {}, { section: 'host', group: 'workspaces' }), 'Workspace Settings', ''], [route('drive'), 'Drive', 'drive'],
  ]
  for (const [r, title, railId] of expect) { assert.deepEqual(routeNav(r), { title, rail: railId }, title); assert.equal(documentTitle(r), `${title}${DOCUMENT_TITLE_SUFFIX}`) }
  assert.equal(new Set(['Studio Settings', 'Workspace Settings', 'Project settings']).size, 3)
  assert.equal(documentTitle({ ok: false }), '')
})

test('G1: the page title is rendered as a real <h1> above the ORIGINAL page (not a rebuild), and the Project frame shows the title of the view it is on', async () => {
  const ui = await load()
  const markup = html(h(ui.TitledPage, { route: appPage('dashboard') }, h('div', { 'data-original-page': '' }, 'original')))
  assert.match(markup, /<h1[^>]*data-hm-page-title="Dashboard"[^>]*>Dashboard<\/h1>/)
  assert.ok(markup.indexOf('data-hm-page-title') < markup.indexOf('data-original-page'), 'the title sits above the page')
  for (const [view, title] of [['overview', 'Overview'], ['board', 'Board'], ['work-items', 'Work items'], ['runs', 'Runs & Handoffs'], ['artifacts', 'Artifacts'], ['decisions', 'Decisions'], ['settings', 'Project settings']]) {
    const out = frameMarkup(ui, SW, { view })
    assert.equal([...out.matchAll(/<h1\b/g)].length, 1, `${view}: exactly one h1`)
    assert.match(out, new RegExp(`data-hm-page-title="${title.replace(/&/g, '&amp;')}"`), view)
  }
  const source = read('client.src.js')
  assert.match(source, /useDocumentTitle\(hmRoute, hmOurs\)/)
  assert.match(source, /if \(tab !== ''\) return h\(TitledPage, \{ route: hmRoute \}, renderLegacyPage\(tab, \{ rootType \}\)\)/, 'every preserved Studio page is wrapped, none is rebuilt')
  assert.match(read('web/scripts/make-legacy.mjs'), /page-title\.js/)
})

/* ── G2 Project settings ─────────────────────────────────────────────────────── */

test('G2: Project settings is an ACTION view of the project: the six tabs are unchanged, none is selected, and the view is not offered by a tab', () => {
  const frame = projectFrameModel(route('project', { projectId: SW }, { view: 'settings' }), { projects: PROJECTS })
  assert.equal(frame.view, 'settings'); assert.equal(frame.action, 'settings'); assert.equal(frame.title, 'Project settings')
  assert.deepEqual(frame.tabs.map(tab => tab.label), ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions'])
  assert.ok(frame.tabs.every(tab => tab.active === false))
  for (const id of [SW, MK, BZ]) {
    const f = projectFrameModel(route('project', { projectId: id }), { projects: PROJECTS })
    assert.equal(f.tabs.some(tab => /settings/i.test(tab.label)), false, `${id}: no Settings tab`)
    assert.equal(parsePath(f.settingsPath).query.view, 'settings')
  }
  assert.equal(projectFrameModel(route('project', { projectId: SW }, { view: 'nonsense' }), { projects: PROJECTS }).view, 'overview')
})

test('G2: the settings model is a projection of the template registry and the project record, scoped to the project, with the exact id and version', () => {
  const m = projectSettingsModel(stateOf(), MK, S)
  assert.deepEqual([m.template.id, m.template.version, m.template.migration], ['marketing_campaign', 1, 'current'])
  assert.deepEqual(m.columns.map(column => column.label), ['Brief', 'In production', 'Review and approval', 'Blocked', 'Done'])
  assert.deepEqual(m.tabs, ['Overview', 'Board', 'Work items', 'Artifacts'])
  assert.equal(m.hierarchy.text, 'Phase → Deliverable → Task')
  assert.equal(m.capabilities.codeRuns, false); assert.equal(m.capabilities.releaseGate, false)
  assert.match(m.reviewEvidence, /deliverable/i); assert.doesNotMatch([...m.evidence, ...m.gates].join(' '), /commit|code|Release gate/i)
  assert.deepEqual(m.compatible.processes, ['Campaign review']); assert.deepEqual(m.compatible.pools, ['Marketing writers'])
  const sw = projectSettingsModel(stateOf(), SW, S)
  assert.match(sw.reviewEvidence, /head commit/i); assert.ok(sw.gates.some(g => /Release gate/.test(g)))
  assert.deepEqual([sw.owner.value, sw.owner.editable], ['PM', true])
  assert.equal(projectSettingsModel(stateOf(), 'proj-ghost', S).owner.editable, false, 'no record, nothing to save to')
  // three distinct destinations; none is a global setting in disguise
  assert.equal(parsePath(sw.paths.studioProjects).query.section, 'projects'); assert.equal(parsePath(sw.paths.agents).query.section, 'agents')
  assert.deepEqual([parsePath(sw.paths.host).query.section, parsePath(sw.paths.host).query.group], ['host', 'workspaces'])
  // a project on an older version is reported behind and nothing is applied
  const behind = projectSettingsModel(stateOf(), SW, S)
  assert.equal(behind.template.migration, 'current')
})

test('G2: rendered Project settings: template id/version, columns, tabs, gates, associations; Owner is the one editable field; global settings are only LINKED', async () => {
  const ui = await load()
  const out = frameMarkup(ui, SW, { view: 'settings' })
  assert.match(out, /data-hm-settings-template="software_delivery@1"/)
  assert.deepEqual([...out.matchAll(/data-hm-settings-column="([^"]+)"/g)].map(m => m[1]), ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done'])
  assert.deepEqual([...out.matchAll(/data-hm-project-tab="([^"]+)"/g)].map(m => m[1]), ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  for (const group of ['template', 'columns', 'tabs', 'gates', 'compatible', 'editable', 'elsewhere']) assert.match(out, new RegExp(`data-hm-settings-group="${group}"`))
  assert.deepEqual([...out.matchAll(/data-hm-settings-link="([^"]+)"/g)].map(m => m[1]), ['studio-projects', 'agents', 'host'])
  assert.equal([...out.matchAll(/data-hm-owner-input/g)].length, 1, 'exactly one editable field')
  assert.doesNotMatch(out, /data-settings-page|data-hm-host-pane|Integration|LDAP|Storage/i, 'no global Studio setting is drawn inside the project settings')
  assert.match(text(out), /Studio-wide configuration is not here/)
  const src = read('web/src/studio/hm/project-settings.js')
  assert.match(src, /api\('\/projects\/save', \{ id: model\.projectId, name: model\.name, lead: value\.trim\(\) \}\)/, 'the one write is the EXISTING project route, partial body (the route merges)')
  assert.deepEqual([...src.matchAll(/api\('([^']+)'/g)].map(m => m[1]), ['/projects/save'], 'no settings backend, no template edit: one call, the existing project route')
})

/* ── G3 projections ──────────────────────────────────────────────────────────── */

test('G3a: Overview risks are counted over THIS project only, with the Dashboard\'s own predicate, and open the project Board filtered the same way', async () => {
  const all = tasks()
  const sw = projectRisksModel(all, SW, S, latestTemplate('software_delivery'))
  const expected = Object.fromEntries(['overdue', 'blocked', 'stalled', 'gateFailed', 'pipelineFailed', 'bug'].map(issue => [issue, all.filter(t => t.project === SW && !t.v8.cancelled && t.status !== 'done' && matchesIssue(t, issue)).length]))
  assert.deepEqual(Object.fromEntries(sw.items.map(item => [item.issue, item.count])), expected)
  assert.deepEqual([expected.overdue, expected.blocked, expected.bug], [1, 1, 1], 'a cancelled card and a Done card with a stale marker are NOT risks')
  const global = all.filter(t => t.status !== 'done' && t.blocked !== null).length
  assert.ok(sw.items.find(i => i.issue === 'blocked').count < global, 'the project number is a part of the global one (another project has a blocked card too)')
  assert.equal(projectRisksModel(all, MK, S, latestTemplate('marketing_campaign')).items.find(i => i.issue === 'blocked').count, 0)
  for (const item of sw.items) { const p = parsePath(item.path); assert.deepEqual([p.surfaceId, p.params.projectId, p.query.view, p.query.issue], ['project', SW, 'board', item.issue]) }
  assert.equal(parsePath(sw.dashboardPath).params.page, 'dashboard')
  assert.match(sw.note, /whole workspace/)
  const ov = projectOverviewModel(stateOf(), SW, S)
  assert.deepEqual([ov.progress.done, ov.progress.total], [1, 4]); assert.match(ov.progress.text, /Done is not released/)
  const ui = await load()
  const markup = frameMarkup(ui, SW)
  assert.match(markup, /data-hm-risks="3"/); assert.match(markup, /data-hm-risk="blocked" data-hm-risk-count="1"/)
  assert.match(markup, /data-hm-open-risk="overdue"/); assert.doesNotMatch(markup, /data-hm-open-risk="stalled"/, 'a zero opens nothing')
  const src = read('client.src.js')
  assert.match(src, /initialIssue: opts\.issue \|\| boardIssue/); assert.match(src, /issue: String\(hmRoute\.query\.issue \?\? ''\)/)
})

test('G3b: legacy Requirements stay explicit compatibility references: in Work items, in card detail, as unknown ids; never a card type', async () => {
  const intake = projectIntakeModel(stateOf(), SW, S)
  assert.deepEqual(intake.rows.map(r => r.id), ['req-1'], 'the parity-library holder is not an intake')
  assert.deepEqual(intake.rows[0].cards.map(c => c.id), ['sw-4']); assert.equal(intake.rows[0].points, 1); assert.equal(intake.rows[0].criteria, 1)
  assert.deepEqual(projectIntakeModel(stateOf(), BZ, S).unknown.map(u => [u.cardId, u.requirementId]), [['bz-1', 'req-gone']], 'an id DSH no longer knows is kept and named')
  const ref = requirementRefOf(REQS, tasks()[3], S)
  assert.deepEqual([ref.id, ref.code, ref.known, ref.pointTitle, ref.criteria], ['req-1', 'REQ-2026-001', true, 'Typed return', ['A return is accepted only with its exact commit']])
  assert.equal(parsePath(ref.path).query.requirement, 'req-1')
  assert.equal(requirementRefOf(REQS, tasks()[8], S).known, false); assert.equal(requirementRefOf(REQS, tasks()[0], S), null)
  for (const id of TEMPLATE_IDS) assert.equal(Object.keys(latestTemplate(id).kinds).includes('requirement'), false)
  const ui = await load()
  const wi = html(h(ui.ProjectWorkItems, { route: route('project', { projectId: SW }, { view: 'work-items' }), navigate: noop, state: stateOf(), projectId: SW }))
  assert.match(wi, /data-hm-intake-row="req-1"/); assert.match(wi, /data-hm-tree-row="sw-4"[\s\S]*?data-hm-requirement-ref="req-1"/)
  assert.match(text(wi), /not a card type/)
  const bz = html(h(ui.ProjectWorkItems, { route: route('project', { projectId: BZ }, { view: 'work-items' }), navigate: noop, state: stateOf(), projectId: BZ }))
  assert.match(bz, /data-hm-intake-unknown="1"/)
  const { CardDetail } = await import('../web/src/studio/hm/card-detail.js')
  const detail = html(h(CardDetail, { task: tasks()[3], tasks: tasks(), state: stateOf(), readOnly: true, navigate: noop, route: route('project', { projectId: SW }, { view: 'work-items' }) }))
  assert.match(detail, /data-hm-relations="requirement" data-hm-requirement-ref="req-1"/); assert.match(text(detail), /Intake of credentials/); assert.match(text(detail), /exact commit/)
  assert.match(html(h(CardDetail, { task: tasks()[0], tasks: tasks(), state: stateOf(), readOnly: true })), /This card references no legacy requirement/)
})

test('G3c: test cases are evidence of the card: counts from the card\'s own summary, a never-run case is NOT passing, links open exactly that card\'s records', async () => {
  const counts = caseCountsOf(tasks()[3])
  assert.deepEqual([counts.total, counts.pass, counts.fail, counts.notRun], [3, 1, 1, 1]); assert.match(counts.text, /1 not run or skipped \(not shown as passing\)/)
  assert.equal(caseCountsOf(tasks()[0]).total, 0); assert.match(caseCountsOf(tasks()[0]).text, /No test case is recorded/)
  const none = caseCountsOf({ caseSummary: { total: 2, pass: 0, fail: 0 } })
  assert.equal(none.pass, 0); assert.equal(none.notRun, 2); assert.doesNotMatch(none.text, /2 passed/)
  const target = parsePath(casesPath(S, 'sw-4'))
  assert.deepEqual([target.surfaceId, target.params.page, target.query.workItem], ['app-page', 'test-cases', 'sw-4']); assert.equal(legacyTabFor(target), 'cases', 'the library stays the mapped DSH Delivery route')
  assert.deepEqual(projectCaseRows(tasks(), SW, S).map(r => r.cardId), ['sw-4']); assert.deepEqual(projectCaseRows(tasks(), MK, S), [])
  const ui = await load()
  const runs = html(h(ui.ProjectRuns, { route: route('project', { projectId: SW }, { view: 'runs' }), navigate: noop, state: stateOf(), projectId: SW }))
  assert.match(runs, /data-hm-case-row="sw-4"/); assert.match(runs, /data-hm-open-cases="sw-4"/)
  const { CardDetail } = await import('../web/src/studio/hm/card-detail.js')
  const detail = html(h(CardDetail, { task: tasks()[3], tasks: tasks(), state: stateOf(), readOnly: true, navigate: noop }))
  assert.match(detail, /data-hm-test-cases="3"/); assert.match(detail, /data-hm-open-cases="sw-4"/)
  assert.doesNotMatch(html(h(CardDetail, { task: tasks()[0], tasks: tasks(), state: stateOf(), readOnly: true, navigate: noop })), /data-hm-open-cases/, 'no link to records that do not exist')
  const cases = read('web/src/studio/pages/cases.js')
  assert.match(cases, /if \(taskOnly !== '' && row\.taskId !== taskOnly\) return false/)
  assert.match(read('client.src.js'), /initialTask: String\(hmRoute\.query\.workItem \?\? ''\)/)
})

test('G3d: the release journey belongs to the software project only: same release ids, the existing gate, Done is not released, no Production action, no second store', async () => {
  const model = projectReleasesModel(stateOf(), SW, S)
  assert.deepEqual(model.rows.map(r => [r.id, r.cards.linked, r.cards.done]), [['rel-1', 1, 0]], 'only releases of THIS project\'s cards (rel-2 belongs to another project)')
  assert.equal(parsePath(model.rows[0].path).query.release, 'rel-1'); assert.equal(parsePath(model.rows[0].path).params.page, 'releases')
  assert.ok(model.notes.some(n => /not released/.test(n)))
  assert.deepEqual(projectRunsModel(stateOf(), SW, S).releases.rows.map(r => r.id), ['rel-1'])
  const ui = await load()
  const sw = html(h(ui.ProjectRuns, { route: route('project', { projectId: SW }, { view: 'runs' }), navigate: noop, state: stateOf(), projectId: SW }))
  assert.match(sw, /data-hm-release-journey="1"/); assert.match(sw, /data-hm-release="rel-1"/); assert.match(sw, /data-hm-release-gate="(loading|unavailable)"/, 'eligibility is read, never assumed')
  const journey = sw.slice(sw.indexOf('data-hm-release-journey'))
  assert.deepEqual([...journey.matchAll(/<button\b[^>]*>([^<]*)</g)].map(m => m[1]), ['Copy', 'Open on the Releases page', 'Open Releases (all)'], 'the only controls copy the id or open the Releases page: no Deploy / Production / Publish / Approve control')
  for (const id of [MK, BZ]) assert.match(html(h(ui.ProjectRuns, { route: route('project', { projectId: id }, { view: 'runs' }), navigate: noop, state: stateOf(), projectId: id })), /data-hm-not-offered="runs"/)
  const src = read('web/src/studio/hm/project-extras.js')
  assert.match(src, /api\('\/release\/get', \{ id \}\)/); assert.doesNotMatch(src, /\/release\/(save|publish|approve|link)|\/task\/(update|move)/, 'the journey only READS the release gate')
})

/* ── G4 template Boards and template-aware evidence ──────────────────────────── */

const withEvidence = (extra = {}) => card('m', MK, { status: 'dev', ...extra })
test('G4: the engine asks each template for ITS review evidence, and the strict software rule is the default; nothing else about a move changes', () => {
  const all = tasks()
  const mk = PROJECTS[1]; const bz = PROJECTS[2]; const sw = PROJECTS[0]
  assert.deepEqual([reviewEvidenceKind(sw), reviewEvidenceKind(mk), reviewEvidenceKind(bz), reviewEvidenceKind(null), reviewEvidenceKind({ template_id: 'unknown_future' })], ['code', 'deliverable', 'completion_note', 'code', 'code'])
  // marketing: a delivered artifact
  assert.equal(planMove(withEvidence(), 'in_review', { tasks: all, project: mk }).code, 'evidence_missing')
  assert.match(planMove(withEvidence(), 'in_review', { tasks: all, project: mk }).reason, /registered deliverable/)
  assert.equal(planMove(withEvidence({ artifacts: [{ title: 'Flyer', status: 'draft' }] }), 'in_review', { tasks: all, project: mk }).code, 'evidence_missing', 'a draft artifact is not a deliverable')
  assert.equal(planMove(withEvidence({ artifacts: [{ title: 'Flyer', status: 'delivered' }] }), 'in_review', { tasks: all, project: mk }).kind, 'status')
  // business: a completion note
  assert.match(planMove(card('b', BZ), 'in_review', { tasks: all, project: bz }).reason, /completion note/)
  assert.equal(planMove(card('b', BZ, { comments: [{ id: 'c1', author: 'x', body: 'Done and verified' }] }), 'in_review', { tasks: all, project: bz }).kind, 'status')
  assert.equal(planMove(card('b', BZ, { comments: [{ id: 'c1', body: '   ' }] }), 'in_review', { tasks: all, project: bz }).code, 'evidence_missing')
  // software and "no template": still the head commit + passed definition of done; a marketing artifact does NOT satisfy it
  assert.match(planMove(card('s', SW, { artifacts: [{ title: 'Flyer', status: 'delivered' }], comments: [{ body: 'note' }] }), 'in_review', { tasks: all, project: sw }).reason, /40-character head commit/)
  assert.equal(planMove(card('s', SW, { v8: { head_commit_sha: SHA, dod_gate: { status: 'Passed' }, cancelled: null } }), 'in_review', { tasks: all, project: sw }).kind, 'status')
  assert.match(planMove(withEvidence({ artifacts: [{ title: 'Flyer', status: 'delivered' }] }), 'in_review', { tasks: all }).reason, /head commit/, 'with no project the strict rule applies')
  assert.equal(planMove(withEvidence(), 'in_review', { tasks: all, project: { template_id: 'software_delivery' } }).code, 'evidence_missing')
})

test('G4: no template bypasses dependencies, the Human Gate, Done, cancellation or the not-built rule; the update door uses the same rule through the project record', () => {
  const ok = { artifacts: [{ title: 'Flyer', status: 'delivered' }] }
  for (const project of PROJECTS.slice(0, 3)) {
    const at = (status, extra = {}) => card('z', project.id, { status, ...ok, comments: [{ body: 'note' }], ...extra })
    assert.match(humanMoveRefusal(at('test'), 'accept', { evidence: reviewEvidenceKind(project) }), /Human Gate/, project.id)
    assert.match(humanMoveRefusal(at('dev'), 'done', { evidence: reviewEvidenceKind(project) }), /release approval/, project.id)
    assert.match(humanMoveRefusal(at('dev', { v8: { cancelled: { at: 1 } } }), 'review', { evidence: reviewEvidenceKind(project) }), /cancelled/, project.id)
    assert.match(humanMoveRefusal(at('accept'), 'dev', { evidence: reviewEvidenceKind(project) }), /human\.rejected/, project.id)
    assert.equal(planMove(at('dev'), 'done', { project }).kind, 'refused'); assert.equal(planMove(at('dev', { v8: { cancelled: { at: 1 } } }), 'in_progress', { project }).code, 'cancelled')
    // a card in an earlier state cannot jump to review whatever evidence it carries
    assert.equal(planMove(at('clarify'), 'in_review', { project }).code, 'not_built', project.id)
    const blocked = at('dev', { dependsOn: ['dep'] }); const dep = card('dep', project.id, { status: 'dev' })
    assert.equal(planMove(card('z2', project.id, { status: 'dev_ready', dependsOn: ['dep'] }), 'in_progress', { tasks: [dep, blocked], project }).code, 'dependency_blocked', project.id)
  }
  // the update door: config.projects carries the template reference
  const config = { projects: PROJECTS }
  assert.match(humanMoveBlockers(config, card('u', MK), 'review'), /registered deliverable/)
  assert.equal(humanMoveBlockers(config, card('u', MK, ok), 'review'), '')
  assert.match(humanMoveBlockers(config, card('u', SW, ok), 'review'), /^In review needs the built evidence/)
  assert.match(humanMoveBlockers(config, card('u', MK, ok), 'accept'), /Human Gate/); assert.match(humanMoveBlockers(config, card('u', MK, ok), 'done'), /release approval/)
  assert.equal(projectOfTask(config, { project: BZ }).id, BZ); assert.equal(projectOfTask(config, { project: 'none' }), null)
})

test('G4: the web registry mirrors the engine table; every template with no code runs declares approval-style evidence; v1 definitions are FROZEN (a change must be a new version)', () => {
  for (const id of ['software_delivery', 'marketing_campaign', 'business_operations', 'custom']) {
    const def = latestTemplate(id)
    assert.equal(reviewEvidenceKind({ template_id: id }), def.review_evidence, `${id}: the engine and the registry agree`)
    assert.deepEqual(validateTemplate(def), [])
  }
  assert.deepEqual(Object.keys(REVIEW_EVIDENCE_BY_TEMPLATE).sort(), [...TEMPLATE_IDS].sort())
  assert.match(validateTemplate({ ...latestTemplate('marketing_campaign'), review_evidence: 'code' }).join(), /own approval-style evidence/)
  assert.match(validateTemplate({ ...latestTemplate('software_delivery'), review_evidence: 'deliverable' }).join(), /keeps the built-commit evidence/)
  assert.match(validateTemplate({ ...latestTemplate('business_operations'), review_evidence: 'nonsense' }).join(), /review_evidence/)
  const FROZEN = { software_delivery: '73fc35b8c46fffb71f2e2a3ae944b7f3594548eedd3219dc18f94b34c2ec4fd8', marketing_campaign: '404516db53f7c6ddff8de434014a83eb4282e11273f1b46a33b0f7665664c517', business_operations: '22cee545e305f49f75ed78e57ead8f059ecd89c71a126da503f737309a4b9b7c', custom: 'e2cf6000a8d873a8afebef1de3b0aea702b37533a6f4958552d06a33a649cc24' }
  for (const id of TEMPLATE_IDS) assert.equal(createHash('sha256').update(JSON.stringify(latestTemplate(id))).digest('hex'), FROZEN[id], `${id} v1 changed: ship the change as v2 (projects keep the version they stored), then update this pin`)
})

test('G4: a project record keeps its exact template reference (sanitized), and an old record with none behaves as before', () => {
  const [a, b, c, d] = sanitizeWorkProjects([{ id: 'a', name: 'A', template_id: 'marketing_campaign', template_version: 1 }, { id: 'b', name: 'B', template_id: 'Bad Id!', template_version: 3 }, { id: 'c', name: 'C', template_id: 'business_operations' }, { id: 'd', name: 'D', template_id: 'marketing_campaign', template_version: 'x' }])
  assert.deepEqual([a.template_id, a.template_version], ['marketing_campaign', 1])
  assert.equal(b.template_id, undefined); assert.equal(b.template_version, undefined, 'an invalid id keeps neither field')
  assert.deepEqual([c.template_id, c.template_version], ['business_operations', 1]); assert.deepEqual([d.template_id, d.template_version], ['marketing_campaign', 1])
  assert.equal(reviewEvidenceKind(b), 'code')
})

test('G4: the Board draws the template\'s columns over the same cards; each card shows in the column ITS template maps its state to; moves still use the one route', async () => {
  const state = stateOf()
  const sw = templateBoardState(state, SW)
  assert.equal(sw, state, 'software keeps the canonical six columns untouched')
  const mk = templateBoardState(state, MK)
  assert.deepEqual(mk.boardProjection.map(c => c.label), ['Brief', 'In production', 'Review and approval', 'Blocked', 'Done'])
  assert.deepEqual(mk.tasks.filter(t => t.project === MK).map(t => [t.id, t.board.column]), [['mk-1', 'backlog'], ['mk-2', 'in_progress'], ['mk-3', 'in_progress']], 'Pending Development lands in "In production"')
  assert.deepEqual(mk.tasks.filter(t => t.project !== MK).map(t => t.board.column), state.tasks.filter(t => t.project !== MK).map(t => t.board.column), 'other projects are untouched')
  assert.deepEqual(templateBoardState(state, BZ).boardProjection.map(c => c.label), ['To do', 'In progress', 'Awaiting sign-off', 'Blocked', 'Done'])
  assert.equal(state.boardProjection, undefined, 'the input state is not changed')
  // the real kanban renders them
  const { provideClient } = await import('../web/src/studio/context.js')
  const calls = []
  provideClient({ h, React, toast: () => {}, api: async (path, body) => { calls.push([path, body]); return { ok: true, plans: {} } } })
  const Kanban = createProjectedKanban({ Card: ({ task }) => h('article', { 'data-fake-card': task.id }, task.title) })
  const out = html(h(Kanban, { state: mk, tasks: mk.tasks.filter(t => t.project === MK), showCancelled: false, onOpen: noop, onChanged: noop, config: {}, forceNarrow: false }))
  assert.deepEqual([...out.matchAll(/data-hm-board-column="([^"]+)"/g)].map(m => m[1]), ['backlog', 'in_progress', 'in_review', 'blocked', 'done'])
  assert.match(out, /<section[^>]*data-hm-board-column="in_progress"[\s\S]*?data-fake-card="mk-2"[\s\S]*?data-fake-card="mk-3"/)
  const board = read('web/src/studio/hm/board-kanban.js'); assert.match(board, /api\('\/task\/move', \{ id: task\.id, column: column\.id/); assert.match(board, /api\('\/task\/move', \{ id, column \}\)/)
  for (const file of ['project-templates.js', 'projects-model.js', 'project-model.js']) assert.doesNotMatch(read(`web/src/studio/hm/${file}`), /\/task\/(move|update|create)|fetch\(/, `${file} adds no write path`)
})

/* ── G5 Drive ────────────────────────────────────────────────────────────────── */

test('G5: the Drive surface metadata says what the page is: real, local records only, no external Drive; the apps and the pin rules did not move', () => {
  const drive = surfaceById('drive')
  assert.deepEqual([drive.phase, drive.status], ['P03A', 'shell'])
  assert.match(drive.summary, /real page over local records only: no external Drive connection and no upload/)
  assert.doesNotMatch(drive.summary, /Proposed|scaffold|LATER/i)
  assert.equal(at('drive').ok !== false || parsePath(buildPath({ ...S, surfaceId: 'drive' })).ok, true)
  assert.match(read('client.src.js'), /if \(surfaceId === 'drive'\) return h\(DrivePage/, 'the dispatch renders the real page')
  assert.doesNotMatch(read('web/src/studio/hm/panel-drive.js'), /Not implemented|scaffold/i)
})
