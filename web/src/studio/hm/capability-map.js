/* CAPABILITY MAP (D23): every ORIGINAL Studio destination and where it lives in HeyMogul today.

   The bundle diet (D22) removed layouts, not pages; the owner's correction (D23) is that no original Studio entry point may go missing without a verified HeyMogul equivalent.
   This module is the record: the 8 original top-level tabs and the 20 original Settings sections, each with the route that opens it (built with buildPath in the DEFAULT_SCOPE style) and
   `via` = where a person clicks to get there:
     rail           the HeyMogul rail (a core destination)
     apps           Apps -> DSH Delivery -> a page button (appsDirectoryModel)
     account        the rail's account menu (the Studio group: Dashboard, Studio Settings; for a Settings section, then the Settings page's own section nav)
     project-board  Projects -> a project -> the Board tab of the Project header (the six product tabs stay exactly the six)
   `alsoVia` lists further controls that open the same page. `mapped: false` + `deferral` would record an intentional, documented gap; the list of those is EMPTY.

   PURE: no React, no window. `capabilityReachability` takes every collaborator as a parameter, so a test can feed it the real models and a mutation can prove it fails. */

import { DEFAULT_SCOPE } from './scope.js'
import { DSH_APP_SLUG, buildPath } from './routes.js'

/** The original Studio top-level tabs, in the original order (client.src.js before the Classic top bar was removed). */
export const CAPABILITY_TAB_IDS = Object.freeze(['dashboard', 'board', 'requirements', 'cases', 'releases', 'projects', 'analytics', 'settings'])
/** The original Settings sections, in the original order (the Settings page's own nav). `host` is the DSH host pane added later, not an original section. */
export const CAPABILITY_SECTION_IDS = Object.freeze(['projects', 'experts', 'teams', 'skills', 'columns', 'github', 'alerts', 'regulated', 'v8registry', 'domains', 'docs', 'health', 'agents', 'testing', 'costs', 'environments', 'board', 'ldap', 'access', 'storage'])
/** The Settings page's nav groups and labels (client.src.js `nav`), so the map reads like the page. */
export const CAPABILITY_SECTION_META = Object.freeze({
  projects: ['Team', 'Projects & Iterations'], experts: ['Team', 'Experts'], teams: ['Team', 'Teams'], skills: ['Team', 'Skill Library'], columns: ['Team', 'Column Owners'],
  github: ['Integrations', 'GitHub'], alerts: ['Integrations', 'Human Alerts'], regulated: ['Integrations', 'Regulated (PHI)'], v8registry: ['Integrations', 'Jobs & Agents'],
  domains: ['Integrations', 'Domains'], docs: ['Integrations', 'Document Destination'], health: ['Integrations', 'Integration Health'],
  agents: ['Operations', 'Auto-dispatch'], testing: ['Operations', 'Test Execution'], costs: ['Operations', 'Cost & Budget'], environments: ['Operations', 'Deployment Environments'], board: ['Operations', 'Board Appearance'],
  ldap: ['Security', 'Unified Sign-in (LDAP)'], access: ['Security', 'Permissions & Audit'], storage: ['Security', 'Data & Backup'],
})
/** Where a person can click. */
export const CAPABILITY_VIA = Object.freeze(['rail', 'apps', 'account', 'project-board'])

const at = (surfaceId, extra = {}) => buildPath({ ...DEFAULT_SCOPE, surfaceId, ...extra })
const appPage = page => at('app-page', { params: { appSlug: DSH_APP_SLUG, page } })

const TAB_ROWS = [
  ['dashboard', 'Dashboard', appPage('dashboard'), 'account', ['apps']],
  ['board', 'Board', at('projects', { query: { view: 'board' } }), 'project-board', []],
  ['requirements', 'Requirements', appPage('requirements'), 'apps', []],
  ['cases', 'Test Cases', appPage('test-cases'), 'apps', []],
  ['releases', 'Releases', appPage('releases'), 'apps', []],
  ['projects', 'Projects', at('projects'), 'rail', []],
  ['analytics', 'Insights', appPage('insights'), 'apps', []],
  ['settings', 'Settings', at('workspace-settings'), 'account', []],
]

const freezeEntry = entry => Object.freeze({ ...entry, alsoVia: Object.freeze([...entry.alsoVia]) })

/** One entry per original destination: 8 tabs then 20 sections. { id, key, kind: 'tab'|'section', label, group, path, via, alsoVia, mapped, deferral }. */
export const CAPABILITY_ENTRIES = Object.freeze([
  ...TAB_ROWS.map(([key, label, path, via, alsoVia]) => freezeEntry({ id: `tab:${key}`, key, kind: 'tab', label, group: 'Studio', path, via, alsoVia, mapped: true, deferral: '' })),
  ...CAPABILITY_SECTION_IDS.map(key => freezeEntry({
    id: `section:${key}`, key, kind: 'section', label: CAPABILITY_SECTION_META[key][1], group: CAPABILITY_SECTION_META[key][0],
    path: at('workspace-settings', { query: { section: key } }), via: 'account', alsoVia: [], mapped: true, deferral: '',
  })),
])

