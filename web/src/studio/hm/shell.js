/* HeyMogul shell for the DSH panel: header (brand, workspace / location pickers, synthetic-data badge, Desktop | Phone preview, Create, ⌘K, optional extras),
   desktop left rail, content outlet, mobile bottom navigation + sheets.

   Visual authority: the HeyMogul prototype (slate / indigo palette, rounded-xl, text-[10px] labels, 16px lucide icons). The chrome uses literal Tailwind slate /
   indigo / amber / rose utilities, each with a `dark:` partner (`dark:` is keyed to [data-theme="dark"] by web/tailwind.config.js), so it follows the REAL Studio theme.
   The `theme` prop only sets `color-scheme` on the root.

   Plain Node can't load this file (it imports lucide-react); everything that can be decided without React lives in ./shell-model.js and is unit-tested there.
   Only allowed imports: lucide-react (icons), ../context.js (the studio client: h / React), and the pure hm modules. No BoardUI is needed.

   The right workbench (workbench-views.js) is mounted ONLY when props.workbench === true: a flex sibling right of the outlet, a header toggle + tab-count badge next to Create, and the Ask MOGUL pill.

   Optional props (each renders nothing when absent): theme, headerExtras, identity, authActions, workspaceActions, appearance.
   Every control either navigates, opens a menu / sheet, changes declared local state (pin, preview size), calls a handler it was given, or is aria-disabled WITH its reason visible as text. */

import { HostPanelControl, autoCollapseDone, hostPanelModel, hostPanelState, hostSidebarIsDrawer, markAutoCollapsed, shouldAutoCollapse } from './host-panel.js'
import {
  AlertTriangle, BookOpen, Building2, Check, ChevronDown, Clock, Folder, Globe, HelpCircle, Inbox, LayoutGrid, MapPin, MessageSquare, Monitor,
  MoreHorizontal, Pin, Plus, Search, Settings, ShieldCheck, Smartphone, UserCog, Users, Workflow, X,
} from 'lucide-react'
import { client } from '../context.js'
import { moreItems, mobileItems, railItems, togglePinned } from './nav.js'
import { DEMO_SCOPE_NOTICE, DEMO_USER, DEMO_WORKSPACES, findLocation, findWorkspace } from './scope.js'
import { WorkbenchPanel, WorkbenchPill, WorkbenchToggle, workbenchEscapeCloses, workbenchPathFor, workbenchPresentation } from './workbench-views.js'
import { workbenchParse } from './workbench-route.js'
import { railBrandStore } from './rail-brand.js'
import { railScopePickers } from './rail-scope.js'
import { railAccountStore } from './rail-account.js'
import { railHeaderBrand, railHeaderModel, railHeaderParts, railPickerRowClass, railPickerWrapperClass, railSyntheticBadge } from './rail-header.js'
import {
  HOST_GROUP_NOTE, HOST_GROUP_TITLE, PHONE_FRAME_WIDTH, accountModel, accountRowPath, badgeLabel, badgeText, closesMenu, closesOnFocusOut, colorSchemeFor, headerModel, layoutFor, menuMaxHeight, mobileNavNeedsScroll,
  pinToggleModel, radioKeyTarget, railActiveState, railPath, scopeSwitchPath, syntheticBadgeText, viewportToggleVisible,
} from './shell-model.js'

const ICONS = {
  Inbox, MessageSquare, Folder, Workflow, Users, LayoutGrid, Globe, BookOpen, Clock,
}
const ACCOUNT_ICONS = { 'personal-settings': UserCog, 'platform-admin': ShieldCheck, 'account-settings': Building2, 'workspace-settings': Settings }
const iconFor = key => ICONS[key] ?? LayoutGrid

const cx = (...parts) => parts.filter(Boolean).join(' ')

/* Buttons here carry a `rounded-*` class, which exempts them from the Studio's button reset (index.css), so every variant must state its own
   background / border / padding. BTN is the shared part; the variants never repeat a property of it. */
const BTN = 'm-0 appearance-none [font-family:inherit] cursor-pointer'
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1'
const MOTION = 'transition-colors motion-reduce:transition-none'
const PANEL = 'z-50 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl'
const SECTION_LABEL = 'text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400'

