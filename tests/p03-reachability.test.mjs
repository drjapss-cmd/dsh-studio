// Cartography after the bundle diet (D22): the shell / native / session layouts and the Classic top bar are gone, so prove what is STILL reachable from the rail (and its fallback rows):
// rail item -> host panel (`main` key) -> page renderer; the unified Board; Workspace settings; Apps -> DSH Delivery pages; the account-menu targets; the workbench tabs.
// Static checks over the real sources (the page itself is one factory that only runs in the host).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ACCOUNT_MENU, CORE_RAIL, OVERFLOW_MODULES } from '../web/src/studio/hm/nav.js'
import { FALLBACK_PANEL_ID, NATIVE_PANELS, panelIdForRoute, panelIdForSurface } from '../web/src/studio/hm/native-panels.js'
import { DSH_APP_PAGES, DSH_APP_SLUG, buildPath, legacyTabFor, parsePath, routeForTab } from '../web/src/studio/hm/routes.js'
import { DEFAULT_WORKBENCH_TAB, WORKBENCH_TABS, workbenchParse } from '../web/src/studio/hm/workbench-route.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const page = read('client.src.js')
const main = read('web/src/main.jsx')
const at = tail => parsePath(`/w/${DEFAULT_SCOPE.workspaceId}/l/${DEFAULT_SCOPE.locationId}${tail}`)
/** The page renderer a route lands on, decided exactly as renderHmContent / renderLegacyPage do (source pinned below). */
const rendererOf = route => {
  const surface = route.surfaceId
  const tab = legacyTabFor(route)
  if (surface === 'project') return tab === 'board' ? 'ProjectFrame>Board' : 'ProjectFrame'
  if (surface === 'projects' && tab === 'projects') return 'ProjectsPage'
  if (tab === 'board') return 'ProjectionBar>Board'
  if (tab !== '') return { dashboard: 'DashboardPage', requirements: 'RequirementsPage', cases: 'CasesPage', releases: 'ReleasesPage', analytics: 'AnalyticsPage', settings: 'Settings' }[tab]
  if (surface === 'automation') return 'AutomationPage'
  if (surface === 'apps' || surface === 'app') return 'AppsDirectory'
  if (surface === 'team' || surface === 'team-routing') return 'TeamPage'
  if (surface === 'inbox') return 'CommandPage'
  if (surface === 'drive') return 'DrivePage'
  if (surface === 'knowledge') return 'KnowledgePage'
  return 'SurfaceScaffold'
}

test('rail item -> host panel -> page: every core destination has a `main` key (and a fallback row) with the same id, and its front door renders a page', () => {
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.rail), CORE_RAIL.map(item => item.id))
  const expected = { inbox: 'CommandPage', chat: 'SurfaceScaffold', projects: 'ProjectsPage', processes: 'SurfaceScaffold', team: 'TeamPage', apps: 'AppsDirectory' }
  for (const item of CORE_RAIL) {
    const panelId = panelIdForSurface(item.surface)
    assert.ok(NATIVE_PANELS.some(panel => panel.id === panelId), `${item.id} has a host panel`)
    const route = at(`/${item.surface}`)
    assert.equal(route.ok, true)
    assert.equal(panelIdForRoute(route), panelId)
    assert.equal(rendererOf(route), expected[item.id], `${item.id} front door`)
  }
  // main.jsx registers one `main` key per destination plus the row-less fallback panel; the fallback rows are the same ids
  assert.match(main, /name: 'main', key: 'studio' \}, railPage\(FALLBACK_PANEL_ID, railControl\)/)
  assert.match(main, /for \(const panel of NATIVE_PANELS\) \{\s*const Panel = railPage\(panel\.id, railControl\)\s*disposers\.push\(ctx\.slots\.inject\('main', \(\) => ctx\.slots\.register\(\{ name: 'main', key: panel\.id \}, Panel\)\)\)/)
  assert.equal(FALLBACK_PANEL_ID, 'studio')
})

test('the studio fallback panel serves every surface that has no rail destination: Automation, Sites, Knowledge and Workspace settings', () => {
  for (const surface of ['automation', 'sites', 'knowledge', 'workspace-settings']) {
    assert.equal(panelIdForRoute(at(`/${surface}`)), FALLBACK_PANEL_ID, surface)
  }
  assert.equal(rendererOf(at('/automation')), 'AutomationPage')
  assert.equal(rendererOf(at('/sites')), 'SurfaceScaffold')
  assert.equal(rendererOf(at('/knowledge')), 'KnowledgePage', 'Knowledge is a real page over the canonical library (panel-knowledge.js), no longer a scaffold')
  assert.deepEqual(OVERFLOW_MODULES.map(item => panelIdForSurface(item.surface)), [FALLBACK_PANEL_ID, FALLBACK_PANEL_ID, FALLBACK_PANEL_ID])
})

