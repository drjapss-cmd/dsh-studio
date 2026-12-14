/* Tiny Chrome DevTools Protocol client with zero dependencies (Node >= 22: global WebSocket + fetch).

   Layers:
     CdpConnection  - pure message framing: JSON in/out, id correlation, per-call timeouts, event fan-out, sessionId routing.
                      It only needs a WebSocket-LIKE object (send, close, addEventListener), so tests drive it with a fake.
     Page           - one flattened-session target: navigate, evaluate, real mouse/keyboard input, screenshots, console capture.
     launchChrome   - starts headless Chrome in a throw-away profile and ALWAYS cleans up (kill + rm) via close().

   Nothing here touches the network except 127.0.0.1 (the DevTools endpoint Chrome itself opens). */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export const DEFAULT_TIMEOUT_MS = 15000

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Short, safe description of a call's parameters for timeout messages (the evaluated expression is what you need to find the hang). */
function describeParams(params) {
  const text = params?.expression ?? params?.url ?? params?.type ?? ''
  return text === '' ? '' : ` [${String(text).replace(/\s+/g, ' ').slice(0, 140)}]`
}

export class CdpError extends Error {
  constructor(message, { code, method, data } = {}) {
    super(message)
    this.name = 'CdpError'
    this.code = code
    this.method = method
    this.data = data
  }
}

/** Parse the two-line DevToolsActivePort file Chrome writes into its user-data-dir: `<port>\n<browser ws path>`. */
export function parseDevToolsActivePort(content) {
  const lines = String(content ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const port = Number(lines[0])
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  const path = lines[1] ?? ''
  return { port, path, url: `ws://127.0.0.1:${port}${path}` }
}

/** Key table for input.press(): only what the harness needs; anything else falls back to a single printable character. */
const KEYS = Object.freeze({
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
})

export const MODIFIERS = Object.freeze({ alt: 1, ctrl: 2, meta: 4, shift: 8 })

/** Build the Input.dispatchKeyEvent parameter sets (keyDown + keyUp) for a key name. Pure, so it is unit-tested. */
export function keyEvents(name, { shift = false, ctrl = false, alt = false, meta = false } = {}) {
  const def = KEYS[name] ?? (String(name).length === 1
    ? { key: name, code: /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : '', keyCode: name.toUpperCase().charCodeAt(0), text: name }
    : null)
  if (def === null) throw new CdpError(`Unknown key: ${name}`)
  const modifiers = (alt ? MODIFIERS.alt : 0) | (ctrl ? MODIFIERS.ctrl : 0) | (meta ? MODIFIERS.meta : 0) | (shift ? MODIFIERS.shift : 0)
  const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers }
  const down = def.text !== undefined && !ctrl && !alt && !meta
    ? { ...base, type: 'keyDown', text: def.text, unmodifiedText: def.text }
    : { ...base, type: 'rawKeyDown' }
  return [down, { ...base, type: 'keyUp' }]
}

