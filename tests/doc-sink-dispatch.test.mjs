// Sink dispatch: config.docs decides where to deliver; with WeKnora as primary a failure must throw, with both it is only recorded as error.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { sanitizeDocsConfig } from '../src/host/doc-sink.js'
import { syncArtifact as syncArtifactWith } from '../src/host/doc-sync.js'

const stubWeknora = ({ manualStatus = 200 } = {}) => {
  const calls = []
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      calls.push(req.url)
      res.setHeader('Content-Type', 'application/json')
      if (req.url.endsWith('/knowledge/manual')) {
        if (manualStatus !== 200) {
          res.statusCode = manualStatus
          return res.end(JSON.stringify({ error: { message: 'boom' } }))
        }
        return res.end(JSON.stringify({ data: { id: 'k-9' } }))
      }
      if (req.url.endsWith('/reparse')) return res.end(JSON.stringify({ success: true }))
      res.statusCode = 404
      res.end('{}')
    })
  })
  return { server, calls }
}

/* Stateful fake knowledge base: records which documents are currently alive in the base.
   Concurrency tests use it to judge whether an unclaimed orphan was left behind; counting requests alone cannot tell. */
const stubWeknoraKb = () => {
  const calls = []
  const live = new Set()
  let seq = 0
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      const url = String(req.url)
      calls.push(`${req.method} ${url}`)
      res.setHeader('Content-Type', 'application/json')
      const byId = /^\/knowledge\/([^/]+)$/.exec(url)
      if (req.method === 'DELETE' && byId !== null) {
        const id = decodeURIComponent(byId[1])
        if (!live.has(id)) {
          res.statusCode = 404
          return res.end('{}')
        }
        live.delete(id)
        return res.end(JSON.stringify({ ok: true }))
      }
      if (req.method === 'POST' && url.endsWith('/knowledge/manual')) {
        seq += 1
        const id = `k-${seq}`
        live.add(id)
        return res.end(JSON.stringify({ data: { id } }))
      }
      if (req.method === 'POST' && url.endsWith('/reparse')) return res.end(JSON.stringify({ success: true }))
      res.statusCode = 404
      res.end('{}')
    })
  })
  return { server, calls, live }
}

/* Fault-injectable fake knowledge base: DELETE / POST status codes can be changed at any time (control), live records which documents are really alive.
   "Is there a permanent orphan" can only be judged by counting live, not DELETE/POST calls. */
const stubWeknoraFaulty = ({ deleteStatus = 200, manualStatus = 200, liveIds = [] } = {}) => {
  const control = { deleteStatus, manualStatus }
  const calls = []
  const live = new Set(liveIds)
  let seq = 0
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      const url = String(req.url)
      calls.push(`${req.method} ${url}`)
      res.setHeader('Content-Type', 'application/json')
      const byId = /^\/knowledge\/([^/]+)$/.exec(url)
      if (req.method === 'DELETE' && byId !== null) {
        if (control.deleteStatus !== 200) {
          res.statusCode = control.deleteStatus
          return res.end(JSON.stringify({ error: { message: 'delete boom' } }))
        }
        live.delete(decodeURIComponent(byId[1]))
        return res.end('{"success":true}')
      }
      if (req.method === 'POST' && url.endsWith('/knowledge/manual')) {
        if (control.manualStatus !== 200) {
          res.statusCode = control.manualStatus
          return res.end(JSON.stringify({ error: { message: 'create boom' } }))
        }
        seq += 1
        const id = `k-new-${seq}`
        live.add(id)
        return res.end(JSON.stringify({ data: { id } }))
      }
      if (req.method === 'POST' && url.endsWith('/reparse')) return res.end('{"success":true}')
      res.statusCode = 404
      res.end('{}')
    })
  })
  return { server, calls, live, control }
}

/** Build a temporary store with a requirement + card + one deliverable, shared by the three dispatch cases (so each does not copy 20 lines). */
const makeStore = async (docs, prefix = 'dsh-docsink-f-', artifactDocs = undefined, requirement = {}) => {
  const { SecretStore, StudioStore } = await import('../src/host/store.js')
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  await store.ready
  await store.mutate(state => {
    state.config.docs = sanitizeDocsConfig(docs)
    /* requirement.project decides which project-level override applies (p3 a2 drives the sink per project). */
    state.requirements.push({ id: 'r1', code: 'REQ-1', title: 'Requirement one', ...requirement })
    state.tasks.push({
      id: 't1', code: 'DEV-001', title: 'Deliverable card', type: 'dev', status: 'dev', role: 'dev', requirementId: 'r1',
      checklist: [], comments: [], history: [], cases: [],
      artifacts: [{
        id: 'a1', kind: 'design', title: 'Final design', ref: '', content: '# Design\nBody', stage: 'design', status: 'delivered', at: 0,
        ...(artifactDocs === undefined ? {} : { docs: artifactDocs }),
      }],
    })
  })
  return { store, dir }
}
const dropDir = dir => { try { rmSync(dir, { recursive: true, force: true }) } catch {} }

