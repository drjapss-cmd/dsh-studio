// Merge gate: computes "can it be merged" + publishes the verdict as a GitLab commit status.
// How it differs from exit criteria is written in two assertions: it can merge without sign-off (merging looks at evidence, acceptance looks at people).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SecretStore, StudioStore } from '../src/host/store.js'
import { gitlabMergeRequestDetail, gitlabSyncMergeRequests, mergeMergeRequest, publishMergeGate } from '../src/host/integrations.js'
import { MERGE_GATE_NAME, mergeGateFor, mergeGateNeedsRefresh } from '../src/host/merge-gate.js'
import { configureCodingRoutes, handleCodingRoute } from '../src/host/routes/coding.js'

const baseTask = (overrides = {}) => ({
  id: 't-m1',
  code: 'DEV-001',
  title: '(self-check) merge gate',
  type: 'dev',
  status: 'review',
  project: 'proj-1',
  service: '',
  gitlabProject: 'gl-1',
  gitlabMR: { iid: 7, title: 'feat', state: 'opened', url: '' },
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
  config: { experts: [], projects: [], gitlab: { projects: [] } },
  requirements: [],
  tasks: [task],
})

test('merge gate: cards without code changes are not applicable and are not blocked', () => {
  const gate = mergeGateFor(stateFor(baseTask({ coding: null, gitlabMR: { iid: 0 } })), baseTask({ coding: null, gitlabMR: { iid: 0 } }))
  assert.equal(gate.applicable, false)
  assert.equal(gate.ready, true)
})

test('merge gate: blocks when review has not passed / cases never ran / cases failed', () => {
  const pending = baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } })
  assert.equal(mergeGateFor(stateFor(pending), pending).ready, false)
  assert.match(mergeGateFor(stateFor(pending), pending).blockers.join(), /Code review has not passed yet/)

  const draftOnly = baseTask({ cases: [{ id: 'c1', title: 'Title only', result: 'pending' }] })
  assert.match(mergeGateFor(stateFor(draftOnly), draftOnly).blockers.join(), /have only a title/)

  const failed = baseTask({ cases: [{ id: 'c1', title: 'Broken', result: 'fail', shell: { command: 'pnpm test', expectExit: 0 } }] })
  assert.match(mergeGateFor(stateFor(failed), failed).blockers.join(), /test cases failed/)

  const neverRan = baseTask({ cases: [{ id: 'c1', title: 'Never ran', result: 'pending', http: { method: 'GET', url: '/api/x', expectStatus: 200 } }] })
  assert.match(mergeGateFor(stateFor(neverRan), neverRan).blockers.join(), /None of the 1 executable test cases passed/)
})

test('merge gate: blocks when the project check did not run / did not pass, the run record mismatches, or the pipeline failed', () => {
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

  const pipeline = baseTask({ coding: { ...baseTask().coding, gitlab: { pipeline: 'failed', commitList: [] } } })
  assert.match(mergeGateFor(stateFor(pipeline), pipeline).blockers.join(), /GitLab pipeline did not pass/)
})

test('merge gate: an MR without a run record must be blocked (empty evidence cannot pass the gate)', () => {
  const task = baseTask({ coding: null })
  const gate = mergeGateFor(stateFor(task), task)
  assert.equal(gate.applicable, true, 'An MR makes the gate applicable')
  assert.equal(gate.ready, false)
  assert.match(gate.blockers.join(), /No run record yet/)
})

test('merge gate: not the same as exit criteria — it can merge without sign-off (merging looks at evidence)', () => {
  const task = baseTask({ signoff: null, checklist: [] })
  assert.equal(mergeGateFor(stateFor(task), task).ready, true, 'Acceptance sign-off must not block merging')
})

test('route: publish=false only returns the verdict and works without GitLab configured (the self-check script takes this path)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-merge-route-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => { state.tasks.push(baseTask()) })
    let captured = null
    configureCodingRoutes({
      readJsonBody: async () => ({ id: 't-m1', publish: false }),
      sendJson: (res, status, body) => { captured = { status, body } },
      publicState: () => ({}),
      publishMergeGate: async () => { throw new Error('GitLab must not be called when publish=false') },
    })
    const handled = await handleCodingRoute({ method: 'POST', route: '/task/merge-gate', req: {}, res: {}, store, url: new URL('http://x/task/merge-gate') })
    assert.equal(handled, true)
    assert.equal(captured.status, 200)
    assert.equal(captured.body.published, false)
    assert.equal(captured.body.gate.applicable, true)
    assert.equal(captured.body.gate.ready, true, JSON.stringify(captured.body.gate.blockers))
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auto refresh: republish only when the head commit changed / the verdict changed / the last publish failed; do not flood statuses otherwise', () => {
  assert.equal(mergeGateNeedsRefresh({ mergeGate: null }, { sha: 'a', ready: false }), true, 'Never published → publish')
  const published = { sha: 'a', state: 'failed', error: '' }
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'a', ready: false }), false, 'Identical → do not republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'b', ready: false }), true, 'Head commit changed → republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: published }, { sha: 'a', ready: true }), true, 'Verdict changed → republish')
  assert.equal(mergeGateNeedsRefresh({ mergeGate: { ...published, error: 'HTTP 500' } }, { sha: 'a', ready: false }), true, 'Last publish failed → retry')
})

