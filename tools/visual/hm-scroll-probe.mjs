#!/usr/bin/env node
/* Investigation probe (findings only, changes nothing): why does the HeyMogul outlet scrollTop go 0 -> 7 after clicking Kanban/Table on
   `#hm:/w/ws-heymogul/l/loc-qa-sandbox/processes?view=board` at the phone viewport?

   It instruments scrollIntoView / scrollTo / scrollBy / scroll / focus / scrollTop setters (with stacks) and a capture-phase scroll listener,
   then runs variants on fresh page loads: real tap, real mouse click, element.click(), overflow-anchor:none, other routes / viewport.
   Same fake host as hm-shell-check.mjs (reads its HARNESS_HTML). Local only; temp dirs are removed. */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { launchChrome } from '../lib/cdp.mjs'
import { buildFakeState } from './hm-fake-state.mjs'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const html = readFileSync(join(repo, 'tools/visual/hm-shell-check.mjs'), 'utf8').match(/const HARNESS_HTML = `([\s\S]*?)`\n/)[1]
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const route = path => `#hm:/w/ws-heymogul/l/loc-qa-sandbox/${path}`
const VIEWPORTS = { phone: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false } }

function instrumentation() {
  window.__log = []
  window.__last = null
  const short = el => (el === null || el === undefined ? String(el) : el === window ? 'window' : el === document ? 'document' : `${el.tagName?.toLowerCase?.() ?? '?'}${[...(el.attributes ?? [])].filter(a => a.name.startsWith('data-')).slice(0, 2).map(a => `[${a.name}${a.value ? '=' + a.value : ''}]`).join('')}`)
  const stackOf = () => String(new Error().stack).split('\n').slice(2, 9).map(line => line.trim().replace(/\(?https?:\/\/[^/]+\//, '(')).join(' <- ')
  const note = (kind, el, args) => { window.__last = { kind, el: short(el), args, t: Math.round(performance.now()), stack: stackOf() }; window.__log.push({ ...window.__last, type: 'call' }) }
  for (const name of ['scrollIntoView', 'scrollTo', 'scrollBy', 'scroll']) {
    const original = Element.prototype[name]
    Element.prototype[name] = function (...args) { note(name, this, JSON.stringify(args)); return original.apply(this, args) }
  }
  for (const name of ['scrollTo', 'scrollBy', 'scroll']) {
    const original = window[name]
    window[name] = function (...args) { note(`window.${name}`, window, JSON.stringify(args)); return original.apply(window, args) }
  }
  const focus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = function (options) { note('focus', this, JSON.stringify(options ?? null)); return focus.call(this, options) }
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get() { return descriptor.get.call(this) }, set(value) { note('scrollTop=', this, String(value)); descriptor.set.call(this, value) } })
  document.addEventListener('scroll', event => {
    const target = event.target
    const outlet = document.querySelector('[data-hm-outlet]')
    const relevant = target === document || target === outlet || (target instanceof Element && target.contains(outlet))
    if (!relevant) return
    const active = document.activeElement
    window.__log.push({ type: 'scroll', t: Math.round(performance.now()), target: short(target === document ? document.documentElement : target), scrollTop: target === document ? document.documentElement.scrollTop : target.scrollTop, scrollHeight: (target === document ? document.documentElement : target).scrollHeight, clientHeight: (target === document ? document.documentElement : target).clientHeight, active: short(active), lastCall: window.__last })
  }, true)
}

const metrics = page => page.evaluate(() => {
  const outlet = document.querySelector('[data-hm-outlet]')
  const chain = []
  for (let n = outlet; n !== null && n !== document.documentElement; n = n.parentElement) { const cs = getComputedStyle(n); if (/(auto|scroll)/.test(cs.overflowY) || n === outlet) chain.push({ el: `${n.tagName.toLowerCase()}${n.getAttribute('data-hm-outlet') !== null ? '[outlet]' : ''}`, scrollTop: n.scrollTop, scrollHeight: n.scrollHeight, clientHeight: n.clientHeight, overflowAnchor: cs.overflowAnchor }) }
  const bar = document.querySelector('[data-hm-projection-bar]')
  const toolbar = document.querySelector('[data-board-toolbar]')
  return { chain, projectionBar: bar === null ? null : { top: Math.round(bar.getBoundingClientRect().top), position: getComputedStyle(bar).position }, toolbarTop: toolbar === null ? null : Math.round(toolbar.getBoundingClientRect().top), windowScrollY: window.scrollY, active: document.activeElement?.outerHTML.slice(0, 90) }
})

const dir = await mkdtemp(join(tmpdir(), 'hm-scroll-probe-'))
const backend = await buildFakeState(dir)
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const send = (type, body) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }
  if (url.pathname === '/') return send('text/html', html)
  if (url.pathname === '/blank') return send('text/html', '<title>blank</title>')
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return }
  if (url.pathname === '/studio-api/state') return send('application/json', JSON.stringify({ ok: true, state: backend.publicState() }))
  if (url.pathname === '/studio-api/agents') return send('application/json', JSON.stringify({ ok: true, enabled: true, running: [], maxConcurrent: 2, effectiveMaxConcurrent: 2 }))
  if (url.pathname.startsWith('/studio-api/')) return send('application/json', JSON.stringify({ ok: true, items: [], state: backend.publicState() }))
  const files = { '/client.js': join(repo, 'client.js'), '/react.js': join(repo, 'web/node_modules/react/umd/react.development.js'), '/react-dom.js': join(repo, 'web/node_modules/react-dom/umd/react-dom.development.js') }
  if (files[url.pathname] !== undefined) return send('text/javascript', readFileSync(files[url.pathname]))
  res.writeHead(404); res.end()
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await launchChrome()
const out = []
try {
  const variant = async ({ label, viewport, path, action, antiAnchor = false, preventScrollFocus = false }) => {
    const page = await browser.newPage()
    await page.setViewport(VIEWPORTS[viewport])
    await page.addInitScript(instrumentation)
    await page.navigate(`${base}/blank`)
    await page.evaluate(() => localStorage.clear())
    await page.navigate(`${base}/?hostServices=all${route(path)}`)
    await page.waitFor(() => document.querySelector('[data-board-toolbar]') !== null, { timeoutMs: 8000 }).catch(() => {})
    await sleep(1500)
    if (antiAnchor) await page.evaluate(() => { for (let n = document.querySelector('[data-hm-outlet]'); n !== null; n = n.parentElement) n.style.overflowAnchor = 'none' })
    if (preventScrollFocus) await page.evaluate(() => { const f = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function (o) { return f.call(this, { ...(o ?? {}), preventScroll: true }) } })
    const before = await metrics(page)
    await page.evaluate(() => { window.__log.length = 0; window.__last = null })
    const results = []
    for (const view of ['table', 'kanban']) {
      if (action === 'tap') await page.tap(`[data-board-view="${view}"]`)
      else if (action === 'mouse') await page.click(`[data-board-view="${view}"]`)
      else await page.evaluate(v => document.querySelector(`[data-board-view="${v}"]`).click(), view)
      await sleep(700)
      results.push({ view, ...(await metrics(page)) })
    }
    const log = await page.evaluate(() => window.__log)
    const scrolls = log.filter(item => item.type === 'scroll')
    const calls = log.filter(item => item.type === 'call')
    out.push({ label, viewport, path, action, antiAnchor, before: before.chain.map(c => `${c.el} top=${c.scrollTop} sh=${c.scrollHeight} ch=${c.clientHeight} anchor=${c.overflowAnchor}`), after: results.map(r => ({ view: r.view, chain: r.chain.map(c => `${c.el} top=${c.scrollTop} sh=${c.scrollHeight} ch=${c.clientHeight}`), projectionBar: r.projectionBar, toolbarTop: r.toolbarTop, windowScrollY: r.windowScrollY })), scrollEvents: scrolls.map(s => ({ target: s.target, scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, activeElement: s.active, lastWrappedCall: s.lastCall === null ? null : { kind: s.lastCall.kind, el: s.lastCall.el, args: s.lastCall.args, msBeforeScroll: s.t - s.lastCall.t, stack: s.lastCall.stack } })), wrappedCalls: calls.map(c => ({ kind: c.kind, el: c.el, args: c.args, stack: c.stack.split(' <- ').slice(0, 4).join(' <- ') })).slice(0, 8), wrappedCallCount: calls.length })
    await page.close().catch(() => {})
  }
  await variant({ label: 'A real tap (touch)', viewport: 'phone', path: 'processes?view=board', action: 'tap' })
  await variant({ label: 'A2 real mouse click (what C26 uses)', viewport: 'phone', path: 'processes?view=board', action: 'mouse' })
  await variant({ label: 'B tap + overflow-anchor:none', viewport: 'phone', path: 'processes?view=board', action: 'tap', antiAnchor: true })
  await variant({ label: 'B2 mouse click + overflow-anchor:none', viewport: 'phone', path: 'processes?view=board', action: 'mouse', antiAnchor: true })
  await variant({ label: 'C element.click() (no focus)', viewport: 'phone', path: 'processes?view=board', action: 'click()' })
  await variant({ label: 'D phone projects (tap)', viewport: 'phone', path: 'projects?view=board', action: 'tap' })
  await variant({ label: 'D2 phone projects (mouse)', viewport: 'phone', path: 'projects?view=board', action: 'mouse' })
  await variant({ label: 'D3 phone project route (mouse)', viewport: 'phone', path: 'projects/proj-runtime?view=board', action: 'mouse' })
  await variant({ label: 'E desktop processes (mouse)', viewport: 'desktop', path: 'processes?view=board', action: 'mouse' })
  await variant({ label: 'E2 desktop projects (mouse)', viewport: 'desktop', path: 'projects?view=board', action: 'mouse' })
  await variant({ label: 'F phone processes mouse + focus preventScroll', viewport: 'phone', path: 'processes?view=board', action: 'mouse', preventScrollFocus: true })
  console.log(JSON.stringify(out, null, 1))
} finally {
  await browser.close().catch(() => {})
  await new Promise(resolve => server.close(resolve))
  await rm(dir, { recursive: true, force: true })
}
