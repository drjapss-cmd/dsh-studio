// Isolation guard for concurrent dispatch: concurrency is only safe when "each card has its own worktree".
import assert from 'node:assert/strict'
import test from 'node:test'

import { MAX_CONCURRENT_CEILING, effectiveConcurrency } from '../src/host/parallel-guard.js'

test('concurrency is allowed only when isolation is worktree', () => {
  const ok = effectiveConcurrency({ maxConcurrent: 3, isolation: 'worktree' })
  assert.equal(ok.limit, 3)
  assert.equal(ok.capped, false)
  assert.equal(ok.isolated, true)
})

test('when isolation is not worktree, concurrency is reduced to 1 and the reason is stated (not silent)', () => {
  for (const isolation of ['none', '', undefined, 'shared']) {
    const out = effectiveConcurrency({ maxConcurrent: 4, isolation })
    assert.equal(out.limit, 1, `isolation=${String(isolation)} should be reduced to 1`)
    assert.equal(out.capped, true)
    assert.equal(out.configured, 4, 'must remember the user-configured original value, the panel has to show it')
    assert.match(out.reason, /worktree/)
    assert.match(out.reason, /reduced from 4 to 1/)
  }
})

test('concurrency that is already 1 does not count as a downgrade (no warning)', () => {
  const out = effectiveConcurrency({ maxConcurrent: 1, isolation: 'none' })
  assert.equal(out.limit, 1)
  assert.equal(out.capped, false)
  assert.equal(out.reason, '')
})

test('boundaries: unset, non-numeric, over the limit', () => {
  assert.equal(effectiveConcurrency({}).limit, 1, 'default maxConcurrent=2 with isolation none → reduced to 1')
  assert.equal(effectiveConcurrency({ maxConcurrent: 'x', isolation: 'worktree' }).limit, 2, 'an invalid value goes back to the default 2')
  assert.equal(effectiveConcurrency({ maxConcurrent: 0, isolation: 'worktree' }).limit, 2, '0 also goes back to the default 2')
  assert.equal(effectiveConcurrency({ maxConcurrent: 99, isolation: 'worktree' }).limit, MAX_CONCURRENT_CEILING)
  assert.equal(effectiveConcurrency({ maxConcurrent: -3, isolation: 'worktree' }).limit, 2)
})
