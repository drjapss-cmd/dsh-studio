// 「这条技能有没有用」的读数：只看台账，不加埋点。
// 判据：卡被挂技能的那位专家接手 = 这张卡用上了该技能；卡被打回 = 一次返工。
import assert from 'node:assert/strict'
import test from 'node:test'

import { skillUsage, skillUsageLine } from '../src/host/skill-usage.js'

const card = (overrides = {}) => ({
  id: 't-1', code: 'DEV-001', title: 'x', status: 'done', history: [], agentFailures: 0, reopenCount: 0,
  ...overrides,
})
// 列往回退 = 返工（和效能页 taskRework 同一条定义）
const reworked = { id: 't-2', code: 'DEV-002', title: 'y', status: 'dev', expert: 'dev', history: [{ status: 'review' }, { status: 'dev' }] }

const state = (expertSkills, tasks, extraExperts = []) => ({
  config: { experts: [{ id: 'dev', name: 'Developer', skills: expertSkills }, ...extraExperts] },
  tasks,
})

test('skill usage evidence: how many cards used it and how many were sent back', () => {
  const rows = skillUsage(state(['order-filter'], [card({ expert: 'dev' }), reworked]))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'order-filter')
  assert.equal(rows[0].cards, 2)
  assert.equal(rows[0].done, 1)
  assert.equal(rows[0].rework, 1)
  assert.equal(rows[0].reworkRate, 50, '1 of 2 cards sent back = 50%')
  assert.deepEqual(rows[0].experts, ['Developer'])
  assert.match(rows[0].reasons.map(item => item.reason).join(' '), /sent back 1 time\(s\)/)
})

test('skill usage evidence: a skill no card used does not appear (the panel shows "Not used yet", not 0%)', () => {
  const rows = skillUsage(state(['never-used'], [card()]))
  assert.equal(rows.length, 0, 'No row with 0 cards is produced')
  assert.match(skillUsageLine(undefined), /Not used yet/)
  assert.equal(skillUsageLine({ name: 'x', cards: 0, done: 0, rework: 0, reworkRate: null }).includes('0%'), false, '0 cards must not show as 0%')
})

test('skill usage evidence: disabled experts and cards never dispatched do not count', () => {
  const disabled = { id: 'qa', name: 'Tester', skills: ['qa-check'], enabled: false }
  const idle = card({ id: 't-9', expert: '', dispatch: null })
  const rows = skillUsage(state(['dev-skill'], [card({ expert: 'dev' }), idle], [disabled]))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].cards, 1, 'A card never dispatched does not count as used')
  assert.equal(rows.some(row => row.name === 'qa-check'), false, 'Skills attached to a disabled expert must not be counted')
})

test('skill usage evidence: sorted by covered cards descending, ties by name', () => {
  const multi = { id: 'multi', name: 'Generalist', skills: ['b-skill', 'a-skill'] }
  const rows = skillUsage({
    config: { experts: [{ id: 'dev', name: 'Developer', skills: ['c-skill'] }, multi] },
    tasks: [card({ expert: 'multi' }), card({ id: 't-3', expert: 'dev' }), card({ id: 't-4', expert: 'multi' })],
  })
  assert.deepEqual(rows.map(row => `${row.name}:${row.cards}`), ['a-skill:2', 'b-skill:2', 'c-skill:1'])
})
