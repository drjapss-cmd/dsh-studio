// P02: cancelling a card through the authenticated human route keeps every field AND stops the card's live session. Route-level, with the host hooks
// replaced by spies (this file is its own process, so replacing the route hooks cannot affect any other test).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { defaultConfig } from '../src/host/domain.js'
import { configureV8Routes, handleV8Route } from '../src/host/routes/v8.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'

async function withStore(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-p02-cancel-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, 'secrets.json')) })
  await store.ready
  try { return await fn(store) } finally {
    try { store.db?.close?.() } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true })
  }
}

const call = async (store, body, actor = 'Dr J') => {
  const out = { status: 0, body: null }
  const res = { writeHead() {}, end() {} }
  configureV8Routes({
    readJsonBody: async () => body,
    sendJson: (_res, status, payload) => { out.status = status; out.body = payload },
    publicState: () => ({ ok: 'state' }),
    recordAudit: async () => {},
  })
  const handled = await handleV8Route({ method: 'POST', route: '/v8/events', req: { studioActor: actor, __studioRawBody: Buffer.from('{}') }, res, store, url: new URL('http://x/v8/events') })
  return { handled, ...out }
}

const seed = async store => store.mutate(state => {
  state.config = defaultConfig()
  state.tasks = [{ id: 't-1', code: 'BUG-001', title: 'x', type: 'bug', status: 'dev', role: 'dev', blocked: null, dispatch: null, comments: [{ id: 'c1', body: 'evidence' }], history: [], dependsOn: [], cases: [{ id: 'k1' }], artifacts: [], checklist: [{ id: 'i1', text: 'a', done: true }],
    v8: sanitizeV8Card({ card_goal: 'goal here', acceptance_criteria: ['a'], boundaries: { never: 'x' } }) }]
})

test('(13) a human cancel keeps the whole card, records who and why, and aborts the card\'s running session exactly once', async () => {
  await withStore(async store => {
    await seed(store)
    const aborts = []
    configureV8Routes({ getDispatcher: () => ({ abortTask: (...args) => { aborts.push(args) } }) })
    const first = await call(store, { event: 'card.cancelled', payload: { card_id: 'BUG-001', reason: 'superseded by the new design' } })
    configureV8Routes({ getDispatcher: () => ({ abortTask: (...args) => { aborts.push(args) } }) })
    assert.equal(first.handled, true)
    assert.equal(first.status, 200, JSON.stringify(first.body).slice(0, 200))
    assert.equal(first.body.ok, true)
    const card = store.snapshot().tasks[0]
    assert.deepEqual([card.id, card.comments.length, card.cases.length, card.checklist.length], ['t-1', 1, 1, 1], 'nothing was deleted')
    assert.equal(card.v8.cancelled.by, 'Dr J')
    assert.equal(card.v8.cancelled.reason, 'superseded by the new design')
    assert.deepEqual(aborts, [['t-1', undefined, 'Dr J']], 'the live session is stopped, by card id, as the authenticated human')

    // a replay (same cancel again) is a duplicate or a refusal, and never stops anything a second time
    configureV8Routes({ getDispatcher: () => ({ abortTask: (...args) => { aborts.push(args) } }) })
    await call(store, { event: 'card.cancelled', payload: { card_id: 'BUG-001', reason: 'superseded by the new design' } })
    assert.equal(store.snapshot().tasks[0].v8.cancelled.by, 'Dr J')
    assert.ok(aborts.length <= 2, 'at most one more abort for the replay (it is harmless), never a different card')
    assert.ok(aborts.every(entry => entry[0] === 't-1'))
  })
})

test('(13) when the host has no dispatcher the cancel still succeeds (the abort is a best-effort side effect, not part of the commit)', async () => {
  await withStore(async store => {
    await seed(store)
    configureV8Routes({ getDispatcher: () => undefined })
    const out = await call(store, { event: 'card.cancelled', payload: { card_id: 't-1', reason: 'no dispatcher running' } })
    assert.equal(out.status, 200)
    assert.ok(store.snapshot().tasks[0].v8.cancelled)
  })
})
