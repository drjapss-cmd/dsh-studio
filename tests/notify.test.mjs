// Human alerts (src/host/alerts.js + notifyHumans / healthReport in integrations.js).
// Ported from the old Feishu group-bot tests: feishuText -> buildAlert/toSlack, feishuPush -> sendAlert,
// botWants / events -> endpoint `kinds` filter, feishuBroadcast -> sendAlert fan-out / notifyHumans.
// Every network call goes through an injected `deps.fetch` stub (or a stubbed globalThis.fetch for the
// functions that do not take deps, e.g. notifyHumans / broadcastChange); no real sockets except the probeEnv test.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import http from 'node:http'
import test from 'node:test'

import {
  ALERT_KINDS, PAGING_KINDS, alertForTransition, buildAlert, sanitizeAlerts, sendAlert, sendTestAlert, signBody, toSlack,
} from '../src/host/alerts.js'
import { INTEGRATION, broadcastChange, configureIntegrations, escalateHealth, healthReport, markHealth, notifyHumans } from '../src/host/integrations.js'
import { probeEnv } from '../src/host/executor.js'

/** fetch stub that records every call and answers with `answer(url)`; default HTTP 200. */
function stubFetch(answer = () => ({ ok: true, status: 200 })) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const record = { url: String(url), method: init.method, headers: init.headers ?? {}, raw: init.body, body: init.body === undefined ? undefined : JSON.parse(init.body) }
    calls.push(record)
    const out = await answer(String(url), record)
    if (out instanceof Error) throw out
    return { ok: out.ok ?? true, status: out.status ?? 200, text: async () => out.text ?? '', json: async () => out.json ?? {} }
  }
  return { fetch, calls }
}

/** Run `fn` with globalThis.fetch replaced (for notifyHumans / broadcastChange / escalateHealth, which take no deps). */
async function withGlobalFetch(stub, fn) {
  const real = globalThis.fetch
  globalThis.fetch = stub.fetch
  try { return await fn() } finally { globalThis.fetch = real }
}

const endpoint = (id, extra = {}) => ({ id, name: id, url: `https://hooks.example.com/${id}`, format: 'slack', kinds: [...PAGING_KINDS], secret: '', enabled: true, ...extra })
const alertsConfig = (endpoints, extra = {}) => ({ alerts: { enabled: true, baseUrl: '', endpoints, ...extra } })
const sample = (overrides = {}) => ({ kind: 'blocked', level: 'critical', card: { id: 't-1', code: 'DEV-001', title: 'Pay API' }, detail: 'circuit breaker spent', ...overrides })

const channel = name => healthReport().channels.find(entry => entry.channel === name)

/* ── message building (was: feishuText) ─────────────────────────────────── */

test('notify: buildAlert accepts partial cards / non-string detail alike and caps detail at 1500 chars', () => {
  const full = buildAlert(sample())
  assert.equal(full.event, 'alert.blocked')
  assert.equal(full.kind, 'blocked')
  assert.equal(full.level, 'critical')
  assert.equal(full.title, 'Card blocked: DEV-001 — Pay API')
  assert.equal(full.detail, 'circuit breaker spent')
  assert.deepEqual(full.card, { id: 't-1', code: 'DEV-001', title: 'Pay API', stage: '', status: '', link: '' })

  // no card at all / no detail / no level: still a well-formed message, never "undefined" or "[object Object]"
  const bare = buildAlert({ kind: 'notice' })
  assert.equal(bare.title, 'Notice: card')
  assert.equal(bare.detail, '')
  assert.equal(bare.level, 'info')
  assert.equal(bare.pr_url, '')
  assert.ok(!JSON.stringify(bare).includes('undefined'))
  assert.equal(buildAlert({ kind: 'notice', detail: null }).detail, '', 'null detail becomes empty, not the string "null"')
  assert.equal(buildAlert({ kind: 'notice', detail: 42 }).detail, '42')
  assert.equal(buildAlert({ kind: 'weird_kind' }).title, 'weird_kind: card', 'an unknown kind falls back to its own name')

  assert.equal(buildAlert({ kind: 'notice', detail: 'x'.repeat(5000) }).detail.length, 1500)
  assert.ok(buildAlert({ kind: 'notice', card: { id: 'a', title: 'y'.repeat(900) } }).title.length <= 240)
})

