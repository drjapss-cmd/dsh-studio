/* View models for the HeyMogul scaffold surfaces, route problems and the Apps directory.

   Pure data in / plain objects out (no React, no window, no BoardUI), so Node tests cover every surface and the components in
   scaffolds.js only render what is computed here.

   Honesty rules (parity spec §1, §9, §14):
     - a scaffold names the exact prompt that will implement it and says plainly it is NOT implemented in this build;
     - facts are DERIVED from the shared fixtures (never typed counts), so they follow the fixtures when P03/P04 change them;
     - every control here is a FUTURE action and carries a specific, visible disabledReason;
     - nothing implies real execution, a scheduler, a provider, GitHub or any external effect;
     - `process_run` and `subtask` (frozen later vocabulary) never appear, and Routines exists only as a Processes tab. */

import { CHAT_FIXTURE, IDS, INBOX_FIXTURE, chatUnreadCount, needsYouCount } from './fixtures.js'
import { DEFAULT_SCOPE } from './scope.js'
import { DSH_APP_PAGES, DSH_APP_SLUG, PHASES, buildPath, isId } from './routes.js'

export const SYNTHETIC_NOTICE = 'Prototype — synthetic data — no real external effects'

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
const clip = (value, max = 80) => String(value ?? '').slice(0, max)

/** The exact "this is only a placeholder" sentence for a phase. */
export function phaseNotice(phase) {
  return phase.id === 'LATER'
    ? `${phase.title}. Not implemented in this build.`
    : `Planned for ${phase.id} — ${phase.title}. Not implemented in this build.`
}

/* Synthetic Team fixtures. The pool and builder ids come from IDS; the capacity states are fixture text, not live capacity. */
const BUILDER_STATES = Object.freeze([
  Object.freeze({ state: 'busy', capacity: '1/1' }),
  Object.freeze({ state: 'eligible', capacity: '1/2' }),
  Object.freeze({ state: 'paused', capacity: '' }),
])

export const TEAM_BUILDER_FIXTURE = Object.freeze(IDS.builders.map((id, index) => Object.freeze({ id, ...BUILDER_STATES[index] })))

const describeBuilder = builder => (builder.capacity === '' ? `${builder.id} ${builder.state}` : `${builder.id} ${builder.state} ${builder.capacity}`)

const TAB_SETS = Object.freeze({
  inbox: [['needs-you', 'Needs You'], ['activity', 'Activity'], ['tasks', 'Tasks'], ['all', 'All']],
  chat: [['sessions', 'Sessions'], ['roster', 'Roster']],
  'chat-group': [['overview', 'Overview'], ['handoffs', 'Handoffs'], ['artifacts', 'Artifacts'], ['gates', 'Gates']],
  /* The three primary Processes tabs. Routines is a schedule-trigger record that references a process_id; it is not a card and not a destination. */
  processes: [['templates', 'Templates'], ['runs', 'Active Runs'], ['routines', 'Routines']],
  team: [['roster', 'Roster'], ['map', 'Team Map'], ['playbooks', 'Playbooks']],
  'team-routing': [['rules', 'Rules'], ['pools', 'Pools'], ['capacity', 'Capacity'], ['claims', 'Claims'], ['recovery', 'Recovery']],
  knowledge: [['wiki', 'Wiki & Policies'], ['files', 'Files & Drive'], ['sources', 'Connected Sources']],
})

const DEFAULT_TAB = Object.freeze({
  inbox: 'needs-you', chat: 'sessions', 'chat-group': 'overview', processes: 'templates', team: 'roster', 'team-routing': 'rules', knowledge: 'wiki',
})

const PROCESS_TAB_NOTES = Object.freeze({
  templates: 'Templates are reusable process definitions. No template can be created, edited or started in this build.',
  runs: 'Active Runs would list started processes. Nothing is started or stored in this build, so there are no runs to show.',
  routines: 'A Routine is a schedule-trigger record that references a process_id. It is not a card, and nothing is scheduled or triggered in this build.',
})

const scopeOf = route => ({ workspaceId: route?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: route?.locationId ?? DEFAULT_SCOPE.locationId })
const pathFor = (route, surfaceId, params = {}, query = {}) => buildPath({ ...scopeOf(route), surfaceId, params, query })

