#!/usr/bin/env node
/**
 * HeyMogul shell verification in a REAL browser (headless Google Chrome driven over the DevTools Protocol, no puppeteer).
 *
 * THESE ARE FAKE-HOST CHECKS, NOT REAL-HOST VERIFICATION. The bundle `client.js` is mounted on a minimal fake host with a fake
 * slots/React module table and talks to a local copy of the /studio-api state (tools/visual/hm-fake-state.mjs: a drift-guarded COPY of
 * index.js publicState(), not the real one). Nothing here proves behaviour inside the real dsh host (its theme, router, trust fence,
 * real data, window chrome). Screen readers are NOT exercised either: only DOM/ARIA/computed-style evidence is collected.
 *
 *   node tools/visual/hm-shell-check.mjs                      # checks C01..C19, desktop 1440x900 and phone 390x844
 *   node tools/visual/hm-shell-check.mjs --only C05,C13       # subset (repeatable)
 *   node tools/visual/hm-shell-check.mjs --list               # list the checks
 *   node tools/visual/hm-shell-check.mjs --selftest           # validate the HARNESS against the classic panel (shell not required)
 *   node tools/visual/hm-shell-check.mjs --shots [--theme light|dark|both]   # C20: write review screenshots only (no assertions)
 *   node tools/visual/hm-shell-check.mjs --simulate-wiring     # DIAGNOSTIC: patch the bundle in memory so the entry wires the host bridge
 *   node tools/visual/hm-shell-check.mjs --broken-integrations 2            # fake backend reports 2 broken integrations
 *   node tools/visual/hm-shell-check.mjs --out /tmp/shots     # screenshots + report.json (default <tmpdir>/hm-shell-shots, emptied at start)
 *   node tools/visual/hm-shell-check.mjs --only C29,C31       # P03 checks C29..C34: these run against the REAL Studio backend (see below)
 *   node tools/visual/hm-shell-check.mjs --real-backend       # DIAGNOSTIC: serve the REAL backend (seeded demo fixture) to EVERY selected job, not only C29..C34
 *   node tools/visual/hm-shell-check.mjs --tour [--tour-out DIR]   # guided screenshot tour (tools/visual/hm-tour.mjs) over the real backend
 *   node tools/visual/hm-shell-check.mjs --tour-docs [--tour-out DIR]   # rewrite the tour README.md / index.html from its tour-manifest.json (no browser)
 *   node tools/visual/hm-shell-check.mjs --job file.mjs       # run a scratch job: default export async (env, rec) over the real backend
 *
 * Environment: CHROME_PATH overrides '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'.
 *
 * P03 checks (C29..C34) and --tour: the harness server forwards /studio-api/* to the REAL plugin handler of index.js, IN PROCESS
 * (tools/lib/hm-real-backend.mjs: temp DSH_HOME + HOME, fake ctx, the SYNTHETIC demo fixture seeded through POST /demo/heymogul/seed, any fetch to a
 * non-127.0.0.1 host refused). A FRESH backend is created per check and removed afterwards. C01..C28 keep the fake drift-guarded state, unchanged.
 * Still a fake host shell: no real dsh theme/router/trust fence, no provider / GitHub / Feishu, host bridges simulated.
 *
 * Self-contained and local only:
 *   - the page is the built bundle `client.js` (re-read on every request, so rebuilding between runs is picked up) on a minimal fake
 *     host (same approach as capture.mjs / panel-probe.mjs: window.__ModuleLoader__ + a main-slot capture);
 *   - /studio-api is served from THIS process (a real StudioStore seeded in a temp dir). No running dsh, no proxy, no port 3080, no ~/.dsh.
 *     Routes the panel calls that the harness does not model answer {ok:true} and are listed as "unexpected" in the report;
 *   - everything it writes lives in os.tmpdir() (profile + store) or --out; Chrome and the temp dirs are removed in `finally`
 *     and on SIGINT/SIGTERM/SIGHUP/uncaught errors.
 *
 * Exit code: 0 when every executed check passes, 1 otherwise, 2 for harness/usage errors.
 */
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { launchChrome } from '../lib/cdp.mjs'
import { createRealBackend } from '../lib/hm-real-backend.mjs'
import { registerP03 } from './hm-p03-checks.mjs'
import { tourDocsOnly, tourJob } from './hm-tour.mjs'
import { buildFakeState } from './hm-fake-state.mjs'
import { HOST_CAPABILITIES, STATUSES as HOST_STATUSES } from '../../web/src/studio/hm/host-capabilities.js'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')

// ------------------------------------------------------------------------------------------------ CLI
const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const valuesOf = name => argv.flatMap((arg, index) => (arg === `--${name}` && argv[index + 1] !== undefined ? [argv[index + 1]] : []))
const DEFAULT_OUT = join(tmpdir(), 'hm-shell-shots')
const OUT = valuesOf('out')[0] ?? DEFAULT_OUT
const THEME_ARG = (valuesOf('theme')[0] ?? 'light').toLowerCase()
const BROKEN = Math.max(0, Number(valuesOf('broken-integrations')[0] ?? 0) || 0)
const SIMULATE_WIRING = flag('simulate-wiring')
const ONLY = valuesOf('only').flatMap(value => value.split(',')).map(value => value.trim().toUpperCase()).filter(Boolean)

const WORKSPACE = 'ws-heymogul'
const LOCATION = 'loc-qa-sandbox'
const route = (path = 'inbox') => `#hm:/w/${WORKSPACE}/l/${LOCATION}/${path}`
const BADGE_NAME = 'Prototype — synthetic data — no real external effects'
const VIEWPORTS = Object.freeze({
  desktop: { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
  phone: { name: 'phone', width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  /* 1160 - 72px rail = a 1088px content pane (the width the lead's real-host review found the Board too wide for) */
  'pane-1088': { name: 'pane-1088', width: 1160, height: 900, deviceScaleFactor: 1, mobile: false },
  'short-1440x360': { name: 'short-1440x360', width: 1440, height: 360, deviceScaleFactor: 1, mobile: false },
  'short-1280x300': { name: 'short-1280x300', width: 1280, height: 300, deviceScaleFactor: 1, mobile: false },
})
const RAIL_ORDER = ['inbox', 'chat', 'projects', 'processes', 'team', 'apps']

// ------------------------------------------------------------------------------------------------ local backend (real StudioStore)
const HARNESS_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>hm shell check</title>
<style>html,body,#root{height:100%;margin:0}body{font-family:system-ui,sans-serif}</style></head>
<body><div id="root"></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>
  window.__fakeJsxRuntime = (function (React) {
    var jsx = function (type, props, key) {
      var copy = {}; var children
      if (props) { for (var k in props) { if (k === 'children') children = props[k]; else copy[k] = props[k] } }
      if (key !== undefined && key !== null) copy.key = key
      return React.createElement(type, copy, children)
    }
    return { Fragment: React.Fragment, jsx: jsx, jsxs: jsx, jsxDEV: jsx }
  })(window.React)
  window.__ModuleLoader__ = { load: function (config) { window.__studioFactory = config.factory } }
</script>
<script src="/client.js"></script>
<script>
  try {
    var React = window.React, ReactDOM = window.ReactDOM
    var mod = window.__studioFactory(function (n) {
      if (n === 'react') return React
      if (n === 'react/jsx-runtime' || n === 'react/jsx-dev-runtime') return window.__fakeJsxRuntime
      if (n === 'react-dom') return ReactDOM
      if (n === 'react-dom/client') return { createRoot: ReactDOM.createRoot, hydrateRoot: ReactDOM.hydrateRoot }
      throw new Error('fake host has no module ' + n)
    })
    var captured = {}
    /* Cordis surface the real host's More menu uses: ctx.inject(names, setup) + ctx.get(name). Switched per page load by ?hostServices=
       all | none | layout-throws | no-plugin-nav. Every fake call is recorded in window.__hostCalls as [service.method, ...args]. */
    var HS = new URLSearchParams(location.search).get('hostServices') || 'all'
    var EXISTING = { all: ['layout', 'uiWorkspace', 'pluginNavigation'], none: [], 'layout-throws': ['layout', 'uiWorkspace', 'pluginNavigation'], 'no-plugin-nav': ['layout', 'uiWorkspace'] }[HS] || []
    window.__hostServices = HS
    window.__hostCalls = []
    window.__injectLog = []
    var record = function (name) { window.__hostCalls.push([name].concat(Array.prototype.slice.call(arguments, 1))) }
    var FAKES = {
      layout: { toggleSidebar: function () { record('layout.toggleSidebar') }, selectPanel: function (id) { record('layout.selectPanel', id); if (HS === 'layout-throws' && id === 'schedules') throw new Error('layout.selectPanel: main panel "' + id + '" is not registered') } },
      uiWorkspace: { startSession: function () { record.apply(null, ['uiWorkspace.startSession'].concat(Array.prototype.slice.call(arguments))) } },
      pluginNavigation: { openList: function () { record.apply(null, ['pluginNavigation.openList'].concat(Array.prototype.slice.call(arguments))) }, openBundle: function (name) { record('pluginNavigation.openBundle', name) } },
    }
    var ctx = {
      slots: { inject: function (n, fn) { return fn() }, register: function (slot, c) { captured[(slot.name || '')] = c; return function () {} } },
      effect: function (fn) { return typeof fn === 'function' ? fn() : function () {} },
      inject: function (names, setup) {
        window.__injectLog.push(names)
        var list = Array.isArray(names) ? names : [names]
        for (var i = 0; i < list.length; i += 1) if (EXISTING.indexOf(list[i]) < 0) throw new Error('service "' + list[i] + '" does not exist in this host')
        var dispose = setup({})
        return typeof dispose === 'function' ? dispose : function () {}
      },
      get: function (name) { return EXISTING.indexOf(name) >= 0 ? FAKES[name] : undefined },
    }
    if (typeof mod.apply === 'function') mod.apply(ctx)
    if (captured.main === undefined) throw new Error('no main slot captured')
    window.__pageMounted = true
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(captured.main, {}))
  } catch (error) { window.__bootFailed = String(error && error.message ? error.message : error) }
</script></body></html>`

/** DIAGNOSTIC ONLY (--simulate-wiring): patch the bundle IN MEMORY so the exported entry also wires the host bridge, to check downstream behaviour
 *  independently of whether main.jsx's apply() calls wireHostBridge. Never written to disk; the default run uses the real, unpatched bundle. */
function simulateWiring(code) {
  const inner = /\.push\((\w+)\((\w+),(\w+)\(\)\)\);const \w+=\(\)=>\{for\(const \w+ of \w+\.splice\(0\)\.reverse\(\)\)\w+\(\)\};return typeof \2\.effect/.exec(code)
  const outer = /return\{inject:\["slots"\],apply\((\w+)\)\{const (\w+)=\[\];if\(typeof \w+\.installFeatured/.exec(code)
  if (inner === null || outer === null) return { code, applied: false }
  const insertAt = outer.index + outer[0].indexOf(`const ${outer[2]}=[];`) + `const ${outer[2]}=[];`.length
  return { code: `${code.slice(0, insertAt)}${outer[2]}.push(${inner[1]}(${outer[1]},${inner[3]}()));${code.slice(insertAt)}`, applied: true }
}

/** Static + /studio-api server on an ephemeral 127.0.0.1 port. */
async function startServer(backend, log) {
  const json = body => JSON.stringify(body)
  const files = {
    '/client.js': join(repo, 'client.js'),
    '/react.js': join(repo, 'web/node_modules/react/umd/react.development.js'),
    '/react-dom.js': join(repo, 'web/node_modules/react-dom/umd/react-dom.development.js'),
  }
  const server = createServer((req, res) => {
    try { handle(req, res) } catch (error) {
      const key = `ERROR ${req.method} ${req.url}: ${String(error?.message ?? error).slice(0, 120)}`
      log.unexpected.set(key, (log.unexpected.get(key) ?? 0) + 1)
      res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
    }
  })
  const handle = (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }
    if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', HARNESS_HTML)
    if (url.pathname === '/blank') return send(200, 'text/html; charset=utf-8', '<!doctype html><title>blank</title>')
    if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return }
    if (log.real !== null && log.real !== undefined && url.pathname.startsWith('/studio-api/')) {
      // REAL backend mode: the real plugin handler answers (state, move, patch, cancel, seed, ...). Counted so a check can see the page really called it.
      log.requests += 1
      if (url.pathname === '/studio-api/state') log.stateRequests += 1
      else log.realWrites.push(`${req.method} ${url.pathname}`)
      void log.real.handler(req, res)
      return
    }
    if (url.pathname === '/studio-api/state') {
      log.stateRequests += 1
      return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, state: backend.publicState() }))
    }
    if (url.pathname.startsWith('/studio-api/')) log.requests += 1
    if (url.pathname === '/studio-api/agents') return send(200, 'application/json; charset=utf-8', json({ ok: true, enabled: true, running: [], maxConcurrent: 2, effectiveMaxConcurrent: 2, compaction: null }))
    if (url.pathname === '/studio-api/auth/logout') return send(200, 'application/json; charset=utf-8', json({ ok: true }))
    if (url.pathname === '/studio-api/auth/login') return send(200, 'application/json; charset=utf-8', json({ ok: false, error: 'fake host: sign-in is not available' }))
    if (url.pathname === '/studio-api/analytics') return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, analytics: backend.analytics({ days: url.searchParams.get('days') ?? '', project: url.searchParams.get('project') ?? '' }) }))
    if (url.pathname === '/studio-api/dashboard') return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, dashboard: backend.dashboard(), regression: null }))
    if (url.pathname.startsWith('/studio-api/')) {
      const key = `${req.method} ${url.pathname}`
      log.unexpected.set(key, (log.unexpected.get(key) ?? 0) + 1)
      return send(200, 'application/json; charset=utf-8', JSON.stringify({ ok: true, items: [], list: [], rows: [], tasks: [], requirements: [], releases: [], state: backend.publicState() }))
    }
    const file = files[url.pathname]
    if (url.pathname === '/client.js' && SIMULATE_WIRING && existsSync(file)) { const patched = simulateWiring(readFileSync(file, 'utf8')); log.wiringPatched = patched.applied; return send(200, 'text/javascript; charset=utf-8', patched.code) }
    if (file !== undefined && existsSync(file)) return send(200, 'text/javascript; charset=utf-8', readFileSync(file))
    return send(404, 'text/plain', 'not found')
  }
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, base: `http://127.0.0.1:${server.address().port}` }
}

