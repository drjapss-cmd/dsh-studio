// HeyMogul shell contracts (P01): demo scope, fixture-derived badges, canonical routes, rail / More / pin preferences, Root Type.
import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_SCOPE, DEMO_WORKSPACES, firstLocationOf, isKnownScope, scopeLabels } from '../web/src/studio/hm/scope.js'
import { CHAT_FIXTURE, IDS, INBOX_FIXTURE, chatUnreadCount, needsYouCount, railBadges } from '../web/src/studio/hm/fixtures.js'
import {
  DSH_APP_PAGES, DSH_APP_SLUG, PHASES, SURFACES, buildPath, cleanQuery, defaultRoute, dshTabFor, legacyTabFor, navigablePaths, parsePath, routeForTab, routeFromHash, toHash, withScope,
} from '../web/src/studio/hm/routes.js'
import {
  ACCOUNT_MENU, CORE_RAIL, OVERFLOW_MODULES, PREF_KEYS, activeRailId, loadPinned, loadShellMode, mobileItems, moreItems, railItems, savePinned, saveShellMode, togglePinned,
} from '../web/src/studio/hm/nav.js'
import { FROZEN_SLICE7_TYPES, ROOT_TYPES, filterByRootType, rootTypeCounts, rootTypeForSurface, rootTypeOf } from '../web/src/studio/hm/root-type.js'

const memoryStorage = (seed = {}) => {
  const map = new Map(Object.entries(seed))
  return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)) }, map }
}
const SCOPE = DEFAULT_SCOPE

/* ── scope ─────────────────────────────────────────────────────────────────── */

test('demo scope: one configuration, fixtures not authorization; a workspace never keeps another workspace\'s location', () => {
  assert.ok(isKnownScope(SCOPE.workspaceId, SCOPE.locationId))
  assert.equal(isKnownScope('ws-heymogul', 'loc-factory-hq'), false, 'location belongs to another workspace')
  assert.equal(isKnownScope('ws-nope', 'loc-qa-sandbox'), false)
  assert.equal(firstLocationOf('ws-factory').id, 'loc-factory-hq')
  assert.equal(firstLocationOf('ws-nope'), undefined)
  assert.deepEqual(scopeLabels('ws-heymogul', 'loc-qa-sandbox'), { known: true, workspace: 'HeyMogul Inc.', location: 'QA Business type Sandbox', badge: 'QA', summary: 'HeyMogul Inc. · QA Business type Sandbox' })
  assert.equal(scopeLabels('x', 'y').known, false)
  assert.ok(DEMO_WORKSPACES.every(workspace => Object.isFrozen(workspace)), 'the configuration is immutable at runtime')
})

/* ── fixtures and badges ───────────────────────────────────────────────────── */

test('badges are derived from the fixtures: only decisions that need you count; activity, tasks and group/project threads do not', () => {
  assert.equal(needsYouCount(), INBOX_FIXTURE.filter(item => item.kind === 'decision' && item.state === 'needs_you').length)
  assert.equal(needsYouCount(), 2)
  assert.equal(chatUnreadCount(), 3, 'direct-thread unread only')
  assert.deepEqual(railBadges(), { inbox: 2, chat: 3 })
  // change the fixtures: the badge follows (nothing is hardcoded)
  assert.equal(needsYouCount([...INBOX_FIXTURE, { id: 'x', kind: 'decision', state: 'needs_you' }]), 3)
  assert.equal(needsYouCount([{ id: 'a', kind: 'activity', state: 'needs_you' }, { id: 't', kind: 'task', state: 'needs_you' }]), 0, 'activity / tasks never increment the decision count')
  assert.equal(chatUnreadCount([{ kind: 'group', unread: 9 }, { kind: 'project', unread: 4 }, { kind: 'direct', unread: 1 }, { kind: 'direct', unread: -5 }]), 1)
  assert.equal(IDS.run, 'run-1042')
  assert.equal(IDS.task, 'task-14')
  assert.deepEqual(IDS.builders, ['builder-one@3', 'builder-two@2', 'builder-three@1'])
  assert.ok(CHAT_FIXTURE.some(thread => thread.id === IDS.project && thread.kind === 'project'), 'pinned project thread uses the shared project id')
})

