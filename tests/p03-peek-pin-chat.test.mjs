// Peek / pin / Chat panel (owner spec v2): the website's rail hover-peek state machine, the per-panel pin, and the pure Chat model (Inbox / DMs / Channels,
// search, compose menu, starred sessions). The last two tests render the panel with the website's React to pin the switch-above-search order. Dark mode: N/A (no UI).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import { NATIVE_PANELS } from '../web/src/studio/hm/native-panels.js'
import { PEEK_CLOSE_GRACE_MS, peekCreateStore, peekDismissReasons, peekKnownPanels, peekPanelsWithFlyout, peekRequestDetail, peekStore } from '../web/src/studio/hm/peek-store.js'
import { pinCreateStore, pinStore, pinnablePanels } from '../web/src/studio/hm/pin-store.js'
import {
  CHAT_MENU_EMPTY, chatMenuAgentReason, chatMenuComposeRows, chatMenuGroupsReason, chatMenuInboxRows, chatMenuModel, chatMenuSearchPlaceholder, chatMenuTabs,
} from '../web/src/studio/hm/chat-menu.js'
import { chatStarStore, chatStarsCreate, chatStarsKey, chatStarsParse, chatStarsToggle } from '../web/src/studio/hm/chat-stars.js'
import { railChatContent } from '../web/src/studio/hm/rail-flyout.js'
import { railChatModel } from '../web/src/studio/hm/rail-model.js'
import { provideClient } from '../web/src/studio/context.js'

/** A fake clock: timers fire only when the test advances time. */
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: now + ms }); return id },
    clearTimeout: id => { timers.delete(id) },
    tick(ms) {
      now += ms
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn() }
    },
    pending: () => timers.size,
  }
}
function rig(context = {}) {
  const clock = fakeClock()
  const pointer = { overFlyout: false, overPanel: false, popperOpen: false, ...context }
  const store = peekCreateStore({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, pointerContext: () => pointer })
  return { clock, pointer, store }
}

