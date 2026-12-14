// GitHub integration (src/host/github.js): the safety choke point, signature checks, CI folding,
// PR → card matching, TEST deploy and request plumbing. Everything runs against an injected `deps.fetch`; no network.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'

import {
  DEFAULT_PROTECTED, GithubError, branchNameFor, cardIdFromPr, commentOnPullRequest, createBranch, defaultGithubConfig, foldCiStatus,
  getCiStatus, githubReady, githubRequest, guardRequest, listOpenPullRequests, matchPrToCard, normalizePr, openPullRequest, parseWebhook,
  postCommitStatus, sanitizeGithub, sanitizeTestDeploy, testDeployConfigured, triggerTestDeploy, verifySignature,
} from '../src/host/github.js'
import { mergePullRequest } from '../src/host/integrations.js'
import { sha } from './helpers/p02.mjs'

/** fetch stub: records calls, answers with `answer(url, call)` ({ status, json, text }) or throws an Error. */
function stubFetch(answer = () => ({ status: 200, json: {} })) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method, headers: init.headers ?? {}, raw: init.body, body: init.body === undefined ? undefined : JSON.parse(init.body) }
    calls.push(call)
    const out = await answer(call.url, call)
    if (out instanceof Error) throw out
    const status = out.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => out.text ?? JSON.stringify(out.json ?? {}),
      json: async () => out.json ?? {},
    }
  }
  return { fetch, calls }
}

const project = (extra = {}) => ({ id: 'gh-1', name: 'api', repo: 'acme/api', baseBranch: 'main', token: 'ghp_proj', prMode: 'draft', e2eWorkflow: '', testDeploy: sanitizeTestDeploy(null), ...extra })
const config = (extra = {}) => ({ github: { ...defaultGithubConfig(), token: 'ghp_global', ...extra } })

const refusal = code => err => err instanceof GithubError && err.code === code && err.status === 403

/* ── guardRequest: the choke point ──────────────────────────────────────── */

test('guardRequest: refuses every way of merging a pull request', () => {
  assert.throws(() => guardRequest('PUT', '/pulls/1/merge'), refusal('merge_forbidden'))
  assert.throws(() => guardRequest('put', '/pulls/123/merge'), refusal('merge_forbidden'), 'method case is irrelevant')
  assert.throws(() => guardRequest('POST', '/pulls/1/merge'), refusal('merge_forbidden'), 'any verb on a merge endpoint')
  assert.throws(() => guardRequest('PUT', '/pulls/1/merge?sha=abc'), refusal('merge_forbidden'), 'query string does not hide it')
  assert.throws(() => guardRequest('POST', '/merges', DEFAULT_PROTECTED, { base: 'main', head: 'feature' }), refusal('merge_forbidden'), 'the branch-merge endpoint')
  assert.throws(() => guardRequest('POST', '/branches/main/merge'), refusal('merge_forbidden'), 'anything ending in /merge is refused')
  assert.throws(() => guardRequest('POST', '/pulls/9/merge', ['nothing-protected']), refusal('merge_forbidden'), 'independent of the protected-branch list')
})

test('guardRequest: refuses branch-protection and ruleset edits', () => {
  for (const verb of ['PUT', 'POST', 'PATCH', 'DELETE']) {
    assert.throws(() => guardRequest(verb, '/branches/main/protection'), refusal('protection_forbidden'), `${verb} protection`)
  }
  assert.throws(() => guardRequest('PUT', '/branches/main/protection/required_status_checks'), refusal('protection_forbidden'))
  assert.throws(() => guardRequest('DELETE', '/branches/release%2F1/protection/enforce_admins'), refusal('protection_forbidden'))
  assert.throws(() => guardRequest('POST', '/rulesets', DEFAULT_PROTECTED, { name: 'x' }), refusal('protection_forbidden'))
  assert.throws(() => guardRequest('PUT', '/rulesets/12'), refusal('protection_forbidden'))
  assert.throws(() => guardRequest('DELETE', '/rulesets/12'), refusal('protection_forbidden'))
})

test('guardRequest: PATCH / DELETE / PUT on a protected ref is refused, other refs are fine', () => {
  for (const name of DEFAULT_PROTECTED) {
    for (const verb of ['PATCH', 'DELETE', 'PUT']) {
      assert.throws(() => guardRequest(verb, `/git/refs/heads/${name}`), refusal('protected_ref'), `${verb} heads/${name}`)
    }
  }
  assert.throws(() => guardRequest('DELETE', '/git/refs/heads/main'), /protected branch "main"/)
  assert.throws(() => guardRequest('PATCH', '/git/refs/main', DEFAULT_PROTECTED, { sha: 'abc' }), refusal('protected_ref'), 'short form /git/refs/<name>')
  assert.throws(() => guardRequest('DELETE', '/git/refs/heads/release%2F1', ['release/1']), refusal('protected_ref'), 'URL-encoded names are decoded before comparing')
  assert.throws(() => guardRequest('PATCH', '/git/refs/heads/prod', ['prod']), refusal('protected_ref'), 'custom protected list is honoured')
  // creating a ref called main is refused as well
  assert.throws(() => guardRequest('POST', '/git/refs', DEFAULT_PROTECTED, { ref: 'refs/heads/main', sha: 'abc' }), refusal('protected_ref'))
  assert.throws(() => guardRequest('POST', '/git/refs', DEFAULT_PROTECTED, { ref: 'master', sha: 'abc' }), refusal('protected_ref'), 'without the refs/heads/ prefix too')
  // a feature branch is not protected
  assert.doesNotThrow(() => guardRequest('DELETE', '/git/refs/heads/task/dev-001-pay'))
  assert.doesNotThrow(() => guardRequest('PATCH', '/git/refs/heads/task/dev-001-pay', DEFAULT_PROTECTED, { sha: 'abc' }))
  assert.doesNotThrow(() => guardRequest('POST', '/git/refs', DEFAULT_PROTECTED, { ref: 'refs/heads/task/dev-001-pay', sha: 'abc' }))
  // …but a force update never is
  assert.throws(() => guardRequest('PATCH', '/git/refs/heads/task/dev-001-pay', DEFAULT_PROTECTED, { sha: 'abc', force: true }), refusal('force_forbidden'))
})