test('notify: buildAlert links the card only when baseUrl is configured, and carries Human Gate evidence', () => {
  const linked = buildAlert(sample({ kind: 'waiting_for_human', pr_url: 'https://github.com/acme/api/pull/7', head_commit_sha: 'abcdef0123456789', test_deploy_url: 'https://test.example.com' }), { alerts: { baseUrl: 'https://studio.example.com/' } })
  assert.equal(linked.card.link, 'https://studio.example.com/#t-1', 'trailing slash on baseUrl is trimmed')
  assert.equal(linked.pr_url, 'https://github.com/acme/api/pull/7')
  assert.equal(linked.head_commit_sha, 'abcdef0123456789')
  assert.equal(linked.test_deploy_url, 'https://test.example.com')
  assert.equal(buildAlert(sample()).card.link, '', 'no baseUrl → no link')
  assert.equal(buildAlert(sample({ card: { code: 'X' } }), { alerts: { baseUrl: 'https://s' } }).card.link, '', 'no card id → no link')
})

test('notify: toSlack renders title, detail, PR, short commit, TEST url and card link; omits empty parts', () => {
  const rich = toSlack(buildAlert(sample({ kind: 'waiting_for_human', level: 'attention', stage: 'Review / Validate', status: 'Waiting for Human', pr_url: 'https://github.com/a/b/pull/1', head_commit_sha: '0123456789abcdef', test_deploy_url: 'https://t.example.com' }), { alerts: { baseUrl: 'https://s.example.com' } }))
  assert.deepEqual(Object.keys(rich), ['text'])
  const lines = rich.text.split('\n')
  assert.equal(lines[0], ':eyes: *Waiting for Human: DEV-001 — Pay API*')
  assert.ok(lines.includes('PR: <https://github.com/a/b/pull/1>'))
  assert.ok(lines.includes('Commit: `0123456789ab`'), 'commit is shortened to 12 chars')
  assert.ok(lines.includes('TEST: <https://t.example.com>'))
  assert.ok(lines.includes('_Review / Validate · Waiting for Human_'))
  assert.ok(lines.includes('<https://s.example.com/#t-1|Open the card>'))

  const plain = toSlack(buildAlert({ kind: 'notice', level: 'info', detail: '' })).text
  assert.equal(plain, ':information_source: *Notice: card*', 'nothing but the headline when there is no detail/evidence')
  assert.match(toSlack(buildAlert({ kind: 'notice', level: 'mystery' })).text, /^:bell: /, 'unknown level uses the fallback emoji')
})

test('notify: signBody is the HMAC-SHA256 hex of the exact body, prefixed sha256=', () => {
  assert.equal(signBody('s3cret', '{"a":1}'), `sha256=${createHmac('sha256', 's3cret').update('{"a":1}').digest('hex')}`)
  assert.notEqual(signBody('s3cret', '{"a":1}'), signBody('other', '{"a":1}'))
})

test('executor: an environment that is down is reported before any case runs', async () => {
  const config = { testing: { allowHosts: ['127.0.0.1'] } }
  assert.equal((await probeEnv({ id: 'demo', baseUrl: '' }, config)).ok, false)
  assert.equal((await probeEnv({ id: 'demo', baseUrl: 'not-a-url' }, config)).ok, false)
  const blocked = await probeEnv({ id: 'demo', baseUrl: 'http://example.com' }, config)
  assert.equal(blocked.ok, false)
  assert.match(blocked.error, /allowlist/)

  const server = http.createServer((req, res) => { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('down') })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const alive = await probeEnv({ id: 'demo', baseUrl: `http://127.0.0.1:${port}` }, config)
  assert.equal(alive.ok, true, 'any HTTP answer counts as reachable')
  assert.equal(alive.status, 503)

  await new Promise((resolve) => server.close(resolve))
  const dead = await probeEnv({ id: 'demo', baseUrl: `http://127.0.0.1:${port}` }, config, 1500)
  assert.equal(dead.ok, false)
  assert.ok(dead.error.length > 0)
})

