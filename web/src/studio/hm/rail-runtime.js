/* The host-facing half of the rail composition (?hmNav=rail): the Wrapper that replaces the shipped sidebar component, the small stores it reads, and the wiring of the
   peek store to the real clock and the DOM. The pure decisions are in rail-mode.js / rail-model.js, the markup in rail-views.js / rail-flyout.js.

   Every outside thing is INJECTED (host services through the bridge, window, document, storage, ReactDOM, the clock) so the whole thing renders and behaves under plain Node
   fakes. The Wrapper is rendered by the HOST's React with the SAME props the shipped component would get, so it uses `hostReact` hooks. */

import { RAIL_BAR_HEIGHT, RAIL_BAR_VAR, RAIL_THEME_KEY, RAIL_WIDTH, RAIL_WORKSPACES_LABEL, RAIL_WORKSPACES_SEAT, railCreateSwap, railThemeFor, railWorkspacesUnavailableMessage } from './rail-mode.js'
import { RAIL_COLUMN_BODIES, railColumnActive, railColumnMode, railWorkspacesDescribe } from './rail-column.js'
import {
  RAIL_CREATE_PLUGIN, RAIL_MORE_ENTRIES, RAIL_MORE_GAP, railActiveId, railAppsActiveTab, railBarVisible, railChatModel, railAppsModel, railCreateAvailability, railFlyoutPlacement, railModelItems, railMoreClosesOn,
  railMoreEntry, railMoreFailureText, railMoreKeyAction, railMoreModel, railMoreOpenedByKeyboard, railMorePlacement, railMorePick, railOverrideFor, railPlanClick, railScopeFrom, railToggleModel,
} from './rail-model.js'
import { RAIL_HOST_ATTR, railHostFooterCss, railHostRowsDescribe, railHostRowsPlan, railHostRowsSame, railHostSidebarCss } from './rail-host-rows.js'
import { RAIL_HOST_DRIVING_CSS, railHostAccountDrive, railHostAccountFacts } from './rail-host-account.js'
import { railAccountModel, railAccountPick, railAccountStore } from './rail-account.js'
import { createRailViews, railPlainClick } from './rail-views.js'
import { railAppsContent, railChatContent, railColumnShell, railFlyoutShell } from './rail-flyout.js'
import { peekRequestDetail, peekStore } from './peek-store.js'
import { pinStore } from './pin-store.js'
import { defaultPathFor, panelIdForSurface } from './native-panels.js'
import { parsePath, toHash } from './routes.js'
import { appTarget, createAppRegistry } from './app-registry.js'

const noop = () => {}
const NO_HOST_ROWS = Object.freeze({ hide: Object.freeze({ plugins: false, automation: false, more: false, account: false }), css: '', scope: '', reasons: Object.freeze({}) })
const NO_PLUGIN_PANELS = Object.freeze([])
const NO_PLUGIN_PANELS_STORE = { getSnapshot: () => NO_PLUGIN_PANELS, subscribe: () => () => {} }

/** The host's own colours decide "system" (a dark host under a light OS would otherwise show a white rail on a dark page): the body's background luminance, as Studio does. */
export function railHostScheme(win) {
  try {
    const matched = /rgba?\(([^)]+)\)/.exec(String(win.getComputedStyle(win.document.body).backgroundColor ?? ''))
    if (matched === null) return null
    const [r, g, b, a] = matched[1].split(',').map(value => Number(value.trim()))
    if (![r, g, b].every(Number.isFinite) || (Number.isFinite(a) && a < 0.2)) return null
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? 'dark' : 'light'
  } catch { return null }
}

export function railReadTheme({ win, storage }) {
  let stored = ''
  try { stored = storage?.getItem?.(RAIL_THEME_KEY) ?? '' } catch { stored = '' }
  let system = false
  try { system = win.matchMedia('(prefers-color-scheme: dark)').matches === true } catch { system = false }
  return railThemeFor({ stored, host: railHostScheme(win), system })
}