function tabsFor(route) {
  const set = TAB_SETS[route.surfaceId]
  if (set === undefined) return []
  /* Chat names its tab parameter `mode`; every other tabbed surface uses `tab`. */
  const key = route.surfaceId === 'chat' ? 'mode' : 'tab'
  const selected = set.some(([id]) => id === route.query[key]) ? route.query[key] : DEFAULT_TAB[route.surfaceId]
  /* Keep the rest of the validated query (item, run, thread, ...) so a tab switch does not drop the deep link. */
  return set.map(([id, label]) => ({ id, label, active: id === selected, path: pathFor(route, route.surfaceId, route.params, { ...route.query, [key]: id }) }))
}

/** A `control` is a future action. The reason names the phase and says nothing happens now. */
const control = (id, label, disabledReason) => ({ id, label, disabledReason })

function routeDetailOf(route) {
  const pairs = [...Object.entries(route.params ?? {}), ...Object.entries(route.query ?? {})].map(([key, value]) => `${key}=${value}`)
  return pairs.length === 0
    ? `Route detail: no parameters (${route.surfaceId}).`
    : `Route detail (${route.surfaceId}): ${pairs.join(' · ')}`
}

function inboxFacts(route, inbox, links) {
  const decisions = inbox.filter(item => item.kind === 'decision')
  const need = needsYouCount(inbox)
  const facts = [
    { label: 'Needs You', value: `${need} ${need === 1 ? 'decision needs' : 'decisions need'} you` },
    { label: 'Activity', value: plural(inbox.filter(item => item.kind === 'activity').length, 'event', 'events') },
    { label: 'Tasks', value: plural(inbox.filter(item => item.kind === 'task').length, 'standalone task', 'standalone tasks') },
  ]
  for (const item of decisions) facts.push({ label: `Decision ${item.risk}`, value: `${item.title} (${item.id})` })
  const selected = route.query.item
  if (selected !== undefined) {
    const found = inbox.find(item => item.id === selected)
    facts.push({ label: 'Selected item', value: found === undefined ? `${selected} — not in the synthetic Command fixture` : `${found.title} (${found.id})` })
    if (found !== undefined && isId(found.projectId)) {
      links.push({ label: 'Open the related project', path: pathFor(route, 'project', { projectId: found.projectId }) })
    }
  }
  return facts
}

function chatFacts(route, chat, links) {
  const direct = chat.filter(thread => thread.kind === 'direct')
  const facts = [
    { label: 'Unread', value: `${chatUnreadCount(chat)} unread across ${plural(direct.length, 'direct thread', 'direct threads')}` },
    ...chat.filter(thread => thread.kind !== 'project').map(thread => ({ label: thread.kind === 'group' ? 'Group thread' : 'Direct thread', value: `${thread.name}${thread.unread > 0 ? ` — ${thread.unread} unread` : ''}` })),
  ]
  const pinned = chat.find(thread => thread.kind === 'project')
  if (pinned !== undefined) {
    facts.push({ label: 'Pinned project', value: `${pinned.name} (${pinned.id})` })
    if (isId(pinned.id)) links.push({ label: `Open ${pinned.name}`, path: pathFor(route, 'project', { projectId: pinned.id }) })
  }
  const group = chat.find(thread => thread.kind === 'group')
  if (group !== undefined && isId(group.id)) links.push({ label: `Open group run: ${group.name}`, path: pathFor(route, 'chat-group', { threadId: group.id }) })
  if (route.query.thread !== undefined) {
    const found = chat.find(thread => thread.id === route.query.thread)
    facts.push({ label: 'Selected thread', value: found === undefined ? `${route.query.thread} — not in the synthetic Chat fixture` : found.name })
  }
  return facts
}

function chatGroupFacts(route, chat, links) {
  const threadId = route.params.threadId
  const thread = chat.find(entry => entry.id === threadId)
  const runId = route.query.run ?? thread?.runId ?? ''
  const target = chat.find(entry => entry.kind === 'direct' && entry.agentVersion === IDS.credentialing)
  links.push({ label: 'Back to Chat', path: pathFor(route, 'chat') })
  return [
    { label: 'Thread', value: thread === undefined ? `${threadId} — not in the synthetic Chat fixture` : `${thread.name} (${thread.id})` },
    { label: 'Run', value: runId === '' ? 'No run id in the fixture or the link' : runId },
    { label: 'Handoff target (fixture)', value: target === undefined ? IDS.credentialing : `${target.name} (${IDS.credentialing})` },
    { label: 'Group membership', value: 'Does not authorize execution; the handoff itself is a synthetic record.' },
  ]
}

