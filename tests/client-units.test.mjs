import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ROLE_LABEL,
  CASE_RESULTS,
  CASE_RESULT_LABEL,
  REQ_STATUS_ORDER,
  REQ_STATUS_LABEL,
  RELEASE_STATUS_ORDER,
  RELEASE_STATUS_LABEL,
  DOC_KIND_ORDER,
  DOC_KIND_LABEL,
  DOC_STATUS_LABEL,
  PRIORITY_LABEL,
  STRATEGY_LABEL,
  TYPE_LABEL,
} from '../web/src/studio/labels.js'
import { buildRoster, columnUnowned, ownerLabel, memberLabel, toDateInput, fromDateInput } from '../web/src/studio/roster.js'
import { fmtTime, fmtDate } from '../web/src/studio/format.js'
import { productChainRow } from '../web/src/studio/collab-chain.js'
import { searchItems, filterItems } from '../web/src/studio/palette.js'

test('labels: every ordered status has a label', () => {
  for (const id of REQ_STATUS_ORDER) {
    assert.ok(REQ_STATUS_LABEL[id], `REQ_STATUS_LABEL is missing ${id}`)
  }
  for (const id of RELEASE_STATUS_ORDER) {
    assert.ok(RELEASE_STATUS_LABEL[id], `RELEASE_STATUS_LABEL is missing ${id}`)
  }
  for (const id of DOC_KIND_ORDER) {
    assert.ok(DOC_KIND_LABEL[id], `DOC_KIND_LABEL is missing ${id}`)
  }
  assert.deepEqual(Object.keys(REQ_STATUS_LABEL).sort(), [...REQ_STATUS_ORDER].sort(), 'REQ_STATUS_LABEL has the same keys as REQ_STATUS_ORDER')
  assert.deepEqual(Object.keys(DOC_STATUS_LABEL).sort(), ['baseline', 'draft', 'review'], 'DOC_STATUS_LABEL covers draft/review/baseline')
})

test('labels: role, case, priority, strategy and type tables are complete', () => {
  for (const role of ['product', 'architect', 'dev', 'qa']) {
    assert.ok(ROLE_LABEL[role], `ROLE_LABEL is missing ${role}`)
  }
  for (const result of CASE_RESULTS) {
    assert.ok(CASE_RESULT_LABEL[result], `CASE_RESULT_LABEL is missing ${result}`)
  }
  for (const table of [PRIORITY_LABEL, STRATEGY_LABEL, TYPE_LABEL]) {
    const values = Object.values(table)
    assert.ok(values.length > 0, 'label table must not be empty')
    assert.equal(new Set(values).size, values.length, 'label table values must be unique: ' + JSON.stringify(values))
  }
})

test('roster: owner labels cover role, team, expert and pool shapes', () => {
  const config = {
    experts: [
      { id: 'expert-a', name: '支付产品经理', emoji: '📦', role: 'product', domain: '支付' },
      { id: 'expert-b', name: '会员产品经理', emoji: '🎯', role: 'product' },
      { id: 'expert-qa', name: '测试工程师', emoji: '🧪', role: 'qa' },
    ],
    teams: [{ id: 'team-1', name: '支付小队' }],
  }
  assert.equal(ownerLabel(config, null), '')
  assert.equal(memberLabel(config, { kind: 'role', id: 'qa' }), 'QA')
  assert.equal(memberLabel(config, { kind: 'team', id: 'team-1' }), '支付小队')
  assert.equal(memberLabel(config, { kind: 'expert', id: 'expert-a' }), '支付产品经理')
  assert.equal(ownerLabel(config, { kind: 'role', id: 'dev' }), 'Developer')
  assert.equal(
    ownerLabel(config, { kind: 'pool', members: [{ kind: 'role', id: 'product' }, { kind: 'expert', id: 'expert-qa' }] }),
    'Product and 1 more',
  )
  assert.equal(ownerLabel(config, { kind: 'pool', members: [] }), '')
})

test('roster: buildRoster puts the four role slots first and skips disabled experts', () => {
  const config = {
    experts: [
      { id: 'expert-a', name: '支付产品经理', role: 'product', enabled: true },
      { id: 'expert-off', name: '停用的', role: 'dev', enabled: false },
    ],
  }
  const roster = buildRoster(config)
  assert.deepEqual(roster.slice(0, 4).map((item) => item.key), ['r:product', 'r:architect', 'r:dev', 'r:qa'])
  assert.ok(roster.some((item) => item.key === 'e:expert-a'), 'enabled expert is listed')
  assert.ok(!roster.some((item) => item.key === 'e:expert-off'), 'disabled expert is skipped')
  assert.equal(roster[0].group, 'Role slot')
})

