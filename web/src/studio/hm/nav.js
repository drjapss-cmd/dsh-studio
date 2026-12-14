/* HeyMogul navigation model: the left rail, the More overflow and local pin-to-rail preferences.

   Pure (no React / window): the shell supplies the storage object, so this is tested in plain Node.

   Locked decisions (parity spec §1, §4.1):
     - Projects (`pm_project`) and Processes (`process`) are SEPARATE, always-present main destinations.
       NOTE: the prototype currently keeps Projects inside More; the owner decision above supersedes it.
     - Routines is NOT a rail item (it is a tab inside Processes).
     - Sites and Knowledge live in More and can be pinned to the rail; pinning is a local demo preference only. */

import { railBadges } from './fixtures.js'

/** iconKey is resolved to an icon by the shell (lucide names), so this file stays free of UI imports. */
export const CORE_RAIL = Object.freeze([
  /* Label renamed to "Command" by the owner (2026-12-13): the id, the surface and the iconKey stay "inbox", and so does the `/w/:ws/l/:loc/inbox` route (URL stability is a hard rule). */
  Object.freeze({ id: 'inbox', label: 'Command', surface: 'inbox', iconKey: 'Inbox', hint: 'Approvals, handoffs and tasks that need you' }),
  Object.freeze({ id: 'chat', label: 'Chat', surface: 'chat', iconKey: 'MessageSquare', hint: 'Direct and group sessions with agents' }),
  Object.freeze({ id: 'projects', label: 'Projects', surface: 'projects', iconKey: 'Folder', hint: 'Projects and their Board' }),
  Object.freeze({ id: 'processes', label: 'Processes', surface: 'processes', iconKey: 'Workflow', hint: 'Templates, Active Runs and Routines' }),
  Object.freeze({ id: 'team', label: 'Team', surface: 'team', iconKey: 'Users', hint: 'Roster, routing and capacity' }),
  Object.freeze({ id: 'apps', label: 'Apps', surface: 'apps', iconKey: 'LayoutGrid', hint: 'App directory' }),
])

export const OVERFLOW_MODULES = Object.freeze([
  Object.freeze({ id: 'sites', label: 'Sites', surface: 'sites', iconKey: 'Globe', desc: 'Custom sites & portfolio dashboards' }),
  Object.freeze({ id: 'knowledge', label: 'Knowledge', surface: 'knowledge', iconKey: 'BookOpen', desc: 'Wiki, Drive & connected sources' }),
  Object.freeze({ id: 'automation', label: 'Automation', surface: 'automation', iconKey: 'Clock', desc: 'DSH Automation tasks: scheduled messages to conversations' }),
])

export const OVERFLOW_IDS = Object.freeze(OVERFLOW_MODULES.map(entry => entry.id))
export const CORE_IDS = Object.freeze(CORE_RAIL.map(entry => entry.id))

export const PREF_KEYS = Object.freeze({ pinned: 'hm.demo.pinnedOverflow', shell: 'hm.demo.shell' })
export const SHELL_MODES = Object.freeze(['heymogul', 'classic'])

/** Keep only known overflow ids, once each, in overflow-menu order (so the rail order is stable no matter the pin order). */
export function sanitizePinned(value) {
  const wanted = new Set(Array.isArray(value) ? value.map(String) : [])
  return OVERFLOW_IDS.filter(id => wanted.has(id))
}

function readJson(storage, key) {
  try {
    const raw = storage?.getItem?.(key)
    return raw === null || raw === undefined ? undefined : JSON.parse(raw)
  } catch { return undefined }
}

function writeJson(storage, key, value) {
  try { storage?.setItem?.(key, JSON.stringify(value)); return true } catch { return false }
}

export const loadPinned = storage => sanitizePinned(readJson(storage, PREF_KEYS.pinned))

/** Returns the new pinned list. A core destination can never be pinned/unpinned (it is not overflow), so Projects and Processes stay put. */
export function togglePinned(current, id) {
  if (!OVERFLOW_IDS.includes(id)) return sanitizePinned(current)
  const set = new Set(sanitizePinned(current))
  if (set.has(id)) set.delete(id)
  else set.add(id)
  return sanitizePinned([...set])
}

export function savePinned(storage, pinned) {
  return writeJson(storage, PREF_KEYS.pinned, sanitizePinned(pinned))
}

export function loadShellMode(storage) {
  const value = readJson(storage, PREF_KEYS.shell)
  return SHELL_MODES.includes(value) ? value : 'heymogul'
}

export function saveShellMode(storage, mode) {
  return SHELL_MODES.includes(mode) ? writeJson(storage, PREF_KEYS.shell, mode) : false
}

/** Rail items for the desktop rail: the core destinations, then pinned overflow modules, each with its (fixture-derived) badge. */
export function railItems({ pinned = [], badges = railBadges() } = {}) {
  const pins = sanitizePinned(pinned)
  const core = CORE_RAIL.map(entry => ({ ...entry, kind: 'core', badge: badges[entry.id] ?? 0 }))
  const extra = OVERFLOW_MODULES.filter(entry => pins.includes(entry.id)).map(entry => ({ ...entry, kind: 'pinned', badge: badges[entry.id] ?? 0 }))
  return [...core, ...extra]
}

/** What More lists: every overflow module with its pin state. */
export function moreItems({ pinned = [] } = {}) {
  const pins = sanitizePinned(pinned)
  return OVERFLOW_MODULES.map(entry => ({ ...entry, pinned: pins.includes(entry.id) }))
}

/** Which rail item (or More) is highlighted for a surface's `rail` id: a pinned module lights its own button, otherwise More. */
export function activeRailId(railId, pinned = []) {
  if (railId === '' || railId === undefined) return ''
  if (CORE_IDS.includes(railId)) return railId
  return sanitizePinned(pinned).includes(railId) ? railId : 'more'
}

/** Mobile bottom navigation: the core destinations plus More (which also holds Sites, Knowledge and the account/settings entries). */
export function mobileItems({ badges = railBadges() } = {}) {
  return CORE_RAIL.map(entry => ({ ...entry, badge: badges[entry.id] ?? 0 }))
}

/** Account menu entries. Every row opens a real destination: none is a dead placeholder.
 *  The three that the prototype shows as separate settings pages land on the DSH host pane, which lists where each host setting lives
 *  (and bridges what the host lets a plugin open). Workspace Settings opens Studio's own settings. */
export const ACCOUNT_MENU = Object.freeze([
  Object.freeze({ id: 'personal-settings', label: 'Personal Settings', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'settings' }), reason: '', hint: 'Appearance, language, shortcuts (DSH host Settings → General)' }),
  Object.freeze({ id: 'platform-admin', label: 'Platform Admin', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'plugins' }), reason: '', hint: 'Plugins, Plugin Market, models (DSH host)' }),
  Object.freeze({ id: 'account-settings', label: 'Account Settings', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'settings' }), reason: '', hint: 'Account and sign-in (DSH host Settings → Account)' }),
  Object.freeze({ id: 'workspace-settings', label: 'Workspace Settings', result: 'navigate', surface: 'workspace-settings', reason: '', hint: 'Studio settings: team, integrations, operations, security' }),
])
