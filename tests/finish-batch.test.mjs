// Wrap-up batch: GitHub sync (per-repository summary, honest error reporting) + the panel reads the right field,
// the requirement matrix keeps loading / error / empty states apart.
//
// Ported from the GitLab version. gitlabSync had a per-round request budget (budgetMs / partial / skippedProjects /
// elapsedMs); githubSync has no budget and ignores its options, so the budget assertions are dropped (that functionality
// no longer exists). What is kept: both repositories are attempted and reported, over a stubbed fetch, and failures show up
// in the summary instead of being swallowed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { githubSync } from '../src/host/integrations.js'
import { configureV8Routes, handleV8Route } from '../src/host/routes/v8.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

const githubConfig = (extra = {}) => ({
  apiUrl: 'https://api.github.com',
  token: 'ghp_global',
  webhookSecret: '',
  protectedBranches: ['main', 'master'],
  syncEnabled: false,
  lastSyncAt: 0,
  lastSyncError: '',
  projects: [
    { id: 'a', name: 'A', repo: 'ns/a', baseBranch: 'main', token: 'ghp_a', prMode: 'draft', e2eWorkflow: '', testDeploy: { mode: 'off' }, lastSyncAt: 0, lastSyncError: '' },
    { id: 'b', name: 'B', repo: 'ns/b', baseBranch: 'main', token: 'ghp_b', prMode: 'draft', e2eWorkflow: '', testDeploy: { mode: 'off' }, lastSyncAt: 0, lastSyncError: '' },
  ],
  ...extra,
})

/** Store stub whose mutate() really applies the draft function to the held state (so lastSyncAt/lastSyncError are observable). */
const makeStore = (github) => {
  const state = { config: { github, templates: {}, experts: [], requirementGate: {} }, tasks: [], requirements: [] }
  return { state, snapshot: () => state, mutate: async fn => { fn(state); return state } }
}

const withGlobalFetch = async (fetch, fn) => {
  const real = globalThis.fetch
  globalThis.fetch = fetch
  try { return await fn() } finally { globalThis.fetch = real }
}

const json = (body, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body })

test('githubSync: every configured repository is attempted and reported; results of repositories already synced survive a later failure', async () => {
  const store = makeStore(githubConfig())
  /* Stub fetch: each request takes 30ms. A real network is neither available nor reliable in this test; a stub is the only way to
     reproduce "ran halfway and then something broke" deterministically. Repository b fails, a succeeds. */
  const urls = []
  const fetch = async url => {
    urls.push(String(url))
    await new Promise(resolve => setTimeout(resolve, 30))
    return String(url).includes('/repos/ns/b/') ? json({ message: 'Server Error' }, 502) : json([])
  }
  const out = await withGlobalFetch(fetch, () => githubSync(store, undefined, { budgetMs: 1 }))
  assert.ok(urls.length > 0, 'it must really call GitHub (through the stub)')
  assert.ok(urls.every(url => url.startsWith('https://api.github.com/repos/ns/')), 'only the configured repositories are queried')
  assert.ok(urls.some(url => url.includes('/repos/ns/a/pulls')) && urls.some(url => url.includes('/repos/ns/b/pulls')), 'both repositories get a request')
  assert.equal(out.repos, 2, 'both repositories are counted')
  assert.equal(out.listed, 0)
  assert.equal(out.matched, 0)
  assert.equal(out.errors.length, 1, 'only the failing repository is an error')
  assert.match(out.errors[0], /^B: GitHub 502/, 'the failure names the repository and the HTTP status')
  const [rowA, rowB] = store.state.config.github.projects
  assert.ok(rowA.lastSyncAt > 0 && rowA.lastSyncError === '', 'a: stamped as synced')
  assert.equal(rowB.lastSyncAt, 0, 'b: not stamped as synced')
  assert.match(store.state.config.github.lastSyncError, /GitHub 502/, 'the global last error is recorded for the panel')
})