/** JSON-RPC-ish framing over a WebSocket-like. `socket` needs send(), close() and addEventListener(type, fn). */
export class CdpConnection {
  constructor(socket, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.socket = socket
    this.timeoutMs = timeoutMs
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.closed = false
    socket.addEventListener('message', event => this.#onMessage(event.data))
    socket.addEventListener('close', () => this.#onClose('socket closed'))
    socket.addEventListener('error', () => this.#onClose('socket error'))
  }

  /** Open a real WebSocket (or an injected implementation) and resolve once it is open. */
  static connect(url, { WebSocketImpl = globalThis.WebSocket, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      if (typeof WebSocketImpl !== 'function') { reject(new CdpError('No global WebSocket: Node >= 22 is required')); return }
      const socket = new WebSocketImpl(url)
      const timer = setTimeout(() => { try { socket.close() } catch { /* already closing */ } reject(new CdpError(`WebSocket connect timed out: ${url}`)) }, timeoutMs)
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(new CdpConnection(socket, { timeoutMs })) })
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new CdpError(`WebSocket connect failed: ${url}`)) })
    })
  }

  #onMessage(raw) {
    let message
    try { message = JSON.parse(typeof raw === 'string' ? raw : String(raw)) } catch { return }
    if (message === null || typeof message !== 'object') return
    if (typeof message.id === 'number') {
      const entry = this.pending.get(message.id)
      if (entry === undefined) return // late answer for a call that already timed out
      this.pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error !== undefined) entry.reject(new CdpError(`${entry.method}: ${message.error.message ?? 'protocol error'}`, { code: message.error.code, method: entry.method, data: message.error.data }))
      else entry.resolve(message.result ?? {})
      return
    }
    if (typeof message.method === 'string') this.#emit(message.method, message.params ?? {}, message.sessionId ?? '')
  }

  #onClose(reason) {
    if (this.closed) return
    this.closed = true
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new CdpError(`${entry.method}: connection lost (${reason})`, { method: entry.method }))
      this.pending.delete(id)
    }
    this.#emit('__closed__', { reason }, '')
  }

  #emit(method, params, sessionId) {
    for (const fn of [...(this.listeners.get(method) ?? [])]) {
      try { fn(params, sessionId) } catch { /* a listener must never break the pump */ }
    }
  }

  /** Send one command; resolves with `result`, rejects on protocol error, timeout or lost connection. */
  send(method, params = {}, { sessionId = '', timeoutMs = this.timeoutMs } = {}) {
    if (this.closed) return Promise.reject(new CdpError(`${method}: connection is closed`, { method }))
    const id = this.nextId
    this.nextId += 1
    const frame = { id, method, params }
    if (sessionId !== '') frame.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new CdpError(`${method}: timed out after ${timeoutMs}ms${describeParams(params)}`, { method, code: 'ETIMEDOUT' }))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      try { this.socket.send(JSON.stringify(frame)) } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new CdpError(`${method}: send failed (${error?.message ?? error})`, { method }))
      }
    })
  }

  /** Subscribe to an event; returns the unsubscribe function. */
  on(method, fn) {
    const set = this.listeners.get(method) ?? new Set()
    set.add(fn)
    this.listeners.set(method, set)
    return () => set.delete(fn)
  }

  /** Resolve with the params of the next matching event (optionally filtered by sessionId / predicate). */
  waitForEvent(method, { sessionId = '', predicate = () => true, timeoutMs = this.timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      const off = this.on(method, (params, from) => {
        if (sessionId !== '' && from !== sessionId) return
        if (!predicate(params)) return
        clearTimeout(timer)
        off()
        resolve(params)
      })
      const timer = setTimeout(() => { off(); reject(new CdpError(`${method}: no event within ${timeoutMs}ms`, { method, code: 'ETIMEDOUT' })) }, timeoutMs)
    })
  }

  close() {
    this.#onClose('closed by client')
    try { this.socket.close() } catch { /* already closed */ }
  }
}

/** Poll `fn` until it returns a truthy value; resolves with that value, rejects with `describe` on timeout. */
export async function waitUntil(fn, { timeoutMs = 8000, intervalMs = 50, describe = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) { last = error }
    if (Date.now() >= deadline) throw new CdpError(`waitFor timed out after ${timeoutMs}ms: ${describe}${last instanceof Error ? ` (${last.message})` : ''}`, { code: 'ETIMEDOUT' })
    await sleep(intervalMs)
  }
}

/** One browser tab, driven through a flattened Target session. */
export class Page {
  constructor(conn, sessionId, targetId) {
    this.conn = conn
    this.sessionId = sessionId
    this.targetId = targetId
    this.consoleErrors = []
    /** React development-build warnings (console.error('Warning: …')): real signal, but not an application error. */
    this.devWarnings = []
    this.consoleLog = []
    this.exceptions = []
    this.failedRequests = []
    this.viewport = null
    conn.on('Runtime.consoleAPICalled', (params, from) => {
      if (from !== sessionId) return
      const text = (params.args ?? []).map(arg => arg.value ?? arg.description ?? arg.type).join(' ')
      this.consoleLog.push({ type: params.type, text })
      if (params.type === 'error' || params.type === 'assert') (/^Warning: /.test(text) ? this.devWarnings : this.consoleErrors).push(text)
    })
    conn.on('Runtime.exceptionThrown', (params, from) => {
      if (from !== sessionId) return
      const details = params.exceptionDetails ?? {}
      this.exceptions.push(details.exception?.description ?? details.text ?? 'exception')
    })
    conn.on('Log.entryAdded', (params, from) => {
      if (from !== sessionId) return
      const entry = params.entry ?? {}
      if (entry.level === 'error') this.consoleErrors.push(`[${entry.source}] ${entry.text}${entry.url ? ` (${entry.url})` : ''}`)
    })
    conn.on('Network.loadingFailed', (params, from) => {
      if (from !== sessionId || params.canceled === true) return
      this.failedRequests.push(params.errorText ?? 'loadingFailed')
    })
  }

