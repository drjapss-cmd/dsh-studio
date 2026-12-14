/* The rail's decisions as PURE data (no React, no window, no host objects; inputs are never mutated): the item model, which item is active, what a click does, the
   keyboard model, flyout eligibility, and the content of the two flyouts built from REAL host data when there is some and a truthful empty state when there is not.
   Visual authority is the website (PillarRail / GlobalRail / ShellBottomBar / RailPeekFlyout); the views are rail-views.js and rail-flyout.js. */

import { RAIL_PHONE_BELOW, RAIL_WIDTH } from './rail-mode.js'
import { FALLBACK_PANEL_ID, NATIVE_PANELS, panelById, panelIdForRoute } from './native-panels.js'
import { rowLabel } from './native-icon.js'
import { peekPanelsWithFlyout } from './peek-store.js'
import { pinnablePanels } from './pin-store.js'
import { CHAT_MENU_EMPTY, chatMenuModel } from './chat-menu.js'
import { APPS_TAB_DEFS } from './host-model.js'
import { appsDirectoryModel } from './scaffold-model.js'
import { DEFAULT_SCOPE } from './scope.js'
import { buildPath, parsePath, toHash } from './routes.js'
import { APP_PIN_NOTE, appShows, appTarget } from './app-registry.js'

/** The nav landmark's name (owner brief). The rail and the phone bar share it: only one of them is on screen. */
export const RAIL_NAV_LABEL = 'HeyMogul'
export const RAIL_FLYOUT_LABELS = Object.freeze({ chat: 'Chat menu', apps: 'Apps menu' })
export const RAIL_ROSTER_EMPTY = 'No agent roster is connected in this preview'
export const RAIL_APPS_STUB = 'App directory preview'
export const RAIL_UNNAMED_WORKSPACE = 'Unnamed workspace'

/** The count the badge prints: the real number, '99+' beyond (the website prints the number; a 16px bubble cannot hold more). Nothing at 0 / NaN. */
export function railCountText(count) {
  const n = Math.trunc(Number(count))
  if (!Number.isFinite(n) || n <= 0) return ''
  return n > 99 ? '99+' : String(n)
}

/** The scope (workspace / location) of the current address, else the default scope. The rail never invents a scope. */
export function railScopeFrom(hash) {
  const route = parsePath(hash)
  return route.ok === true ? { workspaceId: route.workspaceId, locationId: route.locationId } : { ...DEFAULT_SCOPE }
}

/**
 * Which rail item is highlighted. `override` is the item a click chose that has no `#hm:` route of its own (Chat opens the host Conversation); otherwise the route's
 * surface decides. A surface with no rail destination (Automation, Sites, Knowledge, Workspace settings) highlights nothing: the rail never claims what it does not own.
 */
export function railActiveId({ route = null, override = '' } = {}) {
  if (panelById(override) !== undefined) return override
  const id = route?.ok === false ? FALLBACK_PANEL_ID : panelIdForRoute(route)
  return panelById(id) === undefined ? '' : id
}

/** An override is only valid at the address it was made at: any later navigation (a link, back, a deep link) drops it. */
export const railOverrideFor = (record, hash) => (record !== null && record !== undefined && record.hash === hash ? String(record.id ?? '') : '')

/**
 * The six items, in NATIVE_PANELS order, with everything a view needs. `href` is a real `#hm:` link (middle-click, copy link, no-JS) to the destination's front door
 * in the current scope; a click is handled by railPlanClick instead.
 */