test('roster: date helpers round-trip a local date', () => {
  assert.equal(toDateInput(0), '')
  assert.equal(toDateInput(null), '')
  const text = toDateInput(Date.parse('2026-11-13T10:20:00+08:00'))
  assert.match(text, /^2026-11-1[23]$/)
  assert.ok(fromDateInput(text) > 0, 'parsed back into a timestamp at end of day')
  assert.equal(fromDateInput(''), 0)
  assert.equal(fromDateInput('not-a-date'), 0)
})

test('format: time helpers never throw on empty input', () => {
  for (const value of [0, null, undefined, '']) {
    assert.equal(typeof fmtTime(value), 'string')
    assert.equal(typeof fmtDate(value), 'string')
  }
  assert.notEqual(fmtTime(Date.parse('2026-11-13T10:20:00+08:00')), '')
})

test('palette: searchItems covers tasks, requirements and releases', () => {
  const state = {
    statuses: [{ id: 'dev', label: '开发中' }],
    tasks: [
      { id: 't1', code: 'DEV-001', title: '退款对账', status: 'dev', owner: { label: '🏛️ 支付架构师' } },
      { id: 't2', code: 'BUG-001', title: '并发超卖', status: 'dev' },
    ],
    requirements: [{ id: 'r1', code: 'REQ-2026-001', title: '会员积分抵扣', domain: '支付', owner: 'ken' }],
    releases: [{ id: 'v1', name: 'v1.0.0', tagName: 'v1.0.0', status: 'draft' }],
  }
  const items = searchItems(state)
  assert.deepEqual(items.map((item) => item.kind), ['task', 'task', 'requirement', 'release'])
  assert.equal(items[0].hint, '开发中 · 🏛️ 支付架构师')
  assert.equal(items[2].hint, 'Requirement · 支付 · ken')
  assert.ok(items[3].hint.startsWith('Release'))
})

test('palette: filterItems matches words, ranks prefixes first and stops when empty', () => {
  const items = [
    { key: 'a', label: 'DEV-001 退款', search: 'dev-001 退款' },
    { key: 'b', label: 'BUG-001 超卖', search: 'bug-001 超卖' },
    { key: 'c', label: 'REQ 退款需求', search: 'req-2026-001 退款需求' },
  ]
  assert.deepEqual(filterItems(items, 'BUG').map((item) => item.key), ['b'])
  assert.deepEqual(filterItems(items, 'bug 超卖').map((item) => item.key), ['b'])
  assert.deepEqual(filterItems(items, 'bug 退款'), [])
  assert.equal(filterItems(items, '').length, 3)
  assert.deepEqual(filterItems(items, 'no-such-word'), [])
  const ranked = filterItems([...items, { key: 'd', label: '退款退款', search: '退款退款' }], '退款')
  assert.equal(ranked.length, 3)
})

test('palette: actions are searchable next to records', async () => {
  const { actionItems, paletteItems } = await import('../web/src/studio/palette.js')
  const actions = actionItems()
  assert.equal(actions.length, 39)
  assert.equal(actions.some((item) => item.id === 'clear-recents'), true, 'a way out of the recent list must exist')
  assert.equal(new Set(actions.map((item) => item.id)).size, 39, 'action ids must be unique')
  for (const item of actions) {
    assert.equal(item.kind, 'action')
    assert.ok(item.label.length > 0 && item.search.length > 0)
  }
  const state = { tasks: [{ id: 't1', code: 'DEV-001', title: '退款对账', status: 'dev' }], requirements: [], releases: [], statuses: [{ id: 'dev', label: '开发中' }] }
  const all = paletteItems(state)
  assert.equal(all.length, 40, '39 actions + one task')
  assert.equal(filterItems(all, 'new requirement')[0].id, 'new-requirement')
  assert.equal(filterItems(all, 'export')[0].kind, 'action')
  assert.equal(filterItems(all, 'theme').length, 3)
  assert.equal(filterItems(all, 'DEV-001')[0].kind, 'task')
  assert.deepEqual(filterItems(all, 'no-such-word'), [])
})