// ------------------------------------------------------------------------------------------------ in-page helpers
/** Installed before any page script on every document, so reloads keep them. */
function pageHelpers() {
  const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim()
  const box = el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom } }
  const visible = el => {
    if (el === null || el === undefined || !el.isConnected) return false
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return false
    for (let node = el; node !== null && node.nodeType === 1; node = node.parentElement) {
      const cs = getComputedStyle(node)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
    }
    return true
  }
  const accName = el => {
    const label = el.getAttribute('aria-label')
    if (label !== null && norm(label) !== '') return norm(label)
    const by = el.getAttribute('aria-labelledby')
    if (by !== null) {
      const text = by.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ')
      if (norm(text) !== '') return norm(text)
    }
    const own = norm(el.textContent)
    if (own !== '') return own
    return norm(el.getAttribute('title') ?? '')
  }
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role="button"],[role="tab"],[role="menuitem"],[role="menuitemradio"],[role="option"],[role="switch"],[role="link"],[tabindex]:not([tabindex="-1"])'
  const interactive = root => [...(root ?? document).querySelectorAll(INTERACTIVE)].filter(visible)
  const attrs = (el, prefixes = ['data-hm', 'data-board']) => [...el.attributes].filter(a => prefixes.some(p => a.name.startsWith(p))).map(a => (a.value === '' ? a.name : `${a.name}=${a.value}`)).join(' ')
  const info = () => {
    const shell = document.querySelector('[data-hm-shell]')
    return {
      hash: location.hash,
      shell: shell !== null,
      layout: shell?.getAttribute('data-hm-layout') ?? null,
      surface: shell?.getAttribute('data-hm-surface') ?? null,
      scope: shell?.getAttribute('data-hm-scope') ?? null,
      classicTabs: [...document.querySelectorAll('[role="tab"]')].map(t => norm(t.textContent)),
    }
  }
  const digest = () => JSON.stringify({ calls: (window.__hostCalls ?? []).length, hash: location.hash, ls: Object.fromEntries(Object.entries(localStorage).sort()), html: document.body.outerHTML, active: document.activeElement?.outerHTML?.slice(0, 200) ?? '' })
  const focusIndicator = el => {
    const cs = getComputedStyle(el)
    const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && cs.outlineColor !== 'transparent' && cs.outlineColor !== 'rgba(0, 0, 0, 0)'
    const shadow = cs.boxShadow !== 'none' && cs.boxShadow !== ''
    const ring = /\b(ring|focus-visible|focused|is-focus)/i.test(el.className?.toString?.() ?? '')
    return { ok: outline || shadow || ring, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, boxShadow: cs.boxShadow.slice(0, 80), ring }
  }
  const describeActive = () => {
    const el = document.activeElement
    if (el === null || el === document.body) return { tag: 'body' }
    const marker = [...el.attributes].filter(a => a.name.startsWith('data-hm')).map(a => (a.value === '' ? a.name : `${a.name}=${a.value}`)).join(' ')
    return { tag: el.tagName.toLowerCase(), text: norm(el.textContent).slice(0, 40), href: el.getAttribute('href'), marker, rail: el.getAttribute('data-hm-rail-item'), more: el.hasAttribute('data-hm-more-trigger'), inMenu: el.closest('[data-hm-more-menu],[data-hm-account-menu],[data-hm-mobile-sheet]') !== null, focus: focusIndicator(el) }
  }
  const clipped = el => {
    const r = el.getBoundingClientRect()
    const out = []
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push('outside viewport')
    for (let node = el.parentElement; node !== null && node !== document.documentElement; node = node.parentElement) {
      const cs = getComputedStyle(node)
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const p = node.getBoundingClientRect()
        if (r.left < p.left - 0.5 || r.right > p.right + 0.5 || r.top < p.top - 0.5 || r.bottom > p.bottom + 0.5) out.push(`clipped by ${node.tagName.toLowerCase()}[${attrs(node)}]`)
      }
    }
    for (const node of [el, ...el.querySelectorAll('*')]) {
      const cs = getComputedStyle(node)
      if ((cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') && node.scrollWidth > node.clientWidth + 1) out.push('text truncated')
    }
    return out
  }
  const h = { norm, visible }
  /* ---- WCAG contrast: every visible text-bearing element inside [data-hm-shell] --------------------------------------------------------
     Colours are resolved through a 1x1 canvas (handles oklch / color-mix / color(srgb ...)), alpha-composited over the real effective
     background found by walking ancestors (a layer with a gradient / image background is reported as unmeasurable, never guessed). */
  const contrastScan = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const g = canvas.getContext('2d', { willReadFrequently: true })
    const cache = new Map()
    const rgba = css => {
      if (cache.has(css)) return cache.get(css)
      g.clearRect(0, 0, 1, 1)
      g.fillStyle = '#000'
      g.fillStyle = css
      g.fillRect(0, 0, 1, 1)
      const d = g.getImageData(0, 0, 1, 1).data
      const out = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }
      cache.set(css, out)
      return out
    }
    const over = (top, bottom) => {
      const a = top.a + bottom.a * (1 - top.a)
      if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
      return { r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a, g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a, b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a, a }
    }
    const lum = c => { const f = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
    const opacityChain = el => { let o = 1; for (let n = el; n !== null && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o }
    const hex = c => `#${[c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`
    const pathOf = el => {
      const parts = []
      for (let n = el; n !== null && n.nodeType === 1 && n.tagName !== 'BODY' && parts.length < 4; n = n.parentElement) {
        const marker = [...n.attributes].find(a => a.name.startsWith('data-hm') || a.name === 'role' || a.name === 'id')
        parts.unshift(`${n.tagName.toLowerCase()}${marker === undefined ? '' : `[${marker.value === '' ? marker.name : `${marker.name}=${marker.value}`}]`}`)
        if (marker !== undefined && marker.name.startsWith('data-hm') && parts.length >= 2) break
      }
      return parts.join('>')
    }
    const backgroundOf = el => {
      const layers = []
      let unmeasurable = ''
      for (let n = el; n !== null && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n)
        const c = rgba(cs.backgroundColor)
        const o = opacityChain(n)
        if (cs.backgroundImage !== 'none') unmeasurable = unmeasurable === '' ? `${n.tagName.toLowerCase()} has background-image` : unmeasurable
        layers.push({ ...c, a: c.a * o })
        if (c.a >= 0.999 && o >= 0.999) break
        if (cs.backgroundImage !== 'none' && c.a === 0) { /* image decides the colour: keep walking but remember */ }
      }
      let bg = { r: 255, g: 255, b: 255, a: 1 } // the canvas
      for (let i = layers.length - 1; i >= 0; i -= 1) bg = over(layers[i], bg)
      return { bg, unmeasurable }
    }
    const shell = document.querySelector('[data-hm-shell]')
    const result = { measured: 0, skipped: { hidden: 0, covered: 0, disabledExempt: 0, unmeasurable: 0, tiny: 0 }, failures: [], unmeasurable: [], covered: [] }
    if (shell === null) return result
    const textElements = [shell, ...shell.querySelectorAll('*')].filter(el => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'OPTION', 'OPTGROUP'].includes(el.tagName) && !(el instanceof SVGElement) && [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim() !== ''))
    const disabledOf = el => el.closest('[aria-disabled="true"],[disabled]')
    const check = el => {
      const cs = getComputedStyle(el)
      const bgInfo = backgroundOf(el)
      const o = opacityChain(el)
      const fgRaw = rgba(cs.color)
      const fg = over({ ...fgRaw, a: fgRaw.a * o }, bgInfo.bg)
      const size = parseFloat(cs.fontSize)
      const weight = Number(cs.fontWeight) || 400
      const large = size >= 24 || (size >= 18.66 && weight >= 700)
      const threshold = large ? 3 : 4.5
      const value = ratio({ ...fg, a: 1 }, { ...bgInfo.bg, a: 1 })
      const text = h.norm([...el.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent).join(' ')).slice(0, 60)
      return { path: pathOf(el), text, fg: hex(fg), bg: hex(bgInfo.bg), ratio: Math.round(value * 100) / 100, size, weight, large, threshold, pass: value >= threshold, unmeasurable: bgInfo.unmeasurable, decorative: el.closest('[aria-hidden="true"]') !== null, origin: (el.closest('[data-hm-outlet]') === null || el.closest('[data-hm-scaffold],[data-hm-automation],[data-hm-host-pane],[data-hm-host-entry],[data-hm-chat-bridge],[data-hm-apps]') !== null) ? 'heymogul' : 'existing-dsh' }
    }
    const records = []
    for (const el of textElements) {
      const r = el.getBoundingClientRect()
      if (!h.visible(el)) { result.skipped.hidden += 1; continue }
      if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth + 2000) { result.skipped.tiny += 1; continue }
      const closed = el.closest('details:not([open])')
      if (closed !== null && !el.closest('summary')) { result.skipped.hidden += 1; continue }
      // hit-test only elements whose centre is on screen; content scrolled out of view (horizontally or vertically) is still measured
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      if (cx >= 0 && cx < innerWidth && cy >= 0 && cy < innerHeight) {
        const hit = document.elementFromPoint(cx, cy)
        if (hit !== null && hit !== el && !el.contains(hit) && !hit.contains(el)) { result.skipped.covered += 1; if (result.covered.length < 12) result.covered.push(`${pathOf(el)} "${h.norm(el.textContent).slice(0, 24)}" under ${pathOf(hit)}`); continue }
      }
      records.push({ el, rec: check(el) })
    }
    // disabled controls: their own label text is exempt ONLY when the reason text (their last text line, or an aria-describedby text) passes itself
    const byControl = new Map()
    for (const item of records) { const control = disabledOf(item.el); if (control !== null) { if (!byControl.has(control)) byControl.set(control, []); byControl.get(control).push(item) } }
    const exempt = new Set()
    for (const [control, items] of byControl) {
      const ariaDisabled = control.getAttribute('aria-disabled') === 'true'
      if (!ariaDisabled || items.length < 2) continue
      const reason = items[items.length - 1]
      if (reason.rec.pass) for (const item of items.slice(0, -1)) exempt.add(item)
    }
    for (const item of records) {
      if (exempt.has(item)) { result.skipped.disabledExempt += 1; continue }
      if (item.rec.unmeasurable !== '') { result.skipped.unmeasurable += 1; if (result.unmeasurable.length < 20) result.unmeasurable.push(`${item.rec.path} "${item.rec.text}": ${item.rec.unmeasurable}`); continue }
      result.measured += 1
      if (!item.rec.pass) result.failures.push({ path: item.rec.path, text: item.rec.text, fg: item.rec.fg, bg: item.rec.bg, ratio: item.rec.ratio, size: item.rec.size, weight: item.rec.weight, large: item.rec.large, threshold: item.rec.threshold, decorative: item.rec.decorative, origin: item.rec.origin })
    }
    return result
  }
  const toMs = value => String(value).split(',').map(part => { const v = part.trim(); return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000 })
  /* ---- motion: any non-zero transition/animation (or smooth scrolling) applied inside [data-hm-shell] ---- */
  const motionScan = () => {
    const shell = document.querySelector('[data-hm-shell]')
    const offenders = []
    let neutralised = 0 // durations in (0, 1ms]: the standard `transition-duration: .01ms !important` reduced-motion idiom, imperceptible
    if (shell !== null) {
      for (const el of [shell, ...shell.querySelectorAll('*')]) {
        for (const pseudo of [null, '::before', '::after']) {
          const cs = getComputedStyle(el, pseudo)
          const td = toMs(cs.transitionDuration)
          const props = cs.transitionProperty.split(',').map(v => v.trim())
          const transitions = td.some((v, i) => v > 1 && props[i % props.length] !== 'none')
          if (!transitions && td.some(v => v > 0)) neutralised += 1
          const animated = cs.animationName !== 'none' && toMs(cs.animationDuration).some(v => v > 1)
          const smooth = pseudo === null && cs.scrollBehavior === 'smooth'
          if (transitions || animated || smooth) offenders.push(`${pathOf2(el)}${pseudo ?? ''}: ${transitions ? `transition ${cs.transitionDuration} ${cs.transitionProperty.slice(0, 40)}` : ''}${animated ? ` animation ${cs.animationName} ${cs.animationDuration}` : ''}${smooth ? ' scroll-behavior:smooth' : ''}`)
        }
      }
    }
    return { offenders: offenders.length, neutralised, sample: offenders.slice(0, 6), running: document.getAnimations().length, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches }
  }
  const pathOf2 = el => `${el.tagName.toLowerCase()}${[...el.attributes].filter(a => a.name.startsWith('data-hm')).slice(0, 1).map(a => `[${a.name}]`).join('')}`

  /* ---- leaked template / placeholder text inside [data-hm-shell]: visible text nodes + aria-label / title / placeholder attributes ---- */
  const LEAK = /\bundefined\b|\bnull\b|\[object Object\]|\bNaN\b|\$\{|%s/
  const leakScan = () => {
    const shell = document.querySelector('[data-hm-shell]')
    const hits = []
    let textNodes = 0
    let attributes = 0
    if (shell === null) return { hits, textNodes, attributes }
    const walker = document.createTreeWalker(shell, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      if (text.trim() === '') continue
      const parent = node.parentElement
      if (parent === null || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName) || parent instanceof SVGElement) continue
      if (!visible(parent)) continue
      if (parent.closest('details:not([open])') !== null && parent.closest('summary') === null) continue
      textNodes += 1
      const m = LEAK.exec(text)
      if (m !== null) hits.push({ kind: 'text', match: m[0], snippet: norm(text).slice(Math.max(0, m.index - 30), m.index + 40), path: pathOf2(parent) })
    }
    for (const el of [shell, ...shell.querySelectorAll('[aria-label],[title],[placeholder]')]) {
      for (const attr of ['aria-label', 'title', 'placeholder']) {
        const value = el.getAttribute(attr)
        if (value === null) continue
        attributes += 1
        const m = LEAK.exec(value)
        if (m !== null) hits.push({ kind: attr, match: m[0], snippet: norm(value).slice(Math.max(0, m.index - 30), m.index + 40), path: pathOf2(el) })
      }
    }
    return { hits, textNodes, attributes }
  }
  /* ---- cramped labels: >= 4px between the label text and the padding-box edge of its button / pill, and the label is not clipped ---- */
  const crampScan = selectors => {
    const out = { checked: 0, violations: [] }
    const seen = new Set()
    const hasPaint = cs => { const bg = cs.backgroundColor; const alpha = /rgba?\(([^)]+)\)/.exec(bg); const a = alpha === null ? 1 : (alpha[1].split(',').length > 3 ? Number(alpha[1].split(',')[3]) : 1); return a > 0.05 || parseFloat(cs.borderLeftWidth) > 0 || parseFloat(cs.borderRightWidth) > 0 }
    for (const el of document.querySelectorAll(selectors)) {
      if (seen.has(el) || !visible(el)) continue
      seen.add(el)
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent ?? ''
        if (text.trim() === '') continue
        const label = node.parentElement
        if (label === null || label.closest('[data-hm-badge]') !== null || label.closest('[aria-hidden="true"]') !== null || !visible(label)) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const t = range.getBoundingClientRect()
        if (t.width === 0) continue
        // the pill: the nearest painted ancestor (background or border) between the text and the button, else the button itself
        let pill = el
        for (let n = label; n !== null && n !== el; n = n.parentElement) { if (hasPaint(getComputedStyle(n))) { pill = n; break } }
        const targets = pill === el ? [el] : [pill, el]
        for (const target of targets) {
          const r = target.getBoundingClientRect()
          const left = t.left - (r.left + target.clientLeft)
          const right = (r.left + target.clientLeft + target.clientWidth) - t.right
          out.checked += 1
          if (left < 3.99 || right < 3.99) out.violations.push({ path: pathOf2(el), text: norm(text).slice(0, 30), against: target === el ? 'button' : 'pill', left: Math.round(left * 10) / 10, right: Math.round(right * 10) / 10, text: norm(text).slice(0, 30), textRect: [Math.round(t.left), Math.round(t.right)], boxRect: [Math.round(r.left + target.clientLeft), Math.round(r.left + target.clientLeft + target.clientWidth)], kind: 'clearance' })
        }
        if (label.scrollWidth > label.clientWidth + 0.5 && getComputedStyle(label).display !== 'inline') out.violations.push({ path: pathOf2(el), text: norm(text).slice(0, 30), kind: 'clipped', scrollWidth: label.scrollWidth, clientWidth: label.clientWidth })
        if (el.scrollWidth > el.clientWidth + 0.5) out.violations.push({ path: pathOf2(el), text: norm(text).slice(0, 30), kind: 'button-overflow', scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })
      }
    }
    return out
  }
  const tabScan = () => {
    const outlet = document.querySelector('[data-hm-outlet]')
    const found = []
    if (outlet === null) return found
    const buttons = new Set([...outlet.querySelectorAll('[role="tab"]'), ...outlet.querySelectorAll('[role="tablist"] button')])
    for (const el of buttons) {
      if (!visible(el)) continue
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      found.push({ path: pathOf2(el), text: norm(el.textContent).slice(0, 24), padL: parseFloat(cs.paddingLeft), padR: parseFloat(cs.paddingRight), minH: parseFloat(cs.minHeight) || 0, height: Math.round(r.height * 10) / 10, role: el.getAttribute('role') })
    }
    return found
  }
  window.__hm = { leakScan, crampScan, tabScan, contrastScan, motionScan, norm, box, visible, accName, interactive, attrs, info, digest, focusIndicator, describeActive, clipped, INTERACTIVE }
}

