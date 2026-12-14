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

/* ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
   HOST ENTRY POINTS AND PHONE WIDTH (independent review + Kimi closeout gaps, 2026-12-14).

   The 28-destination map above is NOT the whole preservation contract, and it was checked at DESKTOP width only: the phone account menu had lost destinations the desktop one had, and the check passed.
   This second map records the DSH account / workspace / platform / integration / plugin / permission / delivery ENTRY POINTS and the More overflow modules, per WIDTH:
     desktop   the rail (64px, host sidebar beside it)         -> controls: the rail's account menu, the rail's More menu
     phone     the fixed bottom bar and the phone header       -> controls: the bar's six items + its More menu, the header avatar's account menu (shell.js nativeAccount)
   An entry is a gap when its control is missing at a width it claims (`desktop` / `phone` hold the control id or '' = "not at this width", with a `phoneNote` saying where it lives instead).
   PURE, injectable like capabilityReachability: tests feed it the real models and mutations. */

/** The groups the Kimi closeout named. */
export const HOST_ENTRY_GROUPS = Object.freeze(['account', 'workspace', 'platform', 'integration', 'plugin', 'permission', 'delivery', 'overflow'])

/**
 * Control ids: `account:<row id>` a row of the rail account menu (railAccountModel), `more:<row id>` a row of the rail / bar More menu (railMoreModel), `bar:<rail id>` an item of the phone bar,
 * `phone-account:<row id>` a row of the phone header's account menu (accountMenuModel + the More modules), `studio:<capability entry id>` one of the 28 destinations (reached through the Settings page).
 * `phoneNote` says where an entry lives on a phone when it is not a control of the phone bar / header menu.
 */