/** One tiny external store (a value + subscribers) in the shape useSyncExternalStore wants. */
function createCell(initial) {
  let value = initial
  const listeners = new Set()
  return {
    get: () => value,
    set(next) { if (next === value) return; value = next; for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

/** Real clock + DOM for the peek store: it stays open while the pointer is over the flyout / the pinned panel, or while a dialog / popper from it is open. */
export function railConfigurePeek({ win, doc }) {
  const over = selector => { try { return doc.querySelector(`${selector}:hover`) !== null } catch { return false } }
  peekStore.configure({
    setTimeout: (run, ms) => win.setTimeout(run, ms),
    clearTimeout: id => win.clearTimeout(id),
    pointerContext: () => ({
      overFlyout: over('[data-hm-flyout]'),
      overPanel: over('[data-hm-pinned-panel]'),
      popperOpen: (() => { try { return doc.querySelector('[role="dialog"][data-state="open"], [data-radix-popper-content-wrapper]') !== null } catch { return false } })(),
    }),
  })
}

export function createRailRuntime({ hostReact, ReactDOM, bridge, win, doc, storage = null, badges = {}, timers = null, warn = noop, accountStore = railAccountStore, pluginPanels = null, apps = null }) {
  const h = hostReact.createElement
  /* Plugin-added host sidebar panels ("Plugin Market" and any other plugin row; rail-plugin-panels.js): the store is created by the entry
     (main.jsx) over ctx.slots; absent in a bare runtime (tests) it is an empty, stable snapshot. */
  const panels = pluginPanels ?? NO_PLUGIN_PANELS_STORE
  const views = createRailViews({ hostReact })
  /* THE app registration + pinning contract (app-registry.js): the rail draws its pinned apps, More lists the rest. A preference in this browser's localStorage; it grants nothing. */
  const registry = apps ?? createAppRegistry({ storage })
  const selection = createCell(null)
  /** What the host column is ('column' | 'collapsed' | 'drawer'; 'unknown' until the sidebar wrapper has reported): the workspace switcher lives inside the host sidebar but is rendered by a different seat, so it cannot see the sidebar props. */
  const columnCell = createCell('unknown')
  /** The More menu: closed, or open (with the error a refused action left in it; `keyboard` = opened from the keyboard, so focus goes to its first row; `submenu` = the Plugins submenu is open; `focus` = where focus must go after the next render: 'first' submenu row | 'parent' row). */
  const MORE_CLOSED = Object.freeze({ open: false, error: '', keyboard: false, submenu: false, focus: '' })
  const moreCell = createCell(MORE_CLOSED)
  /** Is the "Pin to rail" list open inside the More menu? Closed whenever the menu closes. */
  const pinsCell = createCell(false)
  moreCell.subscribe(() => { if (moreCell.get().open !== true && pinsCell.get() === true) pinsCell.set(false) })
  /** The account menu behind the avatar at the bottom of the rail: closed, or open (`keyboard` = opened from the keyboard, so focus goes to its first row). */
  const ACCOUNT_CLOSED = Object.freeze({ open: false, keyboard: false, error: '' })
  const accountCell = createCell(ACCOUNT_CLOSED)
  /** The host's account launcher is hidden only while it can be driven: after a drive failed it is shown again (rail-host-account.js) until a drive succeeds. */
  const driveBroken = createCell(false)
  /** The last "signed out" fact the host's launcher told (a collapsed host column draws none, so the menu remembers what it last saw). */
  let lastSignedOut = null
  const hashCell = (() => {
    const listeners = new Set()
    let attached = false
    const fire = () => { for (const listener of [...listeners]) { try { listener() } catch { /* ignore */ } } }
    return {
      get: () => { try { return String(win.location.hash ?? '') } catch { return '' } },
      subscribe(listener) {
        listeners.add(listener)
        if (!attached) { win.addEventListener('hashchange', fire); attached = true }
        return () => { listeners.delete(listener); if (listeners.size === 0 && attached) { win.removeEventListener('hashchange', fire); attached = false } }
      },
    }
  })()

  const selectPanel = panelId => {
    try {
      const layout = bridge.get('layout')
      if (layout === undefined || typeof layout.selectPanel !== 'function') return false
      layout.selectPanel(panelId)
      return true
    } catch { return false }
  }
  const goHash = path => { try { win.location.hash = toHash(path) } catch { /* the address is not ours to fix */ } }
  const toggleHost = () => { try { bridge.get('layout')?.toggleSidebar?.() } catch { /* the host refused: the button stays */ } }
  const hostCanToggle = () => typeof bridge.get('layout')?.toggleSidebar === 'function'
  const openSession = id => { try { bridge.get('uiWorkspace')?.openSession?.(id) } catch { /* the host refused */ } }
  const snapshot = (service, key) => { try { return bridge.get(service)?.[key]?.getSnapshot?.() ?? null } catch { return null } }

  /** What a click on a rail / bar item does (rail-model.js railPlanClick), applied to the host. */
  /** Open a registered app: a route app moves the address and shows its host panel (as an account-menu pick does), a plugin panel is just selected. */
  const openApp = id => {
    const app = registry.get(id)
    if (app === undefined) return false
    const target = appTarget(app, railScopeFrom(hashCell.get()))
    if (target.path !== '') goHash(target.path)
    if (app.id === 'chat') selectPanel(null) // Chat IS the host Conversation (the rail item does the same)
    else if (target.panelId !== '') selectPanel(target.panelId)
    return true
  }

  function activate(item, event, activeId, hash) {
    if (!railPlainClick(event)) return
    event.preventDefault()
    if (item.appId !== undefined) { peekStore.dismiss('pick'); selection.set(null); openApp(item.appId); return }
    const plan = railPlanClick({ panelId: item.id, activeId, pinned: pinStore.getState() })
    if (!plan.known) return
    peekStore.dismiss('pick')
    if (plan.pin === 'set') pinStore.setPinnedPanel(plan.pinPanel)
    else if (plan.pin === 'unset') pinStore.setPinnedPanel(null)
    selection.set(plan.override === '' ? null : { id: plan.override, hash })
    const scope = railScopeFrom(hash)
    // The host selects the panel; the destination's page then restores its own last route (route memory) or claims its front door. Only an already-open panel is sent home here.
    const switched = plan.select === undefined ? true : selectPanel(plan.select)
    if (plan.frontDoor || (!switched && plan.select !== null)) goHash(defaultPathFor(item.id, scope))
    // Chat IS the host Conversation (no Studio page mounts), so nothing else would move the address: left alone it keeps the PREVIOUS page, a reload lands there and the rail / bar keep
    // highlighting it (independent review M6). The chat route is where Chat lives in the address; the host panel was selected first, so the page being left never reacts to it.
    else if (item.rail === 'chat') goHash(defaultPathFor(item.id, scope))
  }

  /* ── the More menu: Plugins (with the host More menu's two actions as its submenu) and Automation tasks ────────────────────────────────────────────────────────── */
  const availability = entryId => (typeof bridge.availability === 'function' ? bridge.availability(entryId) : { available: false, reason: 'No host bridge is wired in this runtime.' })
  const failureOf = error => (error instanceof Error ? error.message : String(error))

  /**
   * Run one row. Bridged rows go through the host bridge (host-bridge.js run(): never throws, reports a refusal). "Create your plugin" is RUNTIME-ONLY here (not a host-capabilities entry:
   * the inventory is the audited list of bridged host navigation and this is a session start with a prompt, a call the bridge's fixed-argument entries do not express): it calls exactly what the host's
   * own row calls, `uiWorkspace.startSession(undefined, { agentPreset: 'cordis', prompt, whenDraftExists: 'append' })`, and does NOT check the preset: if the host cannot create the session, its own
   * Workspace notice says so, and a throw or a rejection is shown inside the menu as well. Returns { ok, message }; a promise returned by the host is watched and its rejection reopens the menu.
   */
  function runMoreRow(row) {
    if (row.id === 'create-plugin') {
      const target = bridge.get('uiWorkspace')
      if (target === undefined || typeof target.startSession !== 'function') return { ok: false, message: railCreateAvailability(target).reason }
      try {
        const returned = target.startSession(undefined, { ...RAIL_CREATE_PLUGIN })
        if (returned !== null && returned !== undefined && typeof returned.then === 'function') returned.then(undefined, error => moreCell.set({ ...MORE_CLOSED, open: true, error: railMoreFailureText(row, failureOf(error)) }))
        return { ok: true, message: '' }
      } catch (error) { return { ok: false, message: failureOf(error) } }
    }
    /* A plugin-added host panel ("Plugin Market", ...): select its main panel through the host layout service. */
    if (typeof row.panelId === 'string' && row.panelId !== '') {
      return selectPanel(row.panelId)
        ? { ok: true, message: '' }
        : { ok: false, message: `The host did not open the "${row.label}" panel.` }
    }
    const entryId = RAIL_MORE_ENTRIES[row.id]
    if (entryId === undefined || entryId === null) return { ok: false, message: 'This row has no host action.' }
    if (typeof bridge.run !== 'function') return { ok: false, message: 'No host bridge is wired in this runtime.' }
    const outcome = bridge.run(entryId)
    return outcome.ok === true ? { ok: true, message: '' } : { ok: false, message: outcome.message || outcome.reason || 'The host refused.' }
  }
  const pluginPanelRows = () => {
    const layout = bridge.get('layout')
    const available = layout !== undefined && layout !== null && typeof layout.selectPanel === 'function'
    let list = []
    try { list = panels.getSnapshot() } catch { list = [] }
    return (Array.isArray(list) ? list : []).map(panel => ({
      id: panel.id, label: panel.label, available,
      reason: available ? '' : 'The host layout service is not available in this runtime, so this panel cannot be opened from here.',
    }))
  }
  /** `where` 'rail' (desktop) lists every app the rail does not hold; 'bar' (phone: the bar fits the six core apps) also lists the pinned non-core apps. A plugin panel is listed only while it is not pinned. */
  const moreModelFor = (_open, where = 'rail') => {
    const snap = registry.getSnapshot()
    const listed = where === 'bar' ? snap.apps.filter(app => !(app.kind === 'core' && registry.isPinned(app.id))) : snap.more
    const ids = new Set(listed.map(app => app.id))
    return railMoreModel({
      plugins: availability(RAIL_MORE_ENTRIES.plugins), automation: availability(RAIL_MORE_ENTRIES['automation-tasks']), browse: availability(RAIL_MORE_ENTRIES['browse-plugins']), create: railCreateAvailability(bridge.get('uiWorkspace')),
      panels: pluginPanelRows().filter(panel => ids.has(`panel:${panel.id}`) || registry.get(`panel:${panel.id}`) === undefined),
      apps: listed.filter(app => app.owner === 'studio'),
      pins: { open: pinsCell.get() === true, items: snap.apps.filter(app => app.pinnable === true).map(app => ({ id: app.id, label: app.label, pinned: registry.isPinned(app.id) })) },
    })
  }
  const toggleMore = event => {
    peekStore.dismiss('pick')
    accountCell.set(ACCOUNT_CLOSED) // one menu at a time
    const open = moreCell.get().open === true
    moreCell.set(open ? MORE_CLOSED : { ...MORE_CLOSED, open: true, keyboard: railMoreOpenedByKeyboard(event) })
  }
  const pickMore = model => rowId => {
    const row = railMorePick(model, rowId)
    if (row === null) return
    // "Pin to rail" opens / closes its list; a pin row flips ONE app between the rail and More (the menu stays open: the person sees it move); an app row opens the app.
    if (row.id === 'pin-to-rail') { pinsCell.set(pinsCell.get() !== true); return }
    if (row.id.startsWith('pin:')) { if (registry.isPinned(row.appId)) registry.unpin(row.appId); else registry.pin(row.appId); return }
    if (row.id.startsWith('app:')) { moreCell.set(MORE_CLOSED); openApp(row.appId); return }
    const outcome = runMoreRow(row)
    moreCell.set(outcome.ok ? MORE_CLOSED : { ...moreCell.get(), open: true, error: railMoreFailureText(row, outcome.message), keyboard: false, focus: '' })
  }
  /** Open / close the Plugins submenu (hover, the chevron, ArrowRight / ArrowLeft); `focus` says where focus goes once it has rendered. */
  const setSubmenu = (open, focus = '') => { const now = moreCell.get(); if (now.open === true) moreCell.set({ ...now, submenu: open === true, focus }) }

  /* ── the account menu (avatar at the bottom of the rail) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const toggleAccount = event => {
    peekStore.dismiss('pick')
    moreCell.set(MORE_CLOSED) // one menu at a time
    accountCell.set(accountCell.get().open === true ? ACCOUNT_CLOSED : { open: true, keyboard: railMoreOpenedByKeyboard(event) })
  }
  /** What a pick does: a navigation row moves the hash into the current scope and asks the host to show the destination's panel (the pages restore / claim their route, as for a rail click); an action row
   *  calls the handler the shell published; an Appearance radio calls the published theme setter and leaves the menu open (the person sees the result). */
  const pickAccount = model => rowId => {
    const row = railAccountPick(model, rowId)
    if (row === null) return
    if (row.kind === 'radio') {
      try { model.sections.find(section => section.kind === 'appearance')?.onChange?.(row.key) } catch { /* the setter refused: the radio stays as it was */ }
      return
    }
    accountCell.set(ACCOUNT_CLOSED)
    if (row.kind === 'host') { void runHostRow(row, model); return }
    if (row.kind === 'navigate') {
      if (row.path === '') return
      try { win.location.hash = row.path } catch { /* the address is not ours to fix */ }
      selectPanel(panelIdForSurface(row.surface))
    } else if (typeof row.onSelect === 'function') {
      try { row.onSelect() } catch { /* the handler's own failure is the page's to report */ }
    }
  }
  /** What the account menu may offer of the DSH host: `drive` = its own launcher is on screen (or its collapsed column can be opened) and no drive has failed; `plugins` = the host Plugins page is bridged. */
  const hostAccountFor = () => {
    const facts = railHostAccountFacts(doc)
    if (facts.signedOut !== null) lastSignedOut = facts.signedOut
    const collapsed = columnCell.get() === 'collapsed'
    const drive = driveBroken.get() !== true && (facts.found === 1 || (facts.found === 0 && collapsed && hostCanToggle()))
    return { drive, facts: { ...facts, signedOut: facts.signedOut ?? lastSignedOut }, plugins: availability(RAIL_MORE_ENTRIES.plugins) }
  }
  const accountModelFor = hash => railAccountModel({ published: accountStore.get(), hash, hostAccount: hostAccountFor(), error: accountCell.get().error ?? '' })
  /** A host row of the account menu: drive the host's own launcher (Settings / Feedback / Sign in), or open its Plugins page through the bridge. A failure keeps the menu open and says why. */
  async function runHostRow(row) {
    const action = row.hostAction
    const fail = message => accountCell.set({ open: true, keyboard: false, error: message })
    if (action?.type === 'bridge') {
      const outcome = bridge.run(action.entry)
      if (outcome.ok !== true) fail(`"${row.label}" did not open: ${outcome.message || outcome.reason || 'the host refused'}. Workspace Settings → DSH host lists where it lives.`)
      return
    }
    const done = await railHostAccountDrive({
      doc, action: action?.action, section: action?.section ?? '',
      ensureOpen: columnCell.get() === 'collapsed' ? toggleHost : null,
    })
    if (done.ok === true) { driveBroken.set(false); return } // a missing Account section is not a failure: the host Settings is open on its first section
    driveBroken.set(true) // the launcher is shown again: the host's own row is the way
    fail(`"${row.label}" did not open: ${done.message} The host's own launcher is shown again at the foot of its sidebar; Workspace Settings → DSH host lists where each setting lives.`)
  }

  function useRailTheme() {
    const [theme, setTheme] = hostReact.useState(() => railReadTheme({ win, storage }))
    hostReact.useEffect(() => {
      const read = () => setTheme(previous => { const next = railReadTheme({ win, storage }); return previous === next ? previous : next })
      read()
      const timer = win.setInterval(read, 1500)
      return () => win.clearInterval(timer)
    }, [])
    return theme
  }

  /** The HOST's own colour regime ('dark' | 'light'), polled like the rail theme: the lavender paint of the host sidebar follows it (B3), because the host's text colours do. A person's Studio theme
   *  choice can differ from the host's colours, so the paint never reads that choice. Falls back to the rail theme when the host's colours cannot be read. */
  function useHostScheme(theme) {
    const [scheme, setScheme] = hostReact.useState(() => railHostScheme(win) ?? theme)
    hostReact.useEffect(() => {
      const read = () => setScheme(previous => { const next = railHostScheme(win) ?? theme; return previous === next ? previous : next })
      read()
      const timer = win.setInterval(read, 1500)
      return () => win.clearInterval(timer)
    }, [theme])
    return scheme
  }

  /** The hovered item's rect and the rail's right edge, read from the DOM now (the flyout sits beside THAT item, not at the top of the rail). */
  const readAnchor = panel => {
    try {
      const item = doc.querySelector(`[data-hm-rail-item="${panel}"]`)
      const rail = doc.querySelector('[data-hm-rail]')
      const itemRect = item?.getBoundingClientRect?.()
      const railRect = rail?.getBoundingClientRect?.()
      return {
        anchor: itemRect === undefined ? null : { top: itemRect.top, bottom: itemRect.bottom },
        railRight: railRect?.right ?? itemRect?.right ?? RAIL_WIDTH,
      }
    } catch { return { anchor: null, railRight: RAIL_WIDTH } }
  }
  const viewportHeight = () => { const value = Number(win.innerHeight); return Number.isFinite(value) && value > 0 ? value : 0 }
  const useLayoutEffectSafe = typeof hostReact.useLayoutEffect === 'function' ? hostReact.useLayoutEffect : hostReact.useEffect

  /** The Chat panel content from REAL host data: ONE builder for the hover flyout and the pinned column panel, so the two can never drift (both draw the stateful RailChatPanel of rail-flyout.js). */
  const chatBody = ({ tab, agent, setTab, setAgent }) => railChatContent(h, {
    model: railChatModel({ sessionsSnapshot: snapshot('sessions', 'list'), workspacesSnapshot: snapshot('workspaces', 'list'), tab, selectedAgentId: agent }),
    onTab: setTab, onAgent: setAgent, onSession: openSession,
  })

  function FlyoutHost({ panel, theme, scope, route }) {
    const [tab, setTab] = hostReact.useState('sessions')
    const [agent, setAgent] = hostReact.useState('')
    const [query, setQuery] = hostReact.useState('')
    const [place, setPlace] = hostReact.useState(() => railFlyoutPlacement({ ...readAnchor(panel), height: 0, viewport: { height: viewportHeight() } }))
    const box = hostReact.useRef(null)
    hostReact.useEffect(() => {
      const onKey = event => { if (event.key === 'Escape') peekStore.dismiss('escape') }
      const onDown = event => { if (!(event.target?.closest?.('[data-hm-flyout], [data-hm-rail]'))) peekStore.dismiss('outside') }
      doc.addEventListener('keydown', onKey)
      doc.addEventListener('pointerdown', onDown)
      return () => { doc.removeEventListener('keydown', onKey); doc.removeEventListener('pointerdown', onDown) }
    }, [])
    // Place the box beside the hovered item: measured after every render (a tab / search can change its height), and again when the window is resized. Only a CHANGED
    // placement is stored, so this settles after one pass.
    const [, setResizes] = hostReact.useState(0)
    hostReact.useEffect(() => {
      const onResize = () => setResizes(count => count + 1)
      win.addEventListener('resize', onResize)
      return () => win.removeEventListener('resize', onResize)
    }, [])
    useLayoutEffectSafe(() => {
      const next = railFlyoutPlacement({ ...readAnchor(panel), height: box.current?.scrollHeight ?? 0, viewport: { height: viewportHeight() } })
      setPlace(previous => (previous.left === next.left && previous.top === next.top && previous.maxHeight === next.maxHeight ? previous : next))
    })
    const body = panel === 'chat'
      ? chatBody({ tab, agent, setTab, setAgent })
      : railAppsContent(h, {
        model: railAppsModel({ scope, query, activeTab: railAppsActiveTab(route) }), query, onQuery: setQuery,
        onOpen: (path, event) => { if (railPlainClick(event)) { event.preventDefault(); goHash(path); selectPanel('hm-apps') } },
      })
    return railFlyoutShell(h, { panel, theme, left: place.left, top: place.top, maxHeight: place.maxHeight, boxRef: box, onEnter: () => peekStore.enterFlyout(), onLeave: () => peekStore.leaveFlyout(), onPick: () => peekStore.dismiss('pick'), children: body })
  }

  /** The open More menu (rendered by the host's React in a body portal). Closes on Escape / Tab (focus goes back to the trigger), an outside press, a route change (the wrapper) and a pick. */
  function MoreHost({ kind, model, theme, error, keyboard, submenu, focus }) {
    const box = hostReact.useRef(null)
    const subBox = hostReact.useRef(null)
    const triggerOf = () => doc.querySelector(`[data-hm-more-trigger="${kind}"]`)
    const place = () => {
      const trigger = triggerOf()
      const rail = doc.querySelector('[data-hm-rail]')
      const rect = trigger?.getBoundingClientRect?.()
      const railRect = rail?.getBoundingClientRect?.()
      return railMorePlacement({ kind, anchor: rect === undefined ? null : { top: rect.top, bottom: rect.bottom }, railRight: railRect?.right ?? RAIL_WIDTH, height: box.current?.scrollHeight ?? 0, viewport: { height: viewportHeight() } })
    }
    /* The desktop submenu sits beside the menu, its top on the Plugins row (the same placement rule, with the menu's right edge as the "rail"). */
    const placeSub = () => {
      const menu = box.current?.getBoundingClientRect?.()
      const row = doc.querySelector('[data-hm-more-row="plugins"]')?.getBoundingClientRect?.()
      if (menu === undefined || row === undefined) return null
      const placed = railMorePlacement({ kind: 'rail', anchor: { top: row.top - 8, bottom: row.bottom + 8 }, railRight: menu.right - RAIL_MORE_GAP, height: subBox.current?.scrollHeight ?? 0, viewport: { height: viewportHeight() } })
      return { left: placed.left + 4, top: placed.top } // placed.left is the menu's right edge (the +GAP of the rule cancels the -GAP above): 4px of air between the two menus
    }
    const [placement, setPlacement] = hostReact.useState(place)
    const [subPlacement, setSubPlacement] = hostReact.useState(null)
    const [, setResizes] = hostReact.useState(0)
    hostReact.useEffect(() => {
      const onKey = event => {
        if (!railMoreClosesOn({ kind: 'key', key: event.key })) return
        const now = moreCell.get()
        const inSub = (() => { try { return doc.activeElement?.closest?.('[data-hm-more-level="sub"]') != null } catch { return false } })()
        const action = railMoreKeyAction(event.key, { isSub: inSub, submenuOpen: now.submenu === true })
        if (action.type === 'closeSub') {
          // First Escape: the submenu only (focus to the Plugins row when it was inside); the second closes the menu.
          moreCell.set({ ...now, submenu: false, focus: action.focusParent ? 'parent' : '' })
          return
        }
        moreCell.set(MORE_CLOSED)
        // Focus returns to the control that opened the menu (Escape: the website's rule; Tab: so the Tab continues from there, not from a row that is going away).
        try { triggerOf()?.focus?.() } catch { /* nothing to focus */ }
      }
      const onDown = event => {
        const target = event.target
        const insideMenu = typeof target?.closest === 'function' && target.closest('[data-hm-more-menu]') !== null
        const onTrigger = typeof target?.closest === 'function' && target.closest('[data-hm-more-trigger]') !== null
        if (railMoreClosesOn({ kind: 'pointer', insideMenu, onTrigger })) moreCell.set(MORE_CLOSED)
      }
      const onResize = () => setResizes(count => count + 1)
      doc.addEventListener('keydown', onKey)
      doc.addEventListener('pointerdown', onDown)
      win.addEventListener('resize', onResize)
      return () => { doc.removeEventListener('keydown', onKey); doc.removeEventListener('pointerdown', onDown); win.removeEventListener('resize', onResize) }
    }, [])
    hostReact.useEffect(() => { if (keyboard) { try { box.current?.querySelector?.('[data-hm-more-row]')?.focus?.() } catch { /* no row to focus */ } } }, [])
    // A focus request from a key (ArrowRight / ArrowLeft / the first Escape) is honoured once the submenu has rendered, then cleared.
    hostReact.useEffect(() => {
      if (focus === '') return
      try {
        if (focus === 'first') doc.querySelector('[data-hm-more-level="sub"]')?.focus?.()
        else if (focus === 'parent') doc.querySelector('[data-hm-more-row="plugins"]')?.focus?.()
      } catch { /* nothing to focus */ }
      const now = moreCell.get()
      if (now.focus !== '') moreCell.set({ ...now, focus: '' })
    }, [focus, submenu])
    useLayoutEffectSafe(() => {
      const next = place()
      setPlacement(previous => (previous.kind === next.kind && previous.left === next.left && previous.top === next.top && previous.maxHeight === next.maxHeight ? previous : next))
      const sub = submenu === true && kind === 'rail' ? placeSub() : null
      setSubPlacement(previous => ((previous === null && sub === null) || (previous !== null && sub !== null && previous.left === sub.left && previous.top === sub.top) ? previous : sub))
    })
    return h(views.RailMoreMenu, { model, theme, placement, subPlacement: subPlacement ?? undefined, submenu: submenu === true, error, boxRef: box, subRef: subBox, onSubmenu: setSubmenu, onPick: row => pickMore(model)(row.id) })
  }

  /** The open account menu (host React, body portal): placed beside the avatar and flipped upward (the avatar is at the bottom), closed by Escape / Tab (focus back on the avatar), an outside press, a route change, a pick. */
  function AccountHost({ model, theme, keyboard }) {
    const box = hostReact.useRef(null)
    const triggerOf = () => doc.querySelector('[data-hm-account-trigger="rail"]')
    const place = () => {
      const rect = triggerOf()?.getBoundingClientRect?.()
      const railRect = doc.querySelector('[data-hm-rail]')?.getBoundingClientRect?.()
      return railMorePlacement({ kind: 'rail', anchor: rect === undefined ? null : { top: rect.top, bottom: rect.bottom }, railRight: railRect?.right ?? RAIL_WIDTH, height: box.current?.scrollHeight ?? 0, viewport: { height: viewportHeight() } })
    }
    const [placement, setPlacement] = hostReact.useState(place)
    const [, setResizes] = hostReact.useState(0)
    hostReact.useEffect(() => {
      const onKey = event => {
        if (!railMoreClosesOn({ kind: 'key', key: event.key })) return
        accountCell.set(ACCOUNT_CLOSED)
        try { triggerOf()?.focus?.() } catch { /* nothing to focus */ }
      }
      const onDown = event => {
        const target = event.target
        const insideMenu = typeof target?.closest === 'function' && target.closest('[data-hm-account-menu]') !== null
        const onTrigger = typeof target?.closest === 'function' && target.closest('[data-hm-account-trigger]') !== null
        if (railMoreClosesOn({ kind: 'pointer', insideMenu, onTrigger })) accountCell.set(ACCOUNT_CLOSED)
      }
      const onResize = () => setResizes(count => count + 1)
      doc.addEventListener('keydown', onKey)
      doc.addEventListener('pointerdown', onDown)
      win.addEventListener('resize', onResize)
      return () => { doc.removeEventListener('keydown', onKey); doc.removeEventListener('pointerdown', onDown); win.removeEventListener('resize', onResize) }
    }, [])
    hostReact.useEffect(() => { if (keyboard) { try { box.current?.querySelector?.('[data-hm-account-row]')?.focus?.() } catch { /* no row to focus */ } } }, [])
    useLayoutEffectSafe(() => {
      const next = place()
      setPlacement(previous => (previous.left === next.left && previous.top === next.top && previous.maxHeight === next.maxHeight ? previous : next))
    })
    return h(views.RailAccountMenu, { model, theme, placement, boxRef: box, onPick: row => pickAccount(model)(row.id) })
  }

  /** The window width, live: the phone bar must not outlive a resize to a desktop width (the host's drawer flag alone is not trusted). */
  function useViewportWidth() {
    const read = () => { const value = Number(win.innerWidth); return Number.isFinite(value) && value > 0 ? value : 0 }
    const subscribe = listener => { win.addEventListener('resize', listener); return () => win.removeEventListener('resize', listener) }
    return hostReact.useSyncExternalStore(subscribe, read, read)
  }

  /** Replaces the shipped sidebar component. Same props in; [rail] + [the original, 64px narrower] out; the drawer (phones) keeps the original untouched plus the bottom bar. */
  function makeWrapper(Original) {
    function HmRailSidebar(props) {
      hostReact.useSyncExternalStore(bridge.subscribe, bridge.version, bridge.version)
      const hash = hostReact.useSyncExternalStore(hashCell.subscribe, hashCell.get, hashCell.get)
      const peek = hostReact.useSyncExternalStore(peekStore.subscribe, peekStore.getState, peekStore.getState)
      const chosen = hostReact.useSyncExternalStore(selection.subscribe, selection.get, selection.get)
      const more = hostReact.useSyncExternalStore(moreCell.subscribe, moreCell.get, moreCell.get)
      hostReact.useSyncExternalStore(pinsCell.subscribe, pinsCell.get, pinsCell.get)
      const accountState = hostReact.useSyncExternalStore(accountCell.subscribe, accountCell.get, accountCell.get)
      hostReact.useSyncExternalStore(accountStore.subscribe, accountStore.get, accountStore.get)
      const registered = hostReact.useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot)
      const theme = useRailTheme()
      const hostScheme = useHostScheme(theme)
      const accountDriveBroken = hostReact.useSyncExternalStore(driveBroken.subscribe, driveBroken.get, driveBroken.get)
      const width = useViewportWidth()
      // The bar is drawn on a phone only: host drawer mode AND narrower than 768px. 0 = unknown width, which trusts the host's own drawer flag.
      const showBar = railBarVisible({ drawer: props.drawer, width: width > 0 ? width : undefined })
      hostReact.useEffect(() => {
        if (!showBar) return undefined
        // The bar is 56px plus the safe-area inset: our pages pad by exactly that.
        doc.documentElement.style.setProperty(RAIL_BAR_VAR, `calc(${RAIL_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))`)
        return () => doc.documentElement.style.removeProperty(RAIL_BAR_VAR)
      }, [showBar])
      // The workspace switcher (below) reads what the column is from here: collapsed / drawer render the host's own region, nothing of ours.
      const columnMode = railColumnMode({ collapsed: props.collapsed === true, drawer: props.drawer === true })
      useLayoutEffectSafe(() => { columnCell.set(columnMode) }, [columnMode])
      useLayoutEffectSafe(() => () => columnCell.set('unknown'), [])
      // A new address, or the host sidebar turning into / out of a drawer, makes an open More menu stale.
      hostReact.useEffect(() => { moreCell.set(MORE_CLOSED); accountCell.set(ACCOUNT_CLOSED) }, [hash, props.drawer === true])
      // The host's own Plugins / Automation tasks / More rows are hidden (desktop column only; the phone drawer is the host's own) when they were found AND the More menu can offer what they did.
      const hostCol = hostReact.useRef(null)
      const [hostRows, setHostRows] = hostReact.useState(NO_HOST_ROWS)
      const hidingOn = props.drawer !== true && props.collapsed !== true
      // Plugin-added host sidebar panels ("Plugin Market", ...): subscribe to the panel store so a row a plugin adds later is hidden and listed under More.
      const pluginPanelRows = hostReact.useSyncExternalStore(panels.subscribe, panels.getSnapshot, panels.getSnapshot)
      const pluginPanelLabels = (Array.isArray(pluginPanelRows) ? pluginPanelRows : []).map(panel => panel.label)
      const pluginPanelKey = pluginPanelLabels.join('\u0001')
      hostReact.useEffect(() => { registry.syncPanels(pluginPanelRows) }, [pluginPanelKey])
      const can = {
        plugins: availability(RAIL_MORE_ENTRIES.plugins).available === true,
        automation: availability(RAIL_MORE_ENTRIES['automation-tasks']).available === true,
        more: availability(RAIL_MORE_ENTRIES['browse-plugins']).available === true && railCreateAvailability(bridge.get('uiWorkspace')).available === true,
        account: accountDriveBroken !== true,
        panels: (() => { try { return typeof bridge.get('layout')?.selectPanel === 'function' } catch { return false } })(),
      }
      const canKey = `${can.plugins}/${can.automation}/${can.more}/${can.panels}/${can.account}`
      hostReact.useEffect(() => {
        if (!hidingOn) { setHostRows(previous => (previous.css === '' ? previous : NO_HOST_ROWS)); return undefined }
        const column = hostCol.current
        if (column === null || column === undefined) return undefined
        const hasSupport = (() => { try { return win.CSS?.supports?.('selector(:has(*))') === true } catch { return false } })()
        const scan = () => { const plan = railHostRowsPlan({ navs: railHostRowsDescribe(column), can, hasSupport, pluginLabels: can.panels === true ? pluginPanelLabels : [] }); setHostRows(previous => (railHostRowsSame(previous, plan) ? previous : plan)) }
        scan()
        // The host draws its rows after us and redraws them on its own: re-scan (once per frame) when its subtree changes. Hiding is CSS, so a re-scan never changes the DOM it watches.
        let frame = 0
        const Observer = win.MutationObserver
        const schedule = () => {
          if (typeof win.requestAnimationFrame !== 'function') { scan(); return }
          if (frame === 0) frame = win.requestAnimationFrame(() => { frame = 0; scan() })
        }
        const observer = typeof Observer === 'function' ? new Observer(schedule) : null
        if (observer !== null) observer.observe(column, { childList: true, subtree: true })
        return () => { if (observer !== null) observer.disconnect(); if (frame !== 0 && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frame) }
      }, [hidingOn, canKey, pluginPanelKey])
      const route = parsePath(hash)
      const scope = railScopeFrom(hash)
      const items = railModelItems({ badges, route, override: railOverrideFor(chosen, hash), scope, apps: registered.rail })
      const activeId = railActiveId({ route, override: railOverrideFor(chosen, hash) })
      const onItemClick = (item, event) => activate(item, event, activeId, hash)
      const moreModel = moreModelFor(false, props.drawer === true ? 'bar' : 'rail')
      const accountMenu = accountModelFor(hash)
      const moreProps = { entry: railMoreEntry({ open: more.open }), onToggle: toggleMore }
      if (props.drawer === true) {
        return h(hostReact.Fragment, null, h(Original, props),
          showBar ? ReactDOM.createPortal(h(views.RailBottomBar, { items: items.filter(item => item.appId === undefined), theme, onItemClick, more: moreProps }), doc.body) : null,
          showBar && more.open ? ReactDOM.createPortal(h(MoreHost, { kind: 'bar', model: moreModel, theme, error: more.error, keyboard: more.keyboard, submenu: more.submenu, focus: more.focus }), doc.body) : null)
      }
      const peekRequest = (item, open, sticky) => peekStore.handleRequest(peekRequestDetail(open, sticky, item.rail))
      const rail = h(views.RailNav, {
        items, theme, flyoutOpen: peek.open, more: moreProps, account: { label: accountMenu.label, initials: accountMenu.initials, expanded: accountState.open, onToggle: toggleAccount }, toggle: railToggleModel({ expanded: props.collapsed !== true, available: hostCanToggle() }), onToggle: toggleHost,
        onItemClick, onItemEnter: item => peekRequest(item, true, false), onItemLeave: item => peekRequest(item, false, false),
        onItemFocus: (item, event) => { if (!event.currentTarget.matches(':hover')) peekRequest(item, true, true) }, onEscape: () => peekStore.dismiss('escape'),
      })
      return h('div', { 'data-hm-sidebar-wrap': '', style: { display: 'flex', height: '100%', width: '100%' } }, rail,
        props.collapsed === true ? null : h('div', { ref: hostCol, [RAIL_HOST_ATTR]: '', 'data-hm-host-rows': Object.keys(hostRows.hide).filter(key => hostRows.hide[key]).join(' '), style: { flex: 1, minWidth: 0, height: '100%', overflow: 'hidden' } },
          hostRows.css === '' ? null : h('style', { 'data-hm-host-rows-css': '' }, hostRows.css),
          h('style', { 'data-hm-host-sidebar-css': hostScheme === 'dark' ? 'dark' : 'light' }, `${railHostSidebarCss(hostScheme)}\n${railHostFooterCss(hostScheme)}\n${RAIL_HOST_DRIVING_CSS}`),
          h(Original, { ...props, width: Math.max(0, Number(props.width) - RAIL_WIDTH) })),
        peek.open ? ReactDOM.createPortal(h(FlyoutHost, { panel: peek.panel, theme, scope, route, key: peek.panel }), doc.body) : null,
        accountState.open ? ReactDOM.createPortal(h(AccountHost, { model: accountMenu, theme, keyboard: accountState.keyboard }), doc.body) : null,
        more.open ? ReactDOM.createPortal(h(MoreHost, { kind: 'rail', model: moreModel, theme, error: more.error, keyboard: more.keyboard, submenu: more.submenu, focus: more.focus }), doc.body) : null)
    }
    HmRailSidebar.displayName = 'HmRailSidebar'
    return HmRailSidebar
  }

  /** OUR Chat panel in the host column: the pinned state of the Chat item of the rail. Its own tab / agent state; it re-reads the host sessions and workspaces whenever the bridge changes. */
  function RailColumnChat() {
    hostReact.useSyncExternalStore(bridge.subscribe, bridge.version, bridge.version)
    const theme = useRailTheme()
    const [tab, setTab] = hostReact.useState('sessions')
    const [agent, setAgent] = hostReact.useState('')
    return railColumnShell(h, { theme, children: chatBody({ tab, agent, setTab, setAgent }) })
  }

  /* The swap controller of the workspace region (null until start()): the switcher only draws ours while it is installed. A wrapper built without start() (a test) counts as installed. */
  let workspaces = null
  const workspacesStatus = () => (workspaces === null ? 'installed' : workspaces.status())

  /**
   * Replaces the shipped `sidebar.workspaces` component (the Workspaces / session browser of the host). Same props in; out comes EITHER the original with the SAME props OR our Chat panel, decided by
   * railWorkspacesDescribe from the ACTIVE destination (the rail's own source: the #hm: route or the item a click chose). Chat -> ours; every other destination, a collapsed column, a drawer and a
   * rail-width render -> the original. The brand row and the New Session row of the host are not in this region and are never touched.
   */
  function makeWorkspacesWrapper(Original) {
    function HmRailWorkspaces(props) {
      const hash = hostReact.useSyncExternalStore(hashCell.subscribe, hashCell.get, hashCell.get)
      const chosen = hostReact.useSyncExternalStore(selection.subscribe, selection.get, selection.get)
      const mode = hostReact.useSyncExternalStore(columnCell.subscribe, columnCell.get, columnCell.get)
      const decision = railWorkspacesDescribe({ swap: workspacesStatus(), destination: railColumnActive({ hash, chosen }), mode, wide: props?.wide })
      return decision.body === RAIL_COLUMN_BODIES.ours ? h(RailColumnChat, { key: 'rail-column-chat' }) : h(Original, props)
    }
    HmRailWorkspaces.displayName = 'HmRailWorkspaces'
    return HmRailWorkspaces
  }

  const statusListeners = new Set()
  const idle = railCreateSwap({ slots: null, makeWrapper, warn, timers })
  let current = idle
  return {
    makeWrapper,
    /** The workspace-region switcher factory (testable without start()). */
    makeWorkspacesWrapper,
    /** The column mode the sidebar wrapper reports (testable without a DOM). */
    column: { mode: columnCell.get, set: columnCell.set, subscribe: columnCell.subscribe },
    /** The More menu's controller (the wrapper uses these same functions; exposed so the behaviour is testable without a DOM). */
    /** The account menu's controller (testable without a DOM). */
    account: { state: () => accountCell.get(), toggle: toggleAccount, modelFor: accountModelFor, pick: (model, rowId) => pickAccount(model)(rowId) },
    /** The app registry this rail draws from (pin / unpin / register; the same object the tests drive). */
    apps: registry,
    more: { state: () => moreCell.get(), pinsOpen: () => pinsCell.get(), subscribe: moreCell.subscribe, toggle: toggleMore, modelFor: moreModelFor, setSubmenu, pick: (model, rowId) => pickMore(model)(rowId), run: runMoreRow },
    /** Detect + swap + watch for a late entry. `onUnavailable(reason)` runs once when the swap is impossible (the caller registers the native rows then). Returns a disposer. */
    start({ slots, onUnavailable = noop }) {
      railConfigurePeek({ win, doc })
      const offPanels = panels.subscribe(() => { try { registry.syncPanels(panels.getSnapshot()) } catch { /* a bad panel list is not ours to fix */ } })
      try { registry.syncPanels(panels.getSnapshot()) } catch { /* ignore */ }
      /* The workspace region: wrapped the same feature-detected way, with its OWN one-line warning (the hover flyout keeps working whatever happens here). If the rail itself cannot be installed
         the region swap goes too: without the rail there is no active destination to follow. */
      const region = railCreateSwap({ slots, makeWrapper: makeWorkspacesWrapper, warn, timers, seat: RAIL_WORKSPACES_SEAT, label: RAIL_WORKSPACES_LABEL, message: railWorkspacesUnavailableMessage })
      workspaces = region
      const controller = railCreateSwap({ slots, makeWrapper, warn, timers, onUnavailable: why => { region.dispose(); onUnavailable(why) } })
      const fire = () => { for (const listener of [...statusListeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } } }
      const off = controller.subscribe(fire)
      current = controller
      controller.start()
      if (controller.status() !== 'unavailable') region.start()
      fire()
      return () => { off(); offPanels(); controller.dispose(); region.dispose(); fire() }
    },
    status: () => current.status(),
    /** The workspace-region swap: 'idle' | 'waiting' | 'installed' | 'unavailable' | 'disposed' ('idle' before start()). */
    workspacesStatus: () => (workspaces === null ? 'idle' : workspaces.status()),
    /** Is the rail (or its pending install) the navigation? False once the swap proved impossible or after dispose. */
    active: () => !['unavailable', 'disposed'].includes(current.status()),
    subscribe(listener) { statusListeners.add(listener); return () => { statusListeners.delete(listener) } },
  }
}
