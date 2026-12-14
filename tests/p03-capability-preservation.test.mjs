// Capability preservation (D23): the bundle diet (D22) removed layouts, never pages. Every ORIGINAL Studio destination (the 8 top-level tabs and the 20 Settings sections)
// must be mapped to a HeyMogul route, that route must parse and be rendered by the page dispatch, and a real CONTROL must emit it (rail item, Apps -> DSH Delivery page button,
// account-menu row, the Project header's Board tab, the Settings page's own section nav). Missing Dashboard / Settings access is a P03 acceptance gap, not an approved scope reduction.
// Static + pure checks over the real models and sources (the page itself is one factory that only runs in the host).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CAPABILITY_ENTRIES, CAPABILITY_SECTION_IDS, CAPABILITY_SECTION_META, CAPABILITY_TAB_IDS, CAPABILITY_VIA, capabilityDeferred, capabilityReachability,
} from '../web/src/studio/hm/capability-map.js'
import { CORE_RAIL } from '../web/src/studio/hm/nav.js'
import { NATIVE_PANELS } from '../web/src/studio/hm/native-panels.js'
import { PROJECT_TAB_LABELS, projectFrameModel } from '../web/src/studio/hm/project-model.js'
import { RAIL_ACCOUNT_STUDIO, railAccountModel } from '../web/src/studio/hm/rail-account.js'
import { railGlyphKeys } from '../web/src/studio/hm/rail-icons.js'
import { PROJECT_VIEWS, SETTINGS_SECTIONS, buildPath, legacyTabFor, parsePath } from '../web/src/studio/hm/routes.js'
import { appsDirectoryModel } from '../web/src/studio/hm/scaffold-model.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const page = read('client.src.js')
const HASH = `#hm:${buildPath({ ...DEFAULT_SCOPE, surfaceId: 'inbox' })}`

