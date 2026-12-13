// 需求路由层的回归：按编号读写、Bad link报错（issue #9 第 1、2 条）。
// 驱动真实的 handleRequirementRoute（不是复制逻辑），宿主能力用桩注入。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { configureRequirementRoutes, handleRequirementRoute } from '../src/host/routes/requirements.js'
import { configureExecutor } from '../src/host/executor.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

configureExecutor(new Proxy({ serviceDependencies: () => [], serviceConflicts: () => undefined }, { get: (target, key) => (key in target ? target[key] : () => undefined) }))

configureRequirementRoutes({
  readJsonBody: async req => req.body ?? {},
  sendJson: (res, status, payload) => { res.status = status; res.body = payload },
  publicState: () => ({ revision: 1 }),
  createTask: async () => ({}),
})

const call = (store, route, body, reqExtra = {}) => {
  const res = {}
  return handleRequirementRoute({ method: 'POST', route, req: { body, ...reqExtra }, res, store, url: new URL('http://x' + route) }).then(handled => ({ handled, res }))
}

test('requirement route: reading by code (REQ-2026-001) also works, and a miss lists the available references', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-req-route-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.requirements.push({ id: 'req-078f16', code: 'REQ-2026-001', title: 'Refund ledger', status: 'draft', points: [], docs: [], history: [], pool: null, review: null })
    })
    const byCode = await call(store, '/requirement/get', { id: 'REQ-2026-001' })
    assert.equal(byCode.handled, true)
    assert.equal(byCode.res.status, 200)
    assert.equal(byCode.res.body.requirement.id, 'req-078f16', '编号要归一成内部 id')
    assert.ok(byCode.res.body.matrix !== undefined)

    await assert.rejects(() => call(store, '/requirement/get', { id: 'REQ-9999' }), /Requirement "REQ-9999" not found/)
    await assert.rejects(() => call(store, '/requirement/get', { id: 'REQ-9999' }), /Available:/, '要告诉人正确格式')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('requirement route: a bad link is rejected outright, a good link lands on links (top-level prd is no longer silently ignored)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-req-links-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await assert.rejects(
      () => call(store, '/requirement/save', { requirement: { title: 'Bad link', prd: 'docs/prd.md' } }),
      /is invalid/,
    )
    const saved = await call(store, '/requirement/save', { requirement: { title: 'Good link', prd: 'https://example.com/prd' } })
    assert.equal(saved.res.status, 200)
    assert.equal(saved.res.body.requirement.links.prd, 'https://example.com/prd', '顶层 prd 要映射进 links')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('/task/signoff 用的是卡 id，不是需求引用（批量归一化误伤过）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-task-signoff-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.config.experts.push({ id: 'pm', name: '产品经理', emoji: '📋', role: 'product', skills: [], enabled: true })
      state.tasks.push({
        id: 't-1', code: 'DEV-001', title: 'Signoff card', status: 'accept', role: 'product',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    const out = await call(store, '/task/signoff', { id: 't-1', by: '产品经理', note: '人看过' })
    assert.equal(out.res.status, 200, JSON.stringify(out.res.body?.error ?? ''))
    const task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.signoff?.by, '产品经理')
    assert.equal(task.signoff?.actorKind, 'ai', '专家名册里的名字 = AI（与闸门同一口径）')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('/task/signoff 的签字人取服务端身份：请求体不能把「人签」署成别人', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-task-signoff-identity-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.tasks.push({
        id: 't-1', code: 'DEV-001', title: 'Signoff card', status: 'accept', role: 'product',
        requirementId: '', checklist: [], artifacts: [], comments: [], history: [], cases: [], blocked: null,
      })
    })
    // 登录会话存在时：body.by 只是自报，必须让位给 req.studioActor。
    const out = await call(store, '/task/signoff', { id: 't-1', by: '张三', note: '我验过了' }, { studioActor: '李四' })
    assert.equal(out.res.status, 200, JSON.stringify(out.res.body?.error ?? ''))
    let task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.signoff?.by, '李四', '以服务端会话身份为准')
    assert.equal(task.signoff?.source, 'session')
    assert.equal(task.signoff?.actorKind, 'human')

    // 免登录单机模式（没有会话、没有反代头）：仍兼容请求体自报。
    const local = await call(store, '/task/signoff', { id: 't-1', by: '王五', note: '单机模式' })
    assert.equal(local.res.status, 200, JSON.stringify(local.res.body?.error ?? ''))
    task = store.snapshot().tasks.find(item => item.id === 't-1')
    assert.equal(task.signoff?.by, '王五')
    assert.equal(task.signoff?.source, 'body')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('/requirement/assist: the prompt carries the first-round instruction and material notes, and nothing is written to the store', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-req-assist-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  let seen = null
  configureRequirementRoutes({
    getLlm: () => ({
      stream: async function * (args) {
        seen = args
        yield { type: 'text-delta', text: 'Enough information, ready to draft the PRD' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
    getDefaultModel: () => ({ provider: 'deepseek-official', model: 'deepseek-v4.1-flash' }),
  })
  try {
    await store.ready
    const rev = store.snapshot().revision
    const empty = await call(store, '/requirement/assist', { messages: [] })
    assert.equal(empty.res.status, 400, '没有对话就别调模型')

    const out = await call(store, '/requirement/assist', {
      project: '',
      messages: [{ role: 'user', content: 'Look at the fields in https://x.feishu.cn/sheets/S1' }],
    })
    assert.equal(out.res.status, 200, JSON.stringify(out.res.body?.error ?? ''))
    assert.equal(out.res.body.reply, 'Enough information, ready to draft the PRD')
    const prompt = String(seen?.messages?.[0]?.content?.[0]?.text ?? '')
    assert.match(prompt, /This is the first round/, '首轮指令要进提示词')
    assert.match(prompt, /Material pasted by the user/, '材料段要进提示词')
    assert.match(prompt, /Feishu spreadsheets cannot be read automatically yet/, '表格链接要如实标注，别让模型假装读过')
    assert.equal(store.snapshot().revision, rev, '只读：不写库、不涨 revision')
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('approval auto-splits into cards: cards are created when the conditions are met, otherwise the reason is returned (not silent)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-req-autosplit-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  /* 真建卡：splitRequirement 通过注入的 createTask 落库，这里给一个最小实现（编号 + 挂 pointId）。 */
  configureRequirementRoutes({
    readJsonBody: async req => req.body ?? {},
    sendJson: (res, status, payload) => { res.status = status; res.body = payload },
    publicState: () => ({ revision: 1 }),
    createTask: async (innerStore, input) => {
      let created = null
      await innerStore.mutate(state => {
        created = { id: 't-' + Math.random().toString(36).slice(2, 8), code: 'DEV-00' + (state.tasks.length + 1), title: input.title, pointId: input.pointId, status: 'clarify', requirementId: input.requirementId, checklist: [] }
        state.tasks.push(created)
      })
      return created
    },
  })
  try {
    await store.ready
    await store.mutate(state => {
      state.requirements.push({
        id: 'req-split', code: 'REQ-2026-777', title: 'Auto split', status: 'review',
        /* 澄清三问答完 + 功能点带可判定验收条件，才允许拆 */
        discovery: { server: 'Has a server', auth: 'Done by this requirement', boundary: 'Phase one only does list and detail' },
        points: [{ id: 'p1', title: 'List page', description: '', priority: 'normal', status: 'draft', acceptance: [{ id: 'a1', text: 'The list can be filtered by status' }] }],
        docs: [], history: [], pool: null, review: { status: 'pending', by: '人', at: 1, note: '' },
      })
    })
    const approved = await call(store, '/requirement/review', { id: 'REQ-2026-777', decision: 'approve', by: '人' })
    assert.equal(approved.res.status, 200)
    assert.equal(approved.res.body.split.created.length, 1, '评审通过要自动建卡：' + JSON.stringify(approved.res.body.split))
    assert.equal(store.snapshot().tasks.length, 1, '卡真的落库了')

    // 再点一次通过：功能点已经有卡 → 不再重复建，原因带回来
    const again = await call(store, '/requirement/review', { id: 'REQ-2026-777', decision: 'approve', by: '人' })
    assert.equal(again.res.body.split, null)
    assert.match(String(again.res.body.splitSkipped), /already have cards/)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('approved but clarification unanswered: no cards, "what is still missing" goes into splitSkipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-req-autosplit-gap-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  try {
    await store.ready
    await store.mutate(state => {
      state.requirements.push({
        id: 'req-gap', code: 'REQ-2026-778', title: 'Clarification unanswered', status: 'review',
        discovery: { server: '', auth: '', boundary: '' },
        points: [{ id: 'p1', title: 'List page', acceptance: [{ id: 'a1', text: 'Can filter' }] }],
        docs: [], history: [], pool: null, review: { status: 'pending', by: '人', at: 1, note: '' },
      })
    })
    const res = await call(store, '/requirement/review', { id: 'REQ-2026-778', decision: 'approve', by: '人' })
    assert.equal(res.res.body.split, null)
    assert.match(String(res.res.body.splitSkipped), /clarification/)
    assert.equal(store.snapshot().tasks.length, 0)
  } finally {
    store.db?.close?.()
    rmSync(dir, { recursive: true, force: true })
  }
})