/* ── peek state machine ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('peek: starts closed on the apps panel; the panel lists are derived from the rail, only apps and chat announce a flyout', () => {
  const { store } = rig()
  assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'apps' })
  assert.deepEqual([...peekKnownPanels], NATIVE_PANELS.map(panel => panel.rail))
  assert.deepEqual([...peekPanelsWithFlyout], ['apps', 'chat'])
  assert.equal(PEEK_CLOSE_GRACE_MS, 180)
  assert.ok(Object.isFrozen(store.getState()) && Object.isFrozen(peekKnownPanels))
})

test('peek: openPeek sets {open, sticky, panel}; an unknown panel is ignored; closePeek keeps the panel and clears sticky', () => {
  const { store } = rig()
  assert.equal(store.openPeek(false, 'chat'), true)
  assert.deepEqual(store.getState(), { open: true, sticky: false, panel: 'chat' })
  store.openPeek(true, 'apps')
  assert.deepEqual(store.getState(), { open: true, sticky: true, panel: 'apps' })
  assert.equal(store.openPeek(true, 'nope'), false)
  assert.deepEqual(store.getState(), { open: true, sticky: true, panel: 'apps' }, 'an unknown panel changed nothing')
  store.openPeek(false, 'team')
  assert.equal(store.getState().panel, 'team', 'any rail id can be named')
  store.openPeek(true, 'chat')
  store.closePeek()
  assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'chat' })
  store.openPeek(false)
  assert.equal(store.getState().panel, 'apps', 'the panel defaults to apps')
})

test('peek: a hover leave closes after exactly the 180 ms grace, not before', () => {
  const { store, clock } = rig()
  store.openPeek(false, 'chat')
  store.schedulePeekClose()
  assert.equal(store.hasPendingClose(), true)
  clock.tick(179)
  assert.equal(store.getState().open, true, 'still open at 179 ms')
  clock.tick(1)
  assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'chat' })
  assert.equal(store.hasPendingClose(), false)
})

test('peek: cancelPeekClose across the rail->panel gap keeps it open; re-arming restarts the full grace; scheduling twice leaves one timer', () => {
  const { store, clock } = rig()
  store.openPeek(false, 'apps')
  store.schedulePeekClose()
  clock.tick(100)
  store.cancelPeekClose()
  clock.tick(1000)
  assert.equal(store.getState().open, true, 'the pointer reached the panel: no close')
  assert.equal(clock.pending(), 0)
  store.schedulePeekClose()
  clock.tick(100)
  store.schedulePeekClose()
  assert.equal(clock.pending(), 1, 'one timer, never two')
  clock.tick(100)
  assert.equal(store.getState().open, true, 'the second leave restarted the 180 ms')
  clock.tick(80)
  assert.equal(store.getState().open, false)
  store.openPeek(false, 'apps')
  store.schedulePeekClose()
  store.openPeek(false, 'chat')
  assert.equal(clock.pending(), 0, 'opening again cancels a pending close')
  clock.tick(500)
  assert.deepEqual(store.getState(), { open: true, sticky: false, panel: 'chat' })
})

test('peek: the close is SKIPPED while the pointer is over the flyout or the panel, and the NEXT real leave re-arms it', () => {
  for (const key of ['overFlyout', 'overPanel']) {
    const { store, clock, pointer } = rig()
    store.openPeek(false, 'apps')
    pointer[key] = true
    store.schedulePeekClose()
    clock.tick(180)
    assert.equal(store.getState().open, true, `${key}: skipped`)
    assert.equal(store.hasPendingClose(), false, 'the timer does not loop: a skipped close waits for the next leave')
    clock.tick(5000)
    assert.equal(store.getState().open, true)
    pointer[key] = false
    store.schedulePeekClose()
    clock.tick(180)
    assert.equal(store.getState().open, false, `${key}: the next leave closed it`)
  }
})

test('peek: an open popper/dialog (a menu opened FROM the flyout) keeps it open, and the NEXT leave re-arms', () => {
  const { store, clock, pointer } = rig({ popperOpen: true })
  store.openPeek(false, 'apps')
  store.schedulePeekClose()
  clock.tick(180)
  assert.equal(store.getState().open, true, 'the menu would be unmounted under the pointer')
  pointer.popperOpen = false
  store.schedulePeekClose()
  clock.tick(179)
  assert.equal(store.getState().open, true)
  clock.tick(1)
  assert.equal(store.getState().open, false)
})

test('peek: a missing or throwing pointerContext never keeps it open or crashes the timer', () => {
  const clock = fakeClock()
  const bare = peekCreateStore({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout })
  bare.openPeek(false, 'chat'); bare.schedulePeekClose(); clock.tick(180)
  assert.equal(bare.getState().open, false)
  const broken = peekCreateStore({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, pointerContext: () => { throw new Error('no document') } })
  broken.openPeek(false, 'chat'); broken.schedulePeekClose(); clock.tick(180)
  assert.equal(broken.getState().open, false)
})

test('peek: a sticky peek (focus/keyboard/touch) ignores the timer entirely', () => {
  const { store, clock } = rig()
  store.openPeek(true, 'chat')
  store.schedulePeekClose()
  clock.tick(10_000)
  assert.deepEqual(store.getState(), { open: true, sticky: true, panel: 'chat' })
  store.schedulePeekClose()
  clock.tick(10_000)
  assert.equal(store.getState().open, true, 'repeated leaves still do nothing')
})

test('peek: Escape, an outside tap and an item pick each close a sticky peek at once; nothing else dismisses', () => {
  assert.deepEqual([...peekDismissReasons], ['escape', 'outside', 'pick'])
  for (const reason of peekDismissReasons) {
    const { store, clock } = rig({ popperOpen: true })
    store.openPeek(true, 'apps')
    assert.equal(store.dismiss(reason), true, reason)
    assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'apps' }, `${reason}: closed despite sticky and an open popper`)
    assert.equal(store.dismiss(reason), false, 'dismissing a closed peek reports nothing was open')
    assert.equal(clock.pending(), 0)
  }
  const { store } = rig()
  store.openPeek(true, 'chat')
  assert.equal(store.dismiss('whatever'), false, 'an unknown reason does nothing')
  assert.equal(store.getState().open, true)
})

test('peek: entering the flyout makes it static (sticky) and cancels the grace; leaving it closes at once', () => {
  const { store, clock } = rig()
  store.openPeek(false, 'chat')
  store.schedulePeekClose()
  store.enterFlyout()
  assert.deepEqual(store.getState(), { open: true, sticky: true, panel: 'chat' })
  assert.equal(clock.pending(), 0)
  store.leaveFlyout()
  assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'chat' })
})

test('peek: the rail request (the website listener): open applies only to apps/chat, never on mobile; a close request always arms the grace', () => {
  const { store, clock } = rig()
  assert.deepEqual(peekRequestDetail(true, true, 'chat'), { open: true, sticky: true, panel: 'chat' })
  assert.equal(store.handleRequest(peekRequestDetail(true, false, 'chat')), true)
  assert.deepEqual(store.getState(), { open: true, sticky: false, panel: 'chat' })
  assert.equal(store.handleRequest({ open: true }), true, 'no panel means apps')
  assert.equal(store.getState().panel, 'apps')
  assert.equal(store.handleRequest(peekRequestDetail(true, false, 'inbox')), false, 'inbox has no flyout yet')
  assert.equal(store.getState().panel, 'apps')
  assert.equal(store.handleRequest(peekRequestDetail(true, false, 'chat'), { mobile: true }), false, 'mobile never peeks')
  assert.equal(store.handleRequest(null), false)
  assert.equal(store.handleRequest(peekRequestDetail(false)), true)
  clock.tick(180)
  assert.equal(store.getState().open, false)
})

test('peek: subscribe / unsubscribe semantics: notified once per REAL change, not on no-ops, unsubscribe is idempotent, the snapshot is stable until a change', () => {
  const { store, clock } = rig()
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  const first = store.getState()
  store.closePeek()
  assert.equal(calls, 0, 'closing a closed peek is a no-op')
  assert.equal(store.getState(), first, 'same snapshot object')
  store.openPeek(false, 'apps'); assert.equal(calls, 1)
  store.openPeek(false, 'apps'); assert.equal(calls, 1, 'identical open: no notification')
  store.openPeek(true, 'apps'); assert.equal(calls, 2, 'sticky flip is a change')
  assert.notEqual(store.getState(), first)
  store.closePeek(); assert.equal(calls, 3)
  assert.equal(store.subscriberCount(), 1)
  off(); off()
  assert.equal(store.subscriberCount(), 0)
  store.openPeek(false, 'chat'); store.schedulePeekClose(); clock.tick(180)
  assert.equal(calls, 3, 'an unsubscribed listener hears nothing')
  let unsubscribedDuring = 0
  const other = store.subscribe(() => { unsubscribedDuring += 1; other() })
  store.openPeek(true, 'chat'); store.closePeek()
  assert.equal(unsubscribedDuring, 1, 'a listener may unsubscribe itself while being notified')
  assert.equal(typeof store.subscribe(null), 'function', 'a non-function listener is ignored safely')
})

test('peek: reset clears state and the timer but keeps subscribers; the module store is wired through configure (injected clock, nothing read at import)', () => {
  const { store, clock } = rig()
  let calls = 0
  store.subscribe(() => { calls += 1 })
  store.openPeek(true, 'chat'); store.schedulePeekClose()
  store.reset()
  assert.deepEqual(store.getState(), { open: false, sticky: false, panel: 'apps' })
  assert.equal(clock.pending(), 0)
  assert.equal(calls, 2)
  const module = fakeClock()
  peekStore.configure({ setTimeout: module.setTimeout, clearTimeout: module.clearTimeout, pointerContext: () => ({}) })
  peekStore.openPeek(false, 'chat'); peekStore.schedulePeekClose(); module.tick(180)
  assert.equal(peekStore.getState().open, false)
  peekStore.reset()
})

/* ── pin ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('pin: starts unpinned with no panel; the boolean and the per-panel pin agree; unpinning forgets the panel', () => {
  const store = pinCreateStore()
  assert.deepEqual(store.getState(), { pinned: false, panel: null })
  assert.deepEqual([...pinnablePanels], ['apps', 'chat'])
  assert.equal(store.setPinnedPanel('chat'), true)
  assert.deepEqual(store.getState(), { pinned: true, panel: 'chat' })
  assert.equal(store.isPinned(), true); assert.equal(store.isPinned('chat'), true); assert.equal(store.isPinned('apps'), false)
  assert.equal(store.setPinnedPanel('apps'), true, 'another entry switches the pin')
  assert.equal(store.getState().panel, 'apps')
  assert.equal(store.setPinnedPanel('inbox'), false, 'a panel without a left panel cannot be pinned')
  assert.equal(store.getState().panel, 'apps')
  assert.equal(store.setPinned(false), true)
  assert.deepEqual(store.getState(), { pinned: false, panel: null })
  assert.equal(store.setPinned(false), false, 'no-op')
  assert.equal(store.setPinned(true), true, 'the shell toggle can pin without naming a panel')
  assert.deepEqual(store.getState(), { pinned: true, panel: null })
  store.toggle()
  assert.deepEqual(store.getState(), { pinned: false, panel: null })
})

test('pin: clicking the SAME entry again while it is pinned unpins it; a different entry re-pins; a bad id changes nothing', () => {
  const store = pinCreateStore()
  assert.equal(store.toggleEntry('apps'), true)
  assert.deepEqual(store.getState(), { pinned: true, panel: 'apps' })
  assert.equal(store.toggleEntry('apps'), true)
  assert.deepEqual(store.getState(), { pinned: false, panel: null })
  store.toggleEntry('chat'); store.toggleEntry('apps')
  assert.deepEqual(store.getState(), { pinned: true, panel: 'apps' })
  assert.equal(store.toggleEntry('team'), false)
  assert.deepEqual(store.getState(), { pinned: true, panel: 'apps' })
  store.setPinned(true); store.setPinned(false); store.toggleEntry('chat')
  assert.deepEqual(store.getState(), { pinned: true, panel: 'chat' })
  const generic = pinCreateStore(); generic.setPinned(true)
  generic.toggleEntry('chat')
  assert.deepEqual(generic.getState(), { pinned: true, panel: 'chat' }, 'a boolean-only pin adopts the clicked entry instead of unpinning')
})

test('pin: a hover peek and a pin NEVER change each other, in either direction', () => {
  const clock = fakeClock()
  const peek = peekCreateStore({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, pointerContext: () => ({}) })
  const pin = pinCreateStore()
  const seen = { peek: 0, pin: 0 }
  peek.subscribe(() => { seen.peek += 1 }); pin.subscribe(() => { seen.pin += 1 })
  pin.toggleEntry('apps')
  assert.deepEqual(peek.getState(), { open: false, sticky: false, panel: 'apps' }); assert.equal(seen.peek, 0)
  peek.openPeek(false, 'chat')
  assert.deepEqual(pin.getState(), { pinned: true, panel: 'apps' }, 'peeking chat while apps is pinned does not touch the pin'); assert.equal(seen.pin, 1)
  peek.schedulePeekClose(); clock.tick(180); peek.openPeek(true, 'apps'); peek.dismiss('pick'); peek.dismiss('escape')
  assert.deepEqual(pin.getState(), { pinned: true, panel: 'apps' })
  assert.equal(seen.pin, 1)
  const peekBefore = peek.getState()
  pin.toggleEntry('apps'); pin.toggleEntry('chat'); pin.setPinned(false)
  assert.equal(peek.getState(), peekBefore, 'pin changes leave the peek snapshot untouched')
  peek.openPeek(true, 'chat')
  pin.reset(); peek.reset()
  assert.equal(seen.peek, 6, 'open, timed close, sticky open, pick, sticky open, reset: six real changes, none caused by the pin')
})

test('pin: the module store survives a remount (a component unsubscribing and a new one subscribing sees the same pin)', () => {
  pinStore.reset()
  const first = pinStore.subscribe(() => {})
  pinStore.toggleEntry('chat')
  first() // the component unmounts (navigation)
  let mounted = null
  const second = pinStore.subscribe(() => {})
  mounted = pinStore.getState() // the new layout mounts and reads the store
  assert.deepEqual(mounted, { pinned: true, panel: 'chat' })
  second()
  assert.equal(pinStore.subscriberCount(), 0)
  pinStore.reset()
  assert.deepEqual(pinStore.getState(), { pinned: false, panel: null })
})

test('pin: subscribe notifies once per real change, unsubscribes cleanly, and the snapshot is stable', () => {
  const store = pinCreateStore()
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  const first = store.getState()
  store.setPinned(false); store.reset(); store.setPinnedPanel(null)
  assert.equal(calls, 0); assert.equal(store.getState(), first)
  store.toggleEntry('apps'); store.toggleEntry('apps'); store.toggleEntry('chat')
  assert.equal(calls, 3)
  off(); off()
  store.toggleEntry('chat')
  assert.equal(calls, 3)
  assert.equal(typeof store.subscribe(undefined), 'function')
})

/* ── Chat panel (owner spec v2, 2026-12-13): switch first, then the search box + compose menu, then Inbox | DMs | Channels (Sessions) or People | Agents
      (Roster). The pure model is exercised here; the rendered order and the real filter are checked at the end. ─────────────────────────────────────── */
