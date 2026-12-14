/* HOST-NATIVE composition of the HeyMogul destinations (owner architecture correction 2026-12-13).

   The DSH host already owns the left navigation: `sidebar.panellist` rows (expanded) that become a 56px icon rail (collapsed), the More menu with pin / unpin
   (entry-customization), the mobile drawer below 768px, and the Plugins / Settings / workspace-session infrastructure. So the HeyMogul layer does NOT draw a second
   rail, a second bottom bar or a second More menu: it registers its destinations as HOST PANELS (one `sidebar.panellist` row + one `main` panel each) and keeps
   only what the host cannot provide: the destinations' content, the scope dropdowns, deep links, badges drawn inside the row icon, and the product surfaces.

   What the host does NOT provide (verified in its sources; see docs/HOST-NATIVE-COMPOSITION.md) and is therefore product-specific here:
     - an address for a panel (no URL / hash): the `#hm:` route stays, and this module keeps the active panel and the route in step;
     - a badge, a disabled state or a default-unpinned state on a row: counts are drawn inside the row's icon component;
     - any host top bar or right drawer under a global panel: each panel draws its own compact header.

   PURE: no React, no window, no host objects. Tests import it in plain Node. */

import { CORE_RAIL } from './nav.js'
import { SURFACES, buildPath } from './routes.js'

export const NAV_KEY = 'hm.nav'
/** 'rail' = THE layout (owner decision 2026-12-13, the default); 'shell' = reference P01 shell; 'native' = one host PANEL per destination; 'session' = one dedicated host SESSION, one view (tab) per destination (session-mode.js);
 *  'rail' = the HeyMogul icon rail is the far-left PRIMARY navigation and the host sidebar sits to its right (rail-mode.js; falls back to 'native' rows when the swap is impossible). */
export const NAV_MODES = Object.freeze(['shell', 'native', 'session', 'rail'])
/** The host panel (and `main` key) the whole panel used to be: it stays registered, WITHOUT a row, for destinations that have no row of their own. */
export const FALLBACK_PANEL_ID = 'studio'
export const PANEL_PREFIX = 'hm-'
/** Order of the Studio panel is 12; the HeyMogul rows sit right after the host's own rows (Plugins 0, Automation tasks 10). */
export const PANEL_ORDER_BASE = 12

/** One host panel per core rail destination, derived from the rail so the two can never drift. */
export const NATIVE_PANELS = Object.freeze(CORE_RAIL.map((item, index) => Object.freeze({
  id: `${PANEL_PREFIX}${item.id}`,
  rail: item.id,
  label: item.label,
  surface: item.surface,
  iconKey: item.iconKey,
  hint: item.hint,
  order: PANEL_ORDER_BASE + index,
})))

export const panelById = id => NATIVE_PANELS.find(panel => panel.id === id)

/** Which host panel shows a surface. Surfaces without a core rail destination (automation, sites, knowledge, workspace settings) use the fallback panel. */
export function panelIdForSurface(surfaceId) {
  const rail = SURFACES.find(surface => surface.id === surfaceId)?.rail ?? ''
  return NATIVE_PANELS.find(panel => panel.rail === rail)?.id ?? FALLBACK_PANEL_ID
}

export const panelIdForRoute = route => panelIdForSurface(route?.surfaceId)

/** The route a panel opens when the host selects its row: the destination's own front door, in the CURRENT scope. */
export function defaultPathFor(panelId, scope) {
  const panel = panelById(panelId)
  if (panel === undefined) return ''
  return buildPath({ workspaceId: scope.workspaceId, locationId: scope.locationId, surfaceId: panel.surface })
}

/** Should the in-page route be rewritten to this panel's front door? Only when the current route belongs to a DIFFERENT panel (a deep link into this panel wins). */
export function shouldClaimRoute(panelId, route) {
  return panelIdForRoute(route) !== panelId
}

/** Should the host be told to switch panel because the page's own route moved to another destination? */
export function targetPanelForRoute(panelId, route) {
  const target = panelIdForRoute(route)
  return target === panelId ? '' : target
}

/**
 * Where each host panel was LAST left, so selecting its row again returns there (the host remounts a panel's page on every switch and has no address for panels).
 * Memory is per browser tab (module scope), keyed by panel, and bound to the SCOPE it was recorded in: after the person changes workspace or location the old
 * route is not offered (it would put them in the wrong scope). Pure: no storage, no window.
 */
export function createRouteMemory() {
  const last = new Map()
  return {
    /** Record the current route for the panel it belongs to. Routes of another panel are ignored (never cross-filed). */
    remember(panelId, route) {
      if (route?.ok !== true || typeof route.path !== 'string' || route.path === '') return false
      if (panelIdForRoute(route) !== panelId) return false
      last.set(panelId, { path: route.path, scope: `${route.workspaceId}/${route.locationId}` })
      return true
    },
    /** The path to open: the remembered one if it is in the CURRENT scope, else the panel's front door. */
    restore(panelId, scope) {
      const saved = last.get(panelId)
      if (saved !== undefined && saved.scope === `${scope.workspaceId}/${scope.locationId}`) return saved.path
      return defaultPathFor(panelId, scope)
    },
    forget(panelId) { last.delete(panelId) },
    size: () => last.size,
  }
}

/** 'native', 'session' or 'rail' when asked for by the URL (?hmNav=native|session|rail, remembered) or by the stored preference; anything else is the reference shell. */
export function resolveNavMode({ search = '', storage = null } = {}) {
  let asked = ''
  try { asked = new URLSearchParams(String(search)).get('hmNav') ?? '' } catch { asked = '' }
  if (NAV_MODES.includes(asked)) {
    try { storage?.setItem?.(NAV_KEY, asked) } catch { /* private mode: it applies to this load only */ }
    return asked
  }
  let stored = ''
  try { stored = storage?.getItem?.(NAV_KEY) ?? '' } catch { stored = '' }
  return NAV_MODES.includes(stored) ? stored : 'rail'
}