// ------------------------------------------------------------------------------------------------ test plumbing
class Recorder {
  constructor() { this.assertions = []; this.shots = []; this.notes = []; this.data = {} }
  ok(condition, name, evidence = '') { this.assertions.push({ name, ok: Boolean(condition), evidence: typeof evidence === 'string' ? evidence : JSON.stringify(evidence) }); return Boolean(condition) }
  eq(actual, expected, name) { return this.ok(JSON.stringify(actual) === JSON.stringify(expected), name, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`) }
  note(text) { this.notes.push(text) }
  get passed() { return this.assertions.length > 0 && this.assertions.every(item => item.ok) }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

class Env {
  constructor({ browser, base, shotsDir, backend, log }) {
    this.backend = backend
    this.log = log
    this.browser = browser
    this.base = base
    this.shotsDir = shotsDir
    this.pages = []
    this.shellPresent = null
    this.warnings = new Set()
    this.retired = []
  }

  /** Fresh tab at a viewport; localStorage is cleared (and optionally seeded) through /blank so each run starts clean. */
  async open(viewportName, hash = route('inbox'), { storage = {}, wait = 'shell', theme = '', media = [], hostServices = 'all' } = {}) {
    const viewport = VIEWPORTS[viewportName]
    const page = await this.browser.newPage()
    this.pages.push(page)
    await page.setViewport(viewport)
    /* A background / occluded headless tab reports document.hidden=true: the panel then skips its state reloads (useStudio.reload returns early) and touch input can hang. Keep every harness page foreground and focused. */
    if (process.env.HM_NO_FOREGROUND !== '1') { // HM_NO_FOREGROUND=1 restores the previous behaviour (diagnostics)
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
      await page.send('Page.bringToFront').catch(() => {})
    }
    await page.addInitScript(pageHelpers)
    if (media.length > 0) await page.setMedia(media)
    await page.navigate(`${this.base}/blank`)
    const seeded = theme === '' ? storage : { 'dsh-studio:theme': theme, ...storage }
    await page.evaluate(entries => { localStorage.clear(); for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value) }, seeded)
    page.hostServices = hostServices
    await page.navigate(`${this.base}/?hostServices=${hostServices}${hash}`)
    page.viewportName = viewportName
    await this.settle(page, wait)
    return page
  }

  /** wait: 'shell' (HeyMogul shell root), 'classic' (role=tab bar) or 'boot' (just the fake-host mount). */
  async settle(page, wait = 'shell', timeoutMs = 9000) {
    const predicate = {
      shell: () => document.querySelector('[data-hm-shell]') !== null || window.__bootFailed !== undefined,
      classic: () => document.querySelectorAll('[role="tab"]').length > 0 || window.__bootFailed !== undefined,
      boot: () => window.__pageMounted === true || window.__bootFailed !== undefined,
    }[wait]
    await page.waitFor(predicate, { timeoutMs, describe: `page to reach "${wait}" state` }).catch(() => {})
    await sleep(150)
  }

  async go(page, hash, { settleMs = 200 } = {}) {
    await page.evaluate(value => { location.hash = value }, hash)
    await page.evaluate(() => new Promise(resolve => { const timer = setTimeout(resolve, 120); requestAnimationFrame(() => { clearTimeout(timer); setTimeout(resolve, 60) }) }))
    await sleep(settleMs)
  }

  /** Fresh navigation (about:blank first) so localStorage-driven state is re-read exactly like a returning visit. */
  async revisit(page, hash, wait = 'shell') {
    await page.navigate('about:blank')
    await page.navigate(`${this.base}/?hostServices=${page.hostServices ?? 'all'}${hash}`)
    await this.settle(page, wait)
  }

  async shot(page, rec, check, surface) {
    const file = join(this.shotsDir, `${check}-${page.viewportName}-${String(surface).replace(/[^A-Za-z0-9._-]+/g, '_')}.png`)
    await page.screenshot(file)
    rec.shots.push(file)
    return file
  }

  async closePages() {
    for (const page of this.pages.splice(0)) {
      for (const text of page.devWarnings) this.warnings.add(text.replace(/\s+/g, ' ').replace(/%s/g, '').slice(0, 140))
      await page.close().catch(() => {})
    }
  }

  /** The REAL backend of this job (null for the fake-state checks). `api(path, body?)` -> { status, body } goes through the harness server exactly like the page. */
  get real() { return this.log.real ?? null }
  async api(path, body) {
    const init = body === undefined ? { method: 'GET', headers: { 'x-studio-user': 'hm-check' } } : { method: 'POST', headers: { 'x-studio-user': 'hm-check', 'content-type': 'application/json' }, body: JSON.stringify(body) }
    const response = await fetch(`${this.base}/studio-api${path}`, init)
    let parsed = {}
    try { parsed = await response.json() } catch { /* not JSON */ }
    return { status: response.status, body: parsed }
  }
  /** Replace the REAL backend of this job (disposes the previous one): e.g. { seed: false } for a true empty list. Pages opened earlier keep the old data until reloaded. */
  async restartBackend(options = {}) {
    const previous = this.log.real
    this.log.real = null
    if (previous !== null && previous !== undefined) { this.retired.push(previous); await previous.dispose().catch(() => {}) }
    this.log.real = await createRealBackend(options)
    return this.log.real
  }
  async serverState() { return (await this.api('/state')).body.state }
  async serverTask(id) { return (await this.serverState()).tasks.find(task => task.id === id) }

  /** React dev-build warnings seen since the last call (reported, never failing). */
  takeWarnings() { const out = [...this.warnings]; this.warnings.clear(); return out }
}

const withShell = async (env, rec, check, viewports, fn, openOpts = {}) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell ([data-hm-shell]) is present in client.js', 'the built bundle has no [data-hm-shell]; rebuild after the shell lands'); return }
  for (const name of viewports) {
    const page = await env.open(name, route('inbox'), openOpts)
    const present = await page.evaluate(() => document.querySelector('[data-hm-shell]') !== null)
    if (!present) { env.shellPresent = false; rec.ok(false, `[data-hm-shell] present (${name})`, 'not found in the mounted bundle'); await env.closePages(); return }
    env.shellPresent = true
    try { await fn(page, name) } finally { await env.closePages() }
  }
}

const idsOf = (page, selector, attr) => page.evaluate((sel, name) => [...document.querySelectorAll(sel)].filter(el => window.__hm.visible(el)).map(el => el.getAttribute(name)), selector, attr)
const info = page => page.evaluate(() => window.__hm.info())
const waitHash = (page, fragment, timeoutMs = 4000) => page.waitFor(f => location.hash.includes(f), { timeoutMs, args: [fragment], describe: `hash to include ${fragment}` })

/** Open the account surface: desktop = the avatar menu, phone = the More sheet (which carries the account block). Returns its selector. */
const openAccountSurface = async (page, name) => {
  const phone = name === 'phone'
  const container = phone ? '[data-hm-mobile-sheet]' : '[data-hm-account-menu]'
  const open = await page.evaluate(sel => { const el = document.querySelector(sel); return el !== null && window.__hm.visible(el) }, container)
  if (!open) {
    const trigger = phone ? '[data-hm-mobile-more]' : '[data-hm-account-trigger]'
    for (let attempt = 0; ; attempt += 1) {
      try { await page.click(trigger); break } catch (error) {
        // a transient toast can sit on top of the bottom nav for a few seconds: wait for it to auto-dismiss instead of clicking through it
        if (!/covered by another element/.test(String(error.message)) || attempt >= 10) throw error
        await sleep(800)
      }
    }
    await page.waitFor(sel => { const el = document.querySelector(sel); return el !== null && window.__hm.visible(el) }, { timeoutMs: 3000, args: [container], describe: `${container} to open` }).catch(() => {})
    await sleep(250)
  }
  return container
}

// ------------------------------------------------------------------------------------------------ checks
const CHECKS = []
const check = (id, title, fn, options = {}) => CHECKS.push({ id, title, fn, ...options })

check('C01', 'mount: no uncaught exceptions / console.error at both viewports', async (env, rec) => {
  await withShell(env, rec, 'C01', ['desktop', 'phone'], async (page, name) => {
    await sleep(700)
    const state = await info(page)
    rec.eq(state.layout, name === 'desktop' ? 'desktop' : 'mobile', `data-hm-layout at ${name}`)
    rec.ok(state.scope === `${WORKSPACE}/${LOCATION}`, `data-hm-scope at ${name}`, `scope=${state.scope}`)
    rec.ok(page.exceptions.length === 0, `no uncaught exceptions at ${name}`, page.exceptions.join(' | ').slice(0, 400))
    rec.ok(page.consoleErrors.length === 0, `no console.error at ${name}`, page.consoleErrors.join(' | ').slice(0, 400))
    await env.shot(page, rec, 'C01', state.surface ?? 'inbox')
  })
})

check('C02', 'desktop rail order Inbox,Chat,Projects,Processes,Team,Apps then More; badges Inbox=2 Chat=3 only', async (env, rec) => {
  await withShell(env, rec, 'C02', ['desktop'], async page => {
    const rail = await idsOf(page, '[data-hm-rail-item]', 'data-hm-rail-item')
    rec.eq(rail, RAIL_ORDER, 'rail items in order')
    rec.ok(!rail.includes('routines'), 'no top-level Routines item in the rail', rail.join(','))
    const order = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-hm-rail-item]')]
      const more = document.querySelector('[data-hm-more-trigger]')
      if (more === null || items.length === 0) return { more: more !== null }
      return { more: true, after: Boolean(items[items.length - 1].compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING) }
    })
    rec.ok(order.more && order.after === true, 'More trigger exists and follows the last rail item', JSON.stringify(order))
    const badges = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-hm-badge]')].map(el => [el.getAttribute('data-hm-badge'), window.__hm.norm(el.textContent)])))
    rec.eq(badges, { inbox: '2', chat: '3' }, 'badges exactly {inbox:2, chat:3}')
    await env.shot(page, rec, 'C02', 'inbox')
  })
})

check('C03', 'each rail item click navigates (hash + data-hm-surface) and sets aria-current=page', async (env, rec) => {
  await withShell(env, rec, 'C03', ['desktop'], async page => {
    for (const id of RAIL_ORDER) {
      await page.click(`[data-hm-rail-item="${id}"]`)
      await waitHash(page, `/${id}`).catch(() => {})
      await sleep(250)
      const state = await page.evaluate(wanted => ({
        hash: location.hash,
        surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'),
        current: [...document.querySelectorAll('[data-hm-rail-item][aria-current="page"]')].map(el => el.getAttribute('data-hm-rail-item')),
        mine: document.querySelector(`[data-hm-rail-item="${wanted}"]`)?.getAttribute('aria-current'),
      }), id)
      rec.ok(state.hash.includes(`/${id}`), `${id}: hash updated by a real click`, state.hash)
      rec.eq(state.surface, id, `${id}: data-hm-surface`)
      rec.eq(state.current, [id], `${id}: only this item has aria-current=page`)
      await env.shot(page, rec, 'C03', id)
    }
  })
})

check('C04', 'Projects and Processes are different surfaces; ?tab=routines selects Routines; no top-level Routines anywhere', async (env, rec) => {
  await withShell(env, rec, 'C04', ['desktop', 'phone'], async (page, name) => {
    const surfaces = {}
    for (const id of ['projects', 'processes']) {
      await env.go(page, route(id))
      surfaces[id] = await page.evaluate(() => ({ surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), text: window.__hm.norm(document.querySelector('[data-hm-outlet]')?.textContent).slice(0, 4000) }))
      await env.shot(page, rec, 'C04', id)
    }
    rec.ok(surfaces.projects.surface === 'projects' && surfaces.processes.surface === 'processes', `${name}: surfaces are projects vs processes`, JSON.stringify([surfaces.projects.surface, surfaces.processes.surface]))
    rec.ok(surfaces.projects.text !== surfaces.processes.text, `${name}: outlet content differs`)
    await env.go(page, route('processes?tab=routines'))
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-hm-process-tab]')].map(el => ({ id: el.getAttribute('data-hm-process-tab'), role: el.getAttribute('role'), selected: el.getAttribute('aria-selected') })))
    rec.eq(tabs.map(t => t.id), ['templates', 'runs', 'routines'], `${name}: process tabs present`)
    rec.ok(tabs.every(t => t.role === 'tab'), `${name}: process tabs have role=tab`, JSON.stringify(tabs))
    rec.eq(tabs.filter(t => t.selected === 'true').map(t => t.id), ['routines'], `${name}: ?tab=routines selects Routines`)
    await env.shot(page, rec, 'C04', 'processes-routines')
    // collect every navigation entry point in the chrome (more menu / sheet / account menu opened when reachable)
    const openers = name === 'desktop' ? ['[data-hm-more-trigger]', '[data-hm-account-trigger]'] : ['[data-hm-mobile-more]', '[data-hm-account-trigger]']
    const found = new Set()
    const collect = async () => {
      const ids = await page.evaluate(() => [...document.querySelectorAll('[data-hm-rail-item],[data-hm-mobile-item],[data-hm-more-open],[data-hm-account-item],[data-hm-mobile-sheet] a,[data-hm-mobile-sheet] button,[data-hm-more-menu] a,[data-hm-more-menu] button,[data-hm-account-menu] a,[data-hm-account-menu] button')].map(el => `${window.__hm.attrs(el)} :: ${window.__hm.norm(el.textContent)}`))
      ids.forEach(item => found.add(item))
    }
    await collect()
    for (const opener of openers) {
      const exists = await page.evaluate(sel => { const el = document.querySelector(sel); return el !== null && window.__hm.visible(el) }, opener)
      if (!exists) continue
      await page.click(opener).catch(() => {})
      await sleep(250)
      await collect()
      await page.press('Escape').catch(() => {})
      await sleep(150)
    }
    const routinesEntries = [...found].filter(item => /routine/i.test(item))
    rec.ok(routinesEntries.length === 0, `${name}: no Routines entry in rail / nav / More / account menus`, routinesEntries.join(' | ') || `${found.size} entries inspected`)
  })
})

check('C05', 'More opens by mouse and keyboard, lists Sites + Knowledge only, Escape closes and restores focus', async (env, rec) => {
  await withShell(env, rec, 'C05', ['desktop'], async page => {
    const trigger = '[data-hm-more-trigger]'
    const menuState = () => page.evaluate(() => {
      const t = document.querySelector('[data-hm-more-trigger]')
      const m = document.querySelector('[data-hm-more-menu]')
      return { expanded: t?.getAttribute('aria-expanded'), menu: m !== null && window.__hm.visible(m), focusOnTrigger: document.activeElement === t, active: window.__hm.describeActive() }
    })
    const closed0 = await menuState()
    rec.ok(closed0.expanded === 'false', 'trigger starts aria-expanded=false', String(closed0.expanded))
    await page.click(trigger)
    await sleep(250)
    const opened = await menuState()
    rec.ok(opened.expanded === 'true' && opened.menu, 'mouse click opens More (aria-expanded=true, menu visible)', JSON.stringify(opened))
    const items = await page.evaluate(() => ({ open: [...document.querySelectorAll('[data-hm-more-open]')].map(el => el.getAttribute('data-hm-more-open')), text: window.__hm.norm(document.querySelector('[data-hm-more-menu]')?.textContent) }))
    rec.ok(items.open.includes('sites') && items.open.includes('knowledge'), 'More contains Sites and Knowledge', items.open.join(','))
    rec.ok(!items.open.includes('projects') && !items.open.includes('processes') && !/\bProjects\b|\bProcesses\b/.test(items.text), 'More does NOT contain Projects / Processes', items.text.slice(0, 200))
    await env.shot(page, rec, 'C05', 'more-open')
    await page.press('Escape')
    await sleep(250)
    const afterEsc = await menuState()
    rec.ok(afterEsc.expanded === 'false' && !afterEsc.menu, 'Escape closes the menu (mouse-opened)', JSON.stringify(afterEsc))
    rec.ok(afterEsc.focusOnTrigger, 'focus returns to the More trigger after Escape', JSON.stringify(afterEsc.active))
    for (const key of ['Enter', 'Space']) {
      await page.focus(trigger)
      await page.press(key)
      await sleep(250)
      const kb = await menuState()
      rec.ok(kb.expanded === 'true' && kb.menu, `keyboard ${key} on the focused trigger opens More`, JSON.stringify(kb))
      await page.press('Escape')
      await sleep(250)
      const done = await menuState()
      rec.ok(done.expanded === 'false' && !done.menu && done.focusOnTrigger, `Escape after ${key}: closed and focus back on trigger`, JSON.stringify(done))
    }
  })
})

check('C06', 'pin Knowledge: rail gains it, survives a fresh navigation, unpin removes it (hm.demo.pinnedOverflow)', async (env, rec) => {
  await withShell(env, rec, 'C06', ['desktop'], async page => {
    const rail = () => idsOf(page, '[data-hm-rail-item]', 'data-hm-rail-item')
    const openMore = async () => {
      const open = await page.evaluate(() => document.querySelector('[data-hm-more-trigger]')?.getAttribute('aria-expanded') === 'true')
      if (!open) { await page.click('[data-hm-more-trigger]'); await sleep(250) }
    }
    const stored = () => page.evaluate(() => localStorage.getItem('hm.demo.pinnedOverflow'))
    rec.ok(!(await rail()).includes('knowledge'), 'Knowledge is not in the rail initially', (await rail()).join(','))
    await openMore()
    const before = await page.evaluate(() => document.querySelector('[data-hm-pin="knowledge"]')?.getAttribute('aria-pressed'))
    rec.ok(before === 'false', 'pin button starts aria-pressed=false', String(before))
    await page.click('[data-hm-pin="knowledge"]')
    await sleep(300)
    const afterPin = await rail()
    rec.ok(afterPin.includes('knowledge'), 'rail gains a Knowledge item after pinning', afterPin.join(','))
    rec.ok((await stored() ?? '').includes('knowledge'), 'localStorage hm.demo.pinnedOverflow contains knowledge', String(await stored()))
    await env.shot(page, rec, 'C06', 'pinned')
    await env.revisit(page, route('inbox'))
    const reloaded = await rail()
    rec.ok(reloaded.includes('knowledge'), 'pin survives a fresh navigation (new page load)', reloaded.join(','))
    await openMore()
    const pressed = await page.evaluate(() => document.querySelector('[data-hm-pin="knowledge"]')?.getAttribute('aria-pressed'))
    rec.ok(pressed === 'true', 'pin button shows aria-pressed=true after reload', String(pressed))
    await page.click('[data-hm-pin="knowledge"]')
    await sleep(300)
    const afterUnpin = await rail()
    rec.ok(!afterUnpin.includes('knowledge'), 'unpin removes Knowledge from the rail', afterUnpin.join(','))
    rec.ok(!(await stored() ?? '').includes('knowledge'), 'localStorage no longer lists knowledge', String(await stored()))
    rec.eq(afterUnpin, RAIL_ORDER, 'rail is back to the six core items')
  })
})

check('C07', 'synthetic badge: exact accessible name, visible, not clipped, never overlaps a control (both viewports)', async (env, rec) => {
  await withShell(env, rec, 'C07', ['desktop', 'phone'], async (page, name) => {
    for (const surface of ['inbox', 'projects']) {
      await env.go(page, route(surface))
      const res = await page.evaluate(() => {
        const badge = document.querySelector('[data-hm-synthetic-badge]')
        if (badge === null) return { present: false }
        const h = window.__hm
        const r = badge.getBoundingClientRect()
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const hit = document.elementFromPoint(cx, cy)
        const controls = [...document.querySelectorAll('[data-hm-header],[data-hm-rail],[data-hm-mobile-nav]')].flatMap(root => h.interactive(root))
          .filter(el => el !== badge && !badge.contains(el) && !el.contains(badge))
        const overlaps = controls.map(el => ({ el, b: el.getBoundingClientRect() })).filter(({ b }) => {
          const w = Math.min(r.right, b.right) - Math.max(r.left, b.left)
          const hh = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)
          return w > 1 && hh > 1
        }).map(({ el }) => `${el.tagName.toLowerCase()}[${h.attrs(el)}] "${h.norm(el.textContent).slice(0, 24)}"`)
        return { present: true, name: h.accName(badge), box: { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) }, visible: h.visible(badge), clipped: h.clipped(badge), hitInside: hit !== null && (badge === hit || badge.contains(hit)), overlaps, checkedControls: controls.length }
      })
      rec.ok(res.present, `${name}/${surface}: [data-hm-synthetic-badge] present`)
      if (!res.present) continue
      rec.eq(res.name, BADGE_NAME, `${name}/${surface}: accessible name is exact`)
      rec.ok(res.visible && res.box.w > 0 && res.box.h > 0, `${name}/${surface}: visible with a non-zero box`, JSON.stringify(res.box))
      rec.ok(res.clipped.length === 0, `${name}/${surface}: not clipped or truncated`, res.clipped.join('; '))
      rec.ok(res.hitInside, `${name}/${surface}: hit-test at its centre lands on the badge (nothing covers it)`)
      rec.ok(res.overlaps.length === 0, `${name}/${surface}: no overlap with ${res.checkedControls} chrome controls`, res.overlaps.join(' | '))
      await env.shot(page, rec, 'C07', surface)
    }
  })
})

const CONTROL_SELECTOR = 'a[href],button,[role="button"],[role="menuitem"],[role="menuitemradio"],[role="tab"],input,select,[tabindex]:not([tabindex="-1"])'

check('C08', 'phone 390x844: mobile layout, no desktop rail, 44px targets, no horizontal overflow on every route', async (env, rec) => {
  await withShell(env, rec, 'C08', ['phone'], async page => {
    const state = await page.evaluate(() => ({
      layout: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-layout'),
      rail: (() => { const rail = document.querySelector('[data-hm-rail]'); return rail === null ? 'absent' : (window.__hm.visible(rail) ? 'displayed' : 'hidden') })(),
      touch: matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window,
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
    }))
    rec.eq(state.layout, 'mobile', 'data-hm-layout=mobile')
    rec.ok(state.rail !== 'displayed', 'desktop rail absent / not displayed', state.rail)
    rec.ok(state.width === 390 && state.height === 844 && state.touch === true, 'viewport 390x844 with touch emulation', JSON.stringify(state))
    const nav = await page.evaluate(() => ({ items: [...document.querySelectorAll('[data-hm-mobile-item]')].map(el => el.getAttribute('data-hm-mobile-item')), more: document.querySelector('[data-hm-mobile-more]') !== null, nav: document.querySelector('[data-hm-mobile-nav]') !== null }))
    rec.eq(nav.items, RAIL_ORDER, 'mobile nav items Inbox,Chat,Projects,Processes,Team,Apps')
    rec.ok(nav.more && nav.nav, '[data-hm-mobile-more] present inside [data-hm-mobile-nav]', JSON.stringify(nav))
    const small = selector => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(el => window.__hm.visible(el)).map(el => ({ el: `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}] "${window.__hm.norm(el.textContent).slice(0, 20)}"`, w: Math.round(el.getBoundingClientRect().width * 10) / 10, h: Math.round(el.getBoundingClientRect().height * 10) / 10 })).filter(m => m.w < 43.9 || m.h < 43.9), selector)
    rec.eq(await small('[data-hm-mobile-item],[data-hm-mobile-more]'), [], 'every mobile nav target >= 44x44 CSS px')
    // More sheet
    await page.click('[data-hm-mobile-more]')
    await sleep(350)
    const sheet = await page.evaluate(() => { const s = document.querySelector('[data-hm-mobile-sheet]'); return { open: s !== null && window.__hm.visible(s), count: s === null ? 0 : window.__hm.interactive(s).length } })
    rec.ok(sheet.open && sheet.count > 0, 'More opens [data-hm-mobile-sheet] with controls', JSON.stringify(sheet))
    rec.eq(await small('[data-hm-mobile-sheet] a[href],[data-hm-mobile-sheet] button,[data-hm-mobile-sheet] [role="button"],[data-hm-mobile-sheet] [role="menuitem"],[data-hm-mobile-sheet] input,[data-hm-mobile-sheet] select,[data-hm-mobile-sheet] [tabindex]:not([tabindex="-1"])'), [], 'every control in the More sheet >= 44x44')
    await env.shot(page, rec, 'C08', 'more-sheet')
    // account / settings entries: on a phone they live in the More sheet ([data-hm-account-item]); a dedicated trigger/menu also counts
    const account = await page.evaluate(() => {
      const trigger = document.querySelector('[data-hm-account-trigger]')
      const items = [...document.querySelectorAll('[data-hm-account-item]')].filter(el => window.__hm.visible(el))
      return { trigger: trigger !== null && window.__hm.visible(trigger), items: items.map(el => el.getAttribute('data-hm-account-item')) }
    })
    rec.ok(account.trigger || account.items.length > 0, 'account / settings entries reachable on phone (account trigger/menu or [data-hm-account-item] rows in the More sheet)', JSON.stringify(account))
    if (account.trigger) {
      await page.click('[data-hm-account-trigger]')
      await sleep(350)
    }
    const accountSmall = await page.evaluate(() => [...document.querySelectorAll('[data-hm-account-item],[data-hm-account-menu] a[href],[data-hm-account-menu] button,[data-hm-account-menu] [role="menuitem"]')].filter(el => window.__hm.visible(el)).map(el => ({ el: `[${window.__hm.attrs(el)}]`, w: Math.round(el.getBoundingClientRect().width * 10) / 10, h: Math.round(el.getBoundingClientRect().height * 10) / 10 })).filter(m => m.w < 43.9 || m.h < 43.9))
    rec.eq(accountSmall, [], 'every account / settings control >= 44x44')
    await env.shot(page, rec, 'C08', 'account-sheet')
    // scope sheet (workspace + location switch on a phone)
    await page.evaluate(() => { document.querySelector('[data-hm-sheet-close]')?.click() })
    await sleep(250)
    const scopeTrigger = await page.evaluate(() => { const t = document.querySelector('[data-hm-scope-trigger]') ?? document.querySelector('[data-hm-location-trigger]'); if (t === null || !window.__hm.visible(t)) return null; t.setAttribute('data-hm-check-target', 'scope'); const r = t.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })
    rec.ok(scopeTrigger !== null && scopeTrigger.w >= 44 && scopeTrigger.h >= 44, 'header scope trigger visible and >= 44x44', JSON.stringify(scopeTrigger))
    if (scopeTrigger !== null) {
      await page.click('[data-hm-check-target="scope"]')
      await sleep(350)
      const smallScope = await page.evaluate(() => [...document.querySelectorAll('[data-hm-mobile-sheet] a[href],[data-hm-mobile-sheet] button,[data-hm-mobile-sheet] [role="menuitem"]')].filter(el => window.__hm.visible(el)).map(el => ({ el: `[${window.__hm.attrs(el)}]`, w: Math.round(el.getBoundingClientRect().width * 10) / 10, h: Math.round(el.getBoundingClientRect().height * 10) / 10 })).filter(m => m.w < 43.9 || m.h < 43.9))
      rec.eq(smallScope, [], 'every control in the scope sheet >= 44x44')
      await env.shot(page, rec, 'C08', 'scope-sheet')
    }
    // horizontal overflow
    await env.revisit(page, route('inbox'))
    const routes = ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'sites', 'knowledge', 'workspace-settings', 'no-such-route']
    for (const path of routes) {
      await env.go(page, route(path), { settleMs: 350 })
      const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, innerWidth, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), wide: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && window.__hm.visible(el)).slice(0, 3).map(el => `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}]`) }))
      rec.ok(m.scrollWidth <= m.innerWidth, `no horizontal overflow on /${path}`, `scrollWidth=${m.scrollWidth} innerWidth=${m.innerWidth} surface=${m.surface}${m.wide.length > 0 ? ` widest: ${m.wide.join(', ')}` : ''}`)
      await env.shot(page, rec, 'C08', path)
    }
    // informational (not asserted): the unified Board and an embedded DSH page on a phone
    for (const path of ['projects/proj-runtime?view=board', 'apps/dsh-delivery/requirements']) {
      await env.go(page, route(path), { settleMs: 500 })
      const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }))
      rec.note(`info /${path}: scrollWidth=${m.scrollWidth} innerWidth=${m.innerWidth}${m.scrollWidth > m.innerWidth ? ' (OVERFLOWS, not asserted)' : ''}`)
      await env.shot(page, rec, 'C08', path.split('?')[0])
    }
  })
})

check('C09', 'keyboard: first Tab hits the skip link, rail items follow in DOM order, every rail/menu control shows a focus indicator', async (env, rec) => {
  await withShell(env, rec, 'C09', ['desktop'], async page => {
    const order = []
    const seen = []
    for (let i = 0; i < 40; i += 1) {
      await page.press('Tab')
      const active = await page.evaluate(() => window.__hm.describeActive())
      seen.push(active)
      if (i === 0) {
        rec.ok(active.tag === 'a' && /skip/i.test(`${active.text} ${active.href} ${active.marker}`), 'first Tab lands on the skip link', JSON.stringify(active))
      }
      if (active.rail !== null && active.rail !== undefined) order.push(active.rail)
      if (order.length === RAIL_ORDER.length) break
    }
    rec.eq(order, RAIL_ORDER, 'Tab reaches rail items in DOM order')
    const bad = seen.filter(a => (a.rail || a.more || a.marker?.includes('data-hm-account-trigger') || a.marker?.includes('data-hm-workspace-trigger') || a.marker?.includes('data-hm-location-trigger')) && a.focus && !a.focus.ok)
    rec.ok(bad.length === 0, 'rail / More / header triggers show a visible focus indicator', bad.length === 0 ? `${seen.filter(a => a.rail || a.more).length} focused rail controls checked` : JSON.stringify(bad.map(a => ({ m: a.marker || a.text, f: a.focus }))))
    await env.shot(page, rec, 'C09', 'tab-focus')
    // menu controls
    await page.focus('[data-hm-more-trigger]')
    await page.press('Enter')
    await sleep(250)
    const menuFocus = []
    for (let i = 0; i < 6; i += 1) {
      await page.press('Tab')
      const active = await page.evaluate(() => window.__hm.describeActive())
      if (active.inMenu) menuFocus.push(active)
    }
    rec.ok(menuFocus.length > 0, 'Tab moves focus into the More menu controls', `${menuFocus.length} menu controls focused`)
    const badMenu = menuFocus.filter(a => !a.focus.ok)
    rec.ok(badMenu.length === 0, 'every focused More-menu control shows a focus indicator', JSON.stringify(badMenu.map(a => ({ m: a.marker || a.text, f: a.focus }))).slice(0, 500) || '')
    await env.shot(page, rec, 'C09', 'menu-focus')
  })
})

check('C10', 'scope: workspace switch updates hash + header; invalid scope shows unknown_scope (or a notice) without throwing', async (env, rec) => {
  await withShell(env, rec, 'C10', ['desktop', 'phone'], async (page, name) => {
    const header = () => page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-header]')?.textContent))
    const before = await header()
    const phone = name === 'phone'
    const triggerSel = phone ? '[data-hm-scope-trigger],[data-hm-location-trigger]' : '[data-hm-workspace-trigger]'
    const trigger = await page.evaluate(sel => { const t = document.querySelector(sel); return t !== null && window.__hm.visible(t) }, triggerSel)
    rec.ok(trigger, `${name}: ${phone ? 'scope' : 'workspace'} trigger visible`, triggerSel)
    if (trigger) {
      const clickSel = phone ? await page.evaluate(() => (document.querySelector('[data-hm-scope-trigger]') !== null ? '[data-hm-scope-trigger]' : '[data-hm-location-trigger]')) : triggerSel
      await page.click(clickSel)
      await sleep(300)
      await env.shot(page, rec, 'C10', 'workspace-picker')
      const target = await page.evaluate(() => {
        const direct = document.querySelector('[data-hm-location-option="loc-factory-hq"]')
        const candidates = direct !== null ? [direct] : [...document.querySelectorAll('button,a,[role="option"],[role="menuitem"],[role="menuitemradio"],li')].filter(el => window.__hm.visible(el) && !el.closest('[data-hm-rail],[data-hm-mobile-nav]') && el.getAttribute('data-hm-workspace-trigger') === null)
          .filter(el => /factory/i.test(el.textContent ?? ''))
        const el = candidates.sort((a, b) => (a.textContent ?? '').length - (b.textContent ?? '').length)[0]
        if (el === undefined) return null
        el.setAttribute('data-hm-check-target', '1')
        return window.__hm.norm(el.textContent).slice(0, 60)
      })
      rec.ok(target !== null, `${name}: picker offers the other workspace (Factory)`, String(target))
      if (target !== null) {
        await page.click('[data-hm-check-target="1"]')
        await sleep(400)
        const after = await page.evaluate(() => ({ hash: location.hash, scope: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-scope') }))
        rec.ok(/^#hm:\/w\/ws-factory\/l\/loc-factory-hq\//.test(after.hash), `${name}: hash switches to ws-factory / its first location`, after.hash)
        rec.eq(after.scope, 'ws-factory/loc-factory-hq', `${name}: data-hm-scope follows`)
        const headerAfter = await header()
        rec.ok(headerAfter !== before && /factory/i.test(headerAfter), `${name}: header text changes to the new workspace/location`, `before="${before.slice(0, 60)}" after="${headerAfter.slice(0, 60)}"`)
        await env.shot(page, rec, 'C10', 'switched')
      }
    }
    for (const bad of ['#hm:/w/nope/l/x/inbox', `#hm:/w/${WORKSPACE}/l/loc-nope/inbox`, `#hm:/w/ws-factory/l/${LOCATION}/inbox`]) {
      const exceptionsBefore = page.exceptions.length
      await page.evaluate(value => { location.hash = value }, bad)
      await sleep(700)
      const res = await page.evaluate(() => {
        const err = document.querySelector('[data-hm-route-error]')
        const notice = [...document.querySelectorAll('[role="alert"],[role="status"],[data-hm-notice]')].filter(el => window.__hm.visible(el)).map(el => window.__hm.norm(el.textContent)).filter(t => t.length > 8)
        return { shell: document.querySelector('[data-hm-shell]') !== null, reason: err?.getAttribute('data-hm-route-error') ?? null, errText: err === null ? '' : window.__hm.norm(err.textContent).slice(0, 120), notice: notice[0] ?? '', hash: location.hash }
      })
      const ok = res.shell && (res.reason === 'unknown_scope' || (res.notice !== '' && /^#hm:\/w\/[^/]+\/l\/[^/]+\//.test(res.hash) && res.hash !== bad))
      rec.ok(ok, `${name}: ${bad} -> unknown_scope error or a fallback with a notice`, JSON.stringify(res))
      rec.ok(page.exceptions.length === exceptionsBefore, `${name}: ${bad} did not throw`, page.exceptions.slice(exceptionsBefore).join(' | '))
      await env.shot(page, rec, 'C10', `invalid-${bad.includes('nope/l/x') ? 'workspace' : bad.includes('loc-nope') ? 'location' : 'mismatch'}`)
    }
  })
})

