/* The Chat flyout / panel content as a PURE model, from plain input (no fixtures here, no I/O, inputs never mutated).

   input  { tab: 'sessions'|'roster', people:[{id,name,kind:'human'|'agent',role,group}],
            sessions:[{id,title,agentId,workspaceId,workspaceName,updatedAt}], selectedAgentId,
            channels:[{id,name|label|title}], starred:[id] | Set<id>, counts:{approvals|inbox,mentions,assigned},
            inbox: selected Inbox row id, agentPreset, query, groups (accepted for old callers; the v2 layout does not render them), formatUpdated?(updatedAt) -> string }
   output { tabs:[{id,label,selected}], search:{query,active,placeholder,empty}, sections:[{id,label,rows,empty}],
            compose:{label,rows:[{id,label,disabledReason}]}, empty, agent, note? }

   The owner's layout (2026-12-13): the Sessions | Roster switch is FIRST, directly under it a search box that filters what is below, and a compose menu
   ("New") to its right. The Sessions tab is Inbox (Approvals, Starred, @Mentions, Assigned to me - replacing the website's "Shortcuts" block), then DMs
   (every host session, newest first) and Channels (real group conversations; the section stays with a truthful empty line). The Roster tab is people then
   agents. Selecting an agent (a Roster row) still shows THAT agent's sessions grouped by workspace, exactly as before.

   No row is ever invented: the badge on an Inbox row is printed only from a real count in the input (starred = the sessions this browser starred), a section
   with no rows says so in `empty`, and a filter that matches nothing says `Nothing matches "<query>".`. Disabled compose rows carry the reason they are
   disabled. Every output object is fresh; no input array / object is changed. */

export const chatMenuTabs = Object.freeze([{ id: 'sessions', label: 'Sessions' }, { id: 'roster', label: 'Roster' }])
export const CHAT_MENU_EMPTY = Object.freeze({
  sessions: 'No sessions yet',
  roster: 'No agents in the roster',
  channels: 'No channels yet',
  mentions: 'Mentions are not tracked in this preview yet.',
  approvals: 'Approvals are not connected in this preview.',
  assigned: 'Assigned work is not connected in this preview: this panel cannot read the board\'s assignments.',
})

/** The Inbox block, in the owner's order (it replaces the website's "Shortcuts"). */
export const chatMenuInboxRows = Object.freeze([
  Object.freeze({ id: 'approvals', label: 'Approvals' }),
  Object.freeze({ id: 'starred', label: 'Starred' }),
  Object.freeze({ id: 'mentions', label: '@Mentions' }),
  Object.freeze({ id: 'assigned', label: 'Assigned to me' }),
])

/** The compose menu (the owner's "Move new session to menu", with the renames): New chat, Agent, Add section, Add channel, Channel coordination, Templates, Import. */
export const chatMenuComposeRows = Object.freeze([
  Object.freeze({ id: 'new-chat', label: 'New chat' }),
  Object.freeze({ id: 'new-agent', label: 'Agent' }),
  Object.freeze({ id: 'add-section', label: 'Add section' }),
  Object.freeze({ id: 'add-channel', label: 'Add channel' }),
  Object.freeze({ id: 'channel-coordination', label: 'Channel coordination' }),
  Object.freeze({ id: 'templates', label: 'Templates' }),
  Object.freeze({ id: 'import', label: 'Import' }),
])
export const chatMenuComposeLabel = 'New'
/** There is no chat backend, so every group / channel / template / import row says the same honest sentence. */
export const chatMenuGroupsReason = 'HeyMogul chat groups are not connected in this preview'
/** "Agent" needs a current agent preset from the host; without one the row says why it cannot start a session. */
export const chatMenuAgentReason = 'Agent folders are not connected in this preview'
export const chatMenuSearchPlaceholder = 'Search sessions, agents and channels'

const chatMenuText = value => (value === undefined || value === null ? '' : String(value).trim())
const chatMenuList = value => (Array.isArray(value) ? value : [])
const chatMenuMatchText = (value, needle) => needle === '' || chatMenuText(value).toLowerCase().includes(needle)

/** Items with a usable id, first occurrence wins (a duplicate id would collide as a React key). */
function chatMenuUnique(list) {
  const seen = new Set()
  const out = []
  for (const item of chatMenuList(list)) {
    const id = chatMenuText(item?.id)
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    out.push({ ...item, id })
  }
  return out
}

function chatMenuTime(value) {
  const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''))
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY
}
function chatMenuStamp(value) {
  const time = chatMenuTime(value)
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''
}

