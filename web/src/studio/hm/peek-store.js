/* The rail's hover-peek state machine: a faithful, PURE port of the HeyMogul website's `sidebarPeek` + `sidebarPeekStore`
   (rollup-switcher/src/shared/workspace-shell, branch feat/team-dm-panel). No React, no window/document at import time, no UI wiring here.

   The peek is a timed overlay (a flyout) owned by the rail: the pointer on a rail entry announces it, leaving arms a 180 ms grace close, and the flyout answers.
   It is deliberately a SEPARATE store from the pin (pin-store.js): a pin and a peek are different intents and must never fight, so neither imports the other.

   State {open, sticky, panel}. `sticky` peeks (focus / keyboard / touch / pointer inside the flyout) ignore the timer and stay until an item is picked, Escape, or an outside tap.
   The close guard: the timer SKIPS the close while the pointer is over the flyout/panel (it crossed the rail->panel gap) or while any popper/dialog is open (a menu opened FROM
   the flyout lives in a portal; unmounting it under the pointer was the website's "dropdown glitch"). The NEXT real pointer-leave arms the timer again.

   Everything the website read from the browser is injected: `setTimeout`/`clearTimeout` (the clock) and `pointerContext()` -> {overFlyout, overPanel, popperOpen}. */

import { NATIVE_PANELS } from './native-panels.js'

/** The website's close grace period, in ms. */
export const PEEK_CLOSE_GRACE_MS = 180
/** Every panel id the peek state can name: the rail ids of NATIVE_PANELS (inbox, chat, projects, processes, team, apps). */
export const peekKnownPanels = Object.freeze(NATIVE_PANELS.map(panel => panel.rail))
/** Only these announce a peek for now (the website: Apps and Chat); the others have no flyout yet. */
export const peekPanelsWithFlyout = Object.freeze(['apps', 'chat'])
/** Why a peek was dismissed by the person, not by the timer. */
export const peekDismissReasons = Object.freeze(['escape', 'outside', 'pick'])

const PEEK_INITIAL = Object.freeze({ open: false, sticky: false, panel: 'apps' })

/** The detail the rail announces (the website's window event payload, without the event): open true on enter, false on leave. */
export function peekRequestDetail(open, sticky = false, panel = 'apps') {
  return { open: open === true, sticky: sticky === true, panel }
}

/**
 * A fresh, independent store. `deps` (all optional): { setTimeout, clearTimeout, pointerContext }. Missing clock functions fall back to globalThis at CALL time;
 * a missing or throwing pointerContext means "nothing keeps it open".
 */
export function peekCreateStore(deps = {}) {
  let current = PEEK_INITIAL
  let timer = null
  const subscribers = new Set()
  const setTimer = (fn, ms) => (typeof deps.setTimeout === 'function' ? deps.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms))
  const clearTimer = id => (typeof deps.clearTimeout === 'function' ? deps.clearTimeout(id) : globalThis.clearTimeout(id))

  function emit(next) {
    if (next.open === current.open && next.sticky === current.sticky && next.panel === current.panel) return false
    current = Object.freeze(next)
    for (const listener of Array.from(subscribers)) listener()
    return true
  }
  function clearPending() {
    if (timer === null) return
    clearTimer(timer)
    timer = null
  }
  function keepsOpen() {
    let context = null
    try { context = typeof deps.pointerContext === 'function' ? deps.pointerContext() : null } catch { context = null }
    return context?.overFlyout === true || context?.overPanel === true || context?.popperOpen === true
  }

  const store = {
    /** Stable snapshot for useSyncExternalStore: the SAME object until something really changes. */
    getState: () => current,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    },
    subscriberCount: () => subscribers.size,
    hasPendingClose: () => timer !== null,

    /** Open the flyout for `panel`. Cancels a pending close. An unknown panel is ignored (returns false). */
    openPeek(sticky, panel = 'apps') {
      if (!peekKnownPanels.includes(panel)) return false
      clearPending()
      emit({ open: true, sticky: sticky === true, panel })
      return true
    },
    /** Close now (the panel stays as it was, like the website). */
    closePeek() {
      clearPending()
      emit({ open: false, sticky: false, panel: current.panel })
    },
    /** The pointer entered the flyout/panel across the gap: forget the pending close. */
    cancelPeekClose: clearPending,
    /** The pointer left a rail entry or the panel: arm the grace close. A sticky peek and a pointer-context guard both skip it. */
    schedulePeekClose() {
      clearPending()
      timer = setTimer(() => {
        timer = null
        if (current.sticky) return
        if (keepsOpen()) return
        emit({ open: false, sticky: false, panel: current.panel })
      }, PEEK_CLOSE_GRACE_MS)
    },
    /** The website's listener: open requests never apply on mobile and only for panels that own a flyout; a close request always arms the grace. */
    handleRequest(detail, { mobile = false } = {}) {
      if (detail === null || typeof detail !== 'object') return false
      if (detail.open !== true) { store.schedulePeekClose(); return true }
      if (mobile === true) return false
      const panel = detail.panel ?? 'apps'
      if (!peekPanelsWithFlyout.includes(panel)) return false
      return store.openPeek(detail.sticky === true, panel)
    },
    /** The pointer moved INTO the flyout: it holds static (the website opens it sticky). */
    enterFlyout() { store.openPeek(true, current.panel) },
    /** The pointer left the flyout: it dismisses at once (the website closes without the grace). */
    leaveFlyout() { store.closePeek() },
    /** Escape, a tap outside, or an item picked: close now, whatever the sticky flag. Returns whether anything was open. */
    dismiss(reason) {
      if (!peekDismissReasons.includes(reason)) return false
      const wasOpen = current.open
      store.closePeek()
      return wasOpen
    },
    /** Test seam: back to the closed initial state, timer cleared. Subscribers stay. */
    reset() {
      clearPending()
      emit({ ...PEEK_INITIAL })
    },
  }
  return store
}

/** The module-level store the shell uses (one per browser tab). Wire the clock and the pointer context ONCE with `peekStore.configure`. */
export const peekStore = (() => {
  const deps = {}
  const store = peekCreateStore(deps)
  store.configure = next => { Object.assign(deps, next ?? {}) }
  return store
})()
