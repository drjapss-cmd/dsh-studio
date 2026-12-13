// Pure decisions of the context guard: when should the host compact a dispatch session.
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTEXT_HARD_RATIO,
  CONTEXT_WARN_RATIO,
  compactionSummary,
  compactionTriggerFor,
  contextLine,
  contextRatio,
} from '../src/host/context-guard.js'

test('ratio: only when computable; unknown window returns null (no guessing)', () => {
  assert.equal(contextRatio(64_000, 128_000), 0.5)
  assert.equal(contextRatio(0, 128_000), 0)
  assert.equal(contextRatio(128_000, 128_000), 1)
  assert.equal(contextRatio(undefined, 128_000), null)
  assert.equal(contextRatio(64_000, 0), null, 'window 0 counts as unknown')
  assert.equal(contextRatio(64_000, undefined), null)
  assert.equal(contextRatio(-1, 128_000), null, 'negative: no guessing')
})

test('trigger: 85% is the warning, 97% counts as overflow, the band in between is pressure', () => {
  assert.equal(CONTEXT_WARN_RATIO, 0.85)
  assert.equal(CONTEXT_HARD_RATIO, 0.97)
  assert.equal(compactionTriggerFor(null), null)
  assert.equal(compactionTriggerFor(0.5), null)
  assert.equal(compactionTriggerFor(0.849), null)
  assert.equal(compactionTriggerFor(0.85), 'pressure')
  assert.equal(compactionTriggerFor(0.96), 'pressure')
  assert.equal(compactionTriggerFor(0.97), 'context-overflow')
  assert.equal(compactionTriggerFor(1.4), 'context-overflow', 'sessions above 100% have been seen on real machines')
})

test('description: percentage keeps one decimal; overflow and warning are worded differently', () => {
  assert.equal(contextLine(null, null), '')
  assert.equal(contextLine(0.857, 'pressure'), '85.7% · above the 85% warning line')
  assert.equal(contextLine(1.02, 'context-overflow'), '102% · at the window limit')
  assert.equal(contextLine(0.3, null), '30% · normal')
})

test('compaction result: write history only when something was really compacted; 0 tokens writes nothing', () => {
  assert.equal(compactionSummary(null), '')
  assert.equal(compactionSummary({ shadowedTokenCount: 0, summary: [] }), '')
  assert.equal(compactionSummary({ shadowedTokenCount: 42_000, summary: [{ type: 'text' }] }), 'Compacted 42000 tokens of history (replaced with 1 summary block(s))')
})
