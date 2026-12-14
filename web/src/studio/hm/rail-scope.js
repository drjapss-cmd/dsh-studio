/* The workspace + location pickers as ONE standalone view, used in two places (owner change 2026-12-13: "the dropdowns must be on all screens"):
     1. the HeyMogul shell header (shell.js; the pages), and
     2. the host Conversation header (rail-scope-seat.js; the host's own Chat screen, where our pages' header does not exist).
   The markup, classes, ids (`hm-workspace-panel` / `hm-location-panel`), data hooks and accessible names are exactly what shell.js drew before the extraction; only the way state reaches it differs:
   the view is a plain function of `h` (no hooks, no bundle React), so the shell passes its own React (client()) and the Conversation header passes the HOST's React. State (which menu is open, refs, outside
   press, Escape) belongs to the caller and arrives through `ui`. The decisions are pure and tested: railScopeModel / railScopePath / railScopeSeatVisible.

   The scope is the `#hm:` route's workspace + location (a stale hash is fine: it is where the person last was). A pick only moves the hash: pages, badges and the rail read the route, so they update
   exactly as they do when the shell's own picker is used. No raw workspace / location id is ever drawn: names, short names and codes only. */

import { DEMO_SCOPE_NOTICE, DEMO_WORKSPACES, DEFAULT_SCOPE, findLocation, findWorkspace } from './scope.js'
import { buildPath, parsePath, toHash } from './routes.js'
import { scopeSwitchPath } from './shell-model.js'

const cx = (...parts) => parts.filter(Boolean).join(' ')
const BTN = 'm-0 appearance-none [font-family:inherit] cursor-pointer'
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1'
const MOTION = 'transition-colors motion-reduce:transition-none'
const PANEL = 'z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl'
const SECTION_LABEL = 'text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400'

/** Below this window width the Conversation-header seat draws nothing (it would crowd the host's own header); the HeyMogul pages have their own scope button on a phone. */
export const RAIL_SCOPE_SEAT_MIN_WIDTH = 640
export const railScopeSeatVisible = width => !(Number.isFinite(Number(width)) && width !== null && width !== '' && Number(width) < RAIL_SCOPE_SEAT_MIN_WIDTH)

/** The route a picker acts on: the parsed `#hm:` hash, or the default scope on the HeyMogul front door when the address is not (yet) a HeyMogul one. Never invents a scope. */
export function railScopeRouteFrom(hash) {
  const parsed = parsePath(hash)
  if (parsed.ok === true) return parsed
  return parsePath(buildPath({ workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId, surfaceId: 'inbox' }))
}

/** The `#hm:` hash a pick moves to (the current surface kept, a workspace switch landing on its first location), or null for a scope that does not exist. */
export function railScopePath(route, workspaceId, locationId) {
  const path = scopeSwitchPath(route, workspaceId, locationId)
  return path === null ? null : toHash(path)
}

/** Everything the two pickers print, by NAME (no ids): the current workspace / location, their chips and the option lists with `current` marks. */
export function railScopeModel(route) {
  const workspace = findWorkspace(route?.workspaceId)
  const location = findLocation(route?.workspaceId, route?.locationId)
  return {
    workspace, location,
    workspaceName: workspace?.name ?? 'Unknown workspace', locationName: location?.name ?? 'Unknown location',
    workspaceAria: `Workspace: ${workspace?.name ?? 'Unknown'}. Change workspace`, locationAria: `Location: ${location?.name ?? 'Unknown'}. Change location`,
    workspaceOptions: DEMO_WORKSPACES.map(entry => ({ id: entry.id, name: entry.name, tier: entry.tier, count: entry.locations.length, current: entry.id === route?.workspaceId })),
    locationOptions: (workspace?.locations ?? []).map(entry => ({ id: entry.id, name: entry.name, code: entry.code, current: entry.id === route?.locationId })),
    locationsTitle: `Locations · ${workspace?.shortName ?? ''}`,
  }
}

/**
 * The view: railScopePickers(createElement, icon). `createElement` of whichever React renders it; `icon(key, size, extra)` draws a glyph by name ('Building2' | 'MapPin' | 'ChevronDown' | 'Check').
 * ui = { route, openId, wrapperProps(id, className), triggerProps(id), wrapperClass, showTier, onPick(workspaceId, locationId?) }.
 * Returns { workspace(), location() }: each a wrapper div holding the trigger button and, while open, its panel.
 */