const PEOPLE = [
  { id: 'u-avery', name: 'Avery Quinn', kind: 'human', role: 'Clinic lead', group: 'Clinical Ops' },
  { id: 'u-rowan', name: 'Rowan Ellis', kind: 'human', role: 'Nurse', group: 'Clinical Ops' },
  { id: 'a-chief', name: 'Chief of Staff', kind: 'agent', role: 'chief', group: 'Clinical Ops' },
  { id: 'a-cred', name: 'Credentialing Agent', kind: 'agent', role: 'credentialing', group: 'Clinical Ops' },
  { id: 'u-pat', name: 'Pat Doe', kind: 'human', role: 'Billing', group: 'Back Office' },
  { id: 'a-solo', name: 'Solo Agent', kind: 'agent', role: 'helper' },
]
const SESSIONS = [
  { id: 's1', title: 'Audit expiring licenses', agentId: 'a-chief', workspaceId: 'ws-a', workspaceName: 'Rivera Aesthetics', updatedAt: '2026-12-10T10:00:00Z' },
  { id: 's2', title: 'Payer enrollment', agentId: 'a-chief', workspaceId: 'ws-b', workspaceName: 'Downtown Center', updatedAt: '2026-12-12T09:30:00Z' },
  { id: 's3', title: 'Intake backlog', agentId: 'a-chief', workspaceId: 'ws-a', workspaceName: 'Rivera Aesthetics', updatedAt: '2026-12-11T08:00:00Z' },
  { id: 's4', title: 'Other agent chat', agentId: 'a-cred', workspaceId: 'ws-a', workspaceName: 'Rivera Aesthetics', updatedAt: '2026-12-13T08:00:00Z' },
  { id: 's5', title: '', agentId: 'a-chief', workspaceId: 'ws-b', workspaceName: 'Downtown Center', updatedAt: 'not a date' },
]
const CHANNELS = [{ id: 'c-general', name: 'General' }, { id: 'c-ops', name: 'Operations' }]
const clone = value => JSON.parse(JSON.stringify(value))
const sectionOf = (model, id) => model.sections.find(section => section.id === id)

