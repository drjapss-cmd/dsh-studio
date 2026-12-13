// Dispatch order and inter-card dependencies (issue #225): after splitting, p1 should be dispatched first, not the last report card.
import assert from 'node:assert/strict'
import test from 'node:test'

import { PRIORITY_RANK, agentShare, orderedTasks, planDispatch, waitingFor, waitingNote } from '../src/host/dispatch-order.js'

const task = (id, extra = {}) => ({ id, code: id.toUpperCase(), status: 'dev', priority: 'normal', createdAt: 1000, ...extra })

test('priority really takes part in ordering: urgent before normal, normal before relaxed', () => {
  assert.deepEqual(Object.keys(PRIORITY_RANK), ['urgent', 'normal', 'relaxed'])
  const sorted = orderedTasks([
    task('c', { priority: 'relaxed' }),
    task('a', { priority: 'urgent' }),
    task('b', { priority: 'normal' }),
  ]).map(item => item.id)
  assert.deepEqual(sorted, ['a', 'b', 'c'])
})

test('same priority goes by order: the feature-point sequence written in by splitting is dispatched first', () => {
  const sorted = orderedTasks([
    task('p3', { order: 3 }),
    task('p1', { order: 1 }),
    task('p2', { order: 2 }),
  ]).map(item => item.id)
  assert.deepEqual(sorted, ['p1', 'p2', 'p3'])
})

test('without order, by createdAt then by id: stable and reproducible', () => {
  const sorted = orderedTasks([
    task('b', { createdAt: 2000 }),
    task('a', { createdAt: 1000 }),
    task('c', { createdAt: 2000 }),
  ]).map(item => item.id)
  assert.deepEqual(sorted, ['a', 'b', 'c'], 'id is the tie-breaker for the same createdAt')
  // Sorting the same input twice must give the same result (tick runs every 5 seconds and must not jitter)
  const once = orderedTasks([task('x'), task('y'), task('z')]).map(item => item.id)
  const twice = orderedTasks([task('x'), task('y'), task('z')]).map(item => item.id)
  assert.deepEqual(once, twice)
})

test('new cards arriving in reverse order (unshift) are also dispatched in order: this is the scene of issue #225', () => {
  // Splitting produces p7..p1, and new cards are unshifted to the front of the array
  const unshifted = [task('p7', { order: 7 }), task('p6', { order: 6 }), task('p5', { order: 5 }),
    task('p4', { order: 4 }), task('p3', { order: 3 }), task('p2', { order: 2 }), task('p1', { order: 1 })]
  assert.deepEqual(orderedTasks(unshifted).map(item => item.id), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
})

test('waitingFor: unfinished / nonexistent dependencies both count as waiting; passes once done', () => {
  const byId = new Map([
    ['p1', task('p1', { status: 'done' })],
    ['p2', task('p2', { status: 'dev' })],
  ])
  assert.deepEqual(waitingFor(task('p3', { dependsOn: ['p1'] }), byId), [], 'passes once p1 is done')
  assert.deepEqual(waitingFor(task('p3', { dependsOn: ['p2'] }), byId), ['p2'], 'p2 is still in progress')
  assert.deepEqual(waitingFor(task('p3', { dependsOn: ['p1', 'p9'] }), byId), ['p9'], 'a nonexistent dependency also counts as waiting')
  assert.deepEqual(waitingFor(task('p3'), byId), [], 'no dependencies means empty')
  // Arrays are also accepted
  assert.deepEqual(waitingFor(task('p3', { dependsOn: ['p2'] }), [task('p2', { status: 'dev' })]), ['p2'])
})

test('waitingNote says clearly who is waiting for whom', () => {
  assert.equal(waitingNote(task('p3'), []), '')
  assert.equal(waitingNote(task('p3', { dependsOn: ['p1'] }), ['p1']), 'P3 is waiting for prerequisite cards to finish: p1')
})

/* ── Even distribution when several experts run in parallel (user request 2026-12-01) ──────────────────────── */

const card = (id, extra = {}) => ({ id, code: id.toUpperCase(), status: 'dev', priority: 'normal', createdAt: 1000, ...extra })
const ownerA = { id: 'expert-a', name: 'Alpha' }
const ownerB = { id: 'expert-b', name: 'Beta' }
const ownerOf = map => task => ({ kind: 'expert', expert: map[task.id], label: map[task.id]?.name })

test('limit 2, both have work: 1 card each, one person does not fill both slots', () => {
  const tasks = [card('a1'), card('a2'), card('a3'), card('b1'), card('b2')]
  const plan = planDispatch({}, tasks, { limit: 2, ownerOf: ownerOf({ a1: ownerA, a2: ownerA, a3: ownerA, b1: ownerB, b2: ownerB }) })
  assert.equal(plan.length, 2)
  assert.deepEqual(plan.map(item => item.id).sort(), ['a1', 'b1'], 'one each, and each is the first in that person\'s queue')
})

test('limit 4, two people: 2 cards each (still averaged within each one\'s share)', () => {
  const tasks = [card('a1'), card('a2'), card('a3'), card('b1')]
  const plan = planDispatch({}, tasks, { limit: 4, ownerOf: ownerOf({ a1: ownerA, a2: ownerA, a3: ownerA, b1: ownerB }) })
  assert.deepEqual(plan.map(item => item.id).sort(), ['a1', 'a2', 'b1'])
})

test('someone is already running: deduct the share they occupy first', () => {
  const tasks = [card('a1'), card('b1'), card('b2')]
  const running = new Map([['a1', { taskId: 'running-a', expert: 'expert-a' }]])
  const plan = planDispatch({}, tasks, { limit: 2, ownerOf: ownerOf({ a1: ownerA, b1: ownerB, b2: ownerB }), running })
  assert.deepEqual(plan.map(item => item.id), ['b1'], 'Alpha already holds 1 card and is at the share this round; Beta gets 1 card')
})

test('with only one person having work, the even split does not apply (use the full concurrency)', () => {
  const tasks = [card('a1'), card('a2'), card('a3')]
  const plan = planDispatch({}, tasks, { limit: 2, ownerOf: ownerOf({ a1: ownerA, a2: ownerA, a3: ownerA }) })
  assert.deepEqual(plan.map(item => item.id), ['a1', 'a2'])
})

test('cards nobody owns do not take a place in the plan', () => {
  const tasks = [card('x1'), card('a1')]
  const plan = planDispatch({}, tasks, { limit: 2, ownerOf: ownerOf({ a1: ownerA }) })
  assert.deepEqual(plan.map(item => item.id), ['a1'])
})

test('agentShare: rounded up, at least 1', () => {
  assert.equal(agentShare(2, 2), 1)
  assert.equal(agentShare(4, 3), 2)
  assert.equal(agentShare(8, 3), 3)
  assert.equal(agentShare(1, 5), 1)
  assert.equal(agentShare(0, 0), 1)
})