/* Shared setup for BUG-001: the ledger already holds the k-old written successfully in the previous round.
   Fault codes can be changed at any time, so "fail first, retry after the remote recovers" can be tested too. */
const OLD_LEDGER = { knowledgeId: 'k-old', replaced: false, url: 'http://kb.example.com/knowledge/k-old', at: 1795626000000, error: '' }
const weknoraLedger = store => store.snapshot().tasks.find(item => item.id === 't1').artifacts[0].docs.weknora
const withSeededKb = async (kbOpts, fn) => {
  const kb = stubWeknoraFaulty({ liveIds: ['k-old'], ...kbOpts })
  await new Promise(resolve => kb.server.listen(0, '127.0.0.1', resolve))
  const { port } = kb.server.address()
  const { store, dir } = await makeStore({
    provider: 'weknora',
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-bug001-', { weknora: { ...OLD_LEDGER } })
  try {
    await fn({ store, kb })
  } finally {
    await new Promise(resolve => kb.server.close(resolve))
    dropDir(dir)
  }
}
const MD_IO = { buildMarkdown: async () => '# Design\nBody' }

const FEISHU_DOC = {
  token: 'f-1',
  url: 'https://laiyifen.feishu.cn/docx/f-1',
  name: 'DEV-001 Final design.md',
  at: 1795627000000,
  error: '',
}

test('provider=weknora: writes only the knowledge base, the ledger lands in artifact.docs.weknora', async () => {
  const { SecretStore, StudioStore } = await import('../src/host/store.js')
  const { syncArtifact } = await import('../src/host/executor.js')
  const { server, calls } = stubWeknora()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-docsink-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.docs = sanitizeDocsConfig({
        provider: 'weknora',
        weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
      })
      state.requirements.push({ id: 'r1', code: 'REQ-1', title: 'Requirement one' })
      state.tasks.push({
        id: 't1', code: 'DEV-001', title: 'Deliverable card', type: 'dev', status: 'dev', role: 'dev',
        requirementId: 'r1', checklist: [], comments: [], history: [], cases: [], artifacts: [
          { id: 'a1', kind: 'design', title: 'Final design', ref: '', content: '# Design\nBody', stage: 'design', status: 'delivered', at: 0 },
        ],
      })
    })
    const out = await syncArtifact(store, 't1', 'a1')
    assert.equal(out.provider, 'weknora')
    assert.equal(out.primary, 'weknora')
    assert.equal(out.sinks.weknora.ok, true)
    assert.match(String(out.url), /\/knowledge\/k-9$/, 'a link must be given to the consumer even when only the knowledge base is written')
    assert.equal(out.token, '', 'token is an empty string, compatible with the old shape')
    assert.deepEqual(calls.map(url => url.split('/').slice(-1)[0]), ['manual', 'reparse'])
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.equal(card.artifacts[0].docs.weknora.knowledgeId, 'k-9')
    assert.equal(card.artifacts[0].docs.weknora.error, '')
  } finally {
    await new Promise(resolve => server.close(resolve))
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

test('provider=weknora but unreachable: a primary sink failure must throw and not pretend to succeed', async () => {
  const { SecretStore, StudioStore } = await import('../src/host/store.js')
  const { syncArtifact } = await import('../src/host/executor.js')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-docsink-fail-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.docs = sanitizeDocsConfig({ provider: 'weknora', weknora: { baseUrl: 'http://127.0.0.1:1', apiKey: 'k', knowledgeBaseId: 'kb1' } })
      state.requirements.push({ id: 'r1', code: 'REQ-1', title: 'Requirement one' })
      state.tasks.push({
        id: 't1', code: 'DEV-001', title: 'Card', type: 'dev', status: 'dev', role: 'dev', requirementId: 'r1',
        checklist: [], comments: [], history: [], cases: [],
        artifacts: [{ id: 'a1', kind: 'design', title: 'Design', content: 'x', stage: '', status: 'delivered', at: 0 }],
      })
    })
    await assert.rejects(() => syncArtifact(store, 't1', 'a1'), /WeKnora ingestion failed/)
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.match(card.artifacts[0].docs.weknora.error, /Failed to create the document/)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

// — Feishu dispatch (a1 regression net) —
// These three are the only machine evidence that doc.token/url semantics are unchanged: previously no case in the whole repo exercised the Feishu dispatch branch,
// artifact-tool.test.mjs is all sync:false, and drive-tree.test.mjs only tests folders and upload parameter shapes.
// Note: stubs are injected here, not the real lark-cli — stub verification proves only that the dispatch layer neither swallows nor alters the Feishu result,
// real-machine doc.token/url still needs one piece of real cloud-drive evidence at exit.

test('provider=feishu: the Feishu result is returned as is and token/url semantics are unchanged', async () => {
  const { store, dir } = await makeStore({ provider: 'feishu' })
  const order = []
  const writeFeishu = async (s, taskId, artifactId) => {
    order.push(`feishu:${taskId}:${artifactId}`)
    return { ...FEISHU_DOC }
  }
  const buildMarkdown = async () => {
    order.push('markdown')
    return '# Must not be rendered'
  }
  try {
    const out = await syncArtifactWith(store, 't1', 'a1', { writeFeishu, buildMarkdown })
    assert.equal(out.provider, 'feishu')
    assert.equal(out.primary, 'feishu')
    // The old consumers (tools.js / routes/tasks.js) read exactly these three fields; not a single one may change.
    assert.equal(out.token, FEISHU_DOC.token, 'doc.token semantics unchanged')
    assert.equal(out.url, FEISHU_DOC.url, 'doc.url semantics unchanged')
    assert.equal(out.name, FEISHU_DOC.name)
    assert.equal(out.at, FEISHU_DOC.at)
    assert.equal(out.error, '')
    assert.equal(out.sinks.feishu.token, FEISHU_DOC.token, 'sinks carries the original Feishu object')
    assert.deepEqual(order, ['feishu:t1:a1'], 'with only feishu configured it must not touch the knowledge base nor render Markdown')
  } finally {
    dropDir(dir)
  }
})

test('both + WeKnora 500: no throw, url still the Feishu link, the failure is only recorded in docs.weknora.error', async () => {
  const { server, calls } = stubWeknora({ manualStatus: 500 })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const { store, dir } = await makeStore({
    provider: 'both',
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-both-')
  const order = []
  try {
    const out = await syncArtifactWith(store, 't1', 'a1', {
      buildMarkdown: async () => { order.push('weknora'); return '# Design\nBody' },
      writeFeishu: async () => { order.push('feishu'); return { ...FEISHU_DOC } },
    })
    // Primary/secondary relation: WeKnora is the secondary, and its failure must not block the primary Feishu sink.
    assert.equal(out.provider, 'both')
    assert.equal(out.primary, 'feishu')
    assert.equal(out.token, FEISHU_DOC.token, 'a secondary sink failure must not pollute the primary token')
    assert.equal(out.url, FEISHU_DOC.url, 'url still comes from the Feishu link')
    assert.equal(out.sinks.weknora.ok, false)
    assert.match(out.sinks.weknora.error, /Failed to create the document \(HTTP 500/, 'the failure reason must be visible')
    assert.deepEqual(order, ['weknora', 'feishu'], 'the order is the contract: knowledge base first, then Feishu')
    assert.equal(calls.length, 1, 'no reparse call after a 500')
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.match(card.artifacts[0].docs.weknora.error, /Failed to create the document/, 'the ledger keeps the failure reason')
  } finally {
    await new Promise(resolve => server.close(resolve))
    dropDir(dir)
  }
})

test('both + Feishu throws: a primary sink failure must throw, but the knowledge-base ledger is already stored (orphan visible, retry can replace)', async () => {
  const { server } = stubWeknora()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const { store, dir } = await makeStore({
    provider: 'both',
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-bothfail-')
  try {
    await assert.rejects(
      () => syncArtifactWith(store, 't1', 'a1', {
        buildMarkdown: async () => '# Design\nBody',
        writeFeishu: async () => { throw new Error('Feishu 403 missing scope') },
      }),
      /Feishu 403 missing scope/,
      'a primary sink (Feishu) failure must be visible and must not pretend the archive succeeded',
    )
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    // The "orphan self-heals" accepted in Q2 rests on this: knowledgeId is already stored, so the next retry deletes the old one before creating a new one instead of piling up another copy.
    assert.equal(card.artifacts[0].docs.weknora.knowledgeId, 'k-9', 'the ledger must be stored first so a retry can replace rather than add')
    assert.equal(card.artifacts[0].doc, undefined, 'a Feishu failure must not leave half a doc')
  } finally {
    await new Promise(resolve => server.close(resolve))
    dropDir(dir)
  }
})

/* a2 (REQ-2026-003 p3): both is driven by a project-level override, not the global default.
   This card only adds the path where project-level config really drives the sink; the both primary/secondary semantics themselves are pinned by the two cases above. */
test('project-level both + WeKnora 500: no throw, url from the Feishu link, the failure is only recorded in docs.weknora.error', async () => {
  const { server } = stubWeknora({ manualStatus: 500 })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const { store, dir } = await makeStore({
    provider: 'feishu',
    perProject: { pjAlpha: 'both' },
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-project-both-', undefined, { project: 'pjAlpha' })
  try {
    const out = await syncArtifactWith(store, 't1', 'a1', {
      buildMarkdown: async () => '# Design\nBody',
      writeFeishu: async () => ({ ...FEISHU_DOC }),
    })
    assert.equal(out.provider, 'both', 'the project-level override must resolve the sink to both')
    assert.equal(out.primary, 'feishu', 'with both, Feishu is primary and the project-level override must not reverse it')
    assert.equal(out.token, FEISHU_DOC.token)
    assert.equal(out.url, FEISHU_DOC.url, 'a secondary sink failure must not pollute the primary link')
    assert.equal(out.sinks.weknora.ok, false)
    assert.match(out.sinks.weknora.error, /Failed to create the document \(HTTP 500/, 'the failure reason must be visible')
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.match(card.artifacts[0].docs.weknora.error, /Failed to create the document/, 'the ledger keeps the failure reason')
    assert.equal(card.artifacts[0].doc, undefined, 'when Feishu succeeds the route backfills doc; this only asserts nothing threw')
  } finally {
    await new Promise(resolve => server.close(resolve))
    dropDir(dir)
  }
})

test('project-level both + Feishu throws: the primary sink failure must throw, the knowledge-base ledger is stored (orphan visible, retry can replace)', async () => {
  const { server } = stubWeknora()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const { store, dir } = await makeStore({
    provider: 'feishu',
    perProject: { pjAlpha: 'both' },
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-project-bothfail-', undefined, { project: 'pjAlpha' })
  try {
    await assert.rejects(
      () => syncArtifactWith(store, 't1', 'a1', {
        buildMarkdown: async () => '# Design\nBody',
        writeFeishu: async () => { throw new Error('Feishu 403 missing scope') },
      }),
      /Feishu 403 missing scope/,
      'with project-level both Feishu is still the primary sink and its failure must be visible',
    )
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.equal(card.artifacts[0].docs.weknora.knowledgeId, 'k-9', 'the ledger is stored first so a retry can replace rather than add')
    assert.equal(card.artifacts[0].doc, undefined, 'a Feishu failure must not leave half a doc')
  } finally {
    await new Promise(resolve => server.close(resolve))
    dropDir(dir)
  }
})

test('concurrent syncs of the same deliverable: serialized per key, only one copy stays in the knowledge base (without serialization a permanent orphan is left)', async () => {
  const { server, live } = stubWeknoraKb()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const { store, dir } = await makeStore({
    provider: 'weknora',
    weknora: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }, 'dsh-docsink-race-')
  try {
    const io = { buildMarkdown: async () => '# Design\nBody' }
    const results = await Promise.all([
      syncArtifactWith(store, 't1', 'a1', io),
      syncArtifactWith(store, 't1', 'a1', io),
    ])
    assert.equal(live.size, 1, `the knowledge base should finally hold exactly 1 copy, found ${live.size} (concurrent creations of one each = permanent orphan)`)
    // The second leg must see the first leg's ledger and go through "replace" instead of "add".
    assert.equal(results[1].sinks.weknora.replaced, true, 'the queued one must hit the knowledgeId of the previous round')
    const card = store.snapshot().tasks.find(item => item.id === 't1')
    assert.equal(card.artifacts[0].docs.weknora.knowledgeId, [...live][0], 'the ledger points to the only copy alive in the base')
  } finally {
    await new Promise(resolve => server.close(resolve))
    dropDir(dir)
  }
})

/* — BUG-001 (t-d741bffb) regression net: the anchor may only be cleared once the old document is confirmed invalidated —
   Original defect: the failure path overwrote artifact.docs.weknora wholesale, so when document creation failed knowledgeId was written as an empty string,
   and the old delete had not succeeded either → the old document was still in the base but gone from the ledger → the next round simply created a new one → permanent orphan (one more leaked on every retry).
   The criterion uses the live set, not DELETE/POST counts: correct counts can still leave both copies alive. */

test('BUG-001: delete-old fails + create fails → the ledger keeps the old knowledgeId and only error/at are updated', async () => {
  // manualStatus=500 sets the scene per the combined condition in the BUG-001 text (delete-old fails + create fails too).
  await withSeededKb({ deleteStatus: 500, manualStatus: 500 }, async ({ store, kb }) => {
    await assert.rejects(() => syncArtifactWith(store, 't1', 'a1', MD_IO), /WeKnora ingestion failed/)
    const doc = weknoraLedger(store)
    assert.equal(doc.knowledgeId, 'k-old', 'delete-old did not succeed → the old document may still be alive, and erasing the anchor means a permanent orphan')
    assert.equal(doc.url, OLD_LEDGER.url, 'the anchor is kept, so url must follow the anchor and not be left half-done')
    assert.notEqual(doc.error, '', 'the failure reason of this round must land in the error slot and not be silent')
    assert.equal(doc.replaced, false, 'a delete-old failure must be recorded truthfully in the ledger')
    assert.ok(doc.at > OLD_LEDGER.at, 'at is updated to the time of this round')
    assert.deepEqual([...kb.live], ['k-old'], 'creation failed, so the base must not gain a second copy')
  })
})

test('BUG-001: delete-old succeeds (the old document is really gone) + create fails → the anchor is cleared, leaving no fake address pointing at a deleted id', async () => {
  await withSeededKb({ deleteStatus: 200, manualStatus: 500 }, async ({ store, kb }) => {
    await assert.rejects(() => syncArtifactWith(store, 't1', 'a1', MD_IO), /WeKnora ingestion failed/)
    const doc = weknoraLedger(store)
    assert.equal(doc.knowledgeId, '', 'old document deleted, new one not created → keeping the old id would trick the next round into deleting a nonexistent document')
    assert.equal(doc.url, '', 'when the anchor is cleared the url is cleared with it, leaving no link to the deleted document')
    assert.equal(doc.replaced, true, 'the DELETE of this round really succeeded and the ledger must record that truthfully')
    assert.match(doc.error, /Failed to create the document/, 'the failure reason must still stay in the error slot')
    assert.deepEqual([...kb.live], [], 'old document deleted, new one not created: the base should be empty')
  })
})

test('BUG-001: when delete-old fails, abort the ingestion of this round and never create a second copy (invalidate first, then ingest)', async () => {
  // Here DELETE fails and POST could have succeeded — this is exactly how the old implementation piled the base up to two copies.
  await withSeededKb({ deleteStatus: 500, manualStatus: 200 }, async ({ store, kb }) => {
    await assert.rejects(() => syncArtifactWith(store, 't1', 'a1', MD_IO), /The old document was not deleted/)
    assert.equal(kb.calls.filter(item => item.includes('/knowledge/manual')).length, 0, 'if delete-old did not succeed, creating a new one is forbidden: with two copies coexisting the ledger can record only one and the other is a permanent orphan')
    assert.deepEqual([...kb.live], ['k-old'], 'the base still holds only the original copy, no second one')
    const doc = weknoraLedger(store)
    assert.equal(doc.knowledgeId, 'k-old', 'the anchor is kept so the next round can still delete it')
    assert.match(doc.error, /The old document was not deleted/)
  })
})

test('BUG-001: after delete-old recovers, a retry hits the old anchor and replaces it, leaving one copy in the base (no longer leaking one per retry)', async () => {
  await withSeededKb({ deleteStatus: 500, manualStatus: 200 }, async ({ store, kb }) => {
    await assert.rejects(() => syncArtifactWith(store, 't1', 'a1', MD_IO), /The old document was not deleted/)
    assert.equal(weknoraLedger(store).knowledgeId, 'k-old', 'the failed round must not lose the anchor')
    kb.control.deleteStatus = 200      // remote deletion recovers (transient 5xx / another round after an async delete task failed)
    const out = await syncArtifactWith(store, 't1', 'a1', MD_IO)
    assert.equal(out.sinks.weknora.replaced, true, 'a retry must hit the old id in the ledger and go through "replace", not "add"')
    const doc = weknoraLedger(store)
    assert.deepEqual([...kb.live], [doc.knowledgeId], 'only the copy the ledger points to remains in the base, no orphan')
    assert.equal(doc.error, '', 'this round succeeded, so the error slot must be cleared')
  })
})