test('chat panel: tabs name Sessions and Roster and mark exactly the selected one; an unknown tab falls back to Sessions', () => {
  assert.deepEqual(chatMenuTabs.map(tab => tab.id), ['sessions', 'roster'])
  assert.deepEqual(chatMenuModel({ tab: 'roster' }).tabs, [{ id: 'sessions', label: 'Sessions', selected: false }, { id: 'roster', label: 'Roster', selected: true }])
  assert.deepEqual(chatMenuModel({ tab: 'sessions' }).tabs.map(tab => tab.selected), [true, false])
  assert.deepEqual(chatMenuModel({ tab: 'bogus' }).tabs.map(tab => tab.selected), [true, false])
  assert.deepEqual(chatMenuModel().tabs.map(tab => tab.selected), [true, false])
})

test('chat panel (Sessions): Inbox first (the owner\'s row order), then DMs (every session, newest first), then Channels; a real channel is listed', () => {
  const model = chatMenuModel({ tab: 'sessions', people: PEOPLE, sessions: SESSIONS, channels: CHANNELS })
  assert.deepEqual(model.sections.map(section => section.label), ['Inbox', 'DMs', 'Channels'], 'the Inbox block replaces the website\'s "Shortcuts"')
  assert.deepEqual(sectionOf(model, 'inbox').rows.map(row => row.label), ['Approvals', 'Starred', '@Mentions', 'Assigned to me'])
  assert.deepEqual(sectionOf(model, 'inbox').rows.map(row => row.kind), ['inbox', 'inbox', 'inbox', 'inbox'])
  assert.deepEqual(sectionOf(model, 'dms').rows.map(row => row.id), ['s4', 's2', 's3', 's1', 's5'], 'newest first, an undated session last')
  assert.equal(sectionOf(model, 'dms').rows[0].kind, 'session')
  assert.equal(sectionOf(model, 'dms').rows[0].label, 'Other agent chat')
  assert.equal(sectionOf(model, 'dms').rows.at(-1).label, 'Untitled session')
  assert.deepEqual(sectionOf(model, 'channels').rows.map(row => [row.label, row.kind]), [['General', 'channel'], ['Operations', 'channel']])
  assert.equal(model.empty, null)
  assert.equal(model.agent, null)
  assert.deepEqual(chatMenuInboxRows.map(row => row.id), ['approvals', 'starred', 'mentions', 'assigned'])
})

test('chat panel: an Inbox row badge is printed ONLY from a real count - never invented, and no number when there is nothing to count', () => {
  const rows = counts => Object.fromEntries(sectionOf(chatMenuModel({ sessions: SESSIONS, counts }), 'inbox').rows.map(row => [row.id, row.badge]))
  assert.deepEqual(rows({}), { approvals: '', starred: '', mentions: '', assigned: '' }, 'no data: no numbers at all')
  assert.deepEqual(rows({ approvals: 2, assigned: 3, mentions: 4 }), { approvals: '2', starred: '', mentions: '4', assigned: '3' })
  assert.deepEqual(rows({ inbox: 5 }), { approvals: '5', starred: '', mentions: '', assigned: '' }, 'the rail inbox count is accepted under its own name')
  assert.deepEqual(rows({ approvals: 0, assigned: 0 }), { approvals: '', starred: '', mentions: '', assigned: '' }, 'zero is nothing to count, not "0"')
  for (const junk of [NaN, -2, 'lots', Infinity, null, undefined, {}]) {
    assert.deepEqual(rows({ approvals: junk, assigned: junk, mentions: junk }), { approvals: '', starred: '', mentions: '', assigned: '' }, `junk ${String(junk)} prints no number`)
  }
  const starred = Object.fromEntries(sectionOf(chatMenuModel({ sessions: SESSIONS, starred: ['s1', 's3'] }), 'inbox').rows.map(row => [row.id, row.badge]))
  assert.equal(starred.starred, '2', 'the starred count is the sessions this browser really starred')
  assert.equal(starred.approvals, '')
  const ghost = Object.fromEntries(sectionOf(chatMenuModel({ sessions: SESSIONS, starred: ['gone', 's1'] }), 'inbox').rows.map(row => [row.id, row.badge]))
  assert.equal(ghost.starred, '1', 'a starred id the host cannot list is not counted as a session')
})