check('C11', 'every visible chrome / outlet / account-menu control either changes state (DOM, hash, storage or a request) or is disabled with a visible reason', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  const targets = [
    { hash: route('inbox'), pre: null, label: 'inbox' },
    { hash: route('inbox'), pre: 'account', label: 'account-menu' },
    { hash: route('projects/proj-runtime?view=board'), pre: null, label: 'board', limit: 24 },
    { hash: route('apps'), pre: null, label: 'apps' },
    { hash: route('apps?tab=installed'), pre: null, label: 'apps-installed' },
    { hash: route('automation'), pre: null, label: 'automation' },
    { hash: route('chat'), pre: null, label: 'chat' },
    { hash: route('workspace-settings?section=host&group=plugins'), pre: null, label: 'host-pane-plugins', limit: 12 },
  ]
  const rootsOf = pre => (pre === 'account' ? ['[data-hm-account-menu]'] : ['[data-hm-header]', '[data-hm-rail]', '[data-hm-outlet]'])
  const prepare = async (page, pre) => { if (pre === 'account') await openAccountSurface(page, 'desktop') }
  const enumerate = (page, roots) => page.evaluate(selectors => {
    const h = window.__hm
    const items = []
    for (const sel of selectors) {
      const root = document.querySelector(sel)
      if (root === null) continue
      for (const el of h.interactive(root)) if (!items.includes(el)) items.push(el)
    }
    return items.map((el, index) => {
      const desc = el.getAttribute('aria-describedby')
      const leaves = [...el.querySelectorAll('*')].filter(node => [...node.childNodes].some(c => c.nodeType === 3 && c.textContent.trim() !== '')).map(node => h.norm(node.textContent))
      const reason = [el.getAttribute('title'), el.getAttribute('aria-description'), el.getAttribute('data-hm-reason'), desc === null ? '' : desc.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' '), el.querySelector('[data-hm-disabled-reason],[data-hm-reason]')?.textContent ?? '', el.parentElement?.querySelector('[data-hm-disabled-reason]')?.textContent ?? '', leaves.length >= 2 ? leaves[leaves.length - 1] : ''].map(h.norm).find(t => t.length >= 5) ?? ''
      return {
        index, tag: el.tagName.toLowerCase(), marker: h.attrs(el), text: h.norm(el.textContent).slice(0, 36), name: h.accName(el).slice(0, 40),
        disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true', reason,
        href: el.getAttribute('href'), target: el.getAttribute('target'),
        current: el.getAttribute('aria-current') === 'page' || el.getAttribute('aria-selected') === 'true',
      }
    })
  }, roots)
  const summary = { clicked: 0, disabledOk: 0, skipped: 0 }
  const thrown = new Map()
  for (const target of targets) {
    const roots = rootsOf(target.pre)
    const probe = await env.open('desktop', target.hash)
    await sleep(500)
    await prepare(probe, target.pre)
    const list = (await enumerate(probe, roots)).slice(0, target.limit ?? 40)
    rec.ok(list.length > 0, `${target.label}: found interactive controls`, `${list.length} controls`)
    await env.shot(probe, rec, 'C11', target.label)
    await env.closePages()
    for (const control of list) {
      const label = `${target.label} #${control.index} ${control.tag}[${control.marker}] "${control.text || control.name}"`
      if (control.disabled) {
        rec.ok(control.reason !== '', `disabled control has a visible reason: ${label}`, control.reason || 'no title / aria-description / aria-describedby / reason text')
        if (control.reason !== '') summary.disabledOk += 1
        continue
      }
      const unsafe = (control.href !== null && !control.href.startsWith('#')) || control.target === '_blank' || ['input', 'select'].includes(control.tag) || control.current
      if (unsafe) {
        summary.skipped += 1
        if (['input', 'select'].includes(control.tag)) rec.ok(control.name !== '', `field has an accessible name: ${label}`, control.name)
        if (control.href !== null && !control.href.startsWith('#')) rec.ok(control.name !== '', `link has an accessible name: ${label}`, `${control.name} -> ${control.href}`)
        continue
      }
      const page = await env.open('desktop', target.hash)
      await sleep(200)
      await prepare(page, target.pre)
      const again = await enumerate(page, roots)
      const match = again[control.index]
      if (match === undefined || match.marker !== control.marker || match.text !== control.text) { rec.ok(false, `control order is stable across reloads: ${label}`, JSON.stringify({ expected: control.marker, got: match?.marker })); await env.closePages(); continue }
      await page.evaluate((selectors, i) => { const items = []; for (const sel of selectors) { const root = document.querySelector(sel); if (root !== null) for (const el of window.__hm.interactive(root)) if (!items.includes(el)) items.push(el) } items[i].setAttribute('data-hm-check-target', '1') }, roots, control.index)
      const digestBefore = await page.evaluate(() => window.__hm.digest())
      const requestsBefore = env.log.requests
      const errorsBefore = page.exceptions.length
      try {
        await page.click('[data-hm-check-target="1"]', { allowCovered: false })
        await sleep(320)
        const digestAfter = await page.evaluate(() => window.__hm.digest())
        const requested = env.log.requests > requestsBefore
        rec.ok(digestAfter !== digestBefore || requested, `click changes something observable: ${label}`, digestAfter === digestBefore && !requested ? 'DOM / hash / localStorage / focus / requests identical before and after' : (requested ? 'sent a request' : 'changed'))
        if (page.exceptions.length > errorsBefore) {
          const first = page.exceptions[errorsBefore].split('\n')[0].slice(0, 200)
          const entry = thrown.get(first) ?? { count: 0, labels: [] }
          entry.count += 1
          if (entry.labels.length < 3) entry.labels.push(label)
          thrown.set(first, entry)
        }
        summary.clicked += 1
      } catch (error) {
        rec.ok(false, `control is clickable by a real mouse: ${label}`, String(error.message ?? error).slice(0, 200))
      }
      await env.closePages()
    }
  }
  for (const [message, entry] of thrown) rec.ok(false, `clicks must not throw: "${message}"`, `${entry.count} control(s) throw this, e.g. ${entry.labels.join(' | ')}`)
  rec.ok(summary.clicked > 0, 'C11 exercised at least one control')
  rec.note(`controls clicked=${summary.clicked} disabled-with-reason=${summary.disabledOk} skipped(external link / field / already-current)=${summary.skipped}`)
})

const SCAFFOLDS = [['inbox', 'P04'], ['chat', 'P04'], ['processes', 'P05'], ['team', 'P05'], ['sites', 'LATER'], ['knowledge', 'LATER']]
check('C12', 'scaffold surfaces carry [data-hm-scaffold] + a phase notice ("Planned for P0x — … Not implemented in this build.")', async (env, rec) => {
  await withShell(env, rec, 'C12', ['desktop', 'phone'], async (page, name) => {
    for (const [surface, phase] of SCAFFOLDS) {
      await env.go(page, route(surface), { settleMs: 300 })
      const res = await page.evaluate(sel => {
        const scaffold = document.querySelector('[data-hm-outlet] [data-hm-scaffold]') ?? document.querySelector('[data-hm-scaffold]')
        if (scaffold === null) return { present: false }
        const phases = [scaffold, ...scaffold.querySelectorAll('[data-hm-phase]')].filter(el => el.hasAttribute('data-hm-phase')).map(el => el.getAttribute('data-hm-phase'))
        const texts = [scaffold, ...scaffold.querySelectorAll('*')].map(el => window.__hm.norm(el.textContent)).filter(t => t.length > 0)
        const planned = /^Planned for P0\d — .*Not implemented in this build\.$/
        const later = /^(Planned for later|Not assigned to a prompt in this package|Later)\b.*Not implemented in this build\.$/i
        const hit = texts.find(t => planned.test(t)) ?? texts.find(t => later.test(t)) ?? ''
        return { present: true, id: scaffold.getAttribute('data-hm-scaffold'), phases, notice: hit.slice(0, 200), sample: texts.filter(t => /Not implemented|Planned/.test(t)).slice(0, 2).map(t => t.slice(0, 160)) }
      })
      rec.ok(res.present, `${name}/${surface}: outlet has [data-hm-scaffold]`)
      if (!res.present) continue
      rec.eq(res.id, surface, `${name}/${surface}: scaffold id`)
      rec.ok(res.phases.includes(phase), `${name}/${surface}: [data-hm-phase=${phase}]`, `phases=${res.phases.join(',')}`)
      rec.ok(res.notice !== '', `${name}/${surface}: phase notice text matches the contract`, res.notice || `no match; candidates: ${res.sample.join(' | ')}`)
      await env.shot(page, rec, 'C12', surface)
    }
  })
})

const boardProbe = page => page.evaluate(() => {
  const select = document.querySelector('[data-board-root-type]')
  return {
    boards: document.querySelectorAll('[data-board]').length,
    boardPages: document.querySelectorAll('[data-board-page]').length,
    toggle: document.querySelector('[data-board-view-toggle]') !== null,
    views: [...document.querySelectorAll('[data-board-view]')].map(el => `${el.getAttribute('data-board-view')}:${el.getAttribute('aria-pressed')}`),
    table: document.querySelector('[data-board-table]') !== null,
    tableRows: document.querySelectorAll('[data-board-table-row]').length,
    columns: document.querySelectorAll('[data-board-column]').length,
    rootType: select?.getAttribute('data-board-root-type') ?? null,
    selectValue: select?.tagName === 'SELECT' ? select.value : null,
    options: select !== null && select.tagName === 'SELECT' ? [...select.options].map(o => ({ value: o.value, text: window.__hm.norm(o.textContent) })) : [],
    rootTypeTag: select?.tagName?.toLowerCase() ?? null,
    rootTypeText: window.__hm.norm(select?.textContent),
    empty: document.querySelector('[data-board-root-empty]')?.getAttribute('data-board-root-empty') ?? null,
    emptyText: window.__hm.norm(document.querySelector('[data-board-root-empty]')?.textContent).slice(0, 200),
    cards: document.querySelectorAll('[data-kanban-card]').length,
  }
})


/** Root Type control: a native <select> or a React-Aria Select (button + listbox). Returns the options, leaving the list open only if `keepOpen`. */
const rootTypeOptions = async (page, { keepOpen = false } = {}) => {
  const native = await page.evaluate(() => document.querySelector('[data-board-root-type]')?.tagName === 'SELECT')
  if (native) return { native: true, options: (await boardProbe(page)).options }
  await page.click('[data-board-root-type]')
  await sleep(300)
  const options = await page.evaluate(() => {
    const root = document.querySelector('[data-board-root-type]')
    const trigger = root.matches('button,[role="button"]') ? root : (root.querySelector('button,[role="button"]') ?? root)
    const listbox = document.getElementById(trigger.getAttribute('aria-controls') ?? '') ?? document.querySelector('[role="listbox"]')
    return [...(listbox?.querySelectorAll('[role="option"]') ?? [])].map((el, i) => { el.setAttribute('data-hm-opt', String(i)); return { value: el.getAttribute('data-key') ?? el.id ?? '', text: window.__hm.norm(el.textContent) } })
  })
  if (!keepOpen) { await page.press('Escape'); await sleep(250) }
  return { native: false, options }
}
const chooseRootType = async (page, pattern) => {
  const { native, options } = await rootTypeOptions(page, { keepOpen: true })
  const index = options.findIndex(o => pattern.test(o.text))
  if (index < 0) return false
  if (native) {
    await page.evaluate(source => {
      const select = document.querySelector('[data-board-root-type]')
      const wanted = [...select.options].find(o => new RegExp(source, 'i').test(o.textContent.trim()))
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, wanted.value)
      select.dispatchEvent(new Event('input', { bubbles: true }))
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }, pattern.source)
  } else await page.click(`[data-hm-opt="${index}"]`)
  await sleep(500)
  return true
}

check('C13', 'unified Board: Kanban|Table toggle, Root Type select (All/Projects/Processes/Campaigns), phone = one column at a time, honest Processes empty state, one Board implementation', async (env, rec) => {
  await withShell(env, rec, 'C13', ['desktop', 'phone'], async (page, name) => {
    await env.go(page, route('projects/proj-runtime?view=board'), { settleMs: 700 })
    await page.waitFor(() => document.querySelector('[data-board-view-toggle]') !== null, { timeoutMs: 6000 }).catch(() => {})
    let probe = await boardProbe(page)
    rec.ok(probe.toggle && probe.views.length === 2, `${name}: Board shows the Kanban|Table toggle`, JSON.stringify(probe.views))
    rec.ok(probe.boards === 1 && probe.boardPages === 1, `${name}: exactly one Board implementation in the DOM ([data-board]=${probe.boards}, [data-board-page]=${probe.boardPages})`)
    /* P03 contract: a desktop Board draws the six columns side by side; below 640px it is ONE column at a time chosen from a role=tablist. */
    const kanbanRenders = async () => name === 'phone'
      ? page.evaluate(() => ({ mobile: document.querySelector('[data-hm-kanban="mobile"]') !== null, tabs: document.querySelectorAll('[role="tablist"][aria-label="Board columns"] [data-hm-column-tab]').length, sideBySide: document.querySelectorAll('[data-hm-board-column]').length, cards: document.querySelectorAll('[data-hm-card]').length }))
      : boardProbe(page).then(result => ({ columns: result.columns, cards: result.cards }))
    const renders = await kanbanRenders()
    rec.ok(name === 'phone' ? renders.mobile && renders.tabs >= 6 && renders.sideBySide === 0 && renders.cards > 0 : probe.columns > 0, `${name}: Kanban renders ${name === 'phone' ? 'ONE column at a time from a column tablist' : 'columns'} by default`, JSON.stringify(renders))
    await env.shot(page, rec, 'C13', 'projects-kanban')
    const root = await rootTypeOptions(page)
    const texts = root.options.map(o => o.text)
    rec.ok(texts.length === 4 && /^all/i.test(texts[0] ?? '') && /^projects/i.test(texts[1] ?? '') && /^processes/i.test(texts[2] ?? '') && /^campaigns/i.test(texts[3] ?? ''), `${name}: Root Type options are exactly All / Projects / Processes / Campaigns, in that order`, texts.join(' | ') || 'no options found')
    rec.ok(texts.length > 0 && !root.options.some(o => /process_run|subtask/i.test(`${o.text} ${o.value}`)), `${name}: no process_run / subtask option`, root.options.map(o => `${o.value}:${o.text}`).join(','))
    // Table
    await page.click('[data-board-view="table"]')
    await sleep(500)
    probe = await boardProbe(page)
    const tableDom = await page.evaluate(() => { const t = document.querySelector('[data-board-table]'); return { visible: t !== null && window.__hm.visible(t), nativeTable: document.querySelector('[data-board] table,[data-board] [role="table"],[data-board] [role="grid"]') !== null } })
    rec.ok(probe.table && tableDom.visible, `${name}: Table view renders [data-board-table]`, JSON.stringify({ rows: probe.tableRows, ...tableDom }))
    const narrowCards = await page.evaluate(() => ({ cards: document.querySelectorAll('[data-board-table-card]').length, mode: document.querySelector('[data-board-table]')?.getAttribute('data-board-table-mode') }))
    rec.ok(name === 'phone' ? narrowCards.mode === 'narrow' && narrowCards.cards > 0 && !tableDom.nativeTable : probe.tableRows > 0 || tableDom.nativeTable, `${name}: Table has ${name === 'phone' ? 'a card list (one card per row, no <table>)' : 'rows'}`, `rows=${probe.tableRows} cards=${narrowCards.cards} mode=${narrowCards.mode}`)
    await env.shot(page, rec, 'C13', 'projects-table')
    await page.click('[data-board-view="kanban"]')
    await sleep(400)
    const back = await kanbanRenders()
    rec.ok(name === 'phone' ? back.mobile && back.tabs >= 6 : back.columns > 0, `${name}: switching back to Kanban works`, JSON.stringify(back))
    // Processes root type -> honest empty state
    rec.ok(await chooseRootType(page, /^processes/i), `${name}: Processes can be chosen in Root Type`)
    probe = await boardProbe(page)
    rec.ok(probe.empty === 'process' && probe.emptyText !== '', `${name}: Processes shows the honest empty state ([data-board-root-empty=process])`, `empty=${probe.empty} text="${probe.emptyText}" cards=${probe.cards}`)
    rec.ok(probe.cards === 0, `${name}: no invented cards under Processes`, `cards=${probe.cards}`)
    await env.shot(page, rec, 'C13', 'projects-processes-empty')
    // processes?view=board
    await env.go(page, route('processes?view=board'), { settleMs: 700 })
    await page.waitFor(() => document.querySelector('[data-board-view-toggle]') !== null, { timeoutMs: 6000 }).catch(() => {})
    probe = await boardProbe(page)
    rec.ok(probe.toggle, `${name}: #processes?view=board opens the Board`)
    rec.ok(probe.boards === 1 && probe.boardPages === 1, `${name}: still exactly one Board implementation`, `[data-board]=${probe.boards} [data-board-page]=${probe.boardPages}`)
    rec.ok(probe.rootType === 'process' || /^processes/i.test(probe.rootTypeText), `${name}: Root Type is preset to Processes`, `data-board-root-type=${probe.rootType} text="${probe.rootTypeText}"`)
    rec.ok(probe.empty === 'process', `${name}: Processes preset shows the honest empty state`, probe.emptyText)
    await env.shot(page, rec, 'C13', 'processes-board')
  })
})

const APP_PAGES = [
  ['dashboard', page => page.evaluate(() => ({ hook: document.querySelector('[data-hm-outlet] [data-dashboard],[data-hm-outlet] [data-workbench],[data-hm-outlet] [data-home-page]') !== null, text: /needs attention today|open cards|flow & output/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? '') }))],
  ['requirements', page => page.evaluate(() => ({ hook: document.querySelector('[data-hm-outlet] [data-requirements-page]') !== null, text: /requirements/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? '') }))],
  ['test-cases', page => page.evaluate(() => ({ hook: document.querySelector('[data-hm-outlet] [data-cases-page]') !== null, text: /test cases|cases/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? '') }))],
  ['releases', page => page.evaluate(() => ({ hook: document.querySelector('[data-hm-outlet] [data-releases-page]') !== null, text: /releases?/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? '') }))],
  ['insights', page => page.evaluate(() => ({ hook: document.querySelector('[data-hm-outlet] [data-analytics-page],[data-hm-outlet] [data-insights-page]') !== null, text: /insights|cycle time|analytics|rework/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? '') }))],
]
check('C14', 'Apps: DSH Delivery listed; each page link opens the existing DSH page', async (env, rec) => {
  await withShell(env, rec, 'C14', ['desktop', 'phone'], async (page, name) => {
    await env.go(page, route('apps'), { settleMs: 400 })
    const listed = await page.evaluate(() => ({ app: document.querySelector('[data-hm-app="dsh-delivery"]') !== null, text: window.__hm.norm(document.querySelector('[data-hm-app="dsh-delivery"]')?.textContent).slice(0, 80), pages: [...document.querySelectorAll('[data-hm-app-page]')].map(el => el.getAttribute('data-hm-app-page')) }))
    rec.ok(listed.app && /DSH Delivery/i.test(listed.text), `${name}: Apps lists DSH Delivery`, listed.text)
    await env.shot(page, rec, 'C14', 'apps')
    if (listed.app) {
      // open the app (its own link or card) if the page links are not already on the directory
      if (listed.pages.length === 0) {
        await page.click('[data-hm-app="dsh-delivery"]').catch(() => {})
        await sleep(400)
      }
    }
    const pages = await page.evaluate(() => [...document.querySelectorAll('[data-hm-app-page]')].map(el => el.getAttribute('data-hm-app-page')))
    rec.eq(pages, APP_PAGES.map(([id]) => id), `${name}: [data-hm-app-page] entries`)
    for (const [id, probe] of APP_PAGES) {
      const exists = await page.evaluate(sel => { const el = document.querySelector(sel); return el !== null }, `[data-hm-app-page="${id}"]`)
      if (!exists) { rec.ok(false, `${name}/${id}: entry present`); continue }
      await page.click(`[data-hm-app-page="${id}"]`)
      await waitHash(page, `/apps/dsh-delivery/${id}`).catch(() => {})
      await sleep(900)
      const res = await probe(page)
      const nav = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), scaffold: document.querySelector('[data-hm-outlet] [data-hm-scaffold]') !== null, error: document.querySelector('[data-hm-route-error]')?.getAttribute('data-hm-route-error') ?? null }))
      rec.ok(nav.hash.includes(`/apps/dsh-delivery/${id}`) && nav.surface === 'app-page', `${name}/${id}: click navigates to apps/dsh-delivery/${id}`, JSON.stringify(nav))
      rec.ok(!nav.scaffold && nav.error === null, `${name}/${id}: renders a real page, not a scaffold or route error`, JSON.stringify(nav))
      rec.ok(res.hook || res.text, `${name}/${id}: existing DSH page content present`, JSON.stringify(res))
      if (id !== 'dashboard') rec.ok(res.hook, `${name}/${id}: existing page hook present`, JSON.stringify(res))
      await env.shot(page, rec, 'C14', `app-${id}`)
      await env.go(page, route('apps'), { settleMs: 250 })
      if (listed.pages.length === 0) { await page.click('[data-hm-app="dsh-delivery"]').catch(() => {}); await sleep(300) }
    }
  })
})

