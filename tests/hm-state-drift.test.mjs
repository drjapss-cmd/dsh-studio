// Shape drift guard for the HeyMogul fake host (tools/visual/hm-fake-state.mjs).
//
// index.js publicState() / publicConfig() depend on index.js-local helpers, so the browser harness cannot import them and builds a COPY of
// their output shape. This test statically reads index.js (source text, brace matching) and asserts that the copy still contains every
// top-level key of publicState(), every key a task carries in /state, and every key of publicConfig(). If someone adds a key to index.js
// and forgets the harness, this fails with the missing keys instead of the harness silently testing a stale shape.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { publicCases, publicChecklist, publicComments } from '../src/host/domain.js'
import { publicFeed } from '../src/host/feed-store.js'
import { buildFakeState } from '../tools/visual/hm-fake-state.mjs'

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

/** Index just after the brace that closes the `{` found at `open`. Skips strings, template literals, regex-free comments. */
export function matchBrace(text, open) {
  assert.equal(text[open], '{', 'matchBrace must start on {')
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') { i = text.indexOf('\n', i); if (i < 0) break; continue }
    if (ch === '/' && next === '*') { i = text.indexOf('*/', i + 2) + 1; if (i < 1) break; continue }
    if (ch === "'" || ch === '"') {
      for (i += 1; i < text.length && text[i] !== ch; i += 1) if (text[i] === '\\') i += 1
      continue
    }
    if (ch === '`') {
      for (i += 1; i < text.length && text[i] !== '`'; i += 1) {
        if (text[i] === '\\') { i += 1; continue }
        if (text[i] === '$' && text[i + 1] === '{') { i = matchBrace(text, i + 1) - 1 }
      }
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') { depth -= 1; if (depth === 0) return i + 1 }
  }
  throw new Error('unbalanced braces')
}

/** Depth-1 property names of an object literal: split the body at top-level commas, take each segment's leading name, skip `...spread`. */
export function topLevelKeys(objectText) {
  const inner = objectText.slice(1, -1)
  const segments = []
  let start = 0
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    const next = inner[i + 1]
    if (ch === '/' && next === '/') { i = inner.indexOf('\n', i); if (i < 0) break; continue }
    if (ch === '/' && next === '*') { i = inner.indexOf('*/', i + 2) + 1; if (i < 1) break; continue }
    if (ch === "'" || ch === '"') { for (i += 1; i < inner.length && inner[i] !== ch; i += 1) if (inner[i] === '\\') i += 1; continue }
    if (ch === '`') {
      for (i += 1; i < inner.length && inner[i] !== '`'; i += 1) {
        if (inner[i] === '\\') i += 1
        else if (inner[i] === '$' && inner[i + 1] === '{') i = matchBrace(inner, i + 1) - 1
      }
      continue
    }
    if (ch === '{') { i = matchBrace(inner, i) - 1; continue }
    if (ch === '(' || ch === '[') {
      // skip balanced () / [] (they may contain braces and commas)
      const close = ch === '(' ? ')' : ']'
      let depth = 0
      for (; i < inner.length; i += 1) {
        const c = inner[i]
        if (c === "'" || c === '"') { for (i += 1; i < inner.length && inner[i] !== c; i += 1) if (inner[i] === '\\') i += 1; continue }
        if (c === '`') { for (i += 1; i < inner.length && inner[i] !== '`'; i += 1) { if (inner[i] === '\\') i += 1; else if (inner[i] === '$' && inner[i + 1] === '{') i = matchBrace(inner, i + 1) - 1 } continue }
        if (c === '{') { i = matchBrace(inner, i) - 1; continue }
        if (c === ch) depth += 1
        else if (c === close) { depth -= 1; if (depth === 0) break }
      }
      continue
    }
    if (ch === ',') { segments.push(inner.slice(start, i)); start = i + 1 }
  }
  segments.push(inner.slice(start))
  const keys = []
  for (const raw of segments) {
    const segment = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\n)\s*\/\/[^\n]*/g, '$1').trim()
    if (segment === '' || segment.startsWith('...')) continue
    const m = /^(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][A-Za-z0-9_$]*))\s*(?::|$)/.exec(segment)
    if (m !== null) keys.push(m[1] ?? m[2] ?? m[3])
  }
  return [...new Set(keys)]
}

/** The object literal of the first `return {` at/after `from` inside a function body. */
function returnedObject(text, from) {
  const at = text.indexOf('return {', from)
  assert.ok(at >= 0, 'could not find `return {`')
  const open = text.indexOf('{', at)
  return text.slice(open, matchBrace(text, open))
}

const functionBody = name => {
  const start = source.search(new RegExp(`\\n(?:async )?function ${name}\\(`))
  assert.ok(start >= 0, `index.js no longer defines function ${name}(): update tests/hm-state-drift.test.mjs`)
  return start
}

test('the extractor itself understands strings, templates and nested objects', () => {
  const sample = "{ a: 1, 'b-c': { x: 1, y: `${ {z: 1}.z }` }, d, // note: e\n  f: [1, { g: 2 }], ...spread(), h: 'k: v, i: 2' }"
  assert.deepEqual(topLevelKeys(sample), ['a', 'b-c', 'd', 'f', 'h'])
})