test('githubSync: a clean run clears the previous error, and a repository without credentials is reported, not attempted', async () => {
  const github = githubConfig({ token: '', lastSyncError: 'old failure' })
  github.projects[1].token = '' // no own token and no global token → not configured
  const store = makeStore(github)
  const urls = []
  const out = await withGlobalFetch(async url => { urls.push(String(url)); return json([]) }, () => githubSync(store))
  assert.equal(out.repos, 1)
  assert.deepEqual(out.errors, ['B: not configured'])
  assert.ok(urls.every(url => url.includes('/repos/ns/a/')), 'the unconfigured repository is never contacted')
  assert.equal(store.state.config.github.lastSyncError, '', 'a successful repository clears the stale global error')
  assert.deepEqual(await withGlobalFetch(async () => { throw new Error('must not be called') }, () => githubSync(makeStore(githubConfig({ projects: [] })))), { repos: 0, listed: 0, matched: 0, errors: [] }, 'nothing configured is an empty summary, not an error')
})

test('/github/sync: forwards the optional repository id and answers with the summary the panel reads', async () => {
  const store = makeStore(githubConfig())
  const urls = []
  let reply = null
  let body = { project: 'a' }
  configureV8Routes({
    readJsonBody: async () => body,
    sendJson: (res, status, out) => { reply = { status, out } },
    publicState: () => ({ marker: 'state' }),
  })
  await withGlobalFetch(async url => { urls.push(String(url)); return json([]) }, async () => {
    assert.equal(await handleV8Route({ method: 'POST', route: '/github/sync', req: { headers: {} }, res: {}, store, url: new URL('http://x/github/sync') }), true)
    assert.equal(reply.status, 200)
    assert.equal(reply.out.ok, true)
    assert.deepEqual({ repos: reply.out.summary.repos, listed: reply.out.summary.listed, matched: reply.out.summary.matched, errors: reply.out.summary.errors }, { repos: 1, listed: 0, matched: 0, errors: [] })
    assert.equal(reply.out.state.marker, 'state')
    assert.ok(urls.every(url => url.includes('/repos/ns/a/')), 'only the requested repository was synced')

    body = {}
    urls.length = 0
    await handleV8Route({ method: 'POST', route: '/github/sync', req: { headers: {} }, res: {}, store, url: new URL('http://x/github/sync') })
    assert.equal(reply.out.summary.repos, 2, 'no id → every repository')
  })
})

test('the panel reads .summary (repos / listed / matched / errors) and lists failures clearly', () => {
  const panel = source('web/src/studio/panels/integrations.js')
  assert.match(panel, /api\('\/github\/sync', \{\}\)/)
  assert.match(panel, /out\.summary \?\? \{\}/, '要读 summary')
  assert.ok(!/out\.report\b/.test(panel), '不能再读不存在的 out.report')
  assert.match(panel, /summary\.repos \?\? 0/)
  assert.match(panel, /summary\.matched \?\? 0/)
  assert.match(panel, /failed: \$\{errors\.join\(' \| '\)\}/, 'failures must be spelled out, not just counted')
})

test('the integration-health panel retries the github channel through /github/sync (and no longer posts to the removed /gitlab/sync)', () => {
  const panel = source('web/src/studio/panels/governance.js')
  assert.match(panel, /channel === 'github'/)
  assert.match(panel, /api\('\/github\/sync', \{\}\)/)
  assert.match(panel, /out\.summary \?\? \{\}/, 'reads .summary, not the old .report')
  assert.doesNotMatch(panel, /\/gitlab\/sync/)
  assert.doesNotMatch(panel, /channel === 'gitlab'/)
  assert.match(panel, /failed: \$\{errors\.join\(' \| '\)\}/, 'failures are spelled out')
})

test('requirement matrix keeps three states apart: loading / read failure (retryable) / genuinely none', () => {
  const page = source('web/src/studio/pages/requirements.js')
  assert.match(page, /const \[matrixState, setMatrixState\] = React\.useState\(\{ status: 'idle'/)
  assert.match(page, /'data-matrix-loading': ''/)
  assert.match(page, /'data-matrix-error': ''/)
  assert.match(page, /'data-matrix-empty': ''/)
  assert.match(page, /This does not mean "no feature points"/, '读失败不能伪装成空态')
  assert.match(page, /onClick: \(\) => void loadMatrix\(current\.id\) \}/, '要能重试')
})
