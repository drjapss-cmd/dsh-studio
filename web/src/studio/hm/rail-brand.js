/* RAIL composition: the HeyMogul brand in the DSH host sidebar's brand row (owner request, 2026-12-13).

   The host sidebar's top row shows the DeepSeek mark and name. It renders them from two SINGLE slots, `sidebar.brand.mark` (24px square; also what the collapsed host rail draws) and
   `sidebar.brand.name`, which a deployment may fill ("Deployments can replace the brand mark or name while retaining the navigation controls and rail geometry": dsh-client-ui-sidebar README,
   "Brand and New Session"). The shipped occupant (dsh-client-ui-brand-official, registered at priority 0 on the official build) is a SANCTIONED SHADOW here: in rail composition ONLY we register our
   own mark and name at priority -1 ("lowest renders", the host's slot registry), so the host's brand row says HeyMogul. What stays the host's: the row's geometry, the toggle, and the click
   behaviour (clicking the expanded brand starts a new session while the access snapshot allows `session/create`; the row wraps whatever occupies the seats, so ours inherits it; a local build's
   "copy version" click targets only the host's own fallback, which we replace). Unloading the plugin disposes both registrations and the DeepSeek brand comes back.

   This file is the PURE half (feature detection with a REASON, the install controller, the one store the shell and the rail read) plus the two hook-free occupant components, built from the HOST's React
   (`hostReact.createElement`: the host renders them, outside this bundle's React). No window, no host objects: tests import it in plain Node with fakes. */

export const RAIL_BRAND_MARK_SLOT = 'sidebar.brand.mark'
export const RAIL_BRAND_NAME_SLOT = 'sidebar.brand.name'
export const RAIL_BRAND_SLOTS = Object.freeze([RAIL_BRAND_MARK_SLOT, RAIL_BRAND_NAME_SLOT])
/** The host's single slots refuse a second occupant at the same priority ("already has a registration at priority 0 … register at a different priority to shadow it (lowest renders)"). */
export const RAIL_BRAND_PRIORITY = -1
export const RAIL_BRAND_NAME = 'HeyMogul!'
export const RAIL_BRAND_MARK_TEXT = 'HM'

export const railBrandUnavailableMessage = reason => `[dsh-studio] rail brand unavailable, the DeepSeek brand is kept: ${reason}`
const messageOf = error => (error instanceof Error ? error.message : String(error))

/**
 * Can the two brand seats be taken? Never throws. { ok: true } or { ok: false, reason }. Checks only what can be known up front: the host slots service has `inject` and `register`, and, when it
 * can describe a seat (`spec`), that the seat is a SINGLE slot (a different kind would change what "priority" means). A seat the host has not declared yet is fine: `inject` waits for it.
 */
export function railBrandDetect(slots) {
  if (slots === null || slots === undefined) return { ok: false, reason: 'the host slots service is missing' }
  if (typeof slots.inject !== 'function') return { ok: false, reason: 'the host slots service has no inject() method' }
  if (typeof slots.register !== 'function') return { ok: false, reason: 'the host slots service has no register() method' }
  if (typeof slots.spec === 'function') {
    for (const name of RAIL_BRAND_SLOTS) {
      let spec
      try { spec = slots.spec(name) } catch (error) { return { ok: false, reason: `spec("${name}") threw: ${messageOf(error)}` } }
      if (spec !== null && spec !== undefined && typeof spec === 'object' && spec.kind !== undefined && spec.kind !== 'single') return { ok: false, reason: `"${name}" is a ${String(spec.kind)} slot, not a single one` }
    }
  }
  return { ok: true, reason: '' }
}

