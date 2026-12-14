/* RAIL composition: the workspace + location pickers in the host Conversation header, so they are on the host's own Chat screen too (owner change 2026-12-13: "on all screens").

   RESEARCH (installed host, read-only: dsh-client-ui-conversation src/client/{apply.ts, contract/slots.ts, skeleton/ConversationHeader.tsx, skeleton/ConversationSession.tsx}; dsh-client-ui-layout; slot catalog):
     conversation.session.header.actions      list / session   title-adjacent; drawn only inside `!hideChrome`  -> NOT drawn on a blank Session (the Chat home) and not without a Session
     conversation.session.header.utilities    list / session   right-aligned; same `!hideChrome` block          -> same gap
     conversation.session.header.views.actions list / root     rows of the View tab row's More MENU, not a place for a control
     conversation.session.header.corner       single / session occupied by the host's right-sidebar ExpandButton -> replacing it would remove the host's toggle (never)
     conversation.header.leading              single / root    "Global navigation before the Session title, available without a Session": drawn by ConversationHeader
                                                               ALWAYS (blank Session, no Session, every Session). NO occupant in the installed host (slot catalog: occupants [], replaceRisk 'none').
   No ADDITIVE seat (list / hoc) is drawn on the blank Chat screen, which is exactly where the pickers were missing. `conversation.header.leading` is the only seat that is, and it is a single seat that
   nothing occupies and that is documented for global navigation, so taking it shadows no shipped UI. It is a JUDGEMENT CALL against the "additive seats only" brief: registered at the DEFAULT priority, so
   a second occupant (another plugin, or a future host occupant) makes OUR register() throw: we catch it, log ONE console.warn and draw nothing; we never register at a priority that would shadow somebody.
   Host seats that are NOT available for this: the host panels' own screens (Plugins, Automation tasks) have no header seat at all (FACTS.md Q3); `shell.overlay` (list, frame-wide, click-through) could float
   the pickers over them, but would overlap those screens' own headers: the next-best option, not done.

   The view is rail-scope.js (shared with the shell header); this file is the installer (feature detection with a REASON, like rail-brand.js) and the host-React component that owns the state. */

import { railReadTheme } from './rail-runtime.js'
import { RAIL_SCOPE_SEAT_MIN_WIDTH, railScopePath, railScopePickers, railScopeRouteFrom, railScopeSeatVisible } from './rail-scope.js'
import { railGlyph } from './rail-icons.js'
import { closesMenu, closesOnFocusOut } from './shell-model.js'

export const RAIL_SCOPE_SEAT = 'conversation.header.leading'
export const railScopeSeatUnavailableMessage = reason => `[dsh-studio] rail scope pickers unavailable in the Conversation header: ${reason}`
const messageOf = error => (error instanceof Error ? error.message : String(error))
/** The compact picker box in the host header (the shell's own is wider): each picker may shrink to 120px and grow to 220px. LITERAL classes: Tailwind reads the source. */
export const RAIL_SCOPE_SEAT_PICKER_CLASS = 'relative min-w-[120px] max-w-[220px] flex-[0_1_auto]'

/** Can the seat be taken? Never throws: { ok, reason }. A seat the host has not declared yet is waited for by inject(); a seat of another kind is refused. */
export function railScopeSeatDetect(slots) {
  if (slots === null || slots === undefined) return { ok: false, reason: 'the host slots service is missing' }
  if (typeof slots.inject !== 'function') return { ok: false, reason: 'the host slots service has no inject() method' }
  if (typeof slots.register !== 'function') return { ok: false, reason: 'the host slots service has no register() method' }
  if (typeof slots.spec === 'function') {
    let spec
    try { spec = slots.spec(RAIL_SCOPE_SEAT) } catch (error) { return { ok: false, reason: `spec("${RAIL_SCOPE_SEAT}") threw: ${messageOf(error)}` } }
    if (spec !== null && spec !== undefined && typeof spec === 'object' && spec.kind !== undefined && spec.kind !== 'single') return { ok: false, reason: `"${RAIL_SCOPE_SEAT}" is a ${String(spec.kind)} slot, not the single seat this was written for` }
  }
  return { ok: true, reason: '' }
}

