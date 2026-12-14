// Rail composition (?hmNav=rail): the HeyMogul icon rail is the far-left primary navigation, the host sidebar sits to its right. Pure logic, the swap against fakes,
// the structure of the registrations, and server renders of the rail, the phone bar and the flyouts.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { CORE_RAIL } from '../web/src/studio/hm/nav.js'
import { railBadges } from '../web/src/studio/hm/fixtures.js'
import { SURFACES, parsePath } from '../web/src/studio/hm/routes.js'
import { NATIVE_PANELS, NAV_KEY, NAV_MODES, resolveNavMode } from '../web/src/studio/hm/native-panels.js'
import { peekCreateStore, peekPanelsWithFlyout } from '../web/src/studio/hm/peek-store.js'
import { provideClient } from '../web/src/studio/context.js'
import {
  RAIL_BAR_HEIGHT, RAIL_ORIGINAL_MARK, RAIL_WORKSPACES_SEAT, RAIL_WRAPPER_MARK, RAIL_WIDTH, hmIsRailMode, railCreateSwap, railDetect, railRestore, railSwap, railThemeFor, railUnavailableMessage,
  railWorkspacesDetect, railWorkspacesUnavailableMessage,
} from '../web/src/studio/hm/rail-mode.js'
import { RAIL_COLUMN_BODIES, RAIL_COLUMN_DESTINATION, railColumnActive, railColumnMode, railWorkspacesDescribe } from '../web/src/studio/hm/rail-column.js'
import {
  RAIL_APPS_STUB, RAIL_NAV_LABEL, RAIL_ROSTER_EMPTY, RAIL_FLYOUT_MARGIN, railActiveId, railAppsModel, railBarVisible, railChatModel, railCountText, railFlyoutPlacement, railHasFlyout, railKeyAction, railModelItems, railOverrideFor, railPlanClick, railSnapshotItems, railTabKeyTarget, railToggleModel,
} from '../web/src/studio/hm/rail-model.js'
import { createRailViews, railHandleKey } from '../web/src/studio/hm/rail-views.js'
import { RailPinnedPanel, railAppsContent, railChatContent, railColumnShell, railFlyoutShell } from '../web/src/studio/hm/rail-flyout.js'
import { createRailRuntime } from '../web/src/studio/hm/rail-runtime.js'
import { pinStore } from '../web/src/studio/hm/pin-store.js'
import { railGlyphKeys } from '../web/src/studio/hm/rail-icons.js'
import {
  RAIL_CREATE_PLUGIN, RAIL_MORE_ENTRIES, RAIL_UNNAMED_WORKSPACE, railAppsActiveTab, railMoreAllRows, railCreateAvailability, railMoreClosesOn, railMoreEntry, railMoreFailureText, railMoreKeyAction, railMoreModel, railMoreOpenedByKeyboard, railMorePick, railMorePlacement,
} from '../web/src/studio/hm/rail-model.js'
import {
  RAIL_BRAND_MARK_SLOT, RAIL_BRAND_NAME_SLOT, RAIL_BRAND_PRIORITY, RAIL_BRAND_SLOTS, railBrandComponents, railBrandCreateStore, railBrandDetect, railBrandInstall, railBrandUnavailableMessage,
} from '../web/src/studio/hm/rail-brand.js'
import {
  RAIL_BADGE_FULL_MIN, RAIL_PICKER_MAX, RAIL_PICKER_MIN, RAIL_TIER_MIN, RAIL_WORKBENCH_EXTRA, RAIL_WORDMARK_MIN, railHeaderBrand, railHeaderModel, railHeaderParts, railPickerRowClass, railPickerWrapperClass, railSyntheticBadge,
} from '../web/src/studio/hm/rail-header.js'
import { createHostBridge } from '../web/src/studio/hm/host-bridge.js'
import { hostPanelState } from '../web/src/studio/hm/host-panel.js'
import { RAIL_ACCOUNT_FOOTER, RAIL_ACCOUNT_LABEL, RAIL_ACCOUNT_MODULES, railAccountCreateStore, railAccountModel, railAccountPick, railAccountStore } from '../web/src/studio/hm/rail-account.js'
import { RAIL_SCOPE_SEAT_MIN_WIDTH, railScopeModel, railScopePath, railScopePickers, railScopeRouteFrom, railScopeSeatVisible } from '../web/src/studio/hm/rail-scope.js'
import { RAIL_SCOPE_SEAT, RAIL_SCOPE_SEAT_PICKER_CLASS, railScopeSeatComponent, railScopeSeatDetect, railScopeSeatInstall, railScopeSeatUnavailableMessage } from '../web/src/studio/hm/rail-scope-seat.js'
import { DEMO_SCOPE_NOTICE, DEMO_USER, DEMO_WORKSPACES } from '../web/src/studio/hm/scope.js'
import { SYNTHETIC_FULL } from '../web/src/studio/hm/shell-model.js'
import { entryById } from '../web/src/studio/hm/host-capabilities.js'
import { RAIL_SERVICES } from '../web/src/studio/hm/rail-mode.js'
import {
  RAIL_HOST_ATTR, RAIL_HOST_FOOTER_CSS, RAIL_HOST_SIDEBAR_CSS, RAIL_SESSION_TITLE_ACTIVE, RAIL_SESSION_TITLE_ROOT, RAIL_SESSION_TITLE_SELECTOR, RAIL_SESSION_TITLE_WARNING,
  railHostRowsDescribe, railHostRowsPlan, railHostRowsSame, railHostSessionTitleDescribe, railHostSessionTitlePlan,
} from '../web/src/studio/hm/rail-host-rows.js'
import {
  RAIL_HOST_BUILTIN_PANEL_IDS, RAIL_OWN_PANEL_PREFIX, createRailPluginPanelsStore, railPluginPanels,
} from '../web/src/studio/hm/rail-plugin-panels.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement

/* ── fakes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const Original = function ShippedSidebar() { return h('aside', { 'data-original': '' }, 'host sidebar') }
const entryOf = (component = Original) => ({ component, options: {}, children: { a: 1 }, registrant: 'host' })
const slotsOf = (list, extra = {}) => {
  const listeners = new Set()
  return { entries: name => (name === 'sidebar' ? list : []), subscribe: (name, fn) => { listeners.add(fn); return () => listeners.delete(fn) }, fire: () => [...listeners].forEach(fn => fn()), listeners, ...extra }
}
const wrapperMaker = original => { const Wrapper = () => original; return Wrapper }

/* ── 1. feature detection ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('feature detection: every shape the host could have gives a result with a REASON, never a throw', () => {
  assert.equal(hmIsRailMode('rail'), true)
  assert.equal(hmIsRailMode('native'), false)
  const unavailable = [
    [undefined, /no entries\(\) method/],
    [{}, /no entries\(\) method/],
    [{ entries: () => { throw new Error('boom') } }, /threw: boom/],
    [{ entries: () => 'nope' }, /did not return a list/],
    [slotsOf([null, 5]), /not objects/],
    [slotsOf([{ options: {} }]), /no component/],
    [slotsOf([{ component: 42 }]), /no component/],
    [slotsOf([Object.freeze(entryOf())]), /frozen or read-only/],
    [slotsOf([Object.defineProperty({ registrant: 'x' }, 'component', { value: Original, writable: false, enumerable: true })]), /frozen or read-only/],
  ]
  for (const [slots, reason] of unavailable) {
    const found = railDetect(slots)
    assert.equal(found.state, 'unavailable')
    assert.equal(found.ok, false)
    assert.match(found.reason, reason)
  }
  const pending = railDetect(slotsOf([]))
  assert.deepEqual([pending.state, pending.ok], ['pending', false], 'an empty list is "not yet", not "never"')
  const ready = railDetect(slotsOf([entryOf()]))
  assert.deepEqual([ready.state, ready.ok], ['ready', true])
  assert.equal(railDetect(slotsOf([entryOf({ $$typeof: Symbol.for('react.memo'), type: Original })])).state, 'ready', 'a memo / forwardRef component is a component')
  const message = railUnavailableMessage('the sidebar entry is frozen or read-only')
  assert.equal(message, '[dsh-studio] rail mode unavailable: the sidebar entry is frozen or read-only')
})

test('swap: replaces the component, marks the wrapper, remembers the original; a second detection says "installed" (idempotent) and restore puts the original back only if it is still ours', () => {
  const entry = entryOf()
  const done = railSwap(entry, wrapperMaker)
  assert.equal(done.ok, true)
  assert.equal(entry.component, done.wrapper)
  assert.equal(entry.component[RAIL_WRAPPER_MARK], true)
  assert.equal(entry.component[RAIL_ORIGINAL_MARK], Original)
  const again = railDetect(slotsOf([entry]))
  assert.deepEqual([again.state, again.ok], ['installed', true])
  assert.equal(railDetect(slotsOf([entry, entryOf(Original)])).state, 'ready', 'a shipped entry next to ours is still swapped (the host re-registered)')
  const host = () => 'host replaced it'
  entry.component = host
  assert.equal(railRestore(entry, done.wrapper, Original), false, 'something else is there now: never overwritten')
  assert.equal(entry.component, host)
  const fresh = entryOf()
  const swapped = railSwap(fresh, wrapperMaker)
  assert.equal(railRestore(fresh, swapped.wrapper, swapped.original), true)
  assert.equal(fresh.component, Original)
  // an entry that swallows the assignment is reported and left as it was
  const swallowing = { get component() { return Original }, set component(value) { /* dropped */ } }
  assert.match(railSwap(swallowing, wrapperMaker).reason, /ignored the new component/)
  assert.match(railSwap(entryOf(), () => { throw new Error('no wrapper') }).reason, /swap threw: no wrapper/)
})

test('controller: swap now, restore on dispose; one console.warn and one fallback when impossible; a LATE entry is picked up; a never-appearing entry times out into the fallback; idempotent', () => {
  // installed immediately, restored by dispose
  const entry = entryOf()
  const slots = slotsOf([entry])
  const warnings = []
  const unavailable = []
  const swap = railCreateSwap({ slots, makeWrapper: wrapperMaker, warn: m => warnings.push(m), onUnavailable: r => unavailable.push(r) })
  swap.start()
  assert.equal(swap.status(), 'installed')
  assert.equal(entry.component[RAIL_WRAPPER_MARK], true)
  swap.attempt(); swap.attempt(); slots.fire()
  assert.equal(entry.component[RAIL_ORIGINAL_MARK], Original, 'attempting again never wraps the wrapper')
  swap.dispose()
  assert.equal(entry.component, Original, 'dispose restores the original component')
  assert.equal(slots.listeners.size, 0, 'and stops watching')
  swap.dispose()
  assert.deepEqual([warnings, unavailable], [[], []])

  // a second controller on an already-swapped entry changes nothing (our wrapper already installed)
  const first = railCreateSwap({ slots: slotsOf([entry]), makeWrapper: wrapperMaker })
  first.start()
  const wrapper = entry.component
  const second = railCreateSwap({ slots: slotsOf([entry]), makeWrapper: wrapperMaker })
  second.start()
  assert.equal(second.status(), 'installed')
  assert.equal(entry.component, wrapper, 'idempotent')
  second.dispose()
  assert.equal(entry.component, wrapper, 'a controller that did not install never restores')
  first.dispose()
  assert.equal(entry.component, Original)

  // impossible: ONE warning with the reason, ONE fallback, the host untouched
  const frozen = Object.freeze(entryOf())
  const bad = []
  const failed = railCreateSwap({ slots: slotsOf([frozen]), makeWrapper: wrapperMaker, warn: m => bad.push(m), onUnavailable: r => unavailable.push(r) })
  failed.start(); failed.attempt(); failed.attempt()
  assert.equal(failed.status(), 'unavailable')
  assert.deepEqual(bad, ['[dsh-studio] rail mode unavailable: the sidebar entry is frozen or read-only'])
  assert.deepEqual(unavailable, ['the sidebar entry is frozen or read-only'])
  assert.equal(failed.reason(), 'the sidebar entry is frozen or read-only')
  assert.equal(frozen.component, Original)

  // a late entry
  const list = []
  const late = slotsOf(list)
  const timers = { handles: [], setTimeout(fn, ms) { this.handles.push({ fn, ms }); return this.handles.length }, clearTimeout(id) { this.handles[id - 1] = null } }
  const waiting = railCreateSwap({ slots: late, makeWrapper: wrapperMaker, timers, waitMs: 1234 })
  waiting.start()
  assert.equal(waiting.status(), 'waiting')
  assert.equal(timers.handles[0].ms, 1234)
  const arriving = entryOf()
  list.push(arriving)
  late.fire()
  assert.equal(waiting.status(), 'installed')
  assert.equal(arriving.component[RAIL_WRAPPER_MARK], true)
  assert.equal(timers.handles[0], null, 'the wait timer is cancelled once installed')
  waiting.dispose()
  assert.equal(arriving.component, Original)

  // an entry that never appears
  const never = []
  const bounded = railCreateSwap({ slots: slotsOf([]), makeWrapper: wrapperMaker, timers, waitMs: 50, warn: m => never.push(m), onUnavailable: r => unavailable.push(r) })
  bounded.start()
  timers.handles.at(-1).fn()
  assert.equal(bounded.status(), 'unavailable')
  assert.match(never[0], /rail mode unavailable: the host did not register its sidebar within 50 ms/)
})

test('theme rule: an explicit choice wins, then the host colours, then the OS', () => {
  assert.equal(railThemeFor({ stored: 'dark', host: 'light', system: false }), 'dark')
  assert.equal(railThemeFor({ stored: 'light', host: 'dark', system: true }), 'light')
  assert.equal(railThemeFor({ stored: 'system', host: 'dark', system: false }), 'dark')
  assert.equal(railThemeFor({ stored: '', host: null, system: true }), 'dark')
  assert.equal(railThemeFor({}), 'light')
})

test('RAIL is the ONLY layout (D22): there is no flag to remember, and ?hmNav=native|shell|session or an old stored value neither selects another layout nor breaks anything', () => {
  assert.deepEqual([...NAV_MODES], ['rail'])
  const map = new Map([[NAV_KEY, 'native']])
  const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }
  assert.equal(resolveNavMode({ search: '', storage }), 'rail', 'the Rail composition is what opens with no flag, even over an old stored "native"')
  assert.equal(resolveNavMode({ search: '?hmNav=rail', storage }), 'rail')
  assert.equal(map.get(NAV_KEY), 'native', 'nothing is written: the old value is left alone and inert')
  assert.equal(resolveNavMode({ search: '?hmNav=native', storage }), 'rail')
  assert.equal(resolveNavMode({ search: '?hmNav=shell', storage }), 'rail')
  assert.equal(resolveNavMode({ search: '?hmNav=session', storage }), 'rail')
  assert.equal(RAIL_WIDTH, 64)
})

/* ── 2. the rail model ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const routeOf = surface => parsePath(`/w/ws-heymogul/l/loc-qa-sandbox/${surface}`)

test('rail model: six items in NATIVE_PANELS order, labels, hints, badges only for Command and Chat, hash links in the current scope', () => {
  const badges = railBadges()
  const items = railModelItems({ badges })
  assert.deepEqual(items.map(item => item.label), ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps'])
  assert.deepEqual(items.map(item => item.id), NATIVE_PANELS.map(panel => panel.id))
  assert.deepEqual(items.map(item => item.rail), CORE_RAIL.map(entry => entry.id))
  assert.deepEqual(items.map(item => item.count), [badges.inbox, badges.chat, 0, 0, 0, 0])
  assert.ok(badges.inbox > 0 && badges.chat > 0, 'the fixtures give both a count')
  assert.deepEqual(items.map(item => item.countText !== ''), [true, true, false, false, false, false])
  assert.equal(items[0].ariaLabel, `Command, ${badges.inbox} need you`)
  assert.equal(items[1].ariaLabel, `Chat, ${badges.chat} unread`)
  assert.equal(items[2].ariaLabel, 'Projects')
  assert.equal(items[0].href, '#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox')
  const other = railModelItems({ scope: { workspaceId: 'ws-x', locationId: 'loc-y' } })
  assert.equal(other[2].href, '#hm:/w/ws-x/l/loc-y/projects', 'the scope is the current one, never reset')
  assert.deepEqual(items.map(item => item.index), [0, 1, 2, 3, 4, 5])
  assert.equal(railCountText(0), ''); assert.equal(railCountText(NaN), ''); assert.equal(railCountText(7), '7'); assert.equal(railCountText(250), '99+')
  assert.equal(RAIL_NAV_LABEL, 'HeyMogul')
  for (const item of items) assert.ok(item.hint.length > 5)
})

test('active item: every route surface lights its own destination; surfaces without a rail item light nothing; a chat override only holds at its address', () => {
  const expected = { inbox: 'hm-inbox', chat: 'hm-chat', 'chat-group': 'hm-chat', projects: 'hm-projects', project: 'hm-projects', processes: 'hm-processes', team: 'hm-team', 'team-routing': 'hm-team', apps: 'hm-apps', app: 'hm-apps', 'app-page': 'hm-apps', automation: '', sites: '', drive: '', knowledge: '', 'workspace-settings': '' }
  for (const surface of SURFACES) assert.equal(railActiveId({ route: { ok: true, surfaceId: surface.id } }), expected[surface.id], surface.id)
  assert.deepEqual(SURFACES.map(surface => surface.id).sort(), Object.keys(expected).sort(), 'no surface was left out')
  assert.equal(railActiveId({ route: routeOf('projects/proj-runtime') }), 'hm-projects')
  assert.equal(railActiveId({ route: null }), '')
  assert.equal(railActiveId({ route: { ok: false } }), '')
  assert.equal(railActiveId({ route: routeOf('inbox'), override: 'hm-chat' }), 'hm-chat', 'Chat opens the host Conversation, which has no route')
  assert.equal(railActiveId({ route: routeOf('inbox'), override: 'bogus' }), 'hm-inbox')
  const record = { id: 'hm-chat', hash: '#hm:/a' }
  assert.equal(railOverrideFor(record, '#hm:/a'), 'hm-chat')
  assert.equal(railOverrideFor(record, '#hm:/b'), '', 'any later navigation drops it')
  assert.equal(railOverrideFor(null, '#hm:/a'), '')
  const lit = railModelItems({ route: routeOf('projects') }).filter(item => item.active).map(item => item.id)
  assert.deepEqual(lit, ['hm-projects'])
})

test('flyout eligibility: exactly Chat and Apps (the peek store\'s list), nothing else; the store is the ported website one', () => {
  assert.deepEqual([...peekPanelsWithFlyout].sort(), ['apps', 'chat'])
  for (const item of railModelItems()) assert.equal(item.flyout, ['apps', 'chat'].includes(item.rail), item.id)
  assert.equal(railHasFlyout('chat'), true)
  assert.equal(railHasFlyout('inbox'), false)
  const store = peekCreateStore({ setTimeout: () => 1, clearTimeout: () => {} })
  assert.equal(store.handleRequest({ open: true, sticky: false, panel: 'inbox' }), false, 'an item without a flyout never opens one')
  assert.equal(store.handleRequest({ open: true, sticky: false, panel: 'chat' }), true)
  assert.equal(store.handleRequest({ open: true, sticky: true, panel: 'apps' }, { mobile: true }), false, 'never on a phone')
  assert.equal(railItemsHaveFlyoutOnlyForPinnable(), true)
})
function railItemsHaveFlyoutOnlyForPinnable() { return railModelItems().every(item => item.flyout === item.pinnable) }

test('click plan: Chat opens the host Conversation (selectPanel(null)) and leaves the host sidebar alone; Apps pins and toggles; the rest just select; an open panel goes to its front door', () => {
  const none = { pinned: false, panel: null }
  assert.deepEqual(railPlanClick({ panelId: 'hm-chat', activeId: '', pinned: none }), { known: true, select: null, frontDoor: false, pin: 'set', pinPanel: 'chat', override: 'hm-chat', preventDefault: true })
  assert.equal(railPlanClick({ panelId: 'hm-chat', activeId: 'hm-chat', pinned: { pinned: true, panel: 'chat' } }).select, null, 'a second click on Chat never closes the host sidebar or toggles anything')
  const apps = railPlanClick({ panelId: 'hm-apps', activeId: 'hm-inbox', pinned: none })
  assert.deepEqual([apps.select, apps.pin, apps.pinPanel, apps.frontDoor, apps.override], ['hm-apps', 'set', 'apps', false, ''])
  assert.equal(railPlanClick({ panelId: 'hm-apps', activeId: 'hm-apps', pinned: none }).frontDoor, true)
  const toggled = railPlanClick({ panelId: 'hm-apps', activeId: 'hm-apps', pinned: { pinned: true, panel: 'apps' } })
  assert.deepEqual([toggled.select, toggled.pin, toggled.preventDefault], [undefined, 'unset', true], 'the website: already open on this page -> close it and stay')
  const projects = railPlanClick({ panelId: 'hm-projects', activeId: 'hm-projects', pinned: none })
  assert.deepEqual([projects.select, projects.pin, projects.frontDoor], ['hm-projects', 'none', true])
  assert.equal(railPlanClick({ panelId: 'hm-inbox', activeId: 'hm-projects', pinned: none }).frontDoor, false, 'the destination restores its own last route')
  assert.equal(railPlanClick({ panelId: 'nope' }).known, false)
  for (const panel of NATIVE_PANELS) assert.equal(railPlanClick({ panelId: panel.id }).known, true)
})

test('keyboard model: arrows wrap, Home / End jump, Enter and Space open, Escape closes only an open flyout', () => {
  assert.deepEqual(railKeyAction('ArrowDown', { index: 0, count: 6 }), { type: 'focus', index: 1 })
  assert.deepEqual(railKeyAction('ArrowDown', { index: 5, count: 6 }), { type: 'focus', index: 0 })
  assert.deepEqual(railKeyAction('ArrowUp', { index: 0, count: 6 }), { type: 'focus', index: 5 })
  assert.deepEqual(railKeyAction('ArrowRight', { index: 2, count: 6 }), { type: 'focus', index: 3 })
  assert.deepEqual(railKeyAction('ArrowLeft', { index: 2, count: 6 }), { type: 'focus', index: 1 })
  assert.deepEqual(railKeyAction('Home', { index: 4, count: 6 }), { type: 'focus', index: 0 })
  assert.deepEqual(railKeyAction('End', { index: 1, count: 6 }), { type: 'focus', index: 5 })
  assert.deepEqual(railKeyAction('Enter', { index: 1, count: 6 }), { type: 'open' })
  assert.deepEqual(railKeyAction(' ', { index: 1, count: 6 }), { type: 'open' })
  assert.deepEqual(railKeyAction('Escape', { flyoutOpen: true }), { type: 'close' })
  assert.equal(railKeyAction('Escape', { flyoutOpen: false }), null)
  assert.equal(railKeyAction('a', { index: 0, count: 6 }), null)
  assert.equal(railKeyAction('ArrowDown', { index: 0, count: 0 }), null)
  assert.equal(railKeyAction('ArrowDown', { index: 99, count: 3 }).index, 0, 'an out-of-range index is clamped, not trusted')
  // the DOM half moves focus the same way
  const focused = []
  const items = [0, 1, 2].map(index => ({ focus: () => focused.push(index), click: () => focused.push(`click${index}`) }))
  const nav = { querySelectorAll: () => items }
  const event = key => ({ key, currentTarget: nav, target: { closest: () => items[1] }, preventDefault: () => focused.push('prevented') })
  railHandleKey(event('ArrowDown'), { itemSelector: 'x' })
  railHandleKey(event(' '), { itemSelector: 'x' })
  let closed = 0
  railHandleKey(event('Escape'), { itemSelector: 'x', flyoutOpen: true, onClose: () => { closed += 1 } })
  assert.deepEqual(focused, ['prevented', 2, 'prevented', 'click1', 'prevented'])
  assert.equal(closed, 1)
  assert.deepEqual(railToggleModel({ expanded: true, available: true }), { label: 'Close the sidebar', expanded: true, visible: false, disabled: false, reason: '' })
  assert.equal(railToggleModel({ expanded: false, available: false }).disabled, true)
})

/* ── 3. the flyout content ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
/* The Chat panel was restructured by the owner (v2, 2026-12-13): Sessions is Inbox | DMs | Channels with the search box and the compose menu, the Roster
   still lists people then agents, and an agent row still opens that agent's sessions grouped by workspace. The assertions here follow that structure. */
test('Chat panel: real host sessions become DMs (newest first), the Roster still names the host session presets, an agent still groups its sessions by workspace; truthful empty states, nobody invented', () => {
  const empty = railChatModel({})
  assert.equal(empty.empty, null, 'the Inbox block is always there; the sections themselves say they are empty')
  assert.deepEqual(empty.sections.map(section => [section.label, section.rows.length, section.empty]), [
    ['Inbox', 4, ''],
    ['DMs', 0, 'No sessions yet'],
    ['Channels', 0, 'No channels yet'],
  ])
  assert.equal(railChatModel({ tab: 'roster' }).empty.reason, RAIL_ROSTER_EMPTY)
  assert.equal(RAIL_ROSTER_EMPTY, 'No agent roster is connected in this preview')
  const workspaces = { items: [{ workspaceId: 'w1', name: 'Default workspace' }] }
  const sessions = { items: [
    { id: 's1', title: 'Fix login', workspaceId: 'w1', projectionValues: { agentPreset: 'builder' }, updatedAt: 2000 },
    { id: 's2', title: 'Review PR', workspaceId: 'w1', projectionValues: { agentPreset: 'builder' }, updatedAt: 3000 },
    { id: 's3', title: 'Plain chat', workspaceId: 'w1', updatedAt: 1000 },
  ] }
  const listed = railChatModel({ sessionsSnapshot: sessions, workspacesSnapshot: workspaces })
  assert.deepEqual(listed.sections.map(section => section.label), ['Inbox', 'DMs', 'Channels'])
  assert.deepEqual(listed.sections[1].rows.map(row => row.label), ['Review PR', 'Fix login', 'Plain chat'], 'every host session is a DM, newest first')
  const roster = railChatModel({ sessionsSnapshot: sessions, workspacesSnapshot: workspaces, tab: 'roster' })
  assert.equal(roster.empty, null)
  assert.deepEqual(roster.sections[0].rows.map(row => [row.label, row.badge]), [['builder', '2']], 'the only agent is the one the host sessions name')
  const mine = railChatModel({ sessionsSnapshot: sessions, workspacesSnapshot: workspaces, selectedAgentId: 'builder' })
  assert.deepEqual(mine.sections.map(section => section.label), ['Default workspace'])
  assert.deepEqual(mine.sections[0].rows.map(row => row.label), ['Review PR', 'Fix login'], 'newest first')
  assert.equal(mine.agent.name, 'builder')
  const noPreset = railChatModel({ sessionsSnapshot: { items: [{ id: 's9', title: 'Solo', workspaceId: 'w1' }] } })
  assert.equal(noPreset.sections[0].label, 'Inbox')
  assert.deepEqual(noPreset.sections[1].rows.map(row => row.label), ['Solo'], 'a session without an agent is still shown, not hidden and not attributed')
  assert.equal(noPreset.counts.agents, 0)
  const byIds = railSnapshotItems({ ids: ['a', 'b'], byId: { a: { title: 'A' } } })
  assert.equal(byIds.items.length, 1); assert.equal(byIds.unresolved, 1)
  const partial = railChatModel({ sessionsSnapshot: { ids: ['a', 'b'], byId: { a: { title: 'A' } } } })
  assert.match(partial.note, /1 session could not be read/)
  assert.equal(railSnapshotItems(null).items.length, 0)
  const text = JSON.stringify(railChatModel({}))
  assert.ok(!/Avery|Rowan|Chief of Staff|Credentialing/.test(text), 'no website sample person appears')
})

