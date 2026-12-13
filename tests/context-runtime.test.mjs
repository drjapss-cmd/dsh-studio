// Execution side of the context gate: when the host compaction is called, the trigger, and writing the card history.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { compactStoredSession, compactTight, compactionAvailability, dispatcherDeps, healContexts } from '../src/host/context-runtime.js'

const makeCtx = ({ ratio = 0.5, compactionResult = { shadowedTokenCount: 42_000, summary: [{ type: 'text' }] }, compactionThrows = false } = {}) => {
  const calls = []
  const ctx = {
    get: name => {
      if (name === 'tokenMeter') return { contextPressure: () => ({ pressureTokens: Math.round(ratio * 100_000), contextWindow: 100_000 }) }
      if (name === 'compaction') {
        return {
          /* 闸门在 turn 外面调用，只能用 compactNow；compactIfNeeded 会报「no open turn」。 */
          compactNow: async (agentContext, signal) => {
            calls.push({ trigger: 'compactNow', session: agentContext.session?.id, options: agentContext.options, hasSignal: signal !== undefined, hasMaintenance: typeof agentContext.runMaintenance === 'function' })
            if (compactionThrows) throw new Error('boom')
            return compactionResult
          },
        }
      }
      return undefined
    },
    agents: {
      list: () => [
        { session: { id: 'studio-t-1-dev' } },
        { session: { id: 'studio-chat-x' } },
        { session: { id: 'human-session' } },
      ],
    },
  }
  return { ctx, calls }
}

const deps = (ctx, extra = {}) => {
  const notes = []
  const history = []
  return {
    deps: { ctx, note: text => notes.push(text), modelFor: () => ({ provider: 'acme', model: 'flash' }), appendHistory: async (taskId, text) => history.push({ taskId, text }), ...extra },
    notes,
    history,
  }
}

test('pressure below the line: the host compaction is not called', async () => {
  const { ctx, calls } = makeCtx({ ratio: 0.5 })
  const { deps: d } = deps(ctx)
  const result = await compactTight(d, { session: { id: 's1' } }, { taskId: 't-1' })
  assert.equal(result, null)
  assert.equal(calls.length, 0)
})

test('above 85% triggers with pressure and is written into the card history', async () => {
  const { ctx, calls } = makeCtx({ ratio: 0.9 })
  const { deps: d, notes, history } = deps(ctx)
  const result = await compactTight(d, { session: { id: 's1' } }, { taskId: 't-1' })
  assert.ok(result !== null)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].trigger, 'compactNow', '闸门走 compactNow（外面没有 turn）')
  assert.equal(calls[0].hasMaintenance, true, 'compactNow 需要 runMaintenance')
  assert.equal(calls[0].options.provider, 'acme', '要把模型选择传给宿主，实现才压得动')
  assert.match(notes[0], /90%/)
  assert.equal(history.length, 1)
  assert.match(history[0].text, /automatic compaction/)
})

test('above 97% counts as overflow, using context-overflow; a compaction failure does not throw', async () => {
  const { ctx, calls } = makeCtx({ ratio: 1.02 })
  const { deps: d, notes } = deps(ctx)
  await compactTight(d, { session: { id: 's1' } }, undefined)
  assert.equal(calls[0].trigger, 'compactNow')
  assert.match(notes[0] ?? '', /at the window limit/)

  const broken = makeCtx({ ratio: 0.99, compactionThrows: true })
  const bundle = deps(broken.ctx)
  const result = await compactTight(bundle.deps, { session: { id: 's2' } }, undefined)
  assert.equal(result.ok, false, '失败返回结构化失败（issue #243：不能只回 null，接口要能说出为什么）')
  assert.equal(result.code, 'compact_failed')
  assert.match(bundle.notes.join(' '), /Context compaction failed/)
})

