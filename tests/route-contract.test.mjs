// Route-level whitelist (the remaining "strict routes" part of issue #11).
//
// Difference from the tool layer: routes have the panel as a first-party caller, so the whitelist is only enabled for write routes with few, well-defined fields.
// These tests prove both that unknown fields are rejected and that **the panel's actual payloads are not caught by mistake**.
import assert from 'node:assert/strict'
import test from 'node:test'

import { declaredRoutes, rejectUnknownFields } from '../src/host/route-contract.js'

test('whitelist: unknown fields are rejected outright and the accepted fields of the route are listed', () => {
  assert.throws(() => rejectUnknownFields('/requirement/review', { id: 'req-1', decision: 'approve', bogus: 1 }), /Unknown field\(s\) "bogus"/)
  assert.throws(() => rejectUnknownFields('/requirement/review', { id: 'req-1', bogus: 1 }), /only accepts/)
  // 多个未知字段一起点名
  assert.throws(() => rejectUnknownFields('/task/merge', { id: 't-1', a: 1, b: 2 }), /Unknown field\(s\) "a, b"/)
})

test('whitelist: payloads the panel actually sends must pass unchanged (first-party callers are not caught by mistake)', () => {
  // 这些形状是逐条 grep 面板调用点抄下来的，见 web/src/studio/**
  const panelPayloads = [
    ['/task/comment', { id: 't-1', body: '评论', author: '人', kind: 'human' }],
    ['/task/comment', { id: 't-1', action: 'remove', commentId: 'c-1', by: '架构师' }],
    ['/task/checklist', { id: 't-1', action: 'toggle', itemId: 'c1', done: true, note: '' }],
    ['/requirement/review', { id: 'req-1', decision: 'approve', note: '', by: '产品', operator: '产品' }],
    ['/requirement/signoff', { id: 'req-1', action: 'sign', note: 'ok', by: '张三' }],
    ['/task/merge-gate', { id: 't-1', by: '人' }],
    ['/task/merge', { id: 't-1', by: '人' }],
    ['/requirement/split', { id: 'req-1' }],
    ['/requirement/pool', { id: 'req-1', pool: { reach: 1, impact: 1, confidence: 1, effort: 1 } }],
    ['/requirement/pool', { id: 'req-1', reach: 1, impact: 1, confidence: 1, effort: 1 }],
  ]
  for (const [route, body] of panelPayloads) {
    assert.doesNotThrow(() => rejectUnknownFields(route, body), `${route} 的面板 payload 被误伤了：${JSON.stringify(body)}`)
  }
})

test('whitelist: unregistered routes and invalid bodies are let through (not handled at this layer)', () => {
  assert.doesNotThrow(() => rejectUnknownFields('/task/update', { id: 't-1', anything: 1 }), '没登记的路由不参与')
  assert.doesNotThrow(() => rejectUnknownFields('/task/merge', null))
  assert.doesNotThrow(() => rejectUnknownFields('/task/merge', 'not-an-object'))
  assert.doesNotThrow(() => rejectUnknownFields('/task/merge', [1, 2]))
})

test('whitelist: the registry itself must be sane (unique routes, non-empty fields)', () => {
  const list = declaredRoutes()
  assert.ok(list.length >= 6, `登记的路由太少：${list.length}`)
  const routes = new Set()
  for (const item of list) {
    assert.ok(item.route.startsWith('/'), `路由要以 / 开头：${item.route}`)
    assert.ok(item.fields.length > 0, `${item.route} 的字段不能为空`)
    assert.ok(!routes.has(item.route), `重复登记：${item.route}`)
    routes.add(item.route)
  }
})