export function HeyMogulShell(props) {
  const { h, React } = client()
  const {
    route, navigate, badges = {}, pinned = [], onPinnedChange, createActions = [], onOpenPalette, children,
    theme, headerExtras, identity, authActions, workspaceActions, appearance, hostActions, hostPanel,
    railMode, railPanel, // rail composition (?hmNav=rail, with composition 'native'): the HeyMogul rail on the left is the navigation; railPanel is the pinned Apps panel drawn inside the page region
    workbench, // true = the universal RIGHT WORKBENCH (workbench-views.js): header toggle + tab-count badge, a 380px column beside the page (a sheet below 1100px / on a phone), and the Ask MOGUL pill while it is closed. Anything but true mounts none of it (session composition, where the host right drawer is the workbench)
    composition, // 'native' = the DSH host owns navigation (its sidebar rows are the rail, its drawer is the phone nav): no second rail, bottom bar, More menu or DSH-host group here
    initialWidth, initialViewport, initialOpen, initialHostLeft, // initial* are first-render hooks for server-render tests and previews; initialOpen is closed again by the client effect below
  } = props

  const [width, setWidth] = React.useState(Number.isFinite(initialWidth) ? initialWidth : 1280)
  const [viewport, setViewport] = React.useState(initialViewport === 'phone' ? 'phone' : 'desktop')
  const [openId, setOpenId] = React.useState(typeof initialOpen === 'string' ? initialOpen : null)
  const [mobileHelp, setMobileHelp] = React.useState(false)
  const rootRef = React.useRef(null)
  const mainRef = React.useRef(null)
  const bodyRef = React.useRef(null)
  const [menuMax, setMenuMax] = React.useState(null)
  const [frameWidth, setFrameWidth] = React.useState(null) // the host frame (the window): below 768px the host sidebar is a drawer, not a column
  const [hostLeft, setHostLeft] = React.useState(Number.isFinite(initialHostLeft) ? initialHostLeft : null) // where the shell's own box starts: 280 with the host sidebar expanded, 56 as its rail
  const triggers = React.useRef({})

  /* The shell is embedded in the dsh page, so the WINDOW width says nothing about it: observe the shell's own box. */
  const useLayoutEffectSafe = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect
  useLayoutEffectSafe(() => {
    const node = rootRef.current
    if (node === null || typeof node.getBoundingClientRect !== 'function') return undefined
    const measure = () => {
      const next = Math.round(node.getBoundingClientRect().width)
      if (next > 0) setWidth(current => (current === next ? current : next))
      setHostLeft(current => { const left = Math.round(node.getBoundingClientRect().left); return current === left ? current : left })
      if (typeof window !== 'undefined') setFrameWidth(window.innerWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const layout = layoutFor(width, viewport)
  /* The DSH host sidebar as a contextual panel (host-panel.js): state from where this box starts, one automatic collapse per browser session, a header control for the rest. */
  const native = composition === 'native'
  const hostState = hostPanelState(hostLeft)
  const hostAvailability = hostPanel?.availability ?? { available: false, reason: 'No host bridge is wired in this runtime.' }
  const hostDrawer = hostSidebarIsDrawer(frameWidth)
  const hostModel = hostPanelModel({ state: hostState, availability: hostAvailability, mobile: layout === 'mobile' || hostDrawer })
  React.useEffect(() => {
    if (!shouldAutoCollapse({ state: hostState, available: hostAvailability.available === true && layout !== 'mobile' && !hostDrawer, done: autoCollapseDone(), native })) return
    markAutoCollapsed()
    if (typeof hostPanel?.toggle === 'function') hostPanel.toggle()
  }, [hostState, hostAvailability.available, layout, hostDrawer])
  const mobile = layout === 'mobile'
  const hasExtras = headerExtras !== undefined && headerExtras !== null && headerExtras !== false
  /* RAIL composition (railMode === true) tidies the header: no "Host panel" control (the host's own toggle by its logo, and the rail's while collapsed, already do that), the wordmark only
     from 1500px, the synthetic badge short earlier (and earlier still while the right workbench is open), and the two pickers share the remaining room. Shell / native / session keep
     headerModel + syntheticBadgeText untouched. The HeyMogul logo itself moves into the host's brand row (rail-brand.js) while that registration is live. */
  const railComp = railMode === true
  const brandInHost = React.useSyncExternalStore(railBrandStore.subscribe, railBrandStore.get, railBrandStore.get) === true
  const wbRequested = workbench === true && workbenchParse(route.query ?? {}).open === true
  /* Rail composition moves the account avatar to the rail, drops the search button and the header badge on a desktop layout (railHeaderParts); the rail's account menu reads what the shell
     publishes here (rail-account.js), because the rail is drawn by the host's React outside this page. */
  const headerParts = railComp ? railHeaderParts({ layout }) : { account: true, palette: true, badge: true }
  React.useEffect(() => {
    if (!railComp) return
    railAccountStore.set({ identity, authActions, workspaceActions, appearance, navigate })
  })
  const railHeader = railComp ? railHeaderModel(width, layout, { workbenchOpen: wbRequested, hasExtras }) : null
  const header = railComp ? { ...headerModel(width, layout, { hasExtras }), wordmark: railHeader.wordmark, workspaceTier: railHeader.workspaceTier, paletteLabel: railHeader.paletteLabel } : headerModel(width, layout, { hasExtras })
  const synthetic = railComp ? railSyntheticBadge(width, layout, { workbenchOpen: wbRequested, hasExtras }) : syntheticBadgeText(width, layout, { hasExtras })
  const toggleVisible = viewportToggleVisible(width)
  const pickerWrapper = railComp ? railPickerWrapperClass : 'relative min-w-[120px] max-w-[260px] flex-[0_1_auto]'

  /* Menus and sheets: ONE may be open. Escape closes it and returns focus to its trigger; a pointer press outside closes it without stealing focus. */
  const closeMenu = restoreFocus => {
    const id = openId
    setOpenId(null)
    if (restoreFocus === true && id !== null) {
      const trigger = triggers.current[id]
      if (trigger !== undefined && trigger !== null && typeof trigger.focus === 'function') trigger.focus()
    }
  }
  React.useEffect(() => {
    if (openId === null) return undefined
    const onKey = event => {
      if (!closesMenu(event.key)) return
      setOpenId(null)
      const trigger = triggers.current[openId]
      if (trigger !== undefined && trigger !== null) trigger.focus()
    }
    const onPress = event => {
      const trigger = triggers.current[openId]
      const panel = document.getElementById(`hm-${openId}-panel`)
      if ((trigger?.contains?.(event.target)) || (panel?.contains?.(event.target))) return
      setOpenId(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPress) }
  }, [openId])
  /* The rail menus hang off the always-visible footer and grow upward: cap them to the room above their anchor so a short panel scrolls them instead of clipping. */
  useLayoutEffectSafe(() => {
    if (openId !== 'more' && openId !== 'help' && openId !== 'account') return
    const anchor = triggers.current[openId]
    const body = bodyRef.current
    if (anchor === undefined || anchor === null || body === null || typeof anchor.getBoundingClientRect !== 'function') return
    setMenuMax(menuMaxHeight({ rootTop: body.getBoundingClientRect().top, anchorBottom: anchor.getBoundingClientRect().bottom }))
  }, [openId, width])
  /* A sheet takes focus on open (the rest of the shell is inert while it is open). */
  React.useEffect(() => {
    if (openId === null || !openId.startsWith('sheet-') || rootRef.current === null) return
    rootRef.current.querySelector(`[data-hm-sheet-close="${openId}"]`)?.focus()
  }, [openId])
  /* Right workbench (props.workbench === true only): where it sits is decided by the shell's own width, and Escape closes it ONLY when it is a sheet over the page and no menu is open. */
  const wbOn = workbench === true
  const wbOpen = wbOn && workbenchParse(route.query ?? {}).open
  const wbPresentation = workbenchPresentation(width, layout)
  React.useEffect(() => {
    if (!wbOpen || wbPresentation !== 'sheet') return undefined
    const onKey = event => {
      if (!workbenchEscapeCloses({ key: event.key, open: wbOpen, presentation: wbPresentation, menuOpen: openId !== null })) return
      navigate(workbenchPathFor(route, { open: false }))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [wbOpen, wbPresentation, openId, route.path])
  /* A new route or layout makes any open menu stale. */
  React.useEffect(() => { setOpenId(null); setMobileHelp(false) }, [route.path, layout])

  const triggerProps = id => ({
    ref: node => { triggers.current[id] = node },
    'aria-expanded': openId === id,
    'aria-controls': `hm-${id}-panel`,
    onClick: () => setOpenId(current => (current === id ? null : id)),
  })
  /* A menu wrapper also closes when keyboard focus leaves it (Tab away); a click on a non-focusable spot is handled by the pointer listener. */
  const wrapperProps = (id, className) => ({
    className,
    onBlur: event => {
      if (openId !== id) return
      const next = event.relatedTarget
      if (closesOnFocusOut({ hasRelatedTarget: next !== null && next !== undefined, relatedTargetInside: event.currentTarget.contains(next) })) setOpenId(null)
    },
  })
  const go = path => { setOpenId(null); setMobileHelp(false); navigate(path) }
  const goSurface = surfaceId => go(railPath(route, surfaceId))

  const rail = railItems({ pinned, badges })
  const more = moreItems({ pinned })
  const bottom = mobileItems({ badges })
  const { activeId, moreActive } = railActiveState(route, pinned)
  const account = accountModel({ identity, authActions, workspaceActions, appearance, hostActions })
  const menuStyle = menuMax === null ? undefined : { maxHeight: `${menuMax}px` }
  const scope = { workspace: findWorkspace(route.workspaceId), location: findLocation(route.workspaceId, route.locationId) }
  const scopeSummary = `${scope.workspace?.name ?? 'Unknown workspace'} · ${scope.location?.name ?? 'Unknown location'}`

  const pickScope = (workspaceId, locationId) => {
    const path = scopeSwitchPath(route, workspaceId, locationId)
    if (path === null || path === route.path) { setOpenId(null); return }
    go(path)
  }
  const pin = id => { if (typeof onPinnedChange === 'function') onPinnedChange(togglePinned(pinned, id)) }

  const icon = (Icon, size = 'h-4 w-4', extra = '') => h(Icon, { className: cx(size, 'shrink-0', extra), 'aria-hidden': 'true', focusable: 'false' })
  const countBubble = (item, active, mobileBar) => {
    const text = badgeText(item.badge)
    if (text === '') return null
    return h('span', {
      'data-hm-badge': item.id, 'aria-hidden': 'true',
      className: cx(
        'absolute flex items-center justify-center rounded-full text-[9px] font-bold',
        mobileBar ? 'right-0.5 top-0 h-3.5 min-w-[15px] bg-rose-600 px-1 text-white' : 'right-1.5 top-1 h-4 min-w-[16px] px-1',
        !mobileBar && (active ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300' : 'bg-rose-600 text-white'),
      ),
    }, text)
  }

  /* ── synthetic-data badge ─────────────────────────────────────────────────── */
  const syntheticBadge = strip => h('span', {
    'data-hm-synthetic-badge': '', role: 'note', 'aria-label': synthetic.sentence, title: synthetic.sentence,
    className: cx('inline-flex shrink-0 items-center whitespace-nowrap text-[10px] font-bold text-amber-900 dark:text-amber-200', strip ? '' : 'rounded-full border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-2 py-1'),
  }, synthetic.text)

  /* ── scope pickers (desktop) ──────────────────────────────────────────────── */
  const optionTick = checked => h('span', {
    className: cx('flex h-4 w-4 shrink-0 items-center justify-center rounded border', checked ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'),
    'aria-hidden': 'true',
  }, checked ? icon(Check, 'h-3 w-3') : null)

  /* The two pickers are the standalone view of rail-scope.js (also drawn in the host Conversation header in rail composition); the shell supplies its React, its icons and its menu state. */
  const ICON_BY_KEY = { Building2, ChevronDown, MapPin, Check }
  const scopePickers = railScopePickers(h, (key, size, extra) => icon(ICON_BY_KEY[key], size, extra))
  const scopeUi = { route, openId, wrapperProps, triggerProps, wrapperClass: pickerWrapper, showTier: header.workspaceTier, onPick: pickScope }
  const workspacePicker = () => scopePickers.workspace(scopeUi)
  const locationPicker = () => scopePickers.location(scopeUi)

  /* ── Desktop | Phone preview toggle ───────────────────────────────────────── */
  const viewportToggle = () => toggleVisible ? h('div', {
    'data-hm-viewport-toggle': '', role: 'group', 'aria-label': 'Preview size',
    className: 'flex shrink-0 items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5',
  },
  [['desktop', 'Desktop view', Monitor], ['phone', 'Phone view', Smartphone]].map(([id, label, Icon]) => h('button', {
    key: id, type: 'button', 'data-hm-viewport': id, 'aria-pressed': viewport === id, 'aria-label': label, title: label, onClick: () => setViewport(id),
    className: cx(BTN, FOCUS, MOTION, 'flex items-center justify-center rounded-md border-0', mobile ? 'min-h-[44px] min-w-[44px] p-1' : 'p-1.5', viewport === id ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'),
  }, icon(Icon, 'h-3.5 w-3.5')))) : null

  /* ── Create menu ──────────────────────────────────────────────────────────── */
  const createMenu = () => h('div', wrapperProps('create', 'relative shrink-0'),
    h('button', {
      ...triggerProps('create'), type: 'button', 'data-hm-create': '', 'aria-label': 'Create',
      className: cx(BTN, FOCUS, MOTION, 'flex items-center justify-center gap-1 rounded-lg border-0 bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200', mobile ? 'min-h-[44px] min-w-[44px] p-0' : 'px-2.5 py-1.5'),
    }, icon(Plus, 'h-3.5 w-3.5'), mobile ? null : 'Create'),
    openId === 'create' ? h('div', { id: 'hm-create-panel', className: cx('absolute right-0 top-full mt-1.5 w-64 space-y-0.5 p-1.5', PANEL, 'rounded-xl shadow-xl') },
      h('div', { className: cx('px-2.5 py-1', SECTION_LABEL) }, 'Create'),
      createActions.length === 0 ? h('div', { className: 'px-2.5 py-2 text-xs text-slate-600 dark:text-slate-300' }, 'Nothing can be created from this screen in the demonstration.') : null,
      ...createActions.map(action => {
        const blocked = typeof action.disabledReason === 'string' && action.disabledReason !== ''
        return h('button', {
          key: action.id, type: 'button', 'data-hm-create-item': action.id, 'aria-disabled': blocked ? 'true' : undefined,
          onClick: () => { if (blocked) return; closeMenu(false); if (typeof action.onSelect === 'function') action.onSelect() },
          className: cx(BTN, FOCUS, MOTION, 'flex w-full flex-col items-start gap-0.5 rounded-lg border-0 bg-white dark:bg-slate-900 px-2.5 py-2 text-left', blocked ? 'cursor-not-allowed text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'),
        },
        h('span', { className: 'text-xs font-semibold' }, action.label),
        action.hint ? h('span', { className: 'text-[10px] text-slate-500 dark:text-slate-400' }, action.hint) : null,
        blocked ? h('span', { className: 'text-[10px] font-medium text-amber-800 dark:text-amber-200' }, `Unavailable: ${action.disabledReason}`) : null)
      })) : null)

  const paletteButton = () => typeof onOpenPalette === 'function' ? h('button', {
    type: 'button', 'data-hm-palette': '', onClick: () => { setOpenId(null); onOpenPalette() }, title: 'Search and commands (⌘K)', 'aria-label': 'Search and commands, shortcut Command K',
    className: cx(BTN, FOCUS, MOTION, 'flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800', mobile ? 'min-h-[44px] min-w-[44px] p-0' : 'px-2 py-1.5'),
  }, icon(Search, 'h-3.5 w-3.5'), header.paletteLabel ? h('span', { className: 'font-mono text-[10px] text-slate-500 dark:text-slate-400' }, '⌘K') : null) : null

  /* ── header ───────────────────────────────────────────────────────────────── */
  /* Rail composition (rail-header.js railHeaderBrand): with the HeyMogul brand live in the host sidebar's brand row the header draws NO logo while that column is open; while it is COLLAPSED its
     brand row is not on screen, so the header carries the HM square and the name (the rail itself carries no brand). A phone layout, or a brand that is not live, keeps the usual brand(). */
  const brandMode = railHeaderBrand({ railMode: railComp, brandLive: brandInHost, hostState, mobile })
  const brand = () => brandMode === 'none' ? null : h('div', { 'data-hm-brand': brandMode === 'brand' ? 'host-collapsed' : '', className: 'flex shrink-0 items-center gap-2' },
    h('span', { 'aria-hidden': 'true', className: 'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-black text-white shadow-sm' }, 'HM'),
    h('span', { className: header.wordmark || brandMode === 'brand' ? 'mr-1 whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100' : 'sr-only' }, 'HeyMogul!'))

  const mobileScopeButton = () => h('button', {
    ...triggerProps('sheet-scope'), type: 'button', 'data-hm-scope-trigger': '', 'aria-label': `Workspace and location: ${scopeSummary}. Change`,
    className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] min-w-0 flex-1 flex-col justify-center rounded-lg border-0 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800'),
  },
  h('span', { className: 'flex items-center gap-1 truncate text-xs font-bold text-slate-900 dark:text-slate-100' },
    icon(MapPin, 'h-3 w-3', 'text-rose-500'), h('span', { className: 'truncate' }, scope.location?.name ?? 'Unknown location'), icon(ChevronDown, 'h-3 w-3', 'text-slate-400 dark:text-slate-500')),
  h('span', { className: 'truncate text-[10px] text-slate-600 dark:text-slate-300' }, scope.workspace?.name ?? 'Unknown workspace'))

  const extrasNode = strip => hasExtras ? h('div', {
    'data-hm-header-extras': '',
    className: cx('flex items-center gap-1.5', strip ? 'min-w-0 flex-1 flex-wrap justify-end [&_button]:min-h-[44px] [&_button]:min-w-[44px] [&_a]:min-h-[44px] [&_select]:min-h-[44px]' : 'shrink-0'),
  }, headerExtras) : null

  const headerEl = () => h('header', { 'data-hm-header': '', className: 'relative z-40 flex shrink-0 flex-col border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900' },
    h('div', { className: cx('flex min-h-[52px] items-center justify-between gap-x-2 gap-y-1 px-3 py-2', mobile ? '' : 'flex-wrap') },
      h('div', { className: cx('flex flex-1 items-center gap-2', mobile ? 'min-w-0' : railComp ? railPickerRowClass : 'min-w-[480px]') },
        brand(),
        mobile ? mobileScopeButton() : h('div', { className: 'flex min-w-0 flex-1 items-center gap-1.5' },
          workspacePicker(),
          h('span', { className: 'shrink-0 font-light text-slate-500 dark:text-slate-400', 'aria-hidden': 'true' }, '/'),
          locationPicker())),
      h('div', { className: cx('flex shrink-0 items-center gap-1.5', mobile ? '' : 'ml-auto') },
        mobile ? null : extrasNode(false),
        mobile || !headerParts.badge ? null : syntheticBadge(false),
        railComp ? null : h(HostPanelControl, { model: hostModel, onToggle: () => { if (typeof hostPanel?.toggle === 'function') hostPanel.toggle() } }),
        viewportToggle(),
        createMenu(),
        wbOn ? h(WorkbenchToggle, { route, navigate, mobile }) : null,
        native && headerParts.account ? nativeAccount() : null,
        headerParts.palette ? paletteButton() : null)),
    mobile ? h('div', { className: cx('flex border-t border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-3 py-1', hasExtras ? 'items-center justify-between gap-2' : '') }, syntheticBadge(true), extrasNode(true)) : null)

  /* ── desktop rail ─────────────────────────────────────────────────────────── */
  const railButton = item => {
    const active = activeId === item.id
    return h('button', {
      key: item.id, type: 'button', 'data-hm-rail-item': item.id, 'aria-current': active ? 'page' : undefined, 'aria-label': badgeLabel(item), title: item.hint ?? item.label,
      onClick: () => goSurface(item.surface),
      className: cx(BTN, FOCUS, MOTION, 'relative flex w-full flex-col items-center gap-1 rounded-xl border-0 px-0 py-2', active ? 'bg-indigo-600 text-white shadow-sm' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-slate-100'),
    }, icon(iconFor(item.iconKey)), h('span', { className: 'text-[10px] font-semibold tracking-tight' }, item.label), countBubble(item, active, false))
  }

  const moreRows = sheet => more.map(item => {
    const model = pinToggleModel(item)
    const Icon = iconFor(item.iconKey)
    return h('div', { key: item.id, className: cx('group flex items-center justify-between rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800', sheet ? 'gap-1' : 'px-2 py-1') },
      h('button', {
        type: 'button', 'data-hm-more-open': item.id, 'aria-current': activeId === item.id ? 'page' : undefined, onClick: () => goSurface(item.surface),
        className: cx(BTN, FOCUS, MOTION, 'flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border-0 bg-transparent px-2 text-left', sheet ? 'min-h-[44px]' : 'py-1'),
      },
      icon(Icon, 'h-4 w-4', 'text-slate-600 dark:text-slate-300'),
      h('span', { className: 'min-w-0' },
        h('span', { className: 'block text-xs font-semibold text-slate-900 dark:text-slate-100' }, item.label),
        h('span', { className: 'block text-[10px] leading-snug text-slate-600 dark:text-slate-300' }, item.desc))),
      h('button', {
        type: 'button', 'data-hm-pin': item.id, 'aria-pressed': model.pressed, 'aria-label': model.ariaLabel, title: model.title, onClick: () => pin(item.id),
        className: cx(BTN, FOCUS, MOTION, 'flex shrink-0 items-center justify-center rounded-lg border-0', sheet ? 'min-h-[44px] min-w-[44px] p-0' : 'p-1.5', model.pressed ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'),
      }, icon(Pin, 'h-3.5 w-3.5')))
  })

  const accountRowButton = (row, sheet) => {
    const Icon = ACCOUNT_ICONS[row.id] ?? Settings
    const disabled = row.result === 'disabled'
    const onClick = () => {
      if (disabled) return
      if (row.result === 'navigate') go(accountRowPath(route, row))
    }
    return h('button', {
      key: row.id, type: 'button', 'data-hm-account-item': row.id, 'aria-disabled': disabled ? 'true' : undefined, onClick,
      className: cx(BTN, FOCUS, MOTION, 'flex w-full items-start gap-2.5 rounded-lg border-0 bg-white dark:bg-slate-900 px-2.5 py-2 text-left text-xs font-medium', sheet ? 'min-h-[44px]' : '', disabled ? 'cursor-not-allowed text-slate-500 dark:text-slate-400' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'),
    },
    icon(Icon, 'h-3.5 w-3.5 mt-0.5', 'text-slate-500 dark:text-slate-400'),
    h('span', { className: 'min-w-0' },
      h('span', { className: 'block' }, row.label),
      disabled && row.reason ? h('span', { className: 'block text-[10px] font-normal text-slate-600 dark:text-slate-300' }, row.reason) : null,
      row.hint ? h('span', { className: 'block text-[10px] font-normal text-slate-500 dark:text-slate-400' }, row.hint) : null))
  }

  /* One row for an optional action (auth / workspace). `href` makes it a real link (download); otherwise a button. Both close the menu and call onSelect. */
  const ACTION_ROW_BASE = 'flex w-full flex-col items-start gap-0.5 rounded-lg border-0 bg-white dark:bg-slate-900 px-2.5 py-2 text-left text-xs font-medium no-underline'
  const ACTION_ROW = `${ACTION_ROW_BASE} text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`
  const actionRow = (action, hook, sheet) => {
    const body = [h('span', { key: 'l', className: 'block' }, action.label), action.hint ? h('span', { key: 'h', className: 'block text-[10px] font-normal text-slate-500 dark:text-slate-400' }, action.hint) : null]
    const className = cx(BTN, FOCUS, MOTION, ACTION_ROW, sheet ? 'min-h-[44px] justify-center' : '')
    if (action.href !== undefined) {
      return h('a', {
        key: action.id, [hook]: action.id, href: action.href, download: action.download, className,
        /* closing right away would unmount the link before the browser follows it */
        onClick: () => { if (typeof action.onSelect === 'function') action.onSelect(); setTimeout(() => setOpenId(null), 0) },
      }, ...body)
    }
    return h('button', {
      key: action.id, type: 'button', [hook]: action.id, className,
      onClick: () => { setOpenId(null); if (typeof action.onSelect === 'function') action.onSelect() },
    }, ...body)
  }

  const groupBox = (key, label, children, sheet) => h('div', { key, className: cx('border-t border-slate-100 dark:border-slate-800', sheet ? 'space-y-1 pt-2' : 'space-y-0.5 p-1.5') },
    label ? h('div', { className: cx(sheet ? '' : 'px-2.5 py-1', SECTION_LABEL) }, label) : null, ...children)

  const dshIdentity = () => account.identity === null ? null : h('div', { key: 'identity', 'data-hm-identity': '', 'data-hm-identity-tone': account.identity.tone, className: 'border-t border-slate-100 dark:border-slate-800 px-3.5 py-2.5' },
    h('div', { className: SECTION_LABEL }, 'DSH session'),
    h('div', { className: 'mt-0.5 flex items-center gap-2' },
      h('span', { className: 'min-w-0 truncate text-xs font-semibold text-slate-900 dark:text-slate-100', title: account.identity.title || undefined }, account.identity.label),
      h('span', { className: cx('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold', account.identity.tone === 'admin' ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300') }, account.identity.toneLabel)),
    account.identity.title ? h('div', { className: 'mt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, account.identity.title) : null)

  const authGroup = sheet => account.authActions.length === 0 ? null : groupBox('auth', '', account.authActions.map(action => actionRow(action, 'data-hm-auth-action', sheet)), sheet)
  const settingsGroup = sheet => groupBox('settings', sheet ? 'Account & Settings' : '', account.rows.map(row => accountRowButton(row, sheet)), sheet)
  /* DSH host group: each row opens one of the host app's own pages through the bridge; a row the host cannot serve right now says why, as text. */
  const hostGroup = sheet => account.hostActions.length === 0 ? null : groupBox('host', HOST_GROUP_TITLE, [
    h('div', { key: 'note', 'data-hm-host-note': '', className: cx('text-[10px] leading-snug text-slate-500 dark:text-slate-400', sheet ? '' : 'px-2.5 pb-1') }, HOST_GROUP_NOTE),
    ...account.hostActions.map(action => h('button', {
      key: action.id, type: 'button', 'data-hm-host-menu-item': action.id, 'aria-disabled': action.disabled ? 'true' : undefined,
      onClick: () => { if (action.disabled) return; setOpenId(null); if (typeof action.onSelect === 'function') action.onSelect() },
      className: cx(BTN, FOCUS, MOTION, action.disabled ? `${ACTION_ROW_BASE} cursor-not-allowed text-slate-500 dark:text-slate-400` : ACTION_ROW, sheet ? 'min-h-[44px] justify-center' : ''),
    },
    h('span', { className: 'block' }, action.label),
    action.hint ? h('span', { className: 'block text-[10px] font-normal text-slate-500 dark:text-slate-400' }, action.hint) : null,
    action.disabled ? h('span', { className: 'block text-[10px] font-medium text-amber-800 dark:text-amber-200' }, `Unavailable: ${action.disabledReason}`) : null)),
  ], sheet)
  const workspaceGroup = sheet => account.workspaceActions.length === 0 ? null : groupBox('workspace', 'Workspace', account.workspaceActions.map(action => actionRow(action, 'data-hm-workspace-action', sheet)), sheet)
  const appearanceGroup = sheet => {
    const model = account.appearance
    if (model === null) return null
    return groupBox('appearance', 'Appearance', [h('div', {
      key: 'radios', 'data-hm-appearance': '', role: 'radiogroup', 'aria-label': 'Appearance', className: 'grid grid-cols-3 gap-1',
    }, ...model.options.map((option, index) => h('button', {
      key: option.id, type: 'button', role: 'radio', 'aria-checked': option.checked, tabIndex: option.tabbable ? 0 : -1, 'data-hm-appearance-option': option.id,
      onClick: () => model.onChange(option.id),
      onKeyDown: event => {
        const target = radioKeyTarget(model.options.length, index, event.key)
        if (target === null) return
        event.preventDefault()
        const radios = event.currentTarget.parentElement?.querySelectorAll('[role="radio"]')
        if (radios !== undefined && radios[target] !== undefined) radios[target].focus()
        model.onChange(model.options[target].id)
      },
      className: cx(BTN, FOCUS, MOTION, 'flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold', sheet ? 'min-h-[44px]' : 'min-h-[32px]',
        option.checked ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'),
    }, option.checked ? icon(Check, 'h-3 w-3') : null, option.label)))], sheet)
  }

  const personaBlock = () => h('div', { className: 'p-3.5' },
    h('div', { className: cx('mb-1', SECTION_LABEL) }, 'Demo persona (fixture)'),
    h('div', { className: 'text-sm font-bold text-slate-900 dark:text-slate-100' }, DEMO_USER.name),
    h('div', { className: 'text-xs text-slate-600 dark:text-slate-300' }, DEMO_USER.email),
    h('div', { className: 'mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200' },
      icon(AlertTriangle, 'h-3.5 w-3.5'), DEMO_USER.note))

  const helpBody = () => [
    h('p', { key: 'a' }, 'Help in this demonstration is local: nothing here opens documentation, contacts support or calls an outside service.'),
    composition === 'native' && railMode === true
      ? h('p', { key: 'b' }, 'Use the rail on the left to move between Command, Chat, Projects, Processes, Team and Apps; the avatar menu holds Sites, Knowledge and Automation. Every screen runs on synthetic data.')
      : composition === 'native'
      ? h('p', { key: 'b' }, 'Use the DSH sidebar rows to move between Command, Chat, Projects, Processes, Team and Apps; the avatar menu holds Sites, Knowledge and Automation. Every screen runs on synthetic data.')
      : h('p', { key: 'b' }, 'Use the rail to move between Command, Chat, Projects, Processes, Team and Apps. More holds Sites and Knowledge, which you can pin to the rail. Every screen runs on synthetic data.'),
  ]

  /* The rail is two regions: the item list scrolls (hidden scrollbar; focusing an item scrolls it into view), the footer (More, Help, account) never scrolls and is
     always visible. Footer menus anchor to the footer and grow upward, capped to the room above them (menuStyle) and scrollable, so nothing is clipped. */
  const footerMenu = (id, panelClass, extra) => ({ id: `hm-${id}-panel`, className: cx('absolute bottom-0 left-full ml-2 w-64 overflow-y-auto overscroll-contain max-h-[calc(100vh-16px)]', PANEL, panelClass), style: menuStyle, ...extra })
  const topMenu = (id, panelClass, extra) => ({ id: `hm-${id}-panel`, className: cx('absolute right-0 top-full z-50 mt-1.5 w-64 overflow-y-auto overscroll-contain max-h-[calc(100vh-96px)]', PANEL, panelClass), ...extra })
  /* Native mode keeps only what the host cannot give a panel: the account / settings / appearance rows, the HeyMogul-specific modules (Sites, Knowledge, Automation) and Help.
     Plugins, Plugin Market, sessions and workspaces are the host's own sidebar, so the DSH-host group of bridge rows is not repeated here. */
  const nativeModules = () => groupBox('modules', 'More modules', more.map(item => h('button', {
    key: item.id, type: 'button', 'data-hm-more-open': item.id, 'aria-current': activeId === item.id ? 'page' : undefined, onClick: () => goSurface(item.surface),
    className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-0 bg-white dark:bg-slate-900 px-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800'),
  },
  icon(iconFor(item.iconKey), 'h-4 w-4', 'text-slate-600 dark:text-slate-300'),
  h('span', { className: 'min-w-0' },
    h('span', { className: 'block text-xs font-semibold text-slate-900 dark:text-slate-100' }, item.label),
    h('span', { className: 'block text-[10px] leading-snug text-slate-600 dark:text-slate-300' }, item.desc)))))
  const nativeAccount = () => h('div', wrapperProps('account', 'relative shrink-0'),
    h('button', {
      ...triggerProps('account'), type: 'button', 'data-hm-account-trigger': '', title: `${DEMO_USER.name} · Account & Settings`, 'aria-label': `Account and settings, ${DEMO_USER.name}`,
      className: cx(BTN, FOCUS, 'flex h-9 w-9 items-center justify-center rounded-full border-0 bg-slate-900 p-0 text-xs font-bold text-white shadow-sm dark:bg-slate-100 dark:text-slate-900 motion-safe:transition-transform motion-safe:hover:scale-105', openId === 'account' ? 'ring-2 ring-indigo-500 ring-offset-2' : ''),
    }, DEMO_USER.initials),
    openId === 'account' ? h('div', topMenu('account', '', { 'data-hm-account-menu': '' }),
      personaBlock(), dshIdentity(), authGroup(false), settingsGroup(false), nativeModules(), workspaceGroup(false), appearanceGroup(false),
      h('div', { className: 'space-y-2 border-t border-slate-100 dark:border-slate-800 p-3.5 text-xs leading-snug text-slate-700 dark:text-slate-300', role: 'region', 'aria-label': 'Help' },
        h('div', { className: SECTION_LABEL }, 'Help · this demonstration'), ...helpBody()),
      h('div', { className: 'border-t border-slate-100 dark:border-slate-800 px-3.5 py-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, DEMO_SCOPE_NOTICE)) : null)

  const desktopRail = () => h('nav', { 'aria-label': 'Primary', 'data-hm-rail': '', className: 'relative z-30 flex w-[72px] shrink-0 flex-col items-center border-r border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-2.5' },
    h('div', { 'data-hm-rail-list': '', className: 'flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' }, ...rail.map(railButton)),
    h('div', { 'data-hm-rail-footer': '', className: 'flex w-full shrink-0 flex-col items-center gap-1 border-t border-slate-200 dark:border-slate-700 px-1 pt-2' },
      h('div', wrapperProps('more', 'relative w-full'),
        h('button', {
          ...triggerProps('more'), type: 'button', 'data-hm-more-trigger': '', 'aria-current': moreActive ? 'page' : undefined, title: 'More modules (Sites, Knowledge)',
          className: cx(BTN, FOCUS, MOTION, 'flex w-full flex-col items-center gap-1 rounded-xl border-0 px-0 py-2', openId === 'more' || moreActive ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100' : 'bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-slate-100'),
        }, icon(MoreHorizontal), h('span', { className: 'text-[10px] font-semibold' }, 'More')),
        openId === 'more' ? h('div', footerMenu('more', 'space-y-1 p-2', { 'data-hm-more-menu': '' }),
          h('div', { className: cx('px-2.5 py-1', SECTION_LABEL) }, 'More · Pin to Rail'),
          ...moreRows(false)) : null),
      h('div', wrapperProps('help', 'relative w-full'),
        h('button', {
          ...triggerProps('help'), type: 'button', 'data-hm-help': '', title: 'Help',
          className: cx(BTN, FOCUS, MOTION, 'flex w-full flex-col items-center gap-0.5 rounded-lg border-0 bg-transparent px-0 py-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 hover:text-slate-800 dark:hover:text-slate-200'),
        }, icon(HelpCircle), h('span', { className: 'text-[9px] font-medium' }, 'Help')),
        openId === 'help' ? h('div', footerMenu('help', 'space-y-2 p-3.5 text-xs leading-snug text-slate-700 dark:text-slate-300', { role: 'region', 'aria-label': 'Help' }),
          h('div', { className: SECTION_LABEL }, 'Help · this demonstration'), ...helpBody()) : null),
      h('div', wrapperProps('account', 'relative'),
        h('button', {
          ...triggerProps('account'), type: 'button', 'data-hm-account-trigger': '', title: `${DEMO_USER.name} · Account & Settings`, 'aria-label': `Account and settings, ${DEMO_USER.name}`,
          className: cx(BTN, FOCUS, 'flex h-9 w-9 items-center justify-center rounded-full border-0 bg-slate-900 p-0 text-xs font-bold text-white shadow-sm dark:bg-slate-100 dark:text-slate-900 motion-safe:transition-transform motion-safe:hover:scale-105', openId === 'account' ? 'ring-2 ring-indigo-500 ring-offset-2' : ''),
        }, DEMO_USER.initials),
        openId === 'account' ? h('div', footerMenu('account', '', { 'data-hm-account-menu': '' }),
          personaBlock(), dshIdentity(), authGroup(false), settingsGroup(false), hostGroup(false), workspaceGroup(false), appearanceGroup(false),
          h('div', { className: 'border-t border-slate-100 dark:border-slate-800 px-3.5 py-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, DEMO_SCOPE_NOTICE)) : null)))

  /* ── mobile bottom navigation + sheets ────────────────────────────────────── */
  const sheet = (id, label, content) => h('div', {
    'data-hm-mobile-sheet': id.replace('sheet-', ''), className: 'absolute inset-0 z-50 flex items-end bg-slate-900/40',
    onClick: event => { if (event.target === event.currentTarget) closeMenu(true) },
  },
  h('div', { id: `hm-${id}-panel`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label, className: 'max-h-[82%] w-full space-y-3 overflow-y-auto rounded-t-2xl bg-white dark:bg-slate-900 p-4' },
    h('div', { className: 'flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2' },
      h('span', { className: 'text-xs font-bold text-slate-900 dark:text-slate-100' }, label),
      h('button', {
        type: 'button', 'data-hm-sheet-close': id, 'aria-label': `Close ${label}`, onClick: () => closeMenu(true),
        className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border-0 bg-white dark:bg-slate-900 p-0 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'),
      }, icon(X))),
    content))

  const moreSheet = () => sheet('sheet-more', 'More', h('div', { className: 'space-y-3' },
    h('div', { className: 'flex items-center gap-3 rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5' },
      h('span', { 'aria-hidden': 'true', className: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-slate-100 dark:text-slate-900' }, DEMO_USER.initials),
      h('span', { className: 'min-w-0' },
        h('span', { className: cx('block', SECTION_LABEL) }, 'Demo persona (fixture)'),
        h('span', { className: 'block text-xs font-bold text-slate-900 dark:text-slate-100' }, `${DEMO_USER.name} · ${DEMO_USER.email}`),
        h('span', { className: 'block text-[10px] font-semibold text-amber-800 dark:text-amber-200' }, DEMO_USER.note))),
    dshIdentity(),
    authGroup(true),
    h('div', { className: 'space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2' }, h('div', { className: SECTION_LABEL }, 'More Modules · Pin to Rail'), ...moreRows(true)),
    h('div', { className: 'space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2' },
      h('div', { className: SECTION_LABEL }, 'Workspace & Location'),
      h('button', {
        type: 'button', 'data-hm-scope-open': '', onClick: () => { setOpenId('sheet-scope') },
        className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-0 bg-white dark:bg-slate-900 px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'),
      }, icon(MapPin, 'h-4 w-4', 'text-rose-500'), h('span', { className: 'min-w-0 flex-1 truncate' }, scopeSummary), icon(ChevronDown, 'h-3.5 w-3.5', '-rotate-90 text-slate-400 dark:text-slate-500'))),
    h('div', { 'data-hm-account-menu': '' }, settingsGroup(true)),
    hostGroup(true),
    workspaceGroup(true),
    appearanceGroup(true),
    h('div', { className: 'space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2' },
      h('button', {
        type: 'button', 'data-hm-help': '', 'aria-expanded': mobileHelp, 'aria-controls': 'hm-mobile-help', onClick: () => setMobileHelp(value => !value),
        className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-0 bg-white dark:bg-slate-900 px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'),
      }, icon(HelpCircle, 'h-4 w-4', 'text-slate-500 dark:text-slate-400'), 'Help'),
      mobileHelp ? h('div', { id: 'hm-mobile-help', className: 'space-y-2 rounded-xl bg-slate-50 dark:bg-slate-800 p-3 text-xs leading-snug text-slate-700 dark:text-slate-300' }, ...helpBody()) : null),
    h('div', { className: 'border-t border-slate-100 dark:border-slate-800 pt-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400' }, DEMO_SCOPE_NOTICE)))

  const scopeSheet = () => sheet('sheet-scope', 'Businesses & Locations', h('div', { className: 'space-y-3' },
    ...DEMO_WORKSPACES.map(workspace => h('div', { key: workspace.id, className: 'space-y-1' },
      h('div', { className: SECTION_LABEL }, `${workspace.name} · ${workspace.tier}`),
      ...workspace.locations.map(location => {
        const current = workspace.id === route.workspaceId && location.id === route.locationId
        return h('button', {
          key: location.id, type: 'button', 'data-hm-location-option': location.id, 'data-hm-sheet-workspace': workspace.id, 'aria-current': current ? 'true' : undefined,
          onClick: () => pickScope(workspace.id, location.id),
          className: cx(BTN, FOCUS, MOTION, 'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border-0 px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-200', current ? 'bg-indigo-50 dark:bg-indigo-950' : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'),
        }, optionTick(current), h('span', { className: 'min-w-0 flex-1 truncate' }, location.name), h('span', { className: 'shrink-0 text-[10px] font-bold text-slate-500 dark:text-slate-400' }, location.code))
      }))),
    h('div', { className: 'border-t border-slate-100 dark:border-slate-800 pt-2 text-[10px] leading-snug text-slate-500 dark:text-slate-400' },
      'One workspace and one location at a time. Multi-workspace rollup is not part of this demonstration. ', DEMO_SCOPE_NOTICE)))

  /* Seven 44px targets need 316px; a narrower panel scrolls the bar sideways (snap) instead of shrinking them. */
  const mobileNav = () => h('nav', { 'aria-label': 'Primary', 'data-hm-mobile-nav': '', 'data-hm-nav-scroll': mobileNavNeedsScroll(width, bottom.length + 1) ? 'true' : 'false', className: 'z-30 flex h-14 shrink-0 snap-x snap-mandatory items-center overflow-x-auto border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' },
    ...bottom.map(item => {
      const active = activeId === item.id
      return h('button', {
        key: item.id, type: 'button', 'data-hm-mobile-item': item.id, 'aria-current': active ? 'page' : undefined, 'aria-label': badgeLabel(item), onClick: () => goSurface(item.surface),
        className: cx(BTN, FOCUS, MOTION, 'relative flex min-h-[44px] min-w-[44px] flex-1 snap-center flex-col items-center justify-center gap-0.5 rounded-lg border-0 bg-transparent px-0 py-1', active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'),
      }, active ? h('span', { 'aria-hidden': 'true', 'data-hm-nav-active-bar': '', className: 'absolute inset-x-3 top-0 h-0.5 rounded-full bg-indigo-600 dark:bg-indigo-400' }) : null,
        icon(iconFor(item.iconKey)), h('span', { className: 'max-w-full truncate text-[10px] tracking-[-0.04em]' }, item.label), countBubble(item, active, true))
    }),
    h('button', {
      ...triggerProps('sheet-more'), type: 'button', 'data-hm-mobile-more': '', 'aria-current': moreActive ? 'page' : undefined,
      className: cx(BTN, FOCUS, MOTION, 'relative flex min-h-[44px] min-w-[44px] flex-1 snap-center flex-col items-center justify-center gap-0.5 rounded-lg border-0 bg-transparent px-0 py-1', moreActive || openId === 'sheet-more' ? 'font-bold text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'),
    }, moreActive || openId === 'sheet-more' ? h('span', { 'aria-hidden': 'true', 'data-hm-nav-active-bar': '', className: 'absolute inset-x-3 top-0 h-0.5 rounded-full bg-indigo-600 dark:bg-indigo-400' }) : null,
      icon(MoreHorizontal), h('span', { className: 'text-[10px] tracking-[-0.04em]' }, 'More')))

  /* ── frame ────────────────────────────────────────────────────────────────── */
  const phone = mobile && viewport === 'phone' && toggleVisible
  const sheetOpen = openId === 'sheet-more' || openId === 'sheet-scope'
  const chrome = h('div', { 'data-hm-chrome': '', inert: sheetOpen ? '' : undefined, className: 'flex min-h-0 flex-1 flex-col' },
    headerEl(),
    h('div', { ref: bodyRef, className: 'relative flex min-h-0 flex-1 overflow-clip' },
      mobile || native ? null : desktopRail(),
      railMode === true && railPanel !== undefined ? railPanel : null,
      h('main', { id: 'hm-outlet', ref: mainRef, tabIndex: -1, 'data-hm-outlet': '', className: 'relative min-w-0 flex-1 overflow-auto bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none' }, children),
      wbOn ? h(WorkbenchPanel, { route, navigate, presentation: wbPresentation }) : null,
      wbOn ? h(WorkbenchPill, { route, navigate, count: badges.chat }) : null),
    mobile && !native ? mobileNav() : null)

  return h('div', {
    ref: rootRef, 'data-hm-shell': '', 'data-hm-layout': layout, 'data-hm-surface': route.surfaceId, 'data-hm-scope': `${route.workspaceId}/${route.locationId}`,
    /* `theme` is the resolved Studio theme: it sets color-scheme (native controls, scrollbars) and nothing else; the chrome colours come from the dark: partners. */
    style: { colorScheme: colorSchemeFor(theme), paddingBottom: railMode === true ? 'var(--hm-rail-bottom-bar, 0px)' : undefined },
    className: 'relative isolate flex h-full min-h-0 w-full flex-1 flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100',
  },
  h('div', { className: cx('flex min-h-0 min-w-0 flex-1', phone ? 'items-center justify-center bg-slate-200 dark:bg-slate-700 p-4' : '') },
    h('div', {
      'data-hm-frame': phone ? 'phone' : 'full',
      style: phone ? { width: `${PHONE_FRAME_WIDTH}px` } : undefined,
      className: cx('relative flex min-h-0 flex-col overflow-hidden bg-white dark:bg-slate-900', phone ? 'h-full max-h-[820px] max-w-full shrink-0 rounded-[36px] border-[8px] border-slate-900 shadow-2xl' : 'w-full min-w-0 flex-1'),
    },
    h('a', {
      href: '#hm-outlet', 'data-hm-skip': '',
      onClick: event => { event.preventDefault(); if (mainRef.current !== null) mainRef.current.focus() },
      className: cx('sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white', FOCUS),
    }, 'Skip to content'),
    chrome,
    openId === 'sheet-more' && !native ? moreSheet() : null,
    openId === 'sheet-scope' ? scopeSheet() : null)))
}