export function railModelItems({ badges = {}, route = null, override = '', scope = DEFAULT_SCOPE, apps = null } = {}) {
  /* `apps` = the registry's PINNED apps (app-registry.js railApps): a core app that is not pinned is not drawn, a pinned app-like entry / plugin panel is drawn after the core ones. null = the six, as before. */
  const rail = apps === null ? null : new Set(apps.map(app => app.id))
  const extras = apps === null ? [] : apps.filter(app => app.kind !== 'core')
  const lit = extras.find(app => appShows(app, route))?.id ?? ''
  const active = lit === '' ? railActiveId({ route, override }) : ''
  const core = NATIVE_PANELS.filter(panel => rail === null || rail.has(panel.rail)).map((panel, index) => {
    const count = Number(badges?.[panel.rail] ?? 0)
    return {
      id: panel.id, rail: panel.rail, label: panel.label, hint: panel.hint, iconKey: panel.iconKey, index,
      count: Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0,
      countText: railCountText(count),
      ariaLabel: rowLabel(panel, count),
      active: panel.id === active,
      href: toHash(buildPath({ workspaceId: scope.workspaceId, locationId: scope.locationId, surfaceId: panel.surface })),
      flyout: peekPanelsWithFlyout.includes(panel.rail),
      pinnable: pinnablePanels.includes(panel.rail),
    }
  })
  return [...core, ...extras.map((app, at) => ({
    id: `app:${app.id}`, rail: app.id, appId: app.id, label: app.label, hint: app.hint ?? '', iconKey: app.iconKey, index: core.length + at, count: 0, countText: '', ariaLabel: app.label,
    active: app.id === lit, href: appTarget(app, scope).href, flyout: false, pinnable: false,
  }))]
}

/** Does hovering / focusing this item open a flyout? (Chat and Apps only: the website's two.) */
export const railHasFlyout = railId => peekPanelsWithFlyout.includes(railId)

/**
 * What a click on an item does. `pinned` is the pin store's state { pinned, panel }.
 *   select        a panel id for ctx.layout.selectPanel, `null` for the host Conversation (Chat), or undefined for "stay"
 *   frontDoor     also move the address to the destination's front door (the item is already the open panel: the website's Link goes to the pillar root)
 *   pin           'set' | 'unset' | 'none' for the pin store; pinPanel names the panel for 'set'
 *   override      the item to highlight although no route says so ('' clears it)
 * Chat: the page IS the host Conversation (selectPanel(null)); the host sidebar stays visible and already lists sessions and workspaces, so the pin is only recorded.
 * Apps: pins the left panel inside our own page; a second click while it is pinned and open closes it and stays (the website's toggle).
 */
export function railPlanClick({ panelId, activeId = '', pinned = { pinned: false, panel: null } } = {}) {
  const panel = panelById(panelId)
  if (panel === undefined) return { known: false, select: undefined, frontDoor: false, pin: 'none', pinPanel: null, override: '', preventDefault: true }
  const base = { known: true, frontDoor: false, pin: 'none', pinPanel: null, override: '', preventDefault: true }
  if (panel.rail === 'chat') return { ...base, select: null, pin: 'set', pinPanel: 'chat', override: panel.id }
  if (panel.rail === 'apps') {
    if (pinned?.pinned === true && pinned.panel === 'apps' && activeId === panel.id) return { ...base, select: undefined, pin: 'unset' }
    return { ...base, select: panel.id, frontDoor: activeId === panel.id, pin: 'set', pinPanel: 'apps' }
  }
  return { ...base, select: panel.id, frontDoor: activeId === panel.id }
}

/**
 * Keyboard on the rail (and the phone bar). Arrows (and Home / End) move focus, wrapping; Enter / Space open the focused item; Escape closes a flyout.
 *   { type: 'focus', index } | { type: 'open' } | { type: 'close' } | null
 */
export function railKeyAction(key, { index = 0, count = 0, flyoutOpen = false } = {}) {
  const n = Math.trunc(Number(count))
  if (key === 'Escape') return flyoutOpen === true ? { type: 'close' } : null
  if (key === 'Enter' || key === ' ') return { type: 'open' }
  if (!Number.isFinite(n) || n <= 0) return null
  const at = Math.min(Math.max(Math.trunc(Number(index)) || 0, 0), n - 1)
  if (key === 'ArrowDown' || key === 'ArrowRight') return { type: 'focus', index: (at + 1) % n }
  if (key === 'ArrowUp' || key === 'ArrowLeft') return { type: 'focus', index: (at - 1 + n) % n }
  if (key === 'Home') return { type: 'focus', index: 0 }
  if (key === 'End') return { type: 'focus', index: n - 1 }
  return null
}