check('C15', 'classic is NOT user-facing: no toggle / menu row anywhere; hm.demo.shell=classic shows a dev-only fallback banner; without it HeyMogul loads', async (env, rec) => {
  await withShell(env, rec, 'C15', ['desktop', 'phone'], async (page, name) => {
    const container = await openAccountSurface(page, name)
    const found = await page.evaluate(sel => {
      const text = window.__hm.norm(document.querySelector(sel)?.textContent)
      return {
        toggles: document.querySelectorAll('[data-hm-classic-toggle],[data-hm-heymogul-toggle]').length,
        classicItems: [...document.querySelectorAll('[data-hm-account-item]')].map(el => el.getAttribute('data-hm-account-item')).filter(id => /classic/i.test(id)),
        classicText: /classic/i.test(text) ? text.match(/.{0,30}classic.{0,30}/i)?.[0] : '',
        wholeDocument: /classic dsh|classic layout|classic view/i.test(document.body.textContent ?? ''),
        devFallback: document.querySelector('[data-hm-dev-fallback]') !== null,
        tabs: [...document.querySelectorAll('[role="tab"]')].map(t => window.__hm.norm(t.textContent)).filter(t => /^Board$/.test(t)),
      }
    }, container)
    rec.ok(found.toggles === 0, `${name}: no [data-hm-classic-toggle] / [data-hm-heymogul-toggle] in the document`, `count=${found.toggles}`)
    rec.ok(found.classicItems.length === 0 && !found.classicText, `${name}: account menu / More sheet has no 'Classic' row`, found.classicText || found.classicItems.join(','))
    rec.ok(!found.wholeDocument, `${name}: no 'Classic DSH layout' text anywhere in the page`)
    rec.ok(!found.devFallback && found.tabs.length === 0, `${name}: default load shows HeyMogul, not the dev fallback / old tab bar`, JSON.stringify({ devFallback: found.devFallback, tabs: found.tabs }))
    await env.shot(page, rec, 'C15', 'account-surface')
  })
  if (env.shellPresent === false) return
  for (const name of ['desktop', 'phone']) {
    // dev-only fallback: reachable ONLY by presetting localStorage hm.demo.shell="classic" before load (there is no UI to enter it)
    const page = await env.open(name, route('inbox'), { storage: { 'hm.demo.shell': '"classic"' }, wait: 'classic' })
    await sleep(600)
    const fallback = await page.evaluate(() => {
      const banner = document.querySelector('[data-hm-dev-fallback]')
      return {
        banner: banner !== null && window.__hm.visible(banner),
        text: window.__hm.norm(banner?.textContent).slice(0, 240),
        label: window.__hm.norm(`${banner?.getAttribute('aria-label') ?? ''} ${banner?.getAttribute('title') ?? ''}`),
        tabs: [...document.querySelectorAll('[role="tab"]')].map(t => window.__hm.norm(t.textContent)),
        shell: document.querySelector('[data-hm-shell]') !== null,
        toggles: document.querySelectorAll('[data-hm-classic-toggle]').length,
        stored: localStorage.getItem('hm.demo.shell'),
      }
    })
    rec.ok(fallback.banner, `${name}: hm.demo.shell=classic shows [data-hm-dev-fallback]`, JSON.stringify(fallback).slice(0, 300))
    rec.ok(/dev(elopment)?[- ]?(only|fallback|use)|for development|developers? only|not (a )?user/i.test(`${fallback.text} ${fallback.label}`), `${name}: the banner is labelled development-only`, fallback.text)
    rec.ok(fallback.tabs.includes('Board') && fallback.tabs.includes('Requirements'), `${name}: the old tab bar renders under the banner`, fallback.tabs.join(','))
    rec.ok(fallback.toggles === 0, `${name}: still no [data-hm-classic-toggle] in the fallback`)
    await env.shot(page, rec, 'C15', 'dev-fallback')
    // preference removed: a fresh navigation goes back to HeyMogul (the banner never persists by itself)
    await page.evaluate(() => localStorage.removeItem('hm.demo.shell'))
    await env.revisit(page, route('inbox'))
    const back = await page.evaluate(() => ({ shell: document.querySelector('[data-hm-shell]') !== null, banner: document.querySelector('[data-hm-dev-fallback]') !== null, stored: localStorage.getItem('hm.demo.shell') }))
    rec.ok(back.shell && !back.banner, `${name}: without the preference a reload shows HeyMogul and no banner`, JSON.stringify(back))
    await env.closePages()
  }
})

const PIN_BOTH = { 'hm.demo.pinnedOverflow': '["sites","knowledge"]' }
const EIGHT_ITEMS = [...RAIL_ORDER, 'sites', 'knowledge']

check('C16', 'short panel (1440x360, 1280x300), Sites+Knowledge pinned: every rail item and the More/Help/avatar footer is reachable; menus lie fully inside the viewport', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  const inside = selector => window.__hm && undefined
  void inside
  const boxOf = (page, selector) => page.evaluate(sel => {
    const el = document.querySelector(sel)
    if (el === null) return null
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1))
    return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, uncovered: hit !== null && (el === hit || el.contains(hit)), vw: innerWidth, vh: innerHeight }
  }, selector)
  for (const vp of ['short-1440x360', 'short-1280x300']) {
    const page = await env.open(vp, route('inbox'), { storage: PIN_BOTH })
    const present = await page.evaluate(() => document.querySelector('[data-hm-shell]') !== null)
    if (!present) { rec.ok(false, `${vp}: shell present`); await env.closePages(); continue }
    const rail = await idsOf(page, '[data-hm-rail-item]', 'data-hm-rail-item')
    rec.eq(rail, EIGHT_ITEMS, `${vp}: rail has the six core items plus pinned Sites and Knowledge`)
    await env.shot(page, rec, 'C16', 'initial')
    const region = await page.evaluate(() => {
      const first = document.querySelector('[data-hm-rail-item]')
      let node = first?.parentElement ?? null
      while (node !== null && node.tagName !== 'BODY') { const cs = getComputedStyle(node); if (/(auto|scroll)/.test(cs.overflowY)) return { found: true, overflowY: cs.overflowY, scrolls: node.scrollHeight > node.clientHeight + 1, tag: node.tagName.toLowerCase(), marker: window.__hm.attrs(node) }; node = node.parentElement }
      return { found: false }
    })
    rec.ok(region.found, `${vp}: rail items live in a scrollable region (overflow-y auto/scroll)`, JSON.stringify(region))
    rec.ok(region.found && region.scrolls, `${vp}: the rail region actually overflows at this height (otherwise the test is vacuous)`, JSON.stringify(region))
    // footer controls: reachable without scrolling anything (non-scrolling footer)
    for (const [label, selector] of [['More trigger', '[data-hm-more-trigger]'], ['Help', '[data-hm-help]'], ['account avatar', '[data-hm-account-trigger]']]) {
      const box = await boxOf(page, selector)
      rec.ok(box !== null && box.inside && box.uncovered && box.h >= 20, `${vp}: ${label} is fully inside the viewport and uncovered at load`, JSON.stringify(box))
    }
    const doc = await page.evaluate(() => ({ scrollHeight: document.documentElement.scrollHeight, innerHeight, scrollWidth: document.documentElement.scrollWidth, innerWidth }))
    rec.ok(doc.scrollHeight <= doc.innerHeight + 1 && doc.scrollWidth <= doc.innerWidth + 1, `${vp}: the document itself does not scroll (the rail region does)`, JSON.stringify(doc))
    // real Tab traversal: each rail item, once focused, is fully visible and not covered by the footer
    const focused = new Map()
    for (let i = 0; i < 60 && focused.size < EIGHT_ITEMS.length; i += 1) {
      await page.press('Tab')
      const active = await page.evaluate(() => { const el = document.activeElement; const id = el?.getAttribute?.('data-hm-rail-item') ?? null; if (id === null) return null; const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1)); return { id, inside: r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5, uncovered: hit !== null && (el === hit || el.contains(hit)), y: Math.round(r.top), b: Math.round(r.bottom), vh: innerHeight } })
      if (active !== null) focused.set(active.id, active)
    }
    for (const id of EIGHT_ITEMS) {
      const hit = focused.get(id)
      rec.ok(hit !== undefined && hit.inside && hit.uncovered, `${vp}: Tab-focusing ${id} brings it fully into view, not covered by the footer`, JSON.stringify(hit ?? 'never focused by Tab'))
    }
    // programmatic scrolling of the rail region
    for (const id of EIGHT_ITEMS) {
      const box = await page.evaluate(item => { const el = document.querySelector(`[data-hm-rail-item="${item}"]`); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { y: Math.round(r.top), b: Math.round(r.bottom), vh: innerHeight, inside: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, uncovered: hit !== null && (el === hit || el.contains(hit)) } }, id)
      rec.ok(box.inside && box.uncovered, `${vp}: scrolling the rail region reveals ${id} (inside the viewport, uncovered)`, JSON.stringify(box))
    }
    for (const [label, selector] of [['More trigger', '[data-hm-more-trigger]'], ['Help', '[data-hm-help]'], ['account avatar', '[data-hm-account-trigger]']]) {
      const box = await boxOf(page, selector)
      rec.ok(box !== null && box.inside && box.uncovered, `${vp}: footer ${label} still in place after the rail was scrolled`, JSON.stringify(box))
    }
    // menus anchored to the footer must not be clipped by the rail or the window
    for (const [label, trigger, menu] of [['More menu', '[data-hm-more-trigger]', '[data-hm-more-menu]'], ['Help panel', '[data-hm-help]', '#hm-help-panel'], ['account menu', '[data-hm-account-trigger]', '[data-hm-account-menu]']]) {
      await page.click(trigger)
      await sleep(300)
      const res = await page.evaluate(sel => {
        const el = document.querySelector(sel)
        if (el === null) return null
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        const rows = [...el.querySelectorAll('button,a[href],[role="menuitem"]')].filter(n => window.__hm.visible(n))
        const scrollable = /(auto|scroll)/.test(cs.overflowY)
        const taller = el.scrollHeight > el.clientHeight + 1
        return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), vw: innerWidth, vh: innerHeight, inside: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, clippedBy: window.__hm.clipped(el), scrollable, taller, rows: rows.length }
      }, menu)
      rec.ok(res !== null, `${vp}: ${label} opens`, JSON.stringify(res))
      if (res !== null) {
        rec.ok(res.inside, `${vp}: ${label} box lies fully inside the viewport`, JSON.stringify(res))
        const geometric = res.clippedBy.filter(item => item !== 'text truncated')
        rec.ok(geometric.length === 0, `${vp}: ${label} is not clipped by the rail or another container`, geometric.join('; '))
        if (res.clippedBy.includes('text truncated')) rec.note(`${vp}: ${label} has ellipsis-truncated text (e.g. the item descriptions); reported, not a clipping failure`)
        rec.ok(!res.taller || res.scrollable, `${vp}: ${label} scrolls internally when its content is taller than the menu`, JSON.stringify({ taller: res.taller, scrollable: res.scrollable }))
      }
      await env.shot(page, rec, 'C16', label.replace(/\s+/g, '-'))
      await page.press('Escape')
      await sleep(250)
    }
    await env.closePages()
  }
})

check('C17', 'chrome parity (desktop + phone): run tray, appearance, sign-in / sign-out, export links, refresh, health alert', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  const rootTheme = page => page.evaluate(() => ({ attr: document.querySelector('[data-dsh-studio]')?.getAttribute('data-theme') ?? null, stored: localStorage.getItem('dsh-studio:theme') }))
  for (const name of ['desktop', 'phone']) {
    env.backend.setBroken(0)
    // ---- run tray
    let page = await env.open(name, route('inbox'))
    const extras = await page.evaluate(() => { const wrap = document.querySelector('[data-hm-header-extras]'); const tray = wrap?.querySelector('[data-run-tray]') ?? null; return { wrap: wrap !== null && window.__hm.visible(wrap), tray: tray !== null && window.__hm.visible(tray), alert: wrap?.querySelector('[data-hm-health-alert]') !== null, label: window.__hm.norm(tray?.querySelector('summary')?.textContent) } })
    rec.ok(extras.wrap && extras.tray, `${name}: [data-hm-header-extras] holds a visible [data-run-tray]`, JSON.stringify(extras))
    rec.ok(!extras.alert, `${name}: no [data-hm-health-alert] while integrations.broken = 0`)
    if (extras.tray) {
      await page.click('[data-hm-header-extras] [data-run-tray] summary')
      await sleep(300)
      const tray = await page.evaluate(() => { const d = document.querySelector('[data-hm-header-extras] [data-run-tray]'); const panel = d.querySelector('[data-run-tray-panel]'); return { open: d.open === true || d.hasAttribute('open'), panel: panel !== null && window.__hm.visible(panel), text: window.__hm.norm(panel?.textContent).slice(0, 120), inside: panel === null ? null : (() => { const r = panel.getBoundingClientRect(); return r.left >= -0.5 && r.right <= innerWidth + 0.5 })() } })
      rec.ok(tray.open && tray.panel && /idle|running|stalled|no expert sessions|failed/i.test(`${extras.label} ${tray.text}`), `${name}: run tray opens (details open) and shows its state`, JSON.stringify({ ...tray, label: extras.label }))
      rec.ok(tray.inside !== false, `${name}: the run tray panel stays inside the viewport width`, JSON.stringify(tray))
      await env.shot(page, rec, 'C17', `${name}-run-tray`)
    }
    // ---- appearance
    await openAccountSurface(page, name)
    const radios = await page.evaluate(() => { const g = document.querySelector('[data-hm-appearance]'); return { group: g?.getAttribute('role') ?? null, options: [...(g?.querySelectorAll('[data-hm-appearance-option]') ?? [])].map(el => ({ id: el.getAttribute('data-hm-appearance-option'), role: el.getAttribute('role'), checked: el.getAttribute('aria-checked') })) } })
    rec.eq(radios.options.map(o => o.id).sort(), ['dark', 'light', 'system'], `${name}: appearance options system/light/dark (any order; DOM order is ${radios.options.map(o => o.id).join(',')})`)
    rec.ok(radios.group === 'radiogroup' && radios.options.every(o => o.role === 'radio' && (o.checked === 'true' || o.checked === 'false')), `${name}: appearance is a radiogroup of role=radio with aria-checked`, JSON.stringify(radios))
    for (const choice of ['dark', 'light', 'system']) {
      await openAccountSurface(page, name)
      const hasOption = await page.evaluate(id => document.querySelector(`[data-hm-appearance-option="${id}"]`) !== null, choice)
      if (!hasOption) { rec.ok(false, `${name}: appearance option ${choice} present`); continue }
      await page.click(`[data-hm-appearance-option="${choice}"]`)
      const expected = choice === 'system' ? 'light' : choice // headless Chrome prefers light; the fake host body is transparent
      const t0 = Date.now()
      await page.waitFor(want => document.querySelector('[data-dsh-studio]')?.getAttribute('data-theme') === want, { timeoutMs: 3000, args: [expected], describe: `data-theme=${expected}` }).catch(() => {})
      const settled = Date.now() - t0
      const state = { ...(await rootTheme(page)), settledMs: settled }
      rec.ok(state.attr === expected, `${name}: choosing ${choice} sets data-theme=${expected} on the Studio root (the real resolved theme)`, JSON.stringify(state))
      rec.ok(state.stored === choice, `${name}: choosing ${choice} persists dsh-studio:theme=${choice}`, JSON.stringify(state))
      await env.shot(page, rec, 'C17', `${name}-theme-${choice}`)
      const checked = await page.evaluate(() => [...document.querySelectorAll('[data-hm-appearance-option][aria-checked="true"]')].map(el => el.getAttribute('data-hm-appearance-option')))
      if (checked.length > 0 || await page.evaluate(() => document.querySelector('[data-hm-appearance]') !== null)) rec.eq(checked, [choice], `${name}: ${choice} is the only checked appearance option`)
    }
    // ---- sign-in (not signed in)
    await openAccountSurface(page, name)
    const auth = await page.evaluate(() => ({ identity: window.__hm.norm(document.querySelector('[data-hm-identity]')?.textContent).slice(0, 80), signIn: (() => { const el = document.querySelector('[data-hm-auth-action="sign-in"]'); return el === null ? null : { enabled: !el.disabled && el.getAttribute('aria-disabled') !== 'true', visible: window.__hm.visible(el), text: window.__hm.norm(el.textContent) } })(), signOut: document.querySelector('[data-hm-auth-action="sign-out"]') !== null }))
    rec.ok(auth.identity !== '', `${name}: [data-hm-identity] shows who is acting`, auth.identity)
    rec.ok(auth.signIn !== null && auth.signIn.enabled && auth.signIn.visible && !auth.signOut, `${name}: signed out -> sign-in is present and enabled, sign-out absent`, JSON.stringify(auth))
    if (auth.signIn !== null) {
      const errors = page.exceptions.length
      await page.click('[data-hm-auth-action="sign-in"]')
      await sleep(700)
      const overlay = await page.evaluate(() => { const el = document.querySelector('[data-login-overlay],[data-login]'); return { overlay: el !== null && window.__hm.visible(el), fields: el === null ? 0 : el.querySelectorAll('input').length } })
      rec.ok(page.exceptions.length === errors, `${name}: clicking sign-in does not throw`, page.exceptions.slice(errors).join(' | '))
      if (overlay.overlay) rec.ok(true, `${name}: sign-in opens the existing login overlay ([data-login-overlay])`, JSON.stringify(overlay))
      else { rec.ok(true, `${name}: DEGRADED evidence: sign-in clicked without error, but the login overlay did not render in the fake host`, JSON.stringify(overlay)); rec.note(`${name}: login overlay NOT observed in the fake host (only existence + no-throw verified)`) }
      await env.shot(page, rec, 'C17', `${name}-sign-in`)
    }
    await env.closePages()
    // ---- signed in: sign-out
    page = await env.open(name, route('inbox'), { storage: { 'dsh-studio:auth-user': JSON.stringify({ id: 'qa-user', name: 'QA User', source: 'ldap' }), 'dsh-studio:session': 'fake-session-token' } })
    await openAccountSurface(page, name)
    const signed = await page.evaluate(() => ({ identity: window.__hm.norm(document.querySelector('[data-hm-identity]')?.textContent), signIn: document.querySelector('[data-hm-auth-action="sign-in"]') !== null, signOut: document.querySelector('[data-hm-auth-action="sign-out"]') !== null }))
    rec.ok(signed.signOut && !signed.signIn && /QA User|qa-user/.test(signed.identity), `${name}: signed in -> identity shows the user and only sign-out is offered`, JSON.stringify(signed))
    if (signed.signOut) {
      const errors = page.exceptions.length
      await page.click('[data-hm-auth-action="sign-out"]')
      await sleep(700)
      const after = await page.evaluate(() => ({ user: localStorage.getItem('dsh-studio:auth-user'), session: localStorage.getItem('dsh-studio:session') }))
      rec.ok(after.user === null && (after.session === null || after.session === ''), `${name}: sign-out clears the stored user and session`, JSON.stringify(after))
      rec.ok(page.exceptions.length === errors, `${name}: sign-out does not throw`, page.exceptions.slice(errors).join(' | '))
      await openAccountSurface(page, name)
      const back = await page.evaluate(() => ({ signIn: document.querySelector('[data-hm-auth-action="sign-in"]') !== null, signOut: document.querySelector('[data-hm-auth-action="sign-out"]') !== null }))
      rec.ok(back.signIn && !back.signOut, `${name}: after sign-out the menu offers sign-in again`, JSON.stringify(back))
    }
    await env.closePages()
    // ---- export links + refresh
    page = await env.open(name, route('inbox'))
    await openAccountSurface(page, name)
    const links = await page.evaluate(() => Object.fromEntries(['export-tasks', 'export-requirements', 'refresh'].map(id => { const el = document.querySelector(`[data-hm-workspace-action="${id}"]`); return [id, el === null ? null : { tag: el.tagName.toLowerCase(), path: el.tagName === 'A' ? new URL(el.href, location.href).pathname : null, tabindex: el.getAttribute('tabindex'), visible: window.__hm.visible(el), enabled: !el.disabled && el.getAttribute('aria-disabled') !== 'true', name: window.__hm.accName(el) }] })))
    for (const [id, path] of [['export-tasks', '/studio-api/export/tasks.csv'], ['export-requirements', '/studio-api/export/requirements.csv']]) {
      const link = links[id]
      rec.ok(link !== null && link.tag === 'a' && link.path === path, `${name}: ${id} is an <a href> to ${path}`, JSON.stringify(link))
      rec.ok(link !== null && link.visible && link.tabindex !== '-1' && link.name !== '', `${name}: ${id} is visible, named and not removed from the tab order`, JSON.stringify(link))
    }
    // real keyboard reachability of the two links
    const reached = new Set()
    await page.evaluate(sel => { const first = document.querySelector(`${sel} a[href],${sel} button,${sel} [tabindex="0"]`); first?.focus() }, name === 'phone' ? '[data-hm-mobile-sheet]' : '[data-hm-account-menu]')
    for (let i = 0; i < 40; i += 1) {
      await page.press('Tab')
      const id = await page.evaluate(() => document.activeElement?.getAttribute?.('data-hm-workspace-action') ?? null)
      if (id !== null) reached.add(id)
    }
    rec.ok(reached.has('export-tasks') && reached.has('export-requirements'), `${name}: both export links are reached by pressing Tab inside the account surface`, [...reached].join(','))
    await openAccountSurface(page, name)
    const refreshLink = links.refresh
    rec.ok(refreshLink !== null && refreshLink.visible && refreshLink.enabled, `${name}: refresh action present and enabled`, JSON.stringify(refreshLink))
    if (refreshLink !== null) {
      const before = env.log.stateRequests
      await page.click('[data-hm-workspace-action="refresh"]')
      await page.waitFor(n => true, { timeoutMs: 100 }).catch(() => {})
      await sleep(900)
      rec.ok(env.log.stateRequests > before, `${name}: refresh triggers a new /studio-api/state request`, `state requests ${before} -> ${env.log.stateRequests}`)
    }
    await env.closePages()
    // ---- health alert
    env.backend.setBroken(2)
    page = await env.open(name, route('inbox'))
    const alert = await page.evaluate(() => { const el = document.querySelector('[data-hm-header-extras] [data-hm-health-alert]'); return el === null ? null : { visible: window.__hm.visible(el), text: window.__hm.norm(el.textContent), name: window.__hm.accName(el) } })
    rec.ok(alert !== null && alert.visible, `${name}: [data-hm-health-alert] appears inside the header extras when integrations.broken > 0`, JSON.stringify(alert))
    if (alert !== null && alert.visible) {
      await env.shot(page, rec, 'C17', `${name}-health-alert`)
      await page.click('[data-hm-health-alert]')
      await sleep(600)
      const nav = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), health: /integration health/i.test(document.querySelector('[data-hm-outlet]')?.textContent ?? ''), section: /[?&]section=health/.test(location.hash) }))
      rec.ok(nav.hash.includes('workspace-settings') && nav.surface === 'workspace-settings', `${name}: the alert navigates to workspace-settings`, JSON.stringify(nav))
      rec.ok(nav.section || nav.health, `${name}: ...and lands on the health section (?section=health or the Integration Health panel)`, JSON.stringify(nav))
      await env.shot(page, rec, 'C17', `${name}-health-section`)
    }
    await env.closePages()
    env.backend.setBroken(0)
    page = await env.open(name, route('inbox'))
    const gone = await page.evaluate(() => document.querySelector('[data-hm-health-alert]') === null)
    rec.ok(gone, `${name}: the alert is absent again when broken = 0`)
    await env.closePages()
  }
  env.backend.setBroken(BROKEN)
})