/** The entries that are NOT mapped (intentional, documented deferrals). D23 records none. */
export const capabilityDeferred = (entries = CAPABILITY_ENTRIES) => entries.filter(entry => entry.mapped !== true)

/** Scope-independent identity of a parsed route: surface + params + query, so the same destination in another workspace compares equal. */
export function capabilityKey(route) {
  if (route?.ok !== true) return ''
  const sorted = object => JSON.stringify(Object.entries(object ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))
  return `${route.surfaceId}|${sorted(route.params)}|${sorted(route.query)}`
}

const asPath = value => (typeof value === 'string' ? value : value?.path ?? '')

/**
 * Check every entry against the controls that exist. Inputs (all injectable):
 *   parsePath, legacyTabFor     routes.js (passed in as input.parsePath / input.legacyTabFor)
 *   appsPages                   the Apps directory's page buttons: [{ path }] or [path]
 *   accountPaths                what the account menu rows open: [path | '#hm:' hash]
 *   railItems                   the rail destinations: [{ surface }] (opens that surface's front door) or [{ path }]
 *   projectTabs                 the Project header's tabs: [{ id, path }]
 *   settingsNavIds              the section ids the Settings page's own nav offers
 *   entries                     defaults to CAPABILITY_ENTRIES
 * Returns { ok, gaps: [{ id, reason, detail }], reachable: [{ id, via, path }], deferred: [id] }.
 * An entry is reachable when it is mapped, its path parses, a page renders it (legacyTabFor(route) === its tab; a section also needs the section value) and EVERY control it names (`via` + `alsoVia`) exists.
 */
export function capabilityReachability(input = {}) {
  const { entries = CAPABILITY_ENTRIES, appsPages = [], accountPaths = [], railItems = [], projectTabs = [], settingsNavIds = [] } = input
  const parse = input.parsePath
  const tabFor = input.legacyTabFor
  const gaps = []
  const reachable = []
  const keysOf = paths => new Set(paths.map(asPath).map(path => capabilityKey(parse(path))).filter(key => key !== ''))
  const apps = keysOf(appsPages)
  const account = keysOf(accountPaths)
  const rail = new Set(railItems.map(item => (typeof item?.path === 'string' ? capabilityKey(parse(item.path)) : capabilityKey(parse(buildPath({ ...DEFAULT_SCOPE, surfaceId: item?.surface ?? '' })))) ))
  const board = projectTabs.filter(tab => tab?.id === 'board' && tabFor(parse(asPath(tab))) === 'board')
  const settingsDoor = capabilityKey(parse(at('workspace-settings')))

  for (const entry of entries) {
    const gap = (reason, detail = '') => gaps.push({ id: entry.id, reason, detail })
    if (entry.mapped !== true) { gap('deferred', entry.deferral === '' ? 'no deferral sentence' : entry.deferral); continue }
    const route = parse(entry.path)
    if (route.ok !== true) { gap('path-does-not-parse', `${entry.path}: ${route.reason}`); continue }
    const key = capabilityKey(route)
    const expectedTab = entry.kind === 'tab' ? entry.key : 'settings'
    if (tabFor(route) !== expectedTab) { gap('no-page-renders-it', `the page lookup for ${entry.path} gave "${tabFor(route)}", expected "${expectedTab}"`); continue }
    if (entry.kind === 'section' && route.query.section !== entry.key) { gap('section-not-accepted', `${entry.path} lost its ?section=${entry.key}`); continue }
    let missing = 0
    for (const via of [entry.via, ...entry.alsoVia]) {
      let found = false
      if (via === 'apps') found = apps.has(key)
      else if (via === 'rail') found = rail.has(key)
      else if (via === 'project-board') found = entry.kind === 'tab' && entry.key === 'board' && board.length > 0
      else if (via === 'account') found = entry.kind === 'section' ? account.has(settingsDoor) && settingsNavIds.includes(entry.key) : account.has(key)
      else { gap('unknown-via', via); missing += 1; continue }
      if (!found) { gap('no-control-emits-it', `via "${via}"`); missing += 1 }
    }
    if (missing === 0) reachable.push({ id: entry.id, via: entry.via, path: entry.path })
  }
  return { ok: gaps.length === 0, gaps, reachable, deferred: capabilityDeferred(entries).map(entry => entry.id) }
}
