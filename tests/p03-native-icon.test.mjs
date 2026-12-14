// The row icons of the host panels: counts are drawn INSIDE the icon (the host's row has no badge seat), with an accessible name in words.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import { NATIVE_PANELS } from '../web/src/studio/hm/native-panels.js'
import { badgeText, createNativeIcon, glyphKeys, rowLabel } from '../web/src/studio/hm/native-icon.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const render = (panel, count, props = { size: 18, active: false }) => renderToStaticMarkup(h(createNativeIcon(h, panel, count), props))
const panel = id => NATIVE_PANELS.find(entry => entry.rail === id)

test('every destination has its own glyph (no panel falls back to the generic grid by accident)', () => {
  for (const entry of NATIVE_PANELS) assert.ok(glyphKeys().includes(entry.iconKey), `${entry.id} -> ${entry.iconKey}`)
  const shapes = NATIVE_PANELS.map(entry => render(entry, 0))
  assert.equal(new Set(shapes).size, NATIVE_PANELS.length, 'six different drawings')
})

test('no count -> no badge; a count -> a badge drawn inside the icon, 9+ beyond nine, and the name says it in WORDS', () => {
  assert.ok(!render(panel('inbox'), 0).includes('data-hm-row-badge'))
  assert.ok(!render(panel('inbox'), -3).includes('data-hm-row-badge'))
  assert.ok(!render(panel('inbox'), NaN).includes('data-hm-row-badge'))
  const inbox = render(panel('inbox'), 2)
  assert.match(inbox, /data-hm-row-badge="2"/)
  assert.match(inbox, /title="Command, 2 need you"/)
  assert.match(inbox, />Command, 2 need you<\/span>/, 'a screen-reader name, not just a number')
  assert.match(render(panel('chat'), 3), /Chat, 3 unread/)
  assert.equal(badgeText(12), '9+')
  assert.equal(badgeText(9), '9')
  assert.equal(rowLabel(panel('projects'), 0), 'Projects')
})

test('the icon is a plain, hook-free, size-aware SVG component (it is rendered by the HOST\'s React, so it may not use hooks or our context)', () => {
  const small = render(panel('team'), 0, { size: 16 })
  assert.match(small, /width="16" height="16"/)
  assert.match(render(panel('team'), 0, {}), /width="16"/, 'a missing size falls back to 16')
  assert.match(small, /aria-hidden="true"/)
  assert.match(small, /stroke="currentColor"/, 'inherits the host row colour (active / hover / dark)')
  const source = createNativeIcon(h, panel('team'), 0).toString()
  assert.ok(!/useState|useEffect|useContext|client\(\)/.test(source), 'no hooks')
})
