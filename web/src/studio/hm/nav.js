/* HeyMogul navigation model: the six core destinations, the More modules and the account menu.

   Pure (no React / window), so this is tested in plain Node. Since D22 there are no pin-to-rail preferences and no in-page rail or bottom bar:
   the rail drawn in the host sidebar (rail-views.js) and the fallback host rows read CORE_RAIL; More lives in the rail and the account menu.

   Locked decisions (parity spec §1, §4.1):
     - Projects (`pm_project`) and Processes (`process`) are SEPARATE, always-present main destinations.
       NOTE: the prototype currently keeps Projects inside More; the owner decision above supersedes it.
     - Routines is NOT a rail item (it is a tab inside Processes).
     - Sites, Knowledge and Automation live in More (the rail's More menu and the account menu); they are not rail items. */

import { DSH_APP_SLUG } from './routes.js'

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

/** What More lists: every overflow module. */
export function moreItems() {
  return OVERFLOW_MODULES.map(entry => ({ ...entry }))
}

/** Which rail item (or More) is highlighted for a surface's `rail` id: a core destination lights its own item, any other module lights More. */
export function activeRailId(railId) {
  if (railId === '' || railId === undefined) return ''
  return CORE_IDS.includes(railId) ? railId : 'more'
}

/** Account menu entries. Every row opens a real destination: none is a dead placeholder.
 *  The three that the prototype shows as separate settings pages land on the DSH host pane, which lists where each host setting lives
 *  (and bridges what the host lets a plugin open). Workspace Settings opens Studio's own settings. */
export const ACCOUNT_MENU = Object.freeze([
  Object.freeze({ id: 'personal-settings', label: 'Personal Settings', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'settings' }), reason: '', hint: 'Appearance, language, shortcuts (DSH host Settings → General)' }),
  Object.freeze({ id: 'platform-admin', label: 'Platform Admin', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'plugins' }), reason: '', hint: 'Plugins, Plugin Market, models (DSH host)' }),
  Object.freeze({ id: 'account-settings', label: 'Account Settings', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'settings' }), reason: '', hint: 'Account and sign-in (DSH host Settings → Account)' }),
  /* Workspace Settings is the DSH HOST's own workspaces / sessions destination, NOT Studio's settings page (independent review: "Studio Settings and Workspace Settings are the same page"): Studio Settings is the row of the STUDIO group below. */
  Object.freeze({ id: 'workspace-settings', label: 'Workspace Settings', result: 'navigate', surface: 'workspace-settings', query: Object.freeze({ section: 'host', group: 'workspaces' }), reason: '', hint: 'Workspaces and sessions (DSH host)' }),
])

/** The interim STUDIO group (D23, P03A §2): the original Studio entry points, kept first-class in the account menu at EVERY width (the phone account menu has them too, independent review B1).
 *  Dashboard = Studio home (Apps -> DSH Delivery -> Dashboard, the same page); Studio Settings = the Classic Settings page and its 20 sections. Retire ONLY this group (flip STUDIO_GROUP_RETIRED) once every
 *  affected original destination has its mapped destination verified AND Studio Settings has another door: no other pre-existing account / settings row is ever removed or renamed. */
export const STUDIO_GROUP_RETIRED = false
export const STUDIO_MENU = Object.freeze([
  Object.freeze({ id: 'dashboard', label: 'Dashboard', result: 'navigate', surface: 'app-page', params: Object.freeze({ appSlug: DSH_APP_SLUG, page: 'dashboard' }), reason: '', hint: 'Studio home: risks and today\'s to-dos', iconKey: 'LayoutDashboard', group: 'studio' }),
  Object.freeze({ id: 'studio-settings', label: 'Studio Settings', result: 'navigate', surface: 'workspace-settings', reason: '', hint: 'Experts, GitHub, alerts, testing, access and the other Studio sections', iconKey: 'Settings', group: 'studio' }),
])
