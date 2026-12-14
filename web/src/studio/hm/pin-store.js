/* The pinned-panel state: a PURE port of the HeyMogul website's `sidebarPinStore`, plus WHICH panel is pinned (null | 'apps' | 'chat').

   A pin must survive the layout remounts that come with navigation, so it lives at MODULE level (the website's reason, too: a component's own `open` state re-initialises
   from its default each time it mounts). The hover peek is a different intent with its own store (peek-store.js); neither imports the other, so a peek never changes a pin
   and a pin never changes a peek. `subscribe` / `getState` are shaped for useSyncExternalStore: the snapshot is the SAME object until something really changes. */

/** The panels that can be pinned: the ones that own a left panel. */
export const pinnablePanels = Object.freeze(['apps', 'chat'])

const PIN_INITIAL = Object.freeze({ pinned: false, panel: null })

/** A fresh, independent store (tests, and the module-level one below). */
export function pinCreateStore() {
  let current = PIN_INITIAL
  const subscribers = new Set()
  function emit(next) {
    if (next.pinned === current.pinned && next.panel === current.panel) return false
    current = Object.freeze(next)
    for (const listener of Array.from(subscribers)) listener()
    return true
  }
  const store = {
    getState: () => current,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    },
    subscriberCount: () => subscribers.size,
    /** The website's boolean: is the left panel pinned open. Unpinning also forgets which panel it was. */
    setPinned(next) {
      return emit(next === true ? { pinned: true, panel: current.panel } : { pinned: false, panel: null })
    },
    /** Pin a specific panel (or null to unpin). An id that owns no panel is ignored. */
    setPinnedPanel(panel) {
      if (panel === null || panel === undefined) return emit({ pinned: false, panel: null })
      if (!pinnablePanels.includes(panel)) return false
      return emit({ pinned: true, panel })
    },
    /** A click on a rail entry: pin it; clicking the SAME entry again while it is pinned unpins it; another entry switches the pin. */
    toggleEntry(panel) {
      if (!pinnablePanels.includes(panel)) return false
      return current.pinned && current.panel === panel ? store.setPinnedPanel(null) : store.setPinnedPanel(panel)
    },
    /** The shell toggle button (no panel named): flips the boolean, keeping the panel while pinned. */
    toggle: () => store.setPinned(!current.pinned),
    isPinned: panel => current.pinned && (panel === undefined || current.panel === panel),
    /** Test seam: back to unpinned. Subscribers stay. */
    reset() { emit({ ...PIN_INITIAL }) },
  }
  return store
}

/** The module-level store: it does not reset when a component remounts. */
export const pinStore = pinCreateStore()
