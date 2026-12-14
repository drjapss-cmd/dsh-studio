/* RAIL composition: the account menu behind the avatar at the BOTTOM of the rail (owner change 2026-12-13: the header's DJ avatar "moves to the left side rail").

   Two halves, both PURE (no React, no window): the store through which the shell hands the rail the account props it already receives (identity, auth / workspace actions, appearance), and
   the model of the menu. The rail is drawn by the HOST's React inside the host sidebar, outside the page, so it cannot read the shell's props; the shell PUBLISHES them (only in rail composition)
   and the rail reads the last published snapshot. Until a HeyMogul page has been shown nothing was published: the menu then holds exactly what needs no page (the demo persona, the Settings rows, the
   modules, Help and the notices) and the groups that need the page's props (session identity, sign-in actions, workspace actions, Appearance) are simply absent; nothing is invented.
   A published snapshot outlives its page (closures stay valid: the theme setter, the sign-out call), so it is the LAST shown, which is also what the person last saw.

   Content = shell.js nativeAccount() minus what moved: the "Automation" module row is gone (the rail's More menu has Automation tasks), and the DSH-host group is not repeated (the host owns Plugins etc.). */

import { ACCOUNT_MENU, OVERFLOW_MODULES } from './nav.js'
import { DEMO_SCOPE_NOTICE, DEMO_USER } from './scope.js'
import { SYNTHETIC_FULL, accountModel, accountRowPath, railPath } from './shell-model.js'
import { railScopeRouteFrom } from './rail-scope.js'
import { railHostAccountRows } from './rail-host-account.js'
import { DSH_APP_SLUG, toHash } from './routes.js'

/** Modules the account menu lists: Sites and Knowledge. (Automation moved to the rail's More menu as the host's Automation tasks.) */
export const RAIL_ACCOUNT_MODULES = Object.freeze(OVERFLOW_MODULES.filter(entry => entry.id !== 'automation'))
/** The Studio group (D23): the original Studio entry points, kept first-class in the account menu. Each row is a plain 'navigate' row resolved through the same accountRowPath / railPath as the Settings rows.
 *  Dashboard = Studio home (Apps -> DSH Delivery -> Dashboard, the same page); Studio Settings = the Classic Settings page with its sections. Nothing is rebuilt: both open the existing pages. */
export const RAIL_ACCOUNT_STUDIO = Object.freeze([
  Object.freeze({ id: 'dashboard', label: 'Dashboard', result: 'navigate', surface: 'app-page', params: Object.freeze({ appSlug: DSH_APP_SLUG, page: 'dashboard' }), reason: '', hint: 'Studio home: risks and today\'s to-dos', iconKey: 'LayoutDashboard' }),
  Object.freeze({ id: 'studio-settings', label: 'Studio Settings', result: 'navigate', surface: 'workspace-settings', reason: '', hint: 'Experts, GitHub, alerts, testing, access and the other Studio sections', iconKey: 'Settings' }),
])
export const RAIL_ACCOUNT_LABEL = `Account and settings, ${DEMO_USER.name}`
export const RAIL_ACCOUNT_HELP = 'Use the rail on the left to move between Command, Chat, Projects, Processes, Team and Apps; More holds Plugins and Automation tasks, and this menu holds Studio (Dashboard and Studio Settings), Sites and Knowledge. Every screen runs on synthetic data.'
/** The lines at the foot of the menu. The first is the sentence the header badge used to carry (owner decision D17): the label is retained here and in every page's own notice. */
export const RAIL_ACCOUNT_FOOTER = Object.freeze([SYNTHETIC_FULL, DEMO_SCOPE_NOTICE])