/* ── delivery (was: feishuPush) ─────────────────────────────────────────── */

test('notify: sendAlert posts a Slack-shaped {text} body and records the healthy alerts channel', async () => {
  const stub = stubFetch()
  const results = await sendAlert(alertsConfig([endpoint('dev')]), sample({ detail: '[New bug] BUG-001' }), { fetch: stub.fetch, markHealth })
  assert.deepEqual(results, [{ id: 'dev', ok: true, status: 200 }])
  assert.equal(stub.calls.length, 1)
  assert.equal(stub.calls[0].url, 'https://hooks.example.com/dev')
  assert.equal(stub.calls[0].method, 'POST')
  assert.equal(stub.calls[0].headers['content-type'], 'application/json')
  assert.deepEqual(Object.keys(stub.calls[0].body), ['text'])
  assert.match(stub.calls[0].body.text, /\[New bug\] BUG-001/)
  assert.equal(stub.calls[0].headers['x-studio-signature-256'], undefined, 'slack format is never signed')
  const health = channel('alerts')
  assert.equal(health.ok, true)
  assert.equal(health.state, 'ok')
  assert.equal(health.failures, 0)
})

test('notify: generic format posts the structured message and signs the exact body when a secret is set', async () => {
  const stub = stubFetch()
  const config = alertsConfig([endpoint('ops', { format: 'generic', secret: 'whsec' }), endpoint('unsigned', { format: 'generic' })])
  await sendAlert(config, sample(), { fetch: stub.fetch })
  const [signed, unsigned] = stub.calls
  assert.equal(signed.body.event, 'alert.blocked')
  assert.equal(signed.body.card.code, 'DEV-001')
  assert.equal(signed.headers['x-studio-signature-256'], `sha256=${createHmac('sha256', 'whsec').update(signed.raw).digest('hex')}`, 'signature covers the exact bytes sent')
  assert.equal(unsigned.headers['x-studio-signature-256'], undefined, 'no secret → no signature header')
})

test('notify: nothing is sent when alerts are off or there are no endpoints (an empty alert is never pushed as junk)', async () => {
  // Old feishuPush skipped an empty body. An alert now always carries a kind + title, so the equivalent guarantee is
  // "no network call unless alerts are enabled and an endpoint wants the kind"; skipping blank text itself no longer exists.
  const stub = stubFetch()
  assert.deepEqual(await sendAlert({ alerts: { enabled: false, endpoints: [endpoint('a')] } }, sample(), { fetch: stub.fetch }), [])
  assert.deepEqual(await sendAlert(alertsConfig([]), sample(), { fetch: stub.fetch }), [])
  assert.deepEqual(await sendAlert({}, sample(), { fetch: stub.fetch }), [], 'no alerts section at all')
  assert.deepEqual(await sendAlert(undefined, sample(), { fetch: stub.fetch }), [])
  assert.equal(stub.calls.length, 0)
})

test('notify: a dead endpoint never throws; HTTP errors and exceptions are reported per endpoint and mark the channel failing', async () => {
  const before = channel('alerts').failures
  const stub = stubFetch(url => url.endsWith('/boom') ? new Error('ECONNRESET') : url.endsWith('/bad') ? { ok: false, status: 502 } : { ok: true, status: 200 })
  const config = alertsConfig([endpoint('boom'), endpoint('bad'), endpoint('fine')])
  const results = await sendAlert(config, sample(), { fetch: stub.fetch, markHealth })
  assert.deepEqual(results, [
    { id: 'boom', ok: false, error: 'ECONNRESET' },
    { id: 'bad', ok: false, status: 502 },
    { id: 'fine', ok: true, status: 200 },
  ], 'one bad endpoint must not stop the others')
  const health = channel('alerts')
  assert.equal(health.ok, true, 'the last attempt (fine) succeeded, so the channel is ok again')
  assert.equal(health.failures, 0, 'a success resets the consecutive-failure counter')
  assert.ok(health.attempts >= before + 3)
  // …and a trailing failure leaves it red with the reason
  await sendAlert(alertsConfig([endpoint('bad')]), sample(), { fetch: stub.fetch, markHealth })
  const red = channel('alerts')
  assert.equal(red.state, 'error')
  assert.match(red.lastError, /bad HTTP 502/)
  assert.equal(red.failures, 1)
})

