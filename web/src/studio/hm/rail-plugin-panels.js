/* Plugin-contributed host sidebar panels — "Plugin Market" (dshmarket registers sidebar.panellist id "dsh-market")
   and any other plugin that later adds a sidebar.panellist row. Owner (2026-12-14): they must not sit in the host
   sidebar; they live under the rail's More menu instead.

   The host builds its sidebar list from ctx.slots.entries("sidebar.panellist"):
     - the host's own rows (Plugins -> "plugins", Automation tasks -> "schedules") already have their own More rows;
     - Studio's own hm-* rows exist only in the native fallback and stay Studio's;
     - EVERYTHING ELSE is a plugin-added row: listed under More (its id + label, in the host's order) and its host
       sidebar row hidden by the same scoped CSS the other hidden host rows use — matched by the row's accessible
       label, never by a hashed CSS-module class name.
   Pure model + a tiny snapshot store over the slots registry; no React, no window. */

/** Host-owned sidebar.panellist ids the More menu already offers as its own rows (Plugins / Automation tasks). */
export const RAIL_HOST_BUILTIN_PANEL_IDS = Object.freeze(['plugins', 'schedules'])

/** Studio's own sidebar rows (native fallback) share this id prefix (native-panels.js PANEL_PREFIX). */
export const RAIL_OWN_PANEL_PREFIX = 'hm-'

/** SlotLabel is string | (() => string); anything else is treated as absent. */
export function railPluginPanelLabel(value) {
  try {
    if (typeof value === 'function') { const text = value(); return typeof text === 'string' ? text : '' }
    return typeof value === 'string' ? value : ''
  } catch { return '' }
}

/**
 * Pure: the plugin-added sidebar.panellist rows, in the host's sidebar order.
 * @param entries - slots.entries('sidebar.panellist') result (entries carrying options.id / options.label / options.order).
 * @returns {Array<{ id: string, label: string, order: number }>}
 */
export function railPluginPanels(entries, { builtinIds = RAIL_HOST_BUILTIN_PANEL_IDS, ownPrefix = RAIL_OWN_PANEL_PREFIX } = {}) {
  const list = Array.isArray(entries) ? entries : []
  const out = []
  const seen = new Set()
  for (const entry of list) {
    const options = entry !== null && typeof entry === 'object' ? entry.options : undefined
    if (options === null || options === undefined || typeof options !== 'object') continue
    const id = typeof options.id === 'string' ? options.id : ''
    if (id === '' || seen.has(id) || builtinIds.includes(id) || id.startsWith(ownPrefix)) continue
    seen.add(id)
    const label = railPluginPanelLabel(options.label) || id
    const orderNumber = Number(options.order)
    const order = Number.isFinite(orderNumber) ? orderNumber : 0
    out.push({ id, label, order })
  }
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

/**
 * Snapshot store over the host slots registry: re-reads on sidebar.panellist (a plugin added / removed its row) and
 * on locale changes (labels are localised), and hands React a stable snapshot.
 */
export function createRailPluginPanelsStore({ slots = null, locale = null, builtinIds, ownPrefix } = {}) {
  const listeners = new Set()
  let snapshot = []
  let key = null
  let offSlots = null
  let offLocale = null
  const read = () => {
    try {
      const list = slots === null || slots === undefined
        ? []
        : typeof slots.entries === 'function'
          ? slots.entries('sidebar.panellist')
          : typeof slots.entriesOfSlot === 'function' ? slots.entriesOfSlot('sidebar.panellist') : []
      return railPluginPanels(list, { builtinIds, ownPrefix })
    } catch { return [] }
  }
  const refresh = () => {
    const next = read()
    const nextKey = JSON.stringify(next)
    if (nextKey === key) return
    key = nextKey
    snapshot = next
    for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } }
  }
  const stopWatching = () => {
    if (typeof offSlots === 'function') { try { offSlots() } catch { /* already gone */ } }
    if (typeof offLocale === 'function') { try { offLocale() } catch { /* already gone */ } }
    offSlots = null
    offLocale = null
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        try { offSlots = slots !== null && typeof slots?.subscribe === 'function' ? slots.subscribe('sidebar.panellist', refresh) : null } catch { offSlots = null }
        try { offLocale = locale !== null && typeof locale?.subscribe === 'function' ? locale.subscribe(refresh) : null } catch { offLocale = null }
        refresh()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) stopWatching()
      }
    },
    /** Test seam: re-read now (what a slot/locale notification does). */
    refresh,
  }
}