/** One tiny external store (a value + subscribers) in useSyncExternalStore's shape. */
export function railAccountCreateStore() {
  let value = null
  const listeners = new Set()
  return {
    get: () => value,
    set(next) { if (next === value) return; value = next ?? null; for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
/** The one store of this bundle: { identity, authActions, workspaceActions, appearance, navigate } as the shell received them, or null before any page was shown. */
export const railAccountStore = railAccountCreateStore()

/**
 * The menu. `published` = the store's value (or null); `hash` = the current address (the scope the rows open inside).
 * sections: persona | identity | actions (auth / workspace) | settings | modules | appearance | help | footer, each with plain rows:
 *   { id, label, hint, reason, disabled, kind: 'navigate' | 'action' | 'link', path ('#hm:…' hash for navigate), surface, href, download }
 * `rows` is the flat list of what the keyboard can reach, in order.
 */
export function railAccountModel({ published = null, hash = '', hostAccount = null, error = '' } = {}) {
  const route = railScopeRouteFrom(hash)
  const account = accountModel({ identity: published?.identity, authActions: published?.authActions, workspaceActions: published?.workspaceActions, appearance: published?.appearance })
  const action = (entry, group) => ({ id: `${group}:${entry.id}`, key: entry.id, label: entry.label, hint: entry.hint ?? '', reason: '', disabled: false, kind: entry.href === undefined ? 'action' : 'link', href: entry.href, download: entry.download, onSelect: entry.onSelect })
  /* M7 (independent review): Personal Settings / Account Settings / Platform Admin used to navigate to a Studio card that told the person to look for a button in the host sidebar. When the host
     can really be reached (hostAccount.drive: its own account launcher is on screen or can be opened, rail-host-account.js) they open the REAL destination: the host Settings dialog (General / its Account
     section) and the host Plugins page. Each keeps its Studio path as `path`, the honest fallback shown when the host refuses. Without hostAccount the rows are exactly what they were. */
  const HOST_ROW = Object.freeze({
    'personal-settings': Object.freeze({ type: 'drive', action: 'settings', section: '', hint: 'Opens the DSH host Settings dialog: appearance, language, shortcuts' }),
    'account-settings': Object.freeze({ type: 'drive', action: 'settings', section: 'Account', hint: 'Opens the DSH host Settings dialog on its Account section (shown once you are signed in)' }),
  })
  const settings = account.rows.map(row => {
    const path = accountRowPath(route, row)
    const base = { id: `settings:${row.id}`, key: row.id, label: row.label, hint: row.hint, reason: row.reason, disabled: row.result === 'disabled', kind: 'navigate', path: path === '' ? '' : toHash(path), surface: row.surface ?? '' }
    if (hostAccount?.drive === true && HOST_ROW[row.id] !== undefined) return { ...base, kind: 'host', hint: HOST_ROW[row.id].hint, hostAction: HOST_ROW[row.id] }
    if (hostAccount?.plugins?.available === true && row.id === 'platform-admin') return { ...base, kind: 'host', hint: 'Opens the DSH host Plugins page (installed plugins; the Plugin Market is its Discover tab). Models are in host Settings.', hostAction: Object.freeze({ type: 'bridge', entry: 'plugins-installed' }) }
    return base
  })
  /* The DSH host's own account menu rows that no Studio row covers (Feedback, Sign in / Sign out), so hiding the host's footer launcher loses nothing (M5). */
  const hostRows = hostAccount?.drive === true
    ? railHostAccountRows(hostAccount.facts).map(entry => ({ id: `host:${entry.action}`, key: entry.action, label: entry.label, hint: entry.hint, reason: '', disabled: false, kind: 'host', path: '', surface: '', hostAction: Object.freeze({ type: 'drive', action: entry.action, section: '' }) }))
    : []
  const modules = RAIL_ACCOUNT_MODULES.map(entry => ({ id: `module:${entry.id}`, key: entry.id, label: entry.label, hint: entry.desc, reason: '', disabled: false, kind: 'navigate', path: toHash(railPath(route, entry.surface)), surface: entry.surface, iconKey: entry.iconKey }))
  const studio = RAIL_ACCOUNT_STUDIO.map(row => ({ id: `studio:${row.id}`, key: row.id, label: row.label, hint: row.hint, reason: '', disabled: false, kind: 'navigate', path: toHash(accountRowPath(route, row)), surface: row.surface, iconKey: row.iconKey }))
  const sections = [
    { id: 'persona', kind: 'persona', title: 'Demo persona (fixture)', name: DEMO_USER.name, email: DEMO_USER.email, note: DEMO_USER.note },
    ...(account.identity === null ? [] : [{ id: 'identity', kind: 'identity', title: 'DSH session', identity: account.identity }]),
    ...(account.authActions.length === 0 ? [] : [{ id: 'auth', kind: 'rows', label: '', rows: account.authActions.map(entry => action(entry, 'auth')) }]),
    { id: 'settings', kind: 'rows', label: '', rows: settings },
    ...(hostRows.length === 0 ? [] : [{ id: 'host', kind: 'rows', label: 'DSH host', rows: hostRows }]),
    { id: 'studio', kind: 'rows', label: 'Studio', rows: studio },
    { id: 'modules', kind: 'rows', label: 'More modules', rows: modules },
    ...(account.workspaceActions.length === 0 ? [] : [{ id: 'workspace', kind: 'rows', label: 'Workspace', rows: account.workspaceActions.map(entry => action(entry, 'workspace')) }]),
    ...(account.appearance === null ? [] : [{ id: 'appearance', kind: 'appearance', label: 'Appearance', options: account.appearance.options.map(option => ({ id: `appearance:${option.id}`, key: option.id, label: option.label, checked: option.checked, kind: 'radio', disabled: false, reason: '' })), onChange: account.appearance.onChange }]),
    ...(error === '' ? [] : [{ id: 'error', kind: 'error', text: error }]),
    { id: 'help', kind: 'help', title: 'Help · this demonstration', text: RAIL_ACCOUNT_HELP },
    { id: 'footer', kind: 'footer', lines: [...RAIL_ACCOUNT_FOOTER] },
  ]
  const rows = sections.flatMap(section => (section.kind === 'rows' ? section.rows : section.kind === 'appearance' ? section.options : []))
  return { label: RAIL_ACCOUNT_LABEL, initials: DEMO_USER.initials, sections, rows, route }
}

/** The one row a pick would run, or null (unknown / disabled). */
export const railAccountPick = (model, rowId) => {
  const row = model?.rows?.find(candidate => candidate.id === rowId)
  return row === undefined || row.disabled ? null : row
}