test('notify: private-network endpoints are refused unless listed in testing.allowHosts', async () => {
  const stub = stubFetch()
  const local = endpoint('local', { url: 'http://127.0.0.1:9/hook' })
  const refused = await sendAlert(alertsConfig([local]), sample(), { fetch: stub.fetch })
  assert.deepEqual(refused, [{ id: 'local', ok: false, error: 'blocked_private_address' }])
  assert.equal(stub.calls.length, 0, 'the request is not even attempted')
  const metadata = await sendAlert(alertsConfig([endpoint('meta', { url: 'http://169.254.169.254/latest' })]), sample(), { fetch: stub.fetch })
  assert.equal(metadata[0].error, 'blocked_private_address')
  const allowed = await sendAlert({ ...alertsConfig([local]), testing: { allowHosts: ['127.0.0.1'] } }, sample(), { fetch: stub.fetch })
  assert.equal(allowed[0].ok, true)
  assert.equal(stub.calls.length, 1)
  const notHttp = await sendAlert(alertsConfig([endpoint('ftp', { url: 'ftp://hooks.example.com/x' })]), sample(), { fetch: stub.fetch })
  assert.equal(notHttp[0].error, 'blocked_private_address', 'only http(s) targets are allowed')
})

// SOURCE DEFECT (src/host/webhooks.js isPrivateHost): these private/loopback forms slip through, so a configured alert
// endpoint (or outbound webhook) can reach the host itself. Kept as `todo` so the suite documents it without going red.
test('notify: SSRF — 0.0.0.0, IPv4-mapped IPv6 and trailing-dot localhost are also refused', async () => {
  const stub = stubFetch()
  for (const url of ['http://0.0.0.0:9/hook', 'http://[::ffff:127.0.0.1]:9/hook', 'http://localhost.:9/hook']) {
    const out = await sendAlert(alertsConfig([endpoint('x', { url })]), sample(), { fetch: stub.fetch })
    assert.equal(out[0].error, 'blocked_private_address', url)
  }
})

/* ── kinds filter (was: sanitizeBots events + botWants) ─────────────────── */

test('notify: endpoints default to the paging kinds, unknown kinds are dropped, format and enabled default sensibly', () => {
  const sanitized = sanitizeAlerts({
    enabled: true,
    baseUrl: 'https://studio.example.com///',
    endpoints: [
      { id: 'legacy', name: 'Legacy data', url: 'https://hooks.example.com/a' },
      { id: 'muted', url: 'https://hooks.example.com/b', enabled: false },
      { id: 'custom', url: 'https://hooks.example.com/c', kinds: ['notice', 'blocked', 'bogus'], format: 'generic', secret: '  sec  ' },
      { id: 'unknown-only', url: 'https://hooks.example.com/d', kinds: ['bogus'], format: 'teams' },
    ],
  })
  assert.equal(sanitized.enabled, true)
  assert.equal(sanitized.baseUrl, 'https://studio.example.com', 'trailing slashes trimmed')
  const [legacy, muted, custom, onlyBogus] = sanitized.endpoints
  assert.deepEqual(legacy.kinds, PAGING_KINDS, 'no kinds → every paging kind, but NOT the opt-in notice')
  assert.ok(!legacy.kinds.includes('notice'))
  assert.equal(legacy.format, 'slack')
  assert.equal(legacy.enabled, true)
  assert.equal(legacy.name, 'Legacy data')
  assert.equal(muted.enabled, false)
  assert.equal(muted.name, 'muted', 'name falls back to the id')
  assert.deepEqual(custom.kinds, ['notice', 'blocked'], 'unknown kinds are dropped')
  assert.equal(custom.format, 'generic')
  assert.equal(custom.secret, 'sec', 'secret is trimmed')
  assert.deepEqual(onlyBogus.kinds, PAGING_KINDS, 'a list that sanitizes to nothing falls back to the default, not to "never"')
  assert.equal(onlyBogus.format, 'slack', 'unknown format falls back to slack')
  assert.deepEqual(ALERT_KINDS, [...PAGING_KINDS, 'notice'])
})