/* ── routes ────────────────────────────────────────────────────────────────── */

const P = (path) => `/w/${SCOPE.workspaceId}/l/${SCOPE.locationId}${path}`

test('canonical routes (spec §5) parse and round-trip', () => {
  const cases = [
    ['/inbox', 'inbox'], ['/inbox?item=ai-req-7', 'inbox'], ['/chat', 'chat'], ['/chat?mode=roster', 'chat'],
    ['/chat/group/t-runtime-handoff?run=run-1042', 'chat-group'],
    ['/processes', 'processes'], ['/processes?tab=routines', 'processes'], ['/processes?view=executions&run=run-1042', 'processes'], ['/processes?view=release&run=run-1042', 'processes'],
    ['/projects', 'projects'], ['/projects/proj-runtime?view=board&workItem=task-14', 'project'],
    ['/team', 'team'], ['/team/routing?project=proj-runtime&workItem=task-14', 'team-routing'],
    ['/apps', 'apps'], ['/apps/dsh-delivery', 'app'], ['/apps/dsh-delivery/requirements', 'app-page'],
    ['/sites', 'sites'], ['/knowledge', 'knowledge'], ['/workspace-settings', 'workspace-settings'],
  ]
  for (const [tail, surfaceId] of cases) {
    const route = parsePath(P(tail))
    assert.equal(route.ok, true, tail)
    assert.equal(route.surfaceId, surfaceId, tail)
    assert.equal(route.path, P(tail), `round trip ${tail}`)
    assert.deepEqual(parsePath(toHash(route.path)).path, route.path, `via #hm: ${tail}`)
  }
  assert.equal(parsePath(P('/projects/proj-runtime?view=board&workItem=task-14')).params.projectId, 'proj-runtime')
})

test('routes: Projects and Processes are distinct destinations; Routines is a Processes tab, never its own surface or rail item', () => {
  assert.notEqual(parsePath(P('/projects')).surface.rail, parsePath(P('/processes')).surface.rail)
  assert.ok(!SURFACES.some(surface => /routine/i.test(surface.id) || surface.segments.includes('routines')), 'no top-level Routines surface')
  assert.equal(parsePath(P('/processes?tab=routines')).query.tab, 'routines')
  assert.equal(parsePath(P('/routines')).reason, 'unknown_route')
  assert.ok(!CORE_RAIL.some(item => /routine/i.test(item.id)) && !OVERFLOW_MODULES.some(item => /routine/i.test(item.id)))
})

test('routes treat input as untrusted: strict ids, allow-listed query keys, enumerations, unknown scope vs unknown route', () => {
  assert.equal(parsePath('').reason, 'empty')
  assert.equal(parsePath('/inbox').reason, 'malformed')
  assert.equal(parsePath('/w/ws-heymogul/l/loc-qa-sandbox').reason, 'malformed')
  assert.equal(parsePath('/w/ws-nope/l/loc-qa-sandbox/inbox').reason, 'unknown_scope')
  assert.equal(parsePath('/w/ws-heymogul/l/loc-factory-hq/inbox').reason, 'unknown_scope')
  assert.equal(parsePath(P('/nope')).reason, 'unknown_route')
  assert.equal(parsePath(P('/projects/../etc')).reason, 'unknown_route')
  assert.equal(parsePath(P('/projects/a b')).reason, 'unknown_route')
  assert.equal(parsePath(`/w/ws-heymogul/l/loc-qa-sandbox/inbox\n`).ok, true, 'surrounding whitespace is trimmed')
  assert.equal(parsePath(P('/inbox\u0007')).reason, 'malformed')
  assert.equal(parsePath(P('\\inbox')).reason, 'malformed')
  assert.equal(parsePath('x'.repeat(700)).reason, 'malformed')
  const dirty = parsePath(P('/processes?tab=<script>&view=executions&run=run-1042&bogus=1&run=other'))
  assert.deepEqual(dirty.query, { view: 'executions', run: 'run-1042' }, 'bad enum dropped, unknown key dropped, first duplicate wins')
  assert.deepEqual(cleanQuery('inbox', { item: '../x', tab: 'needs-you' }), { tab: 'needs-you' }, 'ids in query are validated')
  assert.deepEqual(cleanQuery('nope', { a: 1 }), {})
  assert.throws(() => buildPath({ ...SCOPE, surfaceId: 'project', params: {} }), /needs a valid projectId/)
  assert.throws(() => buildPath({ ...SCOPE, surfaceId: 'nope' }), /unknown surface/)
  assert.throws(() => buildPath({ workspaceId: 'a/b', locationId: SCOPE.locationId, surfaceId: 'inbox' }), /invalid workspace/)
})