test('compacting 0 tokens (effectively nothing): no history entry, no success reported', async () => {
  const { ctx } = makeCtx({ ratio: 0.9, compactionResult: { shadowedTokenCount: 0, summary: [] } })
  const { deps: d, history } = deps(ctx)
  const result = await compactTight(d, { session: { id: 's1' } }, { taskId: 't-1' })
  assert.equal(result, null)
  assert.equal(history.length, 0)
})

test('no compaction service or no session: safely skipped (no throw)', async () => {
  const noService = { get: () => undefined }
  const noBackend = await compactTight({ ctx: noService }, { session: { id: 's' } }, undefined)
  assert.equal(noBackend.ok, false)
  assert.equal(noBackend.code, 'no_backend', '没有压缩后端要明说，不能静默')
  const { ctx } = makeCtx()
  assert.equal(await compactTight(deps(ctx).deps, undefined, undefined), null)
  assert.equal(await compactTight(deps(ctx).deps, { session: null }, undefined), null)
})

test('startup self-heal: only scans studio- sessions and forces context-overflow', async () => {
  const { ctx, calls } = makeCtx({ ratio: 0.99 })
  const { deps: d } = deps(ctx)
  const healed = await healContexts(d)
  assert.equal(healed, 2, '两个 studio- 会话被压；人类会话不碰')
  assert.deepEqual(calls.map(call => call.session).sort(), ['studio-chat-x', 'studio-t-1-dev'])
  assert.ok(calls.every(call => call.trigger === 'compactNow'))
})

test('dispatcherDeps：把 ctx / note / modelFor / appendHistory 打包给 runtime', () => {
  const dispatcher = {
    ctx: { marker: true },
    note: text => text,
    modelFor: () => ({ provider: 'p', model: 'm' }),
    appendHistory: async () => {},
  }
  const packed = dispatcherDeps(dispatcher)
  assert.equal(packed.ctx, dispatcher.ctx)
  assert.equal(packed.note('x'), 'x')
  assert.deepEqual(packed.modelFor(), { provider: 'p', model: 'm' })
})

test('dispatch really wires the three gates (after mount / before each turn / after each turn)', () => {
  const source = readFileSync(new URL('../src/host/dispatcher.js', import.meta.url), 'utf8')
  assert.match(source, /compactTight\(dispatcherDeps\(this\), handle\?\.agent/, '挂上会话后要过闸门（resume 回来的老会话可能已经满了）')
  assert.match(source, /await compactTight\(dispatcherDeps\(this\), agent, undefined\)/, '每轮 followup 前要过闸门')
  assert.match(source, /compactTight\(dispatcherDeps\(this\), idleAgent, info\)/, '每轮结束后要过闸门')
  assert.match(source, /await this\.healContexts\(\)/, '启动时要自愈已快满的会话')
})
test('startup self-heal ②: with no live session, resume the sessions of cards in progress and release after compacting; completed cards are untouched', async () => {
  const calls = []
  const resumes = []
  const disposed = []
  const ctx = {
    get: name => {
      if (name === 'tokenMeter') return { contextPressure: () => ({ pressureTokens: 99_000, contextWindow: 100_000 }) }
      if (name === 'compaction') {
        return {
          compactNow: async agentContext => {
            calls.push({ session: agentContext.session?.id, trigger: 'compactNow' })
            return { shadowedTokenCount: 12_000, summary: [{ type: 'text' }] }
          },
        }
      }
      return undefined
    },
    agents: { list: () => [] },
  }
  const deps = {
    ctx,
    store: {
      snapshot: () => ({
        tasks: [
          { id: 't-dev', status: 'dev', dispatch: { sessionId: 'studio-t-dev-dev' } },
          { id: 't-done', status: 'done', dispatch: { sessionId: 'studio-t-done-dev' } },
        ],
      }),
    },
    note: () => {},
    modelFor: () => ({ provider: 'acme', model: 'flash' }),
    resumeSession: async sessionId => {
      resumes.push(sessionId)
      return { agent: { session: { id: sessionId } }, dispose: async () => { disposed.push(sessionId) } }
    },
  }

  const healed = await healContexts(deps)
  assert.equal(healed, 1, '只有「开发中」那张会被压')
  assert.deepEqual(resumes, ['studio-t-dev-dev'], '已完成卡的会话不 resume（省一次模型调用）')
  assert.deepEqual(disposed, ['studio-t-dev-dev'], '压完要释放，别把会话挂在内存里')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].trigger, 'compactNow', '步骤②也走 compactNow')
})