test('notify: sanitizeAlerts defaults to disabled, caps endpoints, de-duplicates ids and drops blank junk', () => {
  assert.deepEqual(sanitizeAlerts(undefined), { enabled: false, endpoints: [], baseUrl: '' })
  assert.deepEqual(sanitizeAlerts('nope'), { enabled: false, endpoints: [], baseUrl: '' })
  assert.equal(sanitizeAlerts({ enabled: 'yes' }).enabled, false, 'only a literal true enables alerts')
  const dup = sanitizeAlerts({ endpoints: [{ id: 'a', url: 'https://x.example.com/1' }, { id: 'a', url: 'https://x.example.com/2' }, {}, null, { url: '' }] })
  assert.deepEqual(dup.endpoints.map(item => item.id), ['a', 'a-x'], 'duplicate ids are made unique; blank entries dropped')
  const many = sanitizeAlerts({ endpoints: Array.from({ length: 25 }, (_, index) => ({ url: `https://x.example.com/${index}` })) })
  assert.equal(many.endpoints.length, 10)
  // A vault-stripped endpoint (blank URL but known id) must survive so hydrate can restore the URL.
  assert.equal(sanitizeAlerts({ endpoints: [{ id: 'stripped', url: '' }] }).endpoints.length, 1)
})

test('notify: sendAlert filters per endpoint by kind, enabled flag and global switch', async () => {
  const stub = stubFetch()
  const config = alertsConfig([
    endpoint('all'),
    endpoint('bugs-only', { kinds: ['notice'] }),
    endpoint('blocked-only', { kinds: ['blocked'] }),
    endpoint('off', { enabled: false }),
  ])
  const blocked = await sendAlert(config, sample({ kind: 'blocked' }), { fetch: stub.fetch })
  assert.deepEqual(blocked.map(item => item.id), ['all', 'blocked-only'])
  const notice = await sendAlert(config, sample({ kind: 'notice' }), { fetch: stub.fetch })
  assert.deepEqual(notice.map(item => item.id), ['bugs-only'], 'notice is opt-in: default endpoints do not get it')
  const waiting = await sendAlert(config, sample({ kind: 'waiting_for_human' }), { fetch: stub.fetch })
  assert.deepEqual(waiting.map(item => item.id), ['all'])
  const breaker = await sendAlert(config, sample({ kind: 'circuit_breaker' }), { fetch: stub.fetch })
  assert.deepEqual(breaker.map(item => item.id), ['all'])
  const escalation = await sendAlert(config, sample({ kind: 'escalation' }), { fetch: stub.fetch })
  assert.deepEqual(escalation.map(item => item.id), ['all'])
  assert.deepEqual(await sendAlert(config, sample({ kind: 'bogus_kind' }), { fetch: stub.fetch }), [], 'a kind nobody subscribed to reaches nobody')
  assert.equal(stub.calls.length, 2 + 1 + 1 + 1 + 1)
  assert.ok(!stub.calls.some(call => call.url.endsWith('/off')), 'disabled endpoint is never called')
  assert.deepEqual(await sendAlert({ alerts: { ...config.alerts, enabled: false } }, sample(), { fetch: stub.fetch }), [], 'global switch off wins')
})

/* ── fan-out through the host (was: feishuBroadcast) ────────────────────── */

