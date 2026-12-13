// issue #243: a compaction failure must translate into "why + what to do next", and permanent dispatch errors do not enter the retry queue.
import assert from 'node:assert/strict'
import test from 'node:test'

import { compactErrorInfo } from '../src/host/context-guard.js'
import { permanentAgentError } from '../src/host/dispatch-state.js'

test('compaction failure: session is open → readable message + active_handle', () => {
  const info = compactErrorInfo(new Error('resume studio-x failed: session "studio-x" is already owned by an active write handle'))
  assert.equal(info.code, 'active_handle')
  assert.match(info.error, /currently open/)
  assert.match(info.hint, /Close/)
})

test('compaction failure: over the window → compact_over_window, carrying the requested size and the window', () => {
  const raw = "desmart API error (400): This model's maximum context length is 1048576 tokens. However, you requested 1888140 tokens (1888124 in the messages, 16 in the completion)."
  const info = compactErrorInfo(new Error(raw))
  assert.equal(info.code, 'compact_over_window')
  assert.equal(info.requestedTokens, 1888140)
  assert.equal(info.contextWindow, 1048576)
  assert.match(info.hint, /rotate|chunks/)
  assert.match(info.error, /cannot possibly succeed/)
})

test('compaction failure: missing credentials and unknown errors are attributed separately', () => {
  assert.equal(compactErrorInfo(new Error('llm-deepseek: no API key for provider route "deepseek-official"')).code, 'no_credential')
  assert.equal(compactErrorInfo(new Error('boom')).code, 'compact_failed')
})

test('permanent dispatch errors: credentials/404/400 are not retried, 429 and 5xx still are', () => {
  assert.equal(permanentAgentError('llm-deepseek: no API key for provider route "deepseek-official"'), 'credentials are not configured')
  assert.equal(permanentAgentError('MISSING_CREDENTIAL: nope'), 'credentials are not configured')
  assert.equal(permanentAgentError('resource not found (404)'), 'model or channel unavailable')
  assert.equal(permanentAgentError('request rejected (400)'), 'request rejected by the model service')
  assert.equal(permanentAgentError('rate limited (429)'), '', '限流是可重试的')
  assert.equal(permanentAgentError('upstream timeout'), '', '超时是可重试的')
  assert.equal(permanentAgentError(''), '')
})