/**
 * The sidebar toggle at the top of the rail (the website's ShellSidebarToggle): it drives the HOST's own sidebar. `expanded` is what the host column is now.
 * `visible` is the ONE-toggle rule: while the host column is expanded the host draws its own toggle next to its logo, so ours is hidden (two would be visible);
 * while it is collapsed the host's is gone and ours is the only way back in.
 */
export function railToggleModel({ expanded, available }) {
  const on = expanded === true
  return { label: on ? 'Close the sidebar' : 'Open the sidebar', expanded: on, visible: !on, disabled: available !== true, reason: available === true ? '' : 'The host does not expose its sidebar toggle in this runtime.' }
}

/** The tablist inside the Chat flyout (Sessions | Roster): Left / Right (wrapping), Home and End move AND select (automatic activation). Returns the target index, or null for any other key. */
export function railTabKeyTarget(key, { index = 0, count = 0 } = {}) {
  const n = Math.trunc(Number(count))
  if (!Number.isFinite(n) || n <= 0) return null
  const at = Math.min(Math.max(Math.trunc(Number(index)) || 0, 0), n - 1)
  if (key === 'ArrowRight') return (at + 1) % n
  if (key === 'ArrowLeft') return (at - 1 + n) % n
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  return null
}

/** The flyout's box margin from the viewport edges, and its width (the website's `w-[280px]`). */
export const RAIL_FLYOUT_MARGIN = 8
export const RAIL_FLYOUT_WIDTH = 280

const finite = (value, fallback) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : fallback)

/**
 * Where the hover flyout goes (PURE). It sits to the right of the rail (`left` = the rail's right edge) with its TOP aligned to the hovered item's top, and always stays
 * fully inside the viewport (at least `margin` from every edge):
 *   - it would overflow the bottom  -> it flips upward: its BOTTOM aligns with the item's bottom;
 *   - it is taller than the viewport allows -> it takes the whole height between the margins (`maxHeight`) and scrolls inside;
 *   - the item is scrolled out of view (above or below) -> the box is clamped to the nearest edge instead of following it off screen.
 * `anchor` is the item's { top, bottom } rect (viewport coordinates); a missing anchor puts the box at the top margin. `height` is the flyout's own measured height.
 * Returns { left, top, maxHeight, flipped }: whole pixels (`maxHeight` is null when the viewport height is unknown).
 */
export function railFlyoutPlacement({ anchor = null, railRight = 64, height = 0, viewport = { height: 0 }, margin = RAIL_FLYOUT_MARGIN } = {}) {
  const gap = Math.max(0, finite(margin, RAIL_FLYOUT_MARGIN))
  const viewH = Math.max(0, finite(viewport?.height, 0))
  const left = Math.round(finite(railRight, RAIL_WIDTH))
  // An unknown viewport (0 / missing) cannot be clamped to: stay beside the item, no height limit (the CSS fallback `max-h-[calc(100svh-16px)]` still applies).
  if (viewH <= 0) return { left, top: Math.round(Math.max(finite(anchor?.top, gap), gap)), maxHeight: null, flipped: false }
  const room = Math.max(0, viewH - 2 * gap)
  const own = Math.min(Math.max(0, finite(height, 0)), room)
  const itemTop = finite(anchor?.top, gap)
  const itemBottom = finite(anchor?.bottom, itemTop)
  const flipped = itemTop + own > viewH - gap
  const wanted = flipped ? itemBottom - own : itemTop
  const top = Math.min(Math.max(wanted, gap), Math.max(gap, viewH - gap - own))
  return { left, top: Math.round(top), maxHeight: Math.round(room), flipped }
}

