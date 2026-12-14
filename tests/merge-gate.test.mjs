// Merge gate: computes "can it be merged" + publishes the verdict as the GitHub commit status `studio/merge-gate`.
// How it differs from exit criteria is written in two assertions: it can merge without sign-off (merging looks at evidence, acceptance looks at people).
//
// Ported from the GitLab version: gitlabMergeRequestDetail → githubPullRequestDetail, gitlabSyncMergeRequests →
// githubSyncPullRequests, mergeMergeRequest → mergePullRequest (which now ALWAYS throws merge_forbidden: the control
// plane never merges), publishMergeGate → GitHub commit status. All GitHub traffic goes to a stubbed globalThis.fetch.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SecretStore, StudioStore } from '../src/host/store.js'
import { sha } from './helpers/p02.mjs'
import { GithubError, defaultGithubConfig } from '../src/host/github.js'
import { changeRequestOf } from '../src/host/change-request.js'
import { configureIntegrations, githubPullRequestDetail, githubSync, githubSyncPullRequests, mergePullRequest, publishMergeGate } from '../src/host/integrations.js'
import { MERGE_GATE_NAME, mergeGateFor, mergeGateLine, mergeGateNeedsRefresh, sanitizeMergeGate } from '../src/host/merge-gate.js'
import { configureCodingRoutes, handleCodingRoute } from '../src/host/routes/coding.js'

// Production wires serviceOf() to a lookup that answers `undefined`; the module default answers `null`, which projectOf()
// (integrations.js:21 + :201) does not tolerate for cards without an explicit githubProject. Wire it like index.js does.
configureIntegrations({ serviceOf: () => undefined })

/* ── fixtures ───────────────────────────────────────────────────────────── */

const PROJECT = { id: 'gh-1', name: 'demo', repo: 'demo/order', baseBranch: 'main', token: '', prMode: 'draft', e2eWorkflow: '', testDeploy: { mode: 'off', workflow: '', ref: '', webhookUrl: '', webhookSecret: '', environment: 'test' } }

const baseTask = (overrides = {}) => ({
  id: 't-m1',
  code: 'DEV-001',
  title: '(self-check) merge gate',
  type: 'dev',
  status: 'review',
  project: 'proj-1',
  service: '',
  githubProject: 'gh-1',
  githubPr: { number: 7, url: 'https://github.com/demo/order/pull/7', title: 'feat', state: 'open', draft: false, head_ref: 'task/dev-001', head_commit_sha: 'feedfacecafe', merged: false, merge_commit_sha: '', repo: 'demo/order', ci: null, at: 1 },
  blocked: null,
  checklist: [],
  artifacts: [],
  comments: [],
  cases: [
    { id: 'c1', title: 'Main flow', result: 'pass', http: { method: 'GET', url: '/api/x', expectStatus: 200 } },
  ],
  coding: {
    agent: 'claude-code',
    branch: 'feat/m',
    commits: [{ sha: 'a1b2c3d4e5f6' }],
    files: [{ path: 'src/x.js' }],
    review: { status: 'approved', by: 'Architect', note: 'Fine' },
    verified: { ok: true },
    gitlab: { pipeline: 'success', commitList: [] },
  },
  ...overrides,
})

const stateFor = task => ({
  config: { experts: [], projects: [], github: { projects: [] } },
  requirements: [],
  tasks: [task],
})

/** A tiny GitHub: `routes` is a list of [method, regex on pathname+search, handler(match, call) → { status, json }]. Unknown → 404. */
function githubStub(routes) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const parsed = new URL(String(url))
    const method = String(init.method ?? 'GET').toUpperCase()
    const call = { method, path: parsed.pathname.replace(/^\/repos\/demo\/order/, '') || '/', search: parsed.search, headers: init.headers ?? {}, body: init.body === undefined ? undefined : JSON.parse(init.body) }
    calls.push(call)
    for (const [verb, pattern, handler] of routes) {
      const match = pattern.exec(call.path + call.search)
      if (verb === method && match !== null) {
        const out = await handler(match, call)
        if (out instanceof Error) throw out
        const status = out.status ?? 200
        return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(out.json ?? {}), json: async () => out.json ?? {} }
      }
    }
    return { ok: false, status: 404, text: async () => '{"message":"Not Found"}', json: async () => ({}) }
  }
  return { fetch, calls, posted: () => calls.filter(call => call.method === 'POST' && call.path.startsWith('/statuses/')) }
}

// Full 40-hex commit bindings (the gateway refuses short SHAs); the same logical commit uses the same seed everywhere.
const SHA_1 = sha('sha-1')
const SHA_2 = sha('sha-2')

const prJson = (overrides = {}) => ({ number: 7, state: 'open', draft: false, title: 'feat', html_url: 'https://github.com/demo/order/pull/7', head: { ref: 'task/dev-001', sha: 'feedfacecafe' }, base: { ref: 'main' }, body: '<!-- studio-card: t-m1 -->', ...overrides })

