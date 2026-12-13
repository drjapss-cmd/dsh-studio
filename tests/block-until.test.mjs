// Conditional blocking (2026-11-26 real machine): BUG-001 was signed by a human but the block marker was still there and a person had to click "Unblock" again.
// Rule: only blocks set by agent / System that carry a checkable condition are unblocked automatically; blocks set by people are always manual.

import assert from 'node:assert/strict'
import test from 'node:test'

import { autoUnblockNote, blockUntilMet, blockUntilOf, shouldAutoUnblock } from '../src/host/block-until.js'

const blocked = (over = {}) => ({ blocked: { by: 'agent', at: 1, reason: '准出只差人工签字', ...over } })

test('explicit human-signoff: satisfied once a human signature is in', () => {
  const task = { ...blocked({ until: 'human-signoff' }), signoff: { by: '张三', actorKind: 'human', note: 'ok' } }
  assert.equal(blockUntilOf(task), 'human-signoff')
  assert.equal(blockUntilMet(task, []), true)
  assert.equal(shouldAutoUnblock(task, []), true)
})

test('an AI proxy signature does not count (same standard as the exit gate)', () => {
  const task = { ...blocked({ until: 'human-signoff' }), signoff: { by: '支付产品经理', actorKind: 'agent', note: 'ok' } }
  assert.equal(blockUntilMet(task, []), false)
  assert.equal(shouldAutoUnblock(task, []), false)
  const none = { ...blocked({ until: 'human-signoff' }), signoff: null }
  assert.equal(blockUntilMet(none, []), false)
})

test('legacy data without until: the condition is recognised from reason; if not recognised there is no automatic unblock', () => {
  assert.equal(blockUntilOf(blocked({ reason: '准出只差人工签字：AI 签字 actorKind=agent 不计入' })), 'human-signoff')
  assert.equal(blockUntilOf(blocked({ reason: '先收口子卡再签主卡：还有 1 张子卡没完成' })), 'sub-cards-done')
  assert.equal(blockUntilOf(blocked({ reason: '准出只差**人工两签**：①先关子卡 BUG-001…②再签本卡' })), 'sub-cards-done', '先关子卡优先：子卡关了就先解这个条件')
  assert.equal(blockUntilOf(blocked({ reason: '①先关子卡 BUG-001 ②再签本卡' })), 'sub-cards-done')
  assert.equal(blockUntilOf(blocked({ reason: '准出闸门只认人签：产品验收已通过，签字已写（by=支付产品经理）' })), 'human-signoff')
  assert.equal(blockUntilOf(blocked({ reason: '等上游接口对接' })), '')
  const unknown = { ...blocked({ reason: '等上游接口对接' }), signoff: { by: '张三', actorKind: 'human' } }
  assert.equal(blockUntilMet(unknown, []), false)
})

test('sub-cards-done: satisfied only when all child cards are done; no child cards means no unblock', () => {
  const task = { id: 'p', ...blocked({ until: 'sub-cards-done' }) }
  assert.equal(blockUntilMet(task, [{ id: 'c1', parent: 'p', status: 'done' }, { id: 'c2', parent: 'p', status: 'accept' }]), false)
  assert.equal(blockUntilMet(task, [{ id: 'c1', parent: 'p', status: 'done' }, { id: 'c2', parent: 'p', status: 'done' }]), true)
  assert.equal(blockUntilMet(task, [{ id: 'x', parent: 'other', status: 'done' }]), false)
})

test('a block set by a person is never unblocked automatically (even when the condition is met)', () => {
  const task = { ...blocked({ by: '张三', until: 'human-signoff' }), signoff: { by: '李四', actorKind: 'human' } }
  assert.equal(blockUntilMet(task, []), true, '条件本身是满足的')
  assert.equal(shouldAutoUnblock(task, []), false, '但人挂的必须人点')
})

test('a system block (AI made no progress in a row) has no condition code and is not unblocked automatically', () => {
  const task = { ...blocked({ by: 'System', reason: 'The AI ran 3 rounds in a row without advancing this card' }) }
  assert.equal(blockUntilOf(task), '')
  assert.equal(shouldAutoUnblock(task, []), false)
  assert.match(autoUnblockNote(blocked({ until: 'human-signoff' })), /Human acceptance sign-off/)
})