/** The phone bar draws only on a phone: the host is in its drawer mode AND the viewport is narrower than `below` (768). An unknown width trusts the host's drawer flag. */
export function railBarVisible({ drawer, width, below = RAIL_PHONE_BELOW } = {}) {
  if (drawer !== true) return false
  const w = Number(width)
  return !Number.isFinite(w) || w < below
}

/* ── the Chat flyout: REAL host data when there is some ─────────────────────────────────────────────────────────────────────────────────────────────────── */

const text = value => (value === undefined || value === null ? '' : String(value).trim())

/** The items of a host store snapshot, whatever shape it has: `items`, or `ids` resolved through `byId` / `entities` / `map` (object or Map). Never throws. */
export function railSnapshotItems(snapshot) {
  if (snapshot === null || typeof snapshot !== 'object') return { items: [], unresolved: 0 }
  if (Array.isArray(snapshot.items)) return { items: snapshot.items.filter(item => item !== null && typeof item === 'object'), unresolved: 0 }
  const ids = Array.isArray(snapshot.ids) ? snapshot.ids : []
  const source = snapshot.byId ?? snapshot.entities ?? snapshot.map ?? null
  const items = []
  for (const id of ids) {
    let item
    try { item = source instanceof Map ? source.get(id) : (typeof source?.get === 'function' ? source.get(id) : source?.[id]) } catch { item = undefined }
    if (item !== null && typeof item === 'object') items.push(item.id === undefined ? { ...item, id } : item)
  }
  return { items, unresolved: ids.length - items.length }
}

/** Host session -> the chat-menu shape. The agent is the session's `agentPreset` (projectionValues.agentPreset, as the host projects it) and nothing else. */
export function railReadSessions(snapshot, workspaces = []) {
  const names = new Map(workspaces.map(workspace => [workspace.id, workspace.name]))
  const read = railSnapshotItems(snapshot)
  const sessions = read.items.map(item => {
    const workspaceId = text(item.workspaceId ?? item.workspace?.id)
    return {
      id: text(item.id ?? item.sessionId),
      title: text(item.title ?? item.name),
      agentId: text(item.projectionValues?.agentPreset ?? item.agentPreset),
      workspaceId,
      // A workspace the host did not name is called "Unnamed workspace": the flyout groups by this label, and its fallback would otherwise print the raw id (owner rule: no raw ids).
      workspaceName: names.get(workspaceId) || (workspaceId === '' ? '' : RAIL_UNNAMED_WORKSPACE),
      updatedAt: item.updatedAt ?? item.lastActiveAt ?? item.updated ?? '',
    }
  }).filter(session => session.id !== '')
  return { sessions, unresolved: read.unresolved }
}

export function railReadWorkspaces(snapshot) {
  return railSnapshotItems(snapshot).items.map(item => ({ id: text(item.workspaceId ?? item.id), name: text(item.name ?? item.title ?? item.label) })).filter(item => item.id !== '')
}

/**
 * Chat panel content. Agents are exactly the distinct `agentPreset` ids of the host's sessions (never a made-up person); groups and people do not exist in the host,
 * so they are not shown. The Roster tab says plainly when there is no roster. `unresolved` > 0 means the host listed sessions this reader could not open: said, not hidden.
 *
 * The owner's v2 layout (chat-menu.js) needs the browser's own state too: `query` (the search box), `starred` (the localStorage preference), `counts` (the rail's
 * Inbox count), `channels` (real group conversations, none today) and `inbox` (the selected Inbox row). All are optional and plain; nothing here reads storage or
 * the host. `inputs` carries the same plain data through for the panel, which re-runs the model when that state changes (rail-flyout.js). */