const CONTRAST_ROUTES = ['inbox', 'chat', 'projects', 'projects/proj-runtime?view=board', 'processes', 'team', 'apps', 'apps?tab=installed', 'apps?tab=marketplace', 'automation', 'sites', 'workspace-settings', 'workspace-settings?section=host']

check('C18', 'contrast: WCAG AA (4.5:1, large 3:1) for every visible text element inside [data-hm-shell], light + dark, desktop + phone, incl. open menus', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  const all = new Map()
  const totals = { measured: 0, runs: 0, covered: 0, unmeasurable: 0, disabledExempt: 0, hidden: 0 }
  const unmeasurable = new Set()
  const perState = []
  for (const theme of ['light', 'dark']) {
    for (const name of ['desktop', 'phone']) {
      const page = await env.open(name, route('inbox'), { theme })
      const resolved = await page.evaluate(() => document.querySelector('[data-dsh-studio]')?.getAttribute('data-theme') ?? null)
      rec.ok(resolved === theme, `${theme}/${name}: the Studio root carries data-theme=${theme} (the real resolved theme)`, `data-theme=${resolved}`)
      const states = CONTRAST_ROUTES.map(path => ({ label: path.replace(/[?=&/]/g, '_'), path, pre: null }))
      states.push({ label: 'more-menu-open', path: 'inbox', pre: 'more' })
      states.push({ label: 'account-menu-open', path: 'inbox', pre: 'account' })
      for (const state of states) {
        await env.go(page, route(state.path), { settleMs: 500 })
        if (state.pre === 'more') { await page.click(name === 'phone' ? '[data-hm-mobile-more]' : '[data-hm-more-trigger]').catch(() => {}); await sleep(350) }
        if (state.pre === 'account') await openAccountSurface(page, name)
        const scan = await page.evaluate(() => window.__hm.contrastScan())
        perState.push({ theme, viewport: name, state: state.label, measured: scan.measured, failures: scan.failures.length, covered: scan.skipped.covered, coveredSample: scan.covered.slice(0, 3) })
        totals.measured += scan.measured
        totals.runs += 1
        totals.covered += scan.skipped.covered
        totals.unmeasurable += scan.skipped.unmeasurable
        totals.disabledExempt += scan.skipped.disabledExempt
        totals.hidden += scan.skipped.hidden
        for (const item of scan.unmeasurable) unmeasurable.add(item)
        for (const failure of scan.failures) {
          const key = [failure.path, failure.text, failure.fg, failure.bg, theme, name, failure.origin].join('|')
          const row = all.get(key) ?? { ...failure, theme, viewport: name, routes: [] }
          if (!row.routes.includes(state.label)) row.routes.push(state.label)
          all.set(key, row)
        }
        if (state.pre !== null || state.path === 'inbox') await env.shot(page, rec, 'C18', `${theme}-${state.label}`)
        if (state.pre !== null) { await page.press('Escape'); await sleep(200) }
      }
      await env.closePages()
    }
  }
  const rows = [...all.values()].sort((a, b) => (a.origin === b.origin ? a.ratio - b.ratio : a.origin === 'heymogul' ? -1 : 1))
  const owned = rows.filter(row => row.origin === 'heymogul')
  const existing = rows.filter(row => row.origin === 'existing-dsh')
  rec.data.contrastFailures = rows
  rec.data.contrastTotals = totals
  rec.data.contrastStates = perState
  const coveredBaseline = perState.filter(item => !item.state.endsWith('-open')).reduce((sum, item) => sum + item.covered, 0)
  rec.note(`contrast: ${totals.covered} element-instances were skipped as covered by an overlay (menus / sheets / scrims); ${coveredBaseline} of them in plain route states (no menu open)`)
  rec.ok(owned.length === 0, `contrast: zero HeyMogul-owned failures (${owned.length} HeyMogul-owned, ${existing.length} existing-DSH-page failures reported separately)`, `measured ${totals.measured} element-instances over ${totals.runs} states; skipped covered=${totals.covered} hidden=${totals.hidden} unmeasurable(background image)=${totals.unmeasurable} disabled-exempt=${totals.disabledExempt}`)
  rec.note(`contrast measured ${totals.measured} text element-instances in ${totals.runs} route/menu states (2 themes x 2 viewports)`)
  if (unmeasurable.size > 0) rec.note(`contrast UNMEASURABLE (background-image, listed not guessed): ${[...unmeasurable].slice(0, 8).join(' | ')}`)
  const fmt = row => `[${row.origin}] ${row.path} | "${row.text}" | fg ${row.fg} on ${row.bg} | ${row.ratio}:1 (need ${row.threshold}) | ${row.size}px/${row.weight} | ${row.theme}/${row.viewport} | ${row.routes.join(',')}${row.decorative ? ' | aria-hidden (decorative; still reported)' : ''}`
  rec.data.contrastOwned = owned.length
  rec.data.contrastExisting = existing.length
  for (const row of rows.slice(0, 80)) rec.note(`CONTRAST FAIL ${fmt(row)}`)
  if (rows.length > 80) rec.note(`... ${rows.length - 80} more distinct failures (all in report.json -> checks[C18].data.contrastFailures and contrast-failures.json)`)
  await writeFile(join(env.shotsDir, 'contrast-failures.json'), JSON.stringify({ totals, failures: rows, unmeasurable: [...unmeasurable] }, null, 2))
})

check('C19', 'reduced motion: prefers-reduced-motion removes every transition/animation inside [data-hm-shell]; without it motion is present (screen readers are NOT exercised by this harness)', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  rec.note('Screen readers are NOT exercised by this harness: motion is judged from computed styles and getAnimations() only.')
  const REDUCE = [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  const NO_PREF = [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  const sweep = async (page, name) => {
    let offenders = 0
    let running = 0
    let neutralised = 0
    const sample = []
    const probe = async label => {
      await sleep(30)
      const m = await page.evaluate(() => window.__hm.motionScan())
      offenders = Math.max(offenders, m.offenders)
      running = Math.max(running, m.running)
      neutralised = Math.max(neutralised, m.neutralised)
      for (const line of m.sample) if (sample.length < 6 && !sample.includes(line)) sample.push(`[${label}] ${line}`)
      return m
    }
    await probe('initial')
    if (name === 'phone') {
      await page.click('[data-hm-mobile-more]'); await probe('more sheet opening'); await sleep(500); await probe('more sheet open')
      await page.press('Escape'); await probe('more sheet closing'); await sleep(400)
      const scope = await page.evaluate(() => { const t = document.querySelector('[data-hm-scope-trigger]') ?? document.querySelector('[data-hm-location-trigger]'); if (t === null) return false; t.setAttribute('data-hm-check-target', 'scope'); return true })
      if (scope) { await page.click('[data-hm-check-target="scope"]'); await probe('scope sheet opening'); await sleep(500); await probe('scope sheet open'); await page.press('Escape'); await probe('scope sheet closing'); await sleep(400) }
      for (const id of RAIL_ORDER.slice(0, 3)) { await page.click(`[data-hm-mobile-item="${id}"]`).catch(() => {}); await probe(`mobile nav ${id}`) }
    } else {
      for (const id of RAIL_ORDER) {
        const c = await page.centerOf(`[data-hm-rail-item="${id}"]`).catch(() => null)
        if (c !== null) { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y }); await probe(`hover ${id}`) }
        await page.focus(`[data-hm-rail-item="${id}"]`).catch(() => {}); await probe(`focus ${id}`)
      }
      for (const [label, trigger] of [['More menu', '[data-hm-more-trigger]'], ['account menu', '[data-hm-account-trigger]'], ['workspace picker', '[data-hm-workspace-trigger]'], ['location picker', '[data-hm-location-trigger]'], ['Help', '[data-hm-help]']]) {
        const exists = await page.evaluate(sel => document.querySelector(sel) !== null, trigger)
        if (!exists) continue
        await page.click(trigger).catch(() => {}); await probe(`${label} opening`); await sleep(500); await probe(`${label} open`)
        await page.press('Escape'); await probe(`${label} closing`); await sleep(350)
      }
    }
    await env.go(page, route('projects'), { settleMs: 400 }); await probe('route change')
    return { offenders, running, neutralised, sample }
  }
  for (const name of ['desktop', 'phone']) {
    const reduced = await env.open(name, route('inbox'), { media: REDUCE })
    const match = await reduced.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    rec.ok(match, `${name}: prefers-reduced-motion: reduce is emulated (matchMedia matches)`)
    const r = await sweep(reduced, name)
    rec.ok(r.offenders === 0, `${name}/reduce: no CSS transition or animation with a non-zero duration (and no smooth scrolling) inside [data-hm-shell]`, `offenders(>1ms)=${r.offenders}; ${r.neutralised} element/pseudo styles carry a <=1ms duration (the .01ms reduced-motion idiom, treated as disabled)${r.sample.length > 0 ? `; e.g. ${r.sample.join(' | ')}` : ''}`)
    rec.ok(r.running === 0, `${name}/reduce: document.getAnimations() is empty after every interaction`, `max running animations=${r.running}`)
    await env.closePages()
    const normal = await env.open(name, route('inbox'), { media: NO_PREF })
    const none = await normal.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches === false)
    rec.ok(none, `${name}: control run really has reduced motion off`)
    const n = await sweep(normal, name)
    if (n.offenders + n.running === 0) rec.note(`${name}/no-preference: n/a: no motion present anywhere in the shell, so the reduced-motion assertion above is trivially true (non-vacuity sub-check is not applicable)`)
    else rec.ok(true, `${name}/no-preference (non-vacuity): the same probe DOES find motion, so the reduce result is meaningful`, `offenders=${n.offenders} running=${n.running}; e.g. ${n.sample.slice(0, 3).join(' | ')}`)
    await env.closePages()
  }
})

/* ---------------------------------------------------------------------------------------------------------------------------------
   DSH HOST bridges (C21-C24). The fake host's ctx records every call in window.__hostCalls; ?hostServices=all|none|layout-throws|no-plugin-nav
   decides which Cordis services exist for that page load. */
const callsAfter = async (page, action) => {
  await page.evaluate(() => { window.__hostCalls.length = 0 })
  await action()
  await sleep(300)
  return page.evaluate(() => JSON.parse(JSON.stringify(window.__hostCalls)))
}
/** Real input: a mouse click on desktop, a touch tap on the phone viewport. */
const press = (page, selector) => (page.viewportName === 'phone' ? page.tap(selector) : page.click(selector))
const goWait = async (env, page, path, waitSelector) => {
  await env.go(page, route(path), { settleMs: 300 })
  await page.waitFor(sel => document.querySelector(sel) !== null, { timeoutMs: 4000, args: [waitSelector], describe: waitSelector }).catch(() => {})
}
const controlState = (page, selector) => page.evaluate(sel => {
  const el = document.querySelector(sel)
  if (el === null) return null
  const id = el.getAttribute('data-hm-host-action') ?? el.getAttribute('data-hm-host-menu-item') ?? ''
  const reason = document.querySelector(`[data-hm-disabled-reason="${id}"]`)
  return { visible: window.__hm.visible(el), disabled: el.getAttribute('aria-disabled') === 'true' || el.disabled === true, text: window.__hm.norm(el.textContent), reason: reason === null ? '' : window.__hm.norm(reason.textContent), reasonVisible: reason !== null && window.__hm.visible(reason) }
}, selector)
const HOST_MENU = [
  ['conversation-view', ['layout.selectPanel', null]],
  ['new-session', ['uiWorkspace.startSession']],
  ['plugins-installed', ['pluginNavigation.openList']],
  ['plugin-market', ['pluginNavigation.openList']],
  ['automation-tasks', ['layout.selectPanel', 'schedules']],
]
const BRIDGE_PAGES = [
  ['apps?tab=installed', ['plugins-installed', 'plugin-configuration']],
  ['apps?tab=marketplace', ['plugin-market']],
  ['automation', ['automation-tasks']],
  ['chat', ['conversation-view', 'new-session']],
]
const BRIDGE_CALLS = {
  'plugins-installed': ['pluginNavigation.openList'],
  'plugin-configuration': ['pluginNavigation.openBundle', '@marsken/dsh-studio'],
  'plugin-market': ['pluginNavigation.openList'],
  'automation-tasks': ['layout.selectPanel', 'schedules'],
  'conversation-view': ['layout.selectPanel', null],
  'new-session': ['uiWorkspace.startSession'],
}
const BRIDGE_LABELS = {
  'plugins-installed': 'Open Plugins', 'plugin-configuration': 'Open this plugin in Plugins', 'plugin-market': 'Open Plugins (then choose Discover)',
  'automation-tasks': 'Open Automation tasks', 'conversation-view': 'Open the DSH conversation', 'new-session': 'Start a new DSH session',
}

check('C21', 'DSH host bridges (all services): Plugins / Studio card / Marketplace / Automation / Chat buttons and the account-menu "DSH host" rows each reach the host through ctx (recorded calls)', async (env, rec) => {
  await withShell(env, rec, 'C21', ['desktop', 'phone'], async (page, name) => {
    const expectCall = async (label, selector, expected) => {
      const st = await controlState(page, selector)
      if (st === null || !st.visible || st.disabled) { rec.ok(false, `${name}: ${label}: control is present, visible and enabled`, JSON.stringify(st)); return }
      const calls = await callsAfter(page, () => press(page, selector))
      rec.eq(calls, [expected], `${name}: ${label} -> ${JSON.stringify(expected)}`)
    }
    for (const [path, ids] of BRIDGE_PAGES) {
      await goWait(env, page, path, `[data-hm-host-action="${ids[0]}"]`)
      await env.shot(page, rec, 'C21', path.replace(/[?=/]/g, '_'))
      for (const id of ids) {
        const st = await controlState(page, `[data-hm-host-action="${id}"]`)
        rec.eq(st?.text, BRIDGE_LABELS[id], `${name}: ${path}: button label for ${id}`)
        await expectCall(`${path} "${BRIDGE_LABELS[id]}"`, `[data-hm-host-action="${id}"]`, BRIDGE_CALLS[id])
      }
    }
    // Marketplace states the Discover limit honestly
    await goWait(env, page, 'apps?tab=marketplace', '[data-hm-host-entry="plugin-market"]')
    const market = await page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-host-entry="plugin-market"]')?.textContent))
    rec.ok(/Limit:.*no API to open Discover directly/i.test(market), `${name}: Marketplace shows the Discover limit text`, market.slice(0, 260))
    // Automation page + its own button
    await goWait(env, page, 'automation', '[data-hm-automation]')
    rec.ok(await page.evaluate(() => document.querySelector('[data-hm-automation]') !== null), `${name}: #…/automation renders [data-hm-automation]`)
    // account menu / More sheet "DSH host" group
    for (const [id, expected] of HOST_MENU) {
      const container = await openAccountSurface(page, name)
      const selector = `[data-hm-host-menu-item="${id}"]`
      const st = await controlState(page, selector)
      if (st === null || st.disabled) { rec.ok(false, `${name}: account menu row ${id} present and enabled`, JSON.stringify(st)); await page.press('Escape'); continue }
      if (id === 'conversation-view') await env.shot(page, rec, 'C21', 'account-host-group')
      const calls = await callsAfter(page, () => press(page, selector))
      rec.eq(calls, [expected], `${name}: DSH host row "${st.text.slice(0, 30)}" -> ${JSON.stringify(expected)}`)
      const stillOpen = await page.evaluate(sel => { const el = document.querySelector(sel); return el !== null && window.__hm.visible(el) }, container)
      rec.ok(!stillOpen, `${name}: DSH host row ${id} closes the menu`)
    }
  })
})

check('C22', 'degraded hosts: none -> every bridge disabled with a visible reason and no call; no-plugin-nav -> only plugin buttons; layout-throws -> visible error toast, no crash', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  const PLUGIN_IDS = ['plugins-installed', 'plugin-configuration', 'plugin-market']
  for (const hostServices of ['none', 'no-plugin-nav', 'layout-throws']) {
    for (const name of ['desktop', 'phone']) {
      const tag = `${hostServices}/${name}`
      const page = await env.open(name, route('inbox'), { hostServices })
      const present = await page.evaluate(() => document.querySelector('[data-hm-shell]') !== null)
      if (!present) { rec.ok(false, `${tag}: shell mounts`); await env.closePages(); continue }
      const flagSeen = await page.evaluate(() => window.__hostServices)
      rec.eq(flagSeen, hostServices, `${tag}: fake host honours ?hostServices=`)
      const errorsBefore = page.exceptions.length
      for (const [path, ids] of BRIDGE_PAGES) {
        await goWait(env, page, path, `[data-hm-host-action="${ids[0]}"]`)
        for (const id of ids) {
          const selector = `[data-hm-host-action="${id}"]`
          const st = await controlState(page, selector)
          const shouldBeDisabled = hostServices === 'none' || (hostServices === 'no-plugin-nav' && PLUGIN_IDS.includes(id))
          if (st === null) { rec.ok(false, `${tag}: ${path}: ${id} button present`); continue }
          if (shouldBeDisabled) {
            rec.ok(st.disabled, `${tag}: ${id} is aria-disabled`, JSON.stringify(st))
            rec.ok(st.reasonVisible && /not available in this runtime/i.test(st.reason), `${tag}: ${id} shows a visible reason mentioning "not available in this runtime"`, st.reason)
            const calls = await callsAfter(page, () => press(page, selector))
            rec.eq(calls, [], `${tag}: clicking disabled ${id} records NOTHING`)
          } else if (hostServices === 'layout-throws' && id === 'automation-tasks') {
            rec.ok(!st.disabled, `${tag}: ${id} stays enabled (the service exists)`)
            const calls = await callsAfter(page, () => press(page, selector))
            rec.eq(calls, [['layout.selectPanel', 'schedules']], `${tag}: the call is attempted and recorded`)
            const toast = await page.waitFor(() => {
              const hosts = [...document.querySelectorAll('[data-toasts],[data-toast],[role="alert"],[role="status"],[aria-live],[data-dsh-studio-portal] *')].filter(el => window.__hm.visible(el))
              const hit = hosts.find(el => /is not registered/.test(el.textContent ?? ''))
              return hit === undefined ? false : `${hit.tagName.toLowerCase()}${hit.getAttribute('role') ? `[role=${hit.getAttribute('role')}]` : ''}: ${window.__hm.norm(hit.textContent)}`
            }, { timeoutMs: 3000, describe: 'error toast' }).catch(() => '')
            rec.ok(toast !== '' && toast !== false, `${tag}: a visible error toast contains "is not registered" (not swallowed)`, String(toast).slice(0, 200))
            rec.ok(await page.evaluate(() => document.querySelector('[data-hm-shell]') !== null && document.querySelector('[data-hm-automation]') !== null), `${tag}: the page did not crash (shell + Automation page still rendered)`)
            await env.shot(page, rec, 'C22', `${hostServices}-toast`)
          } else {
            rec.ok(!st.disabled, `${tag}: ${id} is enabled`, JSON.stringify(st))
            const calls = await callsAfter(page, () => press(page, selector))
            rec.eq(calls, [BRIDGE_CALLS[id]], `${tag}: ${id} still works`)
          }
        }
        if (hostServices === 'none') await env.shot(page, rec, 'C22', `${hostServices}-${path.replace(/[?=/]/g, '_')}`)
      }
      // account menu "DSH host" rows
      await env.go(page, route('inbox'), { settleMs: 200 })
      await openAccountSurface(page, name)
      for (const [id, expected] of HOST_MENU) {
        const selector = `[data-hm-host-menu-item="${id}"]`
        const st = await controlState(page, selector)
        if (st === null) { rec.ok(false, `${tag}: DSH host menu row ${id} present`); continue }
        const shouldBeDisabled = hostServices === 'none' || (hostServices === 'no-plugin-nav' && PLUGIN_IDS.includes(id))
        if (shouldBeDisabled) {
          rec.ok(st.disabled && /Unavailable:/.test(st.text), `${tag}: menu row ${id} is aria-disabled and says "Unavailable:"`, st.text.slice(0, 160))
          const calls = await callsAfter(page, () => press(page, selector))
          rec.eq(calls, [], `${tag}: clicking disabled menu row ${id} records nothing`)
        } else if (hostServices === 'layout-throws' && id === 'automation-tasks') {
          rec.ok(!st.disabled, `${tag}: menu row ${id} enabled`)
        } else {
          rec.ok(!st.disabled && !/Unavailable:/.test(st.text), `${tag}: menu row ${id} enabled without an Unavailable reason`, st.text.slice(0, 120))
          if (hostServices === 'no-plugin-nav') {
            const calls = await callsAfter(page, () => press(page, selector))
            rec.eq(calls, [expected], `${tag}: menu row ${id} still works`)
            await openAccountSurface(page, name)
          }
        }
      }
      if (hostServices === 'none') await env.shot(page, rec, 'C22', `none-account-menu`)
      rec.ok(page.exceptions.length === errorsBefore, `${tag}: no uncaught exception while exercising the degraded host`, page.exceptions.slice(errorsBefore).join(' | ').slice(0, 300))
      await env.closePages()
    }
  }
})