test('hm-fake-state is a superset of index.js publicState / task / publicConfig shapes', async () => {
  // ---- expected keys, read from the production source ----
  const stateObject = returnedObject(source, functionBody('publicState'))
  const stateKeys = topLevelKeys(stateObject)
  assert.ok(stateKeys.length >= 15 && stateKeys.includes('tasks') && stateKeys.includes('config'), `publicState() key extraction looks broken: ${stateKeys.join(',')}`)

  const mapAt = source.indexOf('tasks: state.tasks.map(task => {', functionBody('publicState'))
  assert.ok(mapAt > 0, 'could not find the tasks.map(...) block in publicState()')
  const taskReturn = returnedObject(source, mapAt)
  const explicitTaskKeys = topLevelKeys(taskReturn)
  // keys that come in through `...spread` of the production helpers: take them from the helpers themselves
  const spreadKeys = [...Object.keys(publicComments({})), ...Object.keys(publicCases({})), ...Object.keys(publicChecklist({})), ...Object.keys(publicFeed({}))]
  assert.ok(taskReturn.includes('...rest') && taskReturn.includes('...publicComments(task)'), 'task spread structure changed in index.js: update the drift guard')
  const createAt = source.indexOf('const task = {', functionBody('buildTask'))
  const restKeys = topLevelKeys(source.slice(createAt + 'const task = '.length, matchBrace(source, source.indexOf('{', createAt))))
    .filter(key => !['comments', 'checklist', 'cases', 'history'].includes(key)) // stripped by the destructuring in publicState
  assert.ok(restKeys.includes('id') && restKeys.includes('v8') && restKeys.length > 25, `buildTask() key extraction looks broken: ${restKeys.join(',')}`)
  const expectedTask = [...new Set([...restKeys, ...explicitTaskKeys, ...spreadKeys])]

  const configObject = returnedObject(source, functionBody('publicConfig'))
  const configKeys = topLevelKeys(configObject)
  assert.ok(configKeys.length >= 20 && configKeys.includes('github') && configKeys.includes('docs'), `publicConfig() key extraction looks broken: ${configKeys.join(',')}`)

  // ---- what the harness builds ----
  const dir = mkdtempSync(join(tmpdir(), 'hm-state-drift-'))
  try {
    const backend = await buildFakeState(dir)
    const state = backend.publicState()
    const missingState = stateKeys.filter(key => !(key in state))
    assert.deepEqual(missingState, [], `the harness state builder drifted from index.js publicState: missing keys [${missingState.join(', ')}]`)
    assert.ok(state.tasks.length >= 12, 'the harness seeds at least 12 cards')
    // exitGate is conditional in index.js (only test / accept): it must be there for those cards and absent elsewhere
    const optional = new Set(['exitGate'])
    const everyTask = state.tasks.filter(task => !optional.has('x'))
    for (const task of everyTask) {
      const missing = expectedTask.filter(key => !optional.has(key) && !(key in task))
      assert.deepEqual(missing, [], `the harness state builder drifted from index.js publicState: task ${task.id} is missing keys [${missing.join(', ')}]`)
    }
    for (const task of state.tasks) assert.equal('exitGate' in task, task.status === 'test' || task.status === 'accept', `exitGate presence for ${task.id} (${task.status}) must follow index.js`)
    const missingConfig = configKeys.filter(key => !(key in state.config))
    assert.deepEqual(missingConfig, [], `the harness state builder drifted from index.js publicState: publicConfig() missing keys [${missingConfig.join(', ')}]`)
    // the harness must not invent top-level keys the real state does not have (that would hide a missing-key bug in the panel)
    const extraState = Object.keys(state).filter(key => !stateKeys.includes(key) && key !== 'agents') // agents: appended by routes/state.js when a dispatcher exists
    assert.deepEqual(extraState, [], `the harness state has keys that index.js publicState does not return: [${extraState.join(', ')}]`)
    const extraConfig = Object.keys(state.config).filter(key => !configKeys.includes(key))
    assert.deepEqual(extraConfig, [], `the harness config has keys that publicConfig() does not return: [${extraConfig.join(', ')}]`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('negative control: a key added to index.js publicState() would be reported as missing', async () => {
  const injected = source.replace('    reqStatuses: REQ_STATUSES,\n  }\n}', '    reqStatuses: REQ_STATUSES,\n    brandNewKey: 1,\n  }\n}')
  assert.notEqual(injected, source, 'the injection point moved in index.js: update this control')
  const start = injected.search(/\nfunction publicState\(/)
  const keys = topLevelKeys(returnedObject(injected, start))
  assert.ok(keys.includes('brandNewKey'), 'the extractor sees the injected key')
  const dir = mkdtempSync(join(tmpdir(), 'hm-state-drift-'))
  try {
    const state = (await buildFakeState(dir)).publicState()
    assert.deepEqual(keys.filter(key => !(key in state)), ['brandNewKey'], 'and the harness comparison flags exactly that key')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('broken-integrations switch reports the same shape as healthReport()', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-state-drift-'))
  try {
    const backend = await buildFakeState(dir, { brokenIntegrations: 2 })
    const { integrations } = backend.publicState()
    assert.equal(integrations.broken, 2)
    assert.equal(integrations.channels.filter(channel => channel.state === 'error').length, 2)
    backend.setBroken(0)
    assert.equal(backend.publicState().integrations.broken, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