test('chat panel: selecting an Inbox row gives a truthfully populated list or a line saying what is missing', () => {
  const starred = chatMenuModel({ sessions: SESSIONS, starred: ['s1', 's3'], inbox: 'starred' })
  const starRow = sectionOf(starred, 'inbox').rows.find(row => row.id === 'starred')
  assert.equal(starRow.selected, true)
  assert.deepEqual(starRow.detail.rows.map(row => row.id), ['s3', 's1'], 'the browser\'s starred sessions, newest first')
  assert.ok(starRow.detail.rows.every(row => row.kind === 'session' && row.starred === true))
  assert.equal(sectionOf(starred, 'inbox').rows.filter(row => row.selected).length, 1, 'exactly one Inbox row is selected')
  const none = sectionOf(chatMenuModel({ sessions: SESSIONS, inbox: 'starred' }), 'inbox').rows.find(row => row.id === 'starred')
  assert.match(none.detail.text, /No starred sessions yet/)
  const mentions = sectionOf(chatMenuModel({ sessions: SESSIONS, inbox: 'mentions' }), 'inbox').rows.find(row => row.id === 'mentions')
  assert.equal(mentions.detail.text, CHAT_MENU_EMPTY.mentions)
  assert.match(mentions.detail.text, /not tracked/)
  const assigned = sectionOf(chatMenuModel({ sessions: SESSIONS, inbox: 'assigned' }), 'inbox').rows.find(row => row.id === 'assigned')
  assert.equal(assigned.detail.text, CHAT_MENU_EMPTY.assigned)
  assert.match(assigned.detail.text, /cannot read the board/)
  const counted = sectionOf(chatMenuModel({ sessions: SESSIONS, counts: { assigned: 3 }, inbox: 'assigned' }), 'inbox').rows.find(row => row.id === 'assigned')
  assert.match(counted.detail.text, /3 cards are assigned to you/)
  const approvals = sectionOf(chatMenuModel({ sessions: SESSIONS, counts: { approvals: 2 }, inbox: 'approvals' }), 'inbox').rows.find(row => row.id === 'approvals')
  assert.match(approvals.detail.text, /2 approvals need your review/)
  assert.match(approvals.detail.text, /not connected in this preview/)
  assert.equal(sectionOf(chatMenuModel({ sessions: SESSIONS, counts: { approvals: 0 }, inbox: 'approvals' }), 'inbox').rows.find(row => row.id === 'approvals').detail.text, 'Nothing needs your approval.')
})

test('chat panel search: sessions filter by title, channels by name; the Inbox shortcuts stay; a non-match says so truthfully and clearing restores every row', () => {
  const sessions = chatMenuModel({ sessions: SESSIONS, channels: CHANNELS, query: 'payer' })
  assert.deepEqual(sectionOf(sessions, 'dms').rows.map(row => row.id), ['s2'])
  assert.equal(sectionOf(sessions, 'inbox').rows.length, 4, 'the Inbox shortcuts are navigation, not search results')
  assert.deepEqual(sessions.search, { query: 'payer', active: true, placeholder: chatMenuSearchPlaceholder, empty: 'Nothing matches "payer".' })
  const channel = chatMenuModel({ sessions: SESSIONS, channels: CHANNELS, query: 'oper' })
  assert.deepEqual(sectionOf(channel, 'channels').rows.map(row => row.label), ['Operations'])
  assert.deepEqual(sectionOf(channel, 'dms').rows, [])
  assert.equal(sectionOf(channel, 'dms').empty, 'No sessions match "oper".')
  const none = chatMenuModel({ sessions: SESSIONS, channels: CHANNELS, query: 'zzz' })
  assert.deepEqual(none.empty, { reason: 'Nothing matches "zzz".' })
  assert.equal(sectionOf(none, 'dms').empty, 'No sessions match "zzz".')
  assert.equal(sectionOf(none, 'channels').empty, 'No channels match "zzz".')
  assert.equal(sectionOf(none, 'inbox').rows.length, 4, 'the empty result is stated, and the shortcuts are still there')
  const cleared = chatMenuModel({ sessions: SESSIONS, channels: CHANNELS, query: '' })
  assert.equal(cleared.empty, null)
  assert.equal(cleared.search.active, false)
  assert.equal(cleared.search.empty, '')
  assert.deepEqual(sectionOf(cleared, 'dms').rows.map(row => row.id), ['s4', 's2', 's3', 's1', 's5'], 'clearing restores every row')
  assert.deepEqual(sectionOf(cleared, 'channels').rows.map(row => row.label), ['General', 'Operations'])
  assert.equal(chatMenuModel({ sessions: SESSIONS, query: '  Payer  ' }).search.query, 'Payer', 'the query is trimmed, not invented')
})

test('chat panel search: people and agents filter by name (Roster); no match says so; the selected agent is still marked', () => {
  const model = chatMenuModel({ tab: 'roster', people: PEOPLE, sessions: SESSIONS, selectedAgentId: 'a-chief', query: 'avery' })
  assert.deepEqual(sectionOf(model, 'people').rows.map(row => row.label), ['Avery Quinn'])
  assert.deepEqual(sectionOf(model, 'agents').rows, [])
  assert.equal(sectionOf(model, 'agents').empty, 'No agents match "avery".')
  assert.equal(model.empty, null)
  const agents = chatMenuModel({ tab: 'roster', people: PEOPLE, sessions: SESSIONS, selectedAgentId: 'a-chief', query: 'cred' })
  assert.deepEqual(sectionOf(agents, 'agents').rows.map(row => row.label), ['Credentialing Agent'])
  assert.deepEqual(sectionOf(agents, 'people').rows, [])
  assert.equal(sectionOf(agents, 'people').empty, 'No people match "cred".')
  assert.equal(sectionOf(agents, 'agents').rows[0].selected, false, 'the selected agent is not in this match')
  const none = chatMenuModel({ tab: 'roster', people: PEOPLE, query: 'zzz' })
  assert.deepEqual(none.empty, { reason: 'Nothing matches "zzz".' })
  const marked = chatMenuModel({ tab: 'roster', people: PEOPLE, sessions: SESSIONS, selectedAgentId: 'a-chief', query: 'chief' })
  assert.deepEqual(sectionOf(marked, 'agents').rows.map(row => [row.label, row.selected]), [['Chief of Staff', true]])
})