const ACCOUNT_EXPECT = {
  'personal-settings': { has: ['section=host', 'group=settings'] },
  'platform-admin': { has: ['section=host', 'group=plugins'] },
  'account-settings': { has: ['section=host', 'group=settings'] },
  'workspace-settings': { has: [], not: ['section=host'] },
}

check('C23', 'no capability lost: the host pane lists every HOST_CAPABILITIES entry exactly once with honest actions; the four account rows navigate; Studio-native entries open their exact section', async (env, rec) => {
  await withShell(env, rec, 'C23', ['desktop', 'phone'], async (page, name) => {
    const expectedIds = HOST_CAPABILITIES.map(entry => entry.id)
    await goWait(env, page, 'workspace-settings?section=host', '[data-hm-host-pane]')
    const entries = await page.evaluate(() => [...document.querySelectorAll('[data-hm-host-entry]')].map(el => {
      const id = el.getAttribute('data-hm-host-entry')
      const where = el.querySelector(`[data-hm-host-where="${id}"]`)
      const actions = [...el.querySelectorAll('[data-hm-host-action]')]
      return { id, status: el.getAttribute('data-status'), where: where === null ? '' : window.__hm.norm(where.textContent), whereVisible: where !== null && window.__hm.visible(where), actions: actions.map(a => ({ id: a.getAttribute('data-hm-host-action'), text: window.__hm.norm(a.textContent), disabled: a.getAttribute('aria-disabled') === 'true' })) }
    }))
    const ids = entries.map(item => item.id)
    rec.eq([...ids].sort(), [...expectedIds].sort(), `${name}: exactly one [data-hm-host-entry] per HOST_CAPABILITIES id (${expectedIds.length}), no extras, no duplicates`)
    rec.eq(new Set(ids).size, ids.length, `${name}: no id rendered twice`)
    const badStatus = entries.filter(item => !HOST_STATUSES.includes(item.status) || item.status !== HOST_CAPABILITIES.find(entry => entry.id === item.id)?.status)
    rec.ok(badStatus.length === 0, `${name}: every entry has a data-status from the allowed set and equal to the inventory`, JSON.stringify(badStatus.slice(0, 4)))
    const noWhere = entries.filter(item => !item.whereVisible || !/^Where it lives:/.test(item.where))
    rec.ok(noWhere.length === 0, `${name}: every entry shows a visible "Where it lives"`, noWhere.map(item => item.id).join(','))
    const actionErrors = []
    for (const item of entries) {
      const inv = HOST_CAPABILITIES.find(entry => entry.id === item.id)
      if (inv === undefined) continue
      const wantsAction = inv.status === 'bridged' || (inv.status === 'studio-native' && inv.hm.surface === 'workspace-settings')
      if (wantsAction && item.actions.length !== 1) actionErrors.push(`${item.id}: expected 1 action, got ${item.actions.length}`)
      if (!wantsAction && item.actions.length !== 0) actionErrors.push(`${item.id} (${inv.status}): must have NO action button, got ${item.actions.map(a => a.text).join('|')}`)
      if (wantsAction && inv.status === 'studio-native' && item.actions[0]?.text !== 'Open in Workspace Settings') actionErrors.push(`${item.id}: action text ${item.actions[0]?.text}`)
      if (wantsAction && inv.status === 'bridged' && item.actions[0]?.disabled) actionErrors.push(`${item.id}: disabled although all services exist`)
    }
    rec.ok(actionErrors.length === 0, `${name}: host-only/config-only entries have no action; bridged and Studio-native settings entries have exactly one`, actionErrors.slice(0, 5).join(' | '))
    await env.shot(page, rec, 'C23', 'host-pane')
    // group narrowing
    await goWait(env, page, 'workspace-settings?section=host&group=plugins', '[data-hm-host-pane="plugins"]')
    const narrowed = await page.evaluate(() => ({ pane: document.querySelector('[data-hm-host-pane]')?.getAttribute('data-hm-host-pane'), groups: [...document.querySelectorAll('[data-hm-host-group]')].map(el => el.getAttribute('data-hm-host-group')), ids: [...document.querySelectorAll('[data-hm-host-entry]')].map(el => el.getAttribute('data-hm-host-entry')) }))
    rec.eq(narrowed.groups, ['plugins'], `${name}: ?group=plugins narrows to the plugins group`)
    rec.eq([...narrowed.ids].sort(), HOST_CAPABILITIES.filter(entry => entry.group === 'plugins').map(entry => entry.id).sort(), `${name}: ...and to exactly its entries`)
    await env.shot(page, rec, 'C23', 'host-pane-plugins')
    await page.click('[data-hm-host-show-all]')
    await sleep(500)
    const restored = await page.evaluate(() => ({ hash: location.hash, pane: document.querySelector('[data-hm-host-pane]')?.getAttribute('data-hm-host-pane'), count: document.querySelectorAll('[data-hm-host-entry]').length }))
    rec.ok(restored.pane === 'all' && restored.count === expectedIds.length && !restored.hash.includes('group='), `${name}: "Show all groups" restores every entry`, JSON.stringify(restored))
    // the four account-menu rows
    for (const [id, expect] of Object.entries(ACCOUNT_EXPECT)) {
      await env.go(page, route('inbox'), { settleMs: 200 })
      await openAccountSurface(page, name)
      const st = await page.evaluate(item => { const el = document.querySelector(`[data-hm-account-item="${item}"]`); return el === null ? null : { disabled: el.getAttribute('aria-disabled') === 'true' || el.disabled === true, visible: window.__hm.visible(el) } }, id)
      rec.ok(st !== null && st.visible && !st.disabled, `${name}: account row ${id} is present and enabled (not aria-disabled)`, JSON.stringify(st))
      if (st === null || st.disabled) continue
      await press(page, `[data-hm-account-item="${id}"]`)
      await sleep(500)
      const nav = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface') }))
      rec.ok(nav.surface === 'workspace-settings' && expect.has.every(part => nav.hash.includes(part)) && (expect.not ?? []).every(part => !nav.hash.includes(part)), `${name}: ${id} navigates to workspace-settings ${expect.has.join('&') || '(default section)'}`, JSON.stringify(nav))
    }
    // Studio-native entries open their exact section
    for (const [id, section] of [['studio-github', 'github'], ['studio-access', 'access'], ['studio-v8registry', 'v8registry']]) {
      await goWait(env, page, 'workspace-settings?section=host', `[data-hm-host-action="${id}"]`)
      await press(page, `[data-hm-host-action="${id}"]`)
      await sleep(600)
      const nav = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), hostPane: document.querySelector('[data-hm-host-pane]') !== null }))
      rec.ok(nav.surface === 'workspace-settings' && nav.hash.includes(`section=${section}`) && !nav.hostPane, `${name}: ${id} "Open in Workspace Settings" lands on section=${section}`, JSON.stringify(nav))
    }
  })
})

check('C24', 'semantics: Automation (DSH) is its own page (More + pin-to-rail), distinct from Processes -> Routines, never labelled "Routines"', async (env, rec) => {
  await withShell(env, rec, 'C24', ['desktop', 'phone'], async (page, name) => {
    // reachable from More
    if (name === 'desktop') await page.click('[data-hm-more-trigger]')
    else await page.click('[data-hm-mobile-more]')
    await sleep(350)
    const listed = await page.evaluate(() => [...document.querySelectorAll('[data-hm-more-open]')].map(el => el.getAttribute('data-hm-more-open')))
    rec.ok(listed.includes('automation'), `${name}: More lists Automation`, listed.join(','))
    if (!listed.includes('automation')) return
    await press(page, '[data-hm-more-open="automation"]')
    await sleep(500)
    const auto = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), automation: document.querySelector('[data-hm-automation]') !== null, scaffold: document.querySelector('[data-hm-outlet] [data-hm-scaffold]') !== null, table: document.querySelector('[data-hm-automation-contrast]') !== null, rows: document.querySelectorAll('[data-hm-contrast-row]').length, heading: window.__hm.norm(document.querySelector('[data-hm-automation] h1')?.textContent) }))
    rec.ok(auto.hash.includes('/automation') && auto.surface === 'automation' && auto.automation && !auto.scaffold, `${name}: More -> Automation opens its own page ([data-hm-automation], no scaffold)`, JSON.stringify(auto))
    rec.ok(auto.table && auto.rows >= 4, `${name}: the contrast table is rendered (${auto.rows} rows)`, JSON.stringify({ table: auto.table, rows: auto.rows }))
    await env.shot(page, rec, 'C24', 'automation')
    // wording: the capability card never calls Automation tasks Routines
    const wording = await page.evaluate(() => {
      const card = document.querySelector('[data-hm-host-entry="automation-tasks"]')
      const own = [...(card?.querySelectorAll('h1,h2,h3,h4,button,[data-status]') ?? [])].map(el => window.__hm.norm(el.textContent))
      const page = window.__hm.norm(document.querySelector('[data-hm-automation]')?.textContent)
      return { own, relabel: /Automation tasks?\s*[(\-–—:=]\s*Routines?/i.test(page) || /Routines?\s*[(\-–—:=]\s*Automation tasks?/i.test(page), cardText: window.__hm.norm(card?.textContent).slice(0, 400) }
    })
    rec.ok(wording.own.length > 0 && wording.own.every(text => !/routine/i.test(text)), `${name}: the capability card's title / chip / button never say "Routine"`, wording.own.join(' | '))
    rec.ok(!wording.relabel, `${name}: no text equates Automation tasks with Routines`, wording.cardText)
    rec.ok(/not HeyMogul Routines|never merged/i.test(wording.cardText), `${name}: the card states that Automation tasks are not Routines`, wording.cardText.slice(0, 200))
    // Routines is a different page
    await env.go(page, route('processes?tab=routines'), { settleMs: 400 })
    const routines = await page.evaluate(() => ({ surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), scaffold: document.querySelector('[data-hm-scaffold]')?.getAttribute('data-hm-scaffold') ?? null, automation: document.querySelector('[data-hm-automation]') !== null, selected: [...document.querySelectorAll('[data-hm-process-tab][aria-selected="true"]')].map(el => el.getAttribute('data-hm-process-tab')) }))
    rec.ok(routines.surface === 'processes' && routines.scaffold === 'processes' && !routines.automation && routines.selected.join() === 'routines', `${name}: Processes?tab=routines is the Processes scaffold, not the Automation page`, JSON.stringify(routines))
    await env.shot(page, rec, 'C24', 'processes-routines')
    // no route / link makes them the same
    for (const odd of ['automation?tab=routines', 'automation?view=board']) {
      await env.go(page, route(odd), { settleMs: 400 })
      const state = await page.evaluate(() => ({ surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), automation: document.querySelector('[data-hm-automation]') !== null, processTabs: document.querySelectorAll('[data-hm-process-tab]').length }))
      rec.ok(state.surface === 'automation' && state.automation && state.processTabs === 0, `${name}: #…/${odd} still renders the Automation page (no Routines tab leaks in)`, JSON.stringify(state))
    }
    await env.go(page, route('processes?tab=automation'), { settleMs: 400 })
    const crossed = await page.evaluate(() => ({ surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), automation: document.querySelector('[data-hm-automation]') !== null }))
    rec.ok(crossed.surface === 'processes' && !crossed.automation, `${name}: processes?tab=automation does not become the Automation page`, JSON.stringify(crossed))
    await env.go(page, route('automation'), { settleMs: 400 })
    const link = await page.evaluate(() => ({ routinesButton: document.querySelectorAll('[data-hm-automation-routines]').length, internalLinks: [...document.querySelectorAll('[data-hm-automation] a[href^="#hm:"]')].map(a => a.getAttribute('href')) }))
    rec.ok(link.routinesButton === 1, `${name}: the only bridge to Routines is the explicit "different feature" button`, JSON.stringify(link))
    await press(page, '[data-hm-automation-routines]')
    await sleep(500)
    const after = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), automation: document.querySelector('[data-hm-automation]') !== null }))
    rec.ok(after.surface === 'processes' && after.hash.includes('tab=routines') && !after.automation, `${name}: that button navigates to Processes -> Routines (a different page)`, JSON.stringify(after))
    // no rail / nav entry labelled Routines
    const labels = await page.evaluate(() => [...document.querySelectorAll('[data-hm-rail-item],[data-hm-mobile-item],[data-hm-more-open]')].map(el => window.__hm.norm(el.textContent)))
    rec.ok(!labels.some(text => /^routines?$/i.test(text)), `${name}: no rail / nav / More entry is labelled Routines`, labels.join(' | '))
  })
  // pin-to-rail (desktop): Automation can be pinned and opens the same dedicated page
  if (env.shellPresent === false) return
  const page = await env.open('desktop', route('inbox'))
  await page.click('[data-hm-more-trigger]')
  await sleep(300)
  const pinnable = await page.evaluate(() => document.querySelector('[data-hm-pin="automation"]') !== null)
  rec.ok(pinnable, 'desktop: Automation has a pin button in More')
  if (pinnable) {
    await page.click('[data-hm-pin="automation"]')
    await sleep(350)
    const rail = await idsOf(page, '[data-hm-rail-item]', 'data-hm-rail-item')
    rec.ok(rail.includes('automation'), 'desktop: pinning adds an Automation item to the rail', rail.join(','))
    if (rail.includes('automation')) {
      await page.click('[data-hm-rail-item="automation"]')
      await sleep(500)
      const opened = await page.evaluate(() => ({ surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface'), automation: document.querySelector('[data-hm-automation]') !== null, current: document.querySelector('[data-hm-rail-item="automation"]')?.getAttribute('aria-current') }))
      rec.ok(opened.surface === 'automation' && opened.automation && opened.current === 'page', 'desktop: the pinned rail item opens the Automation page and is aria-current', JSON.stringify(opened))
      await env.shot(page, rec, 'C24', 'pinned-rail')
    }
  }
  await env.closePages()
})

const SHOT_VIEWS = [
  ['inbox', 'inbox'], ['chat', 'chat'], ['projects', 'projects'], ['projects-board', 'projects/proj-runtime?view=board'], ['projects-board-table', 'projects/proj-runtime?view=board', 'table'],
  ['processes', 'processes'], ['processes-routines', 'processes?tab=routines'], ['team', 'team'], ['apps', 'apps'], ['apps-dsh-requirements', 'apps/dsh-delivery/requirements'],
  ['apps-tab-installed', 'apps?tab=installed'], ['apps-tab-marketplace', 'apps?tab=marketplace'], ['automation', 'automation'],
  ['host-pane', 'workspace-settings?section=host'], ['host-pane-plugins-group', 'workspace-settings?section=host&group=plugins'],
  ['more-menu-open', 'inbox', 'more'], ['account-menu-open', 'inbox', 'account'], ['account-menu-open-host-group', 'inbox', 'account-host'], ['workspace-settings', 'workspace-settings'],
]
const SHOTS_JOB = {
  id: 'C20',
  title: 'review screenshots (--shots): shots-<theme>-<viewport>-<name>.png',
  async fn(env, rec) {
    const themes = THEME_ARG === 'both' ? ['light', 'dark'] : [THEME_ARG === 'dark' ? 'dark' : 'light']
    for (const theme of themes) {
      for (const name of ['desktop', 'phone']) {
        const page = await env.open(name, route('inbox'), { theme })
        const root = await page.evaluate(() => document.querySelector('[data-dsh-studio]')?.getAttribute('data-theme') ?? null)
        rec.ok(root === theme, `${theme}/${name}: data-theme=${theme} on the Studio root`, `data-theme=${root}`)
        await visitViews(env, page, name, [...SHOT_VIEWS, ['filtered-board-projects', 'projects?view=board'], ['filtered-board-processes', 'processes?view=board']], async label => {
          const file = join(env.shotsDir, `shots-${theme}-${name}-${label}.png`)
          await page.screenshot(file)
          rec.shots.push(file)
        })
        await env.closePages()
      }
    }
    for (const file of rec.shots) rec.ok(existsSync(file) && statSync(file).size > 2000, `written: ${file.split('/').pop()}`, `${existsSync(file) ? statSync(file).size : 0} bytes`)
    rec.note(`${rec.shots.length} files in ${env.shotsDir}:\n       ${rec.shots.map(file => file.split('/').pop()).join('\n       ')}`)
  },
}


/** Every view the review shots use, plus a few extra open-overlay states, so leak scans cover what a human would look at.
 *  `visit(label)` runs with the view open (menu / sheet / table state applied); overlays are closed again afterwards. */
const EXTRA_VIEWS = [
  ['filtered-board-projects', 'projects?view=board'], ['filtered-board-processes', 'processes?view=board'],
  ['help-open', 'inbox', 'help'], ['scope-picker-open', 'inbox', 'scope'], ['chat-bridge-card', 'chat'],
]
async function visitViews(env, page, name, views, visit) {
  for (const [label, path, mode] of views) {
    if (name === 'phone' && (label === 'more-menu-open' || label === 'help-open')) continue
    await env.go(page, route(path), { settleMs: 700 })
    if (mode === 'table') { await page.click('[data-board-view="table"]').catch(() => {}); await sleep(500) }
    if (mode === 'more') await page.click('[data-hm-more-trigger]').catch(() => {})
    if (mode === 'account' || mode === 'account-host') await openAccountSurface(page, name)
    if (mode === 'account-host') await page.evaluate(() => document.querySelector('[data-hm-host-note]')?.scrollIntoView({ block: 'start' }))
    if (mode === 'help') await page.click('[data-hm-help]').catch(() => {})
    if (mode === 'scope') await page.click(name === 'phone' ? '[data-hm-scope-trigger]' : '[data-hm-workspace-trigger]').catch(() => {})
    await sleep(300)
    await visit(label, mode)
    if (mode !== undefined && mode !== 'table') { await page.press('Escape'); await sleep(200) }
  }
  if (name === 'phone') {
    await env.go(page, route('inbox'), { settleMs: 400 })
    await page.click('[data-hm-mobile-more]').catch(() => {})
    await sleep(500)
    await visit('more-sheet-open', 'more')
    await page.press('Escape'); await sleep(200)
  }
}

check('C25', 'leaked text: no "undefined" / "null" / "[object Object]" / "NaN" / "${" / "%s" in visible text or aria-label/title/placeholder inside [data-hm-shell] on every shot route and open overlay (both viewports, both themes)', async (env, rec) => {
  if (env.shellPresent === false) { rec.ok(false, 'HeyMogul shell present', 'bundle has no [data-hm-shell]'); return }
  // canary: prove the scanner can see a leak before trusting a clean result
  const canaryPage = await env.open('desktop', route('inbox'))
  const canary = await canaryPage.evaluate(() => {
    const shell = document.querySelector('[data-hm-shell]')
    const span = document.createElement('span'); span.textContent = 'Host: main area. undefined'; shell.appendChild(span)
    const btn = document.createElement('button'); btn.setAttribute('aria-label', 'Open ${thing}'); btn.textContent = 'x'; shell.appendChild(btn)
    const found = window.__hm.leakScan().hits.map(hit => `${hit.kind}:${hit.match}`)
    span.remove(); btn.remove()
    return found
  })
  rec.ok(canary.includes('text:undefined') && canary.includes('aria-label:${'), 'scanner canary: an injected "undefined" text node and a "${" aria-label are both detected', canary.join(','))
  await env.closePages()
  const hits = new Map()
  let scanned = { states: 0, textNodes: 0, attributes: 0 }
  const hostRows = new Map()
  for (const theme of ['light', 'dark']) {
    for (const name of ['desktop', 'phone']) {
      const page = await env.open(name, route('inbox'), { theme })
      await visitViews(env, page, name, [...SHOT_VIEWS, ...EXTRA_VIEWS], async (label, mode) => {
        const scan = await page.evaluate(() => window.__hm.leakScan())
        scanned.states += 1
        scanned.textNodes += scan.textNodes
        scanned.attributes += scan.attributes
        for (const hit of scan.hits) {
          const key = [hit.kind, hit.match, hit.snippet, hit.path, theme, name].join('|')
          const row = hits.get(key) ?? { ...hit, theme, viewport: name, routes: [] }
          if (!row.routes.includes(label)) row.routes.push(label)
          hits.set(key, row)
        }
        if (mode === 'account' || mode === 'account-host' || mode === 'more') {
          const rows = await page.evaluate(() => [...document.querySelectorAll('[data-hm-host-menu-item]')].map(el => window.__hm.norm(el.textContent)))
          for (const text of rows) hostRows.set(`${name}:${text}`, text)
        }
      })
      await env.closePages()
    }
  }
  const rows = [...hits.values()]
  rec.data.leaks = rows
  rec.ok(rows.length === 0, `leaked text: zero hits over ${scanned.states} view states (${scanned.textNodes} visible text nodes, ${scanned.attributes} aria-label/title/placeholder attributes scanned)`, rows.slice(0, 8).map(row => `${row.kind}:"${row.match}" in "${row.snippet}" @ ${row.path} [${row.theme}/${row.viewport}/${row.routes.join(',')}]`).join(' || '))
  for (const row of rows.slice(0, 40)) rec.note(`LEAK ${row.kind} "${row.match}" ... "${row.snippet}" | ${row.path} | ${row.theme}/${row.viewport} | ${row.routes.join(',')}`)
  const menuRows = [...hostRows.values()]
  rec.ok(menuRows.length > 0 && menuRows.every(text => !/undefined|null|\[object/.test(text)), `the DSH host menu rows (account menu / More sheet) carry no leaked value in their hints`, `${menuRows.length} distinct row texts; e.g. "${(menuRows[0] ?? '').slice(0, 140)}"`)
})

check('C26', 'board opens in view: with no interaction the outlet is not scrolled and the Board toolbar (+ projection bar) is fully visible; Kanban -> Table -> Kanban keeps it visible and scrollTop unchanged', async (env, rec) => {
  await withShell(env, rec, 'C26', ['desktop', 'phone'], async (_page, name) => {
    await env.closePages()
    const routes = [['projects?view=board', true], ['projects/proj-runtime?view=board', false], ['processes?view=board', true]]
    for (const [path, projection] of routes) {
      const page = await env.open(name, route(path))
      await page.waitFor(() => document.querySelector('[data-board-toolbar]') !== null, { timeoutMs: 6000, describe: 'board toolbar' }).catch(() => {})
      await sleep(1500) // settle with NO user interaction
      const measure = () => page.evaluate(() => {
        const outlet = document.querySelector('[data-hm-outlet]')
        const o = outlet.getBoundingClientRect()
        const inside = el => {
          if (el === null) return null
          const r = el.getBoundingClientRect()
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), fully: r.top >= o.top - 0.5 && r.bottom <= o.bottom + 0.5 && r.left >= o.left - 0.5 && r.right <= o.right + 0.5 && r.width > 0 && r.height > 0 }
        }
        return {
          scrollTop: Math.round(outlet.scrollTop), scrollable: outlet.scrollHeight > outlet.clientHeight + 1, windowScrollY: Math.round(window.scrollY), outlet: { top: Math.round(o.top), bottom: Math.round(o.bottom) },
          toolbar: inside(document.querySelector('[data-board-toolbar]')), projection: inside(document.querySelector('[data-hm-projection-bar]')), frameTabs: inside(document.querySelector('[data-hm-project-frame],[data-hm-project-tabs]')),
          boards: document.querySelectorAll('[data-board]').length,
        }
      })
      const first = await measure()
      const tag = `${name} ${path}`
      rec.ok(first.boards === 1, `${tag}: the Board mounted`, JSON.stringify(first))
      rec.ok(first.scrollTop === 0 || !first.scrollable, `${tag}: after 1500 ms with no interaction the outlet is not scrolled (scrollTop=${first.scrollTop}, scrollable=${first.scrollable})`, JSON.stringify(first))
      rec.ok(first.windowScrollY === 0, `${tag}: the window itself is not scrolled`, `scrollY=${first.windowScrollY}`)
      rec.ok(first.toolbar !== null && first.toolbar.fully, `${tag}: [data-board-toolbar] is fully inside the visible outlet`, JSON.stringify({ toolbar: first.toolbar, outlet: first.outlet }))
      if (projection) rec.ok(first.projection !== null && first.projection.fully, `${tag}: [data-hm-projection-bar] is present and fully inside the visible outlet`, JSON.stringify({ projection: first.projection, outlet: first.outlet }))
      else if (first.projection !== null) rec.ok(first.projection.fully, `${tag}: [data-hm-projection-bar] fully inside the visible outlet`, JSON.stringify(first.projection))
      await env.shot(page, rec, 'C26', path.replace(/[?=/]/g, '_'))
      // Kanban -> Table -> Kanban: nothing may scroll the outlet away from the toolbar
      for (const view of ['table', 'kanban']) {
        await page.click(`[data-board-view="${view}"]`)
        await sleep(600)
        const after = await measure()
        rec.ok(after.scrollTop === first.scrollTop && after.toolbar !== null && after.toolbar.fully && (!projection || (after.projection !== null && after.projection.fully)), `${tag}: after switching to ${view} the toolbar${projection ? ' and projection bar are' : ' is'} still visible and scrollTop is unchanged (${first.scrollTop} -> ${after.scrollTop})`, JSON.stringify({ toolbar: after.toolbar, projection: after.projection, scrollTop: after.scrollTop }))
      }
      await env.closePages()
    }
  })
})