export function railChatModel({
  sessionsSnapshot = null, workspacesSnapshot = null, tab = 'sessions', selectedAgentId = '', formatUpdated,
  query = '', starred = [], counts = {}, channels = [], inbox = '', agentPreset = '',
} = {}) {
  const workspaces = railReadWorkspaces(workspacesSnapshot)
  const { sessions, unresolved } = railReadSessions(sessionsSnapshot, workspaces)
  const presets = [...new Set(sessions.map(session => session.agentId).filter(id => id !== ''))].sort()
  const people = presets.map(id => ({ id, name: id, kind: 'agent', role: 'Agent preset', group: 'Agents' }))
  const inputs = { tab, people, sessions, selectedAgentId, formatUpdated, query, starred, counts, channels, inbox, agentPreset }
  const model = chatMenuModel(inputs)
  if (tab === 'roster' && model.empty !== null && model.empty.reason === CHAT_MENU_EMPTY.roster) model.empty = { reason: RAIL_ROSTER_EMPTY }
  const note = unresolved > 0 ? `${unresolved} session${unresolved === 1 ? '' : 's'} could not be read from the host in this preview.` : ''
  return { ...model, note, counts: { sessions: sessions.length, agents: presets.length }, inputs }
}

/** The Apps tab of an address ('apps' | 'installed' | 'marketplace'), or '' when the address is not the Apps destination. */
export function railAppsActiveTab(route) {
  if (route === null || route === undefined || route.ok === false || route.surfaceId !== 'apps') return ''
  const tab = String(route.query?.tab ?? '')
  return APPS_TAB_DEFS.some(def => def.id === tab) ? tab : 'apps'
}

/* ── the Apps flyout / pinned panel: the existing Apps surface ─────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Search box + Views + Categories. Views are the Apps destination's own tabs; the app list is the existing directory (one real app today). There are NO categories in the
 * data, so the Categories block is the website's "All Categories" row plus the labelled stub; nothing is invented. `query` filters Views and apps (case-insensitive).
 * `activeTab` is the Apps tab the current address shows ('' when the address is not the Apps page): that view is drawn selected (railAppsActiveTab).
 */
export function railAppsModel({ scope = DEFAULT_SCOPE, query = '', activeTab = '' } = {}) {
  const needle = text(query).toLowerCase()
  const match = label => needle === '' || label.toLowerCase().includes(needle)
  const where = { workspaceId: scope.workspaceId, locationId: scope.locationId }
  const views = APPS_TAB_DEFS.filter(tab => match(tab.label)).map(tab => ({
    id: tab.id, label: tab.label, path: buildPath({ ...where, surfaceId: 'apps', query: tab.id === 'apps' ? {} : { tab: tab.id } }), selected: activeTab !== '' && tab.id === activeTab,
  }))
  const directory = appsDirectoryModel(scope)
  const apps = directory.cards.filter(card => match(card.title)).map(card => ({
    id: card.id, label: card.title, path: card.pages[0]?.path ?? buildPath({ ...where, surfaceId: 'apps' }),
  }))
  return {
    views, apps,
    categories: [{ id: 'all', label: 'All Categories', selected: true }],
    stub: RAIL_APPS_STUB,
    stubNote: 'Categories are not connected yet. Only the apps and views above are real.',
    empty: views.length === 0 && apps.length === 0 ? `Nothing matches "${text(query)}".` : '',
  }
}

/* ── the rail's `More` entry and its menu ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/* Website: PillarRail builds the `•••` entry (label "More", MoreHorizontal, testId global-rail-overflow, slate active tone, aria-expanded) right after the destinations and opens a
   popover beside the rail (`fixed left-[64px] ml-2 w-64 rounded-2xl …`); ShellBottomBar carries a seventh "More" toggle. What the website lists in it (Sites, Knowledge, "Pin to Rail") is
   HeyMogul-specific and lives in the account menu here; THIS menu is the DSH HOST's own More menu (dsh-client-ui-entry-customization): "Browse other plugins" and "Create your plugin",
   plus the host's own "Plugins" and "Automation tasks" rows, which rail composition hides from the host sidebar (rail-host-rows.js) and offers here instead. */
