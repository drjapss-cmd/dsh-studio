// Unit tests for tools/lib/cdp.mjs: framing, id correlation, timeouts, event routing, key tables.
// No Chrome and no network: a fake in-process WebSocket-like object stands in for the socket.
import assert from 'node:assert/strict'
import test from 'node:test'

import { CdpConnection, CdpError, Page, keyEvents, parseDevToolsActivePort, waitUntil } from '../tools/lib/cdp.mjs'

class FakeSocket {
  constructor() {
    this.sent = []
    this.handlers = { message: [], close: [], error: [], open: [] }
    this.closed = false
  }
  addEventListener(type, fn) { this.handlers[type]?.push(fn) }
  send(data) { if (this.closed) throw new Error('socket closed'); this.sent.push(JSON.parse(data)) }
  close() { this.closed = true; for (const fn of this.handlers.close) fn({}) }
  deliver(message) { for (const fn of this.handlers.message) fn({ data: typeof message === 'string' ? message : JSON.stringify(message) }) }
}

const tick = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms))

test('send frames a JSON command with a monotonically increasing id and optional sessionId', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const first = conn.send('Page.enable')
  const second = conn.send('Runtime.evaluate', { expression: '1' }, { sessionId: 'S1' })
  assert.deepEqual(socket.sent[0], { id: 1, method: 'Page.enable', params: {} })
  assert.deepEqual(socket.sent[1], { id: 2, method: 'Runtime.evaluate', params: { expression: '1' }, sessionId: 'S1' })
  socket.deliver({ id: 1, result: {} })
  socket.deliver({ id: 2, result: { result: { value: 1 } } })
  assert.deepEqual(await first, {})
  assert.deepEqual(await second, { result: { value: 1 } })
})

test('responses are correlated by id even when they arrive out of order', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const a = conn.send('A')
  const b = conn.send('B')
  const c = conn.send('C')
  socket.deliver({ id: 3, result: { v: 'c' } })
  socket.deliver({ id: 1, result: { v: 'a' } })
  socket.deliver({ id: 2, result: { v: 'b' } })
  assert.deepEqual(await Promise.all([a, b, c]), [{ v: 'a' }, { v: 'b' }, { v: 'c' }])
  assert.equal(conn.pending.size, 0)
})

test('protocol errors reject with CdpError carrying code and method', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const call = conn.send('DOM.querySelector')
  socket.deliver({ id: 1, error: { code: -32000, message: 'No node with given id' } })
  await assert.rejects(call, error => error instanceof CdpError && error.code === -32000 && error.method === 'DOM.querySelector' && /No node/.test(error.message))
})

test('a call that never gets an answer times out, is removed, and a late answer is ignored', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket, { timeoutMs: 20 })
  const call = conn.send('Page.navigate')
  await assert.rejects(call, error => error.code === 'ETIMEDOUT' && /timed out after 20ms/.test(error.message))
  assert.equal(conn.pending.size, 0)
  socket.deliver({ id: 1, result: {} }) // must not throw or resurrect anything
  const override = conn.send('Slow', {}, { timeoutMs: 5 })
  await assert.rejects(override, error => /timed out after 5ms/.test(error.message))
})

test('events fan out to listeners with their sessionId; unsubscribe works; garbage frames are ignored', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const seen = []
  const off = conn.on('Runtime.consoleAPICalled', (params, sessionId) => seen.push([params.type, sessionId]))
  socket.deliver({ method: 'Runtime.consoleAPICalled', params: { type: 'error' }, sessionId: 'S1' })
  socket.deliver('not json at all')
  socket.deliver('null')
  socket.deliver({ method: 'Runtime.consoleAPICalled', params: { type: 'log' } })
  off()
  socket.deliver({ method: 'Runtime.consoleAPICalled', params: { type: 'warn' } })
  assert.deepEqual(seen, [['error', 'S1'], ['log', '']])
})

test('a throwing listener does not break the message pump', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  conn.on('E', () => { throw new Error('boom') })
  const call = conn.send('X')
  socket.deliver({ method: 'E', params: {} })
  socket.deliver({ id: 1, result: { ok: true } })
  assert.deepEqual(await call, { ok: true })
})