  static async open(conn, url = 'about:blank') {
    const { targetId } = await conn.send('Target.createTarget', { url })
    const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true })
    await conn.send('Target.activateTarget', { targetId }).catch(() => {}) // a background tab throttles requestAnimationFrame
    const page = new Page(conn, sessionId, targetId)
    await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable'].map(method => page.send(method)))
    return page
  }

  send(method, params = {}, options = {}) { return this.conn.send(method, params, { sessionId: this.sessionId, ...options }) }

  /** Run `source` (string or function) in every new document before page scripts, now and after navigations/reloads. */
  async addInitScript(source) {
    const expression = typeof source === 'function' ? `(${source.toString()})()` : String(source)
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: expression })
  }

  /** Reset the console / exception buffers (e.g. before a measured step). */
  clearCaptured() {
    this.consoleErrors.length = 0
    this.devWarnings.length = 0
    this.consoleLog.length = 0
    this.exceptions.length = 0
    this.failedRequests.length = 0
  }

  /** Emulate a viewport. `mobile` also turns on touch emulation and the mobile meta-viewport behaviour. */
  async setViewport({ width, height, deviceScaleFactor = 1, mobile = false }) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile, screenWidth: width, screenHeight: height })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 })
    // NOTE: do NOT enable Emulation.setEmitTouchEventsForMouse: with it Input.dispatchMouseEvent hangs in headless Chrome.
    this.viewport = { width, height, deviceScaleFactor, mobile }
  }

  /** Emulate CSS media features, e.g. setMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }]). Pass [] to reset. */
  async setMedia(features = [], media = '') {
    await this.send('Emulation.setEmulatedMedia', { media, features })
  }

  /** Navigate and wait for the load event. */
  async navigate(url, { timeoutMs = 20000 } = {}) {
    const loaded = this.conn.waitForEvent('Page.loadEventFired', { sessionId: this.sessionId, timeoutMs })
    loaded.catch(() => {})
    const result = await this.send('Page.navigate', { url })
    if (result.errorText) throw new CdpError(`navigate ${url}: ${result.errorText}`)
    // a pure fragment change never fires a load event
    if (result.loaderId === undefined) return
    await loaded
  }

  async reload({ timeoutMs = 20000 } = {}) {
    const loaded = this.conn.waitForEvent('Page.loadEventFired', { sessionId: this.sessionId, timeoutMs })
    loaded.catch(() => {})
    await this.send('Page.reload', { ignoreCache: true })
    await loaded
  }

  /** Evaluate an expression (string) or function (called with `args`, JSON-serialised) in the page; awaits promises. */
  async evaluate(source, ...args) {
    const expression = typeof source === 'function' ? `(${source.toString()})(...${JSON.stringify(args)})` : String(source)
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails
      throw new CdpError(`evaluate failed: ${detail.exception?.description ?? detail.text}`)
    }
    return result.result?.value
  }

  /** waitFor(predicate): predicate is a function or expression string evaluated in the page until truthy. */
  waitFor(predicate, { timeoutMs = 8000, intervalMs = 50, describe, args = [] } = {}) {
    return waitUntil(() => this.evaluate(predicate, ...args), { timeoutMs, intervalMs, describe: describe ?? String(predicate).slice(0, 120) })
  }

  /** Centre of the first element matching `selector` (scrolled into view), plus whether it is the hit-test target. */
  async centerOf(selector, { scroll = true } = {}) {
    const info = await this.evaluate((sel, allowScroll) => {
      const node = typeof sel === 'string' ? document.querySelector(sel) : null
      if (node === null) return null
      const measure = () => {
        const box = node.getBoundingClientRect()
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        const hit = document.elementFromPoint(x, y)
        return { x, y, width: box.width, height: box.height, hit: hit !== null && (hit === node || node.contains(hit) || hit.contains(node)), inView: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth }
      }
      /* Do NOT scroll an element that is already reachable: a needless scrollIntoView({block:'center'}) moves every scrollable ancestor
         (it made the HeyMogul outlet jump 7px in C26, which looked like a product bug but was the harness). */
      let result = measure()
      if (allowScroll && !(result.inView && result.hit)) {
        node.scrollIntoView({ block: 'center', inline: 'center' })
        result = measure()
      }
      return result
    }, selector, scroll)
    if (info === null) throw new CdpError(`click: no element matches ${selector}`)
    return info
  }

  /** A REAL mouse click (move, press, release) at the centre of the element. Throws when something else covers the point. */
  async click(selector, { allowCovered = false, clickCount = 1, scroll = true } = {}) {
    const point = await this.centerOf(selector, { scroll })
    if (!point.hit && !allowCovered) throw new CdpError(`click: ${selector} is covered by another element at (${Math.round(point.x)}, ${Math.round(point.y)})`)
    await this.clickAt(point.x, point.y, { clickCount })
    return point
  }

  async clickAt(x, y, { clickCount = 1 } = {}) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount })
  }

  /** A real touch tap (touchStart/touchEnd) at the centre of the element; needs touch emulation (setViewport mobile). */
  async tap(selector) {
    const point = await this.centerOf(selector)
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] })
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return point
  }

  /** A real key press (keyDown + keyUp) delivered to whatever has focus. */
  async press(name, modifiers = {}) {
    for (const params of keyEvents(name, modifiers)) await this.send('Input.dispatchKeyEvent', params)
  }

  async focus(selector) {
    const ok = await this.evaluate(sel => { const node = document.querySelector(sel); if (node === null) return false; node.focus(); return document.activeElement === node }, selector)
    if (!ok) throw new CdpError(`focus: ${selector} did not take focus`)
  }

  /** Write a PNG; creates the parent directory. Returns the path. */
  async screenshot(path, { fullPage = false } = {}) {
    const params = { format: 'png', fromSurface: true }
    if (fullPage) {
      const size = await this.evaluate(() => ({ width: Math.max(document.documentElement.scrollWidth, innerWidth), height: Math.max(document.documentElement.scrollHeight, innerHeight) }))
      params.clip = { x: 0, y: 0, width: size.width, height: Math.min(size.height, 6000), scale: 1 }
      params.captureBeyondViewport = true
    }
    const { data } = await this.send('Page.captureScreenshot', params)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, Buffer.from(data, 'base64'))
    return path
  }

  async close() {
    await this.conn.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {})
  }
}