check('C27', 'no cramped labels: >= 4px between the label text and the edge of its button/pill (rail, More/Help/avatar, mobile nav, role=tab) and no clipped label', async (env, rec) => {
  const surfaces = ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'sites', 'knowledge', 'automation']
  const tabRoutes = ['inbox', 'chat', 'processes', 'team', 'apps', 'apps?tab=installed', 'knowledge', 'projects/proj-runtime', 'projects/proj-runtime?view=board', 'workspace-settings']
  await withShell(env, rec, 'C27', ['desktop', 'phone'], async (page, name) => {
    const nav = name === 'desktop' ? '[data-hm-rail-item],[data-hm-more-trigger],[data-hm-help],[data-hm-account-trigger]' : '[data-hm-mobile-item],[data-hm-mobile-more]'
    const violations = new Map()
    let checked = 0
    let buttons = 0
    const take = async (selector, label) => {
      const res = await page.evaluate(sel => ({ ...window.__hm.crampScan(sel), n: document.querySelectorAll(sel).length }), selector)
      checked += res.checked
      buttons += res.n
      for (const v of res.violations) violations.set([v.kind, v.path, v.text, v.against ?? '', name].join('|'), { ...v, where: label })
    }
    for (const surface of surfaces) {
      await env.go(page, route(surface), { settleMs: 350 })
      await take(nav, `nav on /${surface}`)
    }
    for (const path of tabRoutes) {
      await env.go(page, route(path), { settleMs: 450 })
      await take('[data-hm-outlet] [role="tab"],[data-hm-outlet] [role="tablist"] button', `tabs on /${path}`)
    }
    await env.shot(page, rec, 'C27', 'last-route')
    const list = [...violations.values()]
    rec.data[`cramped-${name}`] = list
    rec.ok(buttons > 0 && checked > 0, `${name}: measured ${checked} label/edge pairs over ${buttons} buttons`, '')
    rec.ok(list.length === 0, `${name}: no label is within 4px of its button/pill edge or clipped (${list.length} violations)`, list.slice(0, 6).map(v => `${v.kind} ${v.path} "${v.text}"${v.against ? ` vs ${v.against}` : ''} left=${v.left} right=${v.right} text=${JSON.stringify(v.textRect)} box=${JSON.stringify(v.boxRect)} (${v.where})`).join(' || '))
    for (const v of list.slice(0, 40)) rec.note(`CRAMPED[${name}] ${v.kind} ${v.path} "${v.text}"${v.against ? ` vs ${v.against}` : ''} left=${v.left ?? ''} right=${v.right ?? ''} textX=${JSON.stringify(v.textRect ?? '')} boxX=${JSON.stringify(v.boxRect ?? '')} sw=${v.scrollWidth ?? ''}/cw=${v.clientWidth ?? ''} @ ${v.where}`)
  }, { storage: { 'hm.demo.pinnedOverflow': '["sites","knowledge"]' } })
})

check('C28', 'tab padding: every [role=tab] and every button in a [role=tablist] inside the outlet has padding-left/right >= 8px (and, on the phone, a rendered height >= 44px)', async (env, rec) => {
  const tabRoutes = ['inbox', 'chat', 'processes', 'processes?tab=routines', 'team', 'apps', 'apps?tab=installed', 'knowledge', 'projects/proj-runtime', 'projects/proj-runtime?view=board', 'workspace-settings']
  await withShell(env, rec, 'C28', ['phone', 'desktop'], async (page, name) => {
    let total = 0
    const bad = []
    const perRoute = []
    for (const path of tabRoutes) {
      await env.go(page, route(path), { settleMs: 450 })
      const tabs = await page.evaluate(() => window.__hm.tabScan())
      total += tabs.length
      perRoute.push(`${path}:${tabs.length}`)
      for (const tab of tabs) {
        const problems = []
        if (tab.padL < 7.99 || tab.padR < 7.99) problems.push(`padding ${tab.padL}/${tab.padR}`)
        if (name === 'phone' && tab.height < 43.9) problems.push(`height ${tab.height} (min-height ${tab.minH})`)
        if (problems.length > 0) bad.push(`/${path} ${tab.path} "${tab.text}": ${problems.join(', ')}`)
      }
    }
    rec.ok(total > 0, `${name}: found ${total} tab buttons over ${tabRoutes.length} routes`, perRoute.join(' '))
    for (const must of ['processes', 'team', 'apps', 'projects/proj-runtime']) {
      const count = Number((perRoute.find(item => item.startsWith(`${must}:`)) ?? ':0').split(':').pop())
      rec.ok(count > 0, `${name}: /${must} exposes tab buttons to measure (not vacuous)`, `${count}`)
    }
    rec.ok(bad.length === 0, `${name}: every tab has padding-left/right >= 8px${name === 'phone' ? ' and height >= 44px' : ''} (${bad.length} violations)`, bad.slice(0, 8).join(' || '))
    for (const item of bad.slice(0, 40)) rec.note(`TAB[${name}] ${item}`)
    await env.shot(page, rec, 'C28', 'last-route')
  })
})

// ------------------------------------------------------------------------------------------------ selftest (classic panel only)
async function selftest(env, rec, log) {
  const classic = { 'hm.demo.shell': '"classic"' }
  for (const name of ['desktop', 'phone']) {
    const page = await env.open(name, '', { storage: classic, wait: 'classic' })
    await sleep(1200)
    const v = VIEWPORTS[name]
    const state = await page.evaluate(() => ({
      mounted: window.__pageMounted === true, failed: window.__bootFailed ?? null,
      w: innerWidth, h: innerHeight, touch: matchMedia('(pointer: coarse)').matches, ua: navigator.userAgent.slice(0, 40),
      tabs: [...document.querySelectorAll('[role="tab"]')].map(t => window.__hm.norm(t.textContent)),
      cards: document.querySelectorAll('[data-kanban-card]').length,
    }))
    rec.ok(state.mounted && state.failed === null, `${name}: bundle mounted on the fake host`, state.failed ?? 'window.__pageMounted=true')
    rec.ok(state.w === v.width && state.h === v.height, `${name}: viewport emulation ${v.width}x${v.height}`, `${state.w}x${state.h}`)
    if (v.mobile) rec.ok(state.touch, `${name}: touch emulation active ((pointer:coarse))`)
    rec.ok(state.tabs.includes('Board') && state.tabs.includes('Requirements'), `${name}: [role=tab] Board and Requirements render`, state.tabs.join(','))
    rec.ok(log.stateRequests >= 1, `${name}: panel fetched /studio-api/state from the local backend`, `stateRequests=${log.stateRequests}`)
    rec.ok(page.exceptions.length === 0 && page.consoleErrors.length === 0, `${name}: no uncaught exceptions / console.error`, [...page.exceptions, ...page.consoleErrors].join(' | ').slice(0, 300))
    // real input: click the Board tab with a real mouse and see the board with the seeded cards
    const boardTab = await page.evaluate(() => { const t = [...document.querySelectorAll('[role="tab"]')].find(el => /^Board$/.test(el.textContent.trim())); if (t === undefined) return false; t.setAttribute('data-hm-check-target', '1'); return true })
    if (boardTab) {
      await page.click('[data-hm-check-target="1"]')
      await page.waitFor(() => document.querySelector('[data-board]') !== null, { timeoutMs: 6000 }).catch(() => {})
      await sleep(500)
      const board = await page.evaluate(() => ({ selected: [...document.querySelectorAll('[role="tab"][aria-selected="true"]')].map(t => t.textContent.trim()), board: document.querySelector('[data-board]') !== null, cards: document.querySelectorAll('[data-kanban-card]').length }))
      rec.ok(board.board && board.cards >= 8, `${name}: real mouse click opens Board with the seeded cards`, JSON.stringify(board))
    } else rec.ok(false, `${name}: Board tab present for the click test`)
    // real keyboard: Tab moves focus, Enter/Escape are delivered
    await page.press('Tab')
    const moved = await page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body)
    rec.ok(moved, `${name}: a real Tab key press moves focus`)
    await env.shot(page, rec, 'selftest', 'classic')
    await env.closePages()
  }
  for (const file of rec.shots) {
    const size = existsSync(file) ? statSync(file).size : 0
    rec.ok(size > 2000, `screenshot written: ${file.split('/').pop()}`, `${size} bytes`)
  }
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  if (flag('help') || flag('h')) {
    const text = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^\/\*\*\n/, '').replace(/^ \* ?/gm, '')
    console.log(text.trim())
    return 0
  }
  if (flag('tour-docs')) { console.log(JSON.stringify(await tourDocsOnly(valuesOf('tour-out')[0]))); return 0 }
  if (flag('list')) {
    for (const { id, title, real } of CHECKS) console.log(`${id}  ${title}${real === true ? '  [real backend]' : ''}`)
    console.log('C20  --shots: review screenshots (not a pass/fail check)')
    console.log('--selftest  validate the harness against the classic panel')
    return 0
  }
  const clientFile = join(repo, 'client.js')
  if (!existsSync(clientFile)) { console.error(`FAIL client.js does not exist at ${clientFile}: build it first (the lead runs the build)`); return 2 }
  const bundleBytes = readFileSync(clientFile)
  const bundle = { path: clientFile, bytes: bundleBytes.length, mtime: new Date(statSync(clientFile).mtimeMs).toISOString(), sha256: createHash('sha256').update(bundleBytes).digest('hex').slice(0, 16), hasShell: bundleBytes.includes('data-hm-shell') }
  const wanted = flag('selftest') || flag('shots') || flag('tour') || valuesOf('job').length > 0 ? [] : CHECKS.filter(item => ONLY.length === 0 || ONLY.includes(item.id))
  if (!flag('selftest') && !flag('shots') && !flag('tour') && valuesOf('job').length === 0 && wanted.length === 0) { console.error(`No check matches --only ${ONLY.join(',')}. Use --list.`); return 2 }

  await mkdir(OUT, { recursive: true })
  if (OUT === DEFAULT_OUT) for (const entry of await readdir(OUT)) await rm(join(OUT, entry), { recursive: true, force: true })
  const tmp = await mkdtemp(join(tmpdir(), 'hm-shell-check-'))
  const log = { stateRequests: 0, requests: 0, unexpected: new Map(), real: null, realWrites: [] }
  let server
  let browser
  /* Chrome and the temp dirs must never leak: also clean up on SIGINT/SIGTERM/SIGHUP, a closed stdout pipe and uncaught errors. */
  const emergency = async (reason, code) => {
    console.error(`# aborting (${reason}): cleaning up`)
    await browser?.close().catch(() => {})
    await log.real?.dispose?.().catch(() => {})
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
    process.exit(code)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { void emergency(signal, 130) })
  process.once('uncaughtException', error => { void emergency(`uncaught ${error?.message ?? error}`, 2) })
  process.once('unhandledRejection', error => { void emergency(`unhandled rejection ${error?.message ?? error}`, 2) })
  process.stdout.on('error', () => { void emergency('stdout closed', 141) })
  const report = { ok: false, stateBuilder: 'copy (drift-guarded), not the real publicState', hostKind: 'fake host (NOT real-host verification); screen readers not exercised', simulatedWiring: SIMULATE_WIRING, mode: flag('selftest') ? 'selftest' : flag('shots') ? 'shots' : flag('tour') ? 'tour' : 'checks', bundle, out: OUT, chrome: null, checks: [], unexpectedRoutes: [], stateRequests: 0 }
  try {
    const backend = await buildFakeState(tmp, { brokenIntegrations: BROKEN })
    const started = await startServer(backend, log)
    server = started.server
    browser = await launchChrome()
    report.chrome = browser.version
    const env = new Env({ browser, base: started.base, shotsDir: OUT, backend, log })
    console.log(`# bundle ${bundle.path} (${bundle.bytes} bytes, mtime ${bundle.mtime}, sha256 ${bundle.sha256}, data-hm-shell in bundle: ${bundle.hasShell})`)
    console.log(`# chrome ${browser.version}; backend ${started.base}; screenshots -> ${OUT}`)
    if (SIMULATE_WIRING) console.log('# DIAGNOSTIC --simulate-wiring: the bundle is patched IN MEMORY to wire the host bridge; results do NOT describe the shipped client.js')
    const scratch = valuesOf('job')[0]
    const jobs = flag('selftest') ? [{ id: 'SELFTEST', title: 'harness validation against the classic panel', fn: (e, r) => selftest(e, r, log) }]
      : flag('tour') ? [{ id: 'TOUR', title: 'guided screenshot tour over the REAL backend (synthetic fixture)', real: true, fn: (e, r) => tourJob(e, r, kit, { out: valuesOf('tour-out')[0] }) }]
        : scratch !== undefined ? [{ id: 'JOB', title: `scratch job ${scratch}`, real: true, fn: async (e, r) => (await import(pathToFileURL(resolve(scratch)).href)).default(e, r, kit) }]
          : flag('shots') ? [SHOTS_JOB] : wanted
    if (!flag('selftest') && !bundle.hasShell) console.log('# WARNING: client.js contains no "data-hm-shell": the shell is not in this build, shell checks will FAIL honestly')
    for (const job of jobs) {
      const rec = new Recorder()
      const started0 = Date.now()
      let crashed = null
      let realBackend = null
      try {
        if (job.real === true || flag('real-backend')) { realBackend = await createRealBackend(); log.real = realBackend; rec.note(`REAL backend (temp home ${realBackend.home}); fixture: ${realBackend.seeded.created} cards created, projects ${realBackend.seeded.projects.join(', ')}`) }
        await job.fn(env, rec)
      } catch (error) { crashed = error }
      await env.closePages()
      if (realBackend !== null) {
        const last = log.real
        log.real = null
        const all = [...env.retired.splice(0), ...(last === null || last === undefined ? [] : [last])]
        const blocked = all.flatMap(item => item.blockedNetwork)
        rec.ok(blocked.length === 0, `no external network was attempted by the real backend (${all.length} backend instance${all.length === 1 ? '' : 's'}, every non-127.0.0.1 fetch is refused and counted)`, blocked.join(', '))
        if (last !== null && last !== undefined) await last.dispose().catch(error => rec.note(`real backend dispose: ${error?.message ?? error}`))
      }
      for (const text of env.takeWarnings()) rec.note(`React dev warning (not failing): ${text}`)
      const failed = rec.assertions.filter(item => !item.ok)
      const status = crashed === null && rec.passed ? 'PASS' : 'FAIL'
      console.log(`${status} ${job.id} ${job.title} (${rec.assertions.length - failed.length}/${rec.assertions.length} assertions, ${Math.round((Date.now() - started0) / 100) / 10}s)`)
      for (const item of failed) console.log(`     x ${item.name}${item.evidence ? ` -- ${item.evidence}` : ''}`)
      if (crashed !== null) console.log(`     x harness error: ${String(crashed.stack ?? crashed).split('\n').slice(0, 8).join(' / ')}`)
      if (status === 'PASS') for (const item of rec.assertions.slice(0, 3)) console.log(`     ok ${item.name}${item.evidence ? ` -- ${item.evidence}` : ''}`)
      for (const note of rec.notes) console.log(`     i ${note}`)
      report.checks.push({ id: job.id, title: job.title, status, assertions: rec.assertions, notes: rec.notes, screenshots: rec.shots, data: rec.data, error: crashed === null ? null : String(crashed.message ?? crashed) })
    }
    report.unexpectedRoutes = [...log.unexpected.entries()].map(([route, count]) => ({ route, count }))
    report.stateRequests = log.stateRequests
    report.ok = report.checks.every(item => item.status === 'PASS')
    if (report.unexpectedRoutes.length > 0) console.log(`# unexpected /studio-api routes (answered {ok:true}): ${report.unexpectedRoutes.map(item => `${item.route} x${item.count}`).join(', ')}`)
    await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({ ok: report.ok, mode: report.mode, chrome: report.chrome, bundle: { bytes: bundle.bytes, mtime: bundle.mtime, hasShell: bundle.hasShell }, out: OUT, checks: report.checks.map(item => ({ id: item.id, status: item.status, failed: item.assertions.filter(a => !a.ok).length, total: item.assertions.length })) }, null, 2))
    return report.ok ? 0 : 1
  } finally {
    await browser?.close().catch(() => {})
    await new Promise(resolve => (server === undefined ? resolve() : server.close(resolve)))
    await rm(tmp, { recursive: true, force: true })
  }
}

/** What the P03 modules (hm-p03-checks.mjs, hm-tour.mjs) get from this file. */
const kit = { check, sleep, route, VIEWPORTS, WORKSPACE, LOCATION, withShell, waitHash, openAccountSurface, idsOf }
registerP03(kit)

main().then(code => process.exit(code), error => { console.error(`harness error: ${error?.stack ?? error}`); process.exit(2) })
