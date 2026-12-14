// The card drawer must treat v8 boundaries as TEXT (one string per Always / Ask / Never), exactly as the server stores them.
// Regression: the drawer called `.join` on those strings, so opening ANY card threw "…join is not a function".
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { sanitizeBoundaries, sanitizeV8Card } from '../src/host/v8-card.js'

const drawer = readFileSync(new URL('../web/src/studio/drawer.js', import.meta.url), 'utf8')

test('server contract: boundaries are one string per key (never arrays), also for a brand-new card', () => {
  assert.deepEqual(sanitizeBoundaries(undefined), { always: '', ask: '', never: '' })
  assert.deepEqual(sanitizeBoundaries({ always: 'a', ask: ['x'], never: 'n' }).never, 'n')
  assert.equal(typeof sanitizeV8Card({}).boundaries.always, 'string')
  assert.equal(sanitizeV8Card({ boundaries: 'Always: run tests. Never: touch prod.' }).boundaries.never, 'touch prod')
})

test('drawer: reads boundaries as strings, saves strings, and splits by line only to display', () => {
  assert.ok(!/boundaries\?*\.(always|ask|never) \?\? \[\]\)\.join/.test(drawer), 'no .join on a boundary string')
  assert.match(drawer, /always: String\(v8\.boundaries\?\.always \?\? ''\)/)
  assert.match(drawer, /boundaries: \{ always: String\(v8Draft\.always \?\? ''\)\.trim\(\)/)
  assert.match(drawer, /listLines\(String\(items \?\? ''\)\.split\('\\n'\)/)
  // the old save path sent arrays, which the server flattened with String() into "a,b" (newlines lost)
  assert.ok(!/boundaries: \{ always: lines\(/.test(drawer))
})