/** Newest first; undated last; ties by id so the order is stable. A copy, never the input array. */
function chatMenuNewestFirst(sessions) {
  return sessions.slice().sort((a, b) => (chatMenuTime(b.updatedAt) - chatMenuTime(a.updatedAt)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The ids the browser starred: an array or a Set of session ids (anything else is empty). */
function chatMenuStarredIds(value) {
  const source = value instanceof Set ? [...value] : chatMenuList(value)
  return new Set(source.map(chatMenuText).filter(id => id !== ''))
}

/** A whole number >= 0 from real input data, else null (null = "there is nothing to count", so no badge and no invented number). */
function chatMenuCount(value) {
  if (value === undefined || value === null || value === '') return null
  const count = Math.trunc(Number(value))
  return Number.isFinite(count) && count >= 0 ? count : null
}
const chatMenuBadgeText = value => {
  const count = chatMenuCount(value)
  return count !== null && count > 0 ? String(count) : ''
}

function chatMenuSessionRow(session, format, starredIds) {
  const stamp = format(session.updatedAt)
  return {
    id: session.id, label: chatMenuText(session.title) || 'Untitled session', secondary: typeof stamp === 'string' ? stamp : '', badge: '',
    kind: 'session', selected: false, starred: starredIds.has(session.id),
  }
}

function chatMenuPersonRow(person, counts, selectedAgentId, needle) {
  const kind = person.kind === 'agent' ? 'agent' : 'human'
  const count = kind === 'agent' ? (counts.get(person.id) ?? 0) : 0
  return {
    id: person.id, label: chatMenuText(person.name) || person.id, secondary: chatMenuText(person.role), badge: count > 0 ? String(count) : '',
    kind, selected: kind === 'agent' && person.id === selectedAgentId, role: chatMenuText(person.role),
  }
}

/** Sessions of ONE agent, sectioned by workspace; sections ordered by their newest session, rows newest first. */
function chatMenuAgentSections(sessions, agentId, format, starredIds) {
  const mine = chatMenuNewestFirst(sessions.filter(session => chatMenuText(session.agentId) === agentId))
  const sections = new Map()
  for (const session of mine) {
    const workspaceId = chatMenuText(session.workspaceId)
    if (!sections.has(workspaceId)) sections.set(workspaceId, { id: `workspace:${workspaceId}`, label: chatMenuText(session.workspaceName) || workspaceId || 'No workspace', rows: [], noun: 'sessions' })
    sections.get(workspaceId).rows.push(chatMenuSessionRow(session, format, starredIds))
  }
  return [...sections.values()]
}

/** The truthful body of a selected Inbox row: a real list, or a sentence saying what is not connected. */
function chatMenuInboxDetail(rowId, { sessions, starredSessions, counts, format }) {
  if (rowId === 'starred') {
    if (starredSessions.length > 0) return { rows: chatMenuNewestFirst(starredSessions).map(session => chatMenuSessionRow(session, format, new Set([session.id]))) }
    return { text: sessions.length === 0 ? CHAT_MENU_EMPTY.sessions : 'No starred sessions yet. Use the star on a session row to keep it here.' }
  }
  if (rowId === 'mentions') return { text: CHAT_MENU_EMPTY.mentions }
  if (rowId === 'assigned') {
    const assigned = chatMenuCount(counts.assigned)
    if (assigned === null) return { text: CHAT_MENU_EMPTY.assigned }
    if (assigned === 0) return { text: 'Nothing is assigned to you.' }
    return { text: `${assigned} card${assigned === 1 ? '' : 's'} are assigned to you. This panel cannot list them in this preview.` }
  }
  const approvals = chatMenuCount(counts.approvals ?? counts.inbox)
  if (approvals === null) return { text: CHAT_MENU_EMPTY.approvals }
  if (approvals === 0) return { text: 'Nothing needs your approval.' }
  return { text: `${approvals} approval${approvals === 1 ? '' : 's'} need your review. The approvals list is not connected in this preview.` }
}

/** The Inbox block: four shortcut rows in the owner's order, with a badge only from a real count and the truthful body of the selected one. */
function chatMenuInboxSection({ sessions, starredIds, counts, format, selectedInbox }) {
  const starredSessions = sessions.filter(session => starredIds.has(session.id))
  const rows = chatMenuInboxRows.map(entry => {
    const badge = entry.id === 'starred' ? (starredSessions.length > 0 ? String(starredSessions.length) : '')
      : entry.id === 'approvals' ? chatMenuBadgeText(counts.approvals ?? counts.inbox)
        : entry.id === 'mentions' ? chatMenuBadgeText(counts.mentions)
          : chatMenuBadgeText(counts.assigned)
    return {
      id: entry.id, label: entry.label, badge, kind: 'inbox', selected: selectedInbox === entry.id,
      detail: chatMenuInboxDetail(entry.id, { sessions, starredSessions, counts, format }),
    }
  })
  return { id: 'inbox', label: 'Inbox', rows, empty: '', noun: '', filterable: false }
}

/** Filters the query over the rows the panel already has (sessions by title, people / agents and channels by name); the Inbox shortcuts stay. */
function chatMenuApplyQuery(sections, query) {
  const needle = query.toLowerCase()
  let matches = 0
  const filtered = sections.map(section => {
    const rows = section.filterable === false || needle === '' ? section.rows.slice() : section.rows.filter(row => chatMenuMatchText(row.label, needle))
    if (section.filterable !== false) matches += rows.length
    const empty = section.filterable === false || rows.length > 0 ? '' : (needle === '' ? (section.emptyBase ?? '') : `No ${section.noun || 'results'} match "${query}".`)
    return { ...section, rows, empty }
  })
  return { sections: filtered, matches }
}

export function chatMenuModel(input = {}) {
  const tab = input?.tab === 'roster' ? 'roster' : 'sessions'
  const format = typeof input?.formatUpdated === 'function' ? input.formatUpdated : chatMenuStamp
  const people = chatMenuUnique(input?.people)
  const sessions = chatMenuUnique(input?.sessions)
  const channels = chatMenuUnique(input?.channels).map(channel => ({ id: channel.id, name: chatMenuText(channel.name ?? channel.label ?? channel.title) || channel.id }))
  const selectedAgentId = chatMenuText(input?.selectedAgentId)
  const agentPreset = chatMenuText(input?.agentPreset ?? selectedAgentId)
  const query = chatMenuText(input?.query)
  const selectedInbox = chatMenuText(input?.inbox)
  const starredIds = chatMenuStarredIds(input?.starred)
  const counts = input?.counts !== null && typeof input?.counts === 'object' ? input.counts : {}
  const needle = query.toLowerCase()
  const agentCounts = new Map()
  for (const session of sessions) agentCounts.set(chatMenuText(session.agentId), (agentCounts.get(chatMenuText(session.agentId)) ?? 0) + 1)
  const tabs = chatMenuTabs.map(entry => ({ ...entry, selected: entry.id === tab }))
  const personRow = person => chatMenuPersonRow(person, agentCounts, selectedAgentId, needle)
  const agentPerson = selectedAgentId === '' ? undefined : people.find(person => person.id === selectedAgentId && person.kind === 'agent')
  const agent = agentPerson === undefined ? null : { id: agentPerson.id, name: chatMenuText(agentPerson.name) || agentPerson.id }
  const search = {
    query, active: needle !== '', placeholder: chatMenuSearchPlaceholder,
    empty: needle !== '' ? `Nothing matches "${query}".` : '',
  }
  const compose = {
    label: chatMenuComposeLabel,
    rows: chatMenuComposeRows.map(row => ({
      id: row.id, label: row.label,
      disabledReason: row.id === 'new-chat' ? ''
        : row.id === 'new-agent' ? (agentPreset === '' ? chatMenuAgentReason : '')
          : chatMenuGroupsReason,
    })),
  }
  const emptyOf = matches => (needle !== '' && matches === 0 ? { reason: search.empty } : null)
  let sections = []
  let matches = 0

  if (tab === 'roster') {
    const humans = people.filter(person => person.kind !== 'agent').map(personRow)
    const agents = people.filter(person => person.kind === 'agent').map(personRow)
    const rosterSections = []
    if (humans.length > 0 || needle !== '') rosterSections.push({ id: 'people', label: 'People', rows: humans, emptyBase: CHAT_MENU_EMPTY.roster, noun: 'people' })
    if (agents.length > 0 || needle !== '') rosterSections.push({ id: 'agents', label: 'Agents', rows: agents, emptyBase: CHAT_MENU_EMPTY.roster, noun: 'agents' })
    const applied = chatMenuApplyQuery(rosterSections, query)
    sections = applied.sections
    matches = applied.matches
    return {
      tabs, search, sections, compose, agent,
      empty: emptyOf(matches) ?? (matches === 0 && needle === '' ? { reason: CHAT_MENU_EMPTY.roster } : null),
    }
  }

  if (selectedAgentId !== '') {
    const applied = chatMenuApplyQuery(chatMenuAgentSections(sessions, selectedAgentId, format, starredIds), query)
    sections = applied.sections
    matches = applied.matches
    return { tabs, search, sections, compose, agent, empty: emptyOf(matches) ?? (matches === 0 && needle === '' ? { reason: CHAT_MENU_EMPTY.sessions } : null) }
  }

  const dmRows = chatMenuNewestFirst(sessions).map(session => chatMenuSessionRow(session, format, starredIds))
  const channelRows = channels.map(channel => ({ id: `channel:${channel.id}`, label: channel.name, secondary: '', badge: '', kind: 'channel', selected: false }))
  const sessionSections = [
    chatMenuInboxSection({ sessions, starredIds, counts, format, selectedInbox }),
    { id: 'dms', label: 'DMs', rows: dmRows, emptyBase: CHAT_MENU_EMPTY.sessions, noun: 'sessions' },
    { id: 'channels', label: 'Channels', rows: channelRows, emptyBase: CHAT_MENU_EMPTY.channels, noun: 'channels' },
  ]
  const applied = chatMenuApplyQuery(sessionSections, query)
  sections = applied.sections
  matches = applied.matches
  // The Inbox block is always there (so the panel is never blank); a filter that matches nothing says so truthfully.
  return { tabs, search, sections, compose, agent, empty: emptyOf(matches) }
}