test('palette: recently used actions move to the top and stay bounded', async () => {
  const { sortByRecent, rememberAction, RECENT_LIMIT, actionItems } = await import('../web/src/studio/palette.js')
  const actions = actionItems()
  const first = actions[0].id
  const second = actions[1].id
  const sorted = sortByRecent(actions, [second, first])
  assert.equal(sorted[0].id, second)
  assert.equal(sorted[1].id, first)
  assert.equal(sorted.length, actions.length)
  assert.equal(sortByRecent(actions, []).map((item) => item.id).join(), actions.map((item) => item.id).join())
  assert.equal(sortByRecent(actions, ['no-such-action']).length, actions.length)

  assert.deepEqual(rememberAction([], 'refresh'), ['refresh'])
  assert.deepEqual(rememberAction(['refresh', 'new-task'], 'refresh'), ['refresh', 'new-task'])
  assert.deepEqual(rememberAction(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b'])
  const overflow = Array.from({ length: RECENT_LIMIT + 3 }, (_, index) => 'id-' + index).reduce((acc, id) => rememberAction(acc, id), [])
  assert.equal(overflow.length, RECENT_LIMIT)
})

test('palette: card flows resolve the next column and stop at the last one', async () => {
  const { nextStatusOf } = await import('../web/src/studio/palette.js')
  const state = {
    statuses: [{ id: 'dev', label: '开发中' }, { id: 'review', label: '待评审' }, { id: 'done', label: '已完成' }],
    tasks: [{ id: 't-1', status: 'dev' }, { id: 't-2', status: 'done' }, { id: 't-3' }],
  }
  assert.equal(nextStatusOf(state, 't-1'), 'review')
  assert.equal(nextStatusOf(state, 't-2'), null)
  assert.equal(nextStatusOf(state, 't-3'), null)
  assert.equal(nextStatusOf(state, 'missing'), null)
})

test('palette: forgetting recents clears only the stored key', async () => {
  const { forgetRecents, RECENT_ACTIONS_KEY } = await import('../web/src/studio/palette.js')
  const removed = []
  const previous = globalThis.localStorage
  globalThis.localStorage = { removeItem: (key) => removed.push(key), getItem: () => null, setItem: () => {} }
  try {
    forgetRecents()
    assert.deepEqual(removed, [RECENT_ACTIONS_KEY])
  } finally {
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})

test('palette: a column plan lists its cards and the next column', async () => {
  const { columnPlan } = await import('../web/src/studio/palette.js')
  const state = {
    statuses: [
      { id: 'clarify', label: '待澄清' },
      { id: 'design', label: '待方案' },
      { id: 'done', label: '已完成' },
    ],
    tasks: [
      { id: 't-1', status: 'design' },
      { id: 't-2', status: 'design' },
      { id: 't-3', status: 'clarify' },
    ],
  }
  const middle = columnPlan(state, 'design')
  assert.equal(middle.column.label, '待方案')
  assert.equal(middle.next.label, '已完成')
  assert.deepEqual(middle.ids, ['t-1', 't-2'])
  assert.equal(middle.total, 2)

  const last = columnPlan(state, 'done')
  assert.equal(last.next, null)
  assert.deepEqual(last.ids, [])
  assert.equal(last.total, 0)

  assert.equal(columnPlan(state, 'no-such-column'), null)
})

test('palette: advancing a column moves every card and reports failures', async () => {
  const { advanceColumn } = await import('../web/src/studio/palette.js')
  const state = {
    statuses: [
      { id: 'design', label: '待方案' },
      { id: 'dev_ready', label: '待开发' },
    ],
    tasks: [
      { id: 't-1', code: 'DEV-001', title: '退款对账', status: 'design' },
      { id: 't-2', code: 'DEV-002', title: '积分抵扣', status: 'design' },
    ],
  }
  const calls = []
  const api = async (path, body) => {
    calls.push({ path, body })
    if (body.id === 't-2') throw new Error('Exit gate failed: 2 checklist items are still unchecked')
    return { ok: true }
  }
  const result = await advanceColumn({ api, state, columnId: 'design', confirm: async () => true })
  assert.equal(result.moved, 1)
  assert.equal(result.nextLabel, '待开发')
  assert.equal(result.failed.length, 1)
  assert.equal(result.failed[0].startsWith('DEV-002 积分抵扣'), true)
  assert.deepEqual(calls.map((entry) => entry.body), [
    { id: 't-1', status: 'dev_ready' },
    { id: 't-2', status: 'dev_ready' },
  ])

  const canceled = await advanceColumn({ api, state, columnId: 'design', confirm: async () => false })
  assert.equal(canceled.canceled, true)

  const empty = await advanceColumn({ api, state, columnId: 'dev_ready', confirm: async () => true })
  assert.equal(empty.error, '"待开发" is already the last column')

  const last = await advanceColumn({
    api,
    state: { statuses: [{ id: 'design', label: '待方案' }], tasks: [{ id: 't-1', status: 'design' }] },
    columnId: 'design',
    confirm: async () => true,
  })
  assert.equal(last.error, '"待方案" is already the last column')
})

test('palette: skills from the library are searchable and open the right pane', async () => {
  const { searchItems, paletteItems, filterItems } = await import('../web/src/studio/palette.js')
  const state = {
    tasks: [], requirements: [], releases: [], statuses: [], config: { experts: [], teams: [], projects: [] },
    skills: [
      { name: 'gitlab-mr-review', description: '按团队规范审 MR', tags: ['gitlab', 'review'], enabled: true, users: 1 },
      { name: 'qa-bugfix-verification', description: '缺陷复现与回归', tags: ['qa'], enabled: false, users: 2 },
    ],
  }
  const records = searchItems(state)
  assert.deepEqual(records.map((item) => item.kind), ['skill', 'skill'])
  assert.equal(records[0].label, 'gitlab-mr-review')
  assert.equal(records[0].hint, 'Skill · Enabled · 1 experts using it')
  assert.equal(records[1].hint, 'Skill · Disabled · 2 experts using it')

  const all = paletteItems(state)
  assert.equal(filterItems(all, 'mr-review')[0].kind, 'skill')
  assert.equal(filterItems(all, '回归')[0].id, 'qa-bugfix-verification')
  assert.equal(filterItems(all, 'gitlab')[0].kind, 'skill')
  assert.equal(filterItems(all, 'no-such-skill').length, 0)
})

test('palette: experts, teams and projects are searchable too', async () => {
  const { searchItems, paletteItems, filterItems } = await import('../web/src/studio/palette.js')
  const state = {
    tasks: [], requirements: [], releases: [], statuses: [],
    config: {
      experts: [
        { id: 'architect', name: '架构师', emoji: '🏛️', role: 'architect', domain: '支付' },
        { id: 'expert-1', name: '支付产品经理', emoji: '💳', role: 'product', domain: '支付' },
      ],
      teams: [{ id: 'team-1', name: '支付方案组', members: [{ id: 'architect', name: '架构师' }] }],
      projects: [{ id: 'proj-1', name: '支付中心', services: [{ name: 'payment-api' }], iterations: [{ id: 'it-1' }] }],
    },
  }
  const records = searchItems(state)
  assert.deepEqual(records.map((item) => item.kind), ['expert', 'expert', 'team', 'project'])
  assert.equal(records[0].hint, 'Expert · Architect · 支付')
  assert.equal(records[1].label, '支付产品经理')
  assert.equal(records[2].label, '支付方案组')
  assert.equal(records[3].hint, 'Project · 1 services · 1 iterations')
  const all = paletteItems(state)
  assert.equal(filterItems(all, '支付产品')[0].kind, 'expert')
  assert.equal(filterItems(all, '支付中心')[0].kind, 'project')
  assert.equal(filterItems(all, 'payment-api')[0].kind, 'project')
  assert.equal(filterItems(all, 'open settings projects')[0].id, 'settings:projects')
  assert.equal(filterItems(all, 'skill library').some((item) => item.id === 'settings:skills'), true)
})
test('palette: Ctrl/⌘+Alt shortcuts map to the right action and ignore foreign keys', async () => {
  const { paletteShortcut, isTypingTarget, SHORTCUTS } = await import('../web/src/studio/palette.js')
  const key = (over) => ({ ctrlKey: true, metaKey: false, altKey: true, shiftKey: true, key: 'N', code: 'KeyN', target: null, ...over })

  assert.equal(paletteShortcut(key()), 'new-requirement')
  assert.equal(paletteShortcut(key({ code: 'KeyT', key: 't' })), 'new-task')
  assert.equal(paletteShortcut(key({ code: 'KeyD', key: 'd' })), 'card-dispatch')
  assert.equal(paletteShortcut(key({ ctrlKey: false, metaKey: true, code: 'KeyT', key: 't' })), 'new-task')

  // 组合不对、键位不在表里、事件为空，都不认
  assert.equal(paletteShortcut(key({ altKey: false })), null)
  assert.equal(paletteShortcut(key({ shiftKey: false })), null)  // Ctrl+Alt 是宿主的「新会话」，不能抢
  assert.equal(paletteShortcut(key({ ctrlKey: false, metaKey: false })), null)
  assert.equal(paletteShortcut(key({ code: 'KeyZ', key: 'z' })), null)
  assert.equal(paletteShortcut(null), null)
  assert.equal(paletteShortcut(undefined), null)

  // 在输入框里打字不触发；面板自己的输入框例外（面板开着时也要能切动作）
  assert.equal(paletteShortcut(key({ target: { tagName: 'TEXTAREA' } })), null)
  assert.equal(paletteShortcut(key({ target: { tagName: 'DIV', isContentEditable: true } })), null)
  const paletteInput = { tagName: 'INPUT', getAttribute: (name) => (name === 'data-palette-input' ? '1' : null) }
  assert.equal(paletteShortcut(key({ target: paletteInput })), 'new-requirement')

  // 物理键位优先：macOS 上 Option+字母会变成变音字符，event.key 不可靠
  assert.equal(paletteShortcut(key({ key: 'Dead', code: 'KeyN' })), 'new-requirement')

  // 标签必须和真正认的组合一致，别写着 Ctrl+Shift 却只认 Ctrl+Alt
  assert.equal(SHORTCUTS.length, 3)
  for (const entry of SHORTCUTS) assert.match(entry.label, /^Ctrl\/⌘\+Alt\+Shift\+[A-Z]$/)
  assert.equal(isTypingTarget(null), false)
  assert.equal(isTypingTarget({ tagName: 'input' }), true)
})

test('palette: actions carry their shortcut so a row can print it', async () => {
  const { actionItems, filterItems } = await import('../web/src/studio/palette.js')
  const items = actionItems()
  const byId = new Map(items.map((item) => [item.id, item]))
  assert.equal(byId.get('new-requirement').shortcut, 'Ctrl/⌘+Alt+Shift+N')
  assert.equal(byId.get('new-task').shortcut, 'Ctrl/⌘+Alt+Shift+T')
  assert.equal(byId.get('card-dispatch').shortcut, 'Ctrl/⌘+Alt+Shift+D')
  assert.equal(byId.get('tab:board').shortcut, undefined)
  // 快捷键也要能被搜到，输 "alt" 能命中带快捷键的动作
  assert.ok(filterItems(items, 'alt').some((item) => item.id === 'new-task'))
})

test('roster: case and checklist summaries work with counts or raw arrays', async () => {
  const { caseSummaryOf, checkSummaryOf } = await import('../web/src/studio/roster.js')
  assert.deepEqual(caseSummaryOf({ caseSummary: { total: 7, pass: 5, fail: 1 } }), { total: 7, pass: 5, fail: 1 })
  assert.deepEqual(caseSummaryOf({ cases: [{ result: 'pass' }, { result: 'fail' }, { result: 'skip' }] }), { total: 3, pass: 1, fail: 1 })
  assert.deepEqual(caseSummaryOf({}), { total: 0, pass: 0, fail: 0 })
  assert.deepEqual(checkSummaryOf({ checkSummary: { done: 2, total: 3 } }), { done: 2, total: 3 })
  assert.deepEqual(checkSummaryOf({ checklist: [{ done: true }, { done: false }] }), { done: 1, total: 2 })
  assert.deepEqual(checkSummaryOf(null), { done: 0, total: 0 })
})

test('diff: line diff marks added, removed and untouched lines', async () => {
  const { diffLines, diffSummary, splitLines } = await import('../web/src/studio/diff.js')
  assert.deepEqual(splitLines('a\r\nb\n'), ['a', 'b'])
  assert.deepEqual(splitLines(''), [])
  assert.deepEqual(diffLines('a\nb', 'a\nb'), [{ kind: 'same', text: 'a' }, { kind: 'same', text: 'b' }])
  const changed = diffLines('a\nb\nc', 'a\nB\nc\nd')
  assert.deepEqual(changed.filter(row => row.kind !== 'same').map(row => [row.kind, row.text]), [
    ['del', 'b'], ['add', 'B'], ['add', 'd'],
  ])
  assert.deepEqual(diffSummary(changed), { added: 2, removed: 1, same: 2 })
  assert.equal(diffSummary(null).added, 0)
})

test('roster: commentCountOf works with a count, a list, or neither', async () => {
  const { commentCountOf } = await import('../web/src/studio/roster.js')
  assert.equal(commentCountOf({ commentCount: 7, comments: [] }), 7)
  assert.equal(commentCountOf({ comments: [{ id: 'a' }, { id: 'b' }] }), 2)
  assert.equal(commentCountOf({}), 0)
  assert.equal(commentCountOf(null), 0)
})

test('roster: artifactsWithoutBody reads contentLength when the body is not shipped', async () => {
  const { artifactsWithoutBody } = await import('../web/src/studio/roster.js')
  const task = { artifacts: [
    { id: 'a1', content: '', contentLength: 1200 },
    { id: 'a2', content: '', contentLength: 0 },
    { id: 'a3', content: '   ' },
    { id: 'a4', content: '# 有正文' },
  ] }
  assert.deepEqual(artifactsWithoutBody(task).map(item => item.id), ['a2', 'a3'])
})


test('docs-readback: 回读一致返回空数组，perProject 键序无关', async () => {
  const { diffDocsReadback } = await import('../web/src/studio/docs-readback.js')
  const sent = {
    provider: 'both',
    perProject: { pjB: 'weknora', pjA: 'both' },
    weknora: { baseUrl: 'http://kb/api/v1', apiKey: '', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }
  const readback = {
    provider: 'both',
    perProject: { pjA: 'both', pjB: 'weknora' },
    weknora: { ...sent.weknora, apiKeySet: true },
  }
  /* apiKey 不参与比对：回读恒空，判据是 apiKeySet = 保存前已配置 || 本次输入了 key。 */
  assert.deepEqual(diffDocsReadback(sent, readback, { apiKeySetBefore: true }), [])
  assert.deepEqual(diffDocsReadback({ ...sent, weknora: { ...sent.weknora, apiKey: 'sk-new' } }, readback, { apiKeySetBefore: false }), [])
})

test('docs-readback: a provider mismatch / a missing perProject entry / a wrong apiKeySet must all be reported', async () => {
  const { diffDocsReadback } = await import('../web/src/studio/docs-readback.js')
  const sent = {
    provider: 'both',
    perProject: { pjA: 'both', pjB: 'weknora' },
    weknora: { baseUrl: 'http://kb/api/v1', apiKey: '', tenantId: '10000', knowledgeBaseId: 'kb1' },
  }
  const readback = {
    provider: 'feishu',
    perProject: { pjA: 'both' },
    weknora: { ...sent.weknora, apiKeySet: false },
  }
  const diffs = diffDocsReadback(sent, readback, { apiKeySetBefore: true })
  assert.equal(diffs.length, 3, diffs.join(' | '))
  assert.match(diffs.join('\n'), /provider: submitted both \/ read back feishu/)
  assert.match(diffs.join('\n'), /apiKeySet: expected true \/ read back false/)
  /* 回读带明文 key 也要报（服务端契约：apiKey 恒空）。 */
  const leak = diffDocsReadback(sent, { ...readback, weknora: { ...readback.weknora, apiKey: 'sk-1' } }, { apiKeySetBefore: true })
  assert.match(leak.join('\n'), /apiKey: read-back must not contain plaintext/)
  /* Kept last so the other assertions still run: source uses a full-width colon after perProject (see report). */
  assert.match(diffs.join('\n'), /perProject: .*pjB/)
})

test('docs-panel: overridesFromDocs 保留未知项目键（R9 行为级断言）', async () => {
  const { overridesFromDocs } = await import('../web/src/studio/docs-readback.js')
  /* 关键：pjGone 不在 /state.projects 里（未知项目），初始化必须原样保留，不能过滤掉。 */
  assert.deepEqual(
    overridesFromDocs({ pjA: 'both', pjGone: 'weknora' }),
    [{ id: 'pjA', provider: 'both' }, { id: 'pjGone', provider: 'weknora' }],
    '未知项目键必须保留',
  )
  assert.deepEqual(overridesFromDocs({}), [])
  assert.deepEqual(overridesFromDocs(null), [])
  assert.deepEqual(overridesFromDocs(undefined), [])
  /* 顺序按 Object.entries：面板原样渲染，保存时整表顺序不漂移。 */
  assert.deepEqual(overridesFromDocs({ b: 'feishu', a: 'both' }).map(row => row.id), ['b', 'a'])
})

test('archive-copy: speak according to the actual sink (weknora must not mention Feishu)', async () => {
  const { archiveNotice, archiveFailureNotice, archivePendingNotice } = await import('../web/src/studio/archive-copy.js')
  const pending = archivePendingNotice()
  assert.ok(!pending.includes('Feishu') && !pending.includes('WeKnora'), 'must not name a side before the effective sink is known: ' + pending)
  const feishu = archiveNotice({ provider: 'feishu', url: 'https://x/docx/1' })
  assert.match(feishu, /Archived to Feishu Drive/)
  const weknora = archiveNotice({ provider: 'weknora', url: 'http://kb/knowledge/k-1' })
  assert.match(weknora, /WeKnora/)
  assert.ok(!weknora.includes('Feishu'), 'the weknora sink must not mention Feishu: ' + weknora)
  const weknoraFail = archiveFailureNotice('weknora', 'Create document failed (HTTP 500)')
  assert.ok(!weknoraFail.includes('Feishu'), 'the weknora failure notice must not mention Feishu either: ' + weknoraFail)
  assert.match(weknoraFail, /WeKnora.*Create document failed/)
})

test('archive-copy: on both success name both (Feishu primary); a secondary-sink failure carries its reason', async () => {
  const { archiveNotice, archiveFailureNotice } = await import('../web/src/studio/archive-copy.js')
  const both = archiveNotice({ provider: 'both', primary: 'feishu', url: 'https://x/docx/1', sinks: { weknora: { ok: true, url: 'http://kb/k/1' } } })
  assert.match(both, /Feishu Drive \(primary\)/)
  assert.match(both, /WeKnora/)
  /* URL ownership: the Feishu link follows the Feishu name, the knowledge-base link follows the WeKnora name; they must not be swapped. */
  assert.match(both, /Feishu Drive \(primary\): https:\/\/x\/docx\/1/)
  assert.match(both, /; WeKnora knowledge base: http:\/\/kb\/k\/1$/)
  assert.ok(!both.includes('WeKnora knowledge base: https://x/docx/1'), 'the Feishu URL must not trail the WeKnora name: ' + both)
  /* When the knowledge base returns no link, only name it; do not invent a URL. */
  const noKbUrl = archiveNotice({ provider: 'both', url: 'https://x/docx/1', sinks: { weknora: { ok: true, url: '' } } })
  assert.match(noKbUrl, /Feishu Drive \(primary\): https:\/\/x\/docx\/1; WeKnora knowledge base$/)
  const partial = archiveNotice({ provider: 'both', url: 'https://x/docx/1', sinks: { weknora: { ok: false, error: 'Create document failed (HTTP 500): boom' } } })
  assert.match(partial, /Feishu Drive \(primary\)/)
  assert.match(partial, /WeKnora knowledge base not written: Create document failed/)
  const failed = archiveFailureNotice('both', 'Feishu 403 missing scope')
  assert.match(failed, /Feishu Drive is the primary sink/)
  assert.match(failed, /Feishu 403 missing scope/)
  const clipped = archiveFailureNotice('feishu', 'x'.repeat(300))
  assert.ok(clipped.length < 160, 'the failure reason must be truncated; do not stuff 300 characters into the notice: ' + clipped.length)
})

test('archive-copy: legacy data without a provider is treated as Feishu (token/url semantics unchanged)', async () => {
  const { archiveNotice } = await import('../web/src/studio/archive-copy.js')
  assert.match(archiveNotice({ token: 't', url: 'https://x/docx/1' }), /Archived to Feishu Drive: https:\/\/x\/docx\/1/)
  assert.match(archiveNotice({}, { verb: 'Body updated and synced' }), /^Body updated and synced to Feishu Drive/)
})

test('docs-panel: submit the full perProject table, and show "Saved" only when the read-back matches', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../web/src/studio/panels/integrations.js', import.meta.url), 'utf8')
  /* 增量提交会触发整表替换，静默清掉别的项目覆盖（方案 §14 备选 9 已驳回）。 */
  assert.ok(source.includes('perProject: Object.fromEntries(overrides.map'), '面板保存必须提交完整 perProject 表')
  /* 回读核对：不一致走 mismatch，一致才写「已保存」（AC1-8 的机器判据）。 */
  assert.ok(source.includes('diffDocsReadback(payload, readback'), '保存后必须用回读值核对')
  assert.match(source, /if \(diffs\.length > 0\)[\s\S]{0,160}status: 'mismatch'/, '回读不一致必须走 mismatch')
  assert.match(source, /if \(diffs\.length > 0\)[\s\S]{0,400}status: 'saved'/, '回读一致才显示已保存')
  /* 未知项目行默认保留（R9）：初值走纯函数 overridesFromDocs，行为级断言在下面一条。 */
  assert.ok(source.includes('overridesFromDocs(docs.perProject'), '初值必须走 overridesFromDocs（不许内联过滤）')
  assert.ok(source.includes('overridesFromDocs(next.perProject'), '保存后按回读刷新也必须走同一个纯函数')
  assert.ok(!/overrides\.filter\(/.test(source), '不许对 overrides 做过滤：未知项目行必须原样保留')
  assert.ok(source.includes("'data-perproject-known'"), '未知项目行要有可判定钩子')
  assert.ok(source.includes('Remove the override of project ${item.id}?'), '显式删除要写明 key 与后果（二次确认）')
})

// 2026-11-26 真机：卡片到「待验收」了，协作链还显示「缺验收：p1/p2 · 缺三问」——
// 那是按整条需求聚合的旧口径，被误读成阻塞。现在只认本卡挂的功能点。

test('collaboration chain product row: the feature point of this card has acceptance -> ready, other points missing acceptance are supplementary only', () => {
  const row = productChainRow({
    task: { pointId: 'p3' },
    requirement: {
      code: 'REQ-2026-003',
      discovery: { server: '', auth: '', boundary: '' },
      points: [
        { id: 'p1', acceptance: [] },
        { id: 'p2', acceptance: [{ text: '' }] },
        { id: 'p3', acceptance: [{ text: 'A1' }, { text: 'A2' }, { text: '  ' }] },
      ],
    },
  })
  assert.equal(row.tone, 'ok')
  assert.equal(row.chip, 'Card ready for acceptance')
  assert.match(row.detail, /This card's feature point p3 has 2 acceptance criteria/)
  assert.match(row.detail, /p1\/p2 of the same requirement still lack acceptance criteria/)
  assert.match(row.detail, /Requirement three questions unanswered/)
})

test('collaboration chain product row: the feature point of this card lacks acceptance -> incomplete', () => {
  const row = productChainRow({
    task: { pointId: 'p2' },
    requirement: { code: 'REQ-1', points: [{ id: 'p2', acceptance: [] }, { id: 'p3', acceptance: [{ text: 'A1' }] }] },
  })
  assert.equal(row.tone, 'warn')
  assert.equal(row.chip, 'Incomplete')
  assert.match(row.detail, /Missing acceptance: p2/)
})

test('collaboration chain product row: with no feature point attached, fall back to the requirement-level check', () => {
  const bare = productChainRow({ task: {}, requirement: { code: 'REQ-2', points: [{ id: 'p1', acceptance: [] }] } })
  assert.equal(bare.tone, 'warn')
  assert.match(bare.detail, /Missing acceptance: p1/)
  const ready = productChainRow({ task: {}, requirement: { code: 'REQ-3', points: [{ id: 'p1', acceptance: [{ text: 'A' }] }] } })
  assert.equal(ready.tone, 'ok')
  assert.equal(ready.chip, 'Requirement ready for acceptance')
})

test('collaboration chain product row: no requirement attached -> No requirement', () => {
  const row = productChainRow({ task: { pointId: 'p1' }, requirement: null })
  assert.equal(row.tone, 'missing')
  assert.equal(row.chip, 'No requirement')
})

test('collaboration chain product row: a bug card without pointId inherits the feature point of the parent card (do not blame it for other points of the same requirement)', () => {
  const row = productChainRow({
    task: { pointId: '', parent: 't-parent' },
    parent: { pointId: 'p3' },
    requirement: { code: 'REQ-1', points: [{ id: 'p1', acceptance: [] }, { id: 'p3', acceptance: [{ text: 'A1' }] }] },
  })
  assert.equal(row.tone, 'ok')
  assert.equal(row.chip, 'Card ready for acceptance')
  assert.match(row.detail, /This card's feature point p3 has 1 acceptance criteria/)
})

test('columnUnowned：列没配负责人时返回 true（卡上要提示「等指派」）', () => {
  const config = {
    experts: [{ id: 'dev', name: '开发工程师', role: 'dev', enabled: true }],
    teams: [],
    roles: ['product', 'architect', 'dev', 'qa'],
    columns: { dev: { kind: 'role', id: 'dev' }, test: { kind: 'none', id: '' } },
  }
  assert.equal(columnUnowned(config, 'dev'), false, '有角色位负责人')
  assert.equal(columnUnowned(config, 'test'), true, 'kind=none → 没人负责')
  assert.equal(columnUnowned(config, 'done'), true, '整列没配置也算没人负责')
  assert.equal(columnUnowned({}, 'dev'), true, '空配置不炸')
})
