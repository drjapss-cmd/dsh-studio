// Regression tests for issues #164–#167 (the four the user asked to be fixed on 2026-11-26).
//
// #164 case tool silently succeeds / #165 shell case timeout hard cap 120s / #166 allowlist migration only recognised the 3-value old default /
// #167 401 message points to a file that does not exist in the npm package.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { sanitizeCaseShell } from '../src/host/shell-case.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-164-'))
  const store = new StudioStore(join(dir, 'state.json'), {
    dbFile: join(dir, 'state.db'),
    secrets: new SecretStore(join(dir, '.secrets.json')),
  })
  try {
    await store.ready
    return await fn({ store, dir })
  } finally {
    try { store.db?.close?.() } catch { /* ignore */ }
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

const withTools = async fn => {
  return withStore(async ({ store, dir }) => {
    const tools = []
    const ctx = { tools: { register: tool => { tools.push(tool); return () => {} } }, effect: () => () => {} }
    configureToolHost({
      toolOperator: () => 'self-check',
      toolLevel: () => 'write',
      checkToolAccess: () => ({ level: 'write', denial: null }),
      recordAudit: async () => {},
      getActiveDispatcher: () => undefined,
      getActiveSkills: () => undefined,
    })
    registerTools(ctx, store)
    const find = name => tools.find(tool => tool.name === name)
    return await fn({ store, dir, find })
  })
}

const makeCard = async (store, extra = {}) => {
  let id = ''
  await store.mutate(state => {
    id = `t-case-${Math.random().toString(16).slice(2, 8)}`
    state.tasks.push({
      id, code: 'BUG-900', title: 'case tool regression', status: 'test', type: 'bug', role: 'qa',
      requirementId: '', parent: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      ...extra,
    })
  })
  return id
}

test('#164 update/remove with a non-existent caseId throws instead of silently succeeding', async () => {
  await withTools(async ({ store, find }) => {
    const id = await makeCard(store)
    const tool = find('studio_task_case')
    await assert.rejects(() => tool.execute({ id, action: 'update', caseId: 'c-nope', result: 'pass' }), /no case c-nope on task/)
    await assert.rejects(() => tool.execute({ id, action: 'remove', caseId: 'c-nope' }), /no case c-nope on task/)
  })
})

test('#164 an invalid result throws (a typo is no longer silently ignored)', async () => {
  await withTools(async ({ store, find }) => {
    const id = await makeCard(store)
    const tool = find('studio_task_case')
    await tool.execute({ id, action: 'add', cases: [{ title: 'A case', expected: 'ok' }] })
    const caseId = store.snapshot().tasks.find(t => t.id === id).cases[0].id
    await assert.rejects(() => tool.execute({ id, action: 'update', caseId, result: 'passed' }), /result accepts only/)
    const out = await tool.execute({ id, action: 'update', caseId, result: 'pass', note: 'verified' })
    assert.match(String(out), /Updated case/, 'must echo which one was changed')
    assert.equal(store.snapshot().tasks.find(t => t.id === id).cases[0].result, 'pass')
  })
})

test('#164 when a bug card has no cases of its own, the error must point out the case may be attached to the parent card', async () => {
  await withTools(async ({ store, find }) => {
    const id = await makeCard(store, { parent: 't-parent-1' })
    const tool = find('studio_task_case')
    await assert.rejects(
      () => tool.execute({ id, action: 'update', caseId: 'c-123456', result: 'pass' }),
      /attached to parent card t-parent-1/,
    )
  })
})

test('#165 shell case timeoutMs cap raised to 600000 (a 113s compile gate is no longer killed at the cap)', () => {
  assert.equal(sanitizeCaseShell({ command: 'mvn -o compile', timeoutMs: 300000 }).timeoutMs, 300000)
  assert.equal(sanitizeCaseShell({ command: 'x', timeoutMs: 9999999 }).timeoutMs, 600000, 'there is still a hard cap')
  assert.equal(sanitizeCaseShell({ command: 'x' }).timeoutMs, 30000, 'the default is unchanged')
})

test('#166 the allowlist migration recognises the 4-value old default (otherwise dev/review/accept are never auto-dispatched)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-166-'))
  const open = async () => {
    const store = new StudioStore(join(dir, 'state.json'), {
      dbFile: join(dir, 'state.db'),
      secrets: new SecretStore(join(dir, '.secrets.json')),
    })
    await store.ready
    return store
  }
  try {
    const first = await open()
    await first.mutate(state => {
      state.config.schema = 7 // simulate an old database: the migration has not run yet
      state.config.agents = { ...state.config.agents, autoStatuses: ['clarify', 'design', 'dev_ready', 'test'] }
    })
    first.db?.close?.()
    const second = await open()
    const auto = second.snapshot().config.agents.autoStatuses
    for (const id of ['dev', 'review', 'accept']) assert.ok(auto.includes(id), `after migration it must include ${id}: ${JSON.stringify(auto)}`)
    second.db?.close?.()
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

test('#167 the 401 message no longer points to tools/lib/studio-auth.mjs, which does not exist in the npm package', () => {
  const access = readFileSync(new URL('../src/host/access.js', import.meta.url), 'utf8')
  assert.equal(access.includes('scripts use tools/lib/studio-auth.mjs to get a cookie'), false, 'the message must not point scripts at a repository path')
  assert.match(access, /dsh-auth cookie/, 'it must give a path that really works: sign in first to get the dsh-auth cookie')
})
