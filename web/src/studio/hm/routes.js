/* Canonical HeyMogul routes (parity spec §5) for the DSH panel.

   The dsh host owns the page URL, so the panel keeps the canonical path inside a NAMESPACED hash:
       #hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7
   The part after `#hm:` is exactly the HeyMogul route pattern, so links and tests use the real shapes while the host's own router
   never sees a path it might try to handle.

   Everything here is pure (no React, no window) and treats its input as untrusted: ids must match a strict pattern, only allow-listed
   query keys survive, values are clipped. An unknown workspace/location is reported as `unknown_scope`, never silently replaced. */

import { DEFAULT_SCOPE, isKnownScope } from './scope.js'
import { WORKBENCH_QUERY_KEYS, workbenchCleanValue } from './workbench-route.js'

export const HASH_PREFIX = '#hm:'
const ID = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/
const QUERY_VALUE_MAX = 120

/** Which prompt of the parity package implements each surface. A scaffold must name its phase and imply no working execution. */
export const PHASES = Object.freeze({
  P01: Object.freeze({ id: 'P01', title: 'Shell, navigation and route scaffolding' }),
  P03: Object.freeze({ id: 'P03', title: 'Projects, Board and card detail' }),
  P03A: Object.freeze({ id: 'P03A', title: 'Studio destinations, Project Templates and document traceability' }),
  P04: Object.freeze({ id: 'P04', title: 'Chat and Inbox' }),
  P05: Object.freeze({ id: 'P05', title: 'Processes, executions and team routing' }),
  P06: Object.freeze({ id: 'P06', title: 'Contract tests and visual verification' }),
  LATER: Object.freeze({ id: 'LATER', title: 'Not assigned to a prompt in this package' }),
})

/* status:
     shell        = implemented by the shell itself in P01 (apps directory, workspace settings)
     existing-dsh = an existing DSH page/behaviour is reused unchanged (the unified Board, Projects overview)
     scaffold     = a labelled placeholder for a later prompt; it must not imply working behaviour */
