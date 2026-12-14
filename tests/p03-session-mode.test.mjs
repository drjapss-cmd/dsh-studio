// Session composition (?hmNav=session): the six destinations are conversation views of ONE dedicated host Session, the host right drawer sits beside the page.
// Pure rules, the host-facing sequence with fakes, the React halves with a fake React, and structural pins of the registrations in main.jsx.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { NATIVE_PANELS, NAV_KEY, NAV_MODES, panelIdForRoute, resolveNavMode } from '../web/src/studio/hm/native-panels.js'
import { parsePath } from '../web/src/studio/hm/routes.js'
import { createHostBridge, wireHostBridge } from '../web/src/studio/hm/host-bridge.js'
import {
  HM_CONVERSATION_STORE_KEY, HM_DRAWER_TABS, HM_PLACEHOLDER_NOTE, HM_SESSION_BLOCK_REASON, HM_SESSION_ID_KEY, HM_SESSION_SERVICES, HM_SESSION_VIEWS, HM_VIEW_PREFIX,
  createHmViewRequests, hmCreateArguments, hmInspectorModel, hmIsSessionMode, hmMergeViewPreference, hmPanelIdForView, hmPlanDedicatedSession, hmPlaceholderModel,
  hmStoredView, hmStudioHeaders, hmViewForPanel, hmViewIdForPanel, hmViewPreferenceKey, hmWorkItemFromHash,
} from '../web/src/studio/hm/session-mode.js'
import { createSessionEnv, createSessionRuntime, hmWhenServices } from '../web/src/studio/hm/session-runtime.js'
import { createInspectorTab, createPlaceholderTab, createSessionRowPanel, createSessionView, hmSwitchPanelFor } from '../web/src/studio/hm/session-views.js'

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')
const memoryStore = (seed = {}) => { const map = new Map(Object.entries(seed)); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)) }, map } }

