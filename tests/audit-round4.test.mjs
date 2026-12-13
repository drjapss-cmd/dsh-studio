// Round-4 audit: /state size (history), attribution, public pages in dark mode.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { INTAKE_HTML, MINE_HTML, STATUS_HTML } from '../src/host/intake-pages.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('/state only sends the latest 12 history entries + the total; the full text goes through /task/parts', () => {
  const index = source('index.js')
  assert.match(index, /history: \(history \?\? \[\]\)\.slice\(-12\)/, 'Polling carries only the latest 12')
  assert.match(index, /historyTotal:/, 'The total is given separately (otherwise the drawer shows 12 out of 12)')
  const route = source('src/host/routes/tasks.js')
  assert.match(route, /history: task\.history \?\? \[\]/, '/task/parts must give the full history')
})

test('drawer: history loads the full text on demand, the title uses the total', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /const loadFullHistory = async/, 'There must be a load-all action')
  assert.match(drawer, /'data-history-load-all': ''/)
  assert.match(drawer, /`Status history \(\$\{total\}\)`/)
})

test('"Who clicked" is always the current signed-in user; the frontend has no hard-coded by: <person>', () => {
  const files = [
    'client.src.js', 'web/src/studio/drawer.js', 'web/src/studio/pages/cases.js',
    'web/src/studio/pages/releases.js', 'web/src/studio/pages/insights.js',
    'web/src/studio/palette.js', 'web/src/studio/board.js',
  ]
  for (const file of files) {
    const text = source(file)
    const offenders = text.split(/\r?\n/)
      .map((line, index) => ({ line, no: index + 1 }))
      .filter(item => /by:\s*'(人|Human|Person)'/.test(item.line) && !item.line.includes('currentUser'))
    assert.deepEqual(offenders.map(item => file + ':' + item.no), [], 'These places still hard-code by: <person>')
  }
})

test('public intake / lookup pages support dark mode (prefers-color-scheme) and no longer hard-code a white background', () => {
  for (const [name, html] of [['INTAKE_HTML', INTAKE_HTML], ['STATUS_HTML', STATUS_HTML], ['MINE_HTML', MINE_HTML]]) {
    assert.ok(html.includes('prefers-color-scheme:dark'), name + ' must have a dark media query')
    assert.ok(!/background:#fff/.test(html), name + ' must not hard-code a white background')
    assert.ok(html.includes('color-scheme:light dark'), name + ' must declare color-scheme (form controls follow the system)')
    assert.ok(!html.includes('${PAGE_STYLE}'), name + ' template string must really interpolate')
  }
})