test('waitForEvent resolves on the first matching event, honours sessionId + predicate, and times out', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const wait = conn.waitForEvent('Page.loadEventFired', { sessionId: 'S2', predicate: params => params.n === 2 })
  socket.deliver({ method: 'Page.loadEventFired', params: { n: 2 }, sessionId: 'S1' })
  socket.deliver({ method: 'Page.loadEventFired', params: { n: 1 }, sessionId: 'S2' })
  socket.deliver({ method: 'Page.loadEventFired', params: { n: 2 }, sessionId: 'S2' })
  assert.deepEqual(await wait, { n: 2 })
  await assert.rejects(conn.waitForEvent('Never', { timeoutMs: 15 }), error => error.code === 'ETIMEDOUT')
  assert.equal(conn.listeners.get('Never').size, 0, 'timed-out waiter unsubscribes itself')
})

test('closing rejects every pending call, refuses new ones, and emits the closed event once', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  let closedEvents = 0
  conn.on('__closed__', () => { closedEvents += 1 })
  const pending = conn.send('Long')
  socket.close()
  await assert.rejects(pending, /connection lost/)
  await assert.rejects(conn.send('After'), /connection is closed/)
  conn.close()
  assert.equal(closedEvents, 1)
})

test('send surfaces a socket send failure as CdpError and leaves no pending entry', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  socket.closed = true
  await assert.rejects(conn.send('X'), /send failed/)
  assert.equal(conn.pending.size, 0)
})

test('connect() works with an injected WebSocket implementation and times out when it never opens', async () => {
  class OpeningSocket extends FakeSocket {
    constructor(url) { super(); this.url = url; setTimeout(() => this.handlers.open.forEach(fn => fn({})), 1) }
  }
  const conn = await CdpConnection.connect('ws://127.0.0.1:1/devtools/browser/x', { WebSocketImpl: OpeningSocket })
  assert.ok(conn instanceof CdpConnection)
  class SilentSocket extends FakeSocket {}
  await assert.rejects(CdpConnection.connect('ws://127.0.0.1:1/x', { WebSocketImpl: SilentSocket, timeoutMs: 15 }), /timed out/)
  await assert.rejects(CdpConnection.connect('ws://x', { WebSocketImpl: null }), /No global WebSocket/)
})