async function withGlobalFetch(stub, fn) {
  const real = globalThis.fetch
  globalThis.fetch = stub.fetch
  try { return await fn() } finally { globalThis.fetch = real }
}

async function withStore(setup, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-merge-gate-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.github = { ...defaultGithubConfig(), token: 'ghp_test', projects: [{ ...PROJECT }] }
      setup?.(state)
    })
    return await fn(store)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
}

const taskIn = (store, id = 't-m1') => store.snapshot().tasks.find(item => item.id === id)

/* ── the gate itself (pure) ─────────────────────────────────────────────── */

test('merge gate: cards without code changes are not applicable and are not blocked', () => {
  const none = baseTask({ coding: null, githubPr: null })
  const gate = mergeGateFor(stateFor(none), none)
  assert.equal(gate.applicable, false)
  assert.equal(gate.ready, true)
  const emptyPr = baseTask({ coding: null, githubPr: { number: 0, url: '' } })
  assert.equal(mergeGateFor(stateFor(emptyPr), emptyPr).applicable, false, 'a PR record with no number and no url is not a change request')
  assert.match(mergeGateLine(gate), /does not apply/)
})

test('merge gate: blocks when review has not passed / cases never ran / cases failed', () => {
  const pending = baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } })
  assert.equal(mergeGateFor(stateFor(pending), pending).ready, false)
  assert.match(mergeGateFor(stateFor(pending), pending).blockers.join(), /Code review has not passed yet/)

  const changes = baseTask({ coding: { ...baseTask().coding, review: { status: 'changes_requested', note: 'rename the thing' } } })
  assert.match(mergeGateFor(stateFor(changes), changes).blockers.join(), /Code review requested changes: rename the thing/)

  const draftOnly = baseTask({ cases: [{ id: 'c1', title: 'Title only', result: 'pending' }] })
  assert.match(mergeGateFor(stateFor(draftOnly), draftOnly).blockers.join(), /have only a title/)

  const failed = baseTask({ cases: [{ id: 'c1', title: 'Broken', result: 'fail', shell: { command: 'pnpm test', expectExit: 0 } }] })
  assert.match(mergeGateFor(stateFor(failed), failed).blockers.join(), /test cases failed/)

  const neverRan = baseTask({ cases: [{ id: 'c1', title: 'Never ran', result: 'pending', http: { method: 'GET', url: '/api/x', expectStatus: 200 } }] })
  assert.match(mergeGateFor(stateFor(neverRan), neverRan).blockers.join(), /None of the 1 executable test cases passed/)

  const blocked = baseTask({ blocked: { reason: 'waiting', by: 'Ana' } })
  assert.match(mergeGateFor(stateFor(blocked), blocked).blockers.join(), /blocked marker/)
})

test('merge gate: blocks when the project check did not run / did not pass, the run record mismatches, or CI failed', () => {
  const withQuality = (quality) => {
    const state = stateFor(baseTask())
    state.config.projects = [{
      id: 'proj-1', name: 'p', key: 'P', qualityCmd: 'npm run check', qualityTimeoutMs: 60000, services: [],
    }]
    const task = { ...baseTask(), quality }
    state.tasks = [task]
    return { state, task }
  }
  const notRun = withQuality(null)
  assert.match(mergeGateFor(notRun.state, notRun.task).blockers.join(), /has not run yet/)
  const failedQuality = withQuality({ cmd: 'npm run check', ok: false, exitCode: 2, timedOut: false })
  assert.match(mergeGateFor(failedQuality.state, failedQuality.task).blockers.join(), /Project check failed/)
  const okQuality = withQuality({ cmd: 'npm run check', ok: true, exitCode: 0 })
  assert.equal(mergeGateFor(okQuality.state, okQuality.task).ready, true, 'It must pass when everything is green')

  const mismatch = baseTask({ coding: { ...baseTask().coding, verified: { ok: false, missingCommits: ['abc'], missingFiles: [] } } })
  assert.match(mergeGateFor(stateFor(mismatch), mismatch).blockers.join(), /Run record does not match the code/)

  // CI as recorded in the reconciled facts (coding.gitlab.pipeline, the field name the facts shape kept)
  const pipeline = baseTask({ coding: { ...baseTask().coding, gitlab: { pipeline: 'failed', commitList: [] } } })
  assert.match(mergeGateFor(stateFor(pipeline), pipeline).blockers.join(), /GitHub Actions run did not pass/)
})