export const RAIL_MORE_LABEL = 'More'
export const RAIL_MORE_NOTE = 'The DSH host\'s own More menu'
/** What the host's "Create your plugin" row runs, copied from dsh-client-ui-entry-customization (client/index.ts createPlugin, region "sidebar"):
 *  `ctx.uiWorkspace.startSession(undefined, { agentPreset: 'cordis', prompt: t('createPrompt.sidebar'), whenDraftExists: 'append' })`. `cordis` is the host's Creator preset (its analytics
 *  call it "creator"); the English copy of the prompt is used because this rail has no access to the host's locale service. The host does NOT check that the preset exists: without it the
 *  host's Workspace shows its own creation-failure notice, and so would this (nothing is hidden). */
export const RAIL_CREATE_PLUGIN = Object.freeze({ agentPreset: 'cordis', prompt: 'Create a DSH plugin with a left sidebar entry.', whenDraftExists: 'append' })
/** The inventory entries the rows run through the host bridge (host-capabilities.js), or null for the runtime-only Creator action. */
export const RAIL_MORE_ENTRIES = Object.freeze({ plugins: 'plugins-installed', 'automation-tasks': 'automation-tasks', 'browse-plugins': 'plugins-installed', 'create-plugin': null })

const UNAVAILABLE = 'The host did not say why.'
const availabilityOf = value => ({ available: value?.available === true, reason: value?.available === true ? '' : text(value?.reason) || UNAVAILABLE })

/** Is the `uiWorkspace.startSession` call there? (the only thing "Create your plugin" needs; the Creator preset itself is the host's to check). */
export function railCreateAvailability(uiWorkspace) {
  if (uiWorkspace !== null && uiWorkspace !== undefined && typeof uiWorkspace.startSession === 'function') return { available: true, reason: '' }
  return { available: false, reason: 'The host service "uiWorkspace" is not available in this runtime, so a Creator session cannot be started from here. Use "Create your plugin" in the host sidebar\'s More menu.' }
}

/** The More entry as the rail / bar draw it (the website's `•••` toggle: a control, so it never claims aria-current). */
export function railMoreEntry({ open = false } = {}) {
  const expanded = open === true
  return { id: 'more', rail: 'more', label: RAIL_MORE_LABEL, ariaLabel: RAIL_MORE_LABEL, iconKey: 'MoreHorizontal', haspopup: 'menu', expanded, active: expanded }
}

/**
 * The menu (owner change 2026-12-13): the host's own "Plugins", "Automation tasks" and "More" rows are hidden from the host sidebar in rail composition, so THIS menu is where they live, always:
 *   - "Plugins": clicking the row opens the host Plugins page (`pluginNavigation.openList()`); it carries a SUBMENU with the host More menu's two actions, "Browse other plugins" (the same
 *     openList) and "Create your plugin" (the Creator draft). Submenu: ArrowRight / the chevron / hover open it.
 *   - "Automation tasks": the host's Automation tasks panel (`layout.selectPanel('schedules')`).
 * `plugins` / `automation` / `browse` / `create` are { available, reason } (the host bridge's availability). An unavailable row is DISABLED and says why, as text; a disabled "Plugins" row can
 * still open its submenu (the Creator action may be available while the Plugins page is not). Rows with a submenu carry it as `submenu: { id, label, rows }`; other rows have `submenu: null`.
 */