test('guardRequest: workflow_dispatch is allowed for TEST only', () => {
  const dispatch = workflow => `/actions/workflows/${encodeURIComponent(workflow)}/dispatches`
  // environment other than "test"
  for (const environment of ['production', 'prod', 'staging', 'TEST', '', undefined]) {
    assert.throws(() => guardRequest('POST', dispatch('deploy-test.yml'), DEFAULT_PROTECTED, { ref: 'main', inputs: { environment } }), refusal('deploy_forbidden'), `environment=${String(environment)}`)
  }
  assert.throws(() => guardRequest('POST', dispatch('deploy-test.yml'), DEFAULT_PROTECTED, { ref: 'main' }), refusal('deploy_forbidden'), 'no inputs at all')
  assert.throws(() => guardRequest('POST', dispatch('deploy-test.yml')), refusal('deploy_forbidden'), 'no body at all')
  // prod-looking workflow names, even with environment=test
  for (const workflow of ['deploy-prod.yml', 'Deploy-Production.yml', 'release-to-live.yml', 'go-live.yml', 'prod.yml']) {
    assert.throws(() => guardRequest('POST', dispatch(workflow), DEFAULT_PROTECTED, { ref: 'main', inputs: { environment: 'test' } }), refusal('deploy_forbidden'), workflow)
  }
  // numeric workflow ids are not a loophole for a bad environment
  assert.throws(() => guardRequest('POST', '/actions/workflows/12345/dispatches', DEFAULT_PROTECTED, { inputs: { environment: 'production' } }), refusal('deploy_forbidden'))
  // the one legal shape
  assert.doesNotThrow(() => guardRequest('POST', dispatch('deploy-test.yml'), DEFAULT_PROTECTED, { ref: 'main', inputs: { environment: 'test', sha: 'abc123' } }))
  assert.doesNotThrow(() => guardRequest('POST', '/actions/workflows/12345/dispatches', DEFAULT_PROTECTED, { inputs: { environment: 'test' } }))
})

test('guardRequest: reads and ordinary writes pass', () => {
  for (const [verb, path] of [
    ['GET', '/pulls/1/merge'], ['HEAD', '/pulls/1/merge'], ['GET', '/branches/main/protection'], ['GET', '/git/ref/heads/main'], ['GET', '/'], ['GET', ''],
    ['POST', '/pulls'], ['POST', '/issues/3/comments'], ['POST', '/statuses/abc123'], ['PATCH', '/pulls/4'],
  ]) {
    assert.doesNotThrow(() => guardRequest(verb, path, DEFAULT_PROTECTED, {}), `${verb} ${path}`)
  }
  assert.doesNotThrow(() => guardRequest(undefined, undefined), 'no method means GET')
})

test('guardRequest runs before any network or token check: a forbidden call never reaches fetch', async () => {
  const stub = stubFetch()
  const bad = [
    ['PUT', '/pulls/1/merge', undefined],
    ['POST', '/merges', { base: 'main', head: 'x' }],
    ['PUT', '/branches/main/protection', { required_status_checks: null }],
    ['DELETE', '/git/refs/heads/main', undefined],
    ['POST', '/actions/workflows/deploy-test.yml/dispatches', { ref: 'main', inputs: { environment: 'production' } }],
  ]
  for (const [method, path, body] of bad) {
    await assert.rejects(() => githubRequest(config(), project(), path, { method, body }, { fetch: stub.fetch }), err => err instanceof GithubError && err.status === 403, `${method} ${path}`)
  }
  // the JSON body may also arrive as an already-serialised string
  await assert.rejects(() => githubRequest(config(), project(), '/actions/workflows/deploy-test.yml/dispatches', { method: 'POST', body: JSON.stringify({ inputs: { environment: 'production' } }) }, { fetch: stub.fetch }), refusal('deploy_forbidden'))
  // even without a token the refusal wins (no_token must not mask it, and nothing is sent)
  await assert.rejects(() => githubRequest({ github: defaultGithubConfig() }, project({ token: '' }), '/pulls/1/merge', { method: 'PUT' }, { fetch: stub.fetch }), refusal('merge_forbidden'))
  assert.equal(stub.calls.length, 0, 'nothing was sent')
})

test('mergePullRequest (integrations.js) always throws merge_forbidden, whatever it is called with', async () => {
  for (const args of [[], ['t-1'], [{ snapshot() {} }, 't-1', { by: 'Architect' }], [null, null, null]]) {
    await assert.rejects(() => mergePullRequest(...args), err => err instanceof GithubError && err.code === 'merge_forbidden' && err.status === 403 && /never merges/i.test(err.message))
  }
})

// SOURCE DEFECTS in guardRequest (src/host/github.js:116-143). Each case below is a real bypass of the "never merge / never
// touch protected history / TEST deploys only" promise. They are `todo` so the suite documents them without going red;
// flip `todo` off once guardRequest is hardened (normalise the path first, refuse `.`/`..` segments, add the missing endpoints).
test('guardRequest: dot-segments cannot smuggle a protected ref or protection edit past the name checks', () => {
  assert.throws(() => guardRequest('DELETE', '/git/refs/heads/task/../main'), GithubError)
  assert.throws(() => guardRequest('DELETE', '/git/refs/heads/task/%2e%2e/main'), GithubError)
  assert.throws(() => guardRequest('PUT', '/branches/x/../main/protection'), GithubError)
})