function processFacts(route, links) {
  const tabs = tabsFor(route)
  const selected = tabs.find(tab => tab.active)
  const facts = [
    { label: 'Tabs', value: tabs.map(tab => tab.label).join(' | ') },
    { label: 'Selected tab', value: selected.label },
    { label: selected.label, value: PROCESS_TAB_NOTES[selected.id] },
  ]
  const view = route.query.view
  if (view !== undefined) {
    const notes = {
      board: 'The unified Board filtered to Root Type: Processes.',
      executions: 'Execution detail for one run. No execution exists in this build.',
      release: 'Release gate for one run. No release is evaluated in this build.',
      editor: 'Process template editor. Nothing can be edited or saved in this build.',
    }
    facts.push({ label: 'View', value: `${view} — ${notes[view] ?? ''}`.trim() })
  }
  if (route.query.process !== undefined) facts.push({ label: 'Process', value: route.query.process })
  if (route.query.run !== undefined) facts.push({ label: 'Run', value: route.query.run })
  links.push({ label: 'Open Board (Root Type: Processes)', path: pathFor(route, 'processes', {}, { view: 'board' }) })
  return facts
}

function teamFacts(route, links) {
  const facts = [
    { label: 'Pool (synthetic fixture)', value: IDS.pool },
    ...TEAM_BUILDER_FIXTURE.map(builder => ({ label: 'Builder (synthetic fixture)', value: describeBuilder(builder) })),
  ]
  if (route.query.agent !== undefined) facts.push({ label: 'Agent', value: route.query.agent })
  links.push({ label: 'Open Assignment routing', path: pathFor(route, 'team-routing') })
  return facts
}

function teamRoutingFacts(route, links) {
  links.push({ label: 'Back to Team', path: pathFor(route, 'team') })
  return [
    { label: 'Project', value: route.query.project ?? 'Not set in the link' },
    { label: 'Work item', value: route.query.workItem ?? 'Not set in the link' },
    { label: 'Pool (synthetic fixture)', value: IDS.pool },
    ...TEAM_BUILDER_FIXTURE.map(builder => ({ label: 'Builder (synthetic fixture)', value: describeBuilder(builder) })),
  ]
}

const CONTROLS = Object.freeze({
  inbox: [
    control('approve', 'Approve', 'Decisions are implemented in P04; nothing can be approved in this build.'),
    control('request-changes', 'Request changes', 'Requesting changes is implemented with decisions in P04; no request is sent in this build.'),
    control('reject', 'Reject', 'Rejecting a decision is implemented in P04; nothing can be rejected in this build.'),
  ],
  chat: [
    control('new-session', 'New session', 'Starting a session is implemented in P04; no agent session exists in this build.'),
    control('send', 'Send message', 'The composer and live threads are implemented in P04; no message can be sent in this build.'),
  ],
  'chat-group': [
    control('open-handoff', 'Open handoff packet', 'Typed handoffs are implemented in P04; this build has no handoff packet to open.'),
    control('return-handoff', 'Return handoff', 'Returning a handoff is implemented in P04; nothing is delivered in this build.'),
  ],
  processes: [
    control('new-template', 'New template', 'Process templates are implemented in P05; none can be created in this build.'),
    control('start-run', 'Start run', 'Starting a run is implemented in P05; no process executes and nothing is scheduled in this build.'),
    control('new-routine', 'New schedule trigger', 'Schedule triggers are implemented in P05; no schedule exists or fires in this build.'),
  ],
  team: [
    control('add-agent', 'Add agent', 'Roster management is implemented in P05; no agent can be added in this build.'),
    control('edit-playbook', 'Edit playbook', 'Playbooks are implemented in P05; nothing can be edited or saved in this build.'),
  ],
  'team-routing': [
    control('edit-rule', 'Edit routing rule', 'Routing rules are implemented in P05; the pools and builders shown are fixtures, not live capacity.'),
    control('pause-builder', 'Pause builder', 'Capacity controls are implemented in P05; no builder state changes in this build.'),
  ],
  sites: [
    control('create-site', 'Create site', 'Sites are not assigned to a prompt in this package; nothing can be created in this build.'),
  ],
  knowledge: [
    control('connect-source', 'Connect source', 'Knowledge is not assigned to a prompt in this package; no source can be connected in this build.'),
    control('upload', 'Upload file', 'Knowledge is not assigned to a prompt in this package; nothing can be uploaded in this build.'),
  ],
})

