/* The Team destination's view model: a faithful, PURE port of what the HeyMogul website's `pages/TeamPillar.tsx` (grouping by department, Team Map counts,
   Playbooks and their assigned agents), `team/TeamDmList.tsx` (the pinned list), `team/teamChat.ts` (who has a chat to open), `team/AgentDrawer.tsx` (the
   Details | Library | Computer panels) and `team/agentConfigStore.ts` (autonomy, playbook assignment, browser permission) compute, branch feat/team-dm-panel.

   No React, no window, no I/O and NO fixtures: every function takes plain data and returns a fresh view model (the inputs are never mutated and may be frozen).
   Whether the data is a fixture or a real roster is the CALLER's business; panel-team.js is the only file that decides what to show.

   Every export is prefixed `team` (the legacy bundle flattens sibling modules into one scope). */

export const TEAM_TABS = Object.freeze(['roster', 'map', 'playbooks'])
export const TEAM_DEFAULT_TAB = 'roster'
export const TEAM_TAB_LABELS = Object.freeze({ roster: 'Departments & Roster', map: 'Team Map', playbooks: 'Playbooks' })
export const TEAM_PANELS = Object.freeze(['details', 'library', 'computer'])
export const TEAM_DEFAULT_PANEL = 'details'
export const TEAM_AUTONOMY_LEVELS = Object.freeze(['ask_approval', 'autonomous', 'read_only'])
export const TEAM_AUTONOMY_LABELS = Object.freeze({ ask_approval: 'Ask Approval', autonomous: 'Auto-Execute', read_only: 'Read only' })
/** What the page says wherever autonomy can be changed: the setting is recorded, it never decides whether a tool call runs. */
export const TEAM_AUTONOMY_NOTE = 'Changes this fixture only. In this build the autonomy level does not gate any tool call or action.'
export const TEAM_BROWSER_NOTE = 'A permission, not a live browser. No page is opened for the agent; this only records the setting in this tab for this workspace and location.'
export const TEAM_PINNED_TITLE = 'PINNED FOR THIS LOCATION'
export const TEAM_PINNED_HINT = 'Click to DM in Workbench'
export const TEAM_NO_THREAD_REASON = 'No chat thread for this person in this build, so there is no one-on-one to open.'
export const TEAM_NOT_FOUND = 'No agent with this id exists in the team data shown here.'

const list = value => (Array.isArray(value) ? value : [])
const text = value => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value))

/** `?tab=` → one of the three tabs; anything unknown is the roster (the website's rule). */
export function teamTabOf(value) {
  return value === 'map' || value === 'playbooks' ? value : TEAM_DEFAULT_TAB
}

/** `panel` → one of the three drawer panels; anything unknown is Details. */
export function teamPanelOf(value) {
  return value === 'library' || value === 'computer' ? value : TEAM_DEFAULT_PANEL
}

export function teamIsAutonomy(value) {
  return typeof value === 'string' && TEAM_AUTONOMY_LEVELS.includes(value)
}