export function railScopePickers(createElement, icon) {
  const h = createElement
  const optionTick = checked => h('span', {
    className: cx('flex h-4 w-4 shrink-0 items-center justify-center rounded border', checked ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'),
    'aria-hidden': 'true',
  }, checked ? icon('Check', 'h-3 w-3') : null)
  const TRIGGER = 'flex w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
  const OPTION = 'flex w-full items-center gap-2 rounded-lg border-0 bg-white dark:bg-slate-900 px-2 py-1.5 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'

  const workspace = ui => {
    const model = railScopeModel(ui.route)
    return h('div', ui.wrapperProps('workspace', ui.wrapperClass),
      h('button', {
        ...ui.triggerProps('workspace'), type: 'button', 'data-hm-workspace-trigger': '', title: `Workspace: ${model.workspace?.name ?? 'Unknown'}`, 'aria-label': model.workspaceAria,
        className: cx(BTN, FOCUS, MOTION, TRIGGER),
      },
      icon('Building2', 'h-3.5 w-3.5', 'text-indigo-500 dark:text-indigo-400'),
      h('span', { className: 'min-w-0 truncate' }, model.workspaceName),
      ui.showTier && model.workspace !== undefined ? h('span', { className: 'shrink-0 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300' }, model.workspace.tier) : null,
      icon('ChevronDown', 'h-3.5 w-3.5', 'text-slate-400 dark:text-slate-500')),
      ui.openId === 'workspace' ? h('div', { id: 'hm-workspace-panel', className: cx('absolute left-0 top-full mt-1.5 w-72 space-y-1 p-2', PANEL, 'rounded-xl shadow-xl') },
        h('div', { className: cx('px-2 py-1', SECTION_LABEL) }, 'Workspaces (Businesses)'),
        ...model.workspaceOptions.map(option => h('button', {
          key: option.id, type: 'button', 'data-hm-workspace-option': option.id, 'aria-current': option.current ? 'true' : undefined, onClick: () => ui.onPick(option.id),
          className: cx(BTN, FOCUS, MOTION, OPTION),
        },
        optionTick(option.current),
        h('span', { className: 'min-w-0' },
          h('span', { className: 'block truncate font-semibold text-slate-800 dark:text-slate-200' }, option.name),
          h('span', { className: 'block text-[10px] text-slate-500 dark:text-slate-400' }, `${option.count} location${option.count === 1 ? '' : 's'} · ${option.tier}`)))),
        h('div', { className: 'border-t border-slate-100 dark:border-slate-800 px-2 pt-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400' },
          'One workspace and one location at a time. Choosing a workspace opens its first location. Multi-workspace rollup is not part of this demonstration.'),
        h('div', { className: 'px-2 pb-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, DEMO_SCOPE_NOTICE)) : null)
  }

  const location = ui => {
    const model = railScopeModel(ui.route)
    return h('div', ui.wrapperProps('location', ui.wrapperClass),
      h('button', {
        ...ui.triggerProps('location'), type: 'button', 'data-hm-location-trigger': '', title: `Location: ${model.location?.name ?? 'Unknown'}`, 'aria-label': model.locationAria,
        className: cx(BTN, FOCUS, MOTION, TRIGGER),
      },
      icon('MapPin', 'h-3.5 w-3.5', 'text-rose-500'),
      h('span', { className: 'min-w-0 truncate' }, model.locationName),
      model.location === undefined ? null : h('span', { className: 'shrink-0 rounded bg-rose-50 dark:bg-rose-950 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300' }, model.location.code),
      icon('ChevronDown', 'h-3.5 w-3.5', 'text-slate-400 dark:text-slate-500')),
      ui.openId === 'location' ? h('div', { id: 'hm-location-panel', className: cx('absolute left-0 top-full mt-1.5 w-72 space-y-1 p-2', PANEL, 'rounded-xl shadow-xl') },
        h('div', { className: cx('px-2 py-1', SECTION_LABEL) }, model.locationsTitle),
        ...model.locationOptions.map(option => h('button', {
          key: option.id, type: 'button', 'data-hm-location-option': option.id, 'aria-current': option.current ? 'true' : undefined, onClick: () => ui.onPick(ui.route.workspaceId, option.id),
          className: cx(BTN, FOCUS, MOTION, OPTION),
        },
        optionTick(option.current),
        h('span', { className: 'min-w-0 flex-1 truncate' }, option.name),
        h('span', { className: 'shrink-0 text-[10px] font-bold text-slate-500 dark:text-slate-400' }, option.code))),
        h('div', { className: 'border-t border-slate-100 dark:border-slate-800 px-2 py-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, 'Locations of the current workspace. One at a time; rollup is not part of this demonstration.')) : null)
  }
  return { workspace, location }
}
