// Statistics behind the Performance page's "Context" tab: multi-frame zstd decoding, session profile (tokens / timing / context / timeline / events), formatting functions.
// These are pure functions, asserted on synthetic event streams without reading real logs.
import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { decodeZstdLog, frameLengthAt, frameRanges } from '../src/host/zstd-log.js'
import {
  charsToTokens, compactionEvents, condenseEvents, injectSummary, profileSession, sampleTimeline, streamTimings, textChars, userCategoryOf,
} from '../src/host/context-profile.js'
import { donutSegments, fmtDuration, fmtElapsed, fmtTokens } from '../web/src/studio/format.js'

const hasZstd = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function'

test('zstd-log: multi-frame logs must be decoded frame by frame (the Node sync API only decodes the first frame)', { skip: !hasZstd && 'this Node has no zstd' }, () => {
  const first = zlib.zstdCompressSync(Buffer.from('{"a":1}\n'))
  const second = zlib.zstdCompressSync(Buffer.from('{"b":2}\n'))
  const buf = Buffer.concat([first, second])
  const ranges = frameRanges(buf)
  assert.equal(ranges.length, 2, 'two frames must split into two ranges')
  assert.equal(ranges[0].start, 0)
  assert.equal(ranges[1].start, first.length)
  assert.equal(decodeZstdLog(buf, zlib.zstdDecompressSync), '{"a":1}\n{"b":2}\n')
  // single frame: measure the length directly
  assert.equal(frameLengthAt(buf, 0), first.length)
  // truncated tail (log is being appended): drop only the partial frame, decode the rest as usual
  const cut = buf.subarray(0, buf.length - 4)
  assert.equal(frameRanges(cut).length, 1)
  assert.equal(decodeZstdLog(cut, zlib.zstdDecompressSync), '{"a":1}\n')
})

test('zstd-log: non-zstd input returns empty without throwing', () => {
  assert.equal(frameRanges(Buffer.from('hello world this is not zstd')).length, 0)
  assert.equal(frameLengthAt(Buffer.from([1, 2]), 0), -1)
  assert.equal(decodeZstdLog(Buffer.alloc(0), zlib.zstdDecompressSync ?? (() => Buffer.alloc(0))), '')
})

test('textChars / userCategoryOf: count only body text, categorize by source', () => {
  assert.equal(textChars([{ type: 'text', text: 'abc' }, { type: 'image' }, { type: 'text', text: 'de' }]), 5)
  assert.equal(textChars(null), 0)
  assert.equal(userCategoryOf('user'), 'user')
  assert.equal(userCategoryOf('skill-catalog'), 'skill')
  assert.equal(userCategoryOf('runtime-context'), 'inject')
  assert.equal(userCategoryOf(''), 'inject')
})