test('merge gate: a red GitHub Actions run on the linked PR blocks the gate when no reconciled facts exist yet', () => {
  const coding = { ...baseTask().coding }
  delete coding.gitlab
  const red = baseTask({ coding, githubPr: { ...baseTask().githubPr, ci: { state: 'red', url: 'https://github.com/demo/order/actions/runs/1', at: 1 } } })
  assert.match(mergeGateFor(stateFor(red), red).blockers.join(), /GitHub Actions run did not pass/)
  const green = baseTask({ coding, githubPr: { ...baseTask().githubPr, ci: { state: 'green', url: '', at: 1 } } })
  assert.equal(mergeGateFor(stateFor(green), green).ready, true)
  const pending = baseTask({ coding, githubPr: { ...baseTask().githubPr, ci: { state: 'pending', url: '', at: 1 } } })
  assert.equal(mergeGateFor(stateFor(pending), pending).ready, true, 'running CI is not a failure (it is only a blocker for the Human Gate, not this evidence gate)')
})

// SOURCE DEFECT (src/host/merge-gate.js:79): `coding.gitlab.pipeline` is a stale snapshot taken at the last reconcile and, being
// checked first, hides the LIVE state that webhooks/sync keep fresh on `githubPr.ci`. A red run after a green reconcile still passes.
test('merge gate: live GitHub CI (githubPr.ci) wins over a stale reconciled snapshot', () => {
  const stale = baseTask({ githubPr: { ...baseTask().githubPr, ci: { state: 'red', url: '', at: 2 } } }) // coding.gitlab.pipeline stays 'success'
  const gate = mergeGateFor(stateFor(stale), stale)
  assert.equal(gate.ready, false)
  assert.match(gate.blockers.join(), /GitHub Actions run did not pass/)
})

test('merge gate: an PR without a run record must be blocked (empty evidence cannot pass the gate)', () => {
  const task = baseTask({ coding: null })
  const gate = mergeGateFor(stateFor(task), task)
  assert.equal(gate.applicable, true, 'A PR makes the gate applicable')
  assert.equal(gate.ready, false)
  assert.match(gate.blockers.join(), /No run record yet/)
})

test('merge gate: legacy cards that only carry a gitlabMR stay applicable (and are blocked without a run record)', () => {
  const legacy = baseTask({ githubPr: null, coding: null, gitlabMR: { iid: 4, title: 'old', state: 'opened', url: 'https://gitlab.example.com/x/-/merge_requests/4' } })
  assert.equal(changeRequestOf(legacy).kind, 'legacy-gitlab')
  const gate = mergeGateFor(stateFor(legacy), legacy)
  assert.equal(gate.applicable, true)
  assert.equal(gate.ready, false)
})

test('merge gate: not the same as exit criteria — it can merge without sign-off (merging looks at evidence)', () => {
  const task = baseTask({ signoff: null, checklist: [] })
  assert.equal(mergeGateFor(stateFor(task), task).ready, true, 'Acceptance sign-off must not block merging')
  assert.match(mergeGateLine(mergeGateFor(stateFor(task), task)), /Merge gate passed/)
  const bad = baseTask({ cases: [{ id: 'c', title: 'x', result: 'fail', http: { method: 'GET', url: '/', expectStatus: 200 } }] })
  assert.match(mergeGateLine(mergeGateFor(stateFor(bad), bad)), /Merge gate not passed/)
})

test('merge gate: the status name is stable (renaming it would invalidate every repo\'s required check)', () => {
  assert.equal(MERGE_GATE_NAME, 'studio/merge-gate')
})

test('sanitizeMergeGate: keeps the record shape, drops junk, and keeps `applicable`', () => {
  assert.equal(sanitizeMergeGate(null), null)
  assert.equal(sanitizeMergeGate({ state: 'success' }), null, 'a record without a timestamp is not a record')
  const record = sanitizeMergeGate({ at: 5, applicable: false, state: 'weird', sha: 'x'.repeat(100), iid: -3, blockers: Array.from({ length: 20 }, (_, i) => `b${i}`) })
  assert.equal(record.state, 'pending', 'unknown state falls back to pending')
  assert.equal(record.applicable, false)
  assert.equal(record.sha.length, 40)
  assert.equal(record.iid, 0)
  assert.equal(record.blockers.length, 8)
  assert.equal(record.name, MERGE_GATE_NAME)
})

test('route: publish=false only returns the verdict and works without GitHub configured (the self-check script takes this path)', async () => {
  await withStore(null, async store => {
    await store.mutate(state => { state.tasks.push(baseTask()) })
    let captured = null
    configureCodingRoutes({
      readJsonBody: async () => ({ id: 't-m1', publish: false }),
      sendJson: (res, status, body) => { captured = { status, body } },
      publicState: () => ({}),
      publishMergeGate: async () => { throw new Error('GitHub must not be called when publish=false') },
    })
    const handled = await handleCodingRoute({ method: 'POST', route: '/task/merge-gate', req: {}, res: {}, store, url: new URL('http://x/task/merge-gate') })
    assert.equal(handled, true)
    assert.equal(captured.status, 200)
    assert.equal(captured.body.published, false)
    assert.equal(captured.body.gate.applicable, true)
    assert.equal(captured.body.gate.ready, true, JSON.stringify(captured.body.gate.blockers))
  })
})