/* ── pure ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('one view per destination, derived from the single destination list: ids, labels, order; no clash with the host views or the panel ids', () => {
  assert.deepEqual(HM_SESSION_VIEWS.map(view => view.label), ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps'])
  assert.deepEqual(HM_SESSION_VIEWS.map(view => view.panelId), NATIVE_PANELS.map(panel => panel.id))
  assert.deepEqual(HM_SESSION_VIEWS.map(view => view.id), ['hmv-inbox', 'hmv-chat', 'hmv-projects', 'hmv-processes', 'hmv-team', 'hmv-apps'])
  assert.ok(HM_SESSION_VIEWS.every(view => view.id.startsWith(HM_VIEW_PREFIX)))
  assert.equal(new Set(HM_SESSION_VIEWS.map(view => view.id)).size, 6)
  assert.ok(HM_SESSION_VIEWS.every(view => view.order >= 100), 'after the host views (chat 0, trajectory 10, stats 40)')
  for (const view of HM_SESSION_VIEWS) {
    assert.ok(!['chat', 'trajectory', 'stats'].includes(view.id), 'never replaces a shipped view')
    assert.ok(!NATIVE_PANELS.some(panel => panel.id === view.id), 'a view id is not a panel id')
  }
  assert.ok(Object.isFrozen(HM_SESSION_VIEWS))
  assert.equal(hmViewIdForPanel('hm-projects'), 'hmv-projects')
  assert.equal(hmPanelIdForView('hmv-projects'), 'hm-projects')
  assert.equal(hmViewIdForPanel('studio'), '', 'the row-less fallback panel has no view')
  assert.equal(hmPanelIdForView('chat'), '')
  assert.equal(hmViewForPanel('hm-team').label, 'Team')
})

test('the mode is OPT-IN like the others: ?hmNav=session is remembered, the default is the RAIL layout (owner decision 2026-12-13), native is unchanged', () => {
  assert.deepEqual([...NAV_MODES], ['shell', 'native', 'session', 'rail'])
  const kept = memoryStore()
  assert.equal(resolveNavMode({ search: '', storage: kept }), 'rail', 'the default is the Rail composition')
  assert.equal(resolveNavMode({ search: '?hmNav=session', storage: kept }), 'session')
  assert.equal(kept.map.get(NAV_KEY), 'session')
  assert.equal(resolveNavMode({ search: '', storage: kept }), 'session', 'remembered')
  assert.equal(resolveNavMode({ search: '?hmNav=native', storage: kept }), 'native', 'native still works and replaces the memory')
  assert.equal(resolveNavMode({ search: '?hmNav=shell', storage: kept }), 'shell', 'the reference shell is still reachable on request')
  assert.equal(resolveNavMode({ search: '?hmNav=sessions', storage: memoryStore() }), 'rail', 'a near miss never switches anything')
  assert.equal(hmIsSessionMode('session'), true)
  for (const other of ['shell', 'native', '', undefined]) assert.equal(hmIsSessionMode(other), false)
})

test('the persisted view preference is merged, never replaced: the composer draft that lives in the same record survives; garbage becomes a clean record', () => {
  assert.equal(hmViewPreferenceKey('session-abc'), 'dsh.conversation.session-abc')
  assert.equal(HM_CONVERSATION_STORE_KEY, 'dsh.conversation')
  assert.deepEqual(JSON.parse(hmMergeViewPreference('{"draft":"hello","view":"chat"}', 'hmv-inbox')), { draft: 'hello', view: 'hmv-inbox' })
  for (const bad of [null, undefined, '', 'not json', '[1,2]', '"x"', '7']) assert.deepEqual(JSON.parse(hmMergeViewPreference(bad, 'hmv-chat')), { view: 'hmv-chat' }, String(bad))
  assert.equal(hmStoredView('{"view":"hmv-team"}'), 'hmv-team')
  assert.equal(hmStoredView('{"view":"chat"}'), '', 'only OUR views count')
  assert.equal(hmStoredView('nope'), '')
})

test('exactly one dedicated Session: use the remembered one while the host lists it, create only when the list is READABLE and lacks it, otherwise wait', () => {
  assert.deepEqual(hmPlanDedicatedSession({ storedId: 's1', knownIds: ['s0', 's1'] }), { action: 'use', id: 's1' })
  assert.deepEqual(hmPlanDedicatedSession({ storedId: '', knownIds: ['s0'] }), { action: 'create' })
  assert.deepEqual(hmPlanDedicatedSession({ storedId: 'gone', knownIds: ['s0'] }), { action: 'create' }, 'the remembered one was deleted: one replacement')
  assert.equal(hmPlanDedicatedSession({ storedId: 's1', knownIds: null }).action, 'wait', 'never create on a guess')
  assert.equal(hmPlanDedicatedSession({ storedId: 's1', knownIds: [] }).action, 'wait', 'an empty list is "not loaded yet"')
  assert.equal(hmPlanDedicatedSession({ storedId: '', knownIds: ['s0'], creating: true }).action, 'wait', 'creation in flight: no second one')
  assert.equal(hmPlanDedicatedSession().action, 'wait')
  assert.deepEqual(hmCreateArguments([{ workspaceId: 'w1' }, { workspaceId: 'w2' }]), { workspaceId: 'w1' })
  assert.deepEqual(hmCreateArguments([]), {})
  assert.deepEqual(hmCreateArguments(undefined), {})
})

test('a left-row click leaves ONE request for a known view; it expires; it can be cleared; subscribers hear about it and a throwing one does not break the rest', () => {
  let clock = 1000
  const requests = createHmViewRequests({ now: () => clock, ttlMs: 500 })
  const heard = []
  requests.subscribe(() => { throw new Error('bad subscriber') })
  const off = requests.subscribe(() => heard.push(requests.peek()))
  assert.equal(requests.peek(), '')
  assert.equal(requests.request('hmv-projects'), true)
  assert.deepEqual(heard, ['hmv-projects'])
  assert.equal(requests.request('chat'), false, 'a view that is not ours is refused')
  assert.equal(requests.request('hmv-nope'), false)
  assert.equal(requests.peek(), 'hmv-projects', 'peek does not consume')
  clock += 501
  assert.equal(requests.peek(), '', 'expired: a stale request never hijacks a later visit')
  requests.request('hmv-team')
  requests.clear()
  assert.equal(requests.peek(), '')
  off()
  requests.request('hmv-apps')
  assert.deepEqual(heard, ['hmv-projects', 'hmv-team'], 'the unsubscribed listener hears nothing more')
})

test('the Inspector shows the open card from the address and the board state, and says plainly when it cannot', () => {
  const hash = '#hm:/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?view=board&workItem=task-15'
  assert.equal(hmWorkItemFromHash(hash), 'task-15')
  assert.equal(hmWorkItemFromHash('#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox'), '')
  for (const bad of ['', '#other', '#hm:/nonsense', undefined]) assert.equal(hmWorkItemFromHash(bad), '', String(bad))
  assert.equal(hmInspectorModel({}).state, 'none')
  assert.equal(hmInspectorModel({ workItem: 'task-15' }).state, 'loading')
  assert.equal(hmInspectorModel({ workItem: 'task-15', tasks: [], failed: 'HTTP 401' }).state, 'error')
  const tasks = [{ id: 't-1a2b', code: 'DEV-001', title: 'Add login', status: 'dev' }]
  assert.deepEqual(hmInspectorModel({ workItem: 't-1a2b', tasks }), { state: 'found', id: 't-1a2b', code: 'DEV-001', title: 'Add login', status: 'dev', detail: '' })
  assert.equal(hmInspectorModel({ workItem: 'DEV-001', tasks }).state, 'found', 'a card code works too')
  const missing = hmInspectorModel({ workItem: 'task-15', tasks })
  assert.equal(missing.state, 'missing')
  assert.match(missing.detail, /no card with that id/, 'a fixture id is reported as not in the state, never invented')
  assert.deepEqual(hmStudioHeaders(memoryStore({ 'dsh-studio:session': ' tok ' })), { 'x-studio-session': 'tok' })
  assert.deepEqual(hmStudioHeaders(memoryStore()), {})
  assert.deepEqual(hmStudioHeaders({ getItem() { throw new Error('denied') } }), {})
  assert.equal(HM_PLACEHOLDER_NOTE, 'Phase 1 skeleton. Not connected to a model.')
  assert.equal(hmPlaceholderModel('hmSideChat').title, 'Side chat')
  assert.deepEqual(HM_DRAWER_TABS.map(tab => tab.kind), ['hmInspector', 'hmSideChat', 'hmStartHere'])
  assert.equal(new Set(HM_DRAWER_TABS.map(tab => tab.id)).size, 3)
})

/* ── the host-facing sequence, with fakes ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function fakeHost({ ids = ['s0'], failBinding = 0, workspaces = [{ workspaceId: 'w1' }] } = {}) {
  const calls = []
  const state = { ids: [...ids], bound: 0 }
  const registered = []
  const services = {
    sessions: {
      list: { getSnapshot: () => ({ ids: state.ids }) },
      async create(args) { calls.push(['create', args]); await new Promise(resolve => setTimeout(resolve, 5)); const id = `s-new-${calls.filter(call => call[0] === 'create').length}`; state.ids.push(id); return id },
      binding: id => ({ session: { async rename(title) { calls.push(['rename', id, title]) } } }),
    },
    workspaces: { list: { getSnapshot: () => ({ items: workspaces }) } },
    conversation: { blocks: { set: (id, block) => calls.push(['block', id, block]) } },
    layout: { selectPanel: panel => calls.push(['selectPanel', panel]) },
    uiWorkspace: { openSession: id => calls.push(['openSession', id]) },
    uiConversation: {
      binding(id) { return { activate(view) { state.bound += 1; if (state.bound <= failBinding) throw new Error('not bound yet'); calls.push(['activate', id, view]) } } },
      views: { register(definition) { registered.push(definition); return () => { registered.splice(registered.indexOf(definition), 1) } } },
    },
    sidebarRight: { openTab: (kind) => calls.push(['openTab', kind]) },
    sidebarRightTabs: { register(definition) { calls.push(['tab', definition.kind, Boolean(definition.guide)]); return () => calls.push(['untab', definition.kind]) } },
  }
  const bridge = createHostBridge()
  for (const [name, value] of Object.entries(services)) bridge.provide(name, () => value)
  return { calls, state, registered, services, bridge }
}
const realTimers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: id => clearTimeout(id) }

test('ensureSession: ONE Session even when asked twice at once; it is remembered, titled, and found again; a deleted one is replaced by exactly one', async () => {
  const host = fakeHost()
  const store = memoryStore()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: store, requests: createHmViewRequests(), timers: realTimers, pollMs: 1, pollTries: 5 })
  const [first, second] = await Promise.all([runtime.ensureSession(), runtime.ensureSession()])
  assert.equal(first, second)
  assert.equal(host.calls.filter(call => call[0] === 'create').length, 1, 'one create for two concurrent callers')
  assert.deepEqual(host.calls.find(call => call[0] === 'create')[1], { workspaceId: 'w1' })
  assert.equal(store.map.get(HM_SESSION_ID_KEY), first)
  assert.deepEqual(host.calls.find(call => call[0] === 'rename'), ['rename', first, 'HeyMogul'])
  assert.equal(await runtime.ensureSession(), first, 'found again by the remembered id')
  assert.equal(host.calls.filter(call => call[0] === 'create').length, 1)
  assert.equal(runtime.isDedicated(first), true)
  assert.equal(runtime.isDedicated('s0'), false)
  // the remembered Session disappears from the host's list: one replacement
  host.state.ids = ['s0']
  const replacement = await runtime.ensureSession()
  assert.notEqual(replacement, first)
  assert.equal(host.calls.filter(call => call[0] === 'create').length, 2)
  assert.equal(store.map.get(HM_SESSION_ID_KEY), replacement)
})

test('ensureSession: an unreadable session list is waited for and then reported, never guessed into a create', async () => {
  const host = fakeHost()
  host.bridge.withdraw('sessions')
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers, pollMs: 1, pollTries: 3 })
  await assert.rejects(runtime.ensureSession(), /session list is not available/)
  assert.equal(host.calls.filter(call => call[0] === 'create').length, 0)
  // and a failed attempt does not wedge the next one
  const again = fakeHost({ ids: [] })
  const second = createSessionRuntime({ bridge: again.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers, pollMs: 1, pollTries: 2 })
  assert.match(await second.ensureSession(), /^s-new-1$/, 'a readable but EMPTY list means no Session at all: one is created')
})

test('opening a destination: composer blocked with the stated reason, preference merged, request left, global panel left, Session opened, view activated; nothing is sent', async () => {
  const host = fakeHost({ failBinding: 2 })
  const store = memoryStore()
  const requests = createHmViewRequests()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: store, requests, timers: realTimers, pollMs: 1, pollTries: 5 })
  const sid = await runtime.ensureSession()
  store.setItem(hmViewPreferenceKey(sid), '{"draft":"keep me","view":"chat"}')
  const out = await runtime.openDestination('hm-projects')
  assert.deepEqual(out, { sessionId: sid, viewId: 'hmv-projects' })
  const names = host.calls.map(call => call[0])
  assert.ok(names.indexOf('block') < names.indexOf('selectPanel') && names.indexOf('selectPanel') < names.indexOf('openSession'), 'block, then selectPanel(null), then openSession')
  assert.deepEqual(host.calls.find(call => call[0] === 'block'), ['block', sid, { reason: HM_SESSION_BLOCK_REASON }])
  assert.deepEqual(host.calls.find(call => call[0] === 'selectPanel'), ['selectPanel', null])
  assert.deepEqual(host.calls.find(call => call[0] === 'openSession'), ['openSession', sid])
  assert.deepEqual(JSON.parse(store.map.get(hmViewPreferenceKey(sid))), { draft: 'keep me', view: 'hmv-projects' })
  assert.equal(requests.peek(), 'hmv-projects')
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.deepEqual(host.calls.find(call => call[0] === 'activate'), ['activate', sid, 'hmv-projects'], 'activation retried until the Session was bound')
  assert.ok(!host.calls.some(call => ['prompt', 'send', 'submit'].includes(call[0])), 'no message is ever sent')
  await assert.rejects(runtime.openDestination('studio'), /not a HeyMogul destination/)
})

test('views and drawer tabs are registered with the host registries, and removed again', () => {
  const host = fakeHost()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers })
  const stop = runtime.registerViews()
  assert.deepEqual(host.registered.map(definition => definition.target), HM_SESSION_VIEWS.map(view => view.id))
  assert.ok(host.registered.every(definition => definition.isActive() === true && Object.isFrozen(definition.create().empty)))
  stop()
  assert.equal(host.registered.length, 0)
  const untab = runtime.registerDrawerTabs()
  assert.deepEqual(host.calls.filter(call => call[0] === 'tab').map(call => call[1]), ['hmInspector', 'hmSideChat', 'hmStartHere'])
  untab()
  assert.equal(host.calls.filter(call => call[0] === 'untab').length, 3)
  // a host that rejects the guide entry still gets the tab kinds
  const picky = fakeHost()
  picky.services.sidebarRightTabs.register = definition => { if (definition.guide) throw new Error('guide refused'); picky.calls.push(['tab', definition.kind, false]); return () => {} }
  createSessionRuntime({ bridge: picky.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers }).registerDrawerTabs()
  assert.equal(picky.calls.filter(call => call[0] === 'tab').length, 3)
})

test('page load: the remembered Session is made inert again and re-activated on its stored view; with nothing remembered nothing is created', async () => {
  const host = fakeHost({ failBinding: 1 })
  const store = memoryStore({ [HM_SESSION_ID_KEY]: 's0', [hmViewPreferenceKey('s0')]: '{"view":"hmv-team"}' })
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: store, requests: createHmViewRequests(), timers: realTimers })
  const cancel = runtime.reactivate()
  assert.deepEqual(host.calls.find(call => call[0] === 'block'), ['block', 's0', { reason: HM_SESSION_BLOCK_REASON }])
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.deepEqual(host.calls.find(call => call[0] === 'activate'), ['activate', 's0', 'hmv-team'])
  cancel()
  const blank = fakeHost()
  createSessionRuntime({ bridge: blank.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers }).reactivate()
  assert.deepEqual(blank.calls, [])
})

test('the tab-click fallback clicks the LAST tab with the label (ours follows the host\'s own Chat tab), once, and only while the request is pending', async () => {
  const clicks = []
  const tab = (text, selected = 'false') => ({ textContent: ` ${text} `, getAttribute: () => selected, click: () => clicks.push(text) })
  const doc = { querySelectorAll: () => [tab('Chat', 'true'), tab('Trajectory'), tab('Inbox'), tab('Chat'), tab('Projects')] }
  const host = fakeHost()
  const requests = createHmViewRequests()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: memoryStore(), requests, timers: realTimers, doc })
  requests.request('hmv-chat')
  runtime.clickTabFallback('hmv-chat', { tries: 5, everyMs: 1 })
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(clicks, ['Chat'])
  assert.equal(requests.peek(), '', 'taken')
  // a request that a mounted view already took is not clicked again
  requests.request('hmv-projects'); requests.clear()
  runtime.clickTabFallback('hmv-projects', { tries: 3, everyMs: 1 })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.deepEqual(clicks, ['Chat'])
})

test('openWorkbench returns the host\'s refusal instead of hiding it', () => {
  const host = fakeHost()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: memoryStore(), requests: createHmViewRequests(), timers: realTimers })
  assert.deepEqual(runtime.openWorkbench(), { ok: true })
  assert.deepEqual(host.calls.find(call => call[0] === 'openTab'), ['openTab', 'hmInspector'])
  host.services.sidebarRight.openTab = () => { throw new Error('sidebarRight: no session surface is mounted') }
  assert.deepEqual(runtime.openWorkbench(), { ok: false, message: 'sidebarRight: no session surface is mounted' })
})

test('services are wired optionally with their own list; a start callback runs once all are present and is undone when one leaves', () => {
  const wired = []
  const ctx = { inject: (names, callback) => { wired.push(names[0]); callback(); return () => {} }, get: name => ({ name }) }
  const bridge = createHostBridge()
  wireHostBridge(ctx, bridge, HM_SESSION_SERVICES)
  assert.deepEqual(wired, [...HM_SESSION_SERVICES])
  assert.ok(HM_SESSION_SERVICES.includes('uiConversation') && HM_SESSION_SERVICES.includes('sidebarRightTabs'))
  const fresh = createHostBridge()
  const log = []
  const stop = hmWhenServices(fresh, ['a', 'b'], () => { log.push('start'); return () => log.push('stop') })
  fresh.provide('a', () => 1)
  assert.deepEqual(log, [])
  fresh.provide('b', () => 2)
  assert.deepEqual(log, ['start'])
  fresh.provide('a', () => 3)
  assert.deepEqual(log, ['start'], 'a changed getter does not restart')
  fresh.withdraw('a')
  assert.deepEqual(log, ['start', 'stop'])
  fresh.provide('a', () => 1)
  assert.deepEqual(log, ['start', 'stop', 'start'])
  stop()
  assert.deepEqual(log, ['start', 'stop', 'start', 'stop'])
})

/* ── React halves, with a fake React ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function fakeReact() {
  const effects = []
  return {
    effects,
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useEffect: (run, deps) => { effects.push({ run, deps }) },
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
}
const textOf = node => (node === null || node === undefined ? '' : typeof node === 'string' ? node : [...(node.children ?? [])].map(textOf).join(' '))

test('a view shows the page ONLY inside the dedicated Session; elsewhere it says so and offers to open it; the host\'s openView is kept for the page', () => {
  const react = fakeReact()
  const host = fakeHost()
  const runtime = createSessionRuntime({ bridge: host.bridge, storage: memoryStore({ [HM_SESSION_ID_KEY]: 's-ours' }), requests: createHmViewRequests(), timers: realTimers })
  const requests = createHmViewRequests()
  const holder = { openView: null }
  const Bridge = function PageBridge() {}
  const view = HM_SESSION_VIEWS[2]
  const View = createSessionView({ hostReact: react, Bridge, view, runtime, requests, holder })
  const openView = (id, focus) => openView.calls.push([id, focus])
  openView.calls = []
  const ours = View({ sessionId: 's-ours', openView })
  assert.equal(ours.props['data-hm-session-view'], 'hmv-projects')
  assert.equal(ours.children[0].type, Bridge, 'the existing page, mounted through the existing bridge')
  assert.equal(holder.openView, openView)
  const foreign = View({ sessionId: 's-other', openView })
  assert.equal(foreign.props['data-hm-session-foreign'], 'true')
  assert.match(textOf(foreign), /Projects is part of the HeyMogul session/)
  // a request for ANOTHER view is handed to the host's openView; one for this view is just taken
  react.effects.length = 0
  View({ sessionId: 's-ours', openView })
  const take = react.effects[0]
  requests.request('hmv-team')
  take.run()
  assert.deepEqual(openView.calls, [['hmv-team', '']])
  assert.equal(requests.peek(), '')
  requests.request('hmv-projects')
  take.run()
  assert.equal(requests.peek(), '', 'its own request is taken without a switch')
  assert.equal(openView.calls.length, 1)
  // the focus request the host leaves is acknowledged
  react.effects.length = 0
  let acknowledged = 0
  View({ sessionId: 's-ours', openView, viewRequest: { view: 'hmv-projects', focus: '' }, completeViewRequest: () => { acknowledged += 1 } })
  react.effects[1].run()
  assert.equal(acknowledged, 1)
  // the page switches destination through the holder; a destination without a view is a quiet no-op
  const switchPanel = hmSwitchPanelFor(holder)
  assert.equal(switchPanel('hm-inbox'), true)
  assert.deepEqual(openView.calls.at(-1), ['hmv-inbox', ''])
  assert.equal(switchPanel('studio'), false)
  assert.equal(hmSwitchPanelFor({ openView: null })('hm-inbox'), false)
})

test('the left-row panel only sends the person to the Session and says so; a failure is shown with a retry, not swallowed', async () => {
  const react = fakeReact()
  const asked = []
  const runtime = { openDestination: id => { asked.push(id); return Promise.reject(new Error('no session service')) } }
  const Panel = createSessionRowPanel({ hostReact: react, panel: NATIVE_PANELS[0], runtime })
  const node = Panel()
  assert.equal(node.props['data-hm-session-row-state'], 'opening')
  assert.match(textOf(node), /Opening Command in the HeyMogul session/)
  react.effects[0].run()
  assert.deepEqual(asked, ['hm-inbox'])
  const failing = { ...react, useState: initial => [initial === '' ? 'no session service' : initial, () => {}] }
  const Failed = createSessionRowPanel({ hostReact: failing, panel: NATIVE_PANELS[0], runtime })
  const shown = Failed()
  assert.equal(shown.props['data-hm-session-row-state'], 'error')
  assert.equal(shown.props.role, 'alert')
  assert.match(textOf(shown), /no session service/)
})

test('drawer bodies: the Inspector reads the address and /studio-api/state; Side chat and Start here are labelled placeholders', async () => {
  const react = fakeReact()
  let hash = '#hm:/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?workItem=t-1a2b'
  const fetched = []
  const env = createSessionEnv({
    win: { location: { get hash() { return hash } }, addEventListener() {}, removeEventListener() {} },
    storage: memoryStore({ 'dsh-studio:session': 'tok' }),
    fetchImpl: async (url, init) => { fetched.push([url, init]); return { ok: true, status: 200, json: async () => ({ ok: true, state: { tasks: [{ id: 't-1a2b', code: 'DEV-001', title: 'Add login', status: 'dev' }] } }) } },
  })
  assert.equal(env.getHash(), hash)
  assert.deepEqual((await env.fetchTasks({ 'x-studio-session': 'tok' })).map(task => task.id), ['t-1a2b'])
  assert.equal(fetched[0][0], '/studio-api/state')
  assert.deepEqual(fetched[0][1].headers, { 'x-studio-session': 'tok' })
  assert.equal(fetched[0][1].credentials, 'same-origin')
  const Inspector = createInspectorTab({ hostReact: react, env })
  const node = Inspector()
  assert.equal(node.props['data-hm-inspector'], 'loading', 'before the state arrives it says so')
  const failing = createSessionEnv({ win: { location: { hash } }, storage: null, fetchImpl: async () => ({ ok: false, status: 503 }) })
  await assert.rejects(failing.fetchTasks({}), /HTTP 503/)
  for (const kind of ['hmSideChat', 'hmStartHere']) {
    const Body = createPlaceholderTab({ hostReact: react, kind })
    const body = Body()
    assert.equal(body.props['data-hm-placeholder'], kind)
    assert.match(textOf(body), /Phase 1 skeleton\. Not connected to a model\./)
  }
})

/* ── the registrations themselves ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const FORBIDDEN_SEATS = ['sidebar', 'conversation.session.header.corner', 'rightbar', 'rightbar.session', 'shell.leading', 'shell.bottom', 'sidebar.workspaces', 'sidebar.settings', 'sidebar.brand.mark', 'sidebar.brand.name', 'conversation.session.header', 'conversation.header']

function sessionBranch() {
  const source = read('web/src/main.jsx')
  // SHELVED (D20): the branch is kept but statically dead so the modules stop being bundled; the pins below still describe what it registers when enabled.
  const start = source.indexOf('if (!HM_SESSION_SHELVED && hmIsSessionMode(navMode)) {')
  const end = source.indexOf("} else if (navMode === 'native') {")
  assert.ok(start > 0 && end > start, 'the session branch exists and precedes the native branch')
  return source.slice(start, end)
}

test('main.jsx registers the session composition in the documented list / keyed seats only, one row + one main key per destination, one view per destination, three drawer bodies', () => {
  const source = read('web/src/main.jsx')
  const branch = sessionBranch()
  assert.match(branch, /for \(const view of HM_SESSION_VIEWS\) \{/, 'one view per destination, from the single list')
  assert.match(branch, /ctx\.slots\.register\(\{ name: 'conversation\.view', id: view\.id, order: view\.order, label: view\.label \}, View\)/)
  assert.match(branch, /for \(const panel of NATIVE_PANELS\) \{/, 'one left row per destination')
  assert.match(branch, /ctx\.slots\.register\(\{ name: 'main', key: panel\.id \}, Panel\)/, 'the row\'s main key is keyed by the destination id')
  assert.match(branch, /ctx\.slots\.register\(\{ name: 'sidebar\.panellist', id: panel\.id, order: panel\.order, label: \(\) => panel\.label \}, Icon\)/, 'the row has the SAME id, the declared order and the label')
  assert.match(branch, /createNativeIcon\(h, panel, badges\[panel\.rail\] \?\? 0\)/, 'badges are drawn inside the row icon')
  assert.match(branch, /for \(const tab of HM_DRAWER_TABS\) \{/)
  assert.match(branch, /ctx\.slots\.register\(\{ name: 'sidebar\.right\.pane\.tab', key: tab\.id \}, Body\)/)
  assert.match(branch, /createBridge\(studio, hostReact, \{ pageProps: \{[^}]*nativePanel: view\.panelId, switchPanel: hmSwitchPanelFor\(holder\), workbench: \{ open: \(\) => runtime\.openWorkbench\(\) \}/, 'the EXISTING page through the EXISTING bridge')
  assert.match(branch, /hmWhenServices\(sessionServices, \['uiConversation'\], \(\) => runtime\.registerViews\(\)\)/)
  assert.match(branch, /hmWhenServices\(sessionServices, \['sidebarRightTabs'\], \(\) => runtime\.registerDrawerTabs\(\)\)/)
  assert.match(branch, /runtime\.reactivate\(\)/, 'activation is re-run on every page load')
  // the whole set of slot names registered by the branch, nothing else
  const names = new Set([...branch.matchAll(/name: '([^']+)'/g)].map(match => match[1]))
  assert.deepEqual([...names].sort(), ['conversation.view', 'main', 'sidebar.panellist', 'sidebar.right.pane.tab'])
  // the reference and native registrations are intact
  assert.match(source, /\} else if \(navMode === 'native'\) \{/)
  assert.match(source, /\} else \{\s*disposers\.push\(ctx\.slots\.inject\('main', \(\) => ctx\.slots\.register\(\s*\{ name: 'main', key: 'studio' \}, StudioBridge,/)
  assert.match(source, /\{ name: 'sidebar\.panellist', id: 'studio', order: 12, label: \(\) => 'Studio' \}, studio\.StudioIcon/)
  assert.match(source, /if \(navMode === 'native' && typeof window !== 'undefined' && String\(window\.location\.hash\)\.startsWith\(HASH_PREFIX\)\)/, 'the native deep-link retry stays native-only')
})

test('never registers in a forbidden single seat: not in the session branch, and the runtime and view modules do not touch slots at all', () => {
  const branch = sessionBranch()
  for (const seat of FORBIDDEN_SEATS) {
    assert.ok(!new RegExp(`name: '${seat.replace(/\./g, '\\.')}'`).test(branch), `session branch registers in the single-occupant seat "${seat}"`)
    assert.ok(!new RegExp(`['"]${seat.replace(/\./g, '\\.')}['"]`).test(branch.replace(/\/\*[\s\S]*?\*\//g, '')), `session branch mentions the seat "${seat}" outside a comment`)
  }
  for (const file of ['web/src/studio/hm/session-runtime.js', 'web/src/studio/hm/session-views.js', 'web/src/studio/hm/session-mode.js']) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(!/\.slots\b|slots\.register|slots\.inject/.test(code), `${file} must not register slots (main.jsx owns the registrations)`)
    for (const seat of FORBIDDEN_SEATS) assert.ok(!code.includes(`'${seat}'`), `${file} names the seat ${seat}`)
  }
  assert.ok(!/registerSettings|settings\.section/.test(branch))
})

test('the page learns it is in Session composition only through props: switchPanel (the host\'s openView) and workbench; the default switch is the untouched host panel switch', () => {
  const page = read('client.src.js')
  assert.match(page, /const nativeSwitch = typeof props\?\.switchPanel === 'function' \? props\.switchPanel : target => \{ hostBridge\(\)\.get\('layout'\)\?\.selectPanel\(target\) \}/)
  assert.match(page, /if \(target !== ''\) \{ try \{ nativeSwitch\(target\) \} catch/)
  assert.match(page, /typeof props\?\.workbench\?\.open === 'function'/, 'the Open workbench action exists only when the composition offers a drawer')
  assert.match(page, /'data-hm-open-workbench': ''/)
  assert.match(page, /composition: nativePanel !== '' \? 'native' : undefined/, 'the shell draws no second rail in either host composition')
})

test('the new test is registered in package.json and the docs describe the mode and its caveats', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.match(pkg.scripts.test, /tests\/p03-session-mode\.test\.mjs/)
  const doc = read('docs/HOST-NATIVE-COMPOSITION.md')
  assert.match(doc, /## Session composition \(\?hmNav=session\)/)
  for (const phrase of ['opt-in', 'New Session', 'composer', 'Trajectory', 'truncate', '… menu', 'highlighted']) assert.ok(doc.includes(phrase), `docs mention: ${phrase}`)
  assert.ok(panelIdForRoute(parsePath('/w/ws-heymogul/l/loc-qa-sandbox/inbox')) === 'hm-inbox')
})


test('the Session composition is SHELVED from the bundle (D20): the branch is gated by the statically-true constant so rollup drops session-* from client.js, and the source is retained', () => {
  const source = read('web/src/main.jsx')
  assert.match(source, /const HM_SESSION_SHELVED = true/, 'one constant flips it back')
  assert.match(source, /if \(!HM_SESSION_SHELVED && hmIsSessionMode\(navMode\)\)/, 'the branch is statically dead')
  for (const file of ['session-mode.js', 'session-runtime.js', 'session-views.js']) assert.ok(existsSync(new URL(`../web/src/studio/hm/${file}`, import.meta.url)), `${file} is kept on disk`)
})