/** A minimal session: one request, one tool call. */
function fixture(extra = {}) {
  const lines = [
    { type: 'session', version: 4, id: 'studio-t-1-dev', createdAt: 1000 },
    { type: 'session/title', time: 1000, data: { title: '[Architect] Test session' } },
    { type: 'request/context', time: 1001, data: { contextWindow: 100000, model: 'm1', provider: 'p1' } },
    { type: 'request/header', time: 1002, data: { header: { config: { model: 'm1', provider: 'p1' }, tools: [{ name: 'a', description: 'x'.repeat(300) }] } } },
    { type: 'system/message', time: 1003, data: { message: { role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 's'.repeat(300) }] } } },
    { type: 'turn/start', time: 1004, data: { turn: 1 } },
    { type: 'step/start', time: 1010, data: { turn: 1, step: 1 } },
    { type: 'user/message', time: 1011, data: { content: [{ type: 'text', text: 'u'.repeat(30) }], source: { kind: 'user' } } },
    { type: 'user/message', time: 1012, data: { content: [{ type: 'text', text: 'k'.repeat(60) }], source: { kind: 'skill-catalog' } } },
    { type: 'user/message', time: 1013, data: { content: [{ type: 'text', text: 'r'.repeat(90) }], source: { kind: 'runtime-context' } } },
    {
      type: 'assistant/message', time: 1020,
      data: {
        turn: 1, step: 1,
        message: { role: 'assistant', content: [{ type: 'reasoning', text: 'z'.repeat(120) }, { type: 'text', text: 'a'.repeat(30) }] },
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheWriteTokens: 0, totalTokens: 1020 },
        stream: [
          { type: 'chunk', time: 1015, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
          { type: 'chunk', time: 1016, chunk: { type: 'block-end', index: 0 } },
          { type: 'chunk', time: 1017, chunk: { type: 'block-start', index: 1, blockType: 'text' } },
          { type: 'chunk', time: 1019, chunk: { type: 'block-end', index: 1 } },
        ],
      },
    },
    { type: 'tool/call', time: 1020, data: { turn: 1, step: 1, name: 'studio_task_get', arguments: '{"id":"t-1"}' } },
    { type: 'tool/result', time: 1020, data: { turn: 1, step: 1, message: { role: 'tool', content: [{ type: 'text', text: 'o'.repeat(60) }] } } },
    { type: 'step/end', time: 1021, data: { turn: 1, step: 1 } },
  ]
  return [...lines, ...(extra.lines ?? [])]
}

test('profileSession: categories, counts, current context and cache hits', () => {
  const profile = profileSession(fixture())
  assert.equal(profile.sessionId, 'studio-t-1-dev')
  assert.equal(profile.title, '[Architect] Test session', 'the session name comes from session/title')
  assert.equal(profile.model, 'm1')
  assert.equal(profile.calls, 1)
  assert.equal(profile.contextWindow, 100000)
  assert.equal(profile.toolCalls, 1)
  assert.equal(profile.turns, 1)
  assert.equal(profile.steps, 1)
  // current context: measured usage of the last request = input + cacheRead
  assert.equal(profile.context.used, 1000)
  assert.equal(profile.context.percent, 1)
  // cache hit = cache read / (input + cache read)
  assert.equal(profile.cacheHit, 0.9)
  const byKey = Object.fromEntries(profile.context.parts.map(part => [part.key, part]))
  assert.equal(byKey.system.chars, 300)
  assert.equal(byKey.system.count, 1)
  assert.equal(byKey.tools.count, 1, 'tool definitions are counted by number, not by characters')
  assert.equal(byKey.user.count, 1)
  assert.equal(byKey.skill.chars, 60)
  assert.equal(byKey.inject.chars, 90)
  assert.equal(byKey.assistant.chars, 30)
  assert.equal(byKey.assistant.count, 1)
  assert.equal(byKey.toolResult.chars, 60)
  // tool calls only enter the token statistics, not the "current context" categories (the host panel likewise counts arguments on the tool definition / call side)
  assert.equal(byKey.toolCall, undefined)
  // token statistics: resent every turn, so system prompt = size per call × number of calls
  const tokenOf = Object.fromEntries(profile.tokens.parts.map(part => [part.key, part]))
  assert.equal(tokenOf.system.tokens, charsToTokens(300))
  assert.equal(tokenOf.reasoning.tokens, charsToTokens(120))
  assert.equal(tokenOf.assistant.tokens, charsToTokens(30))
  // with a single call, the tool call happens after this request — it only enters the cumulative total of the **next** request
  assert.equal(tokenOf.toolCall.tokens, 0)
  assert.ok(profile.tokens.total > 0)
  const percentSum = profile.tokens.parts.reduce((sum, part) => sum + part.percent, 0)
  assert.ok(Math.abs(percentSum - 100) <= 2, 'percentages must add up to about 100, got ' + percentSum)
})