test('guardRequest: direct commits to a protected branch via the contents API are refused', () => {
  assert.throws(() => guardRequest('PUT', '/contents/README.md', DEFAULT_PROTECTED, { branch: 'main', message: 'x', content: 'ZQ==' }), GithubError)
  assert.throws(() => guardRequest('DELETE', '/contents/README.md', DEFAULT_PROTECTED, { branch: 'main', message: 'x', sha: 'abc' }), GithubError)
})

test('guardRequest: repository_dispatch and the Deployments API cannot be used to deploy', () => {
  assert.throws(() => guardRequest('POST', '/dispatches', DEFAULT_PROTECTED, { event_type: 'deploy-prod' }), GithubError)
  assert.throws(() => guardRequest('POST', '/deployments', DEFAULT_PROTECTED, { ref: 'main', environment: 'production' }), GithubError)
})

test('guardRequest: a trailing slash does not turn a merge / prod dispatch into an allowed path', () => {
  assert.throws(() => guardRequest('PUT', '/pulls/1/merge/'), GithubError)
  assert.throws(() => guardRequest('POST', '/actions/workflows/x.yml/dispatches/', DEFAULT_PROTECTED, { inputs: { environment: 'production' } }), GithubError)
})

/* ── githubRequest plumbing ─────────────────────────────────────────────── */

test('githubRequest: builds the repo URL, auth headers and JSON body; project token beats the global one', async () => {
  const stub = stubFetch(() => ({ status: 201, json: { id: 1 } }))
  const out = await githubRequest(config(), project(), '/issues/3/comments', { method: 'POST', body: { body: 'hi' } }, { fetch: stub.fetch })
  assert.deepEqual(out, { id: 1 })
  const call = stub.calls[0]
  assert.equal(call.url, 'https://api.github.com/repos/acme/api/issues/3/comments')
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.authorization, 'Bearer ghp_proj')
  assert.equal(call.headers.accept, 'application/vnd.github+json')
  assert.equal(call.headers['content-type'], 'application/json')
  assert.deepEqual(call.body, { body: 'hi' })

  await githubRequest(config(), project({ token: '' }), '/pulls', {}, { fetch: stub.fetch })
  assert.equal(stub.calls[1].headers.authorization, 'Bearer ghp_global', 'falls back to the global token')
  assert.equal(stub.calls[1].method, 'GET')
  assert.equal(stub.calls[1].body, undefined)
  assert.equal(stub.calls[1].headers['content-type'], undefined, 'no body → no content-type')

  await githubRequest(config({ apiUrl: 'https://ghe.example.com/api/v3' }), project(), '/', {}, { fetch: stub.fetch })
  assert.equal(stub.calls[2].url, 'https://ghe.example.com/api/v3/repos/acme/api/', 'GitHub Enterprise api url is honoured')
})

test('githubRequest: no token → no_token before any request; HTTP errors become GithubError and mark health; 204 returns null', async () => {
  const stub = stubFetch(url => url.endsWith('/gone') ? { status: 204 } : url.endsWith('/denied') ? { status: 403, text: 'Resource not accessible by personal access token' } : { status: 200, json: { ok: 1 } })
  const health = []
  const deps = { fetch: stub.fetch, markHealth: (...args) => health.push(args) }
  await assert.rejects(() => githubRequest({ github: defaultGithubConfig() }, project({ token: '' }), '/pulls', {}, deps), err => err.code === 'no_token' && err.status === 401)
  assert.equal(stub.calls.length, 0)
  await assert.rejects(() => githubRequest(config(), project(), '/denied', {}, deps), err => err instanceof GithubError && err.code === 'http_error' && err.status === 403 && /not accessible/.test(err.message))
  assert.deepEqual(health.at(-1).slice(0, 2), ['github', 'fail'])
  assert.match(health.at(-1)[2], /HTTP 403/)
  assert.equal(await githubRequest(config(), project(), '/gone', { method: 'DELETE' }, deps), null, '204 No Content → null')
  await githubRequest(config(), project(), '/fine', {}, deps)
  assert.deepEqual(health.at(-1), ['github', 'ok'])
  // quiet requests (best-effort probes) leave health alone
  const before = health.length
  await githubRequest(config(), project(), '/fine', { quiet: true }, deps)
  await assert.rejects(() => githubRequest(config(), project(), '/denied', { quiet: true }, deps))
  assert.equal(health.length, before)
  // network failure is reported and rethrown
  const boom = { fetch: async () => { throw new Error('ENOTFOUND') }, markHealth: (...args) => health.push(args) }
  await assert.rejects(() => githubRequest(config(), project(), '/pulls', {}, boom), /ENOTFOUND/)
  assert.match(health.at(-1)[2], /Cannot reach GitHub: ENOTFOUND/)
})

/* ── verifySignature ────────────────────────────────────────────────────── */

const sign = (secret, body) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

test('verifySignature: accepts a correct HMAC (string or Buffer body)', () => {
  const body = JSON.stringify({ action: 'opened', number: 3 })
  assert.equal(verifySignature('whsec', body, sign('whsec', body)), true)
  assert.equal(verifySignature('whsec', Buffer.from(body), sign('whsec', body)), true)
  assert.equal(verifySignature('whsec', body, sign('whsec', body).toUpperCase().replace('SHA256=', 'sha256=')), true, 'hex case does not matter')
  assert.equal(verifySignature('whsec', '', sign('whsec', '')), true, 'empty body is signable')
})