/** One tiny store (a boolean + subscribers) in useSyncExternalStore's shape: is the HeyMogul brand really in the host's brand row? The rail (mark when collapsed) and the shell header (no logo) read it. */
export function railBrandCreateStore() {
  let installed = false
  const listeners = new Set()
  return {
    get: () => installed,
    set(next) { const value = next === true; if (value === installed) return; installed = value; for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
/** The one store of this bundle. */
export const railBrandStore = railBrandCreateStore()

/**
 * Register the mark and the name at priority -1. Returns { status(), reason(), dispose() }.
 *   status: 'installed' (both seats taken) | 'pending' (the host has not declared a seat yet: waiting) | 'unavailable' (refused: ONE warn, the DeepSeek brand stays) | 'disposed'
 * `inject` is used exactly as the shipped occupant does (the registration follows the seat's declaration lifetime and is undone with it). A register() that throws (an occupant at priority -1
 * already, a changed contract) is caught: one warn, the half that succeeded is undone, nothing else of the host is touched.
 */
export function railBrandInstall({ slots, Mark, Name, warn = () => {}, store = railBrandStore } = {}) {
  let status = 'pending'
  let reason = ''
  const live = new Map()
  const disposers = []
  const sync = () => { store.set(status !== 'unavailable' && status !== 'disposed' && live.size === RAIL_BRAND_SLOTS.length) }
  const undoAll = () => { for (const off of [...live.values()].reverse()) { try { off() } catch { /* already gone */ } } live.clear() }
  const fail = why => {
    if (status === 'unavailable' || status === 'disposed') return
    status = 'unavailable'
    reason = why
    undoAll()
    sync()
    try { warn(railBrandUnavailableMessage(why)) } catch { /* logging must not break the host */ }
  }
  const found = railBrandDetect(slots)
  if (!found.ok) {
    fail(found.reason)
  } else {
    for (const [name, Component] of [[RAIL_BRAND_MARK_SLOT, Mark], [RAIL_BRAND_NAME_SLOT, Name]]) {
      try {
        const dispose = slots.inject(name, () => {
          if (status === 'unavailable' || status === 'disposed') return () => {}
          let off
          try { off = slots.register({ name, priority: RAIL_BRAND_PRIORITY }, Component) } catch (error) { fail(`registering "${name}" at priority ${RAIL_BRAND_PRIORITY} failed: ${messageOf(error)}`); return () => {} }
          live.set(name, off)
          if (live.size === RAIL_BRAND_SLOTS.length && status === 'pending') status = 'installed'
          sync()
          return () => { const own = live.get(name); live.delete(name); if (status === 'installed') status = 'pending'; try { (own ?? off)() } catch { /* already gone */ } sync() }
        })
        if (typeof dispose === 'function') disposers.push(dispose)
      } catch (error) { fail(`inject("${name}") threw: ${messageOf(error)}`); break }
    }
  }
  return {
    status: () => status,
    reason: () => reason,
    /** Undo both registrations (the DeepSeek brand returns) and clear the store. Idempotent. */
    dispose() {
      if (status === 'disposed') return
      status = 'disposed'
      for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } }
      undoAll()
      store.set(false)
    },
  }
}

/**
 * The HeyMogul square (the shell header's brand(): indigo->violet gradient, rounded, "HM", black weight). Plain elements and INLINE styles only, no hooks and no Tailwind:
 * the Studio scope marker (`data-dsh-studio`) makes Studio's stylesheet turn any element into a full-height box with a background (found in the real host: the mark was
 * stretched to 900px and drawn off-screen), so the brand must not wear it. `size` is the edge in px.
 */
export function railBrandMarkNode(h, { size = 24, text = RAIL_BRAND_MARK_TEXT } = {}) {
  const edge = Math.max(16, Math.round(Number(size) || 24))
  return h('span', {
    'aria-hidden': 'true', 'data-hm-brand-mark': '',
    style: {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', alignSelf: 'center', boxSizing: 'border-box', width: edge, height: edge,
      borderRadius: edge >= 28 ? 12 : 8, background: 'linear-gradient(135deg, #4f46e5, #7c3aed)', color: '#ffffff', fontWeight: 900, lineHeight: 1,
      fontSize: edge >= 28 ? 12 : 10, fontFamily: 'inherit', boxShadow: '0 1px 2px rgba(0,0,0,0.12)',
    },
  }, text)
}

/** The occupants. Hook-free function components for the HOST's React. Inline styles only (see railBrandMarkNode); `data-hm-brand` is a plain marker for tests and the header store. */
export function railBrandComponents({ hostReact }) {
  const h = hostReact.createElement
  /** Receives `{ size }` from the sidebar (24). */
  function RailBrandMark(props) { return h('span', { 'data-hm-brand': 'mark', style: { display: 'inline-flex', flex: 'none', alignSelf: 'center' } }, railBrandMarkNode(h, { size: props?.size })) }
  /** Colour is inherited from the host's brand row (light and dark); only weight and size are ours. */
  function RailBrandName() {
    return h('span', { 'data-hm-brand': 'name', style: { display: 'inline-flex', alignSelf: 'center' } },
      h('span', { 'data-hm-brand-name': '', style: { whiteSpace: 'nowrap', fontSize: 14, fontWeight: 700, lineHeight: '24px', letterSpacing: '-0.01em', color: 'inherit' } }, RAIL_BRAND_NAME))
  }
  RailBrandMark.displayName = 'HmRailBrandMark'
  RailBrandName.displayName = 'HmRailBrandName'
  return { RailBrandMark, RailBrandName }
}