/* Every surface also carries the five right-workbench keys (workbench-route.js): the panel is universal, so its address must survive on any page. */
export const SURFACES = Object.freeze(([
  /* Owner rename: the destination is titled "Command". The surface id, the rail id and the `/inbox` URL segment do NOT change (URL stability is a hard rule). */
  { id: 'inbox', segments: ['inbox'], rail: 'inbox', title: 'Command', phase: 'P04', status: 'scaffold', query: ['tab', 'item', 'filter'], summary: 'Needs You, Activity, Tasks, All; hash-bound decision detail.' },
  { id: 'chat', segments: ['chat'], rail: 'chat', title: 'Chat', phase: 'P04', status: 'scaffold', query: ['mode', 'thread'], summary: 'Sessions / Roster, pinned projects, thread, Inspector, composer.' },
  { id: 'chat-group', segments: ['chat', 'group', ':threadId'], rail: 'chat', title: 'Group handoff run', phase: 'P04', status: 'scaffold', query: ['run', 'tab'], summary: 'Overview, Handoffs, Artifacts, Gates for one group run.' },
  { id: 'projects', segments: ['projects'], rail: 'projects', title: 'Projects', phase: 'P03', status: 'existing-dsh', query: ['view', 'issue'], summary: 'Workspace project list over the unified work-item backend.' },
  { id: 'project', segments: ['projects', ':projectId'], rail: 'projects', title: 'Project', phase: 'P03', status: 'existing-dsh', query: ['view', 'workItem', 'issue'], summary: 'Overview, Board, Work items, Runs & Handoffs, Artifacts, Decisions.' },
  { id: 'processes', segments: ['processes'], rail: 'processes', title: 'Processes', phase: 'P05', status: 'scaffold', query: ['tab', 'view', 'run', 'process'], summary: 'Templates | Active Runs | Routines; execution detail; release gate.' },
  { id: 'team', segments: ['team'], rail: 'team', title: 'Team', phase: 'P05', status: 'scaffold', query: ['tab', 'agent'], summary: 'Roster, Team Map, Playbooks, agent detail.' },
  { id: 'team-routing', segments: ['team', 'routing'], rail: 'team', title: 'Assignment routing', phase: 'P05', status: 'scaffold', query: ['project', 'workItem', 'tab'], summary: 'Rules, pools, capacity, claims, recovery.' },
  { id: 'apps', segments: ['apps'], rail: 'apps', title: 'Apps', phase: 'P01', status: 'shell', query: ['tab'], summary: 'Apps, Installed plugins and the Plugin Marketplace.' },
  { id: 'app', segments: ['apps', ':appSlug'], rail: 'apps', title: 'App', phase: 'P01', status: 'shell', query: ['view'], summary: 'One app.' },
  { id: 'app-page', segments: ['apps', ':appSlug', ':page'], rail: 'apps', title: 'App page', phase: 'P01', status: 'shell', query: ['view', 'workItem', 'release', 'requirement'], summary: 'One page of an app. `workItem` narrows Test Cases to one card; `release` / `requirement` open one release / one requirement.' },
  { id: 'automation', segments: ['automation'], rail: 'automation', title: 'Automation', phase: 'P01', status: 'shell', query: [], summary: 'DSH Automation tasks: scheduled instructions delivered to conversations (not process Routines).' },
  { id: 'drive', segments: ['drive'], rail: 'drive', title: 'Drive', phase: 'P03A', status: 'shell', query: [], summary: 'The global library over the canonical artifact records, reached from More. A real page over local records only: no external Drive connection and no upload.' },
  { id: 'sites', segments: ['sites'], rail: 'sites', title: 'Sites', phase: 'LATER', status: 'scaffold', query: [], summary: 'Custom sites and portfolio dashboards (More).' },
  { id: 'knowledge', segments: ['knowledge'], rail: 'knowledge', title: 'Knowledge', phase: 'P03A', status: 'shell', query: ['entry'], summary: 'Curated entries that REFERENCE canonical artifact versions (never copies), reached from More. A real page over the shared library: no wiki, upload or connected source.' },
  { id: 'workspace-settings', segments: ['workspace-settings'], rail: '', title: 'Workspace Settings', phase: 'P01', status: 'shell', query: ['section', 'group'], summary: 'Studio settings and the DSH host capabilities, reached from the account menu.' },
]).map(surface => ({ ...surface, query: [...surface.query, ...WORKBENCH_QUERY_KEYS] })))

/** The DSH apps reachable under Apps. `page` is the existing DSH studio tab each one opens, so no existing entry point is lost. */
export const DSH_APP_SLUG = 'dsh-delivery'
export const DSH_APP_PAGES = Object.freeze([
  { page: 'dashboard', tab: 'dashboard', label: 'Dashboard', hint: 'Risks and today\'s to-dos' },
  { page: 'requirements', tab: 'requirements', label: 'Requirements', hint: 'Requirements, feature points, traceability and the exit gate' },
  { page: 'test-cases', tab: 'cases', label: 'Test Cases', hint: 'Cross-card test cases and latest results' },
  { page: 'releases', tab: 'releases', label: 'Releases', hint: 'Releases, release gate, staged rollout' },
  { page: 'insights', tab: 'analytics', label: 'Insights', hint: 'Cycle time, rework, team load, AI cost' },
])