const CHROME_FLAGS = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', '--force-color-profile=srgb']

/** Launch headless Chrome in a fresh temp profile. Caller MUST `await browser.close()` (use try/finally). */
export async function launchChrome({ chromePath = process.env.CHROME_PATH ?? DEFAULT_CHROME, extraArgs = [], timeoutMs = 20000 } = {}) {
  if (!existsSync(chromePath)) throw new CdpError(`Chrome not found at ${chromePath} (set CHROME_PATH)`)
  const userDataDir = await mkdtemp(join(tmpdir(), 'hm-cdp-profile-'))
  let child
  let conn
  const close = async () => {
    try { conn?.close() } catch { /* ignore */ }
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      const raced = await Promise.race([exited.then(() => true), sleep(3000).then(() => false)])
      if (!raced) { child.kill('SIGKILL'); await Promise.race([exited, sleep(2000)]) }
    }
    await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  try {
    child = spawn(chromePath, [...CHROME_FLAGS, `--user-data-dir=${userDataDir}`, ...extraArgs, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-2000) })
    let exitedEarly = null
    child.once('exit', code => { exitedEarly = code })
    const active = await waitUntil(async () => {
      if (exitedEarly !== null) throw new CdpError(`Chrome exited early (code ${exitedEarly}): ${stderr.slice(-300)}`)
      const raw = await readFile(join(userDataDir, 'DevToolsActivePort'), 'utf8').catch(() => '')
      return parseDevToolsActivePort(raw)
    }, { timeoutMs, intervalMs: 100, describe: 'DevToolsActivePort' })
    conn = await CdpConnection.connect(active.url, { timeoutMs })
    const version = await conn.send('Browser.getVersion')
    return {
      conn,
      port: active.port,
      version: version.product,
      userDataDir,
      newPage: (url = 'about:blank') => Page.open(conn, url),
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}
