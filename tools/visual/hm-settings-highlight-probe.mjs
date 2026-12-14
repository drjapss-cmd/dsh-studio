#!/usr/bin/env node
/* Findings-only probe: which Studio Settings left-nav row looks "selected" while the DSH host pane is open (hover leftover vs wrong active state).
   Same fake host as hm-shell-check.mjs; local only; PNGs go to /tmp/hm-settings-probe/. */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { launchChrome } from '../lib/cdp.mjs'
import { buildFakeState } from './hm-fake-state.mjs'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = '/tmp/hm-settings-probe'
const html = readFileSync(join(repo, 'tools/visual/hm-shell-check.mjs'), 'utf8').match(/const HARNESS_HTML = `([\s\S]*?)`\n/)[1]
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const route = path => `#hm:/w/ws-heymogul/l/loc-qa-sandbox/${path}`

const measure = page => page.evaluate(() => {
  const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim()
  const outlet = document.querySelector('[data-hm-outlet]')
  const navs = [...outlet.querySelectorAll('nav')]
  const nav = navs.find(n => n.querySelectorAll('button').length >= 6) ?? navs[0]
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const g = canvas.getContext('2d', { willReadFrequently: true })
  const rgba = css => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = css; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 } }
  const over = (t, b) => { const a = t.a + b.a * (1 - t.a); return a === 0 ? { r: 0, g: 0, b: 0, a: 0 } : { r: (t.r * t.a + b.r * b.a * (1 - t.a)) / a, g: (t.g * t.a + b.g * b.a * (1 - t.a)) / a, b: (t.b * t.a + b.b * b.a * (1 - t.a)) / a, a } }
  const effective = el => { const layers = []; for (let n = el; n !== null; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); layers.push(c); if (c.a >= 0.999) break } let bg = { r: 255, g: 255, b: 255, a: 1 }; for (let i = layers.length - 1; i >= 0; i -= 1) bg = over(layers[i], bg); return bg }
  const lum = c => { const f = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100 }
  const hex = c => `#${[c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`
  const navBg = nav === undefined ? null : effective(nav)
  const rows = nav === undefined ? [] : [...nav.querySelectorAll('button')].map(el => {
    const r = el.getBoundingClientRect()
    const bg = effective(el)
    return {
      text: norm(el.textContent).slice(0, 34), y: Math.round(r.top), inViewport: r.bottom > 0 && r.top < innerHeight,
      ariaCurrent: el.getAttribute('aria-current'), ariaSelected: el.getAttribute('aria-selected'), dataOn: el.getAttribute('data-on'), dataState: el.getAttribute('data-state'), dataActive: el.getAttribute('data-active'), dataSection: el.getAttribute('data-section') ?? el.getAttribute('data-settings-nav'),
      bg: hex(bg), rawBg: getComputedStyle(el).backgroundColor, hover: el.matches(':hover'), contrastVsNav: navBg === null ? null : ratio(bg, navBg),
    }
  })
  const hovered = [...document.querySelectorAll(':hover')].map(el => `${el.tagName.toLowerCase()}${el.getAttribute('data-hm-outlet') !== null ? '[outlet]' : ''}:${norm(el.textContent).slice(0, 20)}`).slice(-4)
  const marked = rows.filter(row => row.ariaCurrent !== null || row.ariaSelected === 'true' || row.dataOn === '1' || row.dataState === 'active' || row.dataActive === 'true')
  return { navBg: navBg === null ? null : hex(navBg), navAttrs: nav === undefined ? null : [...nav.attributes].map(a => `${a.name}=${a.value}`).slice(0, 4), rows, hovered, marked: marked.map(row => row.text), hostPane: document.querySelector('[data-hm-host-pane]') !== null }
})
const show = (label, m) => {
  console.log(`\n### ${label}\nnav bg ${m.navBg}; host pane open: ${m.hostPane}; :hover chain (innermost last): ${m.hovered.join(' > ')}; rows marked selected by attribute: ${JSON.stringify(m.marked)}`)
  for (const row of m.rows) {
    const attrs = ['ariaCurrent', 'ariaSelected', 'dataOn', 'dataState', 'dataActive', 'dataSection'].filter(k => row[k] !== null && row[k] !== undefined).map(k => `${k}=${row[k]}`).join(' ')
    console.log(`  ${row.inViewport ? ' ' : '↓'} y=${String(row.y).padStart(4)} ${row.text.padEnd(34)} bg ${row.bg} (${row.rawBg}) vs nav ${row.contrastVsNav}:1 hover=${row.hover} ${attrs}`)
  }
}