test('chat panel compose: the owner\'s seven rows in order, with the renames and an honest disabled reason; the standalone "New Session" action is gone', () => {
  const model = chatMenuModel({})
  assert.equal(model.compose.label, 'New')
  assert.deepEqual(model.compose.rows.map(row => row.id), ['new-chat', 'new-agent', 'add-section', 'add-channel', 'channel-coordination', 'templates', 'import'])
  assert.deepEqual(model.compose.rows.map(row => row.label), ['New chat', 'Agent', 'Add section', 'Add channel', 'Channel coordination', 'Templates', 'Import'])
  assert.deepEqual(chatMenuComposeRows.map(row => row.id), ['new-chat', 'new-agent', 'add-section', 'add-channel', 'channel-coordination', 'templates', 'import'], 'the module\'s constant is the same list')
  assert.equal(model.compose.rows[0].disabledReason, '', 'New chat is the real host action (the view disables it only when the host has no starter)')
  assert.equal(model.compose.rows[1].disabledReason, chatMenuAgentReason, 'Agent needs a current preset from the host')
  assert.equal(chatMenuAgentReason, 'Agent folders are not connected in this preview')
  for (const row of model.compose.rows.slice(2)) assert.equal(row.disabledReason, chatMenuGroupsReason, row.id)
  assert.equal(chatMenuGroupsReason, 'HeyMogul chat groups are not connected in this preview')
  for (const row of model.compose.rows) assert.deepEqual(Object.keys(row).sort(), ['disabledReason', 'id', 'label'], 'a compose row is exactly id / label / disabledReason')
  const enabled = chatMenuModel({ selectedAgentId: 'a-chief', people: PEOPLE })
  assert.equal(enabled.compose.rows[1].disabledReason, '', 'an agent selected in the panel is the current preset: the row can run')
  const preset = chatMenuModel({ agentPreset: 'builder' })
  assert.equal(preset.compose.rows[1].disabledReason, '')
  const labels = model.compose.rows.map(row => row.label)
  for (const old of ['New Session', 'New bot', 'New group chat', 'Add department', 'Department coordination']) assert.ok(!labels.includes(old), `"${old}" was renamed`)
})

test('chat panel: DMs and Channels are always present, each with a truthful empty line; the Inbox block is never dropped', () => {
  const blank = chatMenuModel({})
  assert.deepEqual(blank.sections.map(section => section.id), ['inbox', 'dms', 'channels'])
  assert.equal(sectionOf(blank, 'dms').empty, CHAT_MENU_EMPTY.sessions)
  assert.equal(CHAT_MENU_EMPTY.sessions, 'No sessions yet')
  assert.equal(sectionOf(blank, 'channels').empty, CHAT_MENU_EMPTY.channels)
  assert.equal(CHAT_MENU_EMPTY.channels, 'No channels yet')
  assert.equal(blank.empty, null, 'the panel itself is not blank: the sections say what is missing')
  const sessionsOnly = chatMenuModel({ sessions: SESSIONS })
  assert.equal(sectionOf(sessionsOnly, 'channels').empty, 'No channels yet', 'a real session does not hide the (empty) Channels section')
  const channelsOnly = chatMenuModel({ channels: CHANNELS })
  assert.equal(sectionOf(channelsOnly, 'dms').empty, 'No sessions yet')
  assert.deepEqual(sectionOf(channelsOnly, 'channels').rows.map(row => row.label), ['General', 'Operations'])
})

test('chat panel: the Roster tab is people then agents, with the role as secondary text (unchanged by the v2 layout)', () => {
  const model = chatMenuModel({ tab: 'roster', people: PEOPLE, sessions: SESSIONS })
  assert.deepEqual(model.sections.map(section => [section.id, section.rows.map(row => row.label)]), [
    ['people', ['Avery Quinn', 'Rowan Ellis', 'Pat Doe']],
    ['agents', ['Chief of Staff', 'Credentialing Agent', 'Solo Agent']],
  ])
  assert.deepEqual(model.sections[1].rows.map(row => row.secondary), ['chief', 'credentialing', 'helper'])
  assert.equal(model.empty, null)
  const humansOnly = chatMenuModel({ tab: 'roster', people: [PEOPLE[0]] })
  assert.deepEqual(humansOnly.sections.map(section => section.id), ['people'], 'no Agents section is invented')
})

test('chat panel: with an agent selected the Sessions tab shows ONLY that agent\'s sessions, sectioned by workspace, newest first (behaviour kept)', () => {
  const model = chatMenuModel({ tab: 'sessions', people: PEOPLE, sessions: SESSIONS, selectedAgentId: 'a-chief', starred: ['s3'] })
  assert.deepEqual(model.agent, { id: 'a-chief', name: 'Chief of Staff' })
  assert.deepEqual(model.sections.map(section => [section.id, section.label, section.rows.map(row => row.id)]), [
    ['workspace:ws-b', 'Downtown Center', ['s2', 's5']],
    ['workspace:ws-a', 'Rivera Aesthetics', ['s3', 's1']],
  ], 'workspaces ordered by their newest session; undated sessions sort last inside theirs')
  assert.equal(model.sections.flatMap(section => section.rows).some(row => row.id === 's4'), false, 'another agent\'s session is not shown')
  assert.equal(model.sections[1].rows[0].label, 'Intake backlog')
  assert.equal(model.sections[1].rows[0].starred, true, 'a starred session is marked in the agent view too')
  assert.equal(model.sections[1].rows[1].starred, false)
  assert.equal(model.sections[0].rows[1].label, 'Untitled session', 'a missing title is labelled, not left blank')
  assert.equal(model.sections[0].rows[1].secondary, '', 'an unparseable time is not invented')
  assert.ok(model.sections.flatMap(section => section.rows).every(row => row.kind === 'session'))
  const custom = chatMenuModel({ sessions: SESSIONS, selectedAgentId: 'a-cred', formatUpdated: value => `at ${value}` })
  assert.equal(custom.sections[0].rows[0].secondary, 'at 2026-12-13T08:00:00Z', 'the caller can format times')
  assert.equal(custom.agent, null, 'an agent that is not in the people list is not named')
  const roster = chatMenuModel({ tab: 'roster', people: PEOPLE, sessions: SESSIONS, selectedAgentId: 'a-chief' })
  assert.deepEqual(roster.sections[1].rows.map(row => row.selected), [true, false, false], 'the selected agent is marked in the roster')
})

test('chat panel: a session without a workspace name falls back to its id, then to No workspace', () => {
  const model = chatMenuModel({ selectedAgentId: 'a', sessions: [
    { id: 'x1', agentId: 'a', workspaceId: 'ws-1', updatedAt: 3 },
    { id: 'x2', agentId: 'a', updatedAt: 2 },
  ] })
  assert.deepEqual(model.sections.map(section => section.label), ['ws-1', 'No workspace'])
  assert.equal(model.sections[0].rows[0].secondary, '1970-01-01 00:00 UTC', 'a numeric time is epoch ms')
})

