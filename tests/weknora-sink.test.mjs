// WeKnora sink: config validation, the two-step call (create document → reparse), and failures do not throw.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import { uploadToWeknora, weknoraReady } from '../src/host/weknora-sink.js'

const sink = { baseUrl: 'http://127.0.0.1:1', apiKey: 'k', tenantId: '10000', knowledgeBaseId: 'kb1' }

test('config validation: say exactly what is missing', () => {
  assert.deepEqual(weknoraReady({}), { ok: false, missing: ['baseUrl', 'apiKey', 'knowledgeBaseId'] })
  assert.equal(weknoraReady(sink).ok, true)
})

test('two-step call: create a manual document first, then trigger reparse, with the auth headers', async () => {
  const seen = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, key: req.headers['x-api-key'], tenant: req.headers['x-tenant-id'], body })
      res.setHeader('Content-Type', 'application/json')
      if (req.url.endsWith('/knowledge/manual')) return res.end(JSON.stringify({ data: { id: 'k-1' } }))
      if (req.url.endsWith('/reparse')) return res.end(JSON.stringify({ success: true }))
      res.statusCode = 404
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({
      sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` },
      title: 'REQ-2026-001 Final',
      markdown: '# Final\nContent',
    })
    assert.equal(result.ok, true)
    assert.equal(result.knowledgeId, 'k-1')
    assert.equal(result.warning, '')
    assert.equal(seen.length, 2, 'one create-document call + one reparse call')
    assert.equal(seen[0].method, 'POST')
    assert.match(seen[0].url, /\/knowledge-bases\/kb1\/knowledge\/manual$/)
    assert.equal(seen[0].key, 'k')
    assert.equal(seen[0].tenant, '10000')
    assert.equal(JSON.parse(seen[0].body).knowledge_type, 'manual')
    assert.match(seen[1].url, /\/knowledge\/k-1\/reparse$/)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('reparse failure: the document counts as written, but the warning must be clear', async () => {
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (req.url.endsWith('/knowledge/manual')) return res.end(JSON.stringify({ data: { id: 'k-2' } }))
      res.statusCode = 500
      res.end(JSON.stringify({ message: 'boom' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({ sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` }, title: 't', markdown: 'm' })
    assert.equal(result.ok, true)
    assert.match(result.warning, /reparse manually/)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('incompletely configured / unreachable: return error, do not throw', async () => {
  const missing = await uploadToWeknora({ sink: {}, title: 't', markdown: 'm' })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /not fully configured/)
  const down = await uploadToWeknora({ sink: { ...sink, baseUrl: 'http://127.0.0.1:1' }, title: 't', markdown: 'm', timeoutMs: 2000 })
  assert.equal(down.ok, false)
  assert.match(down.error, /Failed to create the document/)
})
test('idempotent: with previousKnowledgeId, delete the old one first then create the new one, and report replaced', async () => {
  const seen = []
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      seen.push(req.method + ' ' + req.url)
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'DELETE') return res.end('{}')
      if (req.url.endsWith('/knowledge/manual')) return res.end(JSON.stringify({ data: { id: 'k-new' } }))
      if (req.url.endsWith('/reparse')) return res.end('{}')
      res.statusCode = 404
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({
      sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` },
      title: 't', markdown: 'm', previousKnowledgeId: 'k-old',
    })
    assert.equal(result.ok, true)
    assert.equal(result.replaced, true)
    assert.equal(seen[0], 'DELETE /knowledge/k-old', 'delete the old document first')
    assert.equal(seen[1], 'POST /knowledge-bases/kb1/knowledge/manual')
    assert.equal(seen[2], 'POST /knowledge/k-new/reparse')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('idempotent: an old document that is already gone (404) counts as deleted, and creating the new one continues', async () => {
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'DELETE') { res.statusCode = 404; return res.end('{}') }
      if (req.url.endsWith('/knowledge/manual')) return res.end(JSON.stringify({ data: { id: 'k-2' } }))
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({ sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` }, title: 't', markdown: 'm', previousKnowledgeId: 'gone' })
    assert.equal(result.ok, true)
    assert.equal(result.replaced, true)
    assert.equal(result.warning, '')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('idempotent: report replaced even when document creation fails (the ledger uses it to decide whether the old document is already invalidated)', async () => {
  // Old delete succeeds (200) + new create fails (500): replaced must be true.
  // Without this field, doc-sync cannot tell "the old document is really gone" from "the delete never succeeded",
  // and can only keep the anchor every time - or worse, wipe it every time like BUG-001.
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'DELETE') return res.end('{}')
      if (req.url.endsWith('/knowledge/manual')) { res.statusCode = 500; return res.end(JSON.stringify({ message: 'create boom' })) }
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({ sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` }, title: 't', markdown: 'm', previousKnowledgeId: 'k-old' })
    assert.equal(result.ok, false)
    assert.equal(result.replaced, true, 'the old document was deleted, and the failure result must report that truthfully')
    assert.match(result.error, /Failed to create the document/)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('timeout: if document creation gets no response by the deadline it fails on the spot and is not treated as written (the timeout face of ruling ②)', async () => {
  /* On a real machine the worst case of "POST manual timed out" is: the remote actually created it but the id never came back, so the local side has no anchor,
     and creating again next round → the library gets one more orphan that the ledger cannot track. This residual window is **accepted** (design ruling ②),
     but "a timeout must count as a failure" must not be quietly changed to "a timeout counts as success too" - the look gets better and the books get worse.
     timeoutMs must be 1000: callJson clamps with Math.max(1000, timeoutMs), so 300 would be raised to 1000. */
  const server = createServer((req, res) => { req.resume(); res.on('error', () => {}) /* deliberately never respond */ })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({
      sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` },
      title: 't', markdown: 'm', timeoutMs: 1000,
    })
    assert.equal(result.ok, false, 'a timeout must not count as written')
    assert.match(result.error, /Failed to create the document/, 'must say which step timed out')
    assert.match(result.error, /Request timed out/, 'the wording must show it is a timeout, not an auth/parameter error')
    assert.equal(result.replaced, false, 'a first write has no old anchor, so replaced=true is not allowed')
  } finally {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
  }
})

test('idempotent: when the old document cannot be deleted (500), abort this ingest round and do not create a second copy (invalidate first, then ingest)', async () => {
  let posts = 0
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'DELETE') { res.statusCode = 500; return res.end(JSON.stringify({ message: 'nope' })) }
      if (req.url.endsWith('/knowledge/manual')) { posts += 1; return res.end(JSON.stringify({ data: { id: 'k-3' } })) }
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const result = await uploadToWeknora({ sink: { ...sink, baseUrl: `http://127.0.0.1:${port}` }, title: 't', markdown: 'm', previousKnowledgeId: 'stuck' })
    // Ingesting without confirming the old document is invalidated = two copies coexist, the ledger can record only one, and the other can never be deleted (BUG-001).
    assert.equal(result.ok, false, 'a failed delete of the old document must fail on the spot, not "succeed at creating and pretend nothing happened"')
    assert.equal(result.replaced, false)
    assert.match(result.error, /The old document was not deleted/)
    assert.match(result.error, /nothing was ingested this round/, 'it must be visible that nothing was written this round')
    assert.equal(posts, 0, 'must not POST a new document after the delete failed')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