/**
 * View model for a route whose surface.status === 'scaffold'.
 * Returns null for anything else (not ok, or a surface that is not a scaffold), so callers cannot render a placeholder for a real page.
 */
export function scaffoldModel(route, { inbox = INBOX_FIXTURE, chat = CHAT_FIXTURE } = {}) {
  if (route?.ok !== true || route.surface?.status !== 'scaffold') return null
  const phase = PHASES[route.surface.phase]
  const links = []
  let facts
  switch (route.surfaceId) {
    case 'inbox': facts = inboxFacts(route, inbox, links); break
    case 'chat': facts = chatFacts(route, chat, links); break
    case 'chat-group': facts = chatGroupFacts(route, chat, links); break
    case 'processes': facts = processFacts(route, links); break
    case 'team': facts = teamFacts(route, links); break
    case 'team-routing': facts = teamRoutingFacts(route, links); break
    default: facts = [{ label: 'Planned scope', value: route.surface.summary }]
  }
  return {
    surfaceId: route.surfaceId,
    title: route.surface.title,
    phase: { id: phase.id, title: phase.title },
    notice: phaseNotice(phase),
    summary: route.surface.summary,
    facts,
    tabs: tabsFor(route),
    links,
    controls: (CONTROLS[route.surfaceId] ?? []).map(entry => ({ ...entry })),
    routeDetail: routeDetailOf(route),
  }
}

/** Distinct, honest wording for each way a route can fail to parse. None of them is an access decision. */
export function routeProblemModel(result) {
  const reason = result?.reason ?? 'malformed'
  const action = { label: 'Open Command', path: buildPath({ ...DEFAULT_SCOPE, surfaceId: 'inbox' }) }
  switch (reason) {
    case 'unknown_scope':
      return {
        reason, title: 'Workspace or location not in this demonstration',
        message: `The workspace "${clip(result.workspaceId)}" and location "${clip(result.locationId)}" in this link are not in the demo scope fixture. This build only knows its own synthetic workspaces; this is not a statement about who may see what.`,
        action,
      }
    case 'unknown_route':
      return {
        reason, title: 'Page not found in this build',
        message: `The scope is valid, but "${clip((result.segments ?? []).join('/'))}" does not match any page this build knows about.`,
        action,
      }
    case 'empty':
      return { reason, title: 'No page was requested', message: 'The link had no route in it, so there is nothing to open.', action }
    default:
      return {
        reason: 'malformed', title: 'This link is not a valid HeyMogul route',
        message: 'A route looks like /w/<workspace>/l/<location>/<page>. This link could not be read in that shape, so nothing was opened.',
        action,
      }
  }
}

/** The Apps directory: exactly one enabled app. `scope` (or a route) supplies the workspace/location for the page links. */
export function appsDirectoryModel(scope = DEFAULT_SCOPE, { appSlug = '' } = {}) {
  const base = { workspaceId: scope?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: scope?.locationId ?? DEFAULT_SCOPE.locationId }
  const slug = appSlug === '' ? String(scope?.params?.appSlug ?? '') : appSlug
  return {
    cards: [{
      id: DSH_APP_SLUG,
      title: 'DSH Delivery',
      enabled: true,
      description: 'The existing delivery panels, unchanged: requirements, test cases, releases and insights.',
      pages: DSH_APP_PAGES.map(entry => ({
        page: entry.page, label: entry.label, hint: entry.hint,
        path: buildPath({ ...base, surfaceId: 'app-page', params: { appSlug: DSH_APP_SLUG, page: entry.page } }),
      })),
    }],
    note: 'Other apps are not part of this demonstration.',
    unknownApp: slug !== '' && slug !== DSH_APP_SLUG ? slug : '',
  }
}
