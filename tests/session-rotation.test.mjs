// issue #243 ①: session rotation -- a session that cannot be compacted moves to `-g<N>` next round; the old session is kept, memory lives on the card.
import assert from 'node:assert/strict'
import test from 'node:test'

import { generationOf, markRotation, sessionIdFor } from '../src/host/session-rotation.js'

test('the first generation keeps the old naming; later generations carry a -g<N> suffix', () => {
  const task = { id: 't-1' }
  assert.equal(sessionIdFor(task, 'architect'), 'studio-t-1-architect')
  assert.equal(sessionIdFor({ ...task, sessionGeneration: 1 }, 'architect'), 'studio-t-1-architect-g1')
  assert.equal(sessionIdFor({ ...task, sessionGeneration: 2 }, 'architect'), 'studio-t-1-architect-g2')
  assert.equal(generationOf(task), 0)
  assert.equal(generationOf({ ...task, sessionGeneration: 3 }), 3)
})

test('markRotation: reclaims the dispatch mark of this column, generation +1, writes history, old session id stays in history', async () => {
  const state = {
    tasks: [{
      id: 't-1', status: 'dev', history: [], updatedAt: 1,
      dispatch: { status: 'dev', state: 'running', sessionId: 'studio-t-1-architect', at: 1, key: 'k' },
    }],
  }
  const store = { mutate: async fn => { fn(state); return state }, snapshot: () => state }
  const generation = await markRotation(store, 't-1', { code: 'compact_over_window', error: 'the history to compact is longer than the model window' })
  const task = state.tasks[0]
  assert.equal(generation, 1)
  assert.equal(task.sessionGeneration, 1)
  assert.equal(task.dispatch.status, '', 'column name cleared so tick re-dispatches')
  assert.equal(task.dispatch.state, 'stopped')
  assert.equal(task.dispatch.rotate, true)
  assert.match(task.history.at(-1).note, /New session next round/)
  assert.match(task.history.at(-1).note, /studio-t-1-architect/, 'the old session id must stay in history')
  assert.equal(sessionIdFor(task, 'architect'), 'studio-t-1-architect-g1', 'next round uses the new generation')
})

test('markRotation: returns 0 when the card does not exist, does not throw', async () => {
  const store = { mutate: async () => ({ tasks: [] }) }
  assert.equal(await markRotation(store, 'nope', { code: 'x' }), 0)
})