export const PROJECT_VIEWS = Object.freeze(['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
/** Project-scoped actions that are NOT tabs (the header keeps its six): `?view=settings` is the template-driven Project settings destination. */
export const PROJECT_ACTION_VIEWS = Object.freeze(['settings'])
export const PROCESS_TABS = Object.freeze(['templates', 'runs', 'routines'])
export const PROCESS_VIEWS = Object.freeze(['executions', 'release', 'editor', 'board'])
export const APPS_TABS = Object.freeze(['apps', 'installed', 'marketplace'])
/** Studio's own settings sections (client.src.js nav) plus `host`: the DSH host capabilities pane. */
export const SETTINGS_SECTIONS = Object.freeze(['projects', 'experts', 'teams', 'skills', 'columns', 'github', 'alerts', 'regulated', 'v8registry', 'domains', 'docs', 'health', 'agents', 'testing', 'costs', 'environments', 'board', 'ldap', 'access', 'storage', 'host'])
export const HOST_GROUPS = Object.freeze(['workspaces', 'plugins', 'automation', 'more', 'settings', 'permissions', 'integrations', 'studio'])

/** Allowed values for query keys that are enumerations. Anything else is dropped (not guessed). */
const ENUMS = Object.freeze({
  'project.view': [...PROJECT_VIEWS, ...PROJECT_ACTION_VIEWS], 'projects.view': ['list', 'board'],
  'processes.tab': PROCESS_TABS, 'processes.view': PROCESS_VIEWS,
  'inbox.tab': ['needs-you', 'activity', 'tasks', 'all'],
  'chat.mode': ['sessions', 'roster'],
  'team.tab': ['roster', 'map', 'playbooks'],
  'apps.tab': ['apps', 'installed', 'marketplace'],
  'workspace-settings.section': ['projects', 'experts', 'teams', 'skills', 'columns', 'github', 'alerts', 'regulated', 'v8registry', 'domains', 'docs', 'health', 'agents', 'testing', 'costs', 'environments', 'board', 'ldap', 'access', 'storage', 'host'],
  'workspace-settings.group': ['workspaces', 'plugins', 'automation', 'more', 'settings', 'permissions', 'integrations', 'studio'],
})

const clip = value => String(value ?? '').slice(0, QUERY_VALUE_MAX)
export const isId = value => ID.test(String(value ?? ''))

function matchSurface(segments) {
  let best
  for (const surface of SURFACES) {
    const pattern = surface.segments
    if (pattern.length !== segments.length) continue
    const params = {}
    let ok = true
    for (let i = 0; i < pattern.length && ok; i += 1) {
      if (pattern[i].startsWith(':')) {
        if (!isId(segments[i])) ok = false
        else params[pattern[i].slice(1)] = segments[i]
      } else if (pattern[i] !== segments[i]) ok = false
    }
    if (ok) {
      // A literal pattern beats a parameterised one of the same length (e.g. team/routing vs a hypothetical team/:x).
      const score = pattern.filter(part => !part.startsWith(':')).length
      if (best === undefined || score > best.score) best = { surface, params, score }
    }
  }
  return best
}

/** Keep only allow-listed query keys with valid values. */
export function cleanQuery(surfaceId, query) {
  const surface = SURFACES.find(entry => entry.id === surfaceId)
  const out = {}
  if (surface === undefined) return out
  for (const key of surface.query) {
    if (query[key] === undefined) continue
    /* the workbench keys have their own validation (an address is dropped, never clipped: a cut URL is another URL) */
    if (WORKBENCH_QUERY_KEYS.includes(key)) {
      const kept = workbenchCleanValue(key, query[key])
      if (kept !== '') out[key] = kept
      continue
    }
    const value = clip(query[key]).trim()
    if (value === '') continue
    const allowed = ENUMS[`${surfaceId}.${key}`]
    if (allowed !== undefined && !allowed.includes(value)) continue
    if (['item', 'thread', 'run', 'process', 'agent', 'project', 'workItem', 'issue', 'release', 'requirement', 'entry'].includes(key) && !isId(value)) continue
    out[key] = value
  }
  return out
}

/**
 * Parse `/w/:workspaceId/l/:locationId/<surface...>?query` (also accepts `#hm:` + that).
 * Returns { ok:true, workspaceId, locationId, surfaceId, surface, params, query, path } or { ok:false, reason, ... }.
 * reasons: empty | malformed | unknown_scope | unknown_route
 */
export function parsePath(input) {
  let text = String(input ?? '').trim()
  if (text.startsWith(HASH_PREFIX)) text = text.slice(HASH_PREFIX.length)
  if (text === '') return { ok: false, reason: 'empty' }
  if (text.length > 600 || /[\u0000-\u001f\\]/.test(text)) return { ok: false, reason: 'malformed' }
  const queryAt = text.indexOf('?')
  const pathPart = queryAt >= 0 ? text.slice(0, queryAt) : text
  const rawQuery = {}
  if (queryAt >= 0) {
    for (const [key, value] of new URLSearchParams(text.slice(queryAt + 1))) if (rawQuery[key] === undefined) rawQuery[key] = value
  }
  const segments = pathPart.split('/').filter(part => part !== '')
  if (segments.length < 5 || segments[0] !== 'w' || segments[2] !== 'l') return { ok: false, reason: 'malformed' }
  const [, workspaceId, , locationId, ...rest] = segments
  if (!isId(workspaceId) || !isId(locationId)) return { ok: false, reason: 'malformed' }
  if (!isKnownScope(workspaceId, locationId)) return { ok: false, reason: 'unknown_scope', workspaceId, locationId }
  const matched = matchSurface(rest)
  if (matched === undefined) return { ok: false, reason: 'unknown_route', workspaceId, locationId, segments: rest }
  const query = cleanQuery(matched.surface.id, rawQuery)
  const route = { ok: true, workspaceId, locationId, surfaceId: matched.surface.id, surface: matched.surface, params: matched.params, query }
  route.path = buildPath(route)
  return route
}

/** Build the canonical path for { workspaceId, locationId, surfaceId, params, query }. Invalid input throws (callers pass known ids). */
export function buildPath({ workspaceId, locationId, surfaceId, params = {}, query = {} }) {
  const surface = SURFACES.find(entry => entry.id === surfaceId)
  if (surface === undefined) throw new Error(`unknown surface "${surfaceId}"`)
  if (!isId(workspaceId) || !isId(locationId)) throw new Error('invalid workspace or location id')
  const segments = surface.segments.map(part => {
    if (!part.startsWith(':')) return part
    const value = params[part.slice(1)]
    if (!isId(value)) throw new Error(`surface ${surfaceId} needs a valid ${part.slice(1)}`)
    return value
  })
  const clean = cleanQuery(surfaceId, query)
  const search = new URLSearchParams(Object.entries(clean)).toString()
  return `/w/${workspaceId}/l/${locationId}/${segments.join('/')}${search === '' ? '' : `?${search}`}`
}

export const toHash = path => `${HASH_PREFIX}${path}`

/** The route to open when the hash is empty / not ours / invalid: the Command destination (surface `inbox`) in the default scope. */
export function defaultRoute() {
  return parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: 'inbox' }))
}

