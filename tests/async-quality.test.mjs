// Long tasks no longer hold the request thread: /task/quality defaults to "return on submit", and wait:true keeps the synchronous semantics.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('/task/quality: async by default (202), only wait:true waits synchronously for the result', () => {
  const route = source('src/host/routes/coding.js')
  assert.match(route, /if \(body\.wait !== true\) \{/, 'there must be an async branch')
  assert.match(route, /host\.sendJson\(res, 202, \{ ok: true, queued: true/, 'return 202 + queued on submit')
  assert.match(route, /void runTaskQuality\(store, id, \{ by \}\)\.catch\(/, 'runs in the background, a failure must leave a trace and not be silent')
  assert.match(route, /const result = await runTaskQuality\(store, id, \{ by \}\)/, 'wait:true can still get the result synchronously')
})

test('/task/quality: a background failure writes an audit record (via the injected recordAudit, not a bare reference)', () => {
  const route = source('src/host/routes/coding.js')
  const index = source('index.js')
  assert.match(route, /host\.recordAudit\?\.\(store, \{ by, route: '\/task\/quality'/)
  assert.match(route, /"recordAudit"/, 'it must be registered in the INJECTED list')
  assert.match(index, /removeWorktree, recordAudit, sendJson/, 'index.js must really inject it')
})

test('drawer: clicking "Run once" and seeing queued says clearly that it was submitted, without waiting for the result', () => {
  const drawer = source('web/src/studio/drawer.js')
  assert.match(drawer, /if \(result\.queued === true\) \{/, 'must recognise queued')
  assert.match(drawer, /Submitted to run in the background/, 'must give a readable hint')
})

test('e2e self-check: the three project-check steps still assert with synchronous semantics (the result is needed to judge the gate)', () => {
  const loop = source('tools/e2e-loop.mjs')
  const waits = (loop.match(/wait: true/g) ?? []).length
  assert.equal(waits, 3, 'all three /task/quality calls must have wait:true')
})
