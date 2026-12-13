/* The two entry cases of a3 (plan §13.2 E1/E2): when a WeKnora write fails it **only records doc.error**,
   and the deliverable registration itself must not be dragged down - "primary/secondary must not be reversed" has to hold at all three entries.
   Evidence for the other entries is elsewhere: the route POST /task/artifact/sync is covered by the real HTTP probe in qa/,
   and the primary/secondary semantics of both are covered by tests/doc-sink-dispatch.test.mjs (both + WeKnora 500 does not throw).

   Why the entry layer does not test both: both necessarily takes the Feishu branch, and executor.syncArtifact hard-codes writeFeishu
   to the real syncArtifactToFeishu (executor.js:1304, no io injection point). Forcing both would only
   die on "the test store has no drive root folder configured" or "markHealth was not injected", or else really spawn lark-cli
   to create an external directory - none of the three paths can verify WeKnora semantics. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { syncRequirementArtifacts } from '../src/host/executor.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { configureToolHost, registerTools } from '../src/host/tools.js'

/** Fake knowledge base: document creation always returns 500, used only to verify the "write failed" branch. */
async function startFailingKnowledgeBase() {
  const calls = []
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      calls.push(`${req.method} ${req.url}`)
      res.setHeader('Content-Type', 'application/json')
      res.statusCode = 500
      res.end(JSON.stringify({ message: 'boom' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, calls, baseUrl: `http://127.0.0.1:${server.address().port}` }
}

function closeServer(server) {
  server.closeAllConnections?.()
  return new Promise(resolve => server.close(resolve))
}

/** A temporary store with the weknora sink configured. */
async function openStore(t, baseUrl) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-sink-entry-'))
  const store = new StudioStore(join(dir, 'state.json'), {
    dbFile: join(dir, 'state.db'),
    secrets: new SecretStore(join(dir, '.secrets.json')),
  })
  await store.ready
  await store.mutate(state => {
    state.config.docs = {
      provider: 'weknora',
      perProject: {},
      weknora: { baseUrl, apiKey: 'k', tenantId: '', knowledgeBaseId: 'kb1' },
    }
  })
  t.after(() => {
    store.db?.close?.()
    // On Windows the temp directory occasionally cannot be removed cleanly (db handle not yet released); a cleanup failure must not turn the result into a false red.
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* cleanup failure does not affect assertions */ }
  })
  return store
}

function card(id, code, extra = {}) {
  return {
    id, code, title: `(self-check) ${code}`, type: 'requirement',
    status: 'dev', role: 'dev', comments: [], history: [], checklist: [], cases: [], artifacts: [],
    updatedAt: Date.now(), ...extra,
  }
}

function artifact(id, title) {
  return { id, kind: 'report', title, content: 'Body', status: 'delivered', by: 'self-check', at: Date.now() }
}

/** Fish the studio_task_artifact tool out of registerTools. */
function artifactTool(store) {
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
  return tools.find(tool => tool.name === 'studio_task_artifact')
}

test('E1 tool entry studio_task_artifact: WeKnora document creation 500 → only reports "Archiving failed", the deliverable is kept', async (t) => {
  const kb = await startFailingKnowledgeBase()
  t.after(() => closeServer(kb.server))
  const store = await openStore(t, kb.baseUrl)
  await store.mutate(state => { state.tasks.push(card('t-entry-1', 'DEV-900')) })

  const tool = artifactTool(store)
  assert.ok(tool !== undefined, 'studio_task_artifact should be registered')

  // sync not passed as false → goes through the real dispatch (config.docs.provider=weknora) → really hits the fake knowledge base
  const text = await tool.execute({ id: 't-entry-1', kind: 'report', title: 'Entry self-check one', content: 'Body', by: 'self-check' }, {})

  assert.match(String(text), /Archiving failed/, `① the failure must say "Archiving failed", actual return: ${text}`)
  const saved = store.snapshot().tasks.find(item => item.id === 't-entry-1')
  assert.equal(saved.artifacts.length, 1, '② the registration must not be rolled back or lost because archiving failed')
  const record = saved.artifacts[0].docs.weknora
  assert.match(record.error, /Failed to create the document/, '③ the reason must be readable back on the card (doc.error)')
  assert.equal(record.replaced, false, '④ there is no old anchor, so replaced=true is not allowed')
  assert.equal(record.knowledgeId, '', 'without a successful create there must be no knowledgeId, do not leave a fake address')
  assert.equal(kb.calls.filter(line => line.includes('/knowledge/manual')).length, 1, 'the create-document endpoint was really hit once')
})

test('E2 batch entry syncRequirementArtifacts: both items under the requirement fail → recorded, no throw, both still there', async (t) => {
  const kb = await startFailingKnowledgeBase()
  t.after(() => closeServer(kb.server))
  const store = await openStore(t, kb.baseUrl)
  await store.mutate(state => {
    state.requirements.push({ id: 'req-entry', code: 'REQ-2026-900', title: '(self-check) batch entry' })
    state.tasks.push(
      card('t-entry-2', 'DEV-901', { requirementId: 'req-entry', artifacts: [artifact('a-entry-1', 'Batch self-check one')] }),
      card('t-entry-3', 'DEV-902', { requirementId: 'req-entry', artifacts: [artifact('a-entry-2', 'Batch self-check two')] }),
    )
  })

  // If this line throws it means "the batch entry was dragged down by the sink's failure" - no try wrapper, let it go red directly.
  const report = await syncRequirementArtifacts(store, 'req-entry')

  assert.deepEqual(
    { total: report.total, written: report.written, failed: report.failed },
    { total: 2, written: 0, failed: 2 },
    '① both are recorded as failed (not "one failed, one skipped")',
  )
  assert.equal(report.errors.length, 2, 'each one must be able to state its reason')
  assert.match(report.errors[0], /Failed to create the document/, `② errors[] must carry the reason, actual: ${report.errors[0]}`)
  const state = store.snapshot()
  for (const id of ['t-entry-2', 't-entry-3']) {
    const saved = state.tasks.find(item => item.id === id)
    assert.equal(saved.artifacts.length, 1, `③ the deliverable of ${id} must still be there`)
    assert.match(saved.artifacts[0].docs.weknora.error, /Failed to create the document/, `③ the doc.error of ${id} must be persisted`)
  }
})