test('startup self-heal ②: safely skipped when there is no resume capability', async () => {
  const { healContexts: heal } = await import('../src/host/context-runtime.js')
  const healed = await heal({
    ctx: { get: () => undefined, agents: { list: () => [] } },
    store: { snapshot: () => ({ tasks: [{ id: 't1', status: 'dev', dispatch: { sessionId: 's' } }] }) },
    note: () => {},
  })
  assert.equal(healed, 0)
})
test('manually compacting a historical session: resume → compact → release, and report the size change', async () => {
  const calls = []
  const disposed = []
  const ctx = {
    get: name => {
      if (name === 'tokenMeter') return { contextPressure: () => ({ pressureTokens: 99_000, contextWindow: 100_000 }) }
      if (name === 'compaction') {
        return {
          compactIfNeeded: async (agentContext, trigger) => {
            calls.push({ session: agentContext.session?.id, trigger })
            return { shadowedTokenCount: 88_000, summary: [{ type: 'text' }] }
          },
          /* 手动压缩走 compactNow（宿主允许低于阈值也压） */
          compactNow: async agentContext => {
            calls.push({ session: agentContext.session?.id, trigger: 'manual' })
            return { shadowedTokenCount: 88_000, summary: [{ type: 'text' }] }
          },
        }
      }
      return undefined
    },
  }
  const result = await compactStoredSession({
    ctx,
    note: () => {},
    modelFor: () => ({ provider: 'acme', model: 'flash' }),
    resumeSession: async sessionId => ({ agent: { session: { id: sessionId } }, dispose: async () => { disposed.push(sessionId) } }),
    sessionBytes: () => 1_450_000,
  }, 'studio-t-big', { force: true })

  assert.equal(result.sessionId, 'studio-t-big')
  assert.equal(result.compacted, true)
  assert.equal(result.shadowedTokenCount, 88_000)
  assert.deepEqual(disposed, ['studio-t-big'], '压完必须释放会话')
  assert.equal(calls[0].trigger, 'manual', 'force 走 compactNow（手动）')
  assert.equal(result.bytesBefore, 1_450_000)
  assert.equal(result.mode, 'compactNow')
})

test('manually compacting a historical session: a resume failure gives a readable reason and does not swallow the exception', async () => {
  await assert.rejects(
    compactStoredSession({ ctx: { get: () => undefined }, resumeSession: async () => { throw new Error('session not found') } }, 'nope'),
    /resume nope failed.*session not found/,
  )
  await assert.rejects(compactStoredSession({ ctx: {} }, ''), /sessionId is required/)
  await assert.rejects(compactStoredSession({ ctx: {} }, 'x'), /no agents.resume/)
})
test('state clearly whether this machine has a compaction implementation: when missing it must be visible, not silently skipped', async () => {
  assert.deepEqual(compactionAvailability({ get: () => undefined }), { present: false, hasCompactNow: false, hasCompactIfNeeded: false })
  const full = { get: name => name === 'compaction' ? { compactNow: () => {}, compactIfNeeded: () => {} } : undefined }
  assert.deepEqual(compactionAvailability(full), { present: true, hasCompactNow: true, hasCompactIfNeeded: true })

  // 缺实现时自愈直接返回 0，并留下一条能查的说明（真机上就是这种情况：profile 没挂压缩实现）
  const notes = []
  const healed = await healContexts({ ctx: { get: () => undefined, agents: { list: () => [] } }, note: text => notes.push(text) })
  assert.equal(healed, 0)
  assert.ok(notes.some(text => /no context compaction implementation installed/.test(text)), '应该说明缺实现：' + notes.join(' | '))
})