test('verifySignature: rejects wrong, short, long, malformed and missing signatures', () => {
  const body = '{"a":1}'
  const good = sign('whsec', body)
  assert.equal(verifySignature('whsec', body, sign('other-secret', body)), false, 'wrong secret')
  assert.equal(verifySignature('whsec', `${body} `, good), false, 'tampered body')
  assert.equal(verifySignature('whsec', body, good.slice(0, -2)), false, 'short signature')
  assert.equal(verifySignature('whsec', body, 'sha256='), false, 'empty digest')
  assert.equal(verifySignature('whsec', body, `${good}00`), false, 'long signature')
  assert.equal(verifySignature('whsec', body, `sha256=${'z'.repeat(64)}`), false, 'non-hex digest of the right length')
  assert.equal(verifySignature('whsec', body, good.replace('sha256=', 'sha1=')), false, 'wrong algorithm prefix')
  assert.equal(verifySignature('whsec', body, good.slice('sha256='.length)), false, 'no prefix')
  assert.equal(verifySignature('whsec', body, undefined), false)
  assert.equal(verifySignature('whsec', body, null), false)
  assert.equal(verifySignature('whsec', body, ['x']), false, 'header must be a string')
  assert.equal(verifySignature('', body, sign('', body)), false, 'an empty secret never validates (unconfigured webhook must not be open)')
  assert.equal(verifySignature(undefined, body, good), false)
  assert.equal(verifySignature(null, body, good), false)
})

/* ── foldCiStatus ───────────────────────────────────────────────────────── */

const run = (name, status, conclusion, html_url = `https://github.com/acme/api/runs/${name}`) => ({ name, status, conclusion, html_url })

test('foldCiStatus: green when every signal succeeded (neutral / skipped count as OK)', () => {
  const out = foldCiStatus([run('build', 'completed', 'success'), run('lint', 'completed', 'neutral'), run('e2e', 'completed', 'skipped')], [{ context: 'ci/legacy', state: 'success', target_url: 'https://ci.example.com/1' }])
  assert.equal(out.state, 'green')
  assert.equal(out.total, 4)
  assert.deepEqual(out.signals.map(signal => signal.state), ['success', 'success', 'success', 'success'])
  assert.equal(out.url, 'https://github.com/acme/api/runs/build', 'with no failure the first signal url is reported')
})

test('foldCiStatus: red on any failure, and red beats pending', () => {
  for (const conclusion of ['failure', 'timed_out', 'cancelled', 'action_required', 'stale', null]) {
    assert.equal(foldCiStatus([run('build', 'completed', 'success'), run('e2e', 'completed', conclusion)]).state, 'red', `conclusion=${String(conclusion)}`)
  }
  const mixed = foldCiStatus([run('slow', 'in_progress', null), run('e2e', 'completed', 'failure', 'https://github.com/acme/api/runs/e2e')])
  assert.equal(mixed.state, 'red', 'a known failure is red even while other checks still run')
  assert.equal(mixed.url, 'https://github.com/acme/api/runs/e2e', 'the url points at the failing signal')
  assert.equal(foldCiStatus([], [{ context: 'ci/legacy', state: 'failure' }]).state, 'red')
  assert.equal(foldCiStatus([], [{ context: 'ci/legacy', state: 'error' }]).state, 'red', 'status "error" is a failure')
})

test('foldCiStatus: pending while anything is queued/running, and when there is no signal at all', () => {
  assert.equal(foldCiStatus([run('build', 'completed', 'success'), run('e2e', 'queued', null)]).state, 'pending')
  assert.equal(foldCiStatus([run('build', 'in_progress', null)]).state, 'pending')
  assert.equal(foldCiStatus([run('build', 'completed', 'success')], [{ context: 'ci/legacy', state: 'pending' }]).state, 'pending')
  const empty = foldCiStatus()
  assert.deepEqual({ state: empty.state, total: empty.total, url: empty.url }, { state: 'pending', total: 0, url: '' }, 'no CI configured yet is NOT green')
  assert.equal(foldCiStatus([], []).state, 'pending')
})

test('foldCiStatus: studio/* statuses are ignored so the gate cannot vouch for itself', () => {
  const only = foldCiStatus([], [{ context: 'studio/merge-gate', state: 'success' }])
  assert.equal(only.state, 'pending', 'a lone studio status is not a CI signal')
  assert.equal(only.total, 0)
  const redStudio = foldCiStatus([run('build', 'completed', 'success')], [{ context: 'studio/merge-gate', state: 'failure' }, { context: 'studio/review', state: 'pending' }])
  assert.equal(redStudio.state, 'green', 'studio/* failures and pendings do not turn CI red/pending')
  assert.equal(redStudio.total, 1)
  const greenStudio = foldCiStatus([run('build', 'completed', 'failure')], [{ context: 'studio/merge-gate', state: 'success' }])
  assert.equal(greenStudio.state, 'red', 'a studio success cannot mask a real failure')
  assert.equal(foldCiStatus([], [{ context: 'studio-like/x', state: 'failure' }]).state, 'red', 'only the exact studio/ prefix is ignored')
})

test('getCiStatus: folds check-runs and combined status from the API; a failing endpoint degrades to pending, not an exception', async () => {
  const stub = stubFetch(url => url.includes('/check-runs') ? { json: { check_runs: [run('build', 'completed', 'success')] } } : { json: { statuses: [{ context: 'studio/merge-gate', state: 'failure' }, { context: 'ci/x', state: 'success' }] } })
  const out = await getCiStatus(config(), project(), 'abc123', { fetch: stub.fetch })
  assert.equal(out.state, 'green')
  assert.equal(out.total, 2)
  assert.ok(stub.calls.some(call => call.url.endsWith('/commits/abc123/check-runs?per_page=100')))
  assert.ok(stub.calls.some(call => call.url.endsWith('/commits/abc123/status')))
  const dead = stubFetch(() => ({ status: 500, text: 'oops' }))
  assert.equal((await getCiStatus(config(), project(), 'abc123', { fetch: dead.fetch })).state, 'pending')
})

