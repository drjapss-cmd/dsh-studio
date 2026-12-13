// Regression guard for issue #3 item 2:
//   1) static: host capabilities in tools.js must carry the host. prefix (bare references to index.js functions → runtime ReferenceError)
//   2) dynamic: really register the tools and execute a write tool, catching ReferenceError
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

const toolsSource = readFileSync(new URL('../src/host/tools.js', import.meta.url), 'utf8')

test('tools.js: host capabilities must be called through host.* (a bare reference = runtime ReferenceError, e.g. recordAudit)', () => {
  const list = /const INJECTED = \[([^\]]+)\]/.exec(toolsSource)
  assert.ok(list !== null, 'tools.js should have an INJECTED list')
  const names = [...list[1].matchAll(/"([^"]+)"/g)].map(match => match[1])
  assert.ok(names.length > 0, 'INJECTED must not be empty')

  const bare = []
  for (const name of names) {
    const pattern = new RegExp(`(?<!host\\.)(?<![\\w$.])${name}\\s*\\(`, 'g')
    for (const match of toolsSource.matchAll(pattern)) {
      // In the host defaults object it is `name: () => {}`, with a colon, so the regex above does not hit it
      bare.push(`${name} (offset ${match.index})`)
    }
  }
  assert.deepEqual(bare, [], `these host capabilities are called bare and would throw ReferenceError at runtime: ${bare.join(', ')}`)
})

test('tools.js: every registered tool can execute without throwing ReferenceError / initialization-order errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-tools-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    // Give every host capability a minimal implementation: only care about "does a bare reference cause a ReferenceError"
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }),
      recordAudit: async () => {},
      publicConfig: config => config,
      getActiveDispatcher: () => undefined,
      getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    assert.ok(registered.length > 0, 'tools should be registered')

    // Write a minimal card directly (not depending on the injected host.createTask), then run a write tool
    await store.mutate(state => {
      state.tasks.push({
        id: 't-self-1', code: 'DEV-999', title: '(self-check) write tool does not crash', type: 'requirement',
        status: 'clarify', role: 'product', comments: [], history: [], checklist: [], cases: [], artifacts: [],
        updatedAt: Date.now(),
      })
    })

    const comment = registered.find(tool => tool.name === 'studio_task_comment')
    assert.ok(comment !== undefined, 'there should be a studio_task_comment tool')
    // This step used to throw ReferenceError: recordAudit is not defined (all write tools broke)
    await comment.execute({ id: 't-self-1', body: 'write tool works' }, {})
    const card = store.snapshot().tasks.find(item => item.id === 't-self-1')
    assert.equal((card?.comments ?? []).length, 1, 'the comment should land on the card')

    /* Full smoke test: execute every tool once with empty arguments.
       "Task does not exist" / "requirement does not exist" are normal business errors and not a problem; only
       ReferenceError / TDZ (is not defined / Cannot access ... before initialization)
       means the wiring is broken. studio_config_get once called publicConfig from index.js bare,
       and the previous version of this test ran only one write tool, so it was not caught. */
    const broken = []
    for (const tool of registered) {
      try {
        await tool.execute({}, {})
      } catch (error) {
        const message = String(error?.message ?? error)
        if (/is not defined|before initialization|Cannot access/.test(message)) broken.push(`${tool.name}: ${message}`)
      }
    }
    assert.deepEqual(broken, [], `these tools have host capabilities that are not wired up:\n${broken.join('\n')}`)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools.js: unknown fields are rejected outright (issue #9 item 1: write operations must not silently ignore them)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-unknown-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check', toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async () => {},
      publicConfig: config => config, getActiveDispatcher: () => undefined, getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    assert.ok(registered.length >= 45, `should register 45 tools, actually ${registered.length}`)

    const misses = []
    for (const tool of registered) {
      try {
        await tool.execute({ __bogus_field: 1 }, {})
        misses.push(`${tool.name}: not rejected`)
      } catch (error) {
        const message = String(error?.message ?? error)
        if (!message.includes('Unknown field')) misses.push(`${tool.name}：${message.slice(0, 80)}`)
      }
    }
    assert.deepEqual(misses, [], `these tools did not reject unknown fields:\n${misses.join('\n')}`)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools.js: write tools return "the copy in the database", not an echo of the input (issue #9 item 1)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-readback-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check', toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async () => {},
      publicConfig: config => config, getActiveDispatcher: () => undefined, getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    const save = registered.find(tool => tool.name === 'studio_requirement_save')
    const text = await save.execute({ title: '(self-check) read-back reconciliation' }, {})
    assert.match(String(text), /Saved requirement/, 'the original readout must not be lost')
    assert.match(String(text), /Record in the database:/, 'must attach the copy from the database')
    const json = JSON.parse(String(text).slice(String(text).indexOf('Record in the database:') + 'Record in the database:'.length))
    assert.equal(json.status, 'draft')
    assert.equal(typeof json.pool, 'number', 'pool must be checkable (previously you could not tell whether it took effect)')
    assert.ok(String(json.code).startsWith('REQ-'), 'code is generated by the database, not the input')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('tools.js: a field the description says can be passed must really be passable (pool)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-pool-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    const registered = []
    const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check', toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async () => {},
      publicConfig: config => config, getActiveDispatcher: () => undefined, getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    const save = registered.find(tool => tool.name === 'studio_requirement_save')
    const text = await save.execute({ title: '(self-check) with pool', pool: { reach: 100, impact: 3, confidence: 80, effort: 3 } }, {})
    const json = JSON.parse(String(text).slice(String(text).indexOf('Record in the database:') + 'Record in the database:'.length))
    assert.ok(json.pool > 0, `pool must really be computed (otherwise the description and parameter table disagree and callers pass it for nothing): ${text}`)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
