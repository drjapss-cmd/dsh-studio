/* View models for the DSH host capabilities in the HeyMogul experience. Pure: the components only render these, so every rule
   (what is enabled, what the reason is, which words describe the status) is tested in Node.

   `bridge` is the object from host-bridge.js (availability(id)); pass a stub in tests. */

import { GROUPS, HOST_CAPABILITIES, entryById } from './host-capabilities.js'
import { buildPath } from './routes.js'

export const STATUS_LABEL = Object.freeze({
  bridged: 'Opens in the DSH host',
  'host-only': 'Lives in the DSH host',
  'studio-native': 'Built into Studio',
  'config-only': 'Configuration, no screen',
})

/** What the single action button of an entry does. kind: bridge | navigate | none. A disabled action always carries its reason. */
export function actionFor(entry, bridge, scope) {
  if (entry.status === 'bridged') {
    const availability = bridge.availability(entry.id)
    return { kind: 'bridge', label: openLabel(entry), disabled: !availability.available, reason: availability.reason }
  }
  if (entry.status === 'studio-native' && entry.hm.surface === 'workspace-settings') {
    return { kind: 'navigate', label: 'Open in Workspace Settings', disabled: false, reason: '', path: buildPath({ ...scope, surfaceId: 'workspace-settings', query: entry.hm.query ?? {} }) }
  }
  if (entry.status === 'studio-native') return { kind: 'none', label: '', disabled: false, reason: '' }
  // host-only / config-only: there is nothing to open from here, and the text says where it is instead of a dead button
  return { kind: 'none', label: '', disabled: false, reason: '' }
}

const openLabel = entry => ({
  'conversation-view': 'Open the DSH conversation',
  'new-session': 'Start a new DSH session',
  'plugins-installed': 'Open Plugins',
  'plugin-configuration': 'Open this plugin in Plugins',
  'plugin-market': 'Open Plugins (then choose Discover)',
  'automation-tasks': 'Open Automation tasks',
}[entry.id] ?? `Open ${entry.label}`)

export function entryModel(entry, bridge, scope) {
  return {
    id: entry.id,
    group: entry.group,
    label: entry.label,
    description: entry.description,
    host: entry.host,
    status: entry.status,
    statusLabel: STATUS_LABEL[entry.status],
    note: entry.note ?? '',
    limit: entry.limit ?? '',
    semantics: entry.semantics ?? '',
    permission: entry.permission ?? '',
    action: actionFor(entry, bridge, scope),
    home: entry.hm.label,
  }
}

/** The "DSH host" pane: every group with its entries, optionally narrowed to one group (the account-menu rows deep-link to one). */
export function hostPaneModel(bridge, scope, { group = '' } = {}) {
  const groups = GROUPS.filter(item => group === '' || item.id === group)
  return {
    group,
    groups: groups.map(item => ({
      id: item.id,
      label: item.label,
      entries: HOST_CAPABILITIES.filter(entry => entry.group === item.id).map(entry => entryModel(entry, bridge, scope)),
    })).filter(item => item.entries.length > 0),
    total: HOST_CAPABILITIES.length,
    intro: 'These are the DSH host\'s own capabilities. Studio never replaces them: it opens them where the host allows it and says where they live where it does not.',
  }
}

/** Apps destination tabs. Each tab lists real capabilities; none is a static card. */
export const APPS_TAB_DEFS = Object.freeze([
  { id: 'apps', label: 'Apps' },
  { id: 'installed', label: 'Installed' },
  { id: 'marketplace', label: 'Marketplace' },
])
const APPS_TAB_ENTRIES = Object.freeze({
  installed: ['plugins-installed', 'plugin-configuration', 'plugin-inventory-settings', 'host-mcp', 'studio-featured-plugins'],
  marketplace: ['plugin-market'],
})

export function appsTabsModel(route, bridge, scope) {
  const active = APPS_TAB_DEFS.some(tab => tab.id === route.query?.tab) ? route.query.tab : 'apps'
  return {
    active,
    tabs: APPS_TAB_DEFS.map(tab => ({ ...tab, active: tab.id === active, path: buildPath({ ...scope, surfaceId: 'apps', query: tab.id === 'apps' ? {} : { tab: tab.id } }) })),
    entries: (APPS_TAB_ENTRIES[active] ?? []).map(id => entryModel(entryById(id), bridge, scope)),
    blurb: {
      apps: 'HeyMogul apps. The DSH host\'s plugins live under Installed and Marketplace.',
      installed: 'Every app installed in this DSH host: the built-in apps and the plugins, read from the host\'s own registry. Studio keeps no plugin list of its own; installing, enabling, disabling, updating and removing stay in the host Plugins page.',
      marketplace: 'Discover plugins in the DSH Plugin Market (plugin indexes). Installing always happens in the host, with the host\'s own confirmation; installed apps are in the Installed tab.',
    }[active],
  }
}

/** Automation (DSH) page: the host capability plus the explicit contrast with HeyMogul Routines. */
export function automationModel(bridge, scope) {
  return {
    entry: entryModel(entryById('automation-tasks'), bridge, scope),
    contrast: [
      { aspect: 'What it is', automation: 'A DSH Automation task: a scheduled instruction', routine: 'A HeyMogul Routine: a schedule-trigger record' },
      { aspect: 'What a run does', automation: 'Delivers the instruction as a message to a conversation (existing, new, or new each time)', routine: 'Fires a process: spawns a process_run' },
      { aspect: 'References', automation: 'A conversation / session and a workspace', routine: 'A process_id' },
      { aspect: 'Where it lives', automation: 'The DSH host (Automation tasks page, schedule_* tools)', routine: 'Processes → Routines (a later phase)' },
    ],
    routinesPath: buildPath({ ...scope, surfaceId: 'processes', query: { tab: 'routines' } }),
    note: 'They are different things with different owners. Automation tasks are never shown as Routines, and Routines are never run by the host scheduler from here.',
  }
}

/** Entries shown as bridged actions in the account menu / mobile sheet ("DSH host" group). */
export const HOST_MENU_IDS = Object.freeze(['conversation-view', 'new-session', 'plugins-installed', 'plugin-market', 'automation-tasks'])

export function hostMenuModel(bridge, scope) {
  return HOST_MENU_IDS.map(id => {
    const entry = entryById(id)
    const action = actionFor(entry, bridge, scope)
    // Only the parts that exist: an entry without a `limit` must not print the word "undefined".
    return { id, label: action.label, hint: [entry.host, entry.limit].filter(part => String(part ?? '').trim() !== '').join('. '), disabledReason: action.disabled ? action.reason : '' }
  })
}

/** The Chat destination's bridge card: Chat is ONE destination; the DSH conversation stays one click away. */
export function chatBridgeModel(bridge, scope) {
  return ['conversation-view', 'new-session', 'workspace-session-list'].map(id => entryModel(entryById(id), bridge, scope))
}