/** Register the component into the seat (default priority: never shadows an occupant). Returns { status(), reason(), dispose() }; status 'installed' | 'pending' | 'unavailable' | 'disposed'. */
export function railScopeSeatInstall({ slots, Component, warn = () => {} } = {}) {
  let status = 'pending'
  let reason = ''
  let off = null
  const disposers = []
  const fail = why => {
    if (status === 'unavailable' || status === 'disposed') return
    status = 'unavailable'; reason = why
    if (off !== null) { try { off() } catch { /* already gone */ } off = null }
    try { warn(railScopeSeatUnavailableMessage(why)) } catch { /* logging must not break the host */ }
  }
  const found = railScopeSeatDetect(slots)
  if (!found.ok) fail(found.reason)
  else {
    try {
      const dispose = slots.inject(RAIL_SCOPE_SEAT, () => {
        if (status === 'unavailable' || status === 'disposed') return () => {}
        try { off = slots.register({ name: RAIL_SCOPE_SEAT }, Component) } catch (error) { fail(`registering "${RAIL_SCOPE_SEAT}" failed (the seat is probably occupied): ${messageOf(error)}`); return () => {} }
        status = 'installed'
        return () => { if (off !== null) { try { off() } catch { /* already gone */ } off = null } if (status === 'installed') status = 'pending' }
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (error) { fail(`inject("${RAIL_SCOPE_SEAT}") threw: ${messageOf(error)}`) }
  }
  return {
    status: () => status,
    reason: () => reason,
    dispose() {
      if (status === 'disposed') return
      status = 'disposed'
      for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* already gone */ } }
      if (off !== null) { try { off() } catch { /* already gone */ } off = null }
    },
  }
}

/** The component, built from the HOST's React (it is rendered by the host's Conversation header). Hooks are the host's; the view is rail-scope.js; a pick only moves the `#hm:` hash. */
export function railScopeSeatComponent({ hostReact, win, doc, storage = null }) {
  const h = hostReact.createElement
  const pickers = railScopePickers(h, (key, size, extra) => railGlyph(h, key, [size, 'shrink-0', extra].filter(Boolean).join(' ')))
  const hashOf = () => { try { return String(win.location.hash ?? '') } catch { return '' } }
  const subscribeHash = listener => { win.addEventListener('hashchange', listener); return () => win.removeEventListener('hashchange', listener) }
  const widthOf = () => { const value = Number(win.innerWidth); return Number.isFinite(value) && value > 0 ? value : 0 }
  const subscribeResize = listener => { win.addEventListener('resize', listener); return () => win.removeEventListener('resize', listener) }

  function RailScopeSeat() {
    const hash = hostReact.useSyncExternalStore(subscribeHash, hashOf, hashOf)
    const width = hostReact.useSyncExternalStore(subscribeResize, widthOf, widthOf)
    const [openId, setOpenId] = hostReact.useState(null)
    const [theme, setTheme] = hostReact.useState(() => railReadTheme({ win, storage }))
    const triggers = hostReact.useRef({})
    hostReact.useEffect(() => {
      const read = () => setTheme(previous => { const next = railReadTheme({ win, storage }); return previous === next ? previous : next })
      const timer = win.setInterval(read, 1500)
      return () => win.clearInterval(timer)
    }, [])
    hostReact.useEffect(() => { setOpenId(null) }, [hash])
    // One menu at a time: Escape closes it and returns focus to its trigger; a press outside closes it without stealing focus (the shell's rules).
    hostReact.useEffect(() => {
      if (openId === null) return undefined
      const onKey = event => {
        if (!closesMenu(event.key)) return
        setOpenId(null)
        try { triggers.current[openId]?.focus?.() } catch { /* nothing to focus */ }
      }
      const onPress = event => {
        const trigger = triggers.current[openId]
        const panel = doc.getElementById(`hm-${openId}-panel`)
        if (trigger?.contains?.(event.target) || panel?.contains?.(event.target)) return
        setOpenId(null)
      }
      doc.addEventListener('keydown', onKey)
      doc.addEventListener('pointerdown', onPress)
      return () => { doc.removeEventListener('keydown', onKey); doc.removeEventListener('pointerdown', onPress) }
    }, [openId])
    if (!railScopeSeatVisible(width > 0 ? width : undefined)) return null
    const route = railScopeRouteFrom(hash)
    const ui = {
      route, openId, wrapperClass: RAIL_SCOPE_SEAT_PICKER_CLASS, showTier: false,
      wrapperProps: (id, className) => ({
        className,
        onBlur: event => {
          if (openId !== id) return
          const next = event.relatedTarget
          if (closesOnFocusOut({ hasRelatedTarget: next !== null && next !== undefined, relatedTargetInside: event.currentTarget.contains(next) })) setOpenId(null)
        },
      }),
      triggerProps: id => ({ ref: node => { triggers.current[id] = node }, 'aria-expanded': openId === id, 'aria-controls': `hm-${id}-panel`, onClick: () => setOpenId(current => (current === id ? null : id)) }),
      onPick: (workspaceId, locationId) => {
        setOpenId(null)
        const path = railScopePath(route, workspaceId, locationId)
        if (path === null || path === hash) return
        try { win.location.hash = path } catch { /* the address is not ours to fix */ }
      },
    }
    return h('div', { 'data-dsh-studio': '', 'data-hm-host-scope': 'seat', 'data-theme': theme === 'dark' ? 'dark' : 'light', style: { display: 'contents' } },
      h('div', { 'data-hm-scope-seat': '', role: 'group', 'aria-label': 'Workspace and location', className: 'flex min-w-0 items-center gap-1.5 pl-1' },
        pickers.workspace(ui),
        h('span', { className: 'shrink-0 font-light text-slate-500 dark:text-slate-400', 'aria-hidden': 'true' }, '/'),
        pickers.location(ui),
        /* The scope above, the rail counts and the Chat panel's Inbox / DM rows are a synthetic HeyMogul fixture; the Conversation below is the DSH host's own. Said on the Chat screen itself (review M6). */
        h('span', { 'data-hm-seat-synthetic': '', role: 'note', title: RAIL_SCOPE_SEAT_NOTICE, 'aria-label': RAIL_SCOPE_SEAT_NOTICE, className: 'shrink-0 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' }, 'Synthetic scope')))
  }
  RailScopeSeat.displayName = 'HmRailScopeSeat'
  return RailScopeSeat
}

/** What the "Synthetic scope" label on the host Conversation header says in full. The Conversation itself is the host's, real. */
export const RAIL_SCOPE_SEAT_NOTICE = 'Synthetic data: the HeyMogul workspace and location, the rail counts and the Inbox / direct-message rows are a fixture, not DSH records. The conversation below is the DSH host\'s own.'

export { RAIL_SCOPE_SEAT_MIN_WIDTH }