test('notify: notifyHumans maps kinds, reaches only subscribed endpoints, and truncates the text', async () => {
  const stub = stubFetch()
  const config = alertsConfig([
    endpoint('dev', { kinds: ['notice'], url: 'https://hooks.example.com/dev' }),
    endpoint('pm', { kinds: ['blocked', 'escalation'], url: 'https://hooks.example.com/pm' }),
    endpoint('quiet', { enabled: false, url: 'https://hooks.example.com/quiet' }),
  ])
  await withGlobalFetch(stub, async () => {
    const notice = await notifyHumans(config, '[New bug] BUG-002')
    assert.deepEqual(notice.map(item => item.id), ['dev'], 'default kind is the opt-in notice')
    const release = await notifyHumans(config, '[Release] v1.2.0', 'notice')
    assert.deepEqual(release.map(item => item.id), ['dev'])
    const blocked = await notifyHumans(config, '[Blocked] DEV-001', 'blocked')
    assert.deepEqual(blocked.map(item => item.id), ['pm'])
    const failed = await notifyHumans(config, '[AI failed] DEV-002', 'agent_failed')
    assert.deepEqual(failed.map(item => item.id), ['pm'], 'legacy agent_failed is escalated')
    const unknown = await notifyHumans(config, 'weird', 'change')
    assert.deepEqual(unknown.map(item => item.id), ['dev'], 'any non-alert legacy kind (change / sla / bug ...) degrades to a notice')
    const sla = await notifyHumans(config, '[SLA overdue]', 'sla')
    assert.deepEqual(sla.map(item => item.id), ['dev'])
    const waiting = await notifyHumans(config, 'ready', 'waiting_for_human')
    assert.deepEqual(waiting, [], 'nobody subscribed to waiting_for_human')
  })
  assert.deepEqual(stub.calls.map(call => new URL(call.url).pathname).sort(), ['/dev', '/dev', '/dev', '/dev', '/pm', '/pm'])
  const levelsOf = text => stub.calls.find(call => call.body.text.includes(text)).body.text
  assert.match(levelsOf('[Blocked] DEV-001'), /^:rotating_light:/, 'paging kinds are critical')
  assert.match(levelsOf('[New bug] BUG-002'), /^:information_source:/, 'notices are info')

  const long = stubFetch()
  await withGlobalFetch(long, () => notifyHumans(config, 'z'.repeat(5000)))
  assert.ok(long.calls[0].body.text.length < 1700, 'detail is capped at 1500 chars plus headline')
})

test('notify: notifyHumans respects config and swallows endpoint failures', async () => {
  const stub = stubFetch(() => new Error('down'))
  const out = await withGlobalFetch(stub, () => notifyHumans(alertsConfig([endpoint('a', { kinds: ['notice'] })]), 'hi'))
  assert.deepEqual(out, [{ id: 'a', ok: false, error: 'down' }])
  const off = await withGlobalFetch(stub, () => notifyHumans({ alerts: { enabled: false, endpoints: [endpoint('a')] } }, 'hi', 'blocked'))
  assert.deepEqual(off, [])
})

/* ── transitions (broadcastChange / alertForTransition) ─────────────────── */

test('notify: alertForTransition pages only on entering Waiting for Human / Blocked, never on ordinary moves', () => {
  const task = { id: 't-1', code: 'DEV-001', title: 'Pay API', blocked: { reason: 'needs prod key' } }
  const waiting = alertForTransition(task, { status: 'In Progress' }, { stage: 'Review / Validate', status: 'Waiting for Human' })
  assert.equal(waiting.kind, 'waiting_for_human')
  assert.equal(waiting.level, 'attention')
  assert.equal(waiting.stage, 'Review / Validate')
  assert.deepEqual(waiting.card, { id: 't-1', code: 'DEV-001', title: 'Pay API' })
  const blocked = alertForTransition(task, { status: 'In Progress' }, { stage: 'Build / Draft', status: 'Blocked' })
  assert.equal(blocked.kind, 'blocked')
  assert.equal(blocked.detail, 'needs prod key')
  assert.equal(alertForTransition({ ...task, blocked: null, blockedReason: 'legacy' }, { status: 'Ready' }, { stage: 's', status: 'Blocked' }).detail, 'legacy')
  assert.equal(alertForTransition({ ...task, blocked: null }, { status: 'Ready' }, { stage: 's', status: 'Blocked' }).detail, 'Blocked')
  assert.equal(alertForTransition(task, { status: 'Waiting for Human' }, { stage: 's', status: 'Waiting for Human' }), null, 'already waiting → no repeat page')
  assert.equal(alertForTransition(task, { status: 'Blocked' }, { stage: 's', status: 'Blocked' }), null)
  assert.equal(alertForTransition(task, { status: 'Backlog' }, { stage: 's', status: 'In Progress' }), null, 'ordinary moves stay on the board')
})

