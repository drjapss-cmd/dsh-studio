// The universal RIGHT WORKBENCH (a near-verbatim port of the HeyMogul website's right side panel): pure store + route rules, the chat store, server renders of every
// component, and structural pins on where it is mounted.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

import { SURFACES, buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import {
  DEFAULT_WORKBENCH_TAB, WORKBENCH_PANELS, WORKBENCH_QUERY_KEYS, WORKBENCH_TABS, WORKBENCH_TAB_LABELS, WORKBENCH_URL_MAX, workbenchCleanValue, workbenchParse, workbenchQuery,
} from '../web/src/studio/hm/workbench-route.js'
import { openWorkbenchChatTab, workbenchCreateStore, workbenchIsOpen, workbenchStore } from '../web/src/studio/hm/workbench-store.js'
import { WORKBENCH_SIMULATED_REPLY_NOTE, workbenchCreateChat, workbenchMentionedAgent } from '../web/src/studio/hm/workbench-chat.js'
import { WORKBENCH_SAMPLE_AGENTS, WORKBENCH_SAMPLE_LABEL, WORKBENCH_SAMPLE_MEMBERS, WORKBENCH_SAMPLE_THREADS } from '../web/src/studio/hm/workbench-sample.js'
import {
  WORKBENCH_SHEET_BELOW, WorkbenchPanel, WorkbenchPill, WorkbenchToggle, workbenchEscapeCloses, workbenchOpenChat, workbenchPathFor, workbenchPresentation, workbenchReopenState,
} from '../web/src/studio/hm/workbench-views.js'
import { provideClient } from '../web/src/studio/context.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
provideClient({ h: React.createElement, React })

const routeAt = (surfaceId, query = {}, extra = {}) => parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId, query, ...extra }))
const noop = () => {}

