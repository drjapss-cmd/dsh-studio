// Next batch: WeKnora probing (including the integration health channel) + whole-suite regression moved to background execution.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { probeWeknora } from '../src/host/weknora-sink.js'
import { healthReport } from '../src/host/integrations.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const SINK = { baseUrl: 'http://kb.example.com/api/v1', apiKey: 'k1', tenantId: '10000', knowledgeBaseId: 'kb-1' }

const stubFetch = reply => {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    const { status = 200, body = '{}' } = reply
    return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }
  }
  return { fn, calls }
}

test('probeWeknora: fully configured + the knowledge base is in the list -> ok', async () => {
  const { fn, calls } = stubFetch({ status: 200, body: { data: [{ id: 'kb-1', name: 'Deliverables' }] } })
  const out = await probeWeknora({ sink: SINK, fetchImpl: fn })
  assert.equal(out.ok, true)
  assert.equal(out.knowledgeBaseFound, true)
  assert.equal(calls[0].url, 'http://kb.example.com/api/v1/knowledge-bases', 'read-only listing, writes nothing')
  assert.equal(calls[0].init.headers['X-API-Key'], 'k1')
  assert.equal(calls[0].init.headers['X-Tenant-ID'], '10000')
})

test('probeWeknora: 401 says it is a Key problem; a knowledge base missing from the list is reported honestly', async () => {
  const denied = await probeWeknora({ sink: SINK, fetchImpl: stubFetch({ status: 401, body: { message: 'invalid api key' } }).fn })
  assert.equal(denied.ok, false)
  assert.match(denied.error, /API key/)

  const missing = await probeWeknora({ sink: SINK, fetchImpl: stubFetch({ status: 200, body: { data: [{ id: 'kb-2' }] } }).fn })
  assert.equal(missing.ok, true, 'a working URL and Key count as connected')
  assert.equal(missing.knowledgeBaseFound, false, 'but it must say the target knowledge base is not visible')
  assert.match(missing.error, /cannot see knowledge base kb-1/)
})

test('probeWeknora: sends no request when not fully configured', async () => {
  const { fn, calls } = stubFetch({ status: 200, body: {} })
  const out = await probeWeknora({ sink: { baseUrl: '', apiKey: '', knowledgeBaseId: '' }, fetchImpl: fn })
  assert.equal(out.ok, false)
  assert.match(out.error, /not fully configured/)
  assert.equal(calls.length, 0)
})

test('integration health has a WeKnora channel (previously a wrong entry still showed green forever)', () => {
  const report = healthReport()
  const channels = (report.channels ?? report.rows ?? []).map(item => item.channel)
  assert.ok(channels.includes('weknora'), `the channel list must contain weknora: ${channels.join(',')}`)
})

test('/docs/test: the probe result must be written into integration health; the response does not print the Key', () => {
  const route = source('src/host/routes/connect.js')
  assert.match(route, /import \{ probeWeknora \} from '\.\.\/weknora-sink\.js'/)
  assert.match(route, /markHealth\('weknora', healthy \? 'ok' : 'fail'/)
  assert.match(route, /host\.sendJson\(res, 200, \{ ok: healthy, \.\.\.result \}\)/)
})

test('the document sink panel has "Test connection" and says it tests the saved connection', () => {
  const panel = source('web/src/studio/panels/integrations.js')
  assert.match(panel, /'data-docs-test': ''/)
  assert.match(panel, /api\('\/docs\/test', \{\}\)/)
  assert.match(panel, /Save first, then test/)
  assert.match(panel, /'data-docs-test-note': ''/)
})

test('/tests/run: runs in the background by default with 202; only wait:true is synchronous (same convention as /task/quality)', () => {
  const route = source('src/host/routes/tasks.js')
  assert.match(route, /if \(body\.wait !== true\) \{/)
  assert.match(route, /host\.sendJson\(res, 202, \{ ok: true, queued: true/)
  assert.match(route, /void runSuite\(store, options\)\.catch\(/)
  assert.match(route, /const result = await runSuite\(store, options\)/, 'wait:true is still synchronous')
})