test('chat panel: truthful empty states and never an invented row', () => {
  assert.equal(chatMenuModel({}).empty, null, 'the Inbox block is content; DMs / Channels say they are empty')
  assert.equal(chatMenuModel({ tab: 'roster' }).empty.reason, CHAT_MENU_EMPTY.roster)
  for (const junk of [null, 'x', 7, {}]) {
    assert.deepEqual(chatMenuModel({ groups: junk, people: junk, sessions: junk, channels: junk, starred: junk, counts: junk }).sections.map(section => section.id), ['inbox', 'dms', 'channels'])
  }
  assert.deepEqual(chatMenuModel(null).sections.map(section => section.id), ['inbox', 'dms', 'channels'])
  assert.deepEqual(chatMenuModel({ people: [{ id: '', name: 'No id' }, { name: 'Missing' }, null] }).sections.map(section => section.rows.length), [4, 0, 0], 'rows without an id are dropped, not guessed')
  const onlySessions = chatMenuModel({ sessions: SESSIONS })
  assert.equal(onlySessions.empty, null, 'sessions exist: not claimed to be none')
  assert.equal(sectionOf(onlySessions, 'dms').rows[0].id, 's4', 'newest first')
})

test('chat panel: ordering is stable (ties by id, duplicates keep the first), deterministic across calls, and the inputs are never mutated', () => {
  const tied = [
    { id: 'b', title: 'B', agentId: 'a', workspaceId: 'w', updatedAt: '2026-01-01T00:00:00Z' },
    { id: 'a', title: 'A', agentId: 'a', workspaceId: 'w', updatedAt: '2026-01-01T00:00:00Z' },
    { id: 'a', title: 'Duplicate of A', agentId: 'a', workspaceId: 'w', updatedAt: '2030-01-01T00:00:00Z' },
  ]
  const input = { tab: 'sessions', people: PEOPLE, sessions: [...SESSIONS, ...tied], channels: CHANNELS, starred: ['s1'], counts: { approvals: 2 }, query: '', inbox: 'starred' }
  const model = chatMenuModel(input)
  assert.deepEqual(sectionOf(model, 'dms').rows.slice(-3).map(row => row.id), ['a', 'b', 's5'], 'the DM list is ordered by time then id, undated last')
  assert.equal(sectionOf(model, 'dms').rows.find(row => row.id === 'a').label, 'A', 'the first occurrence of a duplicate id wins')
  assert.deepEqual(chatMenuModel(input), model, 'same input, same output')
  const before = clone({ people: PEOPLE, sessions: SESSIONS, channels: CHANNELS, starred: ['s1'], counts: { approvals: 2 } })
  const frozen = {
    people: Object.freeze(PEOPLE.map(Object.freeze)), sessions: Object.freeze(SESSIONS.map(Object.freeze)),
    channels: Object.freeze(CHANNELS.map(Object.freeze)), starred: Object.freeze(['s1']), counts: Object.freeze({ approvals: 2 }), query: 'a',
  }
  for (const extra of [{ tab: 'sessions' }, { tab: 'roster' }, { tab: 'sessions', selectedAgentId: 'a-chief' }, { tab: 'sessions', inbox: 'starred' }]) chatMenuModel({ ...frozen, ...extra })
  assert.deepEqual(clone({ people: PEOPLE, sessions: SESSIONS, channels: CHANNELS, starred: ['s1'], counts: { approvals: 2 } }), before, 'no input array or object changed (frozen inputs did not throw)')
  const out = chatMenuModel({ ...frozen, selectedAgentId: 'a-chief' })
  out.sections[0].rows.push({ id: 'x' }); out.sections.length = 0
  assert.equal(SESSIONS.length, 5, 'output rows are fresh objects, not the input arrays')
  assert.equal(CHANNELS.length, 2)
  const starredSet = new Set(['s1'])
  assert.equal(sectionOf(chatMenuModel({ sessions: SESSIONS, starred: starredSet }), 'dms').rows.find(row => row.id === 's1').starred, true, 'a Set is accepted for starred; it is not changed')
  assert.deepEqual([...starredSet], ['s1'])
})

/* ── the starred-session preference (a local module, storage injected) ─────────────────────────────────────────────────────────────────────────────── */
test('stars: localStorage holds the browser\'s starred session ids; a separate store sees the same value; a corrupt value is "nothing starred"', () => {
  const map = new Map()
  const storage = { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) }
  const store = chatStarsCreate({ storage })
  assert.deepEqual(store.get(), { ids: [], persisted: true })
  store.toggle('s1')
  assert.deepEqual(store.get().ids, ['s1'])
  assert.equal(map.get(chatStarsKey), '["s1"]', 'written under hm.chat.starred as a JSON array')
  store.toggle('s3')
  assert.deepEqual(store.get().ids, ['s1', 's3'])
  store.toggle('s1')
  assert.deepEqual(store.get().ids, ['s3'])
  const second = chatStarsCreate({ storage })
  assert.deepEqual(second.get().ids, ['s3'], 'a new store (a remount) reads the stored preference')
  second.toggle('s2')
  assert.deepEqual(chatStarsCreate({ storage }).get().ids, ['s3', 's2'])
  map.set(chatStarsKey, '{not json')
  assert.deepEqual(chatStarsCreate({ storage }).get().ids, [], 'a corrupt value is empty, never a crash')
  map.set(chatStarsKey, JSON.stringify(['a', 'a', '', 7, null, 'b']))
  assert.deepEqual(chatStarsCreate({ storage }).get().ids, ['a', '7', 'b'], 'junk is dropped and duplicates collapse')
  assert.equal(chatStarsKey, 'hm.chat.starred')
  assert.deepEqual(chatStarsParse(null), []); assert.deepEqual(chatStarsParse('[]'), [])
  assert.deepEqual(chatStarsToggle(['a'], 'a'), [])
  assert.deepEqual(chatStarsToggle(['a'], 'b'), ['a', 'b'])
  assert.deepEqual(chatStarsToggle(['a'], ''), ['a'], 'an empty id changes nothing')
  const ids = ['a']
  chatStarsToggle(ids, 'b')
  assert.deepEqual(ids, ['a'], 'the input array is never changed')
})