/** parse a location hash; anything that is not a valid `#hm:` route falls back to the default route and says why. */
export function routeFromHash(hash) {
  const text = String(hash ?? '')
  if (!text.startsWith(HASH_PREFIX)) return { ...defaultRoute(), fallback: 'no_hash' }
  const parsed = parsePath(text)
  return parsed.ok ? parsed : { ...defaultRoute(), fallback: parsed.reason, attempted: text.slice(HASH_PREFIX.length, 160) }
}

/** The same route inside another scope (workspace switch picks that workspace's first location); the surface is kept. */
export function withScope(route, workspaceId, locationId) {
  return buildPath({ workspaceId, locationId, surfaceId: route.surfaceId, params: route.params, query: route.query })
}

/** The existing DSH studio tab behind an `apps/dsh-delivery/:page` route, or ''. */
export function dshTabFor(route) {
  if (!route.ok || route.surfaceId !== 'app-page' || route.params.appSlug !== DSH_APP_SLUG) return ''
  return DSH_APP_PAGES.find(entry => entry.page === route.params.page)?.tab ?? ''
}

export function surfaceById(id) {
  return SURFACES.find(entry => entry.id === id)
}

/** Every static path the rail / More / account menu can open, for tests: one entry per navigable surface. */
export function navigablePaths(scope = DEFAULT_SCOPE) {
  return {
    inbox: buildPath({ ...scope, surfaceId: 'inbox' }),
    chat: buildPath({ ...scope, surfaceId: 'chat' }),
    projects: buildPath({ ...scope, surfaceId: 'projects' }),
    processes: buildPath({ ...scope, surfaceId: 'processes' }),
    team: buildPath({ ...scope, surfaceId: 'team' }),
    apps: buildPath({ ...scope, surfaceId: 'apps' }),
    automation: buildPath({ ...scope, surfaceId: 'automation' }),
    sites: buildPath({ ...scope, surfaceId: 'sites' }),
    knowledge: buildPath({ ...scope, surfaceId: 'knowledge' }),
    drive: buildPath({ ...scope, surfaceId: 'drive' }),
    'workspace-settings': buildPath({ ...scope, surfaceId: 'workspace-settings' }),
  }
}