test('profileSession: events and compaction points', () => {
  const profile = profileSession(fixture())
  const labels = profile.events.map(event => event.label)
  assert.ok(labels.includes('Catalog update · skill-catalog'), JSON.stringify(labels))
  assert.ok(labels.includes('State snapshot · runtime-context'), JSON.stringify(labels))
  // compaction: if the second request's context drops by more than 70% from the first → mark compact on the timeline and add an event
  const compressed = fixture({ lines: [
    { type: 'turn/start', time: 1030, data: { turn: 2 } },
    { type: 'step/start', time: 1030, data: { turn: 2, step: 1 } },
    { type: 'assistant/message', time: 1040, data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: 'b'.repeat(10) }] }, usage: { inputTokens: 10, cacheReadTokens: 90, outputTokens: 5, totalTokens: 105 } } },
    { type: 'step/end', time: 1041, data: { turn: 2, step: 1 } },
  ] })
  const compressedProfile = profileSession(compressed)
  assert.equal(compressedProfile.timeline[1].compact, true)
  assert.ok(compressedProfile.events.some(event => event.kind === 'compact'), 'the compaction point must enter the events')
  assert.equal(compactionEvents(compressedProfile.timeline).length, 1)
  // the second request resent the first one's tool call → the tool call must appear in the cumulative total
  const tokenOf = Object.fromEntries(compressedProfile.tokens.parts.map(part => [part.key, part]))
  assert.equal(tokenOf.toolCall.tokens, charsToTokens('{"id":"t-1"}'.length))
})

test('profileSession: timing is split into four stream segments, tool execution counted separately', () => {
  const withTool = fixture({ lines: [
    { type: 'turn/start', time: 1100, data: { turn: 2 } },
    { type: 'step/start', time: 1100, data: { turn: 2, step: 1 } },
    { type: 'job/settled', time: 1110, data: { jobId: 'j1', startedAt: 1100, finishedAt: 1110 } },
    { type: 'step/end', time: 1110, data: { turn: 2, step: 1 } },
  ] })
  const profile = profileSession(withTool)
  // step one: wait 1015-1010=5ms, think 1ms, reply 2ms, step length 11ms
  assert.equal(profile.timing.wait, 5)
  assert.equal(profile.timing.think, 1)
  assert.equal(profile.timing.reply, 2)
  assert.equal(profile.timing.tool, 10)
  assert.equal(profile.timing.total, 21, 'active duration = sum of both steps (11 + 10)')
  const parts = profile.timing.wait + profile.timing.think + profile.timing.reply + profile.timing.params + profile.timing.tool + profile.timing.other
  assert.equal(parts, profile.timing.total, 'the six segments must add up to the total duration')
})

test('streamTimings: logs without a stream do not blow up, all four segments are 0', () => {
  assert.deepEqual(streamTimings({ data: {} }), { first: 0, think: 0, reply: 0, params: 0 })
  assert.deepEqual(streamTimings(null), { first: 0, think: 0, reply: 0, params: 0 })
  const timings = streamTimings({ data: { stream: [
    { time: 10, chunk: { type: 'block-start', index: 0, blockType: 'tool-call' } },
    { time: 30, chunk: { type: 'block-end', index: 0 } },
  ] } })
  assert.equal(timings.first, 10)
  assert.equal(timings.params, 20)
})

test('sampleTimeline / condenseEvents: cap and order', () => {
  const points = Array.from({ length: 100 }, (_, index) => ({ index, used: index }))
  const sampled = sampleTimeline(points, 40)
  assert.equal(sampled.length, 40)
  assert.equal(sampled[39].index, 99, 'the last point must be kept')
  const events = Array.from({ length: 30 }, (_, index) => ({ at: index, chars: 3, label: 'e' + index }))
  const condensed = condenseEvents(events, 10)
  assert.equal(condensed.length, 10)
  assert.equal(condensed[0].label, 'e29', 'the most recent comes first')
  assert.equal(condensed[0].tokens, 1)
})