test('auto refresh: republish only when the head commit changed / the verdict changed / the last publish failed; do not flood statuses otherwise', () => {
  assert.equal(mergeGateNeedsRefresh({ mergeGate: null }, { sha: 'a', ready: false }), true, 'Never published → publish')
  const published = { sha: 'a', state: 'failed', error: '' }
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'a', ready: false }), false, 'Identical → do not republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'b', ready: false }), true, 'Head commit changed → republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'a', ready: true }), true, 'Verdict changed → republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: { ...published, error: 'HTTP 500' } }, { sha: 'a', ready: false }), true, 'Last publish failed → retry')
})

/* ── sync (was gitlabSyncMergeRequests) ─────────────────────────────────── */

const syncRoutes = (state) => [
  ['GET', /^\/pulls\?state=open/, () => ({ json: [prJson({ head: { ref: 'task/dev-001', sha: state.sha } })] })],
  ['GET', /^\/commits\/[^/]+\/check-runs/, () => ({ json: { check_runs: state.checks ?? [] } })],
  ['GET', /^\/commits\/[^/]+\/status/, () => ({ json: { statuses: [] } })],
  ['POST', /^\/statuses\//, (m, call) => ({ status: 201, json: { id: 1, ...call.body } })],
]

test('sync: records the PR, its CI verdict and head_commit_sha on the matched card; unmatched PRs are ignored', async () => {
  const world = { sha: SHA_1, checks: [{ name: 'build', status: 'completed', conclusion: 'success', html_url: 'https://github.com/demo/order/actions/runs/9' }] }
  const stub = githubStub([
    ['GET', /^\/pulls\?state=open/, () => ({ json: [prJson({ head: { ref: 'task/dev-001', sha: world.sha } }), prJson({ number: 8, body: '', head: { ref: 'feature/other', sha: 'zzz' } }), prJson({ number: 9, body: '<!-- studio-card: t-by-marker -->', head: { ref: 'whatever', sha: 'mmm' } })] })],
    ['GET', /^\/commits\/[^/]+\/check-runs/, () => ({ json: { check_runs: world.checks } })],
    ['GET', /^\/commits\/[^/]+\/status/, () => ({ json: { statuses: [] } })],
  ])
  await withStore(state => {
    state.tasks.push(baseTask({ githubPr: null, githubProject: '', status: 'dev', v8: undefined }))
    state.tasks.push(baseTask({ id: 't-by-marker', code: 'DEV-002', githubPr: null, githubProject: '', status: 'dev', v8: undefined }))
    state.tasks.push(baseTask({ id: 't-untouched', code: 'DEV-003', githubPr: null, githubProject: '', status: 'dev', v8: undefined }))
  }, async store => {
    const result = await withGlobalFetch(stub, () => githubSyncPullRequests(store, store.snapshot().config, store.snapshot().config.github.projects[0]))
    assert.deepEqual(result, { listed: 3, matched: 2 })
    const byCode = taskIn(store)
    assert.equal(byCode.githubProject, 'gh-1')
    assert.equal(byCode.githubPr.number, 7)
    assert.equal(byCode.githubPr.head_commit_sha, SHA_1)
    assert.equal(byCode.githubPr.repo, 'demo/order')
    assert.equal(byCode.githubPr.draft, false)
    assert.equal(byCode.githubPr.ci.state, 'green')
    assert.equal(byCode.githubPr.ci.url, 'https://github.com/demo/order/actions/runs/9')
    assert.equal(byCode.v8.head_commit_sha, SHA_1, 'the head commit is tracked on the v8 record too')
    assert.equal(byCode.status, 'dev', 'syncing never moves a card between columns on its own')
    assert.equal(taskIn(store, 't-by-marker').githubPr.number, 9, 'matched through the studio-card marker')
    assert.equal(taskIn(store, 't-untouched').githubPr, null, 'a card with no matching PR is left alone')
    assert.equal(changeRequestOf(byCode).pipeline.status, 'success', 'the card exposes the CI verdict in the legacy-neutral shape')
  })
})

test('sync: a new head commit voids a review pass bound to the old commit and sends the card back to Pending Review', async () => {
  const world = { sha: SHA_2 }
  const stub = githubStub(syncRoutes(world))
  await withStore(state => {
    state.tasks.push(baseTask({
      status: 'test',
      githubPr: { ...baseTask().githubPr, head_commit_sha: SHA_1 },
    }))
  }, async store => {
    // The card was reviewed and passed at SHA_1
    await store.mutate(state => {
      const task = state.tasks[0]
      task.v8 = { ...(task.v8 ?? {}), head_commit_sha: SHA_1, review: { verdict: 'PASS', head_commit_sha: SHA_1, voided: false }, run_state: 'Running', run_id: 'r1' }
    })
    await withGlobalFetch(stub, () => githubSyncPullRequests(store, store.snapshot().config, store.snapshot().config.github.projects[0]))
    const task = taskIn(store)
    assert.equal(task.githubPr.head_commit_sha, SHA_2)
    assert.equal(task.v8.head_commit_sha, SHA_2)
    assert.equal(task.v8.review.voided, true, 'a pass bound to the old commit is void')
    assert.equal(task.status, 'review', 're-review is required')
    assert.ok((task.history ?? []).some(entry => new RegExp(`head commit changed ${SHA_1.slice(0, 10)}`).test(String(entry.note ?? ''))), 'the move leaves a trace')
  })
})

test('sync: the same head commit twice is a no-op for the review state', async () => {
  const world = { sha: SHA_1 }
  const stub = githubStub(syncRoutes(world))
  await withStore(state => { state.tasks.push(baseTask({ status: 'test', githubPr: { ...baseTask().githubPr, head_commit_sha: SHA_1 } })) }, async store => {
    await store.mutate(state => { state.tasks[0].v8 = { ...(state.tasks[0].v8 ?? {}), head_commit_sha: SHA_1, review: { verdict: 'PASS', head_commit_sha: SHA_1, voided: false } } })
    await withGlobalFetch(stub, async () => {
      await githubSyncPullRequests(store, store.snapshot().config, store.snapshot().config.github.projects[0])
      await githubSyncPullRequests(store, store.snapshot().config, store.snapshot().config.github.projects[0])
    })
    const task = taskIn(store)
    assert.equal(task.status, 'test')
    assert.equal(task.v8.review.voided, false)
  })
})

// The GitLab version republished the status from sync whenever the head commit / verdict changed (mergeGateNeedsRefresh).
// The GitHub sync no longer does: after a push the new head carries NO studio/merge-gate status until somebody calls publish by hand,
// and a repo that requires the check cannot be merged even though the gate is green. mergeGateNeedsRefresh is now dead code.
test('sync auto-refreshes the gate: republish once on a new commit, not when nothing changed', async () => {
  const world = { sha: SHA_1 }
  const stub = githubStub(syncRoutes(world))
  await withStore(state => {
    state.tasks.push(baseTask({ githubPr: null, githubProject: '', coding: { ...baseTask().coding, review: { status: 'pending' } } }))
  }, async store => {
    const project = store.snapshot().config.github.projects[0]
    await withGlobalFetch(stub, async () => {
      await githubSyncPullRequests(store, store.snapshot().config, project)
      assert.equal(stub.posted().length, 1, 'The first sync should publish one status')
      assert.match(stub.posted()[0].path, new RegExp(`statuses/${SHA_1}$`))
      await githubSyncPullRequests(store, store.snapshot().config, project)
      assert.equal(stub.posted().length, 1, 'Nothing changed, so do not publish again')
      world.sha = SHA_2
      await githubSyncPullRequests(store, store.snapshot().config, project)
      assert.equal(stub.posted().length, 2, 'A new head commit must republish')
      assert.match(stub.posted()[1].path, new RegExp(`statuses/${SHA_2}$`))
    })
  })
})

test('githubSync: summarises per repository, reports unconfigured repos and API errors without throwing, and stamps the outcome', async () => {
  const world = { sha: SHA_1 }
  const healthy = githubStub(syncRoutes(world))
  await withStore(state => {
    state.config.github.projects.push({ ...PROJECT, id: 'gh-2', name: 'no-token', repo: 'demo/notoken' })
    state.config.github.token = '' // no global token → gh-2 (no token of its own) is not configured
    state.config.github.projects[0].token = 'ghp_own'
    state.tasks.push(baseTask({ githubPr: null, githubProject: '' }))
  }, async store => {
    const summary = await withGlobalFetch(healthy, () => githubSync(store))
    assert.deepEqual({ repos: summary.repos, listed: summary.listed, matched: summary.matched }, { repos: 1, listed: 1, matched: 1 })
    assert.deepEqual(summary.errors, ['no-token: not configured'])
    const config = store.snapshot().config.github
    assert.ok(config.lastSyncAt > 0)
    assert.equal(config.lastSyncError, '')
    assert.ok(config.projects[0].lastSyncAt > 0)
    assert.equal(healthy.calls[0].headers.authorization, 'Bearer ghp_own', 'the repository\'s own token is used')

    // filter by project id
    const none = await withGlobalFetch(healthy, () => githubSync(store, 'does-not-exist'))
    assert.deepEqual(none, { repos: 0, listed: 0, matched: 0, errors: [] })

    // API failure is recorded, not thrown
    const broken = githubStub([['GET', /^\/pulls\?/, () => ({ status: 500, json: { message: 'boom' } })]])
    const failed = await withGlobalFetch(broken, () => githubSync(store, 'gh-1'))
    assert.equal(failed.repos, 1)
    assert.equal(failed.matched, 0)
    assert.match(failed.errors[0], /^demo: GitHub 500/)
    assert.match(store.snapshot().config.github.lastSyncError, /GitHub 500/)
  })
})

/* ── PR detail (was gitlabMergeRequestDetail) ───────────────────────────── */

const detailRoutes = (overrides = {}) => [
  ['GET', /^\/pulls\/7$/, () => ({ json: prJson() })],
  ['GET', /^\/pulls\/7\/files/, () => overrides.files ?? ({ json: [
    { filename: 'src/a.js', status: 'added', additions: 10, deletions: 0 },
    { filename: 'src/b.js', status: 'modified', additions: 2, deletions: 1 },
    { filename: 'src/c.js', status: 'removed', additions: 0, deletions: 5 },
  ] })],
  ['GET', /^\/pulls\/7\/commits/, () => overrides.commits ?? ({ json: [{ sha: 'deadbeefdeadbeefdeadbeef', commit: { message: 'feat: pay\n\nlong body', author: { name: 'dev' } } }] })],
  ['GET', /^\/commits\/[^/]+\/check-runs/, () => overrides.checks ?? ({ json: { check_runs: [{ name: 'build', status: 'completed', conclusion: 'success', html_url: 'https://github.com/demo/order/actions/runs/1' }, { name: 'lint', status: 'completed', conclusion: 'success', html_url: '' }] } })],
  ['GET', /^\/commits\/[^/]+\/status/, () => ({ json: { statuses: [] } })],
]

test('PR detail: changed files, commits and CI come from their own endpoints (commit count is the commits endpoint, never 0 for a real commit)', async () => {
  await withStore(null, async store => {
    const stub = githubStub(detailRoutes())
    const detail = await withGlobalFetch(stub, () => githubPullRequestDetail(store.snapshot().config, store.snapshot().config.github.projects[0], 7))
    assert.deepEqual(detail.changes.files.map(file => [file.path, file.change, file.additions, file.deletions]), [
      ['src/a.js', 'added', 10, 0], ['src/b.js', 'modified', 2, 1], ['src/c.js', 'deleted', 0, 5],
    ])
    assert.equal(detail.changes.commits, 1, 'commit count is derived from the commits endpoint')
    assert.deepEqual(detail.commits, [{ id: 'deadbeefdeadbeefdeadbeef', sha: 'deadbeefdeadbeefdeadbeef', title: 'feat: pay', author: 'dev' }], 'only the first line of the message is the title')
    assert.deepEqual({ status: detail.pipeline.status, ref: detail.pipeline.ref, url: detail.pipeline.url }, { status: 'success', ref: 'task/dev-001', url: 'https://github.com/demo/order/actions/runs/1' })
    assert.deepEqual(detail.ci, { total: 2, passed: 2, failed: 0, skipped: 0, source: 'check-runs' })
    assert.ok(stub.calls.every(call => call.method === 'GET'), 'reading detail never writes')
    assert.ok(stub.calls.some(call => call.path === '/commits/feedfacecafe/check-runs'), 'CI is looked up on the PR head commit')
  })
})

test('PR detail: CI red → pipeline failed; CI still running → running; failed counts are reported', async () => {
  await withStore(null, async store => {
    const config = store.snapshot().config
    const project = config.github.projects[0]
    const red = githubStub(detailRoutes({ checks: { json: { check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }, { name: 'e2e', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/demo/order/actions/runs/2' }] } } }))
    const failed = await withGlobalFetch(red, () => githubPullRequestDetail(config, project, 7))
    assert.equal(failed.pipeline.status, 'failed')
    assert.equal(failed.pipeline.url, 'https://github.com/demo/order/actions/runs/2')
    assert.deepEqual({ total: failed.ci.total, passed: failed.ci.passed, failed: failed.ci.failed }, { total: 2, passed: 1, failed: 1 })
    const running = githubStub(detailRoutes({ checks: { json: { check_runs: [{ name: 'build', status: 'in_progress', conclusion: null }] } } }))
    assert.equal((await withGlobalFetch(running, () => githubPullRequestDetail(config, project, 7))).pipeline.status, 'running')
    const none = githubStub(detailRoutes({ checks: { json: { check_runs: [] } } }))
    const bare = await withGlobalFetch(none, () => githubPullRequestDetail(config, project, 7))
    assert.equal(bare.ci, null, 'no CI signal at all → no test-count evidence ("no evidence" is not "not run")')
    assert.equal(bare.pipeline.status, 'running', 'no signal yet is reported as not-finished, never as success')
  })
})

test('PR detail: every optional endpoint may fail; an unreadable PR yields the empty shape instead of throwing', async () => {
  await withStore(null, async store => {
    const config = store.snapshot().config
    const project = config.github.projects[0]
    const noFiles = githubStub(detailRoutes({ files: { status: 404, json: {} } }))
    const partial = await withGlobalFetch(noFiles, () => githubPullRequestDetail(config, project, 7))
    assert.equal(partial.changes, null)
    assert.equal(partial.commits.length, 1)
    const noCommits = githubStub(detailRoutes({ commits: { status: 500, json: {} } }))
    const onlyFiles = await withGlobalFetch(noCommits, () => githubPullRequestDetail(config, project, 7))
    assert.equal(onlyFiles.changes.files.length, 3)
    assert.equal(onlyFiles.changes.commits, 0)
    assert.deepEqual(onlyFiles.commits, [])
    const gone = githubStub([])
    assert.deepEqual(await withGlobalFetch(gone, () => githubPullRequestDetail(config, project, 7)), { pipeline: null, changes: null, commits: [], ci: null })
  })
})

/* ── merging is never done here ─────────────────────────────────────────── */

test('merge: the control plane never merges — mergePullRequest throws merge_forbidden, even when the gate is green, and sends no request', async () => {
  const stub = githubStub([])
  await withStore(state => { state.tasks.push(baseTask()) }, async store => {
    assert.equal(mergeGateFor(store.snapshot(), taskIn(store)).ready, true, 'precondition: the gate is green')
    await withGlobalFetch(stub, async () => {
      await assert.rejects(() => mergePullRequest(store, 't-m1', { by: 'Architect' }), err => err instanceof GithubError && err.code === 'merge_forbidden' && err.status === 403)
    })
    assert.equal(stub.calls.length, 0, 'GitHub must not be touched at all')
    const after = taskIn(store)
    assert.equal(after.githubPr.merged, false)
    assert.equal(after.githubPr.state, 'open', 'the card never claims the PR was merged')
    assert.equal(after.coding.mergedBy, undefined)
    assert.ok(!(after.history ?? []).some(entry => /merged/i.test(String(entry.note ?? ''))))
  })
})

test('route: POST /task/merge answers with the merge_forbidden reason instead of merging', async () => {
  const stub = githubStub([])
  await withStore(state => { state.tasks.push(baseTask()) }, async store => {
    let captured = null
    configureCodingRoutes({
      readJsonBody: async () => ({ id: 't-m1', by: 'Architect' }),
      sendJson: (res, status, body) => { captured = { status, body } },
      publicState: () => ({}),
      mergePullRequest,
    })
    const handled = await withGlobalFetch(stub, () => handleCodingRoute({ method: 'POST', route: '/task/merge', req: {}, res: {}, store, url: new URL('http://x/task/merge') }))
    assert.equal(handled, true)
    assert.equal(captured.status, 400)
    assert.equal(captured.body.ok, false)
    assert.match(captured.body.error, /never merges/i)
    assert.equal(stub.calls.length, 0)
  })
})

/* ── publish (commit status) ────────────────────────────────────────────── */

test('publish: send the verdict as a studio/merge-gate commit status on the PR head and write it back to the card', async () => {
  const stub = githubStub([['POST', /^\/statuses\/[^/]+$/, () => ({ status: 201, json: { id: 1 } })]])
  await withStore(state => {
    state.tasks.push(baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } }))
  }, async store => {
    await withGlobalFetch(stub, async () => {
      const failed = await publishMergeGate(store, 't-m1', { by: 'Architect' })
      assert.equal(failed.status.state, 'failed')
      assert.equal(failed.gate.ready, false)
      const first = stub.posted()
      assert.equal(first.length, 1)
      assert.equal(first[0].path, '/statuses/feedfacecafe', 'The status must be attached to the PR head commit')
      assert.equal(first[0].headers.authorization, 'Bearer ghp_test')
      assert.equal(first[0].body.context, MERGE_GATE_NAME)
      assert.equal(first[0].body.state, 'failure', 'GitHub calls the failing state "failure"')
      assert.ok(first[0].body.description.length > 0 && first[0].body.description.length <= 140, 'The description must not be empty and fits the 140-char cap')
      const stored = taskIn(store)
      assert.equal(stored.mergeGate.state, 'failed', 'the card keeps the studio-side vocabulary')
      assert.equal(stored.mergeGate.sha, 'feedfacecafe')
      assert.equal(stored.mergeGate.iid, 7)
      assert.equal(stored.mergeGate.by, 'Architect')
      assert.equal(stored.mergeGate.error, '')
      assert.ok(stored.mergeGate.blockers.some(item => item.includes('Code review')), 'The blocking reasons must be stored too')

      // Republish after the fix: this time it must be success
      await store.mutate(state => {
        const target = state.tasks.find(item => item.id === 't-m1')
        target.coding = { ...target.coding, review: { status: 'approved', by: 'Architect', note: 'ok' } }
      })
      const passed = await publishMergeGate(store, 't-m1', { by: 'Architect' })
      assert.equal(passed.status.state, 'success')
      assert.equal(stub.posted().length, 2)
      assert.equal(stub.posted()[1].body.state, 'success')
      assert.equal(taskIn(store).mergeGate.state, 'success')
      assert.deepEqual(taskIn(store).mergeGate.blockers, [])
      assert.ok(stub.calls.every(call => !/merge$/.test(call.path) || call.method === 'GET'), 'publishing never touches a merge endpoint')
    })
  })
})

test('publish: a card without a GitHub pull request gets an explicit error, never a silent pass (and nothing is sent)', async () => {
  const stub = githubStub([['POST', /^\/statuses\//, () => ({ status: 201 })]])
  await withStore(state => { state.tasks.push(baseTask({ githubPr: { number: 0, url: '' } })) }, async store => {
    await withGlobalFetch(stub, async () => {
      await assert.rejects(() => publishMergeGate(store, 't-m1', { by: 'Architect' }), /not linked to a GitHub pull request/)
      await assert.rejects(() => publishMergeGate(store, 'nope', {}), /no task nope/)
      // legacy GitLab-only cards cannot be published to GitHub either
      await store.mutate(state => { state.tasks[0].githubPr = null; state.tasks[0].gitlabMR = { iid: 3, title: 'old', state: 'opened', url: 'https://gl.example.com/x/-/merge_requests/3' } })
      await assert.rejects(() => publishMergeGate(store, 't-m1', {}), /not linked to a GitHub pull request/)
    })
    assert.equal(stub.calls.length, 0)
    assert.equal(taskIn(store).mergeGate ?? null, null, 'nothing is recorded for a card that was never publishable')
  })
})

test('publish: no repository configured / unknown head commit are reported, and the unknown-head case is recorded on the card', async () => {
  const stub = githubStub([['POST', /^\/statuses\//, () => ({ status: 201 })]])
  await withStore(state => { state.tasks.push(baseTask({ githubProject: 'missing' })) }, async store => {
    await store.mutate(state => { state.config.github.projects = [] })
    await withGlobalFetch(stub, async () => {
      await assert.rejects(() => publishMergeGate(store, 't-m1', {}), /No GitHub repository configured/)
    })
  })
  await withStore(state => {
    const task = baseTask()
    task.githubPr.head_commit_sha = ''
    state.tasks.push(task)
  }, async store => {
    await withGlobalFetch(stub, async () => {
      await assert.rejects(() => publishMergeGate(store, 't-m1', {}), /Cannot determine the head commit/)
      assert.equal(stub.calls.length, 0)
      const record = taskIn(store).mergeGate
      assert.equal(record.state, 'failed')
      assert.match(record.error, /head commit/, 'the panel can tell "could not publish" from "not configured"')
      // the v8 head commit is an acceptable fallback source for the sha
      await store.mutate(state => { state.tasks[0].v8 = { ...(state.tasks[0].v8 ?? {}), head_commit_sha: 'cafef00d' } })
      await publishMergeGate(store, 't-m1', {})
      assert.equal(stub.posted().length, 1)
      assert.equal(stub.posted()[0].path, '/statuses/cafef00d')
      assert.equal(taskIn(store).mergeGate.error, '', 'a later successful publish clears the recorded error')
    })
  })
})

test('publish: a GitHub failure is thrown AND recorded on the card so the panel shows "not published" rather than "not configured"', async () => {
  const stub = githubStub([['POST', /^\/statuses\//, () => ({ status: 403, json: { message: 'Resource not accessible by personal access token' } })]])
  await withStore(state => { state.tasks.push(baseTask()) }, async store => {
    await withGlobalFetch(stub, async () => {
      await assert.rejects(() => publishMergeGate(store, 't-m1', { by: 'Architect' }), /GitHub 403/)
    })
    const record = taskIn(store).mergeGate
    assert.equal(record.state, 'failed')
    assert.match(record.error, /GitHub 403/)
    assert.equal(record.sha, 'feedfacecafe')
    assert.equal(mergeGateNeedsRefresh(taskIn(store), { sha: 'feedfacecafe', ready: true }), true, 'a failed publish is retried by the refresh rule')
  })
})

test('publish: a PR with no run record is published as a FAILED status — an empty record is never waved through', async () => {
  const stub = githubStub([['POST', /^\/statuses\//, () => ({ status: 201 })]])
  await withStore(state => { state.tasks.push(baseTask({ coding: null })) }, async store => {
    await withGlobalFetch(stub, async () => {
      const out = await publishMergeGate(store, 't-m1', {})
      assert.equal(out.gate.applicable, true)
      assert.equal(out.status.state, 'failed')
      assert.equal(stub.posted()[0].body.state, 'failure')
      assert.match(stub.posted()[0].body.description, /Merge gate not passed/)
    })
  })
})