export function railMoreModel({ plugins, automation, browse, create, panels = [], apps = [], pins = null } = {}) {
  const row = (id, label, iconKey, availability, extra = {}) => {
    const state = availabilityOf(availability)
    return { id, label, iconKey, disabled: !state.available, reason: state.reason, submenu: null, ...extra }
  }
  const submenu = { id: 'plugins-submenu', label: 'Plugins', rows: [row('browse-plugins', 'Browse other plugins', 'Puzzle', browse), row('create-plugin', 'Create your plugin', 'Plus', create)] }
  /* Plugin-added host sidebar panels ("Plugin Market" and any other plugin that registers a sidebar.panellist row): the host sidebar
     row is hidden in rail composition (rail-host-rows.js) and the panel is listed here instead (owner, 2026-12-14). Each row carries
     its host panel id so the pick can select that main panel. */
  const panelRows = (Array.isArray(panels) ? panels : [])
    .filter(panel => panel !== null && typeof panel === 'object' && typeof panel.id === 'string' && panel.id !== '')
    .map(panel => ({
      id: `panel:${panel.id}`,
      panelId: panel.id,
      label: typeof panel.label === 'string' && panel.label !== '' ? panel.label : panel.id,
      iconKey: typeof panel.iconKey === 'string' && panel.iconKey !== '' ? panel.iconKey : 'Puzzle',
      disabled: panel.available !== true,
      reason: panel.available === true ? '' : (typeof panel.reason === 'string' && panel.reason !== '' ? panel.reason : 'This host panel cannot be opened from here.'),
      submenu: null,
    }))
  /* Apps the rail does not hold (app-registry.js: the unpinned ones, host entries excluded: Plugins / Automation tasks are rows of their own above) and ONE "Pin to rail" row that opens the
     pin list: a menuitemcheckbox per pinnable app (checked = on the rail). Pinning moves an app between the rail and this menu and nothing else (APP_PIN_NOTE). */
  const appRows = (Array.isArray(apps) ? apps : []).map(app => ({ id: `app:${app.id}`, appId: app.id, label: app.label, iconKey: app.iconKey, note: `${app.stub === true ? 'Preview. ' : ''}${app.hint ?? ''}`, disabled: false, reason: '', submenu: null, group: null }))
  const pinRows = pins === null ? [] : [{
    id: 'pin-to-rail', label: 'Pin to rail', iconKey: 'PanelLeft', disabled: false, reason: '', submenu: null,
    group: { id: 'hm-rail-pins', open: pins.open === true, note: APP_PIN_NOTE, rows: pins.open === true ? pins.items.map(item => ({ id: `pin:${item.id}`, appId: item.id, label: item.label, checked: item.pinned === true, iconKey: item.pinned === true ? 'Check' : 'Plus', disabled: false, reason: '', submenu: null, group: null })) : [] },
  }]
  return { label: RAIL_MORE_LABEL, note: RAIL_MORE_NOTE, rows: [row('plugins', 'Plugins', 'Puzzle', plugins, { submenu }), row('automation-tasks', 'Automation tasks', 'Clock', automation), ...panelRows, ...appRows, ...pinRows] }
}

/** Every actionable row in reading order: top rows, each followed by its submenu rows. */
export const railMoreAllRows = model => (model?.rows ?? []).flatMap(row => [row, ...(row.submenu?.rows ?? []), ...(row.group?.rows ?? [])])

/** The one row a pick would run, or null when the id is unknown or the row is disabled (a disabled row does nothing; its reason is already on screen). */
export function railMorePick(model, rowId) {
  const row = railMoreAllRows(model).find(candidate => candidate.id === rowId)
  return row === undefined || row.disabled ? null : row
}

