/* The HeyMogul TEAM destination (route /w/:ws/l/:loc/team): "Team & Hybrid Workforce" with the tabs Departments & Roster | Team Map | Playbooks, the
   PINNED FOR THIS LOCATION list, member and agent rows ("Chat 1-on-1", "Details") and the agent drawer (Details | Library | Computer). A near-verbatim port of the
   website's `pages/TeamPillar.tsx`, `team/TeamDmList.tsx` and `team/AgentDrawer.tsx` (rollup-switcher, branch feat/team-dm-panel; the owner owns that code and
   said: copy it) as plain JS: no router, no Radix, no shadcn, no BoardUI import (h / React come from client() so Node renders it with react-dom/server).

   Rendering only: grouping, headcounts, playbook assignment and the drawer's panels come from panel-team-model.js; the people, agents and playbooks come from
   team-fixtures.js and are SYNTHETIC, which the page says in a persistent chip and a sentence (the same chip Projects uses).

   Wiring (no second navigation system, no second chat system):
    - "Chat 1-on-1" and every pinned row: openWorkbenchChatTab (workbench-store.js) + navigate to this route's query with `wb=open&wbTab=side_chat&wbThread=<id>`
      built by workbenchQuery (workbench-route.js) and buildPath (routes.js). The right workbench renders the thread.
    - Tabs and the open drawer are in the address (`tab`, `agent`: both allow-listed on the team surface). The drawer's PANEL is local state: routes.js does not
      list a `panel` key for this surface and this file does not widen it.
    - Autonomy, Library and Computer write panel-team-model.js's config store: a record in this tab, never a gate (the drawer says so). */

import { client } from '../context.js'
import { FOCUS, PANEL, SMALL, SyntheticChip, TEXT } from './project-tabs.js'
import {
  TEAM_FIXTURE_LABEL, TEAM_FIXTURE_NO_CREATE, TEAM_FIXTURE_NOTICE, teamFixtureData,
} from './team-fixtures.js'
import {
  TEAM_NO_THREAD_REASON, teamCreateConfigStore, teamDrawerModel, teamMapModel, teamPanelOf, teamPlaybooksModel, teamRosterModel, teamTabOf, teamTabsModel,
} from './panel-team-model.js'
import { buildPath } from './routes.js'
import { openWorkbenchChatTab } from './workbench-store.js'
import { workbenchParse, workbenchQuery } from './workbench-route.js'

/** The one config store a browser tab shares (autonomy / playbooks / browser per scope + agent). Tests pass their own through the `configStore` prop. */
export const teamConfigStore = teamCreateConfigStore()
let fixtureData = null
const defaultData = () => { if (fixtureData === null) fixtureData = teamFixtureData(); return fixtureData }

/* ── classes: the website's, with a dark: partner for every lit colour ──────────────────────────────────────────────────────────────────────────── */

const CARD = 'overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
const CARD_HEAD = 'border-b border-slate-100 dark:border-slate-800 px-4 py-2'
const LIST = 'm-0 list-none divide-y divide-slate-100 dark:divide-slate-800 p-0'
const NAME = 'block truncate text-sm font-semibold text-slate-900 dark:text-slate-100'
const SUB = 'block truncate text-[12px] text-slate-500 dark:text-slate-400'
const ROW = `flex min-h-11 w-full min-w-0 items-center gap-3 rounded-none px-4 py-2.5 text-left text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:cursor-default ${FOCUS}`
const ROW_ON = 'bg-indigo-50/70 dark:bg-indigo-950'
const PILL = 'shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300'
const BADGE = 'rounded-full bg-indigo-50 dark:bg-indigo-950 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300'
const CHIP_BROWSER = 'rounded-full bg-sky-50 dark:bg-sky-950 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300'
const OPEN_PILL = 'shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-900 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300'
const DETAILS = `inline-flex min-h-11 shrink-0 items-center justify-center self-start rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 mx-4 mb-2 sm:mb-0 sm:ml-0 sm:mr-3 sm:min-h-0 sm:self-center ${FOCUS}`
const TAB_ON = 'rounded-lg bg-white dark:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 shadow-sm'
const TAB_OFF = 'rounded-lg bg-transparent px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
const TAB_BASE = `min-h-11 md:min-h-8 ${FOCUS}`
const SEG = 'flex min-w-0 flex-wrap overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5'