test('the unified Board still renders through the Classic board page: ?view=board on projects, a project and processes', () => {
  assert.equal(rendererOf(at('/projects?view=board')), 'ProjectionBar>Board')
  assert.equal(rendererOf(at('/processes?view=board')), 'ProjectionBar>Board')
  assert.equal(rendererOf(at('/projects/proj-runtime?view=board&workItem=task-14')), 'ProjectFrame>Board')
  assert.equal(rendererOf(at('/projects/proj-runtime')), 'ProjectFrame')
  assert.equal(legacyTabFor(parsePath(routeForTab('board'))), 'board')
  assert.match(page, /tab === 'board'\s*\? h\('div', \{ className: 'flex min-h-0 flex-1 flex-col', 'data-board-page': '' \},\s*h\(Board, \{ key: [^\n]*state: opts\.state \?\? state, initialProject: opts\.project \?\? boardProject, initialIssue: opts\.issue \|\| boardIssue, rootType: opts\.rootType \?\? '', projection: true,/)
  assert.match(page, /return h\(ProjectFrame, \{[^\n]*\}, tab === 'board' \? renderLegacyPage\('board', \{ rootType, project, state: templateBoardState\(state, hmRoute\.params\.projectId\), issue: [^\n]*\}\) : null\)/)
  assert.match(page, /h\(ProjectionBar, \{ route: hmRoute, navigate: hmNavigate \}\), renderLegacyPage\('board', \{ rootType, project \}\)/)
})

test('Workspace settings and every account-menu target render the Classic Settings page; Personal / Platform / Account land on its host section', () => {
  assert.equal(rendererOf(at('/workspace-settings')), 'Settings')
  for (const row of ACCOUNT_MENU) {
    assert.equal(row.surface, 'workspace-settings', row.id)
    const route = parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: row.surface, query: row.query ?? {} }))
    assert.equal(route.ok, true, row.id)
    assert.equal(rendererOf(route), 'Settings', row.id)
  }
  assert.deepEqual(ACCOUNT_MENU.filter(row => row.query?.section === 'host').map(row => row.id), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings'], 'Workspace Settings is the DSH host\'s workspaces destination; Studio Settings is the STUDIO group row')
  assert.match(page, /h\('div', \{ className: BODY, 'data-settings-page': '' \}, h\(Settings, \{ key: `\$\{hmRoute\.query\.section \?\? ''\}\|\$\{hmRoute\.query\.group \?\? ''\}`, state,/)
  assert.match(page, /initialSection: hmRoute\.surfaceId === 'workspace-settings' && hmRoute\.query\.section \? hmRoute\.query\.section : settingsSection/)
  assert.match(page, /if \(id === 'host'\) return h\(HostCapabilitiesPane/)
})

test('Apps -> DSH Delivery: dashboard, requirements, test-cases, releases and insights each render their Classic page', () => {
  const expected = { dashboard: 'DashboardPage', requirements: 'RequirementsPage', 'test-cases': 'CasesPage', releases: 'ReleasesPage', insights: 'AnalyticsPage' }
  assert.deepEqual(DSH_APP_PAGES.map(entry => entry.page).sort(), Object.keys(expected).sort())
  for (const entry of DSH_APP_PAGES) {
    const route = at(`/apps/${DSH_APP_SLUG}/${entry.page}`)
    assert.equal(rendererOf(route), expected[entry.page], entry.page)
    assert.equal(panelIdForRoute(route), 'hm-apps', `${entry.page} is shown inside the Apps panel`)
  }
  for (const [component, tab] of [['DashboardPage', 'dashboard'], ['RequirementsPage', 'requirements'], ['CasesPage', 'cases'], ['ReleasesPage', 'releases'], ['AnalyticsPage', 'analytics']]) {
    assert.match(page, new RegExp(`tab === '${tab}'\\s*\\? h\\(${component},`), `${component} is rendered for the ${tab} tab`)
  }
})

test('what the diet removed is really unreachable: no route maps to the Classic projects overview or Market page, and no layout flag or stored preference brings back a top bar', () => {
  for (const tab of ['projects', 'market', 'unknown']) {
    const route = parsePath(routeForTab(tab))
    assert.ok(['ProjectsPage', 'AppsDirectory'].includes(rendererOf(route)), `${tab} -> ${rendererOf(route)}`)
  }
  assert.ok(!/ProjectsOverview|function Market\(|data-market-page|data-topbar|data-head-tabs/.test(page))
})

test('workbench: all ten tab kinds are accepted in the address, the right workbench is mounted by the shell on every page, and the page switches it on', () => {
  assert.equal(WORKBENCH_TABS.length, 10)
  assert.ok(WORKBENCH_TABS.includes(DEFAULT_WORKBENCH_TAB))
  for (const tab of WORKBENCH_TABS) {
    const parsed = workbenchParse({ wb: 'open', wbTab: tab })
    assert.equal(parsed.open, true, tab)
    assert.equal(parsed.tab, tab, tab)
  }
  const shell = read('web/src/studio/hm/shell.js')
  assert.equal((shell.match(/wbOn(?: && !mobile)? \? h\(Workbench(?:Toggle|Panel|Pill)\b/g) ?? []).length, 3)
  assert.match(page, /workbench: true,/)
})