test('Page routes only its own session: evaluate value, console errors, exceptions', async () => {
  const socket = new FakeSocket()
  const conn = new CdpConnection(socket)
  const page = new Page(conn, 'S1', 'T1')
  const evaluating = page.evaluate('1 + 1')
  assert.equal(socket.sent[0].method, 'Runtime.evaluate')
  assert.equal(socket.sent[0].sessionId, 'S1')
  assert.equal(socket.sent[0].params.awaitPromise, true)
  assert.equal(socket.sent[0].params.returnByValue, true)
  socket.deliver({ id: 1, result: { result: { type: 'number', value: 2 } } })
  assert.equal(await evaluating, 2)

  socket.deliver({ method: 'Runtime.consoleAPICalled', sessionId: 'S1', params: { type: 'error', args: [{ value: 'bad' }, { value: 7 }] } })
  socket.deliver({ method: 'Runtime.consoleAPICalled', sessionId: 'S1', params: { type: 'log', args: [{ value: 'fine' }] } })
  socket.deliver({ method: 'Runtime.consoleAPICalled', sessionId: 'S1', params: { type: 'error', args: [{ value: 'Warning: Each child in a list needs a key' }] } })
  socket.deliver({ method: 'Runtime.consoleAPICalled', sessionId: 'OTHER', params: { type: 'error', args: [{ value: 'not mine' }] } })
  socket.deliver({ method: 'Runtime.exceptionThrown', sessionId: 'S1', params: { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x is undefined' } } } })
  socket.deliver({ method: 'Log.entryAdded', sessionId: 'S1', params: { entry: { level: 'error', source: 'network', text: 'Failed to load', url: 'http://x/y' } } })
  socket.deliver({ method: 'Log.entryAdded', sessionId: 'S1', params: { entry: { level: 'warning', source: 'other', text: 'meh' } } })
  assert.deepEqual(page.consoleErrors, ['bad 7', '[network] Failed to load (http://x/y)'])
  assert.deepEqual(page.devWarnings, ['Warning: Each child in a list needs a key'], 'React dev warnings are kept apart from real errors')
  assert.deepEqual(page.exceptions, ['TypeError: x is undefined'])
  page.clearCaptured()
  assert.equal(page.consoleErrors.length + page.exceptions.length + page.consoleLog.length, 0)
})

test('Page.evaluate serialises function arguments and throws on page exceptions', async () => {
  const socket = new FakeSocket()
  const page = new Page(new CdpConnection(socket), 'S1', 'T1')
  const call = page.evaluate((a, b) => a + b, 2, 'x')
  assert.match(socket.sent[0].params.expression, /\(\.\.\.\[2,"x"\]\)$/)
  socket.deliver({ id: 1, result: { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: nope' } } } })
  await assert.rejects(call, /ReferenceError: nope/)
})

test('Page.click sends move, press, release at the element centre and refuses covered targets', async () => {
  const socket = new FakeSocket()
  const page = new Page(new CdpConnection(socket), 'S1', 'T1')
  const respond = async value => { await tick(); socket.deliver({ id: socket.sent.length, result: { result: { value } } }) }
  const clicking = page.click('#btn')
  await respond({ x: 40, y: 20, width: 80, height: 40, hit: true })
  for (let i = 0; i < 3; i += 1) { await tick(); socket.deliver({ id: socket.sent.length, result: {} }) }
  await clicking
  const mouse = socket.sent.filter(frame => frame.method === 'Input.dispatchMouseEvent').map(frame => [frame.params.type, frame.params.x, frame.params.y])
  assert.deepEqual(mouse, [['mouseMoved', 40, 20], ['mousePressed', 40, 20], ['mouseReleased', 40, 20]])

  const covered = page.click('#btn')
  await respond({ x: 1, y: 2, width: 3, height: 4, hit: false })
  await assert.rejects(covered, /covered by another element/)

  const missing = page.click('#nope')
  await respond(null)
  await assert.rejects(missing, /no element matches #nope/)
})

test('keyEvents: Tab / Enter / Space / Escape tables, modifiers and printable characters', () => {
  const [tabDown, tabUp] = keyEvents('Tab')
  assert.equal(tabDown.type, 'rawKeyDown')
  assert.equal(tabDown.windowsVirtualKeyCode, 9)
  assert.equal(tabUp.type, 'keyUp')
  const [shiftTab] = keyEvents('Tab', { shift: true })
  assert.equal(shiftTab.modifiers, 8)
  const [enterDown] = keyEvents('Enter')
  assert.equal(enterDown.type, 'keyDown')
  assert.equal(enterDown.text, '\r')
  const [spaceDown] = keyEvents('Space')
  assert.equal(spaceDown.key, ' ')
  assert.equal(spaceDown.code, 'Space')
  const [escDown] = keyEvents('Escape')
  assert.equal(escDown.windowsVirtualKeyCode, 27)
  assert.equal(escDown.text, undefined)
  const [letter] = keyEvents('a')
  assert.equal(letter.code, 'KeyA')
  const [chord] = keyEvents('a', { ctrl: true, alt: true })
  assert.equal(chord.modifiers, 3)
  assert.equal(chord.type, 'rawKeyDown')
  assert.throws(() => keyEvents('NotAKey'), /Unknown key/)
})

test('parseDevToolsActivePort reads the port and websocket path, and rejects junk', () => {
  assert.deepEqual(parseDevToolsActivePort('51234\n/devtools/browser/abc-123\n'), { port: 51234, path: '/devtools/browser/abc-123', url: 'ws://127.0.0.1:51234/devtools/browser/abc-123' })
  assert.equal(parseDevToolsActivePort(''), null)
  assert.equal(parseDevToolsActivePort('nope\n/x'), null)
  assert.equal(parseDevToolsActivePort('99999\n/x'), null)
})

test('waitUntil returns the first truthy value, tolerates throwing probes, and reports the description on timeout', async () => {
  let calls = 0
  const value = await waitUntil(() => { calls += 1; if (calls < 3) throw new Error('not yet'); return 'ready' }, { timeoutMs: 500, intervalMs: 1 })
  assert.equal(value, 'ready')
  await assert.rejects(waitUntil(() => false, { timeoutMs: 20, intervalMs: 2, describe: 'the moon' }), error => error.code === 'ETIMEDOUT' && /the moon/.test(error.message))
})

test('Page.setMedia sends Emulation.setEmulatedMedia with the feature list', async () => {
  const socket = new FakeSocket()
  const page = new Page(new CdpConnection(socket), 'S1', 'T1')
  const call = page.setMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  assert.deepEqual(socket.sent[0], { id: 1, method: 'Emulation.setEmulatedMedia', params: { media: '', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId: 'S1' })
  socket.deliver({ id: 1, result: {} })
  await call
})

test('Page.addInitScript registers the script for every new document', async () => {
  const socket = new FakeSocket()
  const page = new Page(new CdpConnection(socket), 'S1', 'T1')
  const call = page.addInitScript(() => { window.__x = 1 })
  assert.equal(socket.sent[0].method, 'Page.addScriptToEvaluateOnNewDocument')
  assert.match(socket.sent[0].params.source, /window\.__x = 1/)
  socket.deliver({ id: 1, result: { identifier: '1' } })
  await call
})
