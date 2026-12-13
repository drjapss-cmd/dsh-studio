// Release gate: approval is now a blocker, no longer just a "heads-up".
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { configureReleasesRoutes, handleReleasesRoute } from '../src/host/routes/releases.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { releaseGate, releaseNotes } from '../src/host/release-model.js'

const task = {
  id: 't-1', code: 'DEV-1', title: 'Inventory reservation', type: 'dev', status: 'done',
  releaseId: 'r-1', requirementId: 'req-1', blocked: null, cases: [{ id: 'c1', title: 'API', result: 'pass' }],
  artifacts: [{ id: 'a1', title: 'Design', content: 'Body' }],
}
const requirement = { id: 'req-1', code: 'REQ-2026-001', title: 'Inventory reservation', status: 'active' }
const state = { tasks: [task], requirements: [requirement], config: { environments: [], releaseRules: {} } }
const release = {
  id: 'r-1', version: 'v1.0.0', name: 'Inventory reservation go-live', owner: '',
  tagName: 'v1.0.0', status: 'draft', plannedAt: 0, releasedAt: 0,
  smoke: [{ id: 's1', text: 'Core path smoke test', done: true }],
  approvals: [],
}

test('releaseGate: no approval is a blocker, ready=false', () => {
  const gate = releaseGate(state, { ...release })
  assert.equal(gate.ready, false)
  assert.match(gate.blockers.join(' '), /release approval/)
  assert.equal(gate.stats.approvals, 0)
})

test('releaseGate: ready only when someone approved and all other conditions are met', () => {
  const approved = { ...release, approvals: [{ id: 'ap-1', by: 'Product owner', role: 'release', at: 1, note: 'Acceptance passed' }] }
  const gate = releaseGate(state, approved)
  assert.deepEqual(gate.blockers, [], 'there should be no blocker left once approval is in place: ' + gate.blockers.join('; '))
  assert.equal(gate.ready, true)
  assert.equal(gate.stats.approvals, 1)
})

test('releaseGate: an already released version is no longer ready (prevents duplicate releases)', () => {
  const released = { ...release, status: 'released', approvals: [{ id: 'ap-1', by: 'User', at: 1, note: '' }] }
  assert.equal(releaseGate(state, released).ready, false)
})

test('/release/save cannot hand-write "Released / Rolled back": the release gate can only be triggered by the release/rollback actions', async () => {
  configureReleasesRoutes({
    readJsonBody: async req => req.body ?? {},
    sendJson: (res, status, payload) => { res.status = status; res.body = payload },
    publicState: () => ({ revision: 1 }),
  })
  const dir = mkdtempSync(join(tmpdir(), 'dsh-release-status-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  const call = body => {
    const res = {}
    return handleReleasesRoute({
      method: 'POST', route: '/release/save',
      req: { body }, res, store, url: new URL('http://x/release/save'),
    }).then(handled => ({ handled, res }))
  }
  try {
    await store.ready
    await assert.rejects(() => call({ release: { version: 'v9.9.9', name: 'Bypass', status: 'released' } }), /can only be set by the "Release" or "Rollback" actions/)
    await assert.rejects(() => call({ release: { version: 'v9.9.8', name: 'Bypass', status: 'rolled_back' } }), /can only be set by the "Release" or "Rollback" actions/)

    const created = await call({ release: { version: 'v9.9.9', name: 'Normal', status: 'draft' } })
    assert.equal(created.res.status, 200)
    const id = created.res.body.release.id
    await assert.rejects(() => call({ release: { id, status: 'released' } }), /can only be set by the "Release" or "Rollback" actions/)
    const approved = await call({ release: { id, status: 'approved' } })
    assert.equal(approved.res.body.release.status, 'approved', 'Draft → Approved can still be saved')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('releaseNotes: grouped by requirement and card type, ready to paste into a group chat', () => {
  const text = releaseNotes(state, release)
  assert.match(text, /^# v1\.0\.0 Inventory reservation go-live/m)
  assert.match(text, /## Requirements \(1\)/)
  assert.match(text, /REQ-2026-001 Inventory reservation/)
  assert.match(text, /## Development/)
  assert.match(text, /DEV-1 Inventory reservation/)
})

test('releaseGate: approvable only looks at the gates "other than approval" (the approve action must not deadlock)', () => {
  const draft = releaseGate(state, { ...release })
  assert.equal(draft.approvable, true, 'when only approval is missing, clicking approve should be allowed')
  assert.equal(draft.ready, false, 'but it cannot be released yet')
  const openTask = releaseGate({ ...state, tasks: [{ ...task, status: 'dev' }] }, { ...release })
  assert.equal(openTask.approvable, false, 'with other blockers present, approval should be blocked too')
  const approved = releaseGate(state, { ...release, approvals: [{ id: 'ap-1', by: 'User', at: 1, note: '' }] })
  assert.equal(approved.approvable, true)
  const approveAction = releaseGate(state, { ...release }, { ignoreApproval: true })
  assert.equal(approveAction.ready, true, 'the approve action only looks at gates other than approval, otherwise deadlock')
  const approveWithOpen = releaseGate({ ...state, tasks: [{ ...task, status: 'dev' }] }, { ...release }, { ignoreApproval: true })
  assert.equal(approveWithOpen.ready, false, 'approval must also be blocked while other gates have not passed')
})