test('hash handling: a missing, foreign or invalid hash falls back to the default route and says why (never throws, never loops)', () => {
  assert.equal(defaultRoute().surfaceId, 'inbox')
  assert.equal(routeFromHash('').fallback, 'no_hash')
  assert.equal(routeFromHash('#/some/host/route').fallback, 'no_hash', 'a host route is not ours')
  const bad = routeFromHash('#hm:/w/ws-nope/l/x/inbox')
  assert.equal(bad.fallback, 'unknown_scope')
  assert.equal(bad.ok, true, 'the fallback route itself is valid')
  assert.equal(routeFromHash(toHash(P('/team'))).surfaceId, 'team')
  assert.equal(routeFromHash(toHash(P('/team'))).fallback, undefined)
})

test('switching scope keeps the surface and its parameters', () => {
  const route = parsePath(P('/projects/proj-runtime?view=board&workItem=task-14'))
  const next = withScope(route, 'ws-factory', firstLocationOf('ws-factory').id)
  assert.equal(next, '/w/ws-factory/l/loc-factory-hq/projects/proj-runtime?view=board&workItem=task-14')
  assert.equal(parsePath(next).ok, true)
})

test('every surface names an implementing phase; scaffolds are labelled, shell / existing surfaces are not', () => {
  for (const surface of SURFACES) {
    assert.ok(PHASES[surface.phase] !== undefined, `${surface.id} has a known phase`)
    assert.ok(['shell', 'existing-dsh', 'scaffold'].includes(surface.status), surface.id)
    assert.ok(surface.title !== '' && surface.summary !== '')
  }
  assert.equal(SURFACES.find(surface => surface.id === 'inbox').phase, 'P04')
  // Owner rename 2026-12-13: the destination is titled Command; the surface id, the rail id and the URL segment do NOT change (URL stability).
  assert.equal(SURFACES.find(surface => surface.id === 'inbox').title, 'Command')
  assert.deepEqual(SURFACES.find(surface => surface.id === 'inbox').segments, ['inbox'])
  assert.equal(navigablePaths().inbox, '/w/ws-heymogul/l/loc-qa-sandbox/inbox', 'the Command destination keeps the /inbox address')
  assert.equal(SURFACES.find(surface => surface.id === 'processes').phase, 'P05')
  assert.equal(SURFACES.find(surface => surface.id === 'project').phase, 'P03')
  assert.ok(Object.keys(navigablePaths()).every(key => parsePath(navigablePaths()[key]).ok), 'every rail / More / account path is a valid route')
})

test('existing DSH pages stay reachable under Apps → DSH Delivery (no entry point is lost)', () => {
  assert.deepEqual(DSH_APP_PAGES.map(entry => entry.tab).sort(), ['analytics', 'cases', 'dashboard', 'releases', 'requirements'])
  for (const entry of DSH_APP_PAGES) {
    const route = parsePath(P(`/apps/${DSH_APP_SLUG}/${entry.page}`))
    assert.equal(dshTabFor(route), entry.tab)
  }
  assert.equal(dshTabFor(parsePath(P('/apps/dsh-delivery/nope'))), '', 'an unknown page opens nothing')
  assert.equal(dshTabFor(parsePath(P('/apps/other/requirements'))), '')
})

/* ── navigation ────────────────────────────────────────────────────────────── */