test('format: token / duration / donut segments', () => {
  assert.equal(fmtTokens(324), '324')
  assert.equal(fmtTokens(5240), '5.2k')
  assert.equal(fmtTokens(908500), '909k')
  assert.equal(fmtTokens(2500000), '2.5M')
  assert.equal(fmtDuration(101), '101ms')
  // average duration used to be written as "2344 s"; above 1 minute the unit must change
  assert.equal(fmtElapsed(2344000), '39 min 4 s')
  assert.equal(fmtElapsed(45000), '45 s')
  assert.equal(fmtElapsed(90000), '1 min 30 s')
  assert.equal(fmtDuration(42600), '42.6s')
  assert.equal(fmtDuration(221000), '3m41s')
  // seconds must not be 60: rounding must carry over to the minute
  assert.equal(fmtDuration(59960), '1m0s')
  assert.equal(fmtDuration(60960), '1m1s')
  // spanning hours / days uses the larger unit; never something like "27192m60s" (seen on real machine 218)
  assert.equal(fmtDuration(7 * 3600 * 1000 + 12 * 60 * 1000), '7h12m')
  assert.equal(fmtDuration(18 * 86400 * 1000 + 21 * 3600 * 1000), '18d21h')
  const segments = donutSegments([{ key: 'a', value: 3 }, { key: 'b', value: 1 }], 10)
  assert.equal(segments.length, 2)
  assert.equal(segments[0].percent, 75)
  assert.equal(segments[1].offset, segments[0].length)
  // all zeros: no division by zero, every segment has length 0, no throw
  const empty = donutSegments([{ key: 'a', value: 0 }], 10)
  assert.equal(empty[0].length, 0)
})
test('sessionsRoot honours DSH_HOME (same convention as the host library) and only falls back to ~/.dsh/sessions when unset', async () => {
  const { sessionsRoot } = await import('../src/host/session-usage.js')
  const { homedir } = await import('node:os')
  const { join } = await import('node:path')
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = join('/tmp', 'studio-home-probe')
  assert.equal(sessionsRoot(), join('/tmp', 'studio-home-probe', 'sessions'))
  delete process.env.DSH_HOME
  assert.equal(sessionsRoot(), join(homedir(), '.dsh', 'sessions'))
  if (before !== undefined) process.env.DSH_HOME = before
})
test('injections aggregate by source: count / tokens / share (the statistics dimensions of issue #250)', () => {
  const events = [
    { kind: 'inject', source: 'skill-catalog', chars: 3000 },
    { kind: 'inject', source: 'skill-catalog', chars: 1000 },
    { kind: 'inject', source: 'runtime-context', chars: 500 },
    { kind: 'inject', source: 'time-context', chars: 100 },
    { kind: 'compact', chars: 0 },
  ]
  const summary = injectSummary(events)
  assert.equal(summary.total.count, 4, 'compaction points are not injections')
  assert.equal(summary.rows[0].source, 'skill-catalog')
  assert.equal(summary.rows[0].count, 2)
  assert.equal(summary.rows[0].chars, 4000)
  assert.equal(summary.rows.reduce((sum, row) => sum + row.percent, 0), 100, 'shares total 100% (±1 is allowed after rounding, exactly 100 here)')
})

test('event sampling: compaction points have their own quota and no longer crowd real injections out', () => {
  const injections = Array.from({ length: 30 }, (_, index) => ({ at: index, kind: 'inject', source: 'skill-catalog', chars: 100, label: 'inject ' + index }))
  const compactions = Array.from({ length: 20 }, (_, index) => ({ at: index, kind: 'compact', chars: 0, label: 'compact ' + index }))
  const list = condenseEvents([...injections, ...compactions], 24)
  assert.equal(list.filter(item => item.kind === 'compact').length, 4, 'at most 4 compaction points')
  assert.equal(list.filter(item => item.kind !== 'compact').length, 20, 'the remaining quota goes to real injections')
})