/* ── route: parse / build / validation ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('the ten tab kinds, their labels, the four inspector panels and the five keys are the website\'s', () => {
  assert.deepEqual([...WORKBENCH_TABS], ['start', 'side_chat', 'inspector', 'browser', 'file', 'dashboard', 'app', 'terminal', 'new_page', 'new_slides'])
  assert.equal(DEFAULT_WORKBENCH_TAB, 'start')
  assert.deepEqual([...WORKBENCH_PANELS], ['screen', 'browser', 'data', 'files'])
  assert.deepEqual([...WORKBENCH_QUERY_KEYS], ['wb', 'wbTab', 'wbThread', 'wbPanel', 'wbUrl'])
  assert.deepEqual(WORKBENCH_TABS.map(tab => WORKBENCH_TAB_LABELS[tab]), ['Start here', 'Side chat', 'Inspector', 'Browser', 'File', 'Dashboard', 'App', 'Terminal', 'New page', 'New slides'])
})

test('parse: open only for wb=open; an unknown or missing tab is the default; panel defaults to Browser; thread and url only when valid', () => {
  assert.deepEqual(workbenchParse({}), { open: false, tab: 'start', panel: 'browser' })
  assert.deepEqual(workbenchParse({ wb: 'open' }), { open: true, tab: 'start', panel: 'browser' })
  assert.deepEqual(workbenchParse({ wb: 'open', wbTab: 'inspector', wbPanel: 'data' }), { open: true, tab: 'inspector', panel: 'data' })
  assert.deepEqual(workbenchParse({ wb: 'open', wbTab: 'side_chat', wbThread: 't-dm-avery' }), { open: true, tab: 'side_chat', panel: 'browser', threadId: 't-dm-avery' })
  assert.deepEqual(workbenchParse({ wb: 'open', wbTab: 'browser', wbUrl: 'https://example.test/a?b=1' }).url, 'https://example.test/a?b=1')
  for (const tab of WORKBENCH_TABS) assert.equal(workbenchParse({ wb: 'open', wbTab: tab }).tab, tab, tab)
  // a search string and URLSearchParams parse the same way
  assert.deepEqual(workbenchParse('?wb=open&wbTab=terminal'), { open: true, tab: 'terminal', panel: 'browser' })
  assert.deepEqual(workbenchParse(new URLSearchParams('wb=open&wbTab=app')), { open: true, tab: 'app', panel: 'browser' })
  assert.deepEqual(workbenchParse(null), { open: false, tab: 'start', panel: 'browser' })
})

test('invalid values are REJECTED, never guessed: wb, wbTab, wbPanel, wbThread and wbUrl (http(s) only, no credentials, no cut-off, no whitespace)', () => {
  for (const wb of ['close', 'true', '1', 'OPEN', '', ' ']) assert.equal(workbenchCleanValue('wb', wb), '', `wb=${wb}`)
  assert.equal(workbenchCleanValue('wb', ' open '), 'open')
  for (const tab of ['bogus', 'Inspector', 'inspector,file', '__proto__', '']) assert.equal(workbenchCleanValue('wbTab', tab), '', `wbTab=${tab}`)
  for (const panel of ['network', 'Screen', '', 'screen/']) assert.equal(workbenchCleanValue('wbPanel', panel), '', `wbPanel=${panel}`)
  for (const thread of ['', '../x', 'a b', '<script>', '-lead', 'x'.repeat(65), 'a/b']) assert.equal(workbenchCleanValue('wbThread', thread), '', `wbThread=${thread}`)
  for (const thread of ['chief', 't-dm-avery', 'cred-agent', 'thread.1@2']) assert.equal(workbenchCleanValue('wbThread', thread), thread)
  for (const url of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'ftp://example.test/', 'blob:https://example.test/x', '//example.test/x', '/relative/path', 'example.test', 'https://user:pw@example.test/', 'https://example.test/a b', 'https://exa\u0000mple.test/', 'https://example.test/\\x', '']) assert.equal(workbenchCleanValue('wbUrl', url), '', `wbUrl=${url}`)
  assert.equal(workbenchCleanValue('wbUrl', `https://example.test/${'a'.repeat(WORKBENCH_URL_MAX)}`), '', 'too long: dropped, not truncated')
  for (const url of ['http://example.test/', 'https://example.test/a/b?c=d#e', 'HTTPS://EXAMPLE.TEST/']) assert.equal(workbenchCleanValue('wbUrl', url), url)
  assert.equal(workbenchCleanValue('nope', 'open'), '')
  // an invalid tab in a parse is the default, an invalid panel the default, an invalid thread / url absent
  assert.deepEqual(workbenchParse({ wb: 'open', wbTab: 'bogus', wbPanel: 'bogus', wbThread: '../x', wbUrl: 'javascript:alert(1)' }), { open: true, tab: 'start', panel: 'browser' })
})

test('every surface accepts exactly the five workbench keys in its allow-list, and a route round-trips them through parsePath / buildPath', () => {
  for (const surface of SURFACES) for (const key of WORKBENCH_QUERY_KEYS) assert.ok(surface.query.includes(key), `${surface.id} allows ${key}`)
  const params = { 'chat-group': { threadId: 't-runtime-handoff' }, project: { projectId: 'proj-runtime' }, app: { appSlug: 'dsh-delivery' }, 'app-page': { appSlug: 'dsh-delivery', page: 'dashboard' } }
  for (const surface of SURFACES) {
    const path = buildPath({ ...DEFAULT_SCOPE, surfaceId: surface.id, params: params[surface.id] ?? {}, query: { wb: 'open', wbTab: 'inspector', wbPanel: 'files', wbThread: 'chief', wbUrl: 'https://example.test/x?y=1' } })
    const parsed = parsePath(path)
    assert.equal(parsed.ok, true, surface.id)
    assert.deepEqual(workbenchParse(parsed.query), { open: true, tab: 'inspector', panel: 'files', threadId: 'chief', url: 'https://example.test/x?y=1' }, surface.id)
    assert.equal(parsePath(`#hm:${path}`).path, parsed.path, `${surface.id}: #hm: prefix and canonical path agree`)
  }
})

test('invalid workbench values in a REAL route are dropped by parsePath / buildPath; unrelated keys survive; unknown keys are still dropped', () => {
  const dirty = parsePath('#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7&wb=close&wbTab=nope&wbPanel=x&wbThread=../etc&wbUrl=javascript%3Aalert(1)&evil=1')
  assert.equal(dirty.ok, true)
  assert.deepEqual(dirty.query, { item: 'ai-req-7' })
  assert.equal(dirty.path, '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7')
  const longUrl = `https://example.test/${'a'.repeat(200)}`
  assert.equal(parsePath(`#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox?wb=open&wbUrl=${encodeURIComponent(longUrl)}`).query.wbUrl, longUrl, 'a 200-char address (past the generic 120 clip) is kept whole')
  assert.equal(parsePath('#hm:/w/ws-heymogul/l/loc-qa-sandbox/chat?mode=roster&thread=chief&wb=open&wbTab=side_chat&wbThread=chief').query.mode, 'roster')
})

test('workbenchQuery: open / close / retarget keep EVERY unrelated key; a chat tab names its thread, every other tab drops it; close removes wb, wbTab, wbThread only', () => {
  const base = { item: 'ai-req-7', tab: 'activity' }
  assert.deepEqual(workbenchQuery(base, { open: true }), { ...base, wb: 'open', wbTab: 'start' })
  assert.deepEqual(workbenchQuery(base, { open: true, tab: 'inspector' }), { ...base, wb: 'open', wbTab: 'inspector' })
  const chat = workbenchQuery(base, { open: true, tab: 'side_chat', threadId: 'chief' })
  assert.deepEqual(chat, { ...base, wb: 'open', wbTab: 'side_chat', wbThread: 'chief' })
  assert.deepEqual(workbenchQuery(chat, { open: true, tab: 'browser' }), { ...base, wb: 'open', wbTab: 'browser' }, 'a stale DM never rides along with a new tab')
  assert.deepEqual(workbenchQuery(chat, { open: true }), { ...base, wb: 'open', wbTab: 'side_chat' }, 'no tab given: the address\'s own tab stays; the thread is dropped unless named')
  assert.deepEqual(workbenchQuery(chat, { open: false }), base, 'closing removes the three keys and keeps the rest')
  assert.deepEqual(workbenchQuery({ ...base, wb: 'open', wbTab: 'inspector', wbPanel: 'data', wbUrl: 'https://example.test/' }, { open: false }), { ...base, wbPanel: 'data', wbUrl: 'https://example.test/' }, 'like the website: wbPanel / wbUrl stay when closed')
  assert.deepEqual(workbenchQuery({}, { open: true, tab: 'not-a-tab' }), { wb: 'open', wbTab: 'start' }, 'an invalid tab is the default')
  assert.deepEqual(workbenchQuery({}, { open: true, tab: 'inspector', panel: 'files' }), { wb: 'open', wbTab: 'inspector', wbPanel: 'files' })
  assert.deepEqual(workbenchQuery({ wbPanel: 'files' }, { open: true, tab: 'inspector', panel: null }), { wb: 'open', wbTab: 'inspector' }, 'null removes')
  assert.deepEqual(workbenchQuery({}, { open: true, tab: 'browser', url: 'https://example.test/x' }), { wb: 'open', wbTab: 'browser', wbUrl: 'https://example.test/x' })
  assert.deepEqual(workbenchQuery({ wbUrl: 'https://example.test/x' }, { open: true, tab: 'browser', url: 'javascript:alert(1)' }), { wb: 'open', wbTab: 'browser' }, 'an invalid url removes, never sets')
  const input = { item: 'x' }
  workbenchQuery(input, { open: true, tab: 'file' })
  assert.deepEqual(input, { item: 'x' }, 'the input is not mutated')
})

test('workbenchPathFor: the route\'s own surface, params and scope with the workbench state changed (an Inbox deep link keeps ?item)', () => {
  const route = routeAt('inbox', { item: 'ai-req-7' })
  const opened = workbenchPathFor(route, { open: true, tab: 'side_chat', threadId: 'chief' })
  assert.equal(opened, '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7&wb=open&wbTab=side_chat&wbThread=chief')
  assert.equal(workbenchPathFor(parsePath(opened), { open: false }), '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7')
  const project = routeAt('project', { view: 'board' }, { params: { projectId: 'proj-runtime' } })
  assert.equal(workbenchPathFor(project, { open: true, tab: 'file' }), '/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?view=board&wb=open&wbTab=file')
})

/* ── store ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('store: the initial three tabs are exactly the website\'s (Inspector, Side chat, Start here), Inspector active, badge count 3', () => {
  const store = workbenchCreateStore()
  const state = store.getState()
  assert.deepEqual(state.tabs, [
    { id: 'tab-inspector', type: 'inspector', title: 'Inspector' },
    { id: 'tab-side-chat', type: 'side_chat', title: 'Side chat' },
    { id: 'tab-start', type: 'start', title: 'Start here' },
  ])
  assert.equal(state.activeTabId, 'tab-inspector')
  assert.equal(store.tabCount(), 3)
  assert.equal(store.lastTab(), null)
  assert.equal(store.lastChatThread(), null)
  assert.equal(store.getState(), state, 'the snapshot is stable until something changes')
  assert.notEqual(workbenchCreateStore().getState(), state, 'instances are independent')
})

test('store: openTab adds and activates (the "+" button), ids never repeat after a close, closeTab falls back to the first remaining tab, and the count follows', () => {
  const store = workbenchCreateStore()
  const added = store.openTab({ type: 'new_page', title: 'New page' })
  assert.deepEqual(added, { id: 'tab-new_page-4', type: 'new_page', title: 'New page' })
  assert.equal(store.getState().activeTabId, added.id)
  assert.equal(store.tabCount(), 4)
  store.closeTab(added.id)
  assert.equal(store.tabCount(), 3)
  assert.equal(store.getState().activeTabId, 'tab-inspector', 'closing the active tab activates the first remaining')
  assert.equal(store.openTab({ type: 'new_page', title: 'New page' }).id, 'tab-new_page-5', 'the website\'s tabs.length + 1 would repeat tab-new_page-4')
  store.closeTab('tab-start')
  assert.equal(store.getState().activeTabId, 'tab-new_page-5', 'closing a tab that is not active keeps the active one')
  const before = store.getState()
  store.closeTab('tab-does-not-exist')
  assert.equal(store.getState(), before, 'closing an unknown tab changes nothing')
  store.closeTab('tab-inspector'); store.closeTab('tab-side-chat'); store.closeTab('tab-new_page-5')
  assert.deepEqual([store.tabCount(), store.getState().activeTabId], [0, null])
})

test('store: setActive is a transition only when it changes something; subscribers are told once per change and can unsubscribe', () => {
  const store = workbenchCreateStore()
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  store.setActive('tab-start')
  assert.equal(calls, 1)
  store.setActive('tab-start')
  assert.equal(calls, 1, 'no change, no notification')
  store.openTab({ type: 'browser', title: 'Browser' })
  assert.equal(calls, 2)
  off()
  store.closeTab('tab-start')
  assert.equal(calls, 2)
  assert.equal(typeof store.subscribe(null), 'function', 'a bad listener is ignored, not thrown on')
})

test('store: openChatTab adds ONE side_chat tab per participant, reuses it on a second click, and a person and an agent with the same id are different participants', () => {
  const store = workbenchCreateStore()
  const avery = { threadId: 't-dm-avery', participantId: 'm-avery', participantKind: 'human', title: 'Avery Quinn' }
  const first = store.openChatTab(avery)
  assert.deepEqual(first, { id: 'tab-side_chat-4', type: 'side_chat', title: 'Avery Quinn', chat: { threadId: 't-dm-avery', participantId: 'm-avery', participantKind: 'human' } })
  assert.equal(store.tabCount(), 4)
  store.setActive('tab-start')
  const again = store.openChatTab(avery)
  assert.equal(again.id, first.id, 'the same participant reuses its tab')
  assert.equal(store.tabCount(), 4, 'no duplicate tab')
  assert.equal(store.getState().activeTabId, first.id, 'and it is focused')
  store.openChatTab({ threadId: 'chief', participantId: 'chief', participantKind: 'agent', title: 'Chief of Staff' })
  assert.equal(store.tabCount(), 5, 'another participant is another tab')
  store.openChatTab({ threadId: 't-x', participantId: 'm-avery', participantKind: 'agent', title: 'Same id, an agent' })
  assert.equal(store.tabCount(), 6, 'participantKind is part of the identity')
})

test('store: last-opened memory (tab and chat thread) survives the panel closing and is cleared by reset', () => {
  const store = workbenchCreateStore()
  store.remember('side_chat', 't-dm-avery')
  assert.deepEqual([store.lastTab(), store.lastChatThread()], ['side_chat', 't-dm-avery'])
  store.remember('inspector')
  assert.deepEqual([store.lastTab(), store.lastChatThread()], ['inspector', null], 'a non-chat tab forgets the thread')
  store.openTab({ type: 'file', title: 'File' })
  assert.equal(store.lastTab(), 'inspector', 'tab transitions do not touch the memory; only what the panel SHOWED does')
  store.reset()
  assert.deepEqual([store.lastTab(), store.lastChatThread(), store.tabCount(), store.getState().activeTabId], [null, null, 3, 'tab-inspector'])
})

test('isOpen is DERIVED from the route\'s ?wb=open, never stored; the shared store and the exported chat opener work on the singleton', () => {
  assert.equal(workbenchIsOpen(routeAt('inbox')), false)
  assert.equal(workbenchIsOpen(routeAt('inbox', { wb: 'open' })), true)
  assert.equal(workbenchIsOpen(routeAt('inbox', { wb: 'open', wbTab: 'file' })), true)
  assert.equal(workbenchIsOpen({ wb: 'open' }), true)
  assert.equal(workbenchIsOpen(parsePath('#hm:/w/ws-heymogul/l/loc-qa-sandbox/inbox?wb=nope')), false)
  workbenchStore.reset()
  const record = openWorkbenchChatTab({ threadId: 't-dm-rowan', participantId: 'm-rowan', participantKind: 'human', title: 'Rowan Ellis' })
  assert.equal(workbenchStore.getState().tabs.at(-1), record)
  workbenchStore.reset()
})

/* ── side chat store ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('chat: messages are per thread; a human message is appended; an agent answers ONLY when @mentioned, exactly once, with the website\'s honest simulated line', () => {
  const chat = workbenchCreateChat({ now: () => '09:00' })
  assert.deepEqual(chat.messagesFor('t-dm-avery').map(entry => entry.body), ['Do you have five minutes before the huddle?', 'I will be there.'])
  assert.ok(chat.messagesFor('chief').every(entry => entry.threadId === 'chief'), 'a thread never shows another thread\'s messages')
  assert.deepEqual(chat.messagesFor('nope'), [])
  const before = chat.getState()
  const plain = chat.send({ threadId: 't-dm-avery', body: '  On my way  ', agents: WORKBENCH_SAMPLE_AGENTS })
  assert.equal(plain.agentReply, null, 'no @mention, no reply')
  assert.equal(plain.human.body, 'On my way')
  assert.equal(plain.human.senderId, 'me')
  assert.equal(chat.messagesFor('t-dm-avery').length, 3)
  assert.equal(chat.messagesFor('chief').length, 2, 'the other thread is untouched')
  assert.notEqual(chat.getState(), before)
  const mention = chat.send({ threadId: 'chief', body: 'Hello @chief of staff, can you help?', agents: WORKBENCH_SAMPLE_AGENTS })
  assert.equal(mention.agentReply.body, `Chief of Staff is on it. ${WORKBENCH_SIMULATED_REPLY_NOTE}`)
  assert.equal(WORKBENCH_SIMULATED_REPLY_NOTE, '(Sample reply — no backend yet.)')
  assert.equal(mention.agentReply.senderType, 'agent')
  assert.equal(chat.messagesFor('chief').length, 4, 'one human message and exactly one reply')
  assert.deepEqual(chat.send({ threadId: 'chief', body: '   ', agents: WORKBENCH_SAMPLE_AGENTS }), { human: null, agentReply: null }, 'a blank message sends nothing')
  assert.equal(workbenchMentionedAgent('hi @Credentialing Agent', WORKBENCH_SAMPLE_AGENTS).id, 'cred-agent')
  assert.equal(workbenchMentionedAgent('hi chief', WORKBENCH_SAMPLE_AGENTS), null, 'a name without @ is not a mention')
  chat.reset()
  assert.equal(chat.messagesFor('chief').length, 2)
})

test('sample data: ids of the agent threads are the Chat fixture\'s own, every thread has messages, nothing claims to be real', () => {
  assert.ok(WORKBENCH_SAMPLE_THREADS.some(thread => thread.id === 'chief') && WORKBENCH_SAMPLE_THREADS.some(thread => thread.id === 'cred-agent'))
  assert.equal(WORKBENCH_SAMPLE_LABEL, 'Sample content, not connected')
  const chat = workbenchCreateChat()
  for (const thread of WORKBENCH_SAMPLE_THREADS) assert.ok(chat.messagesFor(thread.id).length > 0, thread.id)
  assert.ok(WORKBENCH_SAMPLE_MEMBERS.length > 0)
})

/* ── layout rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('presentation: a 380px column from 1100px of shell width, a sheet below it and on a phone; Escape closes a sheet, and a column from focus inside it or nowhere (never over an open menu)', () => {
  assert.equal(WORKBENCH_SHEET_BELOW, 1100)
  assert.equal(workbenchPresentation(1280, 'desktop'), 'column')
  assert.equal(workbenchPresentation(1100, 'desktop'), 'column')
  assert.equal(workbenchPresentation(1099, 'desktop'), 'sheet')
  assert.equal(workbenchPresentation(900, 'desktop'), 'sheet')
  assert.equal(workbenchPresentation(1600, 'mobile'), 'sheet', 'a Phone preview inside a very wide panel')
  assert.equal(workbenchPresentation(undefined, 'desktop'), 'column')
  assert.equal(workbenchPresentation(Number.NaN, 'desktop'), 'column')
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'sheet', menuOpen: false }), true)
  // review M8: a COLUMN closes on Escape too, but only while focus is in the panel / on its toggle / nowhere in particular (the pill that opened it is gone), never over another page control
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'column', menuOpen: false }), true, 'focus defaults to nowhere in particular')
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'column', menuOpen: false, focus: 'inside' }), true)
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'column', menuOpen: false, focus: 'none' }), true)
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'column', menuOpen: false, focus: 'page' }), false, 'a control of the page keeps its own Escape')
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'column', menuOpen: true, focus: 'inside' }), false, 'an open menu takes the key first')
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: true, presentation: 'sheet', menuOpen: true }), false)
  assert.equal(workbenchEscapeCloses({ key: 'Escape', open: false, presentation: 'sheet', menuOpen: false }), false)
  assert.equal(workbenchEscapeCloses({ key: 'k', open: true, presentation: 'sheet', menuOpen: false }), false, 'no toggle shortcut: the website has none')
})

/* ── server renders ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const html = element => renderToStaticMarkup(element)
const open = (tab, extra = {}) => routeAt('inbox', { wb: 'open', wbTab: tab, ...extra })
const panel = (route, props = {}) => { workbenchStore.reset(); return html(React.createElement(WorkbenchPanel, { route, navigate: noop, ...props })) }
const tag = (markup, attr) => [...markup.matchAll(new RegExp(`<[a-z]+\\b[^>]*${attr}[^>]*>`, 'g'))].map(match => match[0])

test('toggle: a button with the tab-count badge "3", expanded state and label from the address; the count follows the store', () => {
  workbenchStore.reset()
  const closed = html(React.createElement(WorkbenchToggle, { route: routeAt('inbox'), navigate: noop }))
  assert.match(closed, /<button[^>]*data-hm-workbench-toggle="closed"/)
  assert.match(closed, /aria-label="Open the workbench"/)
  assert.match(closed, /aria-expanded="false"/)
  assert.match(closed, /<span data-hm-workbench-count[^>]*>3<\/span>/)
  const opened = html(React.createElement(WorkbenchToggle, { route: open('inspector'), navigate: noop }))
  assert.match(opened, /data-hm-workbench-toggle="open"/)
  assert.match(opened, /aria-label="Close the workbench"/)
  assert.match(opened, /aria-expanded="true"/)
  workbenchStore.openTab({ type: 'new_page', title: 'New page' })
  assert.match(html(React.createElement(WorkbenchToggle, { route: routeAt('inbox'), navigate: noop })), /data-hm-workbench-count[^>]*>4</)
  workbenchStore.reset()
  assert.match(html(React.createElement(WorkbenchToggle, { route: routeAt('inbox'), navigate: noop, mobile: true })), /min-h-\[44px\] min-w-\[44px\]/, 'a 44px target on a phone')
  for (const id of workbenchStore.getState().tabs.map(tabRecord => tabRecord.id)) workbenchStore.closeTab(id)
  const none = html(React.createElement(WorkbenchToggle, { route: routeAt('inbox'), navigate: noop }))
  assert.ok(!none.includes('data-hm-workbench-count') && none.includes('<svg'), 'with no tabs it is just the icon')
  workbenchStore.reset()
})

test('toggle / pill clicks write the address: closed -> open on the last tab shown (and its chat thread); open -> closed keeps the rest of the query', () => {
  const store = workbenchCreateStore()
  assert.deepEqual(workbenchReopenState(routeAt('inbox'), store), { open: true, tab: 'start', threadId: null }, 'first open: the website default')
  store.remember('side_chat', 't-dm-avery')
  assert.deepEqual(workbenchReopenState(routeAt('inbox'), store), { open: true, tab: 'side_chat', threadId: 't-dm-avery' })
  store.remember('inspector')
  assert.deepEqual(workbenchReopenState(routeAt('inbox'), store), { open: true, tab: 'inspector', threadId: null })
  assert.equal(workbenchPathFor(routeAt('inbox', { item: 'ai-req-7' }), workbenchReopenState(routeAt('inbox'), store)), '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7&wb=open&wbTab=inspector')
  // react-dom/server cannot click, so call the component INSIDE a render and read the handler of the element it returns
  const handlerOf = (Component, props) => {
    let element = null
    const Probe = () => { element = Component(props); return null }
    html(React.createElement(Probe))
    return element
  }
  const calls = []
  const navigate = path => calls.push(path)
  workbenchStore.reset()
  workbenchStore.remember('side_chat', 'chief')
  handlerOf(WorkbenchToggle, { route: routeAt('inbox', { item: 'ai-req-7' }), navigate }).props.onClick()
  handlerOf(WorkbenchPill, { route: routeAt('inbox', { item: 'ai-req-7' }), navigate, count: 3 }).props.onClick()
  handlerOf(WorkbenchToggle, { route: routeAt('inbox', { item: 'ai-req-7', wb: 'open', wbTab: 'side_chat', wbThread: 'chief' }), navigate }).props.onClick()
  assert.deepEqual(calls, [
    '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7&wb=open&wbTab=side_chat&wbThread=chief',
    '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7&wb=open&wbTab=side_chat&wbThread=chief',
    '/w/ws-heymogul/l/loc-qa-sandbox/inbox?item=ai-req-7',
  ])
  assert.equal(handlerOf(WorkbenchPill, { route: open('start'), navigate }), null, 'open: the pill is null')
  workbenchStore.reset()
})

test('openChat: reuses/adds the participant\'s tab AND navigates to wbTab=side_chat&wbThread (the Team roster\'s later opener)', () => {
  const store = workbenchCreateStore()
  const calls = []
  workbenchOpenChat({ route: routeAt('team'), navigate: path => calls.push(path), store, target: { threadId: 'chief', participantId: 'chief', participantKind: 'agent', title: 'Chief of Staff' } })
  workbenchOpenChat({ route: routeAt('team'), navigate: path => calls.push(path), store, target: { threadId: 'chief', participantId: 'chief', participantKind: 'agent', title: 'Chief of Staff' } })
  assert.deepEqual(calls, Array(2).fill('/w/ws-heymogul/l/loc-qa-sandbox/team?wb=open&wbTab=side_chat&wbThread=chief'))
  assert.equal(store.tabCount(), 4, 'one tab for the participant, however many clicks')
})

test('panel: closed renders NOTHING; open renders the 380px column (aside "Workbench") with the three initial tab buttons, +, and close', () => {
  assert.equal(panel(routeAt('inbox')), '')
  const markup = panel(open('start'))
  const aside = tag(markup, 'data-hm-workbench=')[0]
  assert.match(aside, /<aside/)
  assert.match(aside, /aria-label="Workbench"/)
  assert.match(aside, /data-hm-workbench="column"/)
  assert.match(aside, /\bw-\[380px\]/)
  assert.match(aside, /\bshrink-0\b/)
  assert.match(aside, /\bborder-l\b/)
  assert.deepEqual(tag(markup, 'data-hm-wb-tab=').map(entry => /data-hm-wb-tab="([^"]+)"/.exec(entry)[1]), ['inspector', 'side_chat', 'start'])
  assert.match(markup, /aria-label="Open a new tab"/)
  assert.match(markup, /aria-label="Close the workbench"/)
  assert.deepEqual(['Inspector', 'Side chat', 'Start here'].map(label => markup.includes(`>${label}</button>`)), [true, true, true])
  assert.match(tag(markup, 'data-hm-wb-tab="start"')[0], /aria-current="page"/, 'the tab of the address is the current one')
})

test('panel: EVERY one of the ten tab kinds renders its label as the body heading; the skeleton ones say "Phase 1 skeleton"; the inspector and a known chat thread have their own bodies', () => {
  for (const tabKind of WORKBENCH_TABS) {
    const markup = panel(open(tabKind))
    assert.match(markup, new RegExp(`data-hm-wb-active="${tabKind}"`), tabKind)
    if (tabKind === 'inspector') {
      assert.match(markup, /data-hm-wb-inspector="browser"/)
      assert.ok(!markup.includes('Phase 1 skeleton'))
      continue
    }
    if (tabKind === 'side_chat') continue // the bare Side chat tab is the thread list (asserted below)
    assert.ok(markup.includes(`<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">${WORKBENCH_TAB_LABELS[tabKind]}</h2>`), `${tabKind}: heading ${WORKBENCH_TAB_LABELS[tabKind]}`)
    assert.ok(markup.includes('Phase 1 skeleton. The contents of this tab arrive in a later phase.'), `${tabKind}: skeleton text`)
    assert.ok(markup.includes(`Tabs available in the full workbench: ${WORKBENCH_TABS.map(entry => WORKBENCH_TAB_LABELS[entry]).join(', ')}.`), `${tabKind}: tab list by LABEL (review m3: no raw ids)`)
    assert.ok(!/side_chat|new_page|new_slides/.test(markup.replace(/data-[a-z-]+="[^"]*"/g, '')), `${tabKind}: no raw tab id is drawn`)
  }
  // review M8: the bare Side chat tab is no longer a skeleton: it lists the sample conversations with the unread counts the Ask MOGUL pill and the rail's Chat badge are made of
  const bare = panel(open('side_chat'))
  assert.match(bare, /data-hm-wb-thread-list/)
  assert.ok(!bare.includes('Phase 1 skeleton'))
  assert.ok(bare.includes('data-hm-wb-thread-unread="chief"') && bare.includes('2 unread') && bare.includes('1 unread'), 'unread counts come from the Chat fixture (2 + 1 = the pill\'s 3)')
})

test('panel: the Browser tab SHOWS the requested address as text (no iframe, no link, no fetch) and says so; other tabs do not show it', () => {
  const markup = panel(open('browser', { wbUrl: 'https://example.test/psv?x=1&y=2' }))
  assert.match(markup, /<p data-hm-wb-requested-url[^>]*>https:\/\/example\.test\/psv\?x=1&amp;y=2<\/p>/)
  assert.ok(markup.includes('Requested address, shown only: no page is loaded here.'))
  for (const tabKind of WORKBENCH_TABS) assert.ok(!panel(open(tabKind)).includes('<iframe'), `${tabKind}: no iframe`)
  assert.ok(!markup.includes('<iframe') && !/<a [^>]*href=/.test(markup))
  assert.ok(!panel(open('file', { wbUrl: 'https://example.test/' })).includes('data-hm-wb-requested-url'))
  assert.ok(!panel(open('browser')).includes('data-hm-wb-requested-url'))
  assert.ok(!panel(routeAt('inbox', { wb: 'open', wbTab: 'browser', wbUrl: 'javascript:alert(1)' })).includes('javascript:'), 'an invalid address never reaches the page')
})

test('inspector: the website\'s four sub-tabs with the SAME sample content, EVERY panel labelled "Sample content, not connected"; Browser is a static address, no iframe', () => {
  const expectIn = {
    screen: ['Live view of Chief of Staff', 'Screen capture appears here'],
    browser: ['Let this agent use a browser', 'https://proview.caqh.org/psv-portal', 'Live Agent Browser Sandbox', 'Chief of Staff is inspecting endpoints in real time. Sample view; no page is loaded.', 'Watching · Take control', 'Open full tab ↗', '● Connected (sample)', 'Latency: 38ms (sample)'],
    data: ['SELECT title, updated FROM knowledge LIMIT 5;', 'Sample rows only; no database is connected in this build.'],
    files: ['Credentialing checklist', 'Clinic opening procedure', 'Provider license tracker', 'Policy'],
  }
  for (const wbPanel of WORKBENCH_PANELS) {
    const markup = panel(open('inspector', { wbPanel }))
    assert.match(markup, new RegExp(`data-hm-wb-inspector="${wbPanel}"`))
    assert.equal(markup.split(WORKBENCH_SAMPLE_LABEL).length - 1, 1, `${wbPanel}: labelled exactly once`)
    for (const text of expectIn[wbPanel]) assert.ok(markup.includes(text), `${wbPanel}: ${text}`)
    assert.ok(!markup.includes('<iframe'))
    assert.deepEqual(tag(markup, 'data-hm-wb-inspector-tab=').map(entry => /data-hm-wb-inspector-tab="([^"]+)"/.exec(entry)[1]), WORKBENCH_PANELS)
    assert.match(tag(markup, `data-hm-wb-inspector-tab="${wbPanel}"`)[0], /aria-current="page"/)
  }
  assert.match(panel(open('inspector')), /data-hm-wb-inspector="browser"/, 'no wbPanel: Browser, like the website')
  assert.match(panel(open('inspector', { wbPanel: 'bogus' })), /data-hm-wb-inspector="browser"/)
  assert.match(panel(open('inspector', { wbPanel: 'files' }), { presentation: 'sheet' }), /data-hm-wb-inspector-tab="screen"[^>]*class="[^"]*min-h-\[44px\]/, 'sub-tabs are 44px targets in a sheet')
})

test('side chat: a known thread renders the ChatThreadView (header, messages of THAT thread only, suggestions, composer, labelled sample); an unknown thread says so', () => {
  const markup = panel(open('side_chat', { wbThread: 't-dm-avery' }))
  assert.match(markup, /data-hm-wb-chat="t-dm-avery"/)
  assert.ok(markup.includes('Avery Quinn') && markup.includes('Direct message') && markup.includes('Do you have five minutes before the huddle?') && markup.includes('I will be there.') && markup.includes('Seen by Avery Quinn'))
  assert.ok(!markup.includes('Three provider licenses expire this month.'), 'no other thread\'s messages')
  assert.ok(markup.includes(WORKBENCH_SAMPLE_LABEL))
  for (const suggestion of ['Audit expiring licenses this month', 'Summarise today&#x27;s clinic bottlenecks', 'What needs me before Friday?']) assert.ok(markup.includes(suggestion), suggestion)
  assert.match(markup, /placeholder="Message — @ an agent to involve it"/)
  assert.match(markup, /data-hm-wb-chat-attach[^>]*disabled|disabled[^>]*data-hm-wb-chat-attach/)
  assert.match(markup, /data-hm-wb-chat-handoff[^>]*aria-disabled="true"/, 'Handoff to Work is not connected and says so')
  const chief = panel(open('side_chat', { wbThread: 'chief' }))
  assert.ok(chief.includes('mentioned you') && !chief.includes('Three provider licenses') && chief.includes('Good morning. Two items need you before Friday.'))
  const unknown = panel(open('side_chat', { wbThread: 'no-such-thread' }))
  assert.match(unknown, /data-hm-wb-unknown-thread[^>]*>The thread &quot;no-such-thread&quot; is not part of the sample data\./)
  assert.ok(unknown.includes('Phase 1 skeleton'))
})

test('side chat: a chat tab in the store appears in the tab bar with its participant, thread id and "current" state', () => {
  workbenchStore.reset()
  workbenchStore.openChatTab({ threadId: 't-dm-avery', participantId: 'm-avery', participantKind: 'human', title: 'Avery Quinn' })
  const markup = html(React.createElement(WorkbenchPanel, { route: open('side_chat', { wbThread: 't-dm-avery' }), navigate: noop }))
  const chatTab = tag(markup, 'data-hm-wb-chat-tab=')[0]
  assert.match(chatTab, /data-hm-wb-chat-tab="human-m-avery"/)
  assert.match(chatTab, /data-thread-id="t-dm-avery"/)
  assert.match(chatTab, /aria-current="page"/)
  assert.ok(markup.includes('>Avery Quinn</button>'))
  workbenchStore.reset()
})

test('skeleton tabs list a close button per tab only when more than one tab is open', () => {
  assert.equal(tag(panel(open('file')), 'data-hm-wb-close-tab=').length, 3)
  workbenchStore.reset()
  workbenchStore.closeTab('tab-inspector'); workbenchStore.closeTab('tab-side-chat')
  const one = html(React.createElement(WorkbenchPanel, { route: open('file'), navigate: noop }))
  assert.equal(tag(one, 'data-hm-wb-close-tab=').length, 0)
  workbenchStore.reset()
})

test('sheet presentation: a full-height overlay (absolute inset-0), not a 380px column, with 44px tab / + / close targets', () => {
  const markup = panel(open('start'), { presentation: 'sheet' })
  const aside = tag(markup, 'data-hm-workbench=')[0]
  assert.match(aside, /data-hm-workbench="sheet"/)
  assert.match(aside, /absolute inset-0/)
  assert.ok(!/w-\[380px\]/.test(aside))
  assert.match(tag(markup, 'data-hm-wb-close')[0], /min-h-\[44px\] min-w-\[44px\]/)
  assert.match(tag(markup, 'data-hm-wb-add-tab')[0], /min-h-\[44px\] min-w-\[44px\]/)
  assert.match(tag(markup, 'data-hm-wb-tab="start"')[0], /min-h-\[44px\]/)
})

test('pill: only while the panel is CLOSED ("never both a workbench and a pill"); the unread count shows only when positive', () => {
  const render = (route, count) => html(React.createElement(WorkbenchPill, { route, navigate: noop, count }))
  assert.equal(render(open('start'), 3), '', 'open: no pill')
  const closed = render(routeAt('inbox'), 3)
  assert.match(closed, /<button[^>]*data-hm-ask-mogul=""/)
  assert.ok(closed.includes('Ask MOGUL'))
  assert.match(closed, /aria-label="Ask MOGUL, 3 unread\. Opens the chat with Chief of Staff"/, 'the number and its destination are named together')
  assert.match(closed, /<span data-hm-ask-mogul-count[^>]*>3<\/span>/)
  assert.ok(!render(routeAt('inbox'), 0).includes('data-hm-ask-mogul-count'))
  assert.match(render(routeAt('inbox'), null), /data-hm-ask-mogul-count[^>]*>3</, 'no caller count: the pill counts the SAME fixture it opens')
  assert.ok(!html(React.createElement(WorkbenchPill, { route: routeAt('inbox'), navigate: noop, chat: [] })).includes('data-hm-ask-mogul-count'), 'nothing unread: no number')
  assert.ok(!html(React.createElement(WorkbenchPill, { route: routeAt('inbox'), navigate: noop, count: 3, chat: [] })).includes('data-hm-ask-mogul-count'), 'a count with no chat to open is not shown either')
  assert.match(closed, /min-h-\[44px\]/)
})

/* ── mounted in the shell ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

let shellModule
async function loadShell() {
  if (shellModule === undefined) shellModule = loadShellOnce()
  return shellModule
}
async function loadShellOnce() {
  const root = new URL('../web/src/studio/hm/', import.meta.url)
  let src = read('web/src/studio/hm/shell.js')
  const icons = src.match(/import \{([^}]*)\} from 'lucide-react'/)[1].split(',').map(name => name.trim()).filter(Boolean)
  const dir = mkdtempSync(join(tmpdir(), 'hm-wb-shell-'))
  writeFileSync(join(dir, 'icons.mjs'), icons.map(name => `export const ${name} = props => globalThis.__testH('svg', { 'data-icon': '${name}', className: props.className })`).join('\n'))
  src = src.replace("from 'lucide-react'", `from '${pathToFileURL(join(dir, 'icons.mjs')).href}'`)
  src = src.replace(/from '\.\.\/context\.js'/, `from '${new URL('../context.js', root).href}'`)
  src = src.replace(/from '\.\/([\w-]+\.js)'/g, (_, file) => `from '${new URL(file, root).href}'`)
  const file = join(dir, 'shell.mjs')
  writeFileSync(file, src)
  try { return await import(pathToFileURL(file).href) } finally { rmSync(dir, { recursive: true, force: true }) }
}
async function renderShell(props) {
  globalThis.__testH = React.createElement
  workbenchStore.reset()
  const { HeyMogulShell } = await loadShell()
  return html(React.createElement(HeyMogulShell, { navigate: noop, badges: { inbox: 2, chat: 3 }, pinned: [], onPinnedChange: noop, createActions: [], ...props }, React.createElement('div', { 'data-probe': 'child' }, 'page')))
}

test('shell: workbench={true} mounts the header toggle NEXT TO Create (with the "3" badge) and the Ask MOGUL pill (chat count) while closed; no panel yet', async () => {
  const markup = await renderShell({ route: routeAt('inbox'), initialWidth: 1280, workbench: true })
  assert.ok(markup.indexOf('data-hm-create=') > 0 && markup.indexOf('data-hm-create=') < markup.indexOf('data-hm-workbench-toggle='), 'the toggle follows Create in the header')
  assert.ok(markup.indexOf('data-hm-workbench-toggle=') - markup.indexOf('data-hm-create=') < 1500, 'and sits right beside it')
  assert.match(markup, /data-hm-workbench-toggle="closed"[^>]*>[\s\S]*?data-hm-workbench-count[^>]*>3</)
  assert.match(markup, /data-hm-ask-mogul-count[^>]*>3</, 'the pill carries the rail\'s Chat count')
  assert.ok(!markup.includes('data-hm-workbench="'), 'closed: no panel')
})

test('shell: with ?wb=open the panel is a flex SIBLING right of the outlet inside the frame, the pill is gone, and the toggle reads open', async () => {
  const markup = await renderShell({ route: open('inspector'), initialWidth: 1280, workbench: true })
  assert.match(markup, /data-hm-workbench="column"/)
  assert.ok(markup.indexOf('data-hm-outlet=') < markup.indexOf('data-hm-workbench="column"'), 'right of the outlet')
  assert.ok(markup.indexOf('data-hm-workbench="column"') > markup.indexOf('</main>'), 'a sibling of <main>, not inside it')
  assert.ok(!markup.includes('data-hm-ask-mogul'), 'never both a workbench and a pill')
  assert.match(markup, /data-hm-workbench-toggle="open"/)
  assert.ok(markup.includes('data-probe="child"'), 'the page is still rendered')
  const outletEnd = markup.indexOf('</main>')
  assert.ok(markup.lastIndexOf('data-hm-frame=', outletEnd) > 0, 'inside the frame')
})

test('shell: universal on every surface and in the rail / native compositions; a phone (or <1100px) gets the sheet; the native composition keeps it', async () => {
  for (const surface of ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'automation', 'sites', 'knowledge', 'workspace-settings']) {
    const markup = await renderShell({ route: routeAt(surface, { wb: 'open', wbTab: 'file' }), initialWidth: 1280, workbench: true })
    assert.match(markup, /data-hm-workbench="column"/, surface)
    assert.match(markup, /data-hm-wb-body="file"/, surface)
  }
  for (const extra of [{ composition: 'native' }, { composition: 'native', railMode: true }]) {
    const markup = await renderShell({ route: open('start'), initialWidth: 1280, workbench: true, ...extra })
    assert.match(markup, /data-hm-workbench="column"/)
    assert.match(markup, /data-hm-workbench-toggle/)
  }
  const narrow = await renderShell({ route: open('start'), initialWidth: 1000, workbench: true })
  assert.match(narrow, /data-hm-workbench="sheet"/)
  const phone = await renderShell({ route: open('start'), initialWidth: 1280, initialViewport: 'phone', workbench: true })
  assert.match(phone, /data-hm-workbench="sheet"/)
  assert.match(phone, /data-hm-workbench-toggle[^>]*min-h-\[44px\]|min-h-\[44px\][^>]*data-hm-workbench-toggle/, '44px toggle on a phone')
})

test('shell: anything but workbench === true mounts NONE of it (session composition uses the host right drawer)', async () => {
  for (const props of [{}, { workbench: false }, { workbench: undefined }, { workbench: 'true' }, { workbench: 1 }, { workbench: { open() {} } }]) {
    const markup = await renderShell({ route: open('inspector'), initialWidth: 1280, ...props })
    assert.ok(!markup.includes('data-hm-workbench') && !markup.includes('data-hm-ask-mogul') && !markup.includes('data-hm-wb-'), JSON.stringify(Object.keys(props)))
    assert.ok(markup.includes('data-probe="child"'))
  }
})

/* ── structural pins ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('structure: shell.js mounts the three components ONLY behind the workbench prop; client.src.js sets it on every page (the session composition that turned it off is retired, D22)', () => {
  const shell = read('web/src/studio/hm/shell.js')
  assert.match(shell, /const wbOn = workbench === true/)
  assert.equal((shell.match(/wbOn(?: && !mobile)? \? h\(Workbench(?:Toggle|Panel|Pill)\b/g) ?? []).length, 3, 'toggle, panel and the floating (desktop) pill, each guarded by wbOn')
  assert.equal((shell.match(/h\(Workbench(?:Toggle|Panel|Pill)\b/g) ?? []).length, 4, 'and mounted nowhere else: the fourth is the phone\'s DOCKED pill (review M9)')
  assert.match(shell, /wbOn && mobile && !wbOpen \? h\('div', \{ 'data-hm-ask-dock'[^]*dock: true/, 'on a phone the pill sits in its own row, not over the page')
  assert.match(shell, /workbenchEscapeCloses\(/)
  assert.match(shell, /import \{ [^}]*WorkbenchPanel[^}]*\} from '\.\/workbench-views\.js'/)
  const client = read('client.src.js')
  assert.match(client, /workbench: true,/)
  assert.ok(!/workbenchHost|props\?\.workbench\?\.open/.test(client), 'no host-drawer switch is left')
  assert.match(client, /h\(HeyMogulShell, \{[\s\S]{0,1800}workbench: /)
  const toggleAt = shell.indexOf('h(WorkbenchToggle'), createAt = shell.indexOf('createMenu(),\n')
  assert.ok(toggleAt > createAt && toggleAt - createAt < 200, 'the toggle sits right after createMenu() in the header')
})

test('structure: the new modules are leaves of the right shape (no router, no lucide, no iframe, no real network); routes.js depends on the route leaf, never the reverse', () => {
  for (const file of ['workbench-route.js', 'workbench-store.js', 'workbench-chat.js', 'workbench-sample.js', 'workbench-views.js']) {
    const source = read(`web/src/studio/hm/${file}`)
    assert.ok(!/react-router|shadcn|lucide-react|<iframe|'iframe'|fetch\(|XMLHttpRequest|WebSocket|dangerouslySetInnerHTML|localStorage|window\./.test(source.replace(/\/\*[\s\S]*?\*\//g, '')), `${file}: no router / lucide / iframe / network / storage`)
    for (const match of source.matchAll(/^export (?:async )?(?:function|const) ([A-Za-z_$][\w$]*)/gm)) {
      assert.ok(/^(?:workbench|Workbench|WORKBENCH_|THREAD_TYPE_|openWorkbench|DEFAULT_WORKBENCH)/.test(match[1]), `${file}: export ${match[1]} carries the workbench prefix`)
    }
  }
  const route = read('web/src/studio/hm/workbench-route.js')
  assert.ok(!/from '\.\//.test(route), 'workbench-route.js imports nothing (routes.js imports it)')
  assert.match(read('web/src/studio/hm/routes.js'), /from '\.\/workbench-route\.js'/)
})

test('structure: every <button> in the workbench views carries a rounded-* class and states its own padding / border; every lit colour has a dark: partner', () => {
  const source = read('web/src/studio/hm/workbench-views.js')
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of code.matchAll(/h\('button',\s*\{([\s\S]*?)\}\s*(?:,|\))/g)) {
    const props = match[1]
    if (!/className/.test(props)) continue
    assert.ok(/rounded-|BTN|headBtn|chip/.test(props) || /cx\([^)]*rounded-/.test(props), `a button without rounded-*: ${props.slice(0, 120)}`)
  }
  const constants = { BTN: /const BTN = '([^']+)'/, headBtn: /const headBtn = '([^']+)'/, chip: /const chip = '([^']+)'/ }
  for (const [name, pattern] of Object.entries(constants)) if (name !== 'BTN') assert.match(pattern.exec(code)?.[1] ?? '', /rounded-/, name)
  const lit = [/\bbg-white\b/, /\bbg-slate-(?:50|100|200)\b/, /\btext-slate-(?:500|600|700|800|900)\b/, /\bborder-slate-(?:200|300)\b/, /\b(?:bg|text|border)-(?:indigo|emerald|violet|amber)-(?:50|200|700|800)\b/]
  const prefix = token => /\b(bg|text|border)-/.exec(token)[1]
  const bad = []
  for (const match of code.matchAll(/'([^'\n]*)'/g)) {
    const text = match[1]
    if (!/\b(?:bg|text|border)-/.test(text)) continue
    for (const token of text.split(/\s+/)) {
      if (token.startsWith('dark:') || token.startsWith('hover:') || token.startsWith('focus') || token.startsWith('from-') || token.startsWith('to-')) continue
      if (!lit.some(pattern => pattern.test(token))) continue
      if (!new RegExp(`\\bdark:(?:hover:)?${prefix(token)}-`).test(text)) bad.push(`${token} in '${text.slice(0, 80)}'`)
    }
  }
  assert.deepEqual(bad, [], 'lit colours without a dark: partner in the same class string')
})