/* ── matchPrToCard ──────────────────────────────────────────────────────── */

const cards = [
  { id: 't-aaa111', code: 'DEV-001', title: 'one' },
  { id: 't-bbb222', code: 'DEV-002', title: 'two' },
  { id: 't-ccc333', code: '', title: 'no code' },
]

test('matchPrToCard: the studio-card marker in the PR body wins over the branch name', () => {
  const pr = { body: 'Implements pay\n\n<!-- studio-card: t-bbb222 -->', head_ref: 'task/dev-001-something' }
  assert.equal(matchPrToCard(cards, pr).id, 't-bbb222', 'marker beats a branch that mentions another card')
  assert.equal(matchPrToCard(cards, { body: '<!--studio-card:t-ccc333-->', head_ref: 'feature/x' }).id, 't-ccc333', 'whitespace in the marker is tolerated; works for cards without a code')
  assert.equal(cardIdFromPr({ body: 'x <!--   studio-card:   t-aaa111   --> y' }), 't-aaa111')
  assert.equal(cardIdFromPr({ body: 'no marker' }), '')
  assert.equal(cardIdFromPr({}), '')
  assert.equal(cardIdFromPr(null), '')
})

test('matchPrToCard: falls back to the card code inside the branch name (case-insensitive), else null', () => {
  assert.equal(matchPrToCard(cards, { body: '', head_ref: 'task/dev-002-add-login' }).id, 't-bbb222')
  assert.equal(matchPrToCard(cards, { body: '', head_ref: 'Task/DEV-001-Fix' }).id, 't-aaa111')
  assert.equal(matchPrToCard(cards, { head_ref: 'feature/unrelated' }), null)
  assert.equal(matchPrToCard(cards, { body: '', head_ref: '' }), null, 'a card without a code must not match an empty branch')
  assert.equal(matchPrToCard(cards, {}), null)
  assert.equal(matchPrToCard([], { body: '<!-- studio-card: t-aaa111 -->', head_ref: 'task/dev-001' }), null)
  // a marker pointing at an unknown card falls through to the branch rule
  assert.equal(matchPrToCard(cards, { body: '<!-- studio-card: t-ghost -->', head_ref: 'task/dev-001-x' }).id, 't-aaa111')
  // branchNameFor round-trips into matchPrToCard
  assert.equal(matchPrToCard(cards, { head_ref: branchNameFor(cards[1]) }).id, 't-bbb222')
})

test('branchNameFor: slugged, bounded, safe characters only', () => {
  assert.equal(branchNameFor({ id: 't-1', code: 'DEV-001', title: 'Pay API: v2!' }), 'task/dev-001-pay-api-v2')
  assert.equal(branchNameFor({ id: 't-1', code: '', title: '' }), 'task/t-1')
  assert.ok(branchNameFor({ id: 't-1', code: 'DEV-001', title: 'x'.repeat(200) }).length <= 'task/dev-001-'.length + 40)
  assert.match(branchNameFor({ id: 't 1/../x', code: '', title: '../../etc' }), /^task\/[a-z0-9._-]+$/)
})

/* ── TEST deploy ────────────────────────────────────────────────────────── */

const SHA = sha('deploy-head')
const webhookProject = (extra = {}) => project({ testDeploy: sanitizeTestDeploy({ mode: 'webhook', webhookUrl: 'https://deploy.example.com/hook', ...extra }) })

test('triggerTestDeploy (webhook): POSTs card + sha to the runner and returns the test_deploy_url from its answer', async () => {
  const stub = stubFetch(() => ({ json: { test_deploy_url: 'https://pr-7.test.example.com' } }))
  const task = { id: 't-1', code: 'DEV-001' }
  const out = await triggerTestDeploy(config(), webhookProject(), task, SHA, { fetch: stub.fetch })
  assert.deepEqual(out, { mode: 'webhook', requested: true, url: 'https://pr-7.test.example.com' })
  assert.equal(stub.calls.length, 1)
  assert.equal(stub.calls[0].url, 'https://deploy.example.com/hook')
  assert.equal(stub.calls[0].method, 'POST')
  assert.deepEqual(stub.calls[0].body, { environment: 'test', card_id: 't-1', card_code: 'DEV-001', commit_sha: SHA, repo: 'acme/api' })
  assert.equal(stub.calls[0].headers['x-studio-signature-256'], undefined, 'no secret → unsigned')
  // `url` is accepted as an alias, whitespace trimmed
  const alias = stubFetch(() => ({ json: { url: '  https://alias.test.example.com  ' } }))
  assert.equal((await triggerTestDeploy(config(), webhookProject(), task, SHA, { fetch: alias.fetch })).url, 'https://alias.test.example.com')
})

test('triggerTestDeploy (webhook): signs the body when a secret is configured; the runner can verify it', async () => {
  const stub = stubFetch(() => ({ json: { test_deploy_url: 'https://x.test.example.com' } }))
  await triggerTestDeploy(config(), webhookProject({ webhookSecret: 'deploy-secret' }), { id: 't-1', code: 'DEV-001' }, SHA, { fetch: stub.fetch })
  const call = stub.calls[0]
  assert.equal(call.headers['x-studio-signature-256'], sign('deploy-secret', call.raw))
  assert.equal(verifySignature('deploy-secret', call.raw, call.headers['x-studio-signature-256']), true)
})