test('Apps flyout: Search, Views from the Apps destination, the one real app, Categories as the website row plus the labelled stub; the search filters', () => {
  const model = railAppsModel({})
  assert.deepEqual(model.views.map(view => view.label), ['Apps', 'Installed', 'Marketplace'])
  assert.equal(model.views[1].path, '/w/ws-heymogul/l/loc-qa-sandbox/apps?tab=installed')
  assert.deepEqual(model.apps.map(app => app.label), ['DSH Delivery'])
  assert.deepEqual(model.categories.map(category => category.label), ['All Categories'])
  assert.equal(model.stub, RAIL_APPS_STUB)
  assert.equal(RAIL_APPS_STUB, 'App directory preview')
  assert.deepEqual(railAppsModel({ query: 'market' }).views.map(view => view.label), ['Marketplace'])
  assert.equal(railAppsModel({ query: 'delivery' }).apps.length, 1)
  assert.match(railAppsModel({ query: 'zzz' }).empty, /Nothing matches "zzz"/)
  assert.equal(railAppsModel({ scope: { workspaceId: 'ws-x', locationId: 'loc-y' } }).views[0].path, '/w/ws-x/l/loc-y/apps')
})

/* ── 4. renders (react-dom/server) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const views = createRailViews({ hostReact: React })
const noop = () => {}
const railProps = (over = {}) => ({
  items: railModelItems({ badges: railBadges(), route: routeOf('inbox') }), theme: 'light', flyoutOpen: false,
  toggle: railToggleModel({ expanded: true, available: true }), onToggle: noop, onItemClick: noop, onItemEnter: noop, onItemLeave: noop, onItemFocus: noop, onEscape: noop, ...over,
})

test('Rail renders the website\'s structure: a labelled nav, 64px, a sidebar toggle, six 44px anchors with glyph + 10px label, count badges, aria-current on the active one', () => {
  const html = renderToStaticMarkup(h(views.RailNav, railProps()))
  assert.match(html, /<nav aria-label="HeyMogul"[^>]*data-testid="global-icon-rail"[^>]*class="flex h-full w-\[64px\] max-w-full shrink-0 flex-col items-center gap-1/)
  assert.match(html, /border-slate-200 bg-slate-50 py-2 dark:border-slate-700 dark:bg-slate-800/)
  assert.match(html, /^<div data-dsh-studio="" data-hm-host-scope="rail" data-theme="light" data-hm-rail-root="rail" style="display:contents">/, 'inside the Studio scope, no box of its own')
  assert.equal((html.match(/data-hm-rail-item="/g) ?? []).length, 6)
  for (const label of ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps']) assert.match(html, new RegExp(`text-\\[10px\\] font-semibold leading-tight">${label}<`))
  assert.equal((html.match(/h-\[44px\] w-full/g) ?? []).length, 7, 'six items and the toggle row')
  assert.match(html, /aria-current="page"[^>]*data-testid="global-rail-inbox"/)
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1)
  assert.match(html, /bg-indigo-600 text-white shadow-xs/)
  assert.match(html, /aria-label="Command, \d+ need you"/)
  assert.match(html, /aria-label="Chat, \d+ unread"/)
  assert.match(html, /href="#hm:\/w\/ws-heymogul\/l\/loc-qa-sandbox\/projects"/)
  assert.ok(!html.includes('shell-sidebar-toggle'), 'host column expanded: the host\'s own toggle is the single one, ours is not drawn')
  assert.match(html, /data-hm-rail-toggle-spacer/, 'an empty 44px row keeps the six items in place')
  assert.equal((html.match(/data-hm-badge="/g) ?? []).length, 2, 'badges only on Inbox and Chat')
  assert.match(html, /bg-white text-indigo-700 dark:bg-slate-900/, 'the active item\'s badge is inverted, as on the website')
  assert.match(html, /bg-rose-600 text-white/)
  assert.match(html, /<svg[^>]*stroke-width="2"[^>]*stroke-linecap="round"/, 'lucide glyphs')
  assert.equal((html.match(/<svg/g) ?? []).length, 6, 'six destinations (the toggle only while collapsed)')
  const collapsedHtml = renderToStaticMarkup(h(views.RailNav, railProps({ toggle: railToggleModel({ expanded: false, available: true }) })))
  assert.match(collapsedHtml, /data-testid="shell-sidebar-toggle"[^>]*aria-label="Open the sidebar"|aria-label="Open the sidebar"[^>]*data-testid="shell-sidebar-toggle"/)
  assert.equal((collapsedHtml.match(/<svg/g) ?? []).length, 7, 'collapsed: six destinations plus the toggle')
  assert.ok(!collapsedHtml.includes('data-hm-rail-toggle-spacer'))
  assert.equal(railGlyphKeys().length, 26, 'the six destinations + the toggle + search, the More entry\'s four, two chevrons, the scope pickers\' three (Building2, MapPin, Check) and the account menu\'s seven (D23: LayoutDashboard for Studio -> Dashboard)')
})

test('Rail: every lit colour has a dark partner, buttons carry rounded-*, no hex colours, a focus ring on every control, the dark theme is carried by data-theme', () => {
  const html = renderToStaticMarkup(h(views.RailNav, railProps({ theme: 'dark', toggle: railToggleModel({ expanded: false, available: true }) })))
  assert.match(html, /data-theme="dark"/)
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html), 'no hex colours')
  for (const lit of ['bg-slate-50', 'border-slate-200', 'text-slate-500', 'hover:bg-slate-200/70', 'hover:text-slate-900', 'hover:bg-slate-100', 'text-slate-600']) assert.ok(html.includes(lit), lit)
  for (const [lit, dark] of [['bg-slate-50', 'dark:bg-slate-800'], ['border-slate-200', 'dark:border-slate-700'], ['text-slate-500', 'dark:text-slate-400'], ['hover:bg-slate-200/70', 'dark:hover:bg-slate-700/70'], ['hover:text-slate-900', 'dark:hover:text-slate-100'], ['hover:bg-slate-100', 'dark:hover:bg-slate-700'], ['text-slate-600', 'dark:text-slate-300']]) assert.ok(html.includes(dark), `${lit} -> ${dark}`)
  for (const control of html.match(/<(?:a|button)\b[^>]*>/g)) {
    assert.match(control, /rounded-/, control.slice(0, 60))
    assert.match(control, /focus-visible:ring-2/, control.slice(0, 60))
  }
  const off = renderToStaticMarkup(h(views.RailNav, railProps({ toggle: railToggleModel({ expanded: false, available: false }) })))
  assert.match(off, /aria-label="Open the sidebar"/)
  assert.match(off, /aria-disabled="true"/)
})

test('Bottom bar renders the website\'s ShellBottomBar: fixed, six labelled items with badges, 44px targets, safe-area padding, a dark partner for each colour', () => {
  const html = renderToStaticMarkup(h(views.RailBottomBar, { items: railProps().items, theme: 'dark', onItemClick: noop }))
  assert.match(html, /<nav aria-label="HeyMogul"[^>]*data-testid="shell-bottom-bar"/)
  assert.match(html, /padding-bottom:env\(safe-area-inset-bottom, 0px\)/)
  assert.match(html, /fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white md:hidden dark:border-slate-700 dark:bg-slate-900/)
  assert.equal((html.match(/data-hm-bottom-item="/g) ?? []).length, 6)
  assert.equal((html.match(/min-h-\[44px\]/g) ?? []).length, 6)
  assert.match(html, /font-bold text-indigo-600 dark:text-indigo-400/)
  assert.match(html, /font-medium text-slate-500 dark:text-slate-400/)
  assert.equal((html.match(/data-hm-badge="/g) ?? []).length, 2)
  assert.match(html, /height:56px/)
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html))
  for (const control of html.match(/<a\b[^>]*>/g)) assert.match(control, /rounded-lg/)
})

test('Chat flyout tabs are the website\'s pill: real tablist / tab roles, aria-selected, roving tabindex, a WHITE selected segment with a subtle shadow on a slate-100 track, centred labels, and no class that would override them', () => {
  const html = renderToStaticMarkup(railChatContent(h, { model: railChatModel({}) }))
  assert.match(html, /<div role="tablist" aria-label="Chat views" aria-orientation="horizontal" class="flex rounded-lg bg-slate-100 p-0\.5 dark:bg-slate-800">/)
  const tabs = html.match(/<button\b[^>]*role="tab"[^>]*>/g)
  assert.equal(tabs.length, 2)
  const [sessions, roster] = tabs
  assert.match(sessions, /aria-selected="true"/); assert.match(sessions, /tabindex="0"/)
  assert.match(roster, /aria-selected="false"/); assert.match(roster, /tabindex="-1"/)
  assert.match(sessions, /bg-white font-semibold text-slate-900 shadow-sm/)
  assert.match(roster, /bg-transparent font-normal text-slate-500/)
  for (const tab of tabs) {
    assert.match(tab, /flex-1 rounded-md px-2 py-1 text-center text-\[11px\]/)
    assert.ok(!/text-left/.test(tab), 'a text-left would beat text-center (the "unlike the website" bug)')
  }
  assert.ok(!/bg-transparent[^"]*bg-white|bg-white[^"]*bg-transparent/.test(sessions), 'the selected segment never also says bg-transparent (it would grey the pill)')
  for (const dark of ['dark:bg-slate-800', 'dark:bg-slate-700', 'dark:text-slate-100', 'dark:text-slate-400']) assert.ok(html.includes(dark), dark)
  assert.match(html, /role="tabpanel" id="rail-peek-chat-panel" aria-labelledby="rail-peek-chat-tab-sessions"/)
  assert.match(html, /aria-controls="rail-peek-chat-panel"/)
  const rosterHtml = renderToStaticMarkup(railChatContent(h, { model: railChatModel({ tab: 'roster' }) }))
  assert.match(rosterHtml, /aria-labelledby="rail-peek-chat-tab-roster"/)
  assert.match(rosterHtml, /<button\b[^>]*role="tab"[^>]*aria-selected="true"[^>]*>|<button\b[^>]*aria-selected="true"[^>]*role="tab"[^>]*>/)
})

test('Chat flyout tabs: Left / Right (wrapping), Home and End move focus AND select; other keys do nothing', () => {
  assert.equal(railTabKeyTarget('ArrowRight', { index: 0, count: 2 }), 1)
  assert.equal(railTabKeyTarget('ArrowRight', { index: 1, count: 2 }), 0)
  assert.equal(railTabKeyTarget('ArrowLeft', { index: 0, count: 2 }), 1)
  assert.equal(railTabKeyTarget('ArrowLeft', { index: 1, count: 2 }), 0)
  assert.equal(railTabKeyTarget('Home', { index: 1, count: 2 }), 0)
  assert.equal(railTabKeyTarget('End', { index: 0, count: 2 }), 1)
  assert.equal(railTabKeyTarget('ArrowDown', { index: 0, count: 2 }), null)
  assert.equal(railTabKeyTarget('Enter', { index: 0, count: 2 }), null)
  assert.equal(railTabKeyTarget('ArrowRight', { index: 0, count: 0 }), null)
  assert.equal(railTabKeyTarget('ArrowRight', { index: 9, count: 3 }), 0, 'an out-of-range index is clamped')
  // the DOM half: the handler on the tablist focuses the neighbour and asks for it to be selected
  const log = []
  const tabsEls = ['sessions', 'roster'].map(id => ({ id, focus: () => log.push(`focus:${id}`), closest: () => null }))
  tabsEls.forEach(el => { el.closest = () => el })
  const list = { querySelectorAll: () => tabsEls }
  const tree = railChatContent(h, { model: railChatModel({}), onTab: id => log.push(`select:${id}`) })
  const tablist = tree.props.children[0]
  assert.equal(tablist.props.role, 'tablist')
  const press = (key, from) => tablist.props.onKeyDown({ key, currentTarget: list, target: tabsEls[from], preventDefault: () => log.push(`prevented:${key}`) })
  press('ArrowRight', 0)
  press('ArrowLeft', 1)
  press('ArrowDown', 0)
  press('Home', 0)
  assert.deepEqual(log, ['prevented:ArrowRight', 'focus:roster', 'select:roster', 'prevented:ArrowLeft', 'focus:sessions', 'prevented:Home', 'focus:sessions'], 'landing on the already selected tab (Sessions) moves focus but asks for no selection')
})

test('flyouts render: Apps menu (Search, Views, Categories, labelled stub) and Chat menu (tabs, rows, empty state), inside the website\'s 280px box with dark partners', () => {
  const apps = renderToStaticMarkup(railAppsContent(h, { model: railAppsModel({}) }))
  assert.match(apps, /data-testid="rail-peek-apps"/)
  assert.match(apps, /placeholder="Search apps\.\.\."[^>]*aria-label="Search apps"|aria-label="Search apps"[^>]*placeholder="Search apps\.\.\."/)
  for (const text of ['Views', 'Apps', 'Installed', 'Marketplace', 'DSH Delivery', 'Categories', 'All Categories', 'App directory preview']) assert.ok(apps.includes(text), text)
  assert.match(apps, /href="#hm:\/w\/ws-heymogul\/l\/loc-qa-sandbox\/apps\?tab=installed"/)
  const chat = renderToStaticMarkup(railChatContent(h, { model: railChatModel({}) }))
  assert.match(chat, /role="tablist"/)
  assert.match(chat, /aria-selected="true"[^>]*>Sessions|>Sessions<\/button>/)
  assert.match(chat, /No sessions yet/)
  const roster = renderToStaticMarkup(railChatContent(h, { model: railChatModel({ tab: 'roster' }) }))
  assert.match(roster, /No agent roster is connected in this preview/)
  const withData = renderToStaticMarkup(railChatContent(h, { model: railChatModel({ sessionsSnapshot: { items: [{ id: 's1', title: 'Fix login', projectionValues: { agentPreset: 'builder' } }] } }) }))
  assert.match(withData, /data-testid="peek-session-s1"/, 'a host session is a DM row')
  const rosterData = renderToStaticMarkup(railChatContent(h, { model: railChatModel({ tab: 'roster', sessionsSnapshot: { items: [{ id: 's1', title: 'Fix login', projectionValues: { agentPreset: 'builder' } }] } }) }))
  assert.match(rosterData, /data-testid="peek-agent-builder"/, 'the Roster still names the host agent preset')
  const shell = renderToStaticMarkup(railFlyoutShell(h, { panel: 'chat', theme: 'dark', left: 64, top: 0, onEnter: noop, onLeave: noop, onPick: noop, children: h('span', null, 'x') }))
  assert.match(shell, /role="menu" aria-label="Chat menu"/)
  assert.match(shell, /left:64px;top:0;z-index:60/)
  assert.match(renderToStaticMarkup(railFlyoutShell(h, { panel: 'chat', theme: 'light', left: 64, top: 212, maxHeight: 400, children: null })), /left:64px;top:212px;z-index:60;max-height:400px/)
  assert.match(shell, /fixed max-h-\[calc\(100svh-16px\)\] w-\[280px\] overflow-y-auto rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100/)
  for (const html of [apps, chat, roster]) {
    assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html))
    for (const control of html.match(/<button\b[^>]*>/g) ?? []) assert.match(control, /rounded-/)
  }
})

test('pinned Apps panel: draws only on an Apps route while Apps is pinned; says nothing elsewhere; built from the page\'s own React', () => {
  provideClient({ h, React })
  const props = { route: { surfaceId: 'apps' }, navigate: noop, scope: { workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' } }
  pinStore.reset()
  assert.equal(renderToStaticMarkup(h(RailPinnedPanel, props)), '', 'not pinned: nothing')
  pinStore.setPinnedPanel('apps')
  const html = renderToStaticMarkup(h(RailPinnedPanel, props))
  assert.match(html, /<aside data-hm-pinned-panel="apps"/)
  assert.match(html, /w-\[240px\]/)
  assert.match(html, /data-hm-pinned-close/)
  assert.equal(renderToStaticMarkup(h(RailPinnedPanel, { ...props, route: { surfaceId: 'inbox' } })), '', 'another destination: nothing')
  pinStore.setPinnedPanel('chat')
  assert.equal(renderToStaticMarkup(h(RailPinnedPanel, props)), '', 'Chat pinned owns no panel inside our page: the host sidebar is the panel')
  pinStore.reset()
})

/* ── 4b. regression: flyout placement, ONE sidebar toggle, the phone bar ─────────────────────────────────────────────────────────────────────────── */
const VIEW = { width: 1440, height: 900 }
const item = (top, height = 44) => ({ top, bottom: top + height })
const inside = (place, height) => place.top >= RAIL_FLYOUT_MARGIN && place.top + Math.min(height, place.maxHeight) <= VIEW.height - RAIL_FLYOUT_MARGIN

test('flyout placement (pure): normal = top aligned to the hovered item and left = the rail\'s right edge; never at the top of the screen unless the item is', () => {
  const chat = railFlyoutPlacement({ anchor: item(108), railRight: 64, height: 300, viewport: VIEW })
  assert.deepEqual(chat, { left: 64, top: 108, maxHeight: 884, flipped: false }, 'the Chat item is the 2nd: the flyout starts at ITS top, not at 0')
  const apps = railFlyoutPlacement({ anchor: item(300), railRight: 64, height: 240, viewport: VIEW })
  assert.equal(apps.top, 300)
  assert.equal(railFlyoutPlacement({ anchor: item(108), railRight: 56, height: 300, viewport: VIEW }).left, 56, 'a collapsed 56px host column: its edge, not a hard-coded 64')
  assert.equal(railFlyoutPlacement({ anchor: item(2), railRight: 64, height: 300, viewport: VIEW }).top, RAIL_FLYOUT_MARGIN, 'the 8px margin is kept even for an item at the very top')
  assert.equal(railFlyoutPlacement({ anchor: item(108), railRight: 64, height: 300, viewport: VIEW, margin: 16 }).top, 108)
  assert.equal(railFlyoutPlacement({ anchor: item(108), height: 300, viewport: VIEW }).left, 64, 'no rail edge given: the website\'s 64')
  // the flyout may end exactly at the margin without flipping
  const exact = railFlyoutPlacement({ anchor: item(600), height: 292, viewport: VIEW })
  assert.deepEqual([exact.top, exact.flipped], [600, false])
})

test('flyout placement (pure): near the bottom it FLIPS upward (bottom edge on the item\'s bottom) and is clamped inside the viewport', () => {
  const flipped = railFlyoutPlacement({ anchor: item(800), railRight: 64, height: 300, viewport: VIEW })
  assert.equal(flipped.flipped, true)
  assert.equal(flipped.top, 844 - 300, 'item bottom (844) minus the flyout height')
  assert.ok(inside(flipped, 300))
  const justOver = railFlyoutPlacement({ anchor: item(601), height: 292, viewport: VIEW })
  assert.equal(justOver.flipped, true, 'one pixel past the bottom margin flips')
  assert.ok(inside(justOver, 292))
  // flipping would leave the top: the bottom-most item of a short viewport clamps to the margin
  const tight = railFlyoutPlacement({ anchor: item(330), railRight: 64, height: 380, viewport: { width: 1000, height: 400 } })
  assert.equal(tight.top, RAIL_FLYOUT_MARGIN)
  assert.equal(tight.top + 380 <= 400 - RAIL_FLYOUT_MARGIN, true)
  assert.ok(Object.keys(tight).every(key => Number.isFinite(tight[key]) || typeof tight[key] === 'boolean'))
})

test('flyout placement (pure): taller than the viewport allows -> the box takes the whole height between the margins (it scrolls inside), never off screen', () => {
  const tall = railFlyoutPlacement({ anchor: item(300), railRight: 64, height: 2000, viewport: { width: 1000, height: 500 } })
  assert.deepEqual([tall.top, tall.maxHeight], [RAIL_FLYOUT_MARGIN, 500 - 2 * RAIL_FLYOUT_MARGIN])
  assert.equal(tall.top + tall.maxHeight, 500 - RAIL_FLYOUT_MARGIN, 'its drawn bottom edge sits on the bottom margin')
  const tiny = railFlyoutPlacement({ anchor: item(10), railRight: 64, height: 300, viewport: { width: 1000, height: 10 } })
  assert.deepEqual([tiny.top, tiny.maxHeight], [RAIL_FLYOUT_MARGIN, 0], 'a viewport smaller than the margins degrades to the margin, never negative')
  // unknown viewport: stay beside the item, no height limit (the CSS fallback applies)
  assert.deepEqual(railFlyoutPlacement({ anchor: item(108), height: 300, viewport: { height: 0 } }), { left: 64, top: 108, maxHeight: null, flipped: false })
  assert.equal(railFlyoutPlacement({ anchor: null, height: 300, viewport: VIEW }).top, RAIL_FLYOUT_MARGIN, 'no anchor: the top margin')
  assert.equal(railFlyoutPlacement({}).top, RAIL_FLYOUT_MARGIN)
})

test('flyout placement (pure): a hovered item scrolled OUT of the rail\'s view (above or below the viewport) clamps to the nearest edge instead of following it off screen', () => {
  const above = railFlyoutPlacement({ anchor: item(-120), railRight: 64, height: 300, viewport: VIEW })
  assert.deepEqual([above.top, above.flipped], [RAIL_FLYOUT_MARGIN, false])
  const below = railFlyoutPlacement({ anchor: item(1500), railRight: 64, height: 300, viewport: VIEW })
  assert.equal(below.flipped, true)
  assert.equal(below.top, VIEW.height - RAIL_FLYOUT_MARGIN - 300, 'its bottom edge on the bottom margin')
  assert.ok(inside(above, 300) && inside(below, 300))
  // resize: the same item in a shorter window moves the box (recomputed from the new viewport, nothing remembered)
  const big = railFlyoutPlacement({ anchor: item(500), height: 300, viewport: { width: 1440, height: 900 } })
  const small = railFlyoutPlacement({ anchor: item(500), height: 300, viewport: { width: 1440, height: 700 } })
  assert.deepEqual([big.top, big.flipped, small.flipped, small.top], [500, false, true, 244])
  // every combination stays inside the viewport
  for (const top of [-500, -40, 0, 8, 120, 400, 700, 856, 900, 2000]) for (const height of [0, 120, 300, 700, 1200]) for (const vh of [320, 600, 900]) {
    const place = railFlyoutPlacement({ anchor: item(top), height, viewport: { width: 1000, height: vh } })
    const drawn = Math.min(height, place.maxHeight)
    assert.ok(place.top >= RAIL_FLYOUT_MARGIN && place.top + drawn <= vh - RAIL_FLYOUT_MARGIN, `top ${top} h ${height} vh ${vh}: ${JSON.stringify(place)}`)
  }
})

test('the flyout is placed from the DOM: the runtime reads the hovered item\'s rect + the rail\'s edge, listens for resize, and the shell takes top / maxHeight (not a fixed top of 0)', () => {
  const src = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(src, /querySelector\(`\[data-hm-rail-item="\$\{panel\}"\]`\)/)
  assert.match(src, /railFlyoutPlacement\(\{ \.\.\.readAnchor\(panel\)/)
  assert.match(src, /win\.addEventListener\('resize', onResize\)[^]*?win\.removeEventListener\('resize', onResize\)/)
  assert.ok(!/top: rect\?\.top \?\? 0/.test(src), 'the old top-of-the-rail placement is gone')
  // the hovered item and the rail both carry the attributes the runtime queries
  const html = renderToStaticMarkup(h(views.RailNav, railProps()))
  assert.match(html, /data-hm-rail-item="chat"/); assert.match(html, /data-hm-rail=""/)
})

test('sidebar toggle rule matrix: ours is drawn ONLY while the host column is collapsed; expanded, the host\'s own toggle is the single one; keyboard / aria kept', () => {
  const matrix = [
    // [expanded, available, visible, disabled]
    [true, true, false, false],
    [true, false, false, true],
    [false, true, true, false],
    [false, false, true, true],
  ]
  for (const [expanded, available, visible, disabled] of matrix) {
    const toggle = railToggleModel({ expanded, available })
    assert.equal(toggle.visible, visible, `expanded ${expanded} / available ${available}`)
    assert.equal(toggle.disabled, disabled)
    const html = renderToStaticMarkup(h(views.RailNav, railProps({ toggle })))
    assert.equal(html.includes('data-testid="shell-sidebar-toggle"'), visible)
    assert.equal((html.match(/data-testid="shell-sidebar-toggle"/g) ?? []).length, visible ? 1 : 0, 'never two')
    assert.equal(html.includes('data-hm-rail-toggle-spacer'), !visible, 'hidden: an empty spacer keeps the items in place')
    if (visible) {
      assert.match(html, /<button type="button"/)
      assert.match(html, /aria-label="Open the sidebar"/)
      assert.match(html, /aria-expanded="false"/)
      assert.equal(/aria-disabled="true"/.test(html), disabled)
    }
    assert.equal((html.match(/h-\[44px\] w-full/g) ?? []).length, 7, 'the row is always there: six items + the toggle or its spacer')
  }
  assert.equal(railToggleModel({ expanded: undefined, available: true }).visible, true, 'an unknown column state is "not expanded": ours stays reachable')
  // through the real wrapper: the host\'s collapsed / expanded prop decides
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop } })
  const Wrapper = createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc }).makeWrapper(Original)
  assert.equal(renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false })).includes('shell-sidebar-toggle'), false)
  assert.equal((renderToStaticMarkup(h(Wrapper, { collapsed: true, width: 56, drawer: false })).match(/shell-sidebar-toggle/g) ?? []).length, 1)
  // the click still drives the host: find the real button in the element tree and press it
  let toggled = 0
  const findButton = node => (node === null || typeof node !== 'object' ? null : (node.props?.['data-testid'] === 'shell-sidebar-toggle' ? node : [].concat(node.props?.children ?? []).map(findButton).find(Boolean) ?? null))
  const collapsedView = h(views.RailNav, railProps({ toggle: railToggleModel({ expanded: false, available: true }), onToggle: () => { toggled += 1 } }))
  const rendered = views.RailNav(collapsedView.props)
  const button = findButton(rendered)
  assert.ok(button, 'the collapsed rail has the toggle button')
  button.props.onClick()
  assert.equal(toggled, 1)
  const blocked = findButton(views.RailNav(railProps({ toggle: railToggleModel({ expanded: false, available: false }), onToggle: () => { toggled += 1 } })))
  blocked.props.onClick()
  assert.equal(toggled, 1, 'no host toggle: the click does nothing')
})