/** The real controls, taken from the real models. */
const controls = (overrides = {}) => {
  const account = railAccountModel({ published: null, hash: HASH })
  const projectRoute = parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: 'project', params: { projectId: 'proj-runtime' } }))
  return {
    parsePath, legacyTabFor,
    appsPages: appsDirectoryModel(DEFAULT_SCOPE).cards.flatMap(card => card.pages),
    accountPaths: account.rows.filter(row => row.kind === 'navigate').map(row => row.path),
    railItems: NATIVE_PANELS,
    projectTabs: projectFrameModel(projectRoute, { projects: [] }).tabs,
    settingsNavIds: [...page.matchAll(/\{ id: '([a-z0-9]+)', label: '[^']+'(?:, count:[^\n]*)? \},?\n/g)].map(match => match[1]).filter(id => SETTINGS_SECTIONS.includes(id)),
    ...overrides,
  }
}

test('the map holds exactly the original destinations: 8 tabs and 20 Settings sections, in order, each fully described', () => {
  assert.deepEqual(CAPABILITY_TAB_IDS, ['dashboard', 'board', 'requirements', 'cases', 'releases', 'projects', 'analytics', 'settings'])
  assert.deepEqual(CAPABILITY_SECTION_IDS, ['projects', 'experts', 'teams', 'skills', 'columns', 'github', 'alerts', 'regulated', 'v8registry', 'domains', 'docs', 'health', 'agents', 'testing', 'costs', 'environments', 'board', 'ldap', 'access', 'storage'])
  assert.deepEqual(CAPABILITY_ENTRIES.map(entry => entry.id), [...CAPABILITY_TAB_IDS.map(id => `tab:${id}`), ...CAPABILITY_SECTION_IDS.map(id => `section:${id}`)])
  assert.equal(CAPABILITY_ENTRIES.length, 28)
  assert.equal(new Set(CAPABILITY_ENTRIES.map(entry => entry.id)).size, 28)
  for (const entry of CAPABILITY_ENTRIES) {
    assert.ok(['tab', 'section'].includes(entry.kind), entry.id)
    assert.ok(entry.label.length > 2 && entry.group.length > 2, entry.id)
    assert.ok(CAPABILITY_VIA.includes(entry.via), `${entry.id} via ${entry.via}`)
    for (const via of entry.alsoVia) assert.ok(CAPABILITY_VIA.includes(via), `${entry.id} alsoVia ${via}`)
    assert.equal(entry.mapped, true, `${entry.id} is mapped`)
    assert.equal(entry.deferral, '', `${entry.id} has no deferral`)
    assert.ok(entry.path.startsWith(`/w/${DEFAULT_SCOPE.workspaceId}/l/${DEFAULT_SCOPE.locationId}/`), `${entry.id} path is in the default scope`)
  }
  assert.deepEqual(Object.keys(CAPABILITY_SECTION_META), CAPABILITY_SECTION_IDS)
  assert.ok(Object.isFrozen(CAPABILITY_ENTRIES))
})

test('the deferred list is EMPTY: nothing the original Studio offered is a documented reduction', () => {
  assert.deepEqual(capabilityDeferred(), [])
  assert.deepEqual(capabilityReachability(controls()).deferred, [])
})

test('every original destination is mapped, its path parses, the page dispatch renders it, and a control emits it', () => {
  const result = capabilityReachability(controls())
  assert.deepEqual(result.gaps, [])
  assert.equal(result.ok, true)
  assert.equal(result.reachable.length, 28)
  for (const entry of CAPABILITY_ENTRIES) {
    const route = parsePath(entry.path)
    assert.equal(route.ok, true, `${entry.id} parses`)
    assert.equal(legacyTabFor(route), entry.kind === 'tab' ? entry.key : 'settings', `${entry.id} is rendered by the legacy page of the same name`)
    if (entry.kind === 'section') {
      assert.equal(route.surfaceId, 'workspace-settings', entry.id)
      assert.equal(route.query.section, entry.key, `${entry.id} keeps its ?section=`)
      assert.ok(SETTINGS_SECTIONS.includes(entry.key), `${entry.id} is an accepted section id`)
    }
  }
})

test('the control per destination: tabs through Apps / rail / account menu / Project Board, every section through the account menu then the Settings page\'s own nav', () => {
  const real = controls()
  const via = Object.fromEntries(capabilityReachability(real).reachable.map(entry => [entry.id, entry.via]))
  assert.deepEqual(Object.fromEntries(CAPABILITY_TAB_IDS.map(id => [id, via[`tab:${id}`]])), { dashboard: 'account', board: 'project-board', requirements: 'apps', cases: 'apps', releases: 'apps', projects: 'rail', analytics: 'apps', settings: 'account' })
  for (const id of CAPABILITY_SECTION_IDS) assert.equal(via[`section:${id}`], 'account', id)
  // the Apps controls are the DSH Delivery page buttons
  assert.deepEqual(real.appsPages.map(entry => parsePath(entry.path).params.page), ['dashboard', 'requirements', 'test-cases', 'releases', 'insights'])
  // the rail control for Projects is a core destination with a host panel
  assert.ok(CORE_RAIL.some(item => item.surface === 'projects') && NATIVE_PANELS.some(panel => panel.surface === 'projects'))
  // the Settings page's own nav offers all 20 sections, in order (client.src.js)
  assert.deepEqual(real.settingsNavIds.filter(id => id !== 'host'), CAPABILITY_SECTION_IDS)
  assert.match(page, /data-settings-nav-item': item\.id,\s*onClick: \(\) => pickSection\(item\.id\)/)
})

test('the page dispatch (renderHmContent) renders the page behind every tab', () => {
  for (const [component, tab] of [['DashboardPage', 'dashboard'], ['RequirementsPage', 'requirements'], ['CasesPage', 'cases'], ['ReleasesPage', 'releases'], ['AnalyticsPage', 'analytics']]) {
    assert.match(page, new RegExp(`tab === '${tab}'\\s*\\? h\\(${component},`), `${component} is rendered for the ${tab} tab`)
  }
  assert.match(page, /if \(surfaceId === 'projects' && tab === 'projects'\) \{\s*return h\(ProjectsPage,/)
  assert.match(page, /if \(tab === 'board'\) \{\s*return h\(React\.Fragment, null, h\(ProjectionBar,/)
  assert.match(page, /h\(Settings, \{ key: `\$\{hmRoute\.query\.section/)
  assert.match(page, /initialSection: hmRoute\.surfaceId === 'workspace-settings' && hmRoute\.query\.section \? hmRoute\.query\.section : settingsSection/)
})

test('the account menu has a Studio group (Dashboard, Studio Settings) above More modules, as ordinary navigate rows', () => {
  const model = railAccountModel({ published: null, hash: HASH })
  assert.deepEqual(model.sections.map(section => section.id), ['persona', 'settings', 'studio', 'modules', 'help', 'footer'])
  const studio = model.sections.find(section => section.id === 'studio')
  assert.equal(studio.label, 'Studio')
  assert.deepEqual(studio.rows.map(row => [row.id, row.key, row.label, row.kind, row.disabled, row.surface, row.path]), [
    ['studio:dashboard', 'dashboard', 'Dashboard', 'navigate', false, 'app-page', '#hm:/w/ws-heymogul/l/loc-qa-sandbox/apps/dsh-delivery/dashboard'],
    ['studio:studio-settings', 'studio-settings', 'Studio Settings', 'navigate', false, 'workspace-settings', '#hm:/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings'],
  ])
  assert.deepEqual(RAIL_ACCOUNT_STUDIO.map(row => row.id), ['dashboard', 'studio-settings'])
  const order = model.rows.map(row => row.id)
  assert.ok(order.indexOf('settings:workspace-settings') < order.indexOf('studio:dashboard') && order.indexOf('studio:studio-settings') < order.indexOf('module:sites'), 'keyboard order = visual order')
  for (const row of studio.rows) {
    assert.ok(row.hint.length > 5 && railGlyphKeys().includes(row.iconKey), `${row.id} has a hint and a real icon`)
    assert.equal(parsePath(row.path).ok, true, row.id)
  }
  // the rows follow the scope the person is in
  const other = railAccountModel({ hash: '#hm:/w/ws-factory/l/loc-factory-hq/team' })
  assert.equal(other.rows.find(row => row.id === 'studio:dashboard').path, '#hm:/w/ws-factory/l/loc-factory-hq/apps/dsh-delivery/dashboard')
  assert.equal(other.rows.find(row => row.id === 'studio:studio-settings').path, '#hm:/w/ws-factory/l/loc-factory-hq/workspace-settings')
})

test('the Project header keeps exactly its six product tabs: no platform function was moved into Board or the header', () => {
  assert.deepEqual(PROJECT_VIEWS, ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
  assert.deepEqual(Object.values(PROJECT_TAB_LABELS), ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions'])
  const route = parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: 'project', params: { projectId: 'proj-runtime' } }))
  assert.deepEqual(projectFrameModel(route, { projects: [] }).tabs.map(tab => tab.label), ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions'])
  assert.deepEqual(PROJECT_VIEWS.filter(view => ['dashboard', 'settings', 'requirements', 'releases', 'cases', 'analytics'].includes(view)), [])
})

test('the checker has teeth: remove a control or a page and it names the gap', () => {
  const real = controls()
  const without = predicate => capabilityReachability(controls({ accountPaths: real.accountPaths.filter(path => !predicate(parsePath(path))) }))
  const noDashboardRow = without(route => route.params?.page === 'dashboard' && route.surfaceId === 'app-page')
  assert.ok(noDashboardRow.gaps.some(gap => gap.id === 'tab:dashboard' && gap.reason === 'no-control-emits-it'), 'without the account row Dashboard is a gap even though Apps still has it')
  const noSettingsRow = without(route => route.surfaceId === 'workspace-settings')
  assert.deepEqual(noSettingsRow.gaps.filter(gap => gap.reason === 'no-control-emits-it').map(gap => gap.id).sort(), ['tab:settings', ...CAPABILITY_SECTION_IDS.map(id => `section:${id}`)].sort(), 'without the Studio Settings door the Settings tab and all 20 sections are gaps')
  assert.ok(capabilityReachability(controls({ appsPages: [] })).gaps.some(gap => gap.id === 'tab:requirements'))
  assert.ok(capabilityReachability(controls({ railItems: [] })).gaps.some(gap => gap.id === 'tab:projects'))
  assert.ok(capabilityReachability(controls({ projectTabs: real.projectTabs.filter(tab => tab.id !== 'board') })).gaps.some(gap => gap.id === 'tab:board'))
  assert.ok(capabilityReachability(controls({ settingsNavIds: real.settingsNavIds.filter(id => id !== 'storage') })).gaps.some(gap => gap.id === 'section:storage'))
  assert.ok(capabilityReachability(controls({ legacyTabFor: () => '' })).gaps.some(gap => gap.reason === 'no-page-renders-it'))
  assert.ok(capabilityReachability(controls({ parsePath: () => ({ ok: false, reason: 'x' }) })).gaps.some(gap => gap.reason === 'path-does-not-parse'))
  const deferred = [{ ...CAPABILITY_ENTRIES[0], mapped: false, deferral: 'later' }]
  assert.deepEqual(capabilityReachability({ ...real, entries: deferred }).deferred, ['tab:dashboard'])
  assert.equal(capabilityReachability({ ...real, entries: deferred }).ok, false)
})