test('stars: a storage that refuses leaves the stars in memory and says so (persisted: false); subscribers are notified once per real change', () => {
  const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }
  const store = chatStarsCreate({ storage: broken })
  assert.deepEqual(store.get(), { ids: [], persisted: false })
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  store.toggle('s1')
  assert.deepEqual(store.get(), { ids: ['s1'], persisted: false })
  assert.equal(calls, 1)
  store.toggle('s1')
  assert.equal(calls, 2)
  store.toggle('s1'); store.toggle('s1')
  assert.equal(store.subscriberCount(), 1)
  off(); off()
  store.toggle('s9')
  assert.equal(calls, 4, 'an unsubscribed listener hears nothing')
  assert.equal(typeof store.subscribe(null), 'function', 'a non-function listener is ignored safely')
  const memory = chatStarsCreate()
  memory.toggle('s2')
  assert.deepEqual(memory.get(), { ids: ['s2'], persisted: false }, 'no storage at all: in memory for this tab')
  assert.equal(chatStarStore.get().persisted, false, 'Node has no localStorage: the browser store is honest about it')
  chatStarStore.reset()
})

/* ── the rendered panel: switch ABOVE the search box, then the compose button, then the sections; the search really filters ────────────────────────── */
const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
const React = requireWeb('react')
const { renderToStaticMarkup } = requireWeb('react-dom/server')
const rh = React.createElement

test('chat panel renders: the Sessions | Roster switch is FIRST, the search box directly under it and the compose button beside it, before any section', () => {
  provideClient({ h: rh, React })
  const html = renderToStaticMarkup(railChatContent(rh, { model: railChatModel({}) }))
  const tabsAt = html.indexOf('role="tablist"')
  const searchAt = html.indexOf('data-testid="rail-peek-chat-search"')
  const composeAt = html.indexOf('data-testid="rail-peek-chat-compose"')
  const firstSectionAt = html.indexOf('>Inbox</p>')
  assert.ok(tabsAt >= 0 && searchAt > tabsAt, 'the toggle is above the search bar')
  assert.ok(composeAt > searchAt, 'the + button is to the right of the search box (later in the row)')
  assert.ok(firstSectionAt > composeAt, 'the sections come after the search row')
  assert.match(html, /placeholder="Search sessions, agents and channels"/)
  assert.match(html, /aria-label="New"[^>]*aria-haspopup="menu"|aria-haspopup="menu"[^>]*aria-label="New"/)
  assert.match(html, /id="rail-peek-chat-compose"/)
  assert.ok(!/New Session/.test(html), 'no standalone "New Session" action: it moved into the compose menu')
  for (const label of ['Inbox', 'Approvals', 'Starred', '@Mentions', 'Assigned to me', 'DMs', 'Channels', 'No sessions yet', 'No channels yet']) assert.ok(html.includes(label), label)
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html), 'no hex colours')
  for (const control of html.match(/<button\b[^>]*>/g) ?? []) assert.match(control, /rounded-/)
  for (const [lit, dark] of [['border-slate-200', 'dark:border-slate-700'], ['bg-white', 'dark:bg-slate-900'], ['text-slate-700', 'dark:text-slate-200'], ['text-slate-500', 'dark:text-slate-400']]) assert.ok(html.includes(lit) && html.includes(dark), `${lit} -> ${dark}`)
})

test('chat panel render: a query passed in really filters the DMs it shows (the input state feeds the pure model), and a star is a pressed toggle', () => {
  provideClient({ h: rh, React })
  const sessions = { items: [
    { id: 's1', title: 'Audit expiring licenses', workspaceId: 'w1', updatedAt: 1000 },
    { id: 's2', title: 'Payer enrollment', workspaceId: 'w1', updatedAt: 2000 },
  ] }
  const model = railChatModel({ sessionsSnapshot: sessions })
  const filtered = renderToStaticMarkup(railChatContent(rh, { model, query: 'payer' }))
  assert.ok(filtered.includes('data-testid="peek-session-s2"'))
  assert.ok(!filtered.includes('data-testid="peek-session-s1"'), 'a non-matching session is not drawn')
  assert.match(filtered, /data-testid="rail-peek-chat-search-clear"/)
  assert.match(filtered, /value="payer"/)
  const cleared = renderToStaticMarkup(railChatContent(rh, { model, query: '' }))
  assert.ok(cleared.includes('data-testid="peek-session-s1"') && cleared.includes('data-testid="peek-session-s2"'))
  chatStarStore.reset()
  chatStarStore.toggle('s2')
  const starred = renderToStaticMarkup(railChatContent(rh, { model }))
  assert.match(starred, /data-testid="peek-star-s2"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="peek-star-s2"/)
  assert.match(starred, /aria-label="Unstar Payer enrollment"/)
  assert.match(starred, /data-testid="peek-star-s1"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*data-testid="peek-star-s1"/)
  chatStarStore.reset()
})

test("chat panel render: the compose menu is a 44px-row menu with every disabled row's reason as text; the unresolved-sessions note survives the panel's own re-run", () => {
  provideClient({ h: rh, React })
  const html = renderToStaticMarkup(railChatContent(rh, { model: railChatModel({}), composeOpen: true }))
  const rows = [...html.matchAll(/data-testid="peek-compose-([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(rows, ['new-chat', 'new-agent', 'add-section', 'add-channel', 'channel-coordination', 'templates', 'import'], 'the menu lists the owner\'s seven rows in order')
  assert.equal((html.match(/min-h-\[44px\]/g) ?? []).length >= 7, true, 'each row is a 44px target')
  assert.match(html, /role="menu"[^>]*aria-label="New"|aria-label="New"[^>]*role="menu"/)
  assert.match(html, />New<\/p>/, 'the one-line "New" header')
  assert.ok(html.includes('HeyMogul chat groups are not connected in this preview'), 'every chat-group row says why it is disabled')
  assert.ok(html.includes('Agent folders are not connected in this preview'), 'Agent says why (no current preset in this preview)')
  assert.ok(html.includes('The host does not expose its session starter in this preview.'), 'New chat is disabled in this test host, with the reason')
  assert.match(html, /data-hm-compose-reason="add-section"/)
  for (const control of html.match(/<button\b[^>]*>/g) ?? []) assert.match(control, /rounded-/)
  const partial = railChatModel({ sessionsSnapshot: { ids: ['a', 'b'], byId: { a: { title: 'A' } } } })
  assert.match(renderToStaticMarkup(railChatContent(rh, { model: partial })), /1 session could not be read from the host in this preview/)
})