const dir = await mkdtemp(join(tmpdir(), 'hm-settings-probe-'))
await mkdir(OUT, { recursive: true })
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
const openPage = async (theme, path) => {
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await page.addInitScript(() => { window.__mouseEvents = 0; addEventListener('mousemove', () => { window.__mouseEvents += 1 }, true) })
  await page.navigate(`${base}/blank`)
  await page.evaluate(t => { localStorage.clear(); localStorage.setItem('dsh-studio:theme', t) }, theme)
  await page.navigate(`${base}/?hostServices=all${route(path)}`)
  await page.waitFor(() => document.querySelector('[data-hm-outlet] nav') !== null, { timeoutMs: 8000 }).catch(() => {})
  await sleep(1500)
  return page
}
try {
  // ---- (0) dark, host pane, NO mouse dispatched at all
  let page = await openPage('dark', 'workspace-settings?section=host')
  let m = await measure(page)
  show(`0. dark ?section=host, NO mouse ever dispatched (mousemove events seen by the page: ${await page.evaluate(() => window.__mouseEvents)})`, m)
  await page.screenshot(join(OUT, '1-dark-host-no-mouse.png'))
  // ---- (1) mouse to (5,5)
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); await sleep(400)
  show('1. dark ?section=host after mouseMoved(5,5)', await measure(page))
  await page.close()

  // ---- (2) replay the shots flow's pointer: the last real mouse event before host-pane was the click on the Table toggle of the project Board
  page = await openPage('dark', 'inbox')
  await page.evaluate(h => { location.hash = h }, route('projects/proj-runtime?view=board')); await sleep(900)
  const toggle = await page.centerOf('[data-board-view="table"]')
  await page.click('[data-board-view="table"]'); await sleep(500)
  for (const p of ['processes', 'processes?tab=routines', 'team', 'apps', 'apps/dsh-delivery/requirements', 'apps?tab=installed', 'apps?tab=marketplace', 'automation']) { await page.evaluate(h => { location.hash = h }, route(p)); await sleep(500) }
  await page.evaluate(h => { location.hash = h }, route('workspace-settings?section=host')); await sleep(1000) // exactly like visitViews: settle 700 + 300, no mouse
  m = await measure(page)
  show(`2. dark ?section=host, pointer left at the Table toggle centre (${Math.round(toggle.x)},${Math.round(toggle.y)}) by the shots flow`, m)
  await page.screenshot(join(OUT, '2-dark-host-shots-flow-pointer.png'))
  const hostRow = m.rows.find(row => /host/i.test(row.text))
  console.log(`\nrow that looks selected in the shot: ${JSON.stringify(m.rows.filter(row => row.hover).map(row => row.text))}; 'DSH host' row: ${hostRow ? `${hostRow.text} y=${hostRow.y} inViewport=${hostRow.inViewport} marked=${m.marked.includes(hostRow.text)}` : 'not found in nav'}`)
  // scroll the host row into view and screenshot the nav region
  await page.evaluate(() => { const nav = [...document.querySelectorAll('[data-hm-outlet] nav')].find(n => n.querySelectorAll('button').length >= 6); const row = [...nav.querySelectorAll('button')].find(b => /host/i.test(b.textContent)); row?.scrollIntoView({ block: 'center' }) })
  await sleep(400)
  show('2b. same page after scrolling the DSH host row into view (pointer unchanged)', await measure(page))
  await page.screenshot(join(OUT, '3-dark-host-row-scrolled-into-view.png'))
  await page.close()

  // ---- (3) other sections and light theme, no mouse
  for (const [theme, section] of [['dark', 'github'], ['dark', 'domains'], ['light', 'host'], ['light', 'github']]) {
    page = await openPage(theme, `workspace-settings?section=${section}`)
    const r = await measure(page)
    show(`3. ${theme} ?section=${section}, no mouse`, r)
    if (theme === 'light' && section === 'host') await page.screenshot(join(OUT, '4-light-host-no-mouse.png'))
    await page.close()
  }
} finally {
  await browser.close().catch(() => {})
  await new Promise(resolve => server.close(resolve))
  await rm(dir, { recursive: true, force: true })
}