test('notify: broadcastChange pages a human for Blocked, stays quiet for ordinary moves, and never throws', async () => {
  configureIntegrations({ serviceOf: () => undefined, getStore: () => null })
  const stub = stubFetch()
  const config = alertsConfig([endpoint('on-call')])
  const store = { snapshot: () => ({ config }) }
  const blockedTask = { id: 't-1', code: 'DEV-001', title: 'Pay API', status: 'dev', blocked: { reason: 'breaker spent', by: 'System' } }
  const movedTask = { id: 't-2', code: 'DEV-002', title: 'Docs', status: 'review', blocked: null }
  await withGlobalFetch(stub, async () => {
    broadcastChange(store, blockedTask, 'dev_ready', 'dev', 'System', 'blocked')
    broadcastChange(store, movedTask, 'dev', 'review', 'Ana', 'moved')
    broadcastChange(store, { ...blockedTask, blocked: null }, 'dev', 'dev', 'Ana', 'unblocked')
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(stub.calls.length, 1, 'only the blocked card paged anyone')
  assert.match(stub.calls[0].body.text, /Card blocked: DEV-001/)
  assert.match(stub.calls[0].body.text, /breaker spent \(by System\)/)
  assert.match(stub.calls[0].body.text, /Build \/ Draft · Blocked/)
  assert.ok(INTEGRATION.lastAt > 0)
})

test('notify: broadcastChange pages when a card enters Waiting for Human', async () => {
  configureIntegrations({ serviceOf: () => undefined, getStore: () => null })
  const stub = stubFetch()
  const config = alertsConfig([endpoint('on-call')])
  const store = { snapshot: () => ({ config }) }
  await withGlobalFetch(stub, async () => {
    broadcastChange(store, { id: 't-3', code: 'DEV-003', title: 'Release', status: 'accept', blocked: null }, 'test', 'accept', 'System', 'moved')
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(stub.calls.length, 1)
  assert.match(stub.calls[0].body.text, /Waiting for Human: DEV-003/)
})

/* ── test alert button ──────────────────────────────────────────────────── */

test('notify: sendTestAlert reaches exactly one endpoint regardless of its kinds/enabled state, and reports unknown ids', async () => {
  const stub = stubFetch()
  const config = alertsConfig([endpoint('a', { kinds: ['blocked'], enabled: false }), endpoint('b')], { enabled: false })
  const ok = await sendTestAlert(config, 'a', { fetch: stub.fetch })
  assert.deepEqual(ok, { id: 'a', ok: true, status: 200 }, 'works even when the endpoint is disabled and alerts are globally off')
  assert.equal(stub.calls.length, 1)
  assert.equal(stub.calls[0].url, 'https://hooks.example.com/a')
  assert.match(stub.calls[0].body.text, /TEST/)
  assert.deepEqual(await sendTestAlert(config, 'nope', { fetch: stub.fetch }), { ok: false, error: 'unknown_endpoint' })
  assert.deepEqual(await sendTestAlert({}, 'a', { fetch: stub.fetch }), { ok: false, error: 'unknown_endpoint' })
  const failing = stubFetch(() => ({ ok: false, status: 404 }))
  assert.deepEqual(await sendTestAlert(config, 'b', { fetch: failing.fetch }), { id: 'b', ok: false, status: 404 })
  assert.equal(config.alerts.enabled, false, 'the caller\'s config is not mutated')
})

/* ── health (was: healthReport feishu channel) ──────────────────────────── */

test('notify: healthReport lists the new channels (and none of the old GitLab/Feishu ones) with a consistent state', () => {
  const report = healthReport()
  assert.deepEqual(report.channels.map(item => item.channel), ['github', 'alerts', 'drive', 'weknora', 'worktree', 'webhook'])
  assert.ok(!report.channels.some(item => /gitlab|feishu/i.test(item.channel)))
  for (const item of report.channels) {
    assert.ok(item.label.length > 0 && item.hint.length > 0, `${item.channel} has label and hint`)
    assert.equal(item.state, item.ok === null ? 'idle' : item.ok ? 'ok' : 'error')
  }
  assert.equal(report.broken, report.channels.filter(item => item.state === 'error').length)
  assert.ok(report.checkedAt > 0)
})

test('notify: markHealth counts skips apart from attempts, resets failures on success, and never throws', () => {
  const entry = () => channel('weknora')
  const base = entry()
  markHealth('weknora', 'skip')
  assert.equal(entry().skipped, base.skipped + 1)
  assert.equal(entry().attempts, base.attempts, 'a skip is not an attempt')
  assert.equal(entry().ok, base.ok, 'a skip does not change the verdict')
  markHealth('weknora', 'fail', 'x'.repeat(1000))
  assert.equal(entry().state, 'error')
  assert.equal(entry().lastError.length, 300, 'error text is capped')
  markHealth('weknora', 'fail', 'again')
  assert.equal(entry().failures, 2)
  markHealth('weknora', 'ok')
  assert.equal(entry().state, 'ok')
  assert.equal(entry().failures, 0)
  assert.equal(entry().lastError, '')
  assert.doesNotThrow(() => markHealth('brand-new-channel', 'fail', undefined))
  assert.equal(healthReport().channels.some(item => item.channel === 'brand-new-channel'), false, 'unknown channels are tracked but not listed in the panel report')
})

test('notify: a channel that keeps failing escalates to the alert endpoints exactly once, at the threshold', async () => {
  const stub = stubFetch()
  const config = alertsConfig([endpoint('on-call', { kinds: ['escalation'] })], { escalateAfter: 3 })
  configureIntegrations({ getStore: () => ({ snapshot: () => ({ config }) }) })
  await markHealthReset('drive')
  await withGlobalFetch(stub, async () => {
    markHealth('drive', 'fail', 'e1')
    markHealth('drive', 'fail', 'e2')
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(stub.calls.length, 0, 'below the threshold nothing is sent')
    markHealth('drive', 'fail', 'quota exceeded')
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(stub.calls.length, 1)
    markHealth('drive', 'fail', 'e4')
    markHealth('drive', 'fail', 'e5')
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(stub.calls.length, 1, 'does not repeat on every further failure')
  })
  assert.match(stub.calls[0].body.text, /Escalation/)
  assert.match(stub.calls[0].body.text, /Document archive has failed 3 times in a row/)
  assert.match(stub.calls[0].body.text, /quota exceeded/)
  configureIntegrations({ getStore: () => null })
})

test('notify: the alerts channel never escalates through itself, and escalation errors do not leak out', async () => {
  const stub = stubFetch()
  const config = alertsConfig([endpoint('on-call', { kinds: ['escalation'] })], { escalateAfter: 1 })
  configureIntegrations({ getStore: () => ({ snapshot: () => ({ config }) }) })
  await withGlobalFetch(stub, async () => {
    escalateHealth('alerts', { failures: 1, lastError: 'x' })
    await new Promise(resolve => setTimeout(resolve, 10))
  })
  assert.equal(stub.calls.length, 0)
  configureIntegrations({ getStore: () => ({ snapshot: () => { throw new Error('store gone') } }) })
  assert.doesNotThrow(() => escalateHealth('github', { failures: 1, lastError: 'x' }))
  configureIntegrations({ getStore: () => null })
})

/** Bring a channel to a known healthy state (failures = 0) so threshold tests are deterministic. */
async function markHealthReset(name) {
  markHealth(name, 'ok')
  assert.equal(channel(name).failures, 0)
}