/**
 * Keyboard inside the open menu (and Tab / Escape anywhere while it is open). The caller says which list the focused row belongs to:
 *   index / count   the focused row's place in its OWN list: the top rows, or the submenu's rows (desktop); the one flat list of every row (`inline`, the phone's expandable group)
 *   isSub           the focused row is a submenu row
 *   hasSubmenu      the focused row has a submenu;  submenuOpen: it is open
 * Returns { type: 'focus', index } | { type: 'activate', index } | { type: 'openSub' } | { type: 'closeSub', focusParent } | { type: 'close', restoreFocus } | null.
 * Arrows (and Home / End) move within the list, wrapping; from "no row focused" (index -1) Down goes to the first and Up to the last. Enter / Space activate the focused row.
 * ArrowRight on a row with a submenu opens it and focuses its first row; ArrowLeft in the submenu closes it and puts focus on the parent row. Escape closes the SUBMENU first (focus to the parent when it
 * was inside it), a second Escape closes the menu and returns focus to the control that opened it. Tab closes the menu and puts focus back on that control first, so the Tab continues from there.
 */
export function railMoreKeyAction(key, { index = -1, count = 0, isSub = false, hasSubmenu = false, submenuOpen = false } = {}) {
  if (key === 'Escape' || key === 'Esc') return submenuOpen === true ? { type: 'closeSub', focusParent: isSub === true } : { type: 'close', restoreFocus: true }
  if (key === 'Tab') return { type: 'close', restoreFocus: true }
  if (key === 'ArrowRight' && hasSubmenu === true && isSub !== true) return { type: 'openSub' }
  if (key === 'ArrowLeft' && isSub === true) return { type: 'closeSub', focusParent: true }
  const n = Math.trunc(Number(count))
  if (!Number.isFinite(n) || n <= 0) return null
  const at = Math.trunc(Number(index))
  const known = Number.isFinite(at) && at >= 0 && at < n
  if (key === 'ArrowDown') return { type: 'focus', index: known ? (at + 1) % n : 0 }
  if (key === 'ArrowUp') return { type: 'focus', index: known ? (at - 1 + n) % n : n - 1 }
  if (key === 'Home') return { type: 'focus', index: 0 }
  if (key === 'End') return { type: 'focus', index: n - 1 }
  if ((key === 'Enter' || key === ' ') && known) return { type: 'activate', index: at }
  return null
}

/** A mouse click opens the menu without moving focus; a keyboard activation (a click event with `detail` 0) puts focus on the first row, like the website. */
export const railMoreOpenedByKeyboard = event => Number(event?.detail) === 0

/**
 * Close rules for the open menu, from one event: Escape and Tab (railMoreKeyAction), a pointer press outside BOTH the menu and its trigger (the trigger toggles on its own: closing here too
 * would reopen it on the same click), and any change of the address. `kind` is 'key' | 'pointer' | 'route'.
 */
export function railMoreClosesOn({ kind, key = '', insideMenu = false, onTrigger = false } = {}) {
  if (kind === 'key') return key === 'Escape' || key === 'Esc' || key === 'Tab'
  if (kind === 'pointer') return insideMenu !== true && onTrigger !== true
  return kind === 'route'
}

/** How the menu is placed: beside the rail (the website's `left-[64px] ml-2`: the flyout's rule plus an 8px gap) on a desktop, above the bar's More item on a phone. */
export const RAIL_MORE_GAP = 8
export function railMorePlacement({ kind = 'rail', anchor = null, railRight = RAIL_WIDTH, height = 0, viewport = { height: 0 } } = {}) {
  // 'bar' is the phone: above the bar, and the Plugins submenu is an indented group INSIDE the menu (no room beside it). 'rail' is the desktop; its submenu is placed with the same rule beside the menu.
  if (kind === 'bar') return { kind: 'bar', right: RAIL_MORE_GAP, bottomOffset: RAIL_MORE_GAP }
  const placed = railFlyoutPlacement({ anchor, railRight, height, viewport })
  return { kind: 'rail', left: placed.left + RAIL_MORE_GAP, top: placed.top, maxHeight: placed.maxHeight, flipped: placed.flipped }
}

/** The line shown inside the menu when a host call fails or is refused, so the failure is never hidden. */
export const railMoreFailureText = (row, message) => `"${row?.label ?? 'This action'}" did not work: ${text(message) || 'the host reported an error without a message'}.`