test('rail: Command, Chat, Projects, Processes, Team, Apps, then More; Projects and Processes are separate and never in More', () => {
  assert.deepEqual(railItems().map(item => item.id), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps'])
  assert.deepEqual(OVERFLOW_MODULES.map(item => item.id), ['sites', 'knowledge', 'automation'], 'Automation (DSH) is its own pinnable More module, separate from Processes → Routines')
  assert.ok(!moreItems().some(item => ['projects', 'processes', 'inbox', 'chat', 'team', 'apps'].includes(item.id)))
  assert.deepEqual(railItems().map(item => item.badge), [2, 3, 0, 0, 0, 0], 'only Command and Chat carry fixture-derived badges')
  assert.deepEqual(railItems({ badges: { inbox: 9, chat: 0 } }).map(item => item.badge).slice(0, 2), [9, 0])
  assert.equal(CORE_RAIL.every(item => parsePath(P(`/${item.surface}`)).ok), true, 'each rail item opens a real route')
})

test('pin to rail: Sites / Knowledge only, stable order, local preferences only, tolerant of bad storage', () => {
  assert.deepEqual(togglePinned([], 'knowledge'), ['knowledge'])
  assert.deepEqual(togglePinned(['knowledge'], 'sites'), ['sites', 'knowledge'], 'rail order follows the More menu, not pin order')
  assert.deepEqual(togglePinned(['sites', 'knowledge'], 'sites'), ['knowledge'])
  assert.deepEqual(togglePinned(['sites'], 'projects'), ['sites'], 'a core destination cannot be pinned or unpinned')
  assert.deepEqual(togglePinned(['sites'], 'processes'), ['sites'])
  assert.deepEqual(railItems({ pinned: ['knowledge'] }).map(item => item.id), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'knowledge'])
  assert.equal(railItems({ pinned: ['knowledge'] }).at(-1).kind, 'pinned')
  assert.deepEqual(moreItems({ pinned: ['sites'] }).map(item => [item.id, item.pinned]), [['sites', true], ['knowledge', false], ['automation', false]])
  const storage = memoryStorage()
  assert.equal(savePinned(storage, ['knowledge', 'projects', 'knowledge']), true)
  assert.equal(storage.map.get(PREF_KEYS.pinned), '["knowledge"]', 'unknown and duplicate ids are not stored')
  assert.deepEqual(loadPinned(storage), ['knowledge'])
  assert.deepEqual(loadPinned(memoryStorage({ [PREF_KEYS.pinned]: '{not json' })), [])
  assert.deepEqual(loadPinned(memoryStorage({ [PREF_KEYS.pinned]: '["sites","evil"]' })), ['sites'])
  assert.deepEqual(loadPinned(null), [])
  assert.equal(savePinned({ setItem() { throw new Error('quota') } }, ['sites']), false, 'private mode / quota: report, do not throw')
})

test('active rail highlight: a pinned module lights its own button, an unpinned overflow module lights More', () => {
  assert.equal(activeRailId('projects'), 'projects')
  assert.equal(activeRailId('knowledge', []), 'more')
  assert.equal(activeRailId('knowledge', ['knowledge']), 'knowledge')
  assert.equal(activeRailId(''), '', 'workspace settings highlights nothing')
})