/** Initials of a person: first letters of the words, at most two, upper case (TeamDmList.tsx `initials`). */
export function teamInitials(name) {
  return text(name).split(' ').map(part => part[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()
}

/** Initials of an agent's avatar: the first two letters of the name (TeamPillar.tsx). */
export function teamAgentMark(name) {
  return text(name).slice(0, 2).toUpperCase()
}

/** The key one agent's config is stored under: the FULL scope, then the agent id (agent ids repeat across places, an id alone is never a key). */
export function teamConfigKey({ workspaceId, locationId, agentId }) {
  return `${workspaceId}:${locationId}:${agentId}`
}

/* ── chat targets (teamChat.ts): the thread is READ from the threads that exist, never invented ──────────────────────────────────────────────────────── */

/** The DM thread for a human (type dm_human, same title), or null: a person without a thread has no one-on-one to open. */
export function teamHumanChatTarget(member, threads) {
  const thread = list(threads).find(candidate => candidate?.type === 'dm_human' && candidate.title === member?.name)
  return thread === undefined ? null : { threadId: thread.id, participantId: member.id, participantKind: 'human', title: member.name }
}

/** The chat for an agent: the `chief`, `session` or `dm_agent` thread with the agent's name. Group titles are not considered, so a person named like an agent cannot match. */
export function teamAgentChatTarget(agent, threads) {
  const thread = list(threads).find(candidate => ['chief', 'session', 'dm_agent'].includes(candidate?.type) && candidate.title === agent?.name)
  return thread === undefined ? null : { threadId: thread.id, participantId: agent.id, participantKind: 'agent', title: agent.name }
}

/* ── playbooks and the effective per-agent state (agentConfigStore.ts) ───────────────────────────────────────────────────────────────────────────── */

/** The playbook ids an agent is seeded with: the playbooks that list it. */
export function teamSeededPlaybookIds(agent, playbooks) {
  return list(playbooks).filter(book => list(book?.agentIds).includes(agent?.id)).map(book => book.id)
}

/** The override when one was set, else the seeds. */
export function teamEffectivePlaybookIds(config, seededIds) {
  return Array.isArray(config?.playbookIds) ? [...config.playbookIds] : [...list(seededIds)]
}

/** Off unless explicitly enabled. */
export function teamBrowserEnabled(config) {
  return config?.browserEnabled === true
}

/** The override when it is a valid level, else the seeded agent's own (an unknown seed shows as-is: it is never silently re-labelled). */
export function teamEffectiveAutonomy(config, agent) {
  return teamIsAutonomy(config?.autonomy) ? config.autonomy : agent?.autonomy
}

const autonomyLabel = value => TEAM_AUTONOMY_LABELS[value] ?? (text(value) === '' ? 'Not set' : text(value))

/* ── the roster (TeamPillar.tsx + TeamDmList.tsx) ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The roster tab: the pinned list, then one section per department (people first, agents after, each in the data's order).
 * input: { members, agents, departments, playbooks, threads, configs, scope: { workspaceId, locationId }, selectedThreadId }
 *  - A person / agent listed by two departments appears in both (the website filters per department); one listed by none is returned in `unplaced`, which the
 *    website silently dropped.
 *  - `pinned` is every person then every agent that HAS a chat target (TeamDmList.tsx), whatever its department.
 */
export function teamRosterModel({ members, agents, departments, playbooks, threads, configs, scope, selectedThreadId } = {}) {
  const people = list(members)
  const bots = list(agents)
  const selected = selectedThreadId === undefined || selectedThreadId === null ? '' : text(selectedThreadId)
  const settings = configs ?? {}
  const scoped = agent => settings[teamConfigKey({ workspaceId: scope?.workspaceId ?? '', locationId: scope?.locationId ?? '', agentId: agent.id })]

  const humanRow = member => {
    const target = teamHumanChatTarget(member, threads)
    return {
      kind: 'human', id: member.id, name: text(member.name), role: text(member.role), department: text(member.department), presence: text(member.presence), initials: teamInitials(member.name),
      target, selected: target !== null && target.threadId === selected, chatDisabledReason: target === null ? TEAM_NO_THREAD_REASON : '',
    }
  }
  const agentRow = agent => {
    const config = scoped(agent)
    const target = teamAgentChatTarget(agent, threads)
    return {
      kind: 'agent', id: agent.id, name: text(agent.name), role: text(agent.role), department: text(agent.department), status: text(agent.status), mark: teamAgentMark(agent.name), badge: 'AI Agent',
      browser: teamBrowserEnabled(config), autonomy: teamEffectiveAutonomy(config, agent), autonomyLabel: autonomyLabel(teamEffectiveAutonomy(config, agent)),
      target, selected: target !== null && target.threadId === selected, chatDisabledReason: target === null ? 'No chat thread for this agent in this build, so there is no one-on-one to open.' : '',
    }
  }

  const humans = people.map(humanRow)
  const bot = bots.map(agentRow)
  const byId = rows => new Map(rows.map(row => [row.id, row]))
  const humanById = byId(humans)
  const agentById = byId(bot)
  const placedHumans = new Set()
  const placedAgents = new Set()
  const sections = list(departments).map(department => {
    const peopleRows = list(department?.humanIds).map(id => humanById.get(id)).filter(row => row !== undefined)
    const agentRows = list(department?.agentIds).map(id => agentById.get(id)).filter(row => row !== undefined)
    // the website walks the PEOPLE / AGENTS lists and keeps those the department names, so the order is the data's own, not the department's id order
    const orderedPeople = humans.filter(row => peopleRows.includes(row))
    const orderedAgents = bot.filter(row => agentRows.includes(row))
    for (const row of orderedPeople) placedHumans.add(row.id)
    for (const row of orderedAgents) placedAgents.add(row.id)
    return {
      id: text(department?.id), name: text(department?.name), people: orderedPeople, agents: orderedAgents,
      humanCount: orderedPeople.length, agentCount: orderedAgents.length, empty: orderedPeople.length + orderedAgents.length === 0,
    }
  })

  const pinned = [...humans, ...bot].filter(row => row.target !== null).map(row => ({
    key: `${row.kind}-${row.id}`, kind: row.kind, id: row.id, name: row.name, initials: row.initials ?? '', hint: TEAM_PINNED_HINT, target: row.target, selected: row.selected,
  }))
  return {
    title: TEAM_PINNED_TITLE, pinned, sections,
    unplaced: { people: humans.filter(row => !placedHumans.has(row.id)), agents: bot.filter(row => !placedAgents.has(row.id)) },
    counts: { people: humans.length, agents: bot.length, departments: sections.length, pinned: pinned.length },
    empty: humans.length + bot.length === 0 && sections.length === 0,
  }
}

/* ── Team Map ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

/** The Team Map: per department the human and agent headcount (the lists the department names), and the totals. A department that names an id that does not exist counts only what exists. */
export function teamMapModel({ members, agents, departments } = {}) {
  const memberIds = new Set(list(members).map(member => member?.id))
  const agentIds = new Set(list(agents).map(agent => agent?.id))
  const rows = list(departments).map(department => {
    const humans = new Set(list(department?.humanIds).filter(id => memberIds.has(id))).size
    const bots = new Set(list(department?.agentIds).filter(id => agentIds.has(id))).size
    return { id: text(department?.id), name: text(department?.name), humans, agents: bots, total: humans + bots, label: `${plural(humans, 'person', 'people')} · ${plural(bots, 'agent', 'agents')}` }
  })
  const humans = rows.reduce((sum, row) => sum + row.humans, 0)
  const bots = rows.reduce((sum, row) => sum + row.agents, 0)
  return { rows, totals: { humans, agents: bots, total: humans + bots, label: `${plural(humans, 'person', 'people')} · ${plural(bots, 'agent', 'agents')}` }, empty: rows.length === 0 }
}

/* ── Playbooks ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The Playbooks tab: each playbook with the agents it is EFFECTIVELY assigned to (an override replaces the seeds), in the agents' order. */
export function teamPlaybooksModel({ playbooks, agents, configs, scope } = {}) {
  const settings = configs ?? {}
  const books = list(playbooks)
  const bots = list(agents)
  const assignedByAgent = new Map(bots.map(agent => {
    const config = settings[teamConfigKey({ workspaceId: scope?.workspaceId ?? '', locationId: scope?.locationId ?? '', agentId: agent.id })]
    return [agent.id, teamEffectivePlaybookIds(config, teamSeededPlaybookIds(agent, books))]
  }))
  const rows = books.map(book => {
    const assigned = bots.filter(agent => assignedByAgent.get(agent.id).includes(book.id)).map(agent => ({ id: agent.id, name: text(agent.name) }))
    return {
      id: text(book.id), name: text(book.name), instructions: text(book.instructions), assigned,
      assignedLabel: assigned.length === 0 ? 'No agents assigned' : `Assigned: ${assigned.map(agent => agent.name).join(', ')}`,
    }
  })
  return { rows, count: rows.length, tabLabel: `${TEAM_TAB_LABELS.playbooks} (${rows.length})`, empty: rows.length === 0 }
}

/* ── the page-level model: tabs and the drawer's subject ──────────────────────────────────────────────────────────────────────────────────────── */

/** The three tabs, the current one marked. The Playbooks label carries the playbook count, as on the website. */
export function teamTabsModel({ tab, playbookCount } = {}) {
  const current = teamTabOf(tab)
  return TEAM_TABS.map(id => ({ id, label: id === 'playbooks' ? `${TEAM_TAB_LABELS.playbooks} (${Number.isInteger(playbookCount) ? playbookCount : 0})` : TEAM_TAB_LABELS[id], current: id === current }))
}

/**
 * The agent drawer: header, the autonomy switch (with its honest note), and the three panels.
 * input: { agent, playbooks, config, panel }. A missing agent gives { found: false } so the page can say so instead of drawing an empty drawer.
 *  - details: Role / Status / Autonomy / Department (autonomy = the effective level).
 *  - library: every playbook with `checked` = effectively assigned; the tab label counts the assigned ones.
 *  - computer: the browser permission and its note.
 */
export function teamDrawerModel({ agent, playbooks, config, panel } = {}) {
  if (agent === null || agent === undefined) return { found: false, message: TEAM_NOT_FOUND }
  const current = teamPanelOf(panel)
  const books = list(playbooks)
  const assignedIds = teamEffectivePlaybookIds(config, teamSeededPlaybookIds(agent, books))
  const autonomy = teamEffectiveAutonomy(config, agent)
  const browserOn = teamBrowserEnabled(config)
  return {
    found: true, id: text(agent.id), name: text(agent.name), role: text(agent.role), department: text(agent.department), mark: teamAgentMark(agent.name), label: `${text(agent.name)} details`, panel: current,
    panels: TEAM_PANELS.map(id => ({ id, label: id === 'library' ? `library (${assignedIds.length})` : id, current: id === current })),
    autonomy: { value: autonomy, label: autonomyLabel(autonomy), levels: TEAM_AUTONOMY_LEVELS.map(id => ({ id, label: TEAM_AUTONOMY_LABELS[id], pressed: autonomy === id })), note: TEAM_AUTONOMY_NOTE },
    details: [
      { label: 'Role', value: text(agent.role) },
      { label: 'Status', value: text(agent.status) },
      { label: 'Autonomy', value: autonomyLabel(autonomy) },
      { label: 'Department', value: text(agent.department) },
    ],
    library: { rows: books.map(book => ({ id: text(book.id), name: text(book.name), instructions: text(book.instructions), checked: assignedIds.includes(book.id) })), assignedIds, empty: books.length === 0, emptyText: 'No playbooks yet.' },
    computer: { enabled: browserOn, switchLabel: browserOn ? 'On' : 'Off', title: 'Let this agent use a browser', note: TEAM_BROWSER_NOTE },
  }
}

/* ── the agent config store (agentConfigStore.ts) ─────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * A fresh, independent store of per-agent overrides: autonomy, playbook assignment, browser permission. `useSyncExternalStore`-compatible (getState is the SAME object
 * until a transition really changes it). It records settings and does nothing else: no tool call is ever gated by it. Nothing is persisted; panel-team.js owns the
 * one instance a tab shares.
 */
export function teamCreateConfigStore() {
  let state = { configs: {} }
  const listeners = new Set()
  const emit = next => {
    state = next
    for (const listener of Array.from(listeners)) listener()
  }
  const patch = (scope, change) => {
    const key = teamConfigKey(scope)
    const config = { ...(state.configs[key] ?? {}), ...change }
    emit({ configs: { ...state.configs, [key]: config } })
    return config
  }
  return {
    getState: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    get: scope => state.configs[teamConfigKey(scope)],
    /** A value outside the three levels is refused and nothing is written. */
    setAutonomy(scope, autonomy) {
      if (!teamIsAutonomy(autonomy)) return { ok: false, reason: 'invalid-autonomy' }
      return { ok: true, config: patch(scope, { autonomy }) }
    },
    setBrowserEnabled: (scope, enabled) => patch(scope, { browserEnabled: Boolean(enabled) }),
    /** Duplicates and empty ids are dropped. */
    setPlaybooks: (scope, playbookIds) => patch(scope, { playbookIds: Array.from(new Set(list(playbookIds).filter(id => typeof id === 'string' && id.length > 0))) }),
    reset: () => emit({ configs: {} }),
  }
}