test('triggerTestDeploy (webhook): an answer without a URL (JSON or plain text) yields url "" instead of failing; an HTTP error throws', async () => {
  const task = { id: 't-1', code: 'DEV-001' }
  const empty = stubFetch(() => ({ json: {} }))
  assert.equal((await triggerTestDeploy(config(), webhookProject(), task, SHA, { fetch: empty.fetch })).url, '')
  const plain = stubFetch(() => ({ text: 'queued' }))
  assert.deepEqual(await triggerTestDeploy(config(), webhookProject(), task, SHA, { fetch: plain.fetch }), { mode: 'webhook', requested: true, url: '' })
  const down = stubFetch(() => ({ status: 502, text: 'bad gateway' }))
  await assert.rejects(() => triggerTestDeploy(config(), webhookProject(), task, SHA, { fetch: down.fetch }), err => err.code === 'deploy_failed' && err.status === 502 && /bad gateway/.test(err.message))
})

test('triggerTestDeploy: refuses mode "off" without touching the network', async () => {
  const stub = stubFetch()
  const task = { id: 't-1', code: 'DEV-001' }
  await assert.rejects(() => triggerTestDeploy(config(), project(), task, SHA, { fetch: stub.fetch }), err => err.code === 'deploy_off' && err.status === 409)
  await assert.rejects(() => triggerTestDeploy(config(), project({ testDeploy: sanitizeTestDeploy({ mode: 'off', webhookUrl: 'https://deploy.example.com/hook' }) }), task, SHA, { fetch: stub.fetch }), err => err.code === 'deploy_off', 'a URL alone does not enable it')
  await assert.rejects(() => triggerTestDeploy(config(), { ...project(), testDeploy: undefined }, task, SHA, { fetch: stub.fetch }), err => err.code === 'deploy_off', 'a repo with no testDeploy section is "off"')
  assert.equal(stub.calls.length, 0)
  assert.equal(testDeployConfigured(project()), false)
  assert.equal(testDeployConfigured(webhookProject()), true)
  assert.equal(testDeployConfigured(undefined), false)
})

test('triggerTestDeploy: requires a real commit SHA', async () => {
  const stub = stubFetch()
  // a deploy binding is a FULL lowercase 40-hex SHA: abbreviated (even a valid-looking 7 or 12), uppercase, padded, 64-hex and injection-shaped values are refused
  const good = sha('deploy-head')
  const bad = ['', 'main', 'abc', 'zzzzzzzz', 'abc123; rm -rf /', undefined, null, 1234, good.slice(0, 7), good.slice(0, 12), good.slice(0, 39), `${good}0`, good.toUpperCase(), ` ${good}`, `${good}\n`, `${good}${good.slice(0, 24)}`]
  for (const value of bad) {
    await assert.rejects(() => triggerTestDeploy(config(), webhookProject(), { id: 't-1' }, value, { fetch: stub.fetch }), err => err.code === 'bad_sha', String(value))
  }
  assert.equal(stub.calls.length, 0)
})

test('triggerTestDeploy (workflow_dispatch): dispatches environment=test with the sha and card; the URL comes back later via a signed event', async () => {
  const stub = stubFetch(() => ({ status: 204 }))
  const wf = project({ testDeploy: sanitizeTestDeploy({ mode: 'workflow_dispatch', workflow: 'deploy-test.yml', ref: 'release' }) })
  const out = await triggerTestDeploy(config(), wf, { id: 't-1', code: 'DEV-001' }, SHA, { fetch: stub.fetch })
  assert.deepEqual(out, { mode: 'workflow_dispatch', requested: true, url: '' })
  assert.equal(stub.calls[0].url, 'https://api.github.com/repos/acme/api/actions/workflows/deploy-test.yml/dispatches')
  assert.deepEqual(stub.calls[0].body, { ref: 'release', inputs: { environment: 'test', sha: SHA, card: 'DEV-001' } })
  // a repo whose configured workflow looks like production can never be dispatched (sanitize turns it off)
  const prod = sanitizeTestDeploy({ mode: 'workflow_dispatch', workflow: 'deploy-production.yml' })
  assert.equal(prod.mode, 'off')
  // defence in depth: even if such a config bypassed sanitize, guardRequest still blocks the call
  const forced = project({ testDeploy: { mode: 'workflow_dispatch', workflow: 'deploy-production.yml', ref: '', webhookUrl: '', webhookSecret: '', environment: 'test' } })
  await assert.rejects(() => triggerTestDeploy(config(), forced, { id: 't-1', code: 'DEV-001' }, SHA, { fetch: stub.fetch }), refusal('deploy_forbidden'))
  assert.equal(stub.calls.length, 1, 'the forced prod dispatch never reached the network')
})

test('sanitizeTestDeploy: environment is always "test"; incomplete or prod-looking configs fall back to off', () => {
  assert.equal(sanitizeTestDeploy({ mode: 'webhook', webhookUrl: 'https://d.example.com', environment: 'production' }).environment, 'test', 'environment is not configurable')
  assert.equal(sanitizeTestDeploy({ mode: 'webhook', webhookUrl: 'not a url' }).mode, 'off')
  assert.equal(sanitizeTestDeploy({ mode: 'webhook', webhookUrl: 'ftp://d.example.com' }).mode, 'off')
  assert.equal(sanitizeTestDeploy({ mode: 'workflow_dispatch', workflow: '' }).mode, 'off')
  for (const workflow of ['deploy-prod.yml', 'Production.yml', 'live.yml', 'release-to-customers.yml']) {
    assert.equal(sanitizeTestDeploy({ mode: 'workflow_dispatch', workflow }).mode, 'off', workflow)
  }
  assert.equal(sanitizeTestDeploy({ mode: 'workflow_dispatch', workflow: 'deploy-test.yml' }).mode, 'workflow_dispatch')
  assert.equal(sanitizeTestDeploy({ mode: 'bogus' }).mode, 'off')
  assert.equal(sanitizeTestDeploy(undefined).mode, 'off')
  assert.equal(sanitizeTestDeploy('x').mode, 'off')
})