test('mobile navigation keeps every core destination (nothing is dropped at 390 px) and More holds the overflow', () => {
  assert.deepEqual(mobileItems().map(item => item.id), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps'])
  assert.equal(mobileItems().length + 1, 7, 'six destinations plus More fit 390 px at 44 px targets (7 × 44 = 308)')
})

test('account menu: every entry declares a local result or an explicit disabled reason', () => {
  for (const entry of ACCOUNT_MENU) {
    assert.ok(['navigate', 'disabled'].includes(entry.result), entry.id)
    if (entry.result === 'disabled') assert.ok(entry.reason.length > 10, `${entry.id} explains why it is disabled`)
    if (entry.result === 'navigate') assert.ok(parsePath(buildPath({ ...SCOPE, surfaceId: entry.surface, query: entry.query ?? {} })).ok, entry.id)
  }
  // The prototype's Personal / Platform / Account Settings used to be disabled placeholders: they must now open a real destination.
  assert.deepEqual(ACCOUNT_MENU.filter(entry => entry.result === 'disabled').map(entry => entry.id), [], 'no account row is a dead placeholder')
  assert.deepEqual(ACCOUNT_MENU.map(entry => entry.label), ['Personal Settings', 'Platform Admin', 'Account Settings', 'Workspace Settings'], 'the HeyMogul menu entries are all kept')
  assert.equal(parsePath(buildPath({ ...SCOPE, surfaceId: 'workspace-settings', query: { section: 'host', group: 'plugins' } })).query.group, 'plugins')
})

test('shell mode preference defaults to HeyMogul and tolerates junk', () => {
  assert.equal(loadShellMode(memoryStorage()), 'heymogul')
  assert.equal(loadShellMode(memoryStorage({ [PREF_KEYS.shell]: '"classic"' })), 'classic')
  assert.equal(loadShellMode(memoryStorage({ [PREF_KEYS.shell]: '"weird"' })), 'heymogul')
  assert.equal(saveShellMode(memoryStorage(), 'weird'), false)
  assert.equal(saveShellMode(memoryStorage(), 'classic'), true)
})

/* ── root type ─────────────────────────────────────────────────────────────── */

test('Root Type: one Board, three projections (projects, processes, campaigns); Slice-7 vocabulary is not offered; unknown cards default to pm_project', () => {
  assert.deepEqual(ROOT_TYPES.map(entry => entry.id), ['pm_project', 'process', 'campaign'])
  // campaign is a projection of the SAME Board: it has no sidebar destination of its own and is never presented as a project
  assert.equal(ROOT_TYPES.find(entry => entry.id === 'campaign').surface, '')
  assert.equal(rootTypeForSurface(''), '', 'an empty surface never resolves to the campaign projection')
  for (const frozen of FROZEN_SLICE7_TYPES) assert.ok(!ROOT_TYPES.some(entry => entry.id === frozen), `${frozen} stays frozen`)
  const tasks = [{ id: 'a' }, { id: 'b', rootType: 'process' }, { id: 'c', v8: { root_type: 'process' } }, { id: 'd', rootType: 'process_run' }, { id: 'e', v8: { root_type: 'pm_project' } }]
  assert.deepEqual(tasks.map(rootTypeOf), ['pm_project', 'process', 'process', 'pm_project', 'pm_project'], 'a frozen or unknown value is not honoured')
  assert.deepEqual(filterByRootType(tasks, 'process').map(task => task.id), ['b', 'c'])
  assert.deepEqual(filterByRootType(tasks, 'pm_project').map(task => task.id), ['a', 'd', 'e'])
  assert.equal(filterByRootType(tasks, ''), tasks)
  assert.equal(filterByRootType(tasks, 'all'), tasks)
  assert.deepEqual(filterByRootType(tasks, 'process_run'), [], 'an unknown root type shows nothing, not everything')
  assert.deepEqual(rootTypeCounts(tasks), { all: 5, pm_project: 3, process: 2, campaign: 0 })
  const withCampaign = [...tasks, { id: 'f', rootType: 'campaign' }, { id: 'g', rootType: 'campaign' }]
  assert.deepEqual(filterByRootType(withCampaign, 'campaign').map(task => task.id), ['f', 'g'], 'campaign cards are their own projection')
  assert.ok(!filterByRootType(withCampaign, 'pm_project').some(task => task.rootType === 'campaign'), 'and never appear as Project cards')
  assert.deepEqual(rootTypeCounts(withCampaign), { all: 7, pm_project: 3, process: 2, campaign: 2 })
  assert.equal(rootTypeForSurface('projects'), 'pm_project')
  assert.equal(rootTypeForSurface('processes'), 'process')
  assert.equal(rootTypeForSurface('inbox'), '')
  assert.deepEqual(filterByRootType([{ id: 'x' }], 'process'), [], 'with no explicit root type the Processes projection is honestly empty')
})

/* ── bridge to the existing DSH pages ──────────────────────────────────────── */

test('every existing DSH tab has a route, and that route maps back to the same tab (no entry point is lost or aliased)', () => {
  const tabs = ['dashboard', 'board', 'requirements', 'cases', 'releases', 'projects', 'analytics', 'settings']
  for (const tab of tabs) {
    const path = routeForTab(tab)
    const route = parsePath(path)
    assert.equal(route.ok, true, `${tab} -> ${path}`)
    assert.equal(legacyTabFor(route), tab, `${tab} round-trips through ${path}`)
  }
  assert.equal(parsePath(routeForTab('board')).surfaceId, 'projects', 'the unified Board opens under Projects')
  assert.equal(parsePath(routeForTab('market')).surfaceId, 'apps', 'an unknown tab falls back to the Apps directory')
  assert.equal(routeForTab('requirements', { workspaceId: 'ws-factory', locationId: 'loc-factory-hq' }), '/w/ws-factory/l/loc-factory-hq/apps/dsh-delivery/requirements')
})

test('legacyTabFor: HeyMogul surfaces and scaffolds render no legacy page; the Board is the same page whichever destination opens it', () => {
  const tab = tail => legacyTabFor(parsePath(`/w/${SCOPE.workspaceId}/l/${SCOPE.locationId}${tail}`))
  for (const tail of ['/inbox', '/chat', '/processes', '/processes?tab=routines', '/team', '/apps', '/apps/dsh-delivery', '/sites', '/knowledge', '/projects/proj-runtime']) assert.equal(tab(tail), '', tail)
  assert.equal(tab('/projects'), 'projects')
  assert.equal(tab('/projects?view=board'), 'board')
  assert.equal(tab('/projects/proj-runtime?view=board&workItem=task-14'), 'board')
  assert.equal(tab('/processes?view=board'), 'board', 'Processes opens the SAME Board page (filtered), not a second one')
  assert.equal(tab('/workspace-settings'), 'settings')
  assert.equal(tab('/apps/dsh-delivery/requirements'), 'requirements')
  assert.equal(legacyTabFor({ ok: false }), '')
  assert.equal(legacyTabFor(undefined), '')
})

/* ── project frame / projection bar models ─────────────────────────────────── */

import { projectFrameModel, projectionBarModel } from '../web/src/studio/hm/project-model.js'

test('project frame: spec §5 tabs, only Board is real in P01, a fixture project id is flagged rather than faked', () => {
  const route = parsePath(P('/projects/proj-runtime?view=board&workItem=task-14'))
  const model = projectFrameModel(route, { projects: [] })
  assert.deepEqual(model.tabs.map(tab => tab.label), ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions'])
  assert.deepEqual(model.tabs.filter(tab => tab.implemented).map(tab => tab.id), ['board'])
  assert.equal(model.tabs.find(tab => tab.active).id, 'board')
  assert.equal(model.known, false)
  assert.match(model.note, /not a DSH work project, so the Board shows every card/)
  assert.deepEqual(model.hierarchy.map(item => item.id), ['epic-slice-1', 'story-typed-handoffs', 'task-14'])
  assert.ok(model.tabs.every(tab => parsePath(tab.path).ok), 'every tab is a valid route')
  assert.ok(model.tabs.every(tab => parsePath(tab.path).query.workItem === 'task-14'), 'the selected work item survives tab changes')
  const real = projectFrameModel(parsePath(P('/projects/order-center?view=board')), { projects: [{ id: 'order-center', name: 'Order Center' }] })
  assert.equal(real.known, true)
  assert.equal(real.name, 'Order Center')
  assert.equal(real.note, '')
  const overview = projectFrameModel(parsePath(P('/projects/proj-runtime')), { projects: [] })
  assert.equal(overview.view, 'overview')
  assert.match(overview.scaffoldNotice, /^Planned for P03 — Projects, Board and card detail\. Not implemented in this build\.$/)
})

test('projection bar: Projects and Processes are two filtered projections of the SAME Board and point at each other', () => {
  const projects = projectionBarModel(parsePath(P('/projects?view=board')))
  const processes = projectionBarModel(parsePath(P('/processes?view=board')))
  assert.equal(projects.rootType, 'pm_project')
  assert.equal(processes.rootType, 'process')
  assert.equal(projects.otherPath, P('/processes?view=board'))
  assert.equal(processes.otherPath, P('/projects?view=board'))
  assert.equal(processes.backPath, P('/processes'))
  assert.equal(projects.backPath, P('/projects'))
  assert.match(projects.note, /not separate boards/)
})