export const HOST_ENTRY_POINTS = Object.freeze([
  // account
  { id: 'host-settings', group: 'account', label: 'DSH host Settings (appearance, language, shortcuts)', desktop: 'account:settings:personal-settings', phone: 'phone-account:personal-settings', phoneNote: 'the phone row opens the Studio host pane; the host Settings button itself is in the host drawer (untouched)' },
  { id: 'host-account-settings', group: 'account', label: 'DSH host Account settings', desktop: 'account:settings:account-settings', phone: 'phone-account:account-settings', phoneNote: 'Studio host pane; host drawer launcher' },
  { id: 'host-feedback', group: 'account', label: 'DSH feedback questionnaire', desktop: 'account:host:feedback', phone: '', phoneNote: 'the host drawer\'s own account launcher (the phone drawer is the host\'s, untouched)' },
  { id: 'host-sign-in', group: 'account', label: 'DSH sign-in / sign-out', desktop: 'account:host:sign-in', phone: '', phoneNote: 'the host drawer\'s own account launcher' },
  { id: 'studio-sign-in', group: 'account', label: 'Studio session and sign-in (when the instance requires it)', desktop: 'account:identity', phone: 'phone-account:identity', phoneNote: '' },
  // workspace
  { id: 'workspace-settings', group: 'workspace', label: 'Workspace Settings (Studio)', desktop: 'account:settings:workspace-settings', phone: 'phone-account:workspace-settings', phoneNote: '' },
  { id: 'workspace-location-pickers', group: 'workspace', label: 'Workspace and location pickers', desktop: 'header:pickers', phone: 'header:scope-sheet', phoneNote: '' },
  // platform
  { id: 'platform-admin', group: 'platform', label: 'Platform Admin: the host Plugins page', desktop: 'account:settings:platform-admin', phone: 'phone-account:platform-admin', phoneNote: 'Studio host pane; More -> Plugins on the bar' },
  // plugin
  { id: 'plugins', group: 'plugin', label: 'Plugins (host page)', desktop: 'more:plugins', phone: 'more:plugins', phoneNote: '' },
  { id: 'plugin-market', group: 'plugin', label: 'Browse other plugins / Plugin Market', desktop: 'more:browse-plugins', phone: 'more:browse-plugins', phoneNote: '' },
  { id: 'plugin-create', group: 'plugin', label: 'Create your plugin', desktop: 'more:create-plugin', phone: 'more:create-plugin', phoneNote: '' },
  { id: 'automation-tasks', group: 'plugin', label: 'Automation tasks (host panel)', desktop: 'more:automation-tasks', phone: 'more:automation-tasks', phoneNote: '' },
  // integration / permission / delivery: the Studio sections, reached through Studio Settings
  { id: 'integrations', group: 'integration', label: 'GitHub, alerts, regulated, jobs & agents, domains, docs, health', desktop: 'studio:section:github', phone: 'studio:section:github', phoneNote: 'the Settings page stacks its section list above the pane on a phone; a pick scrolls to the pane' },
  { id: 'permissions', group: 'permission', label: 'Permissions & Audit', desktop: 'studio:section:access', phone: 'studio:section:access', phoneNote: '' },
  { id: 'delivery-dashboard', group: 'delivery', label: 'Dashboard (Studio home)', desktop: 'studio:tab:dashboard', phone: 'studio:tab:dashboard', phoneNote: 'Apps -> DSH Delivery on the bar' },
  { id: 'delivery-board', group: 'delivery', label: 'Board (unified)', desktop: 'studio:tab:board', phone: 'studio:tab:board', phoneNote: '' },
  { id: 'delivery-releases', group: 'delivery', label: 'Requirements, Test Cases, Releases, Insights', desktop: 'studio:tab:releases', phone: 'studio:tab:releases', phoneNote: '' },
  // overflow modules (More). Pin-to-rail was removed in D22 and is NOT restored: each module is mapped to the home it has now.
  { id: 'overflow-sites', group: 'overflow', label: 'Sites', desktop: 'account:module:sites', phone: 'phone-account:module:sites', phoneNote: 'pin-to-rail: not restored (D22, D24); the module lives in the account menu\'s More modules' },
  { id: 'overflow-knowledge', group: 'overflow', label: 'Knowledge', desktop: 'account:module:knowledge', phone: 'phone-account:module:knowledge', phoneNote: 'same' },
  { id: 'overflow-automation', group: 'overflow', label: 'Automation', desktop: 'more:automation-tasks', phone: 'more:automation-tasks', phoneNote: 'the host\'s Automation tasks panel, in More' },
])

/**
 * Check the entry points against the controls that exist. `controls` is the set of control ids the real models produce at each width:
 *   { desktop: Set|string[], phone: Set|string[] }  (ids as documented above; `header:*` and `studio:*` are supplied by the caller from the shell and the 28-map result).
 * Returns { ok, gaps: [{ id, width, control }], covered: n, phoneOnlyNotes: [{ id, note }] }. An entry with phone '' must carry a phoneNote (where it lives instead): otherwise the gap is 'no-phone-home'.
 */
export function hostEntryReachability({ entries = HOST_ENTRY_POINTS, controls = {} } = {}) {
  const has = width => new Set(controls[width] ?? [])
  const desktop = has('desktop')
  const phone = has('phone')
  const gaps = []
  const phoneOnlyNotes = []
  let covered = 0
  for (const entry of entries) {
    if (!HOST_ENTRY_GROUPS.includes(entry.group)) gaps.push({ id: entry.id, width: 'both', control: `unknown group ${entry.group}` })
    if (entry.desktop === '' || !desktop.has(entry.desktop)) gaps.push({ id: entry.id, width: 'desktop', control: entry.desktop })
    if (entry.phone === '') {
      if (entry.phoneNote === '') gaps.push({ id: entry.id, width: 'phone', control: 'no-phone-home' })
      else phoneOnlyNotes.push({ id: entry.id, note: entry.phoneNote })
    } else if (!phone.has(entry.phone)) gaps.push({ id: entry.id, width: 'phone', control: entry.phone })
    covered += 1
  }
  return { ok: gaps.length === 0, gaps, covered, phoneOnlyNotes }
}