/* ── PR / branch / status helpers ───────────────────────────────────────── */

test('openPullRequest: draft by default, embeds the card marker, never touches a merge endpoint', async () => {
  const stub = stubFetch(() => ({ status: 201, json: { number: 9, html_url: 'https://github.com/acme/api/pull/9', title: 'T', state: 'open', draft: true, head: { ref: 'task/dev-001', sha: 'sha9' }, base: { ref: 'main' } } }))
  const pr = await openPullRequest(config(), project(), { id: 't-1', title: 'Pay' }, { head: 'task/dev-001', title: '', body: 'Details' }, { fetch: stub.fetch })
  assert.equal(stub.calls[0].method, 'POST')
  assert.ok(stub.calls[0].url.endsWith('/repos/acme/api/pulls'))
  assert.deepEqual({ ...stub.calls[0].body, body: undefined }, { title: 'Pay', head: 'task/dev-001', base: 'main', draft: true, body: undefined })
  assert.match(stub.calls[0].body.body, /Details\n\n<!-- studio-card: t-1 -->$/)
  assert.equal(matchPrToCard([{ id: 't-1', code: '' }], { body: stub.calls[0].body.body, head_ref: '' }).id, 't-1', 'the marker we write is the marker we read')
  assert.deepEqual({ number: pr.number, url: pr.url, draft: pr.draft, head_commit_sha: pr.head_commit_sha, state: pr.state }, { number: 9, url: 'https://github.com/acme/api/pull/9', draft: true, head_commit_sha: 'sha9', state: 'open' })
  const open = stubFetch(() => ({ status: 201, json: { number: 10 } }))
  await openPullRequest(config(), project({ prMode: 'open' }), { id: 't-2', title: 'x' }, { head: 'h', title: 'Custom' }, { fetch: open.fetch })
  assert.equal(open.calls[0].body.draft, false)
  assert.equal(open.calls[0].body.title, 'Custom')
})

test('createBranch: branches from the base head; an existing branch (422) is reported, protected names are refused', async () => {
  const stub = stubFetch((url, call) => call.method === 'GET' ? { json: { object: { sha: 'basesha' } } } : { status: 201, json: {} })
  const made = await createBranch(config(), project(), 'task/dev-001', { fetch: stub.fetch })
  assert.deepEqual(made, { name: 'task/dev-001', sha: 'basesha', existed: false })
  assert.ok(stub.calls[0].url.endsWith('/git/ref/heads/main'))
  assert.deepEqual(stub.calls[1].body, { ref: 'refs/heads/task/dev-001', sha: 'basesha' })
  const exists = stubFetch((url, call) => call.method === 'GET' ? { json: { object: { sha: 'basesha' } } } : { status: 422, text: 'Reference already exists' })
  assert.equal((await createBranch(config(), project(), 'task/dev-001', { fetch: exists.fetch })).existed, true)
  const other = stubFetch((url, call) => call.method === 'GET' ? { json: { object: { sha: 'basesha' } } } : { status: 500, text: 'boom' })
  await assert.rejects(() => createBranch(config(), project(), 'task/x', { fetch: other.fetch }), err => err.status === 500)
  const none = stubFetch(() => ({ json: {} }))
  await assert.rejects(() => createBranch(config(), project(), 'task/x', { fetch: none.fetch }), err => err.code === 'no_base')
  const guard = stubFetch((url, call) => ({ json: { object: { sha: 'basesha' } } }))
  await assert.rejects(() => createBranch(config(), project(), 'main', { fetch: guard.fetch }), refusal('protected_ref'))
  assert.equal(guard.calls.filter(call => call.method === 'POST').length, 0)
})

test('postCommitStatus / commentOnPullRequest: validate input, cap lengths, and target the right endpoints', async () => {
  const stub = stubFetch(() => ({ status: 201, json: { id: 1 } }))
  await postCommitStatus(config(), project(), 'abc123', { state: 'success', context: 'studio/merge-gate', description: 'd'.repeat(500), targetUrl: 'https://studio.example.com/#t-1' }, { fetch: stub.fetch })
  assert.ok(stub.calls[0].url.endsWith('/repos/acme/api/statuses/abc123'))
  assert.equal(stub.calls[0].body.state, 'success')
  assert.equal(stub.calls[0].body.context, 'studio/merge-gate')
  assert.equal(stub.calls[0].body.description.length, 140, 'GitHub caps descriptions at 140 chars')
  assert.equal(stub.calls[0].body.target_url, 'https://studio.example.com/#t-1')
  await assert.rejects(() => postCommitStatus(config(), project(), 'abc123', { state: 'failed', context: 'x' }, { fetch: stub.fetch }), err => err.code === 'bad_state')
  await assert.rejects(() => postCommitStatus(config(), project(), 'abc123', { state: 'passed', context: 'x' }, { fetch: stub.fetch }), err => err.code === 'bad_state', 'GitHub says "failure", not "failed"')
  assert.equal(stub.calls.length, 1)
  await commentOnPullRequest(config(), project(), 7, 'revise', { fetch: stub.fetch })
  assert.ok(stub.calls[1].url.endsWith('/issues/7/comments'))
  assert.deepEqual(stub.calls[1].body, { body: 'revise' })
})