test('sync auto-refreshes the gate: republish once on a new commit, not when nothing changed', async () => {
  const posted = []
  let headSha = 'sha1111'
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      const send = (code, payload) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)) }
      if (req.method === 'GET' && req.url.includes('/merge_requests?state=opened')) {
        return send(200, [{ iid: 7, sha: headSha, state: 'opened', source_branch: 'task/dev-001', target_branch: 'main', title: 'feat', web_url: 'http://x/7' }])
      }
      if (req.method === 'GET' && req.url.includes('/merge_requests/7/changes')) return send(200, { changes: [], commits_count: 0 })
      if (req.method === 'GET' && req.url.includes('/merge_requests/7/pipelines')) return send(200, [])
      if (req.method === 'GET' && req.url.includes('/merge_requests/7/commits')) return send(200, [])
      if (req.method === 'GET' && req.url.includes('/merge_requests/7')) {
        return send(200, { iid: 7, sha: headSha, state: 'opened', source_branch: 'task/dev-001', target_branch: 'main', title: 'feat', web_url: 'http://x/7' })
      }
      if (req.method === 'POST' && req.url.includes('/statuses/')) {
        posted.push({ sha: req.url.split('/statuses/')[1], body: JSON.parse(body === '' ? '{}' : body) })
        return send(201, { id: posted.length })
      }
      return send(404, {})
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const dir = mkdtempSync(join(tmpdir(), 'dsh-gate-sync-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    const project = { id: 'gl-1', name: 'demo', url: '', project: 'demo/order', group: '', token: '', syncEnabled: true, syncLabel: '', lastSyncAt: 0, lastSyncError: '' }
    await store.mutate(state => {
      state.config.gitlab = { ...state.config.gitlab, url: `http://127.0.0.1:${port}`, token: 't', projects: [project] }
      state.tasks.push(baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } }))
    })

    // First sync: no status published yet → publish one
    await gitlabSyncMergeRequests(store, store.snapshot().config, project)
    assert.equal(posted.length, 1, 'The first sync should publish one status')
    assert.equal(posted[0].sha, 'sha1111')

    // Second sync: identical → do not republish
    await gitlabSyncMergeRequests(store, store.snapshot().config, project)
    assert.equal(posted.length, 1, 'Nothing changed, so do not publish again')

    // New commit pushed (new sha) → republish, attached to the new commit
    headSha = 'sha2222'
    await gitlabSyncMergeRequests(store, store.snapshot().config, project)
    assert.equal(posted.length, 2, 'A new head commit must republish')
    assert.equal(posted[1].sha, 'sha2222')
  } finally {
    store.db?.close?.()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('merge: no request when the gate fails; the GitLab merge API is called and recorded only once it passes', async () => {
  let mergeCalls = 0
  const server = createServer((req, res) => {
    const send = (code, payload) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)) }
    if (req.method === 'PUT' && req.url.includes('/merge_requests/7/merge')) {
      mergeCalls += 1
      return send(200, { iid: 7, state: 'merged', merge_commit_sha: 'merge123456', web_url: 'http://x/7' })
    }
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/changes')) return send(200, { changes: [{ new_path: 'src/x.js' }] })
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/commits')) return send(200, [{ id: 'abc123456789', short_id: 'abc12345', title: 'feat', author_name: 'dev' }])
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/pipelines')) return send(200, [])
    if (req.method === 'GET' && req.url.includes('/merge_requests/7')) return send(200, { iid: 7, sha: 'abc123456789', state: 'opened', web_url: 'http://x/7' })
    return send(404, {})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const dir = mkdtempSync(join(tmpdir(), 'dsh-merge-real-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.gitlab = { ...state.config.gitlab, url: `http://127.0.0.1:${port}`, token: 't', projects: [{ id: 'gl-1', name: 'demo', url: '', project: 'demo/order', group: '', token: '', syncEnabled: false, syncLabel: '', lastSyncAt: 0, lastSyncError: '' }] }
      state.tasks.push(baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } }))
    })
    // Review not passed → rejected, and no request may be sent
    await assert.rejects(() => mergeMergeRequest(store, 't-m1', { by: 'Architect' }), /Merge gate not passed/)
    assert.equal(mergeCalls, 0, 'GitLab must not be touched while the gate fails')

    // Review passed → really merge
    await store.mutate(state => {
      const target = state.tasks.find(item => item.id === 't-m1')
      target.coding = { ...target.coding, review: { status: 'approved', by: 'Architect', note: 'ok' } }
    })
    const merged = await mergeMergeRequest(store, 't-m1', { by: 'Architect' })
    assert.equal(mergeCalls, 1)
    assert.equal(merged.state, 'merged')
    assert.equal(merged.sha, 'merge123456')
    const after = store.snapshot().tasks.find(item => item.id === 't-m1')
    assert.equal(after.gitlabMR.state, 'merged')
    assert.equal(after.coding.mergedBy, 'Architect')
    assert.ok(after.coding.mergedAt > 0)
    assert.ok((after.history ?? []).some(entry => String(entry.note ?? '').includes('Merged MR !7 in GitLab')))
  } finally {
    store.db?.close?.()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('GitLab 15.3 /changes does not give commits_count: fall back to the commits endpoint, do not report 1 commit as 0', async () => {
  const server = createServer((req, res) => {
    const send = (code, payload) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)) }
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/changes')) {
      // Real 15.3 shape: only changes / changes_count / overflow, no commits_count
      return send(200, { changes: [{ new_path: 'src/a.js' }, { new_path: 'src/b.js' }], changes_count: '2', overflow: false })
    }
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/commits')) return send(200, [{ id: 'deadbeefdeadbeef', short_id: 'deadbeef', title: 'feat', author_name: 'dev' }])
    if (req.method === 'GET' && req.url.includes('/merge_requests/7/pipelines')) return send(200, [])
    return send(404, {})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const config = { gitlab: { url: `http://127.0.0.1:${port}`, token: 't' } }
    const project = { id: 'gl-1', project: 'demo/order', url: '', token: '' }
    const detail = await gitlabMergeRequestDetail(config, project, 7)
    assert.equal(detail.changes.files.length, 2)
    assert.equal(detail.changes.commits, 1, 'When commits_count is missing, fall back to the count from the commits endpoint')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('publish: send the verdict as a studio/merge-gate commit status and write it back to the card', async () => {
  const posted = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      if (req.method === 'GET' && req.url.includes('/merge_requests/7')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ iid: 7, sha: 'feedfacecafe', state: 'opened' }))
        return
      }
      if (req.method === 'POST' && req.url.includes('/statuses/')) {
        posted.push({ url: req.url, body: JSON.parse(body === '' ? '{}' : body) })
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 1 }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const dir = mkdtempSync(join(tmpdir(), 'dsh-merge-gate-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.gitlab = {
        url: `http://127.0.0.1:${port}`, token: 'test-token', group: '', project: '', syncEnabled: false, syncLabel: '',
        lastSyncAt: 0, lastSyncError: '',
        projects: [{ id: 'gl-1', name: 'demo', url: '', project: 'demo/order', group: '', token: '', syncEnabled: false, syncLabel: '', lastSyncAt: 0, lastSyncError: '' }],
      }
      state.tasks.push(baseTask({ coding: { ...baseTask().coding, review: { status: 'pending' } } }))
    })

    const failed = await publishMergeGate(store, 't-m1', { by: 'Architect' })
    assert.equal(failed.status.state, 'failed')
    assert.equal(posted.length, 1)
    assert.match(posted[0].url, /statuses\/feedfacecafe$/, 'The status must be attached to the MR head commit')
    assert.equal(posted[0].body.name, MERGE_GATE_NAME)
    assert.equal(posted[0].body.state, 'failed')
    assert.ok(posted[0].body.description.length > 0, 'The description must not be empty')
    const stored = store.snapshot().tasks.find(item => item.id === 't-m1')
    assert.equal(stored.mergeGate.state, 'failed')
    assert.equal(stored.mergeGate.sha, 'feedfacecafe')
    assert.ok(stored.mergeGate.blockers.some(item => item.includes('Code review')), 'The blocking reasons must be stored too')

    // Republish after the fix: this time it must be success
    await store.mutate(state => {
      const target = state.tasks.find(item => item.id === 't-m1')
      target.coding = { ...target.coding, review: { status: 'approved', by: 'Architect', note: 'ok' } }
    })
    const passed = await publishMergeGate(store, 't-m1', { by: 'Architect' })
    assert.equal(passed.status.state, 'success')
    assert.equal(posted.length, 2)
    assert.equal(posted[1].body.state, 'success')
    assert.equal(store.snapshot().tasks.find(item => item.id === 't-m1').mergeGate.state, 'success')

    // A card without an MR: an explicit error, no silent pass
    await store.mutate(state => {
      const target = state.tasks.find(item => item.id === 't-m1')
      target.gitlabMR = { iid: 0, title: '', state: '', url: '' }
    })
    await assert.rejects(() => publishMergeGate(store, 't-m1', { by: 'Architect' }), /not linked to an MR/)
  } finally {
    store.db?.close?.()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
})