/** The page title and the rail destination a route lights, as ONE nav state (pure; no two destinations share one): the preserved Studio pages keep their own names, a Project's Overview is "Overview"
 *  (Projects highlighted), Project settings, Studio Settings and the DSH host's Workspace Settings are three different destinations. */
const PROJECT_TITLES = Object.freeze({ overview: 'Overview', board: 'Board', 'work-items': 'Work items', runs: 'Runs & Handoffs', artifacts: 'Artifacts', decisions: 'Decisions', settings: 'Project settings' })
/** The browser tab title for a route: the page title the person sees in the page, then the product. Pure. */
export const DOCUMENT_TITLE_SUFFIX = ' · HeyMogul'
export const documentTitle = route => { const title = routeNav(route).title; return title === '' ? '' : `${title}${DOCUMENT_TITLE_SUFFIX}` }
export function routeNav(route) {
  if (!route?.ok) return { title: '', rail: '' }
  const q = route.query ?? {}
  let title = route.surface.title
  if (route.surfaceId === 'app-page') title = DSH_APP_PAGES.find(entry => entry.page === route.params.page)?.label ?? title
  else if (route.surfaceId === 'project') title = PROJECT_TITLES[q.view] ?? PROJECT_TITLES.overview
  else if (route.surfaceId === 'workspace-settings') title = q.section !== 'host' ? 'Studio Settings' : q.group === 'workspaces' ? 'Workspace Settings' : 'DSH host settings'
  return { title, rail: route.surface.rail }
}

/* ── bridge to the existing DSH pages ───────────────────────────────────────── */

/**
 * The existing DSH studio tab a route renders, or '' when the route is a HeyMogul surface / scaffold.
 * This is what keeps every existing DSH entry point alive inside the HeyMogul information architecture.
 */
export function legacyTabFor(route) {
  if (!route?.ok) return ''
  const view = route.query?.view ?? ''
  switch (route.surfaceId) {
    case 'projects': return view === 'board' ? 'board' : 'projects'
    case 'project': return view === 'board' ? 'board' : ''
    case 'processes': return view === 'board' ? 'board' : ''
    case 'app-page': return dshTabFor(route)
    case 'workspace-settings': return 'settings'
    default: return ''
  }
}

const TAB_PATHS = Object.freeze({
  dashboard: { surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: 'dashboard' } },
  requirements: { surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: 'requirements' } },
  cases: { surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: 'test-cases' } },
  releases: { surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: 'releases' } },
  analytics: { surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: 'insights' } },
  board: { surfaceId: 'projects', query: { view: 'board' } },
  projects: { surfaceId: 'projects' },
  settings: { surfaceId: 'workspace-settings' },
})

/** The canonical path that opens an existing DSH tab inside the shell (used by every legacy `setTab(...)` call). */
export function routeForTab(tab, { workspaceId = DEFAULT_SCOPE.workspaceId, locationId = DEFAULT_SCOPE.locationId } = {}) {
  const target = TAB_PATHS[tab] ?? { surfaceId: 'apps' }
  return buildPath({ workspaceId, locationId, ...target })
}