test('listOpenPullRequests / normalizePr: normalise PR payloads and tolerate junk', async () => {
  const stub = stubFetch(() => ({ json: [{ number: 1, html_url: 'u', title: 't', state: 'closed', merged_at: '2026-01-01', head: { ref: 'a', sha: 's' }, merge_commit_sha: 'm' }, { number: 2, state: 'open', draft: true, body: null }] }))
  const list = await listOpenPullRequests(config(), project(), { fetch: stub.fetch })
  assert.ok(stub.calls[0].url.includes('/pulls?state=open'))
  assert.equal(list[0].state, 'merged', 'merged_at wins over state=closed')
  assert.equal(list[0].merged, true)
  assert.equal(list[0].merge_commit_sha, 'm')
  assert.equal(list[1].draft, true)
  assert.equal(list[1].body, '')
  assert.deepEqual((await listOpenPullRequests(config(), project(), { fetch: stubFetch(() => ({ json: { message: 'not a list' } })).fetch })), [])
  assert.deepEqual(normalizePr(null), { number: 0, url: '', title: '', state: '', draft: false, head_ref: '', head_commit_sha: '', base_ref: '', merged: false, merge_commit_sha: '', body: '' })
})

/* ── config sanitising and readiness ────────────────────────────────────── */

test('sanitizeGithub: defaults, repo validation, de-duplicated ids, protected branches never empty', () => {
  const empty = sanitizeGithub(undefined)
  assert.deepEqual(empty, { ...defaultGithubConfig(), projects: [] })
  assert.deepEqual(empty.protectedBranches, ['main', 'master'])
  const out = sanitizeGithub({
    apiUrl: 'https://ghe.example.com/api/v3///',
    protectedBranches: [],
    projects: [
      { id: 'a', repo: 'acme/api', token: ' tok ', prMode: 'open', testDeploy: { mode: 'webhook', webhookUrl: 'https://d.example.com' } },
      { id: 'a', repo: 'acme/web' },
      { repo: 'not a repo' },
      { repo: 'acme/api/extra' },
      null,
      { repo: 'acme/docs', prMode: 'merge-me' },
    ],
  })
  assert.equal(out.apiUrl, 'https://ghe.example.com/api/v3')
  assert.deepEqual(out.protectedBranches, ['main', 'master'], 'an empty list falls back to the defaults, never to "nothing is protected"')
  assert.deepEqual(out.projects.map(item => [item.id, item.repo]), [['a', 'acme/api'], ['a-x', 'acme/web'], ['gh-6', 'acme/docs']])
  assert.equal(out.projects[0].token, 'tok')
  assert.equal(out.projects[0].prMode, 'open')
  assert.equal(out.projects[0].testDeploy.mode, 'webhook')
  assert.equal(out.projects[2].prMode, 'draft', 'unknown prMode falls back to draft, never to something that merges')
  assert.equal(sanitizeGithub({ apiUrl: 'javascript:alert(1)' }).apiUrl, 'https://api.github.com')
  assert.equal(sanitizeGithub({ apiUrl: 'not a url' }).apiUrl, 'https://api.github.com')
  assert.equal(sanitizeGithub({ syncEnabled: 'true' }).syncEnabled, false, 'only a literal true enables sync')
  assert.equal(sanitizeGithub({ projects: Array.from({ length: 80 }, (_, index) => ({ repo: `acme/r${index}` })) }).projects.length, 50)
})

test('githubReady: needs a valid owner/name and a token (own or global)', () => {
  assert.equal(githubReady(config(), project()), true)
  assert.equal(githubReady(config(), project({ token: '' })), true, 'global token is enough')
  assert.equal(githubReady({ github: defaultGithubConfig() }, project({ token: '' })), false, 'no token anywhere')
  assert.equal(githubReady(config(), project({ repo: 'noslash' })), false)
  assert.equal(githubReady(config(), project({ repo: '' })), false)
  assert.equal(githubReady({}, project()), false, 'no github section')
  assert.equal(githubReady(config(), undefined), false)
})

/* ── webhooks ───────────────────────────────────────────────────────────── */

test('parseWebhook: PR lifecycle, CI events, ping; everything else is ignored', () => {
  const pr = { number: 5, title: 'T', state: 'open', head: { ref: 'task/dev-001', sha: 's1' }, body: '<!-- studio-card: t-1 -->' }
  const repo = { full_name: 'acme/api' }
  for (const action of ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited']) {
    const out = parseWebhook('pull_request', { action, pull_request: pr, repository: repo })
    assert.equal(out.type, 'head_updated', action)
    assert.equal(out.repo, 'acme/api')
    assert.equal(out.pr.head_commit_sha, 's1')
  }
  assert.equal(parseWebhook('pull_request', { action: 'closed', pull_request: { ...pr, state: 'closed', merged: true }, repository: repo }).type, 'merged')
  assert.equal(parseWebhook('pull_request', { action: 'closed', pull_request: { ...pr, state: 'closed' }, repository: repo }).type, 'closed')
  assert.equal(parseWebhook('pull_request', { action: 'labeled', pull_request: pr, repository: repo }), null)
  const ci = parseWebhook('check_run', { check_run: { head_sha: 'abc', status: 'completed', conclusion: 'success', name: 'e2e', html_url: 'https://x' }, repository: repo })
  assert.deepEqual(ci, { type: 'ci', repo: 'acme/api', sha: 'abc', completed: true, conclusion: 'success', name: 'e2e', url: 'https://x' })
  assert.equal(parseWebhook('workflow_run', { workflow_run: { head_sha: 'abc', status: 'in_progress' }, repository: repo }).completed, false)
  assert.equal(parseWebhook('check_suite', { check_suite: {}, repository: repo }), null, 'no sha → ignored')
  assert.deepEqual(parseWebhook('ping', { repository: repo }), { type: 'ping', repo: 'acme/api' })
  assert.equal(parseWebhook('push', { repository: repo }), null)
  assert.equal(parseWebhook('', {}), null)
})