const scopeOf = route => ({ workspaceId: route?.workspaceId, locationId: route?.locationId })
/** This route's team path with `patch` applied over its query (undefined / '' removes a key). Every other key, the workbench's included, is kept. */
const teamPath = (route, patch) => buildPath({ ...scopeOf(route), surfaceId: 'team', query: { ...(route?.query ?? {}), ...patch } })

/* ── small pieces ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function BotIcon() {
  const { h } = client()
  return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
    h('path', { d: 'M12 8V4H8' }), h('rect', { width: 16, height: 12, x: 4, y: 8, rx: 2 }), h('path', { d: 'M2 14h2' }), h('path', { d: 'M20 14h2' }), h('path', { d: 'M15 13v2' }), h('path', { d: 'M9 13v2' }))
}

const humanAvatar = (h, text) => h('span', { 'aria-hidden': 'true', className: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-950 text-[11px] font-bold text-emerald-700 dark:text-emerald-300' }, text)
const agentAvatar = (h, text) => h('span', { 'aria-hidden': 'true', className: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 dark:bg-emerald-700 text-[11px] font-bold text-white' }, text)

/* ── PINNED FOR THIS LOCATION (TeamDmList.tsx) ──────────────────────────────────────────────────────────────────────────────────────────────── */

function PinnedList({ model, openChat }) {
  const { h } = client()
  return h('section', { 'data-hm-team-pinned': String(model.pinned.length), 'aria-label': 'Pinned team', className: CARD },
    h('div', { className: CARD_HEAD }, h('h2', { className: 'text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400' }, model.title)),
    model.pinned.length === 0
      ? h('p', { className: `${SMALL} px-4 py-3`, 'data-hm-team-pinned-empty': '' }, 'No one on this team has a chat thread yet.')
      : h('ul', { className: LIST },
        model.pinned.map(row => h('li', { key: row.key },
          h('button', {
            type: 'button', 'data-hm-team-pinned-row': `${row.kind}-${row.id}`, 'data-selected': row.selected ? 'true' : undefined, 'aria-current': row.selected ? 'true' : undefined,
            onClick: () => openChat(row.target), className: `${ROW} ${row.selected ? ROW_ON : ''}`,
          },
          row.kind === 'human'
            ? humanAvatar(h, row.initials)
            : h('span', { 'aria-hidden': 'true', className: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 dark:bg-indigo-700 text-white' }, h(BotIcon, {})),
          h('span', { className: 'min-w-0 flex-1' },
            h('span', { className: NAME }, row.name),
            h('span', { className: 'block truncate text-[11px] text-slate-500 dark:text-slate-400' }, row.hint)),
          row.selected ? h('span', { className: OPEN_PILL }, 'Open') : null)))))
}

/* ── member and agent rows (TeamPillar.tsx) ─────────────────────────────────────────────────────────────────────────────────────────────────── */

function MemberRow({ row, openChat }) {
  const { h } = client()
  const reasonId = `hm-team-reason-${row.id}`
  return h('li', { 'data-hm-team-member': row.id },
    h('button', {
      type: 'button', 'data-hm-team-chat': `human-${row.id}`, 'data-selected': row.selected ? 'true' : undefined, 'aria-current': row.selected ? 'true' : undefined,
      'aria-disabled': row.target === null ? 'true' : undefined, 'aria-describedby': row.target === null ? reasonId : undefined, title: row.target === null ? row.chatDisabledReason : 'Click to DM in Workbench',
      onClick: () => { if (row.target !== null) openChat(row.target) }, className: `${ROW} ${row.selected ? ROW_ON : ''} ${row.target === null ? 'cursor-default opacity-90' : ''}`,
    },
    humanAvatar(h, row.initials),
    h('span', { className: 'min-w-0 flex-1' }, h('span', { className: NAME }, row.name), h('span', { className: SUB }, row.role)),
    row.target === null ? h('span', { className: `${PILL} border-dashed` }, 'No chat thread') : h('span', { className: PILL }, 'Chat 1-on-1')),
    row.target === null ? h('p', { id: reasonId, className: `${SMALL} px-4 pb-2`, 'data-hm-disabled-reason': 'chat' }, TEAM_NO_THREAD_REASON) : null)
}

function AgentRow({ row, openChat, openDetails, drawerOpen }) {
  const { h } = client()
  const reasonId = `hm-team-reason-${row.id}`
  return h('li', { 'data-hm-team-agent': row.id },
    h('div', { className: `flex flex-col sm:flex-row sm:items-center ${row.selected ? ROW_ON : ''}` },
      h('button', {
        type: 'button', 'data-hm-team-chat': `agent-${row.id}`, 'data-selected': row.selected ? 'true' : undefined, 'aria-current': row.selected ? 'true' : undefined,
        'aria-disabled': row.target === null ? 'true' : undefined, 'aria-describedby': row.target === null ? reasonId : undefined, title: row.target === null ? row.chatDisabledReason : 'Click to DM in Workbench',
        onClick: () => { if (row.target !== null) openChat(row.target) }, className: `${ROW} min-w-0 sm:flex-1 ${row.target === null ? 'cursor-default opacity-90' : ''}`,
      },
      agentAvatar(h, row.mark),
      h('span', { className: 'min-w-0 flex-1' },
        h('span', { className: 'flex min-w-0 flex-wrap items-center gap-1.5' },
          h('span', { className: 'min-w-0 truncate text-sm font-semibold text-slate-900 dark:text-slate-100' }, row.name),
          h('span', { className: BADGE }, row.badge),
          row.browser ? h('span', { className: CHIP_BROWSER, 'data-hm-team-browser-chip': row.id }, 'Browser') : null),
        h('span', { className: SUB }, row.role)),
      row.target === null ? h('span', { className: `${PILL} border-dashed` }, 'No chat thread') : h('span', { className: PILL }, 'Chat 1-on-1')),
      h('button', { type: 'button', 'data-hm-team-details': row.id, 'aria-label': `Details for ${row.name}`, 'aria-pressed': drawerOpen ? 'true' : 'false', onClick: () => openDetails(row.id), className: DETAILS }, 'Details')),
    row.target === null ? h('p', { id: reasonId, className: `${SMALL} px-4 pb-2`, 'data-hm-disabled-reason': 'chat' }, row.chatDisabledReason) : null)
}

function Department({ section, openChat, openDetails, drawerAgentId }) {
  const { h } = client()
  return h('section', { 'data-hm-team-department': section.id, className: CARD },
    h('h2', { className: 'border-b border-slate-100 dark:border-slate-800 px-4 py-2 text-[13px] font-semibold text-slate-700 dark:text-slate-300' }, section.name),
    section.empty
      ? h('p', { className: `${SMALL} px-4 py-3`, 'data-hm-team-department-empty': '' }, 'No one is in this department.')
      : h('ul', { className: LIST },
        section.people.map(row => h(MemberRow, { key: `human-${row.id}`, row, openChat })),
        section.agents.map(row => h(AgentRow, { key: `agent-${row.id}`, row, openChat, openDetails, drawerOpen: drawerAgentId === row.id }))))
}

/* ── the agent drawer (AgentDrawer.tsx) ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

function AgentDrawer({ model, onPanel, onClose, onAutonomy, onPlaybook, onBrowser, drawerRef }) {
  const { h, React } = client()
  if (!model.found) {
    return h('aside', { 'data-hm-team-drawer': 'missing', 'aria-label': 'Agent details', className: `${PANEL} text-sm text-slate-600 dark:text-slate-300` },
      h('p', { className: TEXT, 'data-hm-team-drawer-missing': '' }, model.message),
      h('button', { type: 'button', 'data-hm-team-drawer-close': '', onClick: onClose, className: `mt-3 inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-700 dark:text-slate-300 ${FOCUS}` }, 'Close'))
  }
  const onKeyDown = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }
  return h(React.Fragment, null,
    h('div', { 'aria-hidden': 'true', 'data-hm-team-drawer-backdrop': '', className: 'fixed inset-0 z-30 bg-slate-900/50 dark:bg-black/60 lg:hidden', onMouseDown: onClose }),
    h('aside', {
      ref: drawerRef, tabIndex: -1, onKeyDown, 'data-hm-team-drawer': model.id, 'data-hm-team-panel': model.panel, 'aria-label': model.label,
      className: `fixed inset-x-0 bottom-0 z-40 flex max-h-[85vh] min-w-0 flex-col overflow-auto rounded-t-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl lg:static lg:z-auto lg:max-h-none lg:self-start lg:rounded-2xl lg:shadow-none ${FOCUS}`,
    },
    h('header', { className: 'flex shrink-0 flex-col items-center gap-2 px-3 pb-2 pt-4' },
      h('div', { className: 'flex w-full justify-end' },
        h('button', { type: 'button', 'aria-label': 'Close the agent drawer', 'data-hm-team-drawer-close': '', onClick: onClose, className: `inline-flex h-11 w-11 items-center justify-center rounded-lg bg-transparent text-lg text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 ${FOCUS}` }, '×')),
      h('span', { 'aria-hidden': 'true', className: 'flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 dark:bg-emerald-700 text-sm font-bold text-white' }, model.mark),
      h('h2', { className: 'max-w-full truncate text-center text-sm font-bold text-slate-900 dark:text-slate-100' }, model.name),
      h('p', { className: 'text-center text-[12px] text-slate-500 dark:text-slate-400' }, model.role),
      h('div', { className: 'flex flex-wrap items-center justify-center gap-1.5' }, h(SyntheticChip, {}), h('span', { className: BADGE }, 'AI Agent')),
      h('span', { className: 'sr-only' }, model.department)),
    h('nav', { 'aria-label': 'Agent panels', className: 'mx-3 flex min-w-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5' },
      model.panels.map(panel => h('button', {
        key: panel.id, type: 'button', 'data-hm-team-panel-tab': panel.id, title: panel.id, 'aria-current': panel.current ? 'page' : undefined, onClick: () => onPanel(panel.id),
        className: `min-h-11 min-w-0 flex-1 truncate rounded-md px-1.5 py-1 text-center text-[11px] capitalize sm:min-h-8 ${panel.current ? 'bg-white dark:bg-slate-700 font-semibold text-slate-900 dark:text-slate-100 shadow-sm' : 'bg-transparent text-slate-500 dark:text-slate-400'} ${FOCUS}`,
      }, panel.label))),
    h('div', { className: 'min-h-0 min-w-0 flex-1 p-3 text-sm [&_p]:break-words' },
      h('div', { 'data-hm-team-autonomy': model.autonomy.value, role: 'group', 'aria-label': 'Autonomy level', className: 'mb-1 flex min-w-0 flex-wrap overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5' },
        model.autonomy.levels.map(level => h('button', {
          key: level.id, type: 'button', 'data-hm-team-autonomy-level': level.id, 'aria-pressed': level.pressed ? 'true' : 'false', onClick: () => onAutonomy(level.id),
          className: `min-h-11 min-w-0 flex-1 rounded-lg px-1 py-1 text-center text-[11px] sm:min-h-8 ${level.pressed ? 'bg-white dark:bg-slate-700 font-semibold text-slate-900 dark:text-slate-100 shadow-sm' : 'bg-transparent text-slate-500 dark:text-slate-400'} ${FOCUS}`,
        }, level.label))),
      h('p', { className: `${SMALL} mb-2`, 'data-hm-team-autonomy-note': '' }, model.autonomy.note),

      model.panel === 'details'
        ? h('dl', { 'data-hm-team-details-panel': '', className: 'm-0 space-y-1' },
          model.details.map(item => h('div', { key: item.label, className: 'flex justify-between gap-3' },
            h('dt', { className: 'text-slate-500 dark:text-slate-400' }, item.label),
            h('dd', { className: 'm-0 min-w-0 break-words text-right text-slate-900 dark:text-slate-100' }, item.value))))
        : null,

      model.panel === 'library'
        ? h('ul', { 'data-hm-team-library-panel': '', className: 'm-0 list-none space-y-2 p-0' },
          model.library.empty
            ? h('li', { className: 'text-slate-500 dark:text-slate-400' }, model.library.emptyText)
            : model.library.rows.map(book => h('li', { key: book.id, className: 'rounded-lg border border-slate-100 dark:border-slate-800 p-2' },
              h('label', { htmlFor: `hm-team-playbook-${book.id}`, className: 'flex min-h-11 cursor-pointer items-start gap-3' },
                h('input', { type: 'checkbox', id: `hm-team-playbook-${book.id}`, 'data-hm-team-playbook': book.id, className: `mt-0.5 h-5 w-5 shrink-0 ${FOCUS}`, checked: book.checked, onChange: () => onPlaybook(book.id, book.checked) }),
                h('span', { className: 'min-w-0' },
                  h('span', { className: 'block text-slate-900 dark:text-slate-100' }, book.name),
                  h('span', { className: 'block text-xs text-slate-500 dark:text-slate-400' }, book.instructions))))))
        : null,

      model.panel === 'computer'
        ? h('div', { 'data-hm-team-computer-panel': '' },
          h('button', {
            type: 'button', role: 'switch', 'aria-checked': model.computer.enabled ? 'true' : 'false', 'data-hm-team-browser-switch': '', onClick: () => onBrowser(!model.computer.enabled),
            className: `mb-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 ${FOCUS}`,
          }, h('span', { 'aria-hidden': 'true', className: `h-2.5 w-2.5 rounded-full ${model.computer.enabled ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}` }), model.computer.switchLabel),
          h('p', { className: 'text-slate-900 dark:text-slate-100' }, model.computer.title),
          h('p', { className: 'mt-1 text-xs text-slate-500 dark:text-slate-400', 'data-hm-team-browser-note': '' }, model.computer.note))
        : null)))
}

/* ── the page ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function TeamPage({ route, navigate, configStore = teamConfigStore, data, initialPanel }) {
  const { h, React } = client()
  const roster = data ?? defaultData()
  const configState = React.useSyncExternalStore(configStore.subscribe, configStore.getState, configStore.getState)
  const [panel, setPanel] = React.useState(() => teamPanelOf(initialPanel))
  const drawerRef = React.useRef(null)
  const focusDrawer = React.useRef(false)
  const query = route?.query ?? {}
  const scope = scopeOf(route)
  const tab = teamTabOf(query.tab)
  const agentId = typeof query.agent === 'string' ? query.agent : ''
  const wb = workbenchParse(query)
  const selectedThreadId = wb.open ? wb.threadId : undefined

  React.useEffect(() => {
    if (focusDrawer.current && drawerRef.current !== null && typeof drawerRef.current.focus === 'function') { focusDrawer.current = false; drawerRef.current.focus() }
  })

  if (route?.surfaceId === 'team-routing') {
    return h('section', { className: 'mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6', 'data-hm-team-page': 'routing', 'aria-labelledby': 'hm-title-team' },
      h('h1', { id: 'hm-title-team', className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Assignment routing'),
      h('div', { className: `${PANEL} flex flex-col gap-3`, role: 'note', 'data-hm-team-routing-note': '' },
        h('p', { className: TEXT }, 'Assignment routing (rules, pools, capacity, claims, recovery) is not built in this version, and the Team roster does not stand in for it.'),
        h('div', {}, h('button', { type: 'button', 'data-hm-team-back': '', onClick: () => navigate(teamPath({ ...route, query: {} }, {})), className: `inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 ${FOCUS}` }, 'Back to Team'))))
  }

  const configs = configState.configs
  const shared = { configs, scope }
  const rosterModel = teamRosterModel({ members: roster.members, agents: roster.agents, departments: roster.departments, playbooks: roster.playbooks, threads: roster.threads, ...shared, selectedThreadId })
  const mapModel = teamMapModel({ members: roster.members, agents: roster.agents, departments: roster.departments })
  const playbooksModel = teamPlaybooksModel({ playbooks: roster.playbooks, agents: roster.agents, ...shared })
  const tabs = teamTabsModel({ tab, playbookCount: playbooksModel.count })
  const agent = agentId === '' ? undefined : roster.agents.find(candidate => candidate.id === agentId)
  const agentScope = { ...scope, agentId }
  const drawer = agentId === '' ? null : teamDrawerModel({ agent, playbooks: roster.playbooks, config: configs[`${scope.workspaceId}:${scope.locationId}:${agentId}`], panel })

  const go = patch => navigate(teamPath(route, patch))
  const openChat = target => {
    openWorkbenchChatTab(target)
    navigate(buildPath({ ...scope, surfaceId: 'team', query: workbenchQuery(query, { open: true, tab: 'side_chat', threadId: target.threadId }) }))
  }
  const openDetails = id => { focusDrawer.current = true; setPanel('details'); go({ agent: id }) }
  const closeDrawer = () => go({ agent: undefined })
  const setTab = id => go({ tab: id === 'roster' ? undefined : id, agent: undefined })

  const header = h('header', { className: 'flex min-w-0 flex-wrap items-start justify-between gap-3' },
    h('div', { className: 'flex min-w-0 flex-col gap-1' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h('h1', { id: 'hm-title-team', className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Team & Hybrid Workforce'),
        h(SyntheticChip, {})),
      h('p', { className: TEXT }, 'Manage humans, AI agents, app permissions, and SOP playbooks.')),
    h('nav', { 'aria-label': 'Team views', className: SEG, 'data-hm-team-tabs': tab },
      tabs.map(item => h('button', { key: item.id, type: 'button', 'data-hm-team-tab': item.id, 'aria-current': item.current ? 'page' : undefined, onClick: () => setTab(item.id), className: `${TAB_BASE} ${item.current ? TAB_ON : TAB_OFF}` }, item.label))))

  const notices = h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-team-fixture-notice': TEAM_FIXTURE_LABEL },
    h('p', { className: SMALL }, TEAM_FIXTURE_NOTICE),
    h('p', { className: SMALL, 'data-hm-team-no-create': '' }, TEAM_FIXTURE_NO_CREATE))

  let body = null
  if (tab === 'roster') {
    const unplaced = rosterModel.unplaced
    body = h('div', { className: 'grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(260px,320px)]', 'data-hm-team-roster': '' },
      h('div', { className: 'flex min-w-0 flex-col gap-3' },
        h(PinnedList, { model: rosterModel, openChat }),
        rosterModel.sections.length === 0
          ? h('div', { className: `${PANEL}`, role: 'note', 'data-hm-team-empty': '' }, h('p', { className: TEXT }, 'No departments yet. This build has no way to add one.'))
          : rosterModel.sections.map(section => h(Department, { key: section.id, section, openChat, openDetails, drawerAgentId: agentId })),
        unplaced.people.length + unplaced.agents.length > 0
          ? h(Department, { section: { id: 'unplaced', name: 'Not in a department', people: unplaced.people, agents: unplaced.agents, empty: false }, openChat, openDetails, drawerAgentId: agentId })
          : null),
      drawer !== null
        ? h(AgentDrawer, {
          model: drawer, drawerRef, onPanel: setPanel, onClose: closeDrawer,
          onAutonomy: level => configStore.setAutonomy(agentScope, level),
          onPlaybook: (id, checked) => {
            const current = drawer.library.assignedIds
            configStore.setPlaybooks(agentScope, checked ? current.filter(entry => entry !== id) : [...current, id])
          },
          onBrowser: enabled => configStore.setBrowserEnabled(agentScope, enabled),
        })
        : h('aside', { className: `${PANEL} hidden text-sm text-slate-500 dark:text-slate-400 lg:block`, 'data-hm-team-drawer': 'none' }, 'Pick an agent to see its details.'))
  } else if (tab === 'map') {
    body = mapModel.empty
      ? h('div', { className: PANEL, role: 'note', 'data-hm-team-empty': '' }, h('p', { className: TEXT }, 'No departments yet. This build has no way to add one.'))
      : h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-team-map': '' },
        h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' },
          mapModel.rows.map(row => h('li', { key: row.id, 'data-hm-team-map-row': row.id, 'data-hm-humans': String(row.humans), 'data-hm-agents': String(row.agents), className: 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm' },
            h('p', { className: 'm-0 font-medium text-slate-900 dark:text-slate-100' }, row.name),
            h('p', { className: 'm-0 text-xs text-slate-500 dark:text-slate-400' }, row.label)))),
        h('p', { className: SMALL, 'data-hm-team-map-total': '' }, `Total: ${mapModel.totals.label}`))
  } else {
    body = playbooksModel.empty
      ? h('div', { className: PANEL, role: 'note', 'data-hm-team-empty': '' }, h('p', { className: TEXT }, 'No playbooks yet. This build has no way to add one.'))
      : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'data-hm-team-playbooks': String(playbooksModel.count) },
        playbooksModel.rows.map(book => h('li', { key: book.id, 'data-hm-team-playbook-row': book.id, className: 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm' },
          h('p', { className: 'm-0 font-medium text-slate-900 dark:text-slate-100' }, book.name),
          h('p', { className: 'm-0 break-words text-xs text-slate-500 dark:text-slate-400' }, book.instructions),
          h('p', { className: 'm-0 break-words text-xs text-slate-500 dark:text-slate-400', 'data-hm-team-assigned': book.id }, book.assignedLabel))))
  }

  return h('section', { className: 'mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6', 'data-hm-team-page': tab, 'aria-labelledby': 'hm-title-team' },
    header, notices, body)
}