test('phone bar parity with ShellBottomBar: fixed, 56px + safe-area, six items, 44px targets, labels, badges, active state; hidden at >= 768px; the host drawer is untouched', () => {
  const html = renderToStaticMarkup(h(views.RailBottomBar, { items: railProps().items, theme: 'light', onItemClick: noop }))
  assert.match(html, /<nav aria-label="HeyMogul" data-testid="shell-bottom-bar" data-hm-bottom-bar="" style="padding-bottom:env\(safe-area-inset-bottom, 0px\);z-index:40" class="fixed inset-x-0 bottom-0 /)
  assert.match(html, /class="flex h-14 items-center justify-around px-0" style="height:56px"/, 'the website\'s h-14 row')
  assert.match(html, /bottom-0 border-t border-slate-200 bg-white md:hidden/, 'CSS guard too: md:hidden is the website\'s lg:hidden at our 768px')
  assert.equal((html.match(/data-hm-bottom-item="/g) ?? []).length, 6)
  assert.deepEqual([...html.matchAll(/class="w-full whitespace-nowrap text-center">([^<]+)</g)].map(match => match[1]), ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps'], 'six labels, in the rail\'s order')
  const anchors = html.match(/<a\b[^>]*>/g)
  assert.equal(anchors.length, 6)
  for (const anchor of anchors) {
    assert.match(anchor, /min-h-\[44px\]/); assert.match(anchor, /min-w-0 flex-1/, 'six equal columns that may shrink, so "Processes" truncates instead of pushing the row wide')
    assert.match(anchor, /flex-col items-center justify-center gap-0\.5 rounded-lg px-0 py-1 text-\[10px\] tracking-tight/)
    assert.match(anchor, /href="#hm:\/w\//); assert.match(anchor, /title="/); assert.match(anchor, /aria-label="/)
  }
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1, 'exactly one active item')
  assert.match(html, /aria-current="page"[^>]*data-testid="shell-bottom-inbox"[^>]*font-bold text-indigo-600 dark:text-indigo-400/)
  assert.equal((html.match(/font-medium text-slate-500 dark:text-slate-400/g) ?? []).length, 5)
  assert.equal((html.match(/data-hm-badge="/g) ?? []).length, 2)
  assert.match(html, /absolute right-0\.5 top-0 flex h-3\.5 min-w-\[15px\] items-center justify-center rounded-full bg-rose-600 px-1 text-\[9px\] font-bold text-white/, 'the website\'s badge')
  assert.match(html, /aria-hidden="true" data-hm-badge/, 'the count is in the item\'s aria-label, not read twice')
  // visibility rule
  assert.equal(RAIL_BAR_HEIGHT, 56)
  for (const [drawer, width, shown] of [[true, 390, true], [true, 767, true], [true, 768, false], [true, 1440, false], [false, 390, false], [false, 1440, false], [true, undefined, true], [true, NaN, true], [undefined, 390, false]]) {
    assert.equal(railBarVisible({ drawer, width }), shown, `drawer ${drawer} width ${width}`)
  }
})

test('phone bar through the wrapper: only on a phone (drawer AND < 768px); on a wide viewport nothing is portalled and the CSS var is not set; the host drawer component is rendered untouched', () => {
  const seen = []
  const Probe = props => { seen.push(props); return h('aside', { 'data-original': '' }, 'host sidebar') }
  const make = width => {
    const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width })
    return createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, badges: railBadges() }).makeWrapper(Probe)
  }
  const phone = renderToStaticMarkup(h(make(390), { collapsed: false, width: 280, drawer: true, marker: 'kept' }))
  assert.match(phone, /data-hm-bottom-bar/); assert.ok(phone.includes('data-original')); assert.ok(!phone.includes('data-hm-rail=""'))
  assert.deepEqual([seen.at(-1).marker, seen.at(-1).width, seen.at(-1).drawer], ['kept', 280, true], 'the drawer gets the host\'s props unchanged (no width reduction)')
  for (const width of [768, 1024, 1440]) {
    seen.length = 0
    const wide = renderToStaticMarkup(h(make(width), { collapsed: false, width: 280, drawer: true }))
    assert.ok(!wide.includes('data-hm-bottom-bar'), `${width}px: no bottom bar`)
    assert.ok(wide.includes('data-original'), 'the host drawer is still rendered')
    assert.equal(seen.at(-1).width, 280)
  }
  const desktop = renderToStaticMarkup(h(make(1440), { collapsed: false, width: 280, drawer: false }))
  assert.ok(!desktop.includes('data-hm-bottom-bar') && desktop.includes('data-hm-rail=""'))
  const src = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(src, /setProperty\(RAIL_BAR_VAR, `calc\(\$\{RAIL_BAR_HEIGHT\}px \+ env\(safe-area-inset-bottom, 0px\)\)`\)/, 'our pages pad by the bar PLUS the inset')
  assert.match(src, /\}, \[showBar\]\)/, 'the var follows the bar, not the drawer flag')
})

/* ── 5. the Wrapper (host-facing) with fakes ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
function fakeEnv({ layout, hash = '#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox', width = 390 } = {}) {
  const style = new Map()
  const doc = { body: {}, documentElement: { style: { setProperty: (k, v) => style.set(k, v), removeProperty: k => style.delete(k) } }, querySelector: () => null, addEventListener: noop, removeEventListener: noop }
  const win = { innerWidth: width, innerHeight: 844, location: { hash }, document: doc, addEventListener: noop, removeEventListener: noop, setInterval: () => 1, clearInterval: noop, setTimeout: () => 1, clearTimeout: noop, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' }) }
  const services = { layout }
  const bridge = { get: name => services[name], subscribe: () => () => {}, version: () => 0 }
  const ReactDOM = { createPortal: node => h('div', { 'data-portal': '' }, node) }
  return { doc, win, bridge, ReactDOM, style, services }
}

test('the wrapper renders [rail] + [the ORIGINAL component with the same props, 64px narrower]; collapsed it is the rail only; as a drawer it is the original plus the phone bar', () => {
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop } })
  const runtime = createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, badges: railBadges() })
  const seen = []
  const Probe = props => { seen.push(props); return h('aside', { 'data-original': '' }, 'host sidebar') }
  const Wrapper = runtime.makeWrapper(Probe)
  const expanded = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false, marker: 'kept' }))
  assert.match(expanded, /data-hm-sidebar-wrap/)
  assert.match(expanded, /data-hm-rail=""/)
  assert.match(expanded, /data-original/)
  assert.ok(expanded.indexOf('data-hm-rail=""') < expanded.indexOf('data-original'), 'the rail is FAR LEFT, the host sidebar to its right')
  assert.deepEqual([seen[0].width, seen[0].marker, seen[0].collapsed, seen[0].drawer], [216, 'kept', false, false], 'same props, only the width reduced by the rail')
  assert.ok(!expanded.includes('shell-sidebar-toggle'), 'expanded: ONE toggle on screen, the host\'s own; ours is not drawn')
  assert.match(expanded, /aria-current="page"[^>]*data-testid="global-rail-inbox"/, 'the active item comes from the #hm: route')
  seen.length = 0
  const collapsed = renderToStaticMarkup(h(Wrapper, { collapsed: true, width: 56, drawer: false }))
  assert.match(collapsed, /data-hm-rail=""/)
  assert.ok(!collapsed.includes('data-original'), 'collapsed: only the rail (the host\'s own toggle is the rail\'s top button)')
  assert.match(collapsed, /aria-label="Open the sidebar"/, 'collapsed: ours is the way back in')
  const drawer = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: true }))
  assert.ok(drawer.includes('data-original') && !drawer.includes('data-hm-rail=""'), 'phone: the host drawer untouched, no left rail')
  assert.match(drawer, /data-hm-bottom-bar/)
  assert.equal(seen.at(-1).drawer, true)
  const unwired = fakeEnv({ layout: undefined })
  const dead = createRailRuntime({ hostReact: React, ReactDOM: unwired.ReactDOM, bridge: unwired.bridge, win: unwired.win, doc: unwired.doc })
  assert.match(renderToStaticMarkup(h(dead.makeWrapper(Probe), { collapsed: true, width: 56 })), /aria-disabled="true"/, 'no host toggle: the rail button says so instead of doing nothing')
})

test('runtime: start swaps the sidebar, the status says so, dispose restores; an impossible host reports once and flips active() so the pages stop saying "use the rail"', () => {
  const env = fakeEnv({ layout: { toggleSidebar: noop } })
  const entry = entryOf()
  const warnings = []
  const runtime = createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, warn: m => warnings.push(m) })
  let changes = 0
  runtime.subscribe(() => { changes += 1 })
  assert.equal(runtime.active(), true)
  const stop = runtime.start({ slots: slotsOf([entry]) })
  assert.equal(runtime.status(), 'installed')
  assert.equal(entry.component.displayName, 'HmRailSidebar')
  stop()
  assert.equal(entry.component, Original)
  assert.equal(runtime.active(), false, 'disposed')
  assert.ok(changes > 0)
  const frozen = Object.freeze(entryOf())
  const reasons = []
  const fallback = createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, warn: m => warnings.push(m) })
  fallback.start({ slots: slotsOf([frozen]), onUnavailable: reason => reasons.push(reason) })
  assert.equal(fallback.active(), false)
  assert.equal(reasons.length, 1)
  assert.deepEqual(warnings, ['[dsh-studio] rail mode unavailable: the sidebar entry is frozen or read-only'])
})

/* ── 6. structure of the registrations ───────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const main = readFileSync(new URL('../web/src/main.jsx', import.meta.url), 'utf8')
const railBranch = main.slice(main.indexOf('/* RAIL composition (the ONLY layout'), main.indexOf("// Bridge to the host's own navigation"))

test('main.jsx: the rail branch registers only `main` keys and the sidebar swap, never sidebar.panellist rows for the six, and never a NEW registration in a single-occupant seat', () => {
  assert.ok(railBranch.length > 500, 'the rail section exists and is unconditional (no mode branch around it)')
  assert.ok(main.indexOf('registerNativeRows = () =>') < main.indexOf('/* RAIL composition (the ONLY layout'), 'the fallback helper is defined before the rail section')
  assert.match(railBranch, /ctx\.slots\.register\(\{ name: 'main', key: 'studio' \}, railPage\(FALLBACK_PANEL_ID, railControl\)\)/)
  assert.match(railBranch, /for \(const panel of NATIVE_PANELS\) \{[^]*?ctx\.slots\.register\(\{ name: 'main', key: panel\.id \}, Panel\)/)
  assert.match(railBranch, /runtime\.start\(\{ slots: ctx\.slots, onUnavailable: \(\) => \{ brand\.dispose\(\); scopeSeat\.dispose\(\); registerNativeRows\(\) \} \}\)/, 'the fallback also takes the brand and the scope seat away: without the rail the header keeps its own logo and pickers')
  assert.ok(!/sidebar\.panellist/.test(railBranch.replace(/\/\*[^]*?\*\//g, '')), 'no host rows in the rail branch (code, not comments)')
  for (const seat of ['sidebar', 'conversation.session.header.corner', 'rightbar', 'shell.leading', 'sidebar.workspaces', 'sidebar.brand.mark', 'sidebar.brand', 'sidebar.settings', 'shell.bottom', 'shell.overlay']) {
    assert.ok(!new RegExp(`register\\(\\s*\\{\\s*name:\\s*'${seat.replace(/\./g, '\\.')}'`).test(main), `no registration into ${seat}, anywhere in main.jsx`)
  }
  assert.equal([...main.matchAll(/name: 'sidebar\.panellist'/g)].length, 1, 'the rail FALLBACK helper is the ONLY host-row registration (session rows, native rows and the reference row are gone)')
  assert.match(main, /const registerNativeRows = \(\) => \{[^]*?name: 'sidebar\.panellist'[^]*?\n        \}/, 'the only panellist registration the rail can reach is the labelled fallback')
  assert.match(main, /if \(typeof window !== 'undefined' && String\(window\.location\.hash\)\.startsWith\(HASH_PREFIX\)\)[^]*?attempts >= 25\) clearInterval\(timer\)/, 'a deep link selects its panel, bounded')
  assert.equal([...main.matchAll(/setInterval\(/g)].length, 1, 'one deep-link selection, not one per (removed) mode')
})

test('the native, session and reference branches are GONE (D22): no mode switch, no nativeBridge / StudioBridge, no session imports; the native ROWS survive only as the labelled fallback', () => {
  assert.ok(!/navMode|hmIsRailMode|hmIsSessionMode|HM_SESSION|nativeBridge|StudioBridge|resolveNavMode/.test(main))
  assert.ok(!/from '\.\/studio\/hm\/session-/.test(main), 'rollup never had to drop them: nothing imports the session modules')
  assert.match(main, /const registerNativeRows = \(\) => \{\s*const badges = railBadges\(\)\s*for \(const panel of NATIVE_PANELS\) \{\s*const Icon = createNativeIcon\(h, panel, badges\[panel\.rail\] \?\? 0\)/)
  assert.match(main, /const railPage = \(panelId, rail\) => createBridge\(studio, hostReact, \{ pageProps: \{ loginGate: ShadcnLoginGate, ui: uiKit, nativePanel: panelId, rail, railLeftPanel: RailPinnedPanel \} \}\)/, 'every page, rail or fallback, is the same bridge told its panel and the rail control')
})

test('the page and the shell: the page passes railMode (the shell has no rail of its own and no composition prop), says "Use the rail on the left", and pads the phone bar on OUR pages only', () => {
  const page = readFileSync(new URL('../client.src.js', import.meta.url), 'utf8')
  assert.ok(!/composition:/.test(page))
  assert.match(page, /railMode: railOn/)
  assert.match(page, /props\?\.rail\?\.subscribe/)
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.match(shell, /Use the rail on the left to move between Command, Chat, Projects, Processes, Team and Apps/)
  assert.match(shell, /paddingBottom: railMode === true \? 'var\(--hm-rail-bottom-bar, 0px\)' : undefined/)
  assert.match(readFileSync(new URL('../web/src/studio/hm/rail-mode.js', import.meta.url), 'utf8'), /RAIL_BAR_VAR = '--hm-rail-bottom-bar'/)
})


/* ══ 7. the rail's `More` entry and its menu (the DSH host's own More menu) ════════════════════════════════════════════════════════════════════════════ */

const READY = { available: true, reason: '' }
const GONE = reason => ({ available: false, reason })
const moreOf = (over = {}) => railMoreModel({ plugins: READY, automation: READY, browse: READY, create: READY, ...over })
const ids = model => model.rows.map(row => row.id)

test('More model: ALWAYS Plugins (with the host More menu\'s two actions as its submenu) and Automation tasks, because the host\'s own rows are hidden in rail composition', () => {
  const model = moreOf()
  assert.deepEqual(model.rows.map(row => row.label), ['Plugins', 'Automation tasks'])
  assert.deepEqual(ids(model), ['plugins', 'automation-tasks'])
  assert.deepEqual(model.rows[0].submenu.rows.map(row => row.label), ['Browse other plugins', 'Create your plugin'])
  assert.deepEqual(model.rows[0].submenu.rows.map(row => row.id), ['browse-plugins', 'create-plugin'])
  assert.equal(model.rows[0].submenu.label, 'Plugins')
  assert.equal(model.rows[1].submenu, null, 'Automation tasks has no submenu')
  assert.ok(railMoreAllRows(model).every(row => row.disabled === false && row.reason === ''))
  assert.deepEqual(railMoreAllRows(model).map(row => row.id), ['plugins', 'browse-plugins', 'create-plugin', 'automation-tasks'], 'reading order: a row, then its submenu')
  assert.equal(model.label, 'More')
})

test('More model: the host sidebar state no longer changes the menu (nothing to deduplicate: the host rows are hidden, or the menu keeps listing them when they could not be)', () => {
  assert.deepEqual(railMoreModel({ hostSidebarVisible: true, plugins: READY, automation: READY, browse: READY, create: READY }), railMoreModel({ hostSidebarVisible: false, plugins: READY, automation: READY, browse: READY, create: READY }))
  assert.deepEqual(ids(railMoreModel({})), ['plugins', 'automation-tasks'], 'no availability at all: every row is there, all disabled with a reason')
  assert.ok(railMoreAllRows(railMoreModel({})).every(row => row.disabled === true && row.reason.length > 5))
})

test('More model: an unavailable service DISABLES its row and says why; a disabled row cannot be picked; the others still work (a disabled Plugins row still opens its submenu)', () => {
  const reason = 'The host service "pluginNavigation" is not available in this runtime, so this cannot be opened from here. Use the host sidebar.'
  const model = moreOf({ plugins: GONE(reason), browse: GONE(reason), create: GONE('') })
  const byId = Object.fromEntries(railMoreAllRows(model).map(row => [row.id, row]))
  for (const id of ['plugins', 'browse-plugins']) { assert.equal(byId[id].disabled, true); assert.equal(byId[id].reason, reason, id) }
  assert.equal(byId['create-plugin'].disabled, true)
  assert.ok(byId['create-plugin'].reason.length > 10, 'a missing reason is replaced by a sentence, never left empty')
  assert.equal(byId['automation-tasks'].disabled, false)
  assert.notEqual(byId.plugins.submenu, null, 'the submenu is still there: its rows say why themselves')
  assert.equal(railMorePick(model, 'plugins'), null)
  assert.equal(railMorePick(model, 'browse-plugins'), null, 'submenu rows are picked through the same rule')
  assert.equal(railMorePick(model, 'create-plugin'), null)
  assert.equal(railMorePick(model, 'automation-tasks').id, 'automation-tasks')
  assert.equal(railMorePick(moreOf(), 'create-plugin').id, 'create-plugin')
  assert.equal(railMorePick(model, 'nope'), null)
  assert.equal(railMorePick(null, 'plugins'), null)
})

test('More: the bridged rows map to REAL inventory entries (plugins-installed -> pluginNavigation.openList, automation-tasks -> layout.selectPanel("schedules")); Create is runtime-only', () => {
  assert.deepEqual({ ...RAIL_MORE_ENTRIES }, { plugins: 'plugins-installed', 'automation-tasks': 'automation-tasks', 'browse-plugins': 'plugins-installed', 'create-plugin': null })
  assert.deepEqual([entryById('plugins-installed').bridge.service, entryById('plugins-installed').bridge.method], ['pluginNavigation', 'openList'])
  assert.deepEqual(entryById('automation-tasks').bridge, { service: 'layout', method: 'selectPanel', args: ['schedules'] })
  for (const id of ['plugins-installed', 'automation-tasks']) assert.equal(entryById(id).status, 'bridged')
  assert.ok(RAIL_SERVICES.includes('pluginNavigation') && RAIL_SERVICES.includes('uiWorkspace') && RAIL_SERVICES.includes('layout'), 'the rail bridge is wired to the three services the rows need')
  // "Create your plugin" is NOT an inventory entry: the audited inventory is bridged host NAVIGATION with fixed arguments (see rail-runtime.js runMoreRow)
  assert.equal(entryById('create-plugin'), undefined)
  assert.equal(railCreateAvailability({ startSession() {} }).available, true)
  assert.equal(railCreateAvailability({}).available, false)
  assert.match(railCreateAvailability(undefined).reason, /"uiWorkspace" is not available in this runtime/)
})

const hostRoot = (() => {
  const npx = new URL('file://' + (process.env.HOME ?? '') + '/.npm/_npx/')
  try {
    for (const name of readdirSync(npx)) { const dir = new URL(`${name}/node_modules/@deepseek-ai/`, npx); if (existsSync(new URL('dsh-client-ui-entry-customization/src/client/index.ts', dir))) return dir }
  } catch { /* no host install */ }
  return undefined
})()

test('Create your plugin runs EXACTLY what the host\'s own row runs (evidence read from the installed host sources when present)', { skip: hostRoot === undefined ? 'no installed DSH host found (this is NOT a pass)' : false }, () => {
  const source = readFileSync(new URL('dsh-client-ui-entry-customization/src/client/index.ts', hostRoot), 'utf8')
  assert.ok(source.includes("ctx.uiWorkspace.startSession(undefined, {"), 'the call')
  assert.ok(source.includes(`agentPreset: '${RAIL_CREATE_PLUGIN.agentPreset}'`), 'the Creator preset id')
  assert.ok(source.includes("whenDraftExists: 'append'") && RAIL_CREATE_PLUGIN.whenDraftExists === 'append')
  assert.ok(source.includes("ctx.get('pluginNavigation')?.openList()"), 'browse = pluginNavigation.openList()')
  const locales = readFileSync(new URL('dsh-client-ui-entry-customization/src/client/locales.ts', hostRoot), 'utf8')
  assert.ok(locales.includes(`'createPrompt.sidebar': '${RAIL_CREATE_PLUGIN.prompt}'`), 'the English prompt of the sidebar region')
  assert.ok(locales.includes("install: 'Browse other plugins'") && locales.includes("create: 'Create your plugin'"), 'the two labels')
  const navigation = readFileSync(new URL('dsh-client-ui-workspace/src/client/navigation.ts', hostRoot), 'utf8')
  assert.match(navigation, /startSession\(workspaceId\?: WorkspaceId, options\?: StartSessionOptions\): void/)
  assert.deepEqual({ ...RAIL_CREATE_PLUGIN }, { agentPreset: 'cordis', prompt: 'Create a DSH plugin with a left sidebar entry.', whenDraftExists: 'append' })
})

test('More entry: a CONTROL (aria-haspopup="menu", aria-expanded, never aria-current), the website\'s `•••` with the label "More"', () => {
  assert.deepEqual(railMoreEntry({ open: false }), { id: 'more', rail: 'more', label: 'More', ariaLabel: 'More', iconKey: 'MoreHorizontal', haspopup: 'menu', expanded: false, active: false })
  assert.equal(railMoreEntry({ open: true }).expanded, true)
  assert.equal(railMoreEntry().expanded, false)
})

test('More menu keyboard model: arrows wrap, Home / End, Enter / Space activate the FOCUSED row only; ArrowRight opens the submenu, ArrowLeft closes it; Escape closes the submenu FIRST, then the menu; Tab closes', () => {
  const at = (key, index, count = 4, extra = {}) => railMoreKeyAction(key, { index, count, ...extra })
  assert.deepEqual(at('ArrowDown', 0), { type: 'focus', index: 1 })
  assert.deepEqual(at('ArrowDown', 3), { type: 'focus', index: 0 }, 'wraps')
  assert.deepEqual(at('ArrowUp', 0), { type: 'focus', index: 3 }, 'wraps')
  assert.deepEqual(at('ArrowDown', -1), { type: 'focus', index: 0 }, 'nothing focused yet: Down -> first')
  assert.deepEqual(at('ArrowUp', -1), { type: 'focus', index: 3 }, 'nothing focused yet: Up -> last')
  assert.deepEqual(at('Home', 2), { type: 'focus', index: 0 })
  assert.deepEqual(at('End', 0), { type: 'focus', index: 3 })
  assert.deepEqual(at('Enter', 2), { type: 'activate', index: 2 })
  assert.deepEqual(at(' ', 1), { type: 'activate', index: 1 })
  assert.equal(at('Enter', -1), null, 'Enter with no focused row activates nothing')
  // submenu
  assert.deepEqual(at('ArrowRight', 0, 2, { hasSubmenu: true }), { type: 'openSub' }, 'ArrowRight on Plugins opens the submenu (and focuses its first row)')
  assert.equal(at('ArrowRight', 1, 2, { hasSubmenu: false }), null, 'a row without a submenu: nothing')
  assert.equal(at('ArrowRight', 0, 2, { hasSubmenu: true, isSub: true }), null, 'inside the submenu: nothing')
  assert.deepEqual(at('ArrowLeft', 0, 2, { isSub: true }), { type: 'closeSub', focusParent: true }, 'ArrowLeft closes it and puts focus on Plugins')
  assert.equal(at('ArrowLeft', 0, 2), null, 'ArrowLeft in the top menu does nothing')
  assert.deepEqual(at('ArrowDown', 1, 2, { isSub: true }), { type: 'focus', index: 0 }, 'the submenu wraps within itself')
  // Escape: submenu first, menu second
  assert.deepEqual(at('Escape', 0, 2, { isSub: true, submenuOpen: true }), { type: 'closeSub', focusParent: true }, 'first Escape, focus was inside the submenu: submenu closes, focus to Plugins')
  assert.deepEqual(at('Escape', 0, 2, { submenuOpen: true }), { type: 'closeSub', focusParent: false }, 'first Escape with the submenu open by hover: it closes, focus stays')
  assert.deepEqual(at('Escape', 2, 4), { type: 'close', restoreFocus: true }, 'second Escape: the menu, focus back on the trigger')
  assert.deepEqual(at('Tab', 2), { type: 'close', restoreFocus: true })
  assert.deepEqual(at('Tab', 2, 4, { isSub: true, submenuOpen: true }), { type: 'close', restoreFocus: true }, 'Tab closes the whole menu')
  assert.deepEqual(railMoreKeyAction('Escape', { index: -1, count: 0 }), { type: 'close', restoreFocus: true }, 'Escape needs no rows')
  assert.equal(at('a', 1), null)
  assert.equal(railMoreKeyAction('ArrowDown', { index: 0, count: 0 }), null)
  assert.equal(railMoreOpenedByKeyboard({ detail: 0 }), true, 'a keyboard activation focuses the first row')
  assert.equal(railMoreOpenedByKeyboard({ detail: 1 }), false, 'a mouse click leaves focus on the trigger')
})

test('More menu close rules: Escape, Tab, a press OUTSIDE the menu and the trigger, a route change; NOT a press inside the menu and NOT the trigger itself (it toggles)', () => {
  assert.equal(railMoreClosesOn({ kind: 'key', key: 'Escape' }), true)
  assert.equal(railMoreClosesOn({ kind: 'key', key: 'Tab' }), true)
  assert.equal(railMoreClosesOn({ kind: 'key', key: 'ArrowDown' }), false)
  assert.equal(railMoreClosesOn({ kind: 'key', key: 'Enter' }), false)
  assert.equal(railMoreClosesOn({ kind: 'pointer', insideMenu: false, onTrigger: false }), true)
  assert.equal(railMoreClosesOn({ kind: 'pointer', insideMenu: true }), false)
  assert.equal(railMoreClosesOn({ kind: 'pointer', onTrigger: true }), false, 'closing here too would reopen it on the same click')
  assert.equal(railMoreClosesOn({ kind: 'route' }), true)
  assert.equal(railMoreClosesOn({ kind: 'other' }), false)
})

test('More menu placement: beside the rail (the flyout rule + the website\'s 8px `ml-2`), flipped and clamped inside the viewport; above the bar on a phone', () => {
  const place = railMorePlacement({ kind: 'rail', anchor: { top: 350, bottom: 394 }, railRight: 64, height: 160, viewport: { height: 900 } })
  assert.deepEqual([place.kind, place.left, place.top, place.flipped], ['rail', 72, 350, false])
  const low = railMorePlacement({ kind: 'rail', anchor: { top: 840, bottom: 884 }, railRight: 64, height: 200, viewport: { height: 900 } })
  assert.equal(low.flipped, true); assert.ok(low.top + 200 <= 900 - 8)
  assert.deepEqual(railMorePlacement({ kind: 'bar' }), { kind: 'bar', right: 8, bottomOffset: 8 })
})

test('Rail renders the More entry LAST: 44px, MoreHorizontal + "More" (10px), aria-haspopup="menu", aria-expanded, slate (not indigo) when open, never aria-current, in the arrow-key walk', () => {
  const more = open => ({ entry: railMoreEntry({ open }), onToggle: noop })
  const closed = renderToStaticMarkup(h(views.RailNav, railProps({ more: more(false) })))
  assert.equal((closed.match(/data-hm-rail-item="/g) ?? []).length, 7, 'six destinations + More (the arrow keys walk all seven)')
  assert.equal((closed.match(/h-\[44px\] w-full/g) ?? []).length, 8, 'six items, the toggle spacer and More')
  const button = closed.match(/<button\b[^>]*data-testid="global-rail-overflow"[^>]*>[^]*?<\/button>/)[0]
  assert.match(button, /aria-label="More"/); assert.match(button, /aria-haspopup="menu"/); assert.match(button, /aria-expanded="false"/)
  assert.match(button, /data-hm-rail-item="more"/); assert.match(button, /type="button"/); assert.match(button, /rounded-xl/); assert.match(button, /focus-visible:ring-2/)
  assert.ok(!button.includes('aria-current'), 'a control, never the current page')
  assert.match(button, /text-\[10px\] font-semibold leading-tight">More</)
  assert.match(button, /<circle[^>]*cx="12"/, 'the lucide ellipsis')
  assert.ok(closed.lastIndexOf('global-rail-overflow') > closed.lastIndexOf('global-rail-apps'), 'More comes after the destinations')
  const open = renderToStaticMarkup(h(views.RailNav, railProps({ more: more(true) })))
  const openButton = open.match(/<button\b[^>]*data-testid="global-rail-overflow"[^>]*>/)[0]
  assert.match(openButton, /aria-expanded="true"/); assert.match(openButton, /aria-controls="hm-rail-more-menu"/)
  assert.match(openButton, /bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100/, 'the website\'s softer slate highlight')
  assert.ok(!openButton.includes('bg-indigo-600'))
  assert.ok(!renderToStaticMarkup(h(views.RailNav, railProps())).includes('global-rail-overflow'), 'no `more` prop, no entry (the fallback paths stay as they were)')
})

test('Phone bar: SEVEN items (six destinations + the website\'s More toggle), More is a 44px button with aria-haspopup="menu" / aria-expanded', () => {
  const html = renderToStaticMarkup(h(views.RailBottomBar, { items: railProps().items, theme: 'light', onItemClick: noop, more: { entry: railMoreEntry({ open: false }), onToggle: noop } }))
  assert.equal((html.match(/data-hm-bottom-item="/g) ?? []).length, 7)
  assert.equal((html.match(/min-h-\[44px\]/g) ?? []).length, 7)
  assert.deepEqual([...html.matchAll(/class="w-full whitespace-nowrap text-center">([^<]+)</g)].map(match => match[1]), ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps', 'More'])
  const button = html.match(/<button\b[^>]*>/)[0]
  assert.match(button, /data-testid="shell-bottom-more-toggle"/); assert.match(button, /aria-haspopup="menu"/); assert.match(button, /aria-expanded="false"/); assert.match(button, /aria-label="More"/)
  assert.match(button, /min-w-0 flex-1 flex-col items-center justify-center gap-0\.5 rounded-lg/, 'seven equal columns')
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1, 'More is not the current page')
  const open = renderToStaticMarkup(h(views.RailBottomBar, { items: railProps().items, theme: 'light', onItemClick: noop, more: { entry: railMoreEntry({ open: true }), onToggle: noop } }))
  assert.match(open.match(/<button\b[^>]*>/)[0], /aria-expanded="true"/)
  assert.match(open, /font-bold text-indigo-600 dark:text-indigo-400/)
})

test('More menu renders as the website popover: role=menu, 44px role=menuitem rows, Plugins with aria-haspopup / aria-expanded and a chevron, a dark partner for every colour, a disabled row says WHY as text and stays focusable', () => {
  const reason = 'The host service "pluginNavigation" is not available in this runtime, so this cannot be opened from here. Use the host sidebar.'
  const model = moreOf({ browse: GONE(reason) })
  const placement = railMorePlacement({ kind: 'rail', anchor: { top: 350, bottom: 394 }, height: 200, viewport: { height: 900 } })
  const closed = renderToStaticMarkup(h(views.RailMoreMenu, { model, theme: 'dark', placement, onPick: noop }))
  assert.match(closed, /^<div data-dsh-studio="" data-hm-host-scope="rail" data-theme="dark" data-hm-rail-root="more" style="display:contents">/)
  assert.match(closed, /<div id="hm-rail-more-menu" role="menu" tabindex="-1" aria-label="More" data-testid="global-rail-overflow-panel" data-hm-more-menu="rail" style="left:72px;top:350px;z-index:60;max-height:\d+px" class="fixed w-64 /)
  assert.match(closed, /rounded-2xl border border-slate-200 bg-white p-2 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100/)
  assert.deepEqual([...closed.matchAll(/data-hm-more-row="([^"]+)"/g)].map(match => match[1]), ['plugins', 'automation-tasks'], 'closed: only the two top rows')
  assert.ok(!closed.includes('hm-rail-more-submenu"') && !closed.includes('data-testid="global-rail-overflow-submenu"'), 'no submenu until it is opened')
  const plugins = closed.match(/<button\b[^>]*data-hm-more-row="plugins"[^>]*>/)[0]
  assert.match(plugins, /aria-haspopup="menu"/); assert.match(plugins, /aria-expanded="false"/); assert.ok(!plugins.includes('aria-controls'), 'nothing to control while closed')
  assert.match(closed, /<button[^>]*aria-hidden="true"[^>]*data-hm-more-chevron="plugins"[^>]*class="[^"]*h-\[44px\] w-\[44px\]/, 'the chevron is a 44px mouse affordance, out of the tab order and the tree')
  assert.ok(!closed.match(/<button\b[^>]*data-hm-more-row="automation-tasks"[^>]*>/)[0].includes('aria-haspopup'))
  // open (desktop): a second role=menu BESIDE the first, aria-expanded on the parent
  const open = renderToStaticMarkup(h(views.RailMoreMenu, { model, theme: 'dark', placement, subPlacement: { left: 332, top: 340 }, submenu: true, onPick: noop }))
  assert.match(open.match(/<button\b[^>]*data-hm-more-row="plugins"[^>]*>/)[0], /aria-expanded="true"[^>]*aria-controls="hm-rail-more-submenu"|aria-controls="hm-rail-more-submenu"[^>]*aria-expanded="true"/)
  assert.match(open, /<div id="hm-rail-more-submenu" role="menu" tabindex="-1" aria-label="Plugins" data-testid="global-rail-overflow-submenu" data-hm-more-menu="sub" style="left:332px;top:340px;z-index:61" class="fixed w-64 /)
  assert.deepEqual([...open.matchAll(/data-hm-more-row="([^"]+)"/g)].map(match => match[1]), ['plugins', 'automation-tasks', 'browse-plugins', 'create-plugin'], 'the submenu is a sibling after the menu, so its rows are not inside the menu\'s scroll clip')
  assert.ok(open.indexOf('data-hm-more-menu="sub"') > open.lastIndexOf('data-hm-more-row="automation-tasks"'))
  assert.deepEqual([...open.matchAll(/data-hm-more-row="[^"]+" data-hm-more-level="([^"]+)"/g)].map(match => match[1]), ['menu', 'menu', 'sub', 'sub'])
  assert.equal((open.match(/role="menuitem"/g) ?? []).length, 4)
  assert.equal((open.match(/min-h-\[44px\]/g) ?? []).length, 4, 'every row is a 44px target')
  assert.equal((open.match(/tabindex="-1"/g) ?? []).length, 7, 'menu + submenu + four rows + the chevron: reached by arrows, not by Tab')
  const browse = open.match(/<button\b[^>]*data-hm-more-row="browse-plugins"[^>]*>/)[0]
  assert.match(browse, /aria-disabled="true"/); assert.match(browse, /cursor-not-allowed/); assert.ok(!browse.includes(' disabled'), 'not the disabled attribute: it stays reachable for a screen reader')
  assert.ok(open.includes(`Unavailable: ${reason.replace(/"/g, '&quot;')}`), 'the reason is visible text')
  assert.equal((open.match(/data-hm-more-reason=/g) ?? []).length, 1, 'only the disabled row has one')
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(open))
  for (const [lit, dark] of [['border-slate-200', 'dark:border-slate-700'], ['bg-white', 'dark:bg-slate-900'], ['text-slate-900', 'dark:text-slate-100'], ['hover:bg-slate-50', 'dark:hover:bg-slate-800'], ['text-slate-600', 'dark:text-slate-300'], ['text-amber-800', 'dark:text-amber-200'], ['text-slate-500', 'dark:text-slate-400']]) {
    assert.ok(open.includes(lit) && open.includes(dark), `${lit} -> ${dark}`)
  }
  for (const control of open.match(/<button\b[^>]*>/g)) { assert.match(control, /rounded-xl/); assert.match(control, /focus-visible:ring-2/) }
  // the phone: the submenu is an indented group INSIDE the menu (no room beside it)
  const bar = renderToStaticMarkup(h(views.RailMoreMenu, { model: moreOf(), theme: 'light', placement: railMorePlacement({ kind: 'bar' }), submenu: true, onPick: noop, error: 'Boom' }))
  assert.match(bar, /data-hm-more-menu="bar" style="right:8px;bottom:calc\(56px \+ env\(safe-area-inset-bottom, 0px\) \+ 8px\);z-index:60"/)
  assert.match(bar, /<div id="hm-rail-more-submenu" role="menu" aria-label="Plugins" data-hm-more-submenu="inline" class="ml-3 space-y-1 border-l border-slate-100 pl-1 dark:border-slate-800">/)
  assert.ok(!bar.includes('data-hm-more-menu="sub"'), 'no second popover on a phone')
  assert.ok(bar.indexOf('data-hm-more-submenu="inline"') < bar.indexOf('data-hm-more-row="automation-tasks"'), 'the group sits right under its parent, before Automation tasks')
  assert.match(bar, /pl-9/, 'indented rows')
  assert.match(bar.match(/<button[^>]*data-hm-more-chevron[^>]*>[^]*?<\/button>/)[0], /<path d="m6 9 6 6 6-6"/, 'an expanded group shows the down chevron')
  assert.match(bar, /<p role="alert" data-hm-more-error="" class="[^"]*">Boom<\/p>/, 'a failure stays visible inside the menu')
  assert.equal((bar.match(/role="menuitem"/g) ?? []).length, 4)
})

test('More menu in the view: arrows move focus, Enter clicks the focused row, ArrowRight opens the submenu (focus on its first row), ArrowLeft closes it (focus on Plugins), hover / chevron toggle it, a disabled row never calls onPick', () => {
  const picked = []
  const submenuCalls = []
  const model = moreOf({ create: GONE('No uiWorkspace') })
  const tree = views.RailMoreMenu({ model, theme: 'light', onPick: row => picked.push(row.id), onSubmenu: (open, focus) => submenuCalls.push([open, focus]), submenu: false })
  const walk = (node, visit) => { if (node === null || typeof node !== 'object') return; visit(node); for (const child of [].concat(node.props?.children ?? [])) walk(child, visit) }
  const find = (node, test) => { let found = null; walk(node, candidate => { if (found === null && test(candidate)) found = candidate }); return found }
  const menu = find(tree, node => node.props?.role === 'menu')
  let focusedIndex = -1
  const rows = [0, 1].map(index => ({ attrs: index === 0 ? { 'aria-haspopup': 'menu', 'data-hm-more-level': 'menu' } : { 'data-hm-more-level': 'menu' }, getAttribute(name) { return this.attrs[name] ?? null }, click() { rowClicks.push(index) }, focus() { focusedIndex = index } }))
  const rowClicks = []
  const event = (key, target) => ({ key, target: { closest: () => target }, currentTarget: { querySelectorAll: () => rows }, preventDefault() {} })
  menu.props.onKeyDown(event('ArrowDown', null)); assert.equal(focusedIndex, 0)
  menu.props.onKeyDown(event('ArrowDown', rows[0])); assert.equal(focusedIndex, 1)
  menu.props.onKeyDown(event('ArrowDown', rows[1])); assert.equal(focusedIndex, 0, 'wraps')
  menu.props.onKeyDown(event('Enter', rows[1])); assert.deepEqual(rowClicks, [1], 'Enter clicks the focused row')
  menu.props.onKeyDown(event('ArrowRight', rows[1])); assert.deepEqual(submenuCalls, [], 'Automation tasks has no submenu')
  menu.props.onKeyDown(event('ArrowRight', rows[0])); assert.deepEqual(submenuCalls, [[true, 'first']])
  menu.props.onKeyDown(event('Escape', rows[0])); menu.props.onKeyDown(event('Tab', rows[0])); assert.equal(submenuCalls.length, 1, 'Escape and Tab belong to the container\'s document listener, not to the view')
  // inside the OPEN submenu
  const open = views.RailMoreMenu({ model, theme: 'light', onPick: row => picked.push(row.id), onSubmenu: (o, f) => submenuCalls.push([o, f]), submenu: true, subPlacement: { left: 300, top: 300 } })
  const subMenu = find(open, node => node.props?.['data-hm-more-menu'] === 'sub')
  const subRow = { getAttribute: name => (name === 'data-hm-more-level' ? 'sub' : null), click() {}, focus() {} }
  subMenu.props.onKeyDown({ key: 'ArrowLeft', target: { closest: () => subRow }, currentTarget: { querySelectorAll: () => [subRow] }, preventDefault() {} })
  assert.deepEqual(submenuCalls.at(-1), [false, 'parent'])
  // pointer: hover Plugins opens, hover Automation closes, the chevron toggles, rows pick
  const group = find(tree, node => node.props?.['data-hm-more-group'] === 'plugins')
  group.props.onMouseEnter(); assert.deepEqual(submenuCalls.at(-1), [true, ''])
  const chevron = find(tree, node => node.props?.['data-hm-more-chevron'] === 'plugins')
  chevron.props.onClick(); assert.deepEqual(submenuCalls.at(-1), [true, ''], 'closed -> the chevron opens')
  const openChevron = find(open, node => node.props?.['data-hm-more-chevron'] === 'plugins')
  openChevron.props.onClick(); assert.deepEqual(submenuCalls.at(-1), [false, ''], 'open -> the chevron closes')
  const automation = find(open, node => node.props?.['data-hm-more-row'] === 'automation-tasks')
  automation.props.onMouseEnter(); assert.deepEqual(submenuCalls.at(-1), [false, ''], 'moving to another top row closes the submenu')
  const pluginsRow = find(tree, node => node.props?.['data-hm-more-row'] === 'plugins')
  pluginsRow.props.onClick(); assert.deepEqual(picked, ['plugins'], 'the row itself picks (opens the Plugins page)')
  find(tree, node => node.props?.['data-hm-more-row'] === 'automation-tasks').props.onClick(); assert.deepEqual(picked, ['plugins', 'automation-tasks'])
  const create = find(open, node => node.props?.['data-hm-more-row'] === 'create-plugin')
  create.props.onClick(); assert.deepEqual(picked, ['plugins', 'automation-tasks'], 'the disabled submenu row does nothing')
  find(open, node => node.props?.['data-hm-more-row'] === 'browse-plugins').props.onClick(); assert.deepEqual(picked.at(-1), 'browse-plugins')
})

/* ── More through the runtime: what a pick DOES on the host ─────────────────────────────────────────────────────────────────────────────────────────── */
function moreEnv({ services = {}, bridgeOverrides = {}, pluginPanels = null } = {}) {
  const calls = []
  const real = createHostBridge()
  const provided = {
    layout: { selectPanel: (...args) => { calls.push(['layout.selectPanel', ...args]) }, toggleSidebar: noop },
    pluginNavigation: { openList: (...args) => { calls.push(['pluginNavigation.openList', ...args]) }, openBundle: noop },
    uiWorkspace: { startSession: (...args) => { calls.push(['uiWorkspace.startSession', ...args]) } },
    ...services,
  }
  for (const [name, value] of Object.entries(provided)) if (value !== null) real.provide(name, () => value)
  const env = fakeEnv({ layout: provided.layout, width: 1440 })
  const runtime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: env.ReactDOM, bridge: { ...real, ...bridgeOverrides }, win: env.win, doc: env.doc, badges: railBadges(), pluginPanels })
  return { calls, runtime, env, bridge: real }
}

test('More runtime: Browse / Plugins call pluginNavigation.openList(), Automation tasks selects the host "schedules" panel, and the menu closes', () => {
  const { calls, runtime } = moreEnv()
  const model = runtime.more.modelFor(false)
  runtime.more.toggle({ detail: 1 }); assert.equal(runtime.more.state().open, true)
  runtime.more.pick(model, 'browse-plugins'); assert.deepEqual(calls.splice(0), [['pluginNavigation.openList']]); assert.equal(runtime.more.state().open, false, 'a successful pick closes the menu')
  runtime.more.toggle({ detail: 1 }); runtime.more.pick(model, 'plugins'); assert.deepEqual(calls.splice(0), [['pluginNavigation.openList']])
  runtime.more.toggle({ detail: 1 }); runtime.more.pick(model, 'automation-tasks'); assert.deepEqual(calls.splice(0), [['layout.selectPanel', 'schedules']])
})

test('More runtime: Create your plugin calls EXACTLY uiWorkspace.startSession(undefined, { agentPreset: "cordis", prompt, whenDraftExists: "append" }) and never sends anything', () => {
  const { calls, runtime } = moreEnv()
  runtime.more.toggle({ detail: 1 })
  runtime.more.pick(runtime.more.modelFor(true), 'create-plugin')
  assert.deepEqual(calls, [['uiWorkspace.startSession', undefined, { agentPreset: 'cordis', prompt: 'Create a DSH plugin with a left sidebar entry.', whenDraftExists: 'append' }]])
  assert.equal(runtime.more.state().open, false)
  assert.notStrictEqual(calls[0][2], RAIL_CREATE_PLUGIN, 'a copy is passed: the frozen constant is never handed to the host')
})

test('More runtime: a host that REFUSES is surfaced, not hidden: a throw and a rejected promise keep the menu open with the host\'s own message', async () => {
  const thrower = moreEnv({ services: { uiWorkspace: { startSession() { throw new Error('Creator preset not found') } } } })
  thrower.runtime.more.toggle({ detail: 1 })
  thrower.runtime.more.pick(thrower.runtime.more.modelFor(true), 'create-plugin')
  assert.deepEqual(thrower.runtime.more.state(), { open: true, error: '"Create your plugin" did not work: Creator preset not found.', keyboard: false, submenu: false, focus: '' })
  const rejecter = moreEnv({ services: { uiWorkspace: { startSession: () => Promise.reject(new Error('Workspace is required')) } } })
  rejecter.runtime.more.toggle({ detail: 1 })
  rejecter.runtime.more.pick(rejecter.runtime.more.modelFor(true), 'create-plugin')
  assert.equal(rejecter.runtime.more.state().open, false, 'closed at once: the host call returned')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(rejecter.runtime.more.state().open, true, 'a later rejection reopens the menu')
  assert.match(rejecter.runtime.more.state().error, /Workspace is required/)
  assert.equal(railMoreFailureText({ label: 'X' }, ''), '"X" did not work: the host reported an error without a message.')
  const refusing = moreEnv({ services: { pluginNavigation: { openList() { throw new Error('no access') } } } })
  refusing.runtime.more.toggle({ detail: 1 })
  refusing.runtime.more.pick(refusing.runtime.more.modelFor(true), 'browse-plugins')
  assert.match(refusing.runtime.more.state().error, /Browse other plugins.*no access/, 'bridged refusals too (host-bridge.js reports, never swallows)')
})

test('More runtime: services absent -> rows DISABLED with the reason; picking one does nothing and calls nothing', () => {
  const { calls, runtime } = moreEnv({ services: { pluginNavigation: null, uiWorkspace: null } })
  const model = runtime.more.modelFor()
  const byId = Object.fromEntries(railMoreAllRows(model).map(row => [row.id, row]))
  assert.equal(byId['browse-plugins'].disabled, true); assert.match(byId['browse-plugins'].reason, /"pluginNavigation" is not available in this runtime/)
  assert.equal(byId['create-plugin'].disabled, true); assert.match(byId['create-plugin'].reason, /"uiWorkspace" is not available in this runtime/)
  runtime.more.toggle({ detail: 1 })
  runtime.more.pick(model, 'browse-plugins'); runtime.more.pick(model, 'create-plugin')
  assert.deepEqual(calls, [])
  assert.equal(runtime.more.state().open, true, 'a disabled row leaves the menu as it was')
})

test('More through the wrapper: the SAME menu whatever the host sidebar does (Plugins + Automation tasks; the Plugins submenu when open); a phone gets the bar\'s seventh item and a bar-anchored menu with an inline group', () => {
  const { runtime, env } = moreEnv()
  const Wrapper = runtime.makeWrapper(Original)
  const expanded = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.match(expanded, /data-testid="global-rail-overflow"/); assert.ok(!expanded.includes('data-hm-more-menu'), 'closed: no menu')
  runtime.more.toggle({ detail: 0 })
  const rowsOf = html => [...html.matchAll(/data-hm-more-row="([^"]+)"/g)].map(match => match[1])
  const open = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.deepEqual(rowsOf(open), ['plugins', 'automation-tasks', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'], 'Plugins (submenu closed), Automation tasks, then the apps the rail does not hold and the Pin to rail row')
  assert.match(open, /data-hm-more-menu="rail"/); assert.match(open, /aria-expanded="true"/)
  const collapsed = renderToStaticMarkup(h(Wrapper, { collapsed: true, width: 56, drawer: false }))
  assert.deepEqual(rowsOf(collapsed), ['plugins', 'automation-tasks', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'], 'collapsed host: the same menu')
  // the Plugins submenu: hover / ArrowRight set it, a pick or a route change clears it
  runtime.more.setSubmenu(true, 'first')
  assert.deepEqual(rowsOf(renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))), ['plugins', 'automation-tasks', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail', 'browse-plugins', 'create-plugin'])
  assert.deepEqual([runtime.more.state().submenu, runtime.more.state().focus], [true, 'first'])
  runtime.more.setSubmenu(false, 'parent'); assert.deepEqual([runtime.more.state().submenu, runtime.more.state().focus], [false, 'parent'])
  runtime.more.setSubmenu(true, ''); runtime.more.pick(runtime.more.modelFor(), 'browse-plugins')
  assert.deepEqual(runtime.more.state(), { open: false, error: '', keyboard: false, submenu: false, focus: '' }, 'a pick closes everything')
  const phone = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 390 })
  const phoneRuntime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: phone.ReactDOM, bridge: phone.bridge, win: phone.win, doc: phone.doc, badges: railBadges() })
  phoneRuntime.more.toggle({ detail: 1 }); phoneRuntime.more.setSubmenu(true, '')
  const bar = renderToStaticMarkup(h(phoneRuntime.makeWrapper(Original), { collapsed: false, width: 280, drawer: true }))
  assert.equal((bar.match(/data-hm-bottom-item="/g) ?? []).length, 7)
  assert.match(bar, /data-hm-more-menu="bar"/); assert.match(bar, /data-hm-more-submenu="inline"/)
  assert.deepEqual(rowsOf(bar), ['plugins', 'browse-plugins', 'create-plugin', 'automation-tasks', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'], 'the group is inline, right under Plugins; then the apps the phone bar does not hold')
  const wide = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 1440 })
  const wideRuntime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: wide.ReactDOM, bridge: wide.bridge, win: wide.win, doc: wide.doc })
  wideRuntime.more.toggle({ detail: 1 })
  assert.ok(!renderToStaticMarkup(h(wideRuntime.makeWrapper(Original), { collapsed: false, width: 280, drawer: true })).includes('data-hm-more-menu'), 'a drawer on a wide window draws no bar and no bar menu')
  assert.ok(env.bridge !== undefined)
})

test('More runtime source: closes on Escape / Tab (focus back on the trigger), an outside pointerdown, a hash change and a drawer change; listeners are removed on close', () => {
  const src = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(src, /railMoreClosesOn\(\{ kind: 'key', key: event\.key \}\)/)
  assert.match(src, /triggerOf\(\)\?\.focus\?\.\(\)/)
  assert.match(src, /railMoreClosesOn\(\{ kind: 'pointer', insideMenu, onTrigger \}\)/)
  assert.match(src, /doc\.addEventListener\('pointerdown', onDown\)/); assert.match(src, /doc\.removeEventListener\('pointerdown', onDown\)/)
  assert.match(src, /\[hash, props\.drawer === true\]/)
  assert.match(src, /data-hm-more-trigger="\$\{kind\}"/)
})

test('More: the rail views never name a host action or a raw id (the menu is rendered from the model; the container runs the host call)', () => {
  const src = readFileSync(new URL('../web/src/studio/hm/rail-views.js', import.meta.url), 'utf8')
  assert.ok(!/startSession|selectPanel|openList/.test(src))
})

/* ══ 8. Apps flyout / pinned panel: what the real preview showed ═══════════════════════════════════════════════════════════════════════════════════ */

test('Apps rows are not underlined links (the preview showed every Views / Apps row underlined) and the CURRENT view is selected with aria-current', () => {
  const model = railAppsModel({ activeTab: 'installed' })
  assert.deepEqual(model.views.map(view => [view.id, view.selected]), [['apps', false], ['installed', true], ['marketplace', false]])
  assert.ok(railAppsModel().views.every(view => view.selected === false), 'no active tab: nothing selected')
  const html = renderToStaticMarkup(railAppsContent(h, { model }))
  for (const anchor of html.match(/<a\b[^>]*>/g)) assert.match(anchor, /no-underline/, anchor.slice(0, 80))
  assert.match(html, /aria-current="page"[^>]*class="[^"]*bg-slate-900 font-semibold text-white/, 'the selected view is the dark pill')
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1)
  const apps = parsePath('/w/ws-heymogul/l/loc-qa-sandbox/apps?tab=marketplace')
  assert.equal(railAppsActiveTab(apps), 'marketplace')
  assert.equal(railAppsActiveTab(parsePath('/w/ws-heymogul/l/loc-qa-sandbox/apps')), 'apps')
  assert.equal(railAppsActiveTab(parsePath('/w/ws-heymogul/l/loc-qa-sandbox/inbox')), '')
  assert.equal(railAppsActiveTab(null), '')
})

test('no raw workspace id is ever drawn: a host workspace without a name is "Unnamed workspace" in the Chat flyout', () => {
  const sessions = { items: [{ id: 's1', title: 'A session', workspaceId: 'ws-raw-1234', projectionValues: { agentPreset: 'standard' } }, { id: 's2', title: 'Another', workspaceId: '' }] }
  const model = railChatModel({ sessionsSnapshot: sessions, workspacesSnapshot: { items: [] }, selectedAgentId: 'standard' }) // an agent is chosen: its sessions are grouped by workspace
  const html = renderToStaticMarkup(railChatContent(h, { model }))
  assert.ok(!html.includes('ws-raw-1234'), 'the id is not shown')
  assert.ok(html.includes(RAIL_UNNAMED_WORKSPACE))
  const named = railChatModel({ sessionsSnapshot: sessions, workspacesSnapshot: { items: [{ id: 'ws-raw-1234', name: 'Default workspace' }] }, selectedAgentId: 'standard' })
  assert.ok(renderToStaticMarkup(railChatContent(h, { model: named })).includes('Default workspace'))
})

/* ══ 9. header composition (rail only) ═════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

test('rail header model: wordmark only from 1500px, tier chip from 1300px, the full sentence only from 1500px (and 380px later while the workbench is open), never the host-panel control', () => {
  assert.deepEqual([RAIL_WORDMARK_MIN, RAIL_BADGE_FULL_MIN, RAIL_WORKBENCH_EXTRA, RAIL_TIER_MIN], [1500, 1500, 380, 1300])
  const at = (width, options) => railHeaderModel(width, 'desktop', options)
  assert.equal(at(1499).wordmark, false); assert.equal(at(1500).wordmark, true)
  assert.equal(at(1299).workspaceTier, false); assert.equal(at(1300).workspaceTier, true)
  assert.equal(at(1499).badgeFull, false); assert.equal(at(1500).badgeFull, true)
  assert.equal(at(1500, { workbenchOpen: true }).badgeFull, false, 'workbench open: short earlier')
  assert.equal(at(1879, { workbenchOpen: true }).badgeFull, false); assert.equal(at(1880, { workbenchOpen: true }).badgeFull, true)
  assert.equal(at(1500, { hasExtras: true }).badgeFull, false, 'optional header extras take room too')
  assert.equal(at(undefined).wordmark, true, 'an unmeasured width is the wide desktop, like the shell\'s own default')
  assert.equal(railHeaderModel(1800, 'mobile').wordmark, false)
  for (const width of [800, 1100, 1500, 2400]) assert.equal(at(width).hostPanelControl, false, `${width}px`)
  assert.equal(at(899).paletteLabel, false); assert.equal(at(900).paletteLabel, true)
  const sentence = 'Prototype — synthetic data — no real external effects'
  assert.deepEqual(railSyntheticBadge(1200, 'desktop'), { text: 'Synthetic prototype', sentence, full: false })
  assert.deepEqual(railSyntheticBadge(1600, 'desktop'), { text: sentence, sentence, full: true })
})

test('rail header pickers: they SHARE the remaining space (equal basis, a 150px floor, a 340px cap); the literal Tailwind classes match the constants', () => {
  assert.equal(railPickerWrapperClass, `relative min-w-[${RAIL_PICKER_MIN}px] max-w-[${RAIL_PICKER_MAX}px] flex-[1_1_0%]`)
  assert.equal(railPickerRowClass, 'min-w-[360px]')
  assert.ok(RAIL_PICKER_MIN >= 150 && RAIL_PICKER_MAX > RAIL_PICKER_MIN)
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.match(shell, /const pickerWrapper = railComp \? railPickerWrapperClass : 'relative min-w-\[120px\] max-w-\[260px\] flex-\[0_1_auto\]'/, 'shell / native keep their old picker box')
  assert.match(shell, /wrapperClass: pickerWrapper/)
  const scope = readFileSync(new URL('../web/src/studio/hm/rail-scope.js', import.meta.url), 'utf8') // the pickers' view, shared with the Conversation header seat
  assert.match(scope, /ui\.wrapperProps\('workspace', ui\.wrapperClass\)/); assert.match(scope, /ui\.wrapperProps\('location', ui\.wrapperClass\)/)
  assert.match(scope, /workspaceAria: `Workspace: \$\{workspace\?\.name \?\? 'Unknown'\}\. Change workspace`/, 'accessible names kept')
  assert.match(scope, /locationAria: `Location: \$\{location\?\.name \?\? 'Unknown'\}\. Change location`/)
})

test('structural pin: rail composition does not render the "Host panel" header control; the fallback (host sidebar rows) still does', () => {
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.equal([...shell.matchAll(/h\(HostPanelControl,/g)].length, 1, 'exactly one place draws the control')
  assert.match(shell, /railComp \? null : h\(HostPanelControl, \{ model: hostModel/)
  assert.match(shell, /const railComp = railMode === true/)
  assert.ok(!/railMode === true[^\n]*HostPanelControl/.test(shell.replace(/railComp \? null : h\(HostPanelControl[^\n]*/, '')), 'no other rail condition touches it')
})

/* ══ 10. the HeyMogul brand in the host's brand row (rail composition only) ════════════════════════════════════════════════════════════════════════ */

/** A fake host slots service: single slots, `register` refuses a second occupant at the same priority (the host's real rule), `inject` runs the callback when the seat is "declared". */
function fakeBrandSlots({ declared = RAIL_BRAND_SLOTS, specKind = 'single', refuse = null } = {}) {
  const registrations = []
  const live = new Map()
  const injections = []
  return {
    registrations, live, injections,
    spec: name => (declared.includes(name) ? { kind: specKind, scope: 'root' } : undefined),
    register(options, component) {
      if (refuse !== null && options.name === refuse) throw new Error(`single slot "${options.name}" already has a registration at priority ${options.priority ?? 0}`)
      const taken = [...live.values()].find(entry => entry.options.name === options.name && (entry.options.priority ?? 0) === (options.priority ?? 0))
      if (taken !== undefined) throw new Error(`single slot "${options.name}" already has a registration at priority ${options.priority ?? 0}`)
      const entry = { options, component }
      const key = Symbol(options.name)
      live.set(key, entry); registrations.push(entry)
      return () => { live.delete(key) }
    },
    inject(name, callback) { const record = { name, off: callback(), disposed: false }; injections.push(record); return () => { record.disposed = true; if (typeof record.off === 'function') record.off() } },
  }
}
const brandParts = () => railBrandComponents({ hostReact: React })
const winner = (slots, name) => [...slots.live.values()].filter(entry => entry.options.name === name).sort((a, b) => (a.options.priority ?? 0) - (b.options.priority ?? 0))[0]

test('brand: feature detection says YES or NO with a reason and never throws', () => {
  assert.deepEqual(railBrandDetect(fakeBrandSlots()), { ok: true, reason: '' })
  assert.equal(railBrandDetect(null).ok, false); assert.match(railBrandDetect(null).reason, /missing/)
  assert.match(railBrandDetect({ register() {} }).reason, /no inject\(\) method/)
  assert.match(railBrandDetect({ inject() {} }).reason, /no register\(\) method/)
  assert.match(railBrandDetect(fakeBrandSlots({ specKind: 'list' })).reason, /"sidebar\.brand\.mark" is a list slot, not a single one/)
  assert.match(railBrandDetect({ inject() {}, register() {}, spec() { throw new Error('boom') } }).reason, /spec\("sidebar\.brand\.mark"\) threw: boom/)
  assert.equal(railBrandDetect({ inject() {}, register() {} }).ok, true, 'a host that cannot describe a seat is still tried; register() is the real test')
  assert.equal(railBrandDetect(fakeBrandSlots({ declared: [] })).ok, true, 'a seat not declared yet is waited for by inject')
})

test('brand: install registers BOTH single seats at priority -1 (so it wins), through inject like the shipped occupant, and the store says so', () => {
  const slots = fakeBrandSlots()
  slots.register({ name: RAIL_BRAND_MARK_SLOT }, 'official-mark'); slots.register({ name: RAIL_BRAND_NAME_SLOT }, 'official-name') // the shipped occupants, priority 0
  const store = railBrandCreateStore()
  const { RailBrandMark, RailBrandName } = brandParts()
  const warnings = []
  const brand = railBrandInstall({ slots, Mark: RailBrandMark, Name: RailBrandName, warn: m => warnings.push(m), store })
  assert.equal(brand.status(), 'installed'); assert.equal(store.get(), true); assert.deepEqual(warnings, [])
  assert.equal(RAIL_BRAND_PRIORITY, -1)
  assert.deepEqual(slots.injections.map(record => record.name), ['sidebar.brand.mark', 'sidebar.brand.name'])
  assert.equal(winner(slots, RAIL_BRAND_MARK_SLOT).component, RailBrandMark, 'priority -1 renders before the shipped priority 0')
  assert.equal(winner(slots, RAIL_BRAND_NAME_SLOT).component, RailBrandName)
  assert.deepEqual(slots.registrations.slice(2).map(entry => entry.options), [{ name: 'sidebar.brand.mark', priority: -1 }, { name: 'sidebar.brand.name', priority: -1 }])
  brand.dispose()
  assert.equal(winner(slots, RAIL_BRAND_MARK_SLOT).component, 'official-mark', 'unloading restores the DeepSeek brand')
  assert.equal(winner(slots, RAIL_BRAND_NAME_SLOT).component, 'official-name')
  assert.equal(store.get(), false); assert.equal(brand.status(), 'disposed')
  brand.dispose() // idempotent
  assert.deepEqual(warnings, [])
})

test('brand: a late seat is waited for ("pending"); a refused registration logs ONE console.warn, undoes the half that worked and leaves the DeepSeek brand', () => {
  const late = { injected: [], inject(name, callback) { this.injected.push({ name, callback }); return () => {} }, register: () => () => {} }
  const pending = railBrandInstall({ slots: late, Mark: 'm', Name: 'n', store: railBrandCreateStore() })
  assert.equal(pending.status(), 'pending')
  const slots = fakeBrandSlots({ refuse: RAIL_BRAND_NAME_SLOT })
  const store = railBrandCreateStore()
  const warnings = []
  const refused = railBrandInstall({ slots, Mark: 'm', Name: 'n', warn: m => warnings.push(m), store })
  assert.equal(refused.status(), 'unavailable')
  assert.match(refused.reason(), /registering "sidebar\.brand\.name" at priority -1 failed: single slot "sidebar\.brand\.name" already has a registration/)
  assert.equal(warnings.length, 1, 'one warn, once')
  assert.equal(warnings[0], railBrandUnavailableMessage(refused.reason())); assert.match(warnings[0], /^\[dsh-studio\] rail brand unavailable, the DeepSeek brand is kept: /)
  assert.equal(slots.live.size, 0, 'the mark that had been registered is undone: nothing half-branded')
  assert.equal(store.get(), false)
  const unsupported = []
  const none = railBrandInstall({ slots: null, warn: m => unsupported.push(m), store: railBrandCreateStore() })
  assert.equal(none.status(), 'unavailable'); assert.equal(unsupported.length, 1)
  const throwing = railBrandInstall({ slots: { inject() { throw new Error('nope') }, register() {} }, warn: m => unsupported.push(m), store: railBrandCreateStore() })
  assert.equal(throwing.status(), 'unavailable'); assert.match(throwing.reason(), /inject\("sidebar\.brand\.mark"\) threw: nope/); assert.equal(unsupported.length, 2)
})

test('brand store: notifies subscribers once per change; a bad subscriber breaks nobody', () => {
  const store = railBrandCreateStore()
  const seen = []
  store.subscribe(() => { throw new Error('bad') })
  const off = store.subscribe(() => seen.push(store.get()))
  store.set(true); store.set(true); store.set(false)
  assert.deepEqual(seen, [true, false])
  off(); store.set(true); assert.deepEqual(seen, [true, false])
})

test('brand components render: the shell header\'s HM gradient square at the size the host asks for, and the bold "HeyMogul!" name; plain elements with INLINE styles, no hooks, and NEVER the Studio scope marker (found in the real host: that marker made Studio\'s CSS stretch the mark to a 900px-high box drawn off-screen)', () => {
  const { RailBrandMark, RailBrandName } = brandParts()
  const mark = renderToStaticMarkup(h(RailBrandMark, { size: 24 }))
  assert.match(mark, /^<span data-hm-brand="mark" style="display:inline-flex;flex:none;align-self:center">/)
  assert.match(mark, /<span aria-hidden="true" data-hm-brand-mark="" style="[^"]*width:24px;height:24px[^"]*border-radius:8px[^"]*font-weight:900[^"]*">HM<\/span>/)
  assert.match(mark, /linear-gradient\(135deg, #4f46e5, #7c3aed\)/, 'the header\'s indigo to violet gradient')
  assert.match(renderToStaticMarkup(h(RailBrandMark, { size: 32 })), /width:32px;height:32px[^"]*border-radius:12px/, 'the header\'s 32px rounded-xl square')
  assert.match(renderToStaticMarkup(h(RailBrandMark, {})), /width:24px;height:24px/, 'no size given: the host\'s 24')
  const name = renderToStaticMarkup(h(RailBrandName, {}))
  assert.match(name, /data-hm-brand="name"/); assert.match(name, /font-weight:700[^"]*color:inherit">HeyMogul!<\/span>/, 'colour inherited from the host row: right in light and dark')
  for (const html of [mark, name]) assert.ok(!/data-dsh-studio|data-theme|class=/.test(html), 'no Studio scope marker and no Tailwind classes on the host-rendered brand')
  const source = readFileSync(new URL('../web/src/studio/hm/rail-brand.js', import.meta.url), 'utf8')
  const components = source.slice(source.indexOf('export function railBrandComponents'))
  assert.ok(!/use(State|Effect|Ref|Memo|Callback|SyncExternalStore)/.test(components), 'hook-free: the HOST renders these')
  assert.ok(!/from 'react'|require\(/.test(source), 'built from the injected hostReact only')
  assert.equal((source.match(/#[0-9a-fA-F]{3,6}\b/g) ?? []).length, 3, 'the only hex colours are the brand gradient pair and the white text (documented: inline styles cannot use Tailwind tokens)')
})

test('rail top: NO brand row any more (the HeyMogul brand is the host sidebar\'s brand row, or the header while that column is collapsed); the toggle and the destinations keep their place', () => {
  const collapsed = renderToStaticMarkup(h(views.RailNav, railProps({ toggle: railToggleModel({ expanded: false, available: true }) })))
  const open = renderToStaticMarkup(h(views.RailNav, railProps()))
  for (const html of [collapsed, open]) assert.ok(!html.includes('data-hm-rail-brand') && !html.includes('data-hm-brand-mark') && !html.includes('>HM<'), 'no HM mark anywhere in the rail')
  const top = html => html.slice(html.indexOf('<nav'), html.indexOf('data-testid="global-rail-inbox"'))
  assert.equal((top(collapsed).match(/h-\[44px\] w-full/g) ?? []).length, 1, 'collapsed: the toggle row (44px) is the only thing above Command')
  assert.equal((top(open).match(/h-\[44px\] w-full/g) ?? []).length, 1, 'open: an empty 44px spacer of the same height: Command does not jump')
  const src = readFileSync(new URL('../web/src/studio/hm/rail-views.js', import.meta.url), 'utf8')
  assert.ok(!/brandRow|railBrandMarkNode/.test(src))
})

test('brand registration structure: only the RAIL branch of main.jsx installs it, through railBrandInstall; rail-brand.js is the ONLY source that names the brand seats (a sanctioned shadow)', () => {
  /* The two seats below are INTENTIONAL SHADOWS of shipped host UI (the DeepSeek brand row). They are allowed ONLY here, in rail composition, at priority -1, and undone with the plugin
     (docs/HOST-NATIVE-COMPOSITION.md, "Rail composition: brand"). Every other single seat stays forbidden everywhere in main.jsx (see the allowed-registrations pin above). */
  assert.equal([...main.matchAll(/railBrandInstall\(/g)].length, 1)
  assert.ok(railBranch.includes('railBrandInstall('), 'inside the rail branch')
  const outside = main.replace(railBranch, '')
  assert.ok(!outside.includes('railBrandInstall(') && !outside.includes('railBrandComponents('), 'no other section installs it')
  assert.match(railBranch, /disposers\.push\(\(\) => brand\.dispose\(\)\)/, 'disposed with the plugin')
  assert.match(railBranch, /onUnavailable: \(\) => \{ brand\.dispose\(\); scopeSeat\.dispose\(\); registerNativeRows\(\) \}/)
  assert.ok(!/name:\s*'sidebar\.brand/.test(main), 'main.jsx registers no brand seat itself (comments may mention them)')
  const root = new URL('../web/src/', import.meta.url)
  const walk = dir => readdirSync(dir).flatMap(name => { const path = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? '/' : ''), dir); return statSync(path).isDirectory() ? walk(path) : [path] })
  const namers = walk(root).filter(file => /\.(js|jsx)$/.test(file.pathname) && !/legacy\.js$/.test(file.pathname) && /name:\s*'sidebar\.brand\.|'sidebar\.brand\.(mark|name)'/.test(readFileSync(file, 'utf8'))).map(file => file.pathname.split('/web/src/')[1])
  assert.deepEqual(namers, ['studio/hm/rail-brand.js'])
  const brand = readFileSync(new URL('../web/src/studio/hm/rail-brand.js', import.meta.url), 'utf8')
  assert.match(brand, /RAIL_BRAND_PRIORITY = -1/); assert.match(brand, /slots\.register\(\{ name, priority: RAIL_BRAND_PRIORITY \}, Component\)/); assert.match(brand, /slots\.inject\(name, \(\) => \{/)
  assert.deepEqual([...RAIL_BRAND_SLOTS], ['sidebar.brand.mark', 'sidebar.brand.name'])
})


/* ══ 11. hiding the host's own Plugins / Automation tasks / More rows (the rail's More menu offers them) ═════════════════════════════════════════════ */

/** A fake DOM element: just what railHostRowsDescribe reads (querySelectorAll, getAttribute, parentElement). */
const el = (tag, attrs = {}, children = []) => {
  const node = { tag, attrs, children, parentElement: null, getAttribute: name => attrs[name] ?? null,
    querySelectorAll(selector) { const out = []; const visit = n => { for (const child of n.children) { if (child.tag === selector) out.push(child); visit(child) } }; visit(this); return out } }
  for (const child of children) child.parentElement = node
  return node
}
/** The REAL host DOM (inspected read-only in the preview, host dsh 0.2.2-rc.5; the class names are CSS-module hashes and deliberately NOT used): */
const realHostColumn = () => el('div', {}, [
  el('div', {}, [el('button', { 'aria-label': 'New session' })]),
  el('div', {}, [el('div', {}, [el('div', {}, [el('nav', { 'aria-label': 'Global panels' }, [
    el('div', {}, [el('button', { 'aria-label': 'Plugins' })]),
    el('div', {}, [el('button', { 'aria-label': 'Automation tasks' }), el('button', { 'aria-label': 'Unpin Automation tasks from sidebar' })]),
    el('span', {}, [el('button', { 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false' })]),
  ])])])]),
  el('div', {}, [el('div', {}, [el('button', { 'aria-label': 'Account menu', 'aria-haspopup': 'menu' })])]), // the footer "More": a different control, outside the nav
])
const ALL_CAN = { plugins: true, automation: true, more: true }

test('host rows: describe reads the real host DOM shape (nav[aria-label="Global panels"] > wrapper > button) as plain data; the footer Account menu is not in a nav and never appears', () => {
  const navs = railHostRowsDescribe(realHostColumn())
  assert.equal(navs.length, 1)
  assert.equal(navs[0].label, 'Global panels')
  assert.deepEqual(navs[0].buttons.map(button => [button.label, button.haspopup, button.depth]), [
    ['Plugins', '', 1], ['Automation tasks', '', 1], ['Unpin Automation tasks from sidebar', '', 1], ['More', 'menu', 1],
  ])
  assert.deepEqual(railHostRowsDescribe(null), [], 'never throws')
  assert.deepEqual(railHostRowsDescribe({ querySelectorAll() { throw new Error('boom') } }), [])
})

test('host rows plan: found + :has() + the More menu can offer them -> a scoped rule per row (wrapper hidden whole, so the unpin button goes with its row); the footer More is never matched', () => {
  const plan = railHostRowsPlan({ navs: railHostRowsDescribe(realHostColumn()), can: ALL_CAN, hasSupport: true })
  assert.deepEqual(plan.hide, { plugins: true, automation: true, more: true, account: false })
  assert.equal(plan.scope, 'nav[aria-label="Global panels"]')
  assert.equal(RAIL_HOST_ATTR, 'data-hm-host-sidebar')
  assert.deepEqual(plan.css.split('\n'), [
    '[data-hm-host-sidebar] nav[aria-label="Global panels"] > :has(> button[aria-label="Plugins"]) { display: none !important; }',
    '[data-hm-host-sidebar] nav[aria-label="Global panels"] > :has(> button[aria-label="Automation tasks"]) { display: none !important; }',
    '[data-hm-host-sidebar] nav[aria-label="Global panels"] > :has(> button[aria-label="More"][aria-haspopup="menu"]) { display: none !important; }',
  ])
  assert.ok(!plan.css.includes('Account menu'), 'the footer launcher stays')
  assert.ok(!/hHd|_panelRow|\.[a-zA-Z]+_/.test(plan.css), 'no hashed CSS-module class names: they change with every host build')
  assert.ok(plan.css.split('\n').every(rule => rule.startsWith('[data-hm-host-sidebar] ')), 'every selector is scoped under the wrapper attribute')
  assert.equal(railHostRowsSame(plan, railHostRowsPlan({ navs: railHostRowsDescribe(realHostColumn()), can: ALL_CAN, hasSupport: true })), true)
})

test('host footer toolbar: the light-purple rule targets the footer bar through its stable slot anchor, scoped under the wrapper', () => {
  assert.equal(RAIL_HOST_FOOTER_CSS, '[data-hm-host-sidebar] div:has(> div > [data-slot="sidebar.settings"]) { background-color: #ede9fe; }')
  assert.ok(RAIL_HOST_FOOTER_CSS.startsWith('[data-hm-host-sidebar] '), 'scoped under the host column wrapper')
  assert.match(RAIL_HOST_FOOTER_CSS, /background-color: #ede9fe/i, 'light purple')
  assert.ok(!/hHd|_footArea|\.[a-zA-Z]+_/.test(RAIL_HOST_FOOTER_CSS), 'no hashed CSS-module class names: they change with every host build')
})

test('host sidebar: the whole left sidebar is light purple — the wrapper background plus the sidebar fill token (covers the darwin-transparent root)', () => {
  assert.equal(RAIL_HOST_SIDEBAR_CSS, '[data-hm-host-sidebar] { --dsw-specific-sidebar-fill: #ede9fe; background-color: #ede9fe; }')
  assert.ok(RAIL_HOST_SIDEBAR_CSS.startsWith('[data-hm-host-sidebar] '), 'scoped under the host column wrapper')
  assert.match(RAIL_HOST_SIDEBAR_CSS, /--dsw-specific-sidebar-fill: #ede9fe/)
  assert.match(RAIL_HOST_SIDEBAR_CSS, /background-color: #ede9fe/)
})

test('host rows plan FALLBACK: rows that are not found, oddly built, unsupported or that the More menu could not offer are NOT hidden, each with a reason; one missing row does not stop the others', () => {
  const real = railHostRowsDescribe(realHostColumn())
  const none = railHostRowsPlan({ navs: [], can: ALL_CAN, hasSupport: true })
  assert.equal(none.css, ''); assert.deepEqual(none.hide, { plugins: false, automation: false, more: false, account: false }); assert.match(none.reasons.plugins, /not found/)
  assert.equal(railHostRowsPlan({ navs: undefined, can: ALL_CAN, hasSupport: true }).css, '')
  assert.equal(railHostRowsPlan({ navs: [{ label: 'Other', buttons: [{ label: 'Inbox', haspopup: '', depth: 1 }] }], can: ALL_CAN, hasSupport: true }).css, '', 'a nav without our rows')
  // no :has(): the wrapper cannot be hidden cleanly, so nothing is
  const noHas = railHostRowsPlan({ navs: real, can: ALL_CAN, hasSupport: false })
  assert.equal(noHas.css, ''); assert.match(noHas.reasons.plugins, /no :has\(\)/)
  // the More menu cannot offer a row: that host row is kept
  const partial = railHostRowsPlan({ navs: real, can: { plugins: false, automation: true, more: false }, hasSupport: true })
  assert.deepEqual(partial.hide, { plugins: false, automation: true, more: false, account: false })
  assert.match(partial.reasons.plugins, /cannot offer "Plugins"/); assert.match(partial.reasons.more, /cannot offer "More"/)
  assert.equal(partial.css.split('\n').length, 1); assert.match(partial.css, /Automation tasks/)
  // a row missing from the host (other host version / language): only the others are hidden
  const noAutomation = railHostRowsPlan({ navs: [{ label: 'Global panels', buttons: real[0].buttons.filter(button => !/Automation/.test(button.label)) }], can: ALL_CAN, hasSupport: true })
  assert.deepEqual(noAutomation.hide, { plugins: true, automation: false, more: true, account: false }); assert.match(noAutomation.reasons.automation, /no "Automation tasks" row/)
  // structure it does not know: depth 0 (the button is the nav's own child) or 2 -> kept; duplicates -> kept; a "More" that is not a menu button -> kept
  for (const depth of [0, 2, 3]) assert.equal(railHostRowsPlan({ navs: [{ label: 'Global panels', buttons: [{ label: 'Plugins', haspopup: '', depth }] }], can: ALL_CAN, hasSupport: true }).hide.plugins, false, `depth ${depth}`)
  assert.equal(railHostRowsPlan({ navs: [{ label: 'Global panels', buttons: [{ label: 'Plugins', haspopup: '', depth: 1 }, { label: 'Plugins', haspopup: '', depth: 1 }] }], can: ALL_CAN, hasSupport: true }).hide.plugins, false)
  assert.equal(railHostRowsPlan({ navs: [{ label: 'Global panels', buttons: [{ label: 'More', haspopup: '', depth: 1 }] }], can: ALL_CAN, hasSupport: true }).hide.more, false)
  assert.equal(railHostRowsPlan({ navs: real, can: undefined, hasSupport: true }).css, '', 'no availability information: nothing is hidden')
  // a nav without a label is still matched, un-scoped by label
  assert.match(railHostRowsPlan({ navs: [{ label: '', buttons: real[0].buttons }], can: ALL_CAN, hasSupport: true }).css, /^\[data-hm-host-sidebar\] nav > :has\(/)
  // quotes in a label cannot break the selector
  assert.match(railHostRowsPlan({ navs: [{ label: 'A "b"', buttons: real[0].buttons }], can: ALL_CAN, hasSupport: true }).scope, /^nav\[aria-label="A \\"b\\""\]$/)
})

/* ── the Session title in the host Conversation header (owner change 2: the shell header already carries the brand and the scope) ─────────────────────── */

const titlePlan = over => railHostSessionTitlePlan({ known: true, found: 1, active: true, hasSupport: true, ...over })
/** A fake document that answers exactly the two probes: the title count and whether an ACTIVE Session is on screen. */
const titleDoc = ({ title = 0, active = false } = {}) => ({
  querySelectorAll: selector => {
    if (selector === RAIL_SESSION_TITLE_SELECTOR) return new Array(title).fill(0)
    if (selector === RAIL_SESSION_TITLE_ACTIVE) return active ? [0] : []
    return []
  },
})
const TITLE_CSS = `body:has([data-hm-rail]) [data-slot="conversation.session.header"] nav[aria-label="Session hierarchy"] { display: none !important; }`

test('session title plan (pure): the rail composition hides EXACTLY the host\'s Session-hierarchy nav - found / not found / drawer / other composition, each with a reason', () => {
  const hidden = titlePlan()
  assert.deepEqual([hidden.hide, hidden.reason, hidden.warn], [true, '', false])
  assert.equal(hidden.css, TITLE_CSS)
  assert.equal(RAIL_SESSION_TITLE_ROOT, 'body:has([data-hm-rail])', 'the rule is rooted in rail composition (the rail nav exists only there)')
  assert.equal(RAIL_SESSION_TITLE_SELECTOR, '[data-slot="conversation.session.header"] nav[aria-label="Session hierarchy"]')
  assert.equal(RAIL_SESSION_TITLE_ACTIVE, '[data-phase="active"]', 'the host marks an ACTIVE Session on the Conversation root')
  assert.ok(!/actions|corner|utilities|header\.leading|workspace|location|Standard/.test(hidden.css), 'nothing else in that header can be selected')
  // The host mounts the title only WITH an active Session, so at load (no Conversation on screen) the rule is prepared: it matches nothing until a Session opens.
  const prepared = titlePlan({ found: 0, active: false })
  assert.equal(prepared.hide, true); assert.equal(prepared.css, hidden.css); assert.equal(prepared.warn, false, 'nothing to report: the title cannot exist yet')
  // An ACTIVE Session whose title is missing (host changed / other host language): hide NOTHING, one warning.
  const missing = titlePlan({ found: 0, active: true })
  assert.deepEqual([missing.hide, missing.css, missing.warn], [false, '', true]); assert.match(missing.reason, /active Session .* title was not found/)
  // Ambiguous DOM: two titles -> hide nothing.
  const doubled = titlePlan({ found: 2 })
  assert.deepEqual([doubled.hide, doubled.css, doubled.warn], [false, '', true]); assert.match(doubled.reason, /more than one/)
  // Drawer / every other composition: nothing hidden and nothing said (not ours to judge there).
  for (const composition of ['drawer', 'shell', 'native', 'session']) {
    const other = titlePlan({ composition })
    assert.deepEqual([other.hide, other.css, other.warn], [false, '', false], composition)
    assert.match(other.reason, new RegExp(`the ${composition} layout`))
  }
  // No :has(): the rule is rooted with :has(), so it is not emitted at all.
  const noHas = titlePlan({ hasSupport: false })
  assert.deepEqual([noHas.hide, noHas.css], [false, '']); assert.match(noHas.reason, /no :has\(\)/)
  // No DOM was inspected (a plain array, a Node fake) or an unreadable count: no guessing, no throw.
  for (const odd of [{ known: false }, { known: true, found: 'x' }, { known: true, found: -1 }, {}]) assert.equal(railHostSessionTitlePlan(odd).hide, false, JSON.stringify(odd))
  assert.equal(railHostSessionTitlePlan().hide, false)
})

test('session title DESCRIBE: the title is found through the host column\'s ownerDocument (it lives OUTSIDE that column); the plan appends its rule to the SAME css as the rows', () => {
  const column = realHostColumn()
  column.ownerDocument = titleDoc({ title: 1, active: true })
  const navs = railHostRowsDescribe(column)
  assert.deepEqual(navs.sessionTitle, { found: 1, active: true })
  const plan = railHostRowsPlan({ navs, can: ALL_CAN, hasSupport: true })
  assert.deepEqual(plan.hide, { plugins: true, automation: true, more: true, account: false }, 'the rows are handled exactly as before')
  const lines = plan.css.split('\n')
  assert.equal(lines.length, 4, 'three row rules + the title rule')
  assert.equal(lines.at(-1), TITLE_CSS)
  assert.ok(lines.slice(0, 3).every(rule => rule.startsWith('[data-hm-host-sidebar] ')), 'the rows stay scoped under the host column')
  assert.equal(railHostRowsSame(plan, railHostRowsPlan({ navs: railHostRowsDescribe(column), can: ALL_CAN, hasSupport: true })), true, 'a re-scan with the same facts does not re-render')
  // Without a document (a Node fake) there are NO title facts and no rule (no guessing); the rows are unaffected.
  const plain = railHostRowsPlan({ navs: railHostRowsDescribe(realHostColumn()), can: ALL_CAN, hasSupport: true })
  assert.equal(plain.css.split('\n').length, 3)
  assert.equal(plain.sessionTitle.hide, false)
  assert.match(plain.sessionTitle.reason, /not inspected/)
  // A nav-less host still gets the title rule (the two concerns are independent), with the row reasons kept.
  const noRows = railHostRowsPlan({ navs: Object.assign([], { sessionTitle: { found: 1, active: true } }), can: ALL_CAN, hasSupport: true })
  assert.equal(noRows.css, TITLE_CSS); assert.equal(noRows.sessionTitle.hide, true); assert.match(noRows.reasons.plugins, /not found/)
})

test('session title DESCRIBE warns at most ONCE per page, only for an active Session that shows no title; a hero / blank Session and a plain DOM warn nothing', () => {
  const warnings = []
  const warn = text => warnings.push(text)
  assert.deepEqual(railHostSessionTitleDescribe(null, { warn }), { found: 0, active: false })
  assert.deepEqual(railHostSessionTitleDescribe(titleDoc({ title: 1, active: true }), { warn }), { found: 1, active: true })
  assert.deepEqual(railHostSessionTitleDescribe(titleDoc({ title: 0, active: false }), { warn }), { found: 0, active: false })
  assert.equal(warnings.length, 0, 'no warning while there is simply no Session title to remove')
  railHostSessionTitleDescribe(titleDoc({ title: 0, active: true }), { warn })
  railHostSessionTitleDescribe(titleDoc({ title: 0, active: true }), { warn })
  assert.deepEqual(warnings, ['[dsh-studio] session title not found'], 'one line, once per page')
  assert.equal(RAIL_SESSION_TITLE_WARNING, '[dsh-studio] session title not found')
  // A throwing document / warn never breaks the scan.
  assert.deepEqual(railHostSessionTitleDescribe({ querySelectorAll() { throw new Error('boom') } }), { found: 0, active: false })
  assert.doesNotThrow(() => railHostSessionTitleDescribe(titleDoc({ title: 0, active: true }), { warn() { throw new Error('mute') } }))
})

test('host rows through the wrapper: the host column carries the scope attribute and its hide-plan style plus the sidebar-skin style; nothing on a collapsed column or a phone drawer; a service that is absent keeps its host row', () => {
  const column = realHostColumn()
  const make = ({ services = {}, win: extra = {} } = {}) => {
    const { runtime } = moreEnv({ services })
    const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 1440 })
    env.win.CSS = { supports: () => true }
    Object.assign(env.win, extra)
    const real = createHostBridge()
    for (const [name, value] of Object.entries({ layout: { selectPanel: noop, toggleSidebar: noop }, pluginNavigation: { openList: noop }, uiWorkspace: { startSession: noop }, ...services })) if (value !== null) real.provide(name, () => value)
    // run effects at once and hand the wrapper the fake host column as the ref
    const seen = new Set() // an effect runs once per kind (a state update in render re-renders; the same effect must not loop)
    const hostReact = { ...React, useLayoutEffect: undefined, useEffect: fn => { const key = String(fn); if (!seen.has(key)) { seen.add(key); fn() } }, useRef: () => ({ current: column }) }
    const rt = createRailRuntime({ hostReact, ReactDOM: env.ReactDOM, bridge: real, win: env.win, doc: env.doc, badges: railBadges() })
    void runtime
    return rt.makeWrapper(Original)
  }
  const all = renderToStaticMarkup(h(make(), { collapsed: false, width: 280, drawer: false }))
  assert.match(all, /<div data-hm-host-sidebar="" data-hm-host-rows="plugins automation more" style="flex:1;min-width:0;height:100%;overflow:hidden"><style data-hm-host-rows-css="">/)
  assert.equal((all.match(/<style\b/g) ?? []).length, 2, 'the hide-plan style and the footer-toolbar style')
  assert.match(all, /<style data-hm-host-sidebar-css="light">/)
  assert.ok(all.includes('background-color: #ede9fe;'), 'the host sidebar footer toolbar is light purple')
  assert.ok(all.indexOf('<style') < all.indexOf('data-original'), 'the style is rendered with the host column, next to it')
  assert.match(all, /:has\(&gt; button\[aria-label=&quot;Plugins&quot;\]\)|:has\(> button\[aria-label="Plugins"\]\)/)
  const noPlugins = renderToStaticMarkup(h(make({ services: { pluginNavigation: null } }), { collapsed: false, width: 280, drawer: false }))
  assert.match(noPlugins, /data-hm-host-rows="automation"/, 'no pluginNavigation: the host Plugins and More rows stay (we could not offer them), Automation tasks goes')
  const noLayout = renderToStaticMarkup(h(make({ services: { layout: null } }), { collapsed: false, width: 280, drawer: false }))
  assert.match(noLayout, /data-hm-host-rows="plugins more"/, 'no layout service: the host Automation tasks row stays')
  const noHas = renderToStaticMarkup(h(make({ win: { CSS: { supports: () => false } } }), { collapsed: false, width: 280, drawer: false }))
  assert.ok(!noHas.includes('data-hm-host-rows-css') && /data-hm-host-rows=""/.test(noHas), 'a browser without :has(): nothing is hidden')
  assert.ok(noHas.includes('data-hm-host-sidebar-css'), 'the footer toolbar colour does not depend on the hide plan')
  assert.ok(!renderToStaticMarkup(h(make(), { collapsed: true, width: 56, drawer: false })).includes('<style'), 'collapsed: the host column is not drawn')
  const drawer = renderToStaticMarkup(h(make(), { collapsed: false, width: 280, drawer: true }))
  assert.ok(!drawer.includes('<style') && !drawer.includes('data-hm-host-sidebar'), 'the phone drawer stays the host\'s own, untouched')
})

test('session title through the wrapper: the title rule rides the SAME <style> as the hidden host rows; drawer and collapsed keep none; without a title on screen the rule is prepared (it matches nothing yet)', () => {
  const make = docFor => {
    const column = Object.assign(realHostColumn(), docFor === null ? {} : { ownerDocument: docFor })
    const { runtime } = moreEnv({ services: {} })
    void runtime
    const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 1440 })
    env.win.CSS = { supports: () => true }
    const real = createHostBridge()
    for (const [name, value] of Object.entries({ layout: { selectPanel: noop, toggleSidebar: noop }, pluginNavigation: { openList: noop }, uiWorkspace: { startSession: noop } })) real.provide(name, () => value)
    const seen = new Set()
    const hostReact = { ...React, useLayoutEffect: undefined, useEffect: fn => { const key = String(fn); if (!seen.has(key)) { seen.add(key); fn() } }, useRef: () => ({ current: column }) }
    return createRailRuntime({ hostReact, ReactDOM: env.ReactDOM, bridge: real, win: env.win, doc: env.doc, badges: railBadges() }).makeWrapper(Original)
  }
  const html = renderToStaticMarkup(h(make(titleDoc({ title: 1, active: true })), { collapsed: false, width: 280, drawer: false }))
  assert.equal((html.match(/<style\b/g) ?? []).length, 2, 'the hide-plan style (rows + title rule) and the footer-toolbar style')
  assert.match(html, /<style data-hm-host-rows-css="">[^]*conversation\.session\.header/, 'the title rule rides the hide-plan style')
  assert.match(html, /data-hm-host-rows="plugins automation more"/, 'the title is not a sidebar row: the attribute still lists the hidden host ROWS only')
  assert.ok(html.includes('conversation.session.header') && html.includes('Session hierarchy'), 'the title rule is in the same style as the row rules')
  assert.ok(html.includes(TITLE_CSS) || html.includes(TITLE_CSS.replace(/"/g, '&quot;')), 'the exact verified selector')
  assert.ok(!html.includes('conversation.session.header.actions') && !html.includes('conversation.header.leading') && !html.includes('Standard mode'), 'nothing else in that header is selected')
  // No title on screen yet (the host mounts it only with an active Session): the rule is prepared and matches nothing - never a lost feature.
  const prepared = renderToStaticMarkup(h(make(titleDoc({ title: 0, active: false })), { collapsed: false, width: 280, drawer: false }))
  assert.ok(prepared.includes('Session hierarchy'), 'prepared rule')
  // The phone drawer and the collapsed host column never get the style at all.
  const drawer = renderToStaticMarkup(h(make(titleDoc({ title: 1, active: true })), { collapsed: false, width: 280, drawer: true }))
  assert.ok(!drawer.includes('<style') && !drawer.includes('data-hm-host-sidebar'), 'the phone drawer stays the host\'s own, untouched')
  assert.ok(!renderToStaticMarkup(h(make(titleDoc({ title: 1, active: true })), { collapsed: true, width: 56, drawer: false })).includes('<style'), 'collapsed: no host column, no style')
})

test('host rows / session title: structural pins (no host registration is touched; the row CSS stays scoped under the column, the one title rule is rooted in the rail; the runtime observes the host subtree and re-scans, never writes into it)', () => {
  const src = readFileSync(new URL('../web/src/studio/hm/rail-host-rows.js', import.meta.url), 'utf8')
  const code = src.replace(/\/\*[^]*?\*\//g, '')
  assert.ok(!/\.entries\(|\.register\(|\.inject\(|setAttribute|removeAttribute|\.remove\(|innerHTML/.test(code), 'no mutation of the host: no registry call, no DOM write')
  const runtime = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(runtime, /h\('style', \{ 'data-hm-host-rows-css': '' \}, hostRows\.css\)/)
  assert.match(runtime, /h\('style', \{ 'data-hm-host-sidebar-css': hostScheme === 'dark' \? 'dark' : 'light' \},/)
  assert.match(runtime, /railHostSidebarCss\(hostScheme\)[^]*railHostFooterCss\(hostScheme\)/, 'the sidebar skin style carries the whole-sidebar and footer-toolbar rules, for the host\'s own colour regime')
  assert.match(runtime, /observer\.observe\(column, \{ childList: true, subtree: true \}\)/)
  assert.match(runtime, /\[RAIL_HOST_ATTR\]: ''/)
  assert.match(runtime, /const hidingOn = props\.drawer !== true && props\.collapsed !== true/)
  // The Session-title rule is the ONE selector not scoped under the host column (the title lives outside it), so its scope is the rail composition itself and its
  // target is stable attributes: the host's slot name + the accessible name of the hierarchy nav. No hashed class, no other header control.
  assert.match(code, /RAIL_SESSION_TITLE_ROOT = 'body:has\(\[data-hm-rail\]\)'/)
  assert.match(code, /RAIL_SESSION_TITLE_SELECTOR = '\[data-slot="conversation\.session\.header"\] nav\[aria-label="Session hierarchy"\]'/)
  assert.equal((code.match(/body:has\(/g) ?? []).length, 1, 'the title rule is the only one rooted at the rail')
})

/* ══ 12. brand position (rail composition) ═════════════════════════════════════════════════════════════════════════════════════════════════════════ */

test('header brand rule (pure): brand live + host expanded -> none; brand live + host collapsed -> mark + name; brand not live, a phone layout or another composition -> as in native', () => {
  const rule = over => railHeaderBrand({ railMode: true, brandLive: true, hostState: 'expanded', mobile: false, ...over })
  assert.equal(rule(), 'none')
  assert.equal(rule({ hostState: 'collapsed' }), 'brand')
  assert.equal(rule({ hostState: 'unknown' }), 'none', 'unmeasured: assume the usual open column, no second brand')
  assert.equal(rule({ brandLive: false }), 'default'); assert.equal(rule({ brandLive: false, hostState: 'collapsed' }), 'default')
  assert.equal(rule({ mobile: true }), 'default'); assert.equal(rule({ mobile: true, hostState: 'collapsed' }), 'default')
  assert.equal(rule({ railMode: false }), 'default'); assert.equal(rule({ railMode: undefined, hostState: 'collapsed' }), 'default')
  assert.equal(railHeaderBrand(), 'default'); assert.equal(railHeaderBrand({}), 'default')
  // the host state comes from where the shell's own box starts (host-panel.js)
  const state = left => hostPanelState(left)
  assert.deepEqual([state(280), state(56), state(64), state(150), state(151), state(null)], ['expanded', 'collapsed', 'collapsed', 'collapsed', 'expanded', 'unknown'])
})


/* ══ 13. (a) the account avatar at the bottom of the rail, (b) no search button, (c) no header badge ══════════════════════════════════════════════════ */

const HASH = '#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox'
const published = (over = {}) => ({
  identity: { label: 'dsh-admin', title: 'Signed in to this DSH', tone: 'admin' },
  authActions: [{ id: 'signout', label: 'Sign out', hint: 'End the DSH session', onSelect: noop }, { id: 'export', label: 'Download log', href: '/log.txt', download: true }],
  workspaceActions: [{ id: 'new-ws', label: 'New workspace', onSelect: noop }],
  appearance: { value: 'light', options: [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }, { id: 'system', label: 'System' }], onChange: noop },
  navigate: noop, ...over,
})

test('header parts (pure): on a desktop layout the avatar, the search button and the badge leave the rail-composition header; the mobile layout keeps all three; Host panel never', () => {
  assert.deepEqual(railHeaderParts({ layout: 'desktop' }), { account: false, palette: false, badge: false, hostPanel: false })
  assert.deepEqual(railHeaderParts({ layout: 'mobile' }), { account: true, palette: true, badge: true, hostPanel: false })
  assert.deepEqual(railHeaderParts(), railHeaderParts({ layout: 'desktop' }))
})

test('account model: without a published page it holds what needs no page (persona, Settings rows, Sites + Knowledge, Help, the notices); nothing is invented', () => {
  const model = railAccountModel({ published: null, hash: HASH })
  assert.deepEqual(model.sections.map(section => section.id), ['persona', 'settings', 'studio', 'modules', 'help', 'footer'])
  assert.equal(model.label, RAIL_ACCOUNT_LABEL); assert.equal(model.initials, 'DJ'); assert.equal(RAIL_ACCOUNT_LABEL, `Account and settings, ${DEMO_USER.name}`)
  assert.deepEqual(model.rows.filter(row => row.kind === 'navigate').map(row => row.key), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings', 'sites', 'knowledge'])
  assert.deepEqual(RAIL_ACCOUNT_MODULES.map(entry => entry.id), ['sites', 'knowledge'], 'Automation moved to the rail\'s More menu (the host\'s Automation tasks): no duplicate')
  assert.ok(!model.rows.some(row => row.key === 'automation'))
  const settings = model.rows.find(row => row.key === 'workspace-settings')
  assert.equal(settings.path, '#hm:/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings?section=host&group=workspaces'); assert.equal(settings.surface, 'workspace-settings')
  assert.equal(model.rows.find(row => row.key === 'personal-settings').path, '#hm:/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings?section=host&group=settings')
  assert.equal(model.rows.find(row => row.key === 'sites').path, '#hm:/w/ws-heymogul/l/loc-qa-sandbox/sites')
  assert.ok(!model.rows.some(row => row.key === 'plugins'), 'the DSH-host group (Plugins …) is not repeated: the host owns it, and More offers it')
  assert.deepEqual(model.sections.at(-1).lines, [SYNTHETIC_FULL, DEMO_SCOPE_NOTICE]); assert.deepEqual([...RAIL_ACCOUNT_FOOTER], [SYNTHETIC_FULL, DEMO_SCOPE_NOTICE])
  assert.equal(SYNTHETIC_FULL, 'Prototype — synthetic data — no real external effects')
  // the rows open inside the CURRENT scope (a stale hash is where the person last was); an address that is not a HeyMogul one falls back to the default scope
  assert.equal(railAccountModel({ hash: '#hm:/w/ws-factory/l/loc-factory-hq/team' }).rows.find(row => row.key === 'sites').path, '#hm:/w/ws-factory/l/loc-factory-hq/sites')
  assert.equal(railAccountModel({ hash: '' }).rows.find(row => row.key === 'sites').path, '#hm:/w/ws-heymogul/l/loc-qa-sandbox/sites')
})

test('account model: with the shell\'s published props it adds identity, sign-in actions, workspace actions and Appearance, in the shell\'s order; a disabled row cannot be picked', () => {
  const model = railAccountModel({ published: published(), hash: HASH })
  assert.deepEqual(model.sections.map(section => section.id), ['persona', 'identity', 'auth', 'settings', 'studio', 'modules', 'workspace', 'appearance', 'help', 'footer'])
  assert.equal(model.sections.find(section => section.id === 'identity').identity.toneLabel, 'Admin')
  assert.deepEqual(model.sections.find(section => section.id === 'auth').rows.map(row => [row.key, row.kind]), [['signout', 'action'], ['export', 'link']])
  const appearance = model.sections.find(section => section.id === 'appearance')
  assert.deepEqual(appearance.options.map(option => [option.key, option.checked]), [['light', true], ['dark', false], ['system', false]])
  assert.equal(railAccountPick(model, 'settings:workspace-settings').key, 'workspace-settings')
  assert.equal(railAccountPick(model, 'nope'), null)
  const disabled = { rows: [{ id: 'x', disabled: true }] }
  assert.equal(railAccountPick(disabled, 'x'), null)
  const store = railAccountCreateStore(); const seen = []
  store.subscribe(() => seen.push(store.get()?.n)); store.set({ n: 1 }); store.set({ n: 2 }); assert.deepEqual(seen, [1, 2]); assert.equal(railAccountStore.get(), null, 'nothing published by importing the module')
})

test('rail renders the avatar at the BOTTOM (website GlobalRail): spacer, separator, a 44px row with the 36px dark circle, aria-haspopup="menu" / aria-expanded, in the arrow-key walk, after More', () => {
  const account = open => ({ label: RAIL_ACCOUNT_LABEL, initials: 'DJ', expanded: open, onToggle: noop })
  const html = renderToStaticMarkup(h(views.RailNav, railProps({ more: { entry: railMoreEntry({ open: false }), onToggle: noop }, account: account(false) })))
  const button = html.match(/<button\b[^>]*data-testid="global-rail-account"[^>]*>[^]*?<\/button>/)[0]
  assert.match(button, /aria-label="Account and settings, Dr J"/); assert.match(button, /aria-haspopup="menu"/); assert.match(button, /aria-expanded="false"/); assert.match(button, /data-hm-account-trigger="rail"/); assert.match(button, /data-hm-rail-item="account"/)
  assert.match(button, /h-9 w-9[^"]*rounded-full bg-slate-900! text-xs font-bold text-white shadow-sm/); assert.match(button, /dark:bg-slate-100! dark:text-slate-900/); assert.match(button, /focus-visible:ring-2/)
  assert.ok(button.endsWith('>DJ</button>')); assert.ok(!button.includes('aria-current'))
  assert.ok(html.lastIndexOf('global-rail-account') > html.lastIndexOf('global-rail-overflow'), 'below More')
  assert.match(html, /<div data-testid="global-rail-avatar" class="flex h-\[44px\] w-full shrink-0 items-center justify-center">/)
  assert.match(html, /<span aria-hidden="true" class="min-h-\[8px\] flex-1"><\/span><span aria-hidden="true" class="my-1 h-px w-full shrink-0 bg-slate-200 dark:bg-slate-700"><\/span>/, 'a flex spacer pushes it down, a separator sits above it')
  assert.match(renderToStaticMarkup(h(views.RailNav, railProps({ account: account(true) }))), /aria-expanded="true"[^>]*aria-controls="hm-rail-account-menu"|aria-controls="hm-rail-account-menu"[^>]*aria-expanded="true"/)
  assert.ok(!renderToStaticMarkup(h(views.RailNav, railProps())).includes('global-rail-account'), 'no account prop, no avatar (the fallback paths stay as they were)')
  // the phone bar has NO avatar (the header keeps its avatar on the mobile layout)
  assert.ok(!renderToStaticMarkup(h(views.RailBottomBar, { items: railProps().items, theme: 'light', onItemClick: noop, more: { entry: railMoreEntry({ open: false }), onToggle: noop } })).includes('account'))
})

test('account menu renders the shell\'s account content as a role=menu popover: sections, 44px rows, menuitemradio Appearance, reasons as text, dark partners, the notices at the foot', () => {
  const model = railAccountModel({ published: published(), hash: HASH })
  const html = renderToStaticMarkup(h(views.RailAccountMenu, { model, theme: 'dark', placement: railMorePlacement({ kind: 'rail', anchor: { top: 820, bottom: 864 }, height: 600, viewport: { height: 900 } }), onPick: noop }))
  assert.match(html, /^<div data-dsh-studio="" data-hm-host-scope="rail" data-theme="dark" data-hm-rail-root="account" style="display:contents">/)
  assert.match(html, /<div id="hm-rail-account-menu" role="menu" tabindex="-1" aria-label="Account and settings, Dr J" data-testid="global-rail-account-panel" data-hm-account-menu="rail" style="left:72px;top:\d+px;z-index:60;max-height:\d+px" class="fixed max-h-\[calc\(100svh-16px\)\] w-72 /)
  assert.deepEqual([...html.matchAll(/data-hm-account-section="([^"]+)"/g)].map(match => match[1]), ['persona', 'identity', 'auth', 'settings', 'studio', 'modules', 'workspace', 'appearance', 'help', 'footer'])
  assert.ok(html.includes('Demo persona (fixture)') && html.includes('Dr J') && html.includes('drj@example.test') && html.includes('Internal (No Billing)'))
  assert.ok(html.includes('dsh-admin') && html.includes('>Admin<'))
  for (const label of ['Sign out', 'Download log', 'Personal Settings', 'Platform Admin', 'Account Settings', 'Workspace Settings', 'Dashboard', 'Studio Settings', 'Sites', 'Knowledge', 'New workspace', 'Light', 'Dark', 'System']) assert.ok(html.includes(`>${label}<`), label)
  assert.ok(!html.includes('>Automation<'), 'Automation lives in More')
  assert.match(html, /<a [^>]*href="\/log\.txt"[^>]*download=""/, 'a link action is a real link')
  assert.equal((html.match(/role="menuitemradio"/g) ?? []).length, 3); assert.match(html, /role="menuitemradio" aria-checked="true"/)
  assert.ok(html.includes(SYNTHETIC_FULL) && html.includes(DEMO_SCOPE_NOTICE), 'the sentence the badge carried, and the scope notice, at the foot')
  assert.ok(html.lastIndexOf(SYNTHETIC_FULL) > html.lastIndexOf('Help · this demonstration'), 'footer after Help')
  assert.match(html, /role="region" aria-label="Help"/)
  for (const row of html.match(/<(?:button|a)\b[^>]*data-hm-account-row=[^>]*>/g)) { assert.match(row, /tabindex="-1"/); assert.match(row, /min-h-\[44px\]|rounded-/) }
  assert.ok((html.match(/min-h-\[44px\]/g) ?? []).length >= 12)
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html))
  for (const [lit, dark] of [['border-slate-200', 'dark:border-slate-700'], ['bg-white', 'dark:bg-slate-900'], ['text-slate-700', 'dark:text-slate-300'], ['hover:bg-slate-100', 'dark:hover:bg-slate-800'], ['text-slate-500', 'dark:text-slate-400'], ['bg-amber-50', 'dark:bg-amber-950']]) assert.ok(html.includes(lit) && html.includes(dark), `${lit} -> ${dark}`)
  for (const control of html.match(/<(?:button|a)\b[^>]*>/g)) assert.match(control, /focus-visible:ring-2/)
  // a disabled row says why as visible text
  const disabled = { ...model, sections: model.sections.map(section => (section.id === 'settings' ? { ...section, rows: section.rows.map((row, index) => (index === 0 ? { ...row, disabled: true, reason: 'Needs a sign-in' } : row)) } : section)) }
  const withReason = renderToStaticMarkup(h(views.RailAccountMenu, { model: disabled, theme: 'light', onPick: noop }))
  assert.match(withReason, /aria-disabled="true"/); assert.ok(withReason.includes('Needs a sign-in'))
})

test('account menu keyboard: arrows / Home / End / Enter as the More menu; Left / Right inside Appearance move AND select; Escape and Tab are the container\'s', () => {
  const model = railAccountModel({ published: published(), hash: HASH })
  const tree = views.RailAccountMenu({ model, theme: 'light', onPick: noop })
  const menu = (function find(node) { return node === null || typeof node !== 'object' ? null : (node.props?.role === 'menu' ? node : [].concat(node.props?.children ?? []).map(find).find(Boolean) ?? null) })(tree)
  const log = []
  const mk = (id, extra = {}) => ({ id, attrs: extra, getAttribute(name) { return this.attrs[name] ?? null }, focus() { log.push(['focus', id]) }, click() { log.push(['click', id]) }, parentElement: null })
  const rows = ['a', 'b', 'c'].map(id => mk(id)); const radios = ['r1', 'r2', 'r3'].map(id => mk(id, { 'data-hm-account-radio': id }))
  const parent = { querySelectorAll: () => radios }; for (const radio of radios) radio.parentElement = parent
  const all = [...rows, ...radios]
  const ev = (key, target) => ({ key, target: { closest: () => target }, currentTarget: { querySelectorAll: () => all }, preventDefault() {} })
  menu.props.onKeyDown(ev('ArrowDown', rows[0])); assert.deepEqual(log.splice(0), [['focus', 'b']])
  menu.props.onKeyDown(ev('ArrowUp', rows[0])); assert.deepEqual(log.splice(0), [['focus', 'r3']], 'wraps')
  menu.props.onKeyDown(ev('End', rows[0])); assert.deepEqual(log.splice(0), [['focus', 'r3']])
  menu.props.onKeyDown(ev('Enter', rows[1])); assert.deepEqual(log.splice(0), [['click', 'b']])
  menu.props.onKeyDown(ev('ArrowRight', radios[0])); assert.deepEqual(log.splice(0), [['focus', 'r2'], ['click', 'r2']], 'a radio: move and select')
  menu.props.onKeyDown(ev('ArrowLeft', radios[0])); assert.deepEqual(log.splice(0), [['focus', 'r3'], ['click', 'r3']], 'wraps')
  menu.props.onKeyDown(ev('Escape', rows[0])); menu.props.onKeyDown(ev('Tab', rows[0])); assert.deepEqual(log, [])
})

test('account runtime: the avatar toggles the menu (closing More); a navigation row moves the hash into the scope and selects the panel; an action calls the published handler; a radio sets the theme and leaves the menu open', () => {
  const calls = []
  const handlers = { signout: () => calls.push('signout'), set: value => calls.push(`theme:${value}`) }
  const store = railAccountCreateStore()
  store.set(published({ authActions: [{ id: 'signout', label: 'Sign out', onSelect: handlers.signout }], appearance: { value: 'light', options: [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }], onChange: handlers.set } }))
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: (...args) => calls.push(['selectPanel', ...args]) }, width: 1440 })
  const runtime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, badges: railBadges(), accountStore: store })
  runtime.more.toggle({ detail: 1 }); assert.equal(runtime.more.state().open, true)
  runtime.account.toggle({ detail: 0 })
  assert.deepEqual([runtime.account.state().open, runtime.account.state().keyboard, runtime.more.state().open], [true, true, false], 'one menu at a time; a keyboard open focuses the first row')
  runtime.more.toggle({ detail: 1 }); assert.equal(runtime.account.state().open, false, 'opening More closes the account menu')
  runtime.more.toggle({ detail: 1 })
  const model = runtime.account.modelFor('#hm:/w/ws-factory/l/loc-factory-hq/team')
  runtime.account.toggle({ detail: 1 })
  runtime.account.pick(model, 'module:sites')
  assert.equal(env.win.location.hash, '#hm:/w/ws-factory/l/loc-factory-hq/sites', 'inside the current scope')
  assert.deepEqual(calls.splice(0), [['selectPanel', 'studio']], 'Sites has no rail destination: the host\'s fallback Studio panel shows it')
  assert.equal(runtime.account.state().open, false)
  runtime.account.toggle({ detail: 1 }); runtime.account.pick(model, 'settings:workspace-settings')
  assert.match(env.win.location.hash, /workspace-settings\?section=host&group=workspaces$/)
  runtime.account.toggle({ detail: 1 }); runtime.account.pick(model, 'auth:signout'); assert.deepEqual(calls.splice(0), [['selectPanel', 'studio'], 'signout']); assert.equal(runtime.account.state().open, false)
  runtime.account.toggle({ detail: 1 }); runtime.account.pick(model, 'appearance:dark'); assert.deepEqual(calls.splice(0), ['theme:dark']); assert.equal(runtime.account.state().open, true, 'the person sees the result')
  runtime.account.pick({ rows: [] }, 'nope'); assert.deepEqual(calls, [])
})

test('account through the wrapper: the avatar is in the desktop rail, the open menu is portalled, a phone drawer gets neither (its header keeps the avatar)', () => {
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 1440 })
  const runtime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, badges: railBadges(), accountStore: railAccountCreateStore() })
  const Wrapper = runtime.makeWrapper(Original)
  const closed = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.match(closed, /data-testid="global-rail-account"/); assert.ok(!closed.includes('data-hm-account-menu'))
  runtime.account.toggle({ detail: 1 })
  const open = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.match(open, /data-hm-account-menu="rail"/); assert.match(open, /aria-expanded="true"/)
  assert.deepEqual([...open.matchAll(/data-hm-account-section="([^"]+)"/g)].map(match => match[1]), ['persona', 'settings', 'studio', 'modules', 'help', 'footer'], 'nothing published yet: no invented groups')
  const collapsed = renderToStaticMarkup(h(Wrapper, { collapsed: true, width: 56, drawer: false }))
  assert.match(collapsed, /data-testid="global-rail-account"/, 'the avatar is on the rail whether the host column is open or collapsed')
  const phone = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 390 })
  const phoneRuntime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: phone.ReactDOM, bridge: phone.bridge, win: phone.win, doc: phone.doc, badges: railBadges() })
  phoneRuntime.account.toggle({ detail: 1 })
  const bar = renderToStaticMarkup(h(phoneRuntime.makeWrapper(Original), { collapsed: false, width: 280, drawer: true }))
  assert.ok(!bar.includes('global-rail-account') && !bar.includes('data-hm-account-menu'))
})

test('account structure pins: the shell publishes only in rail composition; the runtime closes the menu on Escape / Tab (focus back), an outside press, a hash change; header sources lose nothing for the fallback', () => {
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.match(shell, /if \(!railComp\) return\s*\n\s*railAccountStore\.set\(\{ identity, authActions, workspaceActions, appearance, navigate \}\)/)
  assert.match(shell, /headerParts\.account \? nativeAccount\(\) : null/); assert.match(shell, /headerParts\.palette \? paletteButton\(\) : null/); assert.match(shell, /mobile \|\| !headerParts\.badge \? null : syntheticBadge\(false\)/)
  assert.match(shell, /const headerParts = railComp \? railHeaderParts\(\{ layout \}\) : \{ account: true, palette: true, badge: true \}/, 'not rail: every part, as before')
  const runtime = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(runtime, /data-hm-account-trigger="rail"/); assert.match(runtime, /closest\('\[data-hm-account-menu\]'\)/); assert.match(runtime, /moreCell\.set\(MORE_CLOSED\); accountCell\.set\(ACCOUNT_CLOSED\)/)
  assert.match(runtime, /accountCell\.set\(ACCOUNT_CLOSED\)\s*\n\s*try \{ triggerOf\(\)\?\.focus\?\.\(\)/)
})

/* ══ 14. (d) the workspace + location pickers on ALL screens: the host Conversation header ═══════════════════════════════════════════════════════════ */

test('scope model: names, chips and option lists by NAME; no raw id is ever printed; a pick path keeps the surface and a workspace switch lands on its first location', () => {
  const route = parsePath('/w/ws-heymogul/l/loc-qa-sandbox/projects')
  const model = railScopeModel(route)
  assert.deepEqual([model.workspaceName, model.locationName], ['HeyMogul Inc.', 'QA Business type Sandbox'])
  assert.equal(model.workspaceAria, 'Workspace: HeyMogul Inc.. Change workspace'); assert.equal(model.locationAria, 'Location: QA Business type Sandbox. Change location')
  assert.deepEqual(model.workspaceOptions.map(option => [option.name, option.current]), [['HeyMogul Inc.', true], ['Mogul OS Factory', false]])
  assert.deepEqual(model.locationOptions.map(option => [option.name, option.code, option.current]), [['QA Business type Sandbox', 'QA', true], ['Agent Runtime Lab', 'LAB', false]])
  assert.equal(model.locationsTitle, 'Locations · HeyMogul')
  assert.equal(railScopePath(route, 'ws-heymogul', 'loc-runtime-lab'), '#hm:/w/ws-heymogul/l/loc-runtime-lab/projects', 'surface kept, scope changed')
  assert.equal(railScopePath(route, 'ws-factory'), '#hm:/w/ws-factory/l/loc-factory-hq/projects', 'a workspace switch opens ITS first location')
  assert.equal(railScopePath(route, 'ws-nope'), null); assert.equal(railScopePath(route, 'ws-factory', 'loc-qa-sandbox'), null, 'never another workspace\'s location')
  assert.deepEqual([railScopeModel(null).workspaceName, railScopeModel(null).locationName], ['Unknown workspace', 'Unknown location'])
  // an address that is not a HeyMogul one: the default scope on the front door; a stale / odd hash never invents a scope
  for (const hash of ['', '#', '#/something', '#hm:/nonsense']) assert.deepEqual([railScopeRouteFrom(hash).workspaceId, railScopeRouteFrom(hash).locationId, railScopeRouteFrom(hash).surfaceId], ['ws-heymogul', 'loc-qa-sandbox', 'inbox'], hash)
  assert.equal(railScopeRouteFrom('#hm:/w/ws-factory/l/loc-factory-hq/team').workspaceId, 'ws-factory')
  assert.equal(railScopeSeatVisible(1440), true); assert.equal(railScopeSeatVisible(RAIL_SCOPE_SEAT_MIN_WIDTH - 1), false); assert.equal(railScopeSeatVisible(RAIL_SCOPE_SEAT_MIN_WIDTH), true); assert.equal(railScopeSeatVisible(undefined), true); assert.equal(railScopeSeatVisible(0), false)
})

const scopeUi = (over = {}) => ({
  route: parsePath('/w/ws-heymogul/l/loc-qa-sandbox/projects'), openId: null, wrapperClass: 'relative', showTier: true, onPick: noop,
  wrapperProps: (id, className) => ({ className, 'data-id': id }), triggerProps: id => ({ 'aria-expanded': false, 'aria-controls': `hm-${id}-panel`, onClick: noop }), ...over,
})

test('scope pickers (the shared view): the shell\'s exact markup, drawn by whichever React calls it; an open menu lists names with the current one marked; the tier chip is optional', () => {
  const view = railScopePickers(h, (key, size, extra) => h('i', { 'data-icon': key, className: [size, extra].filter(Boolean).join(' ') }))
  const closed = renderToStaticMarkup(h('div', null, view.workspace(scopeUi()), view.location(scopeUi())))
  assert.match(closed, /data-hm-workspace-trigger=""/); assert.match(closed, /data-hm-location-trigger=""/)
  assert.match(closed, /aria-label="Workspace: HeyMogul Inc\.\. Change workspace"/); assert.match(closed, /aria-label="Location: QA Business type Sandbox\. Change location"/)
  assert.ok(closed.includes('>Internal<') && closed.includes('>QA<'))
  assert.ok(!renderToStaticMarkup(view.workspace(scopeUi({ showTier: false }))).includes('>Internal<'))
  assert.ok(!/ws-heymogul|loc-qa-sandbox/.test(closed.replace(/data-id="[^"]*"/g, '')), 'no raw id in anything drawn')
  const workspaceOpen = renderToStaticMarkup(view.workspace(scopeUi({ openId: 'workspace' })))
  assert.match(workspaceOpen, /id="hm-workspace-panel"/); assert.deepEqual([...workspaceOpen.matchAll(/data-hm-workspace-option="([^"]+)"/g)].map(match => match[1]), DEMO_WORKSPACES.map(workspace => workspace.id))
  assert.match(workspaceOpen, /aria-current="true"/); assert.ok(workspaceOpen.includes(DEMO_SCOPE_NOTICE))
  const locationOpen = renderToStaticMarkup(view.location(scopeUi({ openId: 'location' })))
  assert.match(locationOpen, /id="hm-location-panel"/); assert.ok(locationOpen.includes('Locations · HeyMogul') && locationOpen.includes('Agent Runtime Lab'))
  // a pick calls onPick(workspaceId[, locationId])
  const picks = []
  const tree = view.location(scopeUi({ openId: 'location', onPick: (...args) => picks.push(args) }))
  const option = (function find(node) { return node === null || typeof node !== 'object' ? null : (node.props?.['data-hm-location-option'] === 'loc-runtime-lab' ? node : [].concat(node.props?.children ?? []).map(find).find(Boolean) ?? null) })(tree)
  option.props.onClick(); assert.deepEqual(picks, [['ws-heymogul', 'loc-runtime-lab']])
})

/** A fake host slots service for the seat: a SINGLE slot; register() refuses a second occupant at the same priority (the host's real rule). */
function fakeSeatSlots({ occupied = false, specKind = 'single' } = {}) {
  const live = []
  return {
    live, spec: name => (name === RAIL_SCOPE_SEAT ? { kind: specKind, scope: 'root' } : undefined),
    register(options, component) {
      if (occupied && (options.priority ?? 0) === 0) throw new Error(`single slot "${options.name}" already has a registration at priority 0`)
      const entry = { options, component }; live.push(entry); return () => { live.splice(live.indexOf(entry), 1) }
    },
    inject(name, callback) { const off = callback(); return () => { if (typeof off === 'function') off() } },
  }
}

test('scope seat: registered into `conversation.header.leading` at the DEFAULT priority (never shadows); occupied / wrong kind / no inject -> ONE warn and nothing drawn; dispose removes it', () => {
  assert.equal(RAIL_SCOPE_SEAT, 'conversation.header.leading')
  assert.deepEqual(railScopeSeatDetect(fakeSeatSlots()), { ok: true, reason: '' })
  assert.match(railScopeSeatDetect(null).reason, /missing/); assert.match(railScopeSeatDetect({ register() {} }).reason, /no inject\(\)/); assert.match(railScopeSeatDetect({ inject() {} }).reason, /no register\(\)/)
  assert.match(railScopeSeatDetect(fakeSeatSlots({ specKind: 'list' })).reason, /is a list slot, not the single seat/)
  assert.match(railScopeSeatDetect({ inject() {}, register() {}, spec() { throw new Error('boom') } }).reason, /spec\("conversation\.header\.leading"\) threw: boom/)
  const slots = fakeSeatSlots(); const warnings = []
  const seat = railScopeSeatInstall({ slots, Component: 'C', warn: m => warnings.push(m) })
  assert.equal(seat.status(), 'installed'); assert.deepEqual(slots.live.map(entry => entry.options), [{ name: 'conversation.header.leading' }], 'no priority option: the default 0'); assert.deepEqual(warnings, [])
  seat.dispose(); assert.equal(slots.live.length, 0); assert.equal(seat.status(), 'disposed'); seat.dispose()
  const taken = fakeSeatSlots({ occupied: true })
  const refused = railScopeSeatInstall({ slots: taken, Component: 'C', warn: m => warnings.push(m) })
  assert.equal(refused.status(), 'unavailable'); assert.match(refused.reason(), /the seat is probably occupied.*already has a registration at priority 0/)
  assert.deepEqual(warnings, [railScopeSeatUnavailableMessage(refused.reason())]); assert.equal(taken.live.length, 0)
  const throwing = railScopeSeatInstall({ slots: { inject() { throw new Error('nope') }, register() {} }, Component: 'C', warn: m => warnings.push(m) })
  assert.equal(throwing.status(), 'unavailable'); assert.equal(warnings.length, 2)
  assert.equal(railScopeSeatInstall({ slots: null, warn: m => warnings.push(m) }).status(), 'unavailable'); assert.equal(warnings.length, 3)
  const late = { inject: () => () => {}, register: () => () => {} }
  assert.equal(railScopeSeatInstall({ slots: late, Component: 'C' }).status(), 'pending', 'a seat the host has not declared yet is waited for')
})

test('scope seat component (host React): the pickers draw from the #hm: scope, by name; the default scope when the address is not a HeyMogul one; nothing on a narrow window', () => {
  const make = (hash, width = 1440) => {
    const win = { location: { hash }, innerWidth: width, addEventListener: noop, removeEventListener: noop, setInterval: () => 1, clearInterval: noop, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' }), document: {} }
    return renderToStaticMarkup(h(railScopeSeatComponent({ hostReact: React, win, doc: { getElementById: () => null, addEventListener: noop, removeEventListener: noop, body: {} } })))
  }
  const html = make('#hm:/w/ws-factory/l/loc-factory-hq/team')
  assert.match(html, /^<div data-dsh-studio="" data-hm-host-scope="seat" data-theme="light" style="display:contents"><div data-hm-scope-seat="" role="group" aria-label="Workspace and location"/)
  assert.ok(html.includes('>Mogul OS Factory<') && html.includes('>Factory HQ<') && html.includes('>HQ<'))
  assert.match(html, /aria-label="Workspace: Mogul OS Factory\. Change workspace"/)
  assert.ok(!html.includes('>Internal<'), 'no tier chip in the compact header box')
  assert.equal((html.match(new RegExp(RAIL_SCOPE_SEAT_PICKER_CLASS.replace(/[[\]]/g, '\\$&'), 'g')) ?? []).length, 2); assert.equal(RAIL_SCOPE_SEAT_PICKER_CLASS, 'relative min-w-[120px] max-w-[220px] flex-[0_1_auto]')
  assert.ok(!/ws-factory|loc-factory-hq/.test(html), 'no raw id')
  assert.ok(make('').includes('>HeyMogul Inc.<') && make('').includes('>QA Business type Sandbox<'), 'Chat from a fresh load: the default scope')
  assert.equal(make(HASH, 639), '', 'narrow window: nothing')
  const src = readFileSync(new URL('../web/src/studio/hm/rail-scope-seat.js', import.meta.url), 'utf8')
  assert.match(src, /try \{ win\.location\.hash = path \}/, 'a pick only moves the hash: pages, badges and the rail follow the route exactly as for the shell\'s own picker')
  assert.match(src, /railScopePath\(route, workspaceId, locationId\)/); assert.ok(!/selectPanel/.test(src), 'it never navigates away from the Conversation')
})

test('scope seat structure: ONLY rail-scope-seat.js names the seat; main.jsx installs it in the rail branch only, default priority, disposed with the plugin; the research and the single-seat judgement are documented', () => {
  /* `conversation.header.leading` is a SINGLE seat, but the installed host has no occupant (slot catalog: occupants [], replaceRisk 'none') and it is drawn on every Conversation screen, which the additive
     list seats (`conversation.session.header.actions` / `.utilities`, only inside `!hideChrome`) are not. A deliberate, documented exception to "additive seats only": see rail-scope-seat.js. */
  assert.equal([...main.matchAll(/railScopeSeatInstall\(/g)].length, 1); assert.ok(railBranch.includes('railScopeSeatInstall('))
  assert.ok(!main.replace(railBranch, '').includes('railScopeSeatInstall('), 'no other branch')
  assert.match(railBranch, /disposers\.push\(\(\) => scopeSeat\.dispose\(\)\)/)
  assert.ok(!/conversation\.header\.leading/.test(main.replace(/\/\*[^]*?\*\//g, '')), 'main.jsx names no seat in code')
  const root = new URL('../web/src/', import.meta.url)
  const walk = dir => readdirSync(dir).flatMap(name => { const path = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? '/' : ''), dir); return statSync(path).isDirectory() ? walk(path) : [path] })
  const namers = walk(root).filter(file => /\.(js|jsx)$/.test(file.pathname) && !/legacy\.js$/.test(file.pathname) && /'conversation\.header\.leading'/.test(readFileSync(file, 'utf8'))).map(file => file.pathname.split('/web/src/')[1])
  assert.deepEqual(namers, ['studio/hm/rail-scope-seat.js'])
  const src = readFileSync(new URL('../web/src/studio/hm/rail-scope-seat.js', import.meta.url), 'utf8')
  for (const seat of ['conversation.session.header.actions', 'conversation.session.header.utilities', 'conversation.session.header.corner', 'shell.overlay']) assert.ok(src.includes(seat), `the research names ${seat}`)
  assert.ok(!/priority/.test(src.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'no priority option anywhere in code: the default, so it can never shadow an occupant')
  // the pickers are the one shared view: the shell and the seat both draw rail-scope.js
  assert.match(readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8'), /railScopePickers\(h, /)
  assert.match(src, /railScopePickers\(h, /)
})

test('host-rendered wrappers that carry the Studio scope marker must not become boxes: the stylesheet exempts them, and the seat and the flyout wear the exemption (real-host defect: the Conversation-header seat became a 100vh white box covering the host Chat screen)', () => {
  const css = readFileSync(new URL('../web/src/index.css', import.meta.url), 'utf8')
  const rule = css.match(/html body \[data-dsh-studio\]\[data-hm-host-scope\]:not\(\[data-dsh-studio-portal\]\) \{[^}]*\}/)
  assert.ok(rule, 'the exemption rule exists')
  for (const declaration of ['display: contents !important', 'height: auto !important', 'overflow: visible !important', 'background: transparent !important']) assert.ok(rule[0].includes(declaration), declaration)
  const stretch = css.indexOf('html body [data-dsh-studio]:not([data-dsh-studio-portal])')
  assert.ok(stretch > 0 && css.indexOf(rule[0]) > stretch, 'it comes AFTER the rule it overrides (equal specificity: the later one wins)')
  for (const [file, kind] of [['rail-scope-seat.js', 'seat'], ['rail-flyout.js', 'flyout']]) {
    const source = readFileSync(new URL(`../web/src/studio/hm/${file}`, import.meta.url), 'utf8')
    assert.ok(source.includes(`'data-hm-host-scope': '${kind}'`), `${file} marks its wrapper`)
  }
})

test('the rail avatar and the appearance option buttons keep their backgrounds: the shared reset says bg-transparent and would beat them (found in the real host: a white-on-transparent "invisible" avatar), so those backgrounds are marked important', () => {
  const source = readFileSync(new URL('../web/src/studio/hm/rail-views.js', import.meta.url), 'utf8')
  assert.match(source, /rounded-full bg-slate-900! [^']*dark:bg-slate-100! dark:text-slate-900/, 'avatar: dark circle, light in dark theme')
  assert.match(source, /option\.checked \? '[^']*bg-indigo-50![^']*dark:bg-indigo-950![^']*' : '[^']*bg-white![^']*dark:bg-slate-900!/, 'appearance options: selected and unselected backgrounds win over the reset')
})

/* ── 7. Chat PINNED in the host column: the `sidebar.workspaces` seat is wrapped, our Chat panel takes the browser's place ───────────────────────────────────────────── */
const RAIL_OF = new Map(NATIVE_PANELS.map(panel => [panel.rail, panel]))
const chatHash = '#hm:/w/ws-heymogul/l/loc-qa-sandbox/chat'
const hashFor = rail => `#hm:/w/ws-heymogul/l/loc-qa-sandbox/${RAIL_OF.get(rail).surface}`

test('column decision (pure): the active destination picks the body: Chat => ours, every other destination => the ORIGINAL; the same source as the rail\'s highlighted item', () => {
  assert.equal(RAIL_COLUMN_DESTINATION, 'chat')
  for (const rail of ['inbox', 'chat', 'projects', 'processes', 'team', 'apps']) {
    const hash = hashFor(rail)
    assert.equal(railColumnActive({ hash }), rail, `${rail}: the active destination is the route's`)
    const rail_id = railActiveId({ route: parsePath(hash), override: '' })
    assert.equal(RAIL_OF.get(rail).id, rail_id, 'railColumnActive is railActiveId, argument for argument')
    const decision = railWorkspacesDescribe({ swap: 'installed', destination: railColumnActive({ hash }), mode: 'column', wide: true })
    assert.equal(decision.body, rail === 'chat' ? RAIL_COLUMN_BODIES.ours : RAIL_COLUMN_BODIES.original, rail)
    assert.equal(decision.reason, rail === 'chat' ? 'pinned-chat' : `destination-${rail}`)
  }
  // a surface that belongs to no destination (Automation) highlights nothing in the rail and so shows the original in the column
  assert.equal(railColumnActive({ hash: '#hm:/w/ws-heymogul/l/loc-qa-sandbox/automation' }), '')
  assert.equal(railWorkspacesDescribe({ swap: 'installed', destination: '', mode: 'column', wide: true }).reason, 'no-destination')
  // the override a click leaves (Chat opens the host Conversation: no #hm: route of its own) counts at ITS address only, exactly as for the rail item
  const chat = RAIL_OF.get('chat')
  const at = hashFor('projects')
  assert.equal(railColumnActive({ hash: at, chosen: { id: chat.id, hash: at } }), 'chat', 'the chosen Chat wins at the address it was chosen at')
  assert.equal(railColumnActive({ hash: hashFor('team'), chosen: { id: chat.id, hash: at } }), 'team', 'a later navigation drops it')
  assert.equal(railColumnActive({ hash: '', chosen: null }), panelByRailOf(railActiveId({ route: parsePath(''), override: '' })), 'no route: whatever the rail would highlight')
  // the column / room rules: nothing of ours where the host gave no room
  const room = { swap: 'installed', destination: 'chat', wide: true }
  assert.equal(railWorkspacesDescribe({ ...room, mode: 'column' }).body, 'ours')
  for (const [mode, reason] of [['collapsed', 'collapsed'], ['drawer', 'drawer'], ['unknown', 'column-unknown']]) assert.deepEqual(railWorkspacesDescribe({ ...room, mode }), { body: 'original', reason }, mode)
  assert.deepEqual(railWorkspacesDescribe({ ...room, mode: 'column', wide: false }), { body: 'original', reason: 'rail-width' }, 'the 56px icon column of the host is not ours to fill')
  assert.equal(railWorkspacesDescribe({ ...room, mode: 'column', wide: undefined }).body, 'original', 'a host that stopped saying `wide` is not trusted')
  for (const swap of ['idle', 'waiting', 'unavailable', 'disposed']) assert.deepEqual(railWorkspacesDescribe({ ...room, swap, mode: 'column' }), { body: 'original', reason: 'swap-unavailable' }, swap)
  assert.deepEqual([railColumnMode({}), railColumnMode({ collapsed: true }), railColumnMode({ drawer: true }), railColumnMode({ collapsed: true, drawer: true })], ['column', 'collapsed', 'drawer', 'drawer'])
})
function panelByRailOf(id) { return NATIVE_PANELS.find(panel => panel.id === id)?.rail ?? '' }

test('column swap: the `sidebar.workspaces` entry is detected like the sidebar entry (a REASON for every unusable shape), swapped once, marked, and restored', () => {
  assert.equal(RAIL_WORKSPACES_SEAT, 'sidebar.workspaces')
  const Browser = function ShippedWorkspaceBrowser() { return h('div', { 'data-original-browser': '' }, 'workspaces') }
  const seat = list => ({ entries: name => (name === RAIL_WORKSPACES_SEAT ? list : []), subscribe: () => () => {} })
  const reasons = [
    [undefined, /no entries\(\) method/],
    [{ entries: () => { throw new Error('boom') } }, /entries\("sidebar\.workspaces"\) threw: boom/],
    [{ entries: () => 'nope' }, /entries\("sidebar\.workspaces"\) did not return a list/],
    [seat([null, 5]), /workspace browser entries are not objects/],
    [seat([{ options: {} }]), /workspace browser entry has no component/],
    [seat([Object.freeze(entryOf(Browser))]), /workspace browser entry is frozen or read-only/],
  ]
  for (const [slots, reason] of reasons) {
    const found = railWorkspacesDetect(slots)
    assert.deepEqual([found.state, found.ok], ['unavailable', false])
    assert.match(found.reason, reason)
  }
  assert.deepEqual([railWorkspacesDetect(seat([])).state, railWorkspacesDetect(seat([])).reason], ['pending', 'the host has not registered its workspace browser yet'])
  assert.equal(railDetect(seat([entryOf(Browser)])).state, 'pending', 'the sidebar detect is unchanged: it looks at `sidebar` only')
  // swap, idempotent, restore
  const entry = entryOf(Browser)
  const slots = seat([entry])
  const swap = railCreateSwap({ slots, makeWrapper: wrapperMaker, seat: RAIL_WORKSPACES_SEAT, label: 'workspace browser', message: railWorkspacesUnavailableMessage })
  swap.start(); swap.attempt(); swap.attempt()
  assert.equal(swap.status(), 'installed')
  assert.equal(entry.component[RAIL_WRAPPER_MARK], true)
  assert.equal(entry.component[RAIL_ORIGINAL_MARK], Browser)
  assert.equal(railWorkspacesDetect(slots).state, 'installed', 'our marker is found again: a second install does nothing')
  const again = railCreateSwap({ slots, makeWrapper: wrapperMaker, seat: RAIL_WORKSPACES_SEAT, label: 'workspace browser' })
  again.start(); again.dispose()
  assert.equal(entry.component[RAIL_WRAPPER_MARK], true, 'a controller that installed nothing restores nothing')
  swap.dispose()
  assert.equal(entry.component, Browser, 'dispose restores the original')
})

test('column swap fallback: ONE console.warn naming the workspace browser, the host left alone; a swap that is ignored / never arrives says so too', () => {
  const Browser = function ShippedWorkspaceBrowser() { return null }
  const warnings = []
  const options = { makeWrapper: wrapperMaker, seat: RAIL_WORKSPACES_SEAT, label: 'workspace browser', message: railWorkspacesUnavailableMessage, warn: m => warnings.push(m) }
  const frozen = Object.freeze(entryOf(Browser))
  const failed = railCreateSwap({ ...options, slots: { entries: () => [frozen], subscribe: () => () => {} } })
  failed.start(); failed.attempt(); failed.attempt()
  assert.equal(failed.status(), 'unavailable')
  assert.equal(frozen.component, Browser)
  assert.deepEqual(warnings, ['[dsh-studio] workspace browser swap unavailable: the workspace browser entry is frozen or read-only'])
  // an entry that silently ignores the assignment
  warnings.length = 0
  const swallowing = Object.defineProperty({ options: {} }, 'component', { get: () => Browser, set: () => {}, enumerable: true })
  railCreateSwap({ ...options, slots: { entries: () => [swallowing], subscribe: () => () => {} } }).start()
  assert.deepEqual(warnings, ['[dsh-studio] workspace browser swap unavailable: the workspace browser entry ignored the new component'])
  // no entry within the wait
  warnings.length = 0
  const timers = { handles: [], setTimeout(fn, ms) { this.handles.push({ fn, ms }); return this.handles.length }, clearTimeout() {} }
  const never = railCreateSwap({ ...options, slots: { entries: () => [], subscribe: () => () => {} }, timers, waitMs: 4000 })
  never.start()
  assert.equal(timers.handles[0].ms, 4000)
  timers.handles[0].fn()
  assert.deepEqual(warnings, ['[dsh-studio] workspace browser swap unavailable: the host did not register its workspace browser within 4000 ms'])
  assert.equal(railWorkspacesUnavailableMessage('x'), '[dsh-studio] workspace browser swap unavailable: x')
})

function columnEnv({ hash = chatHash, width = 1440 } = {}) {
  provideClient({ h, React })
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, hash, width })
  const runtime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, badges: railBadges() })
  return { env, runtime }
}

test('column switcher render: Chat => OUR panel (the one the flyout draws), every other destination => the ORIGINAL with the SAME props; collapsed / drawer / rail-width / unreported => the original', () => {
  const seen = []
  const Original = props => { seen.push(props); return h('div', { 'data-original-browser': '' }, 'host workspaces') }
  const props = { wide: true, expandSidebar: noop, marker: 'kept' }
  const render = ({ hash, mode = 'column', extra = {} }) => {
    const { runtime } = columnEnv({ hash })
    if (mode !== null) runtime.column.set(mode)
    seen.length = 0
    return renderToStaticMarkup(h(runtime.makeWorkspacesWrapper(Original), { ...props, ...extra }))
  }
  // Chat, in the column
  const chat = render({ hash: chatHash })
  assert.match(chat, /data-hm-column-panel="chat"/)
  assert.match(chat, /data-testid="rail-peek-chat"/, 'the SAME stateful panel the flyout draws')
  for (const needle of ['peek-chat-tab-sessions', 'peek-chat-tab-roster', 'rail-peek-chat-search', 'rail-peek-chat-compose', 'peek-chat-inbox-approvals']) assert.ok(chat.includes(needle), `${needle}: toggle, search, compose menu and Inbox rows are all there`)
  assert.ok(!chat.includes('data-original-browser') && seen.length === 0, 'the original is not rendered while the panel is pinned')
  assert.ok(!/w-\[280px\]/.test(chat), 'no fixed 280px box: the panel fills the column (216px beside the rail)')
  assert.match(chat, /w-full min-w-0 flex-1/)
  assert.ok(!chat.includes('data-hm-pinned-panel') && !chat.includes('data-hm-flyout'), 'not a flyout, and it does not hold a peek open')
  // every other destination: the ORIGINAL, same props, untouched
  for (const rail of ['inbox', 'projects', 'processes', 'team', 'apps']) {
    const html = render({ hash: hashFor(rail) })
    assert.match(html, /data-original-browser/, rail)
    assert.ok(!html.includes('data-hm-column-panel'), `${rail}: nothing of ours`)
    assert.deepEqual([seen.at(-1).wide, seen.at(-1).marker, seen.at(-1).expandSidebar], [true, 'kept', noop], `${rail}: the original gets the same props`)
  }
  assert.match(render({ hash: '#hm:/w/ws-heymogul/l/loc-qa-sandbox/automation' }), /data-original-browser/, 'a surface with no rail destination')
  // no room: the host\'s own region, even on Chat
  for (const mode of ['collapsed', 'drawer', 'unknown', null]) assert.match(render({ hash: chatHash, mode }), /data-original-browser/, `mode ${mode}`)
  assert.match(render({ hash: chatHash, extra: { wide: false } }), /data-original-browser/, 'the 56px host icon column')
  assert.ok(!render({ hash: chatHash, extra: { wide: false } }).includes('data-hm-column-panel'))
  // a switcher whose swap was undone renders the original
  const { runtime } = columnEnv({ hash: chatHash })
  runtime.column.set('column')
  const Switcher = runtime.makeWorkspacesWrapper(Original)
  assert.match(renderToStaticMarkup(h(Switcher, props)), /data-hm-column-panel/)
  const stop = runtime.start({ slots: { entries: () => [], subscribe: () => () => {} } })
  stop()
  assert.equal(runtime.workspacesStatus(), 'disposed')
  assert.match(renderToStaticMarkup(h(Switcher, props)), /data-original-browser/, 'disposed: the original')
})

test('column panel shell: transparent to the host column (display: contents wrapper, no background), carries the Chat label, holds no markup of its own', () => {
  const html = renderToStaticMarkup(railColumnShell(h, { theme: 'dark', children: h('p', null, 'BODY') }))
  assert.match(html, /^<div data-dsh-studio="" data-hm-host-scope="column" data-theme="dark" style="display:contents"><section [^>]*data-hm-column-panel="chat"[^>]*aria-label="Chat menu"[^>]*><p>BODY<\/p><\/section><\/div>$/)
  assert.ok(!/\bbg-/.test(html), 'no background of ours: the host column\'s own colour shows')
  const css = readFileSync(new URL('../web/src/index.css', import.meta.url), 'utf8')
  assert.ok(css.includes('[data-dsh-studio][data-hm-host-scope]:not([data-dsh-studio-portal])'), 'the wrapper is exempt from the 100vh rule (any host-scope value)')
})

test('column runtime: start wraps BOTH seats, dispose restores both; a failing workspace seat never touches the rail; an unavailable rail takes no region swap', () => {
  const Browser = function ShippedWorkspaceBrowser() { return null }
  const seats = lists => ({ entries: name => lists[name] ?? [], subscribe: () => () => {} })
  const { env } = columnEnv()
  const make = warn => createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, warn })
  // both
  const sidebar = entryOf()
  const region = entryOf(Browser)
  const warnings = []
  const runtime = make(m => warnings.push(m))
  const stop = runtime.start({ slots: seats({ sidebar: [sidebar], 'sidebar.workspaces': [region] }) })
  assert.deepEqual([runtime.status(), runtime.workspacesStatus()], ['installed', 'installed'])
  assert.equal(sidebar.component.displayName, 'HmRailSidebar')
  assert.equal(region.component.displayName, 'HmRailWorkspaces')
  assert.equal(region.component[RAIL_ORIGINAL_MARK], Browser)
  stop()
  assert.equal(sidebar.component, Original)
  assert.equal(region.component, Browser, 'restored on dispose')
  assert.deepEqual(warnings, [])
  // the workspace seat is frozen: ONE warning, the rail stays installed (the hover flyout keeps working)
  const frozen = Object.freeze(entryOf(Browser))
  const sidebar2 = entryOf()
  const warnings2 = []
  const runtime2 = make(m => warnings2.push(m))
  const fallback = []
  runtime2.start({ slots: seats({ sidebar: [sidebar2], 'sidebar.workspaces': [frozen] }), onUnavailable: why => fallback.push(why) })
  assert.deepEqual([runtime2.status(), runtime2.workspacesStatus(), runtime2.active()], ['installed', 'unavailable', true])
  assert.deepEqual(warnings2, ['[dsh-studio] workspace browser swap unavailable: the workspace browser entry is frozen or read-only'])
  assert.deepEqual(fallback, [], 'the rail composition is not abandoned because the column swap is')
  assert.equal(frozen.component, Browser)
  // no workspace entry at all within 4s: the one warning, nothing else
  const timers = { handles: [], setTimeout(fn, ms) { this.handles.push({ fn, ms }); return this.handles.length }, clearTimeout() {} }
  const warnings3 = []
  const runtime3 = createRailRuntime({ hostReact: React, ReactDOM: env.ReactDOM, bridge: env.bridge, win: env.win, doc: env.doc, timers, warn: m => warnings3.push(m) })
  runtime3.start({ slots: seats({ sidebar: [entryOf()] }) })
  assert.equal(runtime3.workspacesStatus(), 'waiting')
  assert.equal(timers.handles[0].ms, 4000)
  timers.handles[0].fn()
  assert.deepEqual(warnings3, ['[dsh-studio] workspace browser swap unavailable: the host did not register its workspace browser within 4000 ms'])
  assert.equal(runtime3.status(), 'installed')
  // the rail itself unavailable: no region swap is attempted, the host region is untouched
  const region4 = entryOf(Browser)
  const warnings4 = []
  const runtime4 = make(m => warnings4.push(m))
  runtime4.start({ slots: seats({ sidebar: [Object.freeze(entryOf())], 'sidebar.workspaces': [region4] }), onUnavailable: () => {} })
  assert.equal(runtime4.active(), false)
  assert.equal(region4.component, Browser)
  assert.deepEqual(warnings4, ['[dsh-studio] rail mode unavailable: the sidebar entry is frozen or read-only'], 'ONE warning: the region swap never started')
})

test('column wiring: the sidebar wrapper reports the column mode (collapsed / drawer / column) and resets on unmount; the switcher reads it', () => {
  const src = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  assert.match(src, /railColumnMode\(\{ collapsed: props\.collapsed === true, drawer: props\.drawer === true \}\)/)
  assert.match(src, /columnCell\.set\(columnMode\)/)
  assert.match(src, /\(\) => columnCell\.set\('unknown'\)/)
  const { runtime } = columnEnv()
  assert.equal(runtime.column.mode(), 'unknown', 'nothing is drawn until the wrapper has reported')
  let heard = 0
  const off = runtime.column.subscribe(() => { heard += 1 })
  runtime.column.set('column'); runtime.column.set('column'); runtime.column.set('collapsed')
  assert.deepEqual([runtime.column.mode(), heard], ['collapsed', 2], 'a store: one notification per real change')
  off()
})

test('peek and pinned do not fight: Chat click always PINS (the second click on the active Chat keeps the panel), Apps still toggles; the hover flyout is unchanged', () => {
  const chat = RAIL_OF.get('chat')
  const apps = RAIL_OF.get('apps')
  const first = railPlanClick({ panelId: chat.id, activeId: '', pinned: { pinned: false, panel: null } })
  const again = railPlanClick({ panelId: chat.id, activeId: chat.id, pinned: { pinned: true, panel: 'chat' } })
  for (const plan of [first, again]) assert.deepEqual([plan.select, plan.pin, plan.pinPanel, plan.override], [null, 'set', 'chat', chat.id], 'never an unpin, never a removal of the panel')
  assert.equal(railColumnActive({ hash: chatHash, chosen: { id: chat.id, hash: chatHash } }), 'chat', 'and the column keeps showing it after the second click')
  assert.equal(railPlanClick({ panelId: apps.id, activeId: apps.id, pinned: { pinned: true, panel: 'apps' } }).pin, 'unset', 'Apps keeps its own toggle')
  // the flyout is still the transient peek: fixed box, its own shell, the same Chat content builder
  const flyout = renderToStaticMarkup(railFlyoutShell(h, { panel: 'chat', theme: 'light', left: 64, top: 108, maxHeight: 400, children: null }))
  assert.match(flyout, /data-hm-flyout="chat"/)
  assert.match(flyout, /class="fixed [^"]*w-\[280px\]/)
})

test('structure: the column body is the SAME component the flyout uses (no re-implementation), other destinations render the original, and the pure module imports no React / window', () => {
  const runtimeSrc = readFileSync(new URL('../web/src/studio/hm/rail-runtime.js', import.meta.url), 'utf8')
  const flyoutSrc = readFileSync(new URL('../web/src/studio/hm/rail-flyout.js', import.meta.url), 'utf8')
  const columnSrc = readFileSync(new URL('../web/src/studio/hm/rail-column.js', import.meta.url), 'utf8')
  const code = text => text.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  // ONE content builder, used by the flyout and by the column; the only call of railChatContent in the runtime
  assert.equal((code(runtimeSrc).match(/railChatContent\(/g) ?? []).length, 1, 'railChatContent is called in exactly one place in the runtime')
  assert.match(runtimeSrc, /const chatBody = \(\{ tab, agent, setTab, setAgent \}\) => railChatContent\(h, \{/)
  assert.match(runtimeSrc, /\? chatBody\(\{ tab, agent, setTab, setAgent \}\)/, 'the flyout host uses it')
  assert.match(runtimeSrc, /children: chatBody\(\{ tab, agent, setTab, setAgent \}\)/, 'the column component uses it')
  // the panel is defined once (the stateful RailChatPanel in rail-flyout.js); the column shell is a wrapper only
  assert.equal((flyoutSrc.match(/function RailChatPanel\(/g) ?? []).length, 1)
  assert.equal((flyoutSrc.match(/function chatPanelTree\(/g) ?? []).length, 1)
  const shell = flyoutSrc.slice(flyoutSrc.indexOf('export function railColumnShell'), flyoutSrc.indexOf('export function RailPinnedPanel'))
  assert.ok(shell.length > 100 && !/peek-chat|Sessions|Roster|compose|chatPanelTree|RailChatPanel/.test(code(shell)), 'the column shell draws no chat markup of its own')
  // no second copy of the panel markup anywhere in the runtime / column modules
  for (const text of [runtimeSrc, columnSrc]) assert.ok(!/rail-peek-chat|peek-chat-tab|data-testid': 'rail-peek/.test(code(text)))
  // the switcher: the ORIGINAL for everything but the pinned Chat, with the SAME props; the sidebar wrapper still renders the original sidebar for other destinations too
  assert.match(runtimeSrc, /decision\.body === RAIL_COLUMN_BODIES\.ours \? h\(RailColumnChat, \{ key: 'rail-column-chat' \}\) : h\(Original, props\)/)
  assert.match(runtimeSrc, /h\(Original, \{ \.\.\.props, width: Math\.max\(0, Number\(props\.width\) - RAIL_WIDTH\) \}\)/, 'the sidebar column keeps rendering the original, 64px narrower')
  assert.match(runtimeSrc, /h\(hostReact\.Fragment, null, h\(Original, props\)/, 'the drawer keeps the original untouched')
  assert.match(runtimeSrc, /railDescribeSource|railWorkspacesDescribe\(\{ swap: workspacesStatus\(\), destination: railColumnActive\(\{ hash, chosen \}\), mode, wide: props\?\.wide \}\)/)
  // the destination comes from the SAME source the rail uses for its active item
  assert.match(runtimeSrc, /const activeId = railActiveId\(\{ route, override: railOverrideFor\(chosen, hash\) \}\)/)
  assert.match(code(columnSrc), /railActiveId\(\{ route: parsePath\(hash\), override: railOverrideFor\(chosen, hash\) \}\)/)
  // the pure half imports no React, window or host object
  assert.ok(!/from 'react'|\bwindow\b|\bdocument\b|require\(/.test(code(columnSrc)))
  assert.deepEqual([...columnSrc.matchAll(/^export (?:const|function) (\w+)/gm)].map(match => match[1]).filter(name => !/^(rail|RAIL_)/.test(name)), [], 'every export is rail-prefixed (sibling-import scanner)')
  // the seat is named in one module only, and the registration branch of main.jsx still never registers into it
  const mode = readFileSync(new URL('../web/src/studio/hm/rail-mode.js', import.meta.url), 'utf8')
  assert.match(mode, /RAIL_WORKSPACES_SEAT = 'sidebar\.workspaces'/)
  assert.ok(!/ctx\.slots\.register\([^)]*sidebar\.workspaces/.test(code(runtimeSrc)), 'never a registration: only the shipped entry\'s component is swapped')
  assert.match(runtimeSrc, /region\.start\(\)/)
})

/* ── plugin-added host sidebar panels ("Plugin Market", ...) move off the sidebar and under the rail's More menu (owner, 2026-12-14) ───────────────────────── */

test('plugin-added sidebar panels: railPluginPanels keeps plugin rows (Plugin Market, ...) in host order and drops host built-ins + Studio\'s own rows', () => {
  assert.deepEqual([...RAIL_HOST_BUILTIN_PANEL_IDS], ['plugins', 'schedules'])
  assert.equal(RAIL_OWN_PANEL_PREFIX, 'hm-')
  const entries = [
    { options: { id: 'plugins', order: 0, label: () => 'Plugins' } },
    { options: { id: 'dsh-market', order: 1, label: () => 'Plugin Market' } },
    { options: { id: 'schedules', order: 10, label: () => 'Automation tasks' } },
    { options: { id: 'hm-command', order: 2, label: () => 'Command' } },
    { options: { id: 'acme-widget', order: 5, label: 'Widgets' } },
    { options: { id: 'late', order: 3, label: 42 } },
    null,
  ]
  assert.deepEqual(railPluginPanels(entries), [
    { id: 'dsh-market', label: 'Plugin Market', order: 1 },
    { id: 'late', label: 'late', order: 3 },
    { id: 'acme-widget', label: 'Widgets', order: 5 },
  ])
  assert.deepEqual(railPluginPanels(null), [])
  assert.deepEqual(railPluginPanels([{ options: { id: 'dsh-market', label: () => { throw new Error('boom') } } }]), [{ id: 'dsh-market', label: 'dsh-market', order: 0 }], 'a throwing label falls back to the id')
  assert.deepEqual(railPluginPanels(entries, { builtinIds: [], ownPrefix: 'zzz-' }).map(panel => panel.id), ['plugins', 'dsh-market', 'hm-command', 'late', 'acme-widget', 'schedules'], 'the exclusions are parameters')
})

test('plugin panels store: re-reads on sidebar.panellist and locale notifications, keeps a stable snapshot when nothing changed, and unsubscribes when the last listener leaves', () => {
  const slotListeners = new Set()
  const localeListeners = new Set()
  let list = [{ options: { id: 'dsh-market', order: 1, label: () => 'Plugin Market' } }]
  const slots = {
    entries: seat => (seat === 'sidebar.panellist' ? list : []),
    subscribe: (seat, fn) => { if (seat === 'sidebar.panellist') slotListeners.add(fn); return () => slotListeners.delete(fn) },
  }
  const locale = { subscribe: fn => { localeListeners.add(fn); return () => localeListeners.delete(fn) } }
  const store = createRailPluginPanelsStore({ slots, locale })
  assert.deepEqual(store.getSnapshot(), [], 'empty before anyone subscribes')
  const seen = []
  const off = store.subscribe(() => seen.push(store.getSnapshot().map(panel => panel.id)))
  assert.deepEqual(store.getSnapshot().map(panel => panel.id), ['dsh-market'])
  list = [...list, { options: { id: 'acme-widget', order: 2, label: 'Widgets' } }]
  for (const fn of [...slotListeners]) fn()
  assert.deepEqual(store.getSnapshot().map(panel => panel.id), ['dsh-market', 'acme-widget'])
  assert.deepEqual(seen.at(-1), ['dsh-market', 'acme-widget'])
  const before = store.getSnapshot()
  for (const fn of [...slotListeners]) fn()
  assert.equal(store.getSnapshot(), before, 'same snapshot object when the list is unchanged')
  for (const fn of [...localeListeners]) fn()
  assert.equal(store.getSnapshot(), before)
  off()
  assert.equal(slotListeners.size, 0); assert.equal(localeListeners.size, 0)
  assert.deepEqual(createRailPluginPanelsStore({ slots: null }).getSnapshot(), [], 'no slots: an empty list, never a throw')
})

test('More menu: plugin-added panels are rows under More (panel:<id>), carry their host panel id, and unavailable ones are disabled with a reason', () => {
  const model = railMoreModel({
    plugins: READY, automation: READY, browse: READY, create: READY,
    panels: [
      { id: 'dsh-market', label: 'Plugin Market', available: true },
      { id: 'acme-widget', label: 'Widgets', available: false, reason: 'The host layout service is not available in this runtime, so this panel cannot be opened from here.' },
    ],
  })
  assert.deepEqual(model.rows.map(row => row.id), ['plugins', 'automation-tasks', 'panel:dsh-market', 'panel:acme-widget'])
  const market = railMorePick(model, 'panel:dsh-market')
  assert.equal(market.label, 'Plugin Market'); assert.equal(market.panelId, 'dsh-market'); assert.equal(market.submenu, null)
  assert.equal(railMorePick(model, 'panel:acme-widget'), null, 'a disabled row is not pickable')
  assert.equal(model.rows[3].disabled, true); assert.ok(model.rows[3].reason.length > 5)
  assert.equal(railMoreModel({ plugins: READY, automation: READY, browse: READY, create: READY }).rows.length, 2, 'no panels: unchanged')
})

test('host rows plan: plugin panel rows (Plugin Market, ...) are hidden by their accessible label when the More menu can offer them (layout.selectPanel) and :has() exists', () => {
  const real = railHostRowsDescribe(realHostColumn())
  const navs = [{ label: 'Global panels', buttons: [...real[0].buttons, { label: 'Plugin Market', haspopup: '', depth: 1 }, { label: 'Deep plugin', haspopup: '', depth: 2 }] }]
  const plan = railHostRowsPlan({ navs, can: { ...ALL_CAN, panels: true }, hasSupport: true, pluginLabels: ['Plugin Market', 'Deep plugin', 'Removed plugin'] })
  assert.ok(plan.css.includes('[data-hm-host-sidebar] nav[aria-label="Global panels"] > :has(> button[aria-label="Plugin Market"]) { display: none !important; }'))
  assert.deepEqual(plan.hiddenPanels, ['Plugin Market'], 'a row at the wrong depth or not in the host nav is not hidden')
  assert.ok(!/hHd|_panelEntry/.test(plan.css), 'no hashed CSS-module class names')
  assert.deepEqual(railHostRowsPlan({ navs, can: { ...ALL_CAN, panels: false }, hasSupport: true, pluginLabels: ['Plugin Market'] }).hiddenPanels, [], 'not hidden when More cannot select it')
  assert.deepEqual(railHostRowsPlan({ navs, can: { ...ALL_CAN, panels: true }, hasSupport: false, pluginLabels: ['Plugin Market'] }).hiddenPanels, [], 'no :has(): nothing hidden')
})

test('More runtime: a plugin-added panel row (Plugin Market) selects its host panel through layout.selectPanel and closes the menu', () => {
  const store = { getSnapshot: () => [{ id: 'dsh-market', label: 'Plugin Market', order: 1 }], subscribe: () => () => {} }
  const { calls, runtime } = moreEnv({ pluginPanels: store })
  const model = runtime.more.modelFor(false)
  assert.deepEqual(model.rows.map(row => row.id), ['plugins', 'automation-tasks', 'panel:dsh-market', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'])
  runtime.more.toggle({ detail: 1 }); assert.equal(runtime.more.state().open, true)
  runtime.more.pick(model, 'panel:dsh-market')
  assert.deepEqual(calls.splice(0), [['layout.selectPanel', 'dsh-market']])
  assert.equal(runtime.more.state().open, false)
})

test('More runtime: a plugin panel row is disabled with a reason when the host has no layout.selectPanel, and picking it calls nothing', () => {
  const store = { getSnapshot: () => [{ id: 'dsh-market', label: 'Plugin Market', order: 1 }], subscribe: () => () => {} }
  const { calls, runtime } = moreEnv({ pluginPanels: store, services: { layout: null } })
  const model = runtime.more.modelFor(false)
  const row = model.rows.find(candidate => candidate.id === 'panel:dsh-market')
  assert.equal(row.disabled, true); assert.match(row.reason, /layout/)
  runtime.more.pick(model, 'panel:dsh-market'); assert.deepEqual(calls, [])
})

test('host rows through the wrapper: a plugin-added panel row (Plugin Market) is hidden by its label rule, driven by the plugin panel store', () => {
  const column = realHostColumn()
  const nav = column.children[1].children[0].children[0].children[0]
  nav.children.push(el('div', {}, [el('button', { 'aria-label': 'Plugin Market' })]))
  const store = { getSnapshot: () => [{ id: 'dsh-market', label: 'Plugin Market', order: 1 }], subscribe: () => () => {} }
  const env = fakeEnv({ layout: { toggleSidebar: noop, selectPanel: noop }, width: 1440 })
  env.win.CSS = { supports: () => true }
  const real = createHostBridge()
  for (const [name, value] of Object.entries({ layout: { selectPanel: noop, toggleSidebar: noop }, pluginNavigation: { openList: noop }, uiWorkspace: { startSession: noop } })) if (value !== null) real.provide(name, () => value)
  const seen = new Set()
  const hostReact = { ...React, useLayoutEffect: undefined, useEffect: fn => { const key = String(fn); if (!seen.has(key)) { seen.add(key); fn() } }, useRef: () => ({ current: column }) }
  const wrapper = createRailRuntime({ hostReact, ReactDOM: env.ReactDOM, bridge: real, win: env.win, doc: env.doc, badges: railBadges(), pluginPanels: store }).makeWrapper(Original)
  const html = renderToStaticMarkup(h(wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.match(html, /:has\(&gt; button\[aria-label=&quot;Plugin Market&quot;\]\)|:has\(> button\[aria-label="Plugin Market"\]\)/, 'the plugin row is hidden by label')
  assert.match(html, /:has\(&gt; button\[aria-label=&quot;Plugins&quot;\]\)|:has\(> button\[aria-label="Plugins"\]\)/, 'the built-in rows are still hidden')
  const without = createRailRuntime({ hostReact, ReactDOM: env.ReactDOM, bridge: real, win: env.win, doc: env.doc, badges: railBadges() }).makeWrapper(Original)
  const plain = renderToStaticMarkup(h(without, { collapsed: false, width: 280, drawer: false }))
  assert.ok(!plain.includes('Plugin Market'), 'no plugin panels in the store: no rule for them')
})
