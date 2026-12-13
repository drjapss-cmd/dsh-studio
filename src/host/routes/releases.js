import {
  RELEASE_STATUSES,
  sanitizeRelease,
} from '../domain.js'
import { feishuBroadcast } from '../integrations.js'
const INJECTED = ["publicState","readJsonBody","releaseDeploys","releaseGate","releaseNotes","releaseRequirements","releaseRuleViolations","sendJson"]
let host = {
  publicState: () => {},
  readJsonBody: () => {},
  releaseDeploys: () => {},
  releaseGate: () => {},
  releaseNotes: () => {},
  releaseRequirements: () => {},
  releaseRuleViolations: () => {},
  sendJson: () => {},
}
/** 发布（版本、审批、灰度、部署、回滚）相关路由。宿主能力由 configureReleasesRoutes() 注入。 */
export function configureReleasesRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}
export async function handleReleasesRoute({ method, route, req, res, store, url }) {
  if (method === 'GET' && route === '/releases') {
    const state = store.snapshot()
    const releases = state.releases.map(item => {
      const gate = host.releaseGate(state, item)
      return { ...item, gate, counts: gate.stats }
    })
    host.sendJson(res, 200, { ok: true, releases, statuses: RELEASE_STATUSES })
    return true
  }
  if (method === 'POST' && route === '/release/get') {
    const body = await host.readJsonBody(req)
    const state = store.snapshot()
    const release = state.releases.find(item => item.id === String(body.id ?? ''))
    if (release === undefined) throw new Error('Release not found')
    const tasks = state.tasks.filter(task => task.releaseId === release.id)
    host.sendJson(res, 200, {
      ok: true,
      release: { ...release, requirements: host.releaseRequirements(state, release), deploys: host.releaseDeploys(state, release) },
      gate: host.releaseGate(state, release),
      tasks,
    })
    return true
  }
  if (method === 'POST' && route === '/release/save') {
    const body = await host.readJsonBody(req)
    const raw = body.release ?? body
    // 部分更新（只带 id + 某几个字段）时，先把已有版本垫在下面，避免「只改 tag」被判成没填版本号。
    const known = raw.id === undefined
      ? undefined
      : store.snapshot().releases.find(item => item.id === String(raw.id))
    const incoming = sanitizeRelease(known === undefined ? raw : { ...known, ...raw })
    if (incoming === null) throw new Error('A release needs at least a version number or a name')
    /* 发布状态只能由「发布 / 回滚」动作写入：保存入口接受 released / rolled_back，
       等于把审批与发布门禁一起绕过去（真机：状态下拉选「已发布」保存后 releasedAt=0、
       无审批、无部署日志，而「发布」按钮反而变灰）。已发布/已回滚的版本走下面的
       locked 分支保留原状态，编辑备注仍然可用。 */
    const lockedNow = known !== undefined && (known.status === 'released' || known.status === 'rolled_back')
    if (!lockedNow && (incoming.status === 'released' || incoming.status === 'rolled_back')) {
      throw new Error('"Released / Rolled back" can only be set by the "Release" or "Rollback" actions: saving can only set Draft / Ready to release / Approved')
    }
    let saved = null
    await store.mutate(state => {
      const existing = state.releases.find(item => item.id === incoming.id)
      if (existing === undefined) {
        saved = { ...incoming, createdAt: Date.now(), updatedAt: Date.now() }
        state.releases.push(saved)
        return true
      }
      // 已发布/已回滚的版本不允许改版本号，避免「同一个 tag 两套内容」。
      const locked = existing.status === 'released' || existing.status === 'rolled_back'
      saved = {
        ...existing,
        name: incoming.name,
        project: incoming.project,
        owner: incoming.owner,
        status: locked ? existing.status : incoming.status,
        plannedAt: incoming.plannedAt,
        notes: incoming.notes !== '' ? incoming.notes : existing.notes,
        tagName: incoming.tagName !== '' ? incoming.tagName : existing.tagName,
        commitSha: incoming.commitSha !== '' ? incoming.commitSha : existing.commitSha,
        smoke: incoming.smoke.length > 0 ? incoming.smoke : existing.smoke,
        updatedAt: Date.now(),
      }
      state.releases[state.releases.indexOf(existing)] = saved
    })
    host.sendJson(res, 200, { ok: true, release: saved, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/delete') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    if (!store.snapshot().releases.some(item => item.id === id)) throw new Error(`no release ${id}`)
    await store.mutate(state => {
      state.releases = state.releases.filter(item => item.id !== id)
      for (const task of state.tasks) {
        if (task.releaseId === id) {
          task.releaseId = ''
          task.updatedAt = Date.now()
        }
      }
    })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/link') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'add')
    const taskIds = Array.isArray(body.taskIds)
      ? body.taskIds.map(value => String(value))
      : [String(body.taskId ?? '')]
    await store.mutate(state => {
      if (!state.releases.some(item => item.id === id)) throw new Error('Release not found')
      for (const task of state.tasks) {
        if (!taskIds.includes(task.id)) continue
        task.releaseId = action === 'remove' ? '' : id
        task.updatedAt = Date.now()
      }
    })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/smoke') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'add')
    const by = String(body.by ?? 'User').slice(0, 60)
    let release = null
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      if (action === 'add') {
        const label = String(body.text ?? '').trim().slice(0, 200)
        if (label === '') throw new Error('A smoke item needs content: state clearly what must be verified before release')
        found.smoke.push({ id: `s-${Math.random().toString(36).slice(2, 7)}`, text: label, done: false, by: '', at: 0 })
      } else if (action === 'toggle') {
        const item = found.smoke.find(entry => entry.id === String(body.itemId ?? ''))
        if (item === undefined) throw new Error('Smoke item not found')
        item.done = body.done === undefined ? item.done !== true : body.done === true
        item.by = item.done ? by : ''
        item.at = item.done ? Date.now() : 0
      } else if (action === 'remove') {
        found.smoke = found.smoke.filter(entry => entry.id !== String(body.itemId ?? ''))
      }
      found.updatedAt = Date.now()
      release = { ...found }
    })
    host.sendJson(res, 200, { ok: true, release, gate: host.releaseGate(store.snapshot(), release), state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/notes') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    let release = null
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      found.notes = host.releaseNotes(state, found)
      found.updatedAt = Date.now()
      release = { ...found }
    })
    host.sendJson(res, 200, { ok: true, release, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/approve') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'approve')
    const by = String(body.by ?? 'User').slice(0, 120)
    let release = null
    let gate = null
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      /* 撤销审批：已发布的版本不能撤；撤掉之后回到 candidate，要重新审批才能发布。 */
      if (action === 'revoke') {
        if (found.status === 'released') throw new Error('A released version cannot have its approval revoked')
        const count = (found.approvals ?? []).length
        found.approvals = []
        found.status = 'candidate'
        found.approveBy = ''
        found.approveAt = 0
        found.deployLog = [...(found.deployLog ?? []), {
          at: Date.now(), by, action: 'revoke', note: `Approval revoked (was ${count})`,
        }].slice(-200)
        found.updatedAt = Date.now()
        release = { ...found }
        gate = host.releaseGate(state, found)
        return
      }
      /* 审批动作只看「除了审批之外」的门禁：否则「没审批 → 不许审批」死锁（2026-11-24 e2e 自检抓到，
         面板上的审批按钮也永远灰着）。 */
      gate = host.releaseGate(state, found, { ignoreApproval: true })
      if (!gate.ready) throw new Error(`Gate not passed: ${gate.blockers.join('; ')}`)
      found.status = 'approved'
      found.approveBy = by
      found.approveAt = Date.now()
      found.approvals = [...(found.approvals ?? []), {
        id: `ap-${Date.now().toString(36)}`,
        by,
        role: 'release',
        at: Date.now(),
        note: String(body.note ?? '').slice(0, 600),
      }].slice(-20)
      found.deployLog = [...(found.deployLog ?? []), {
        at: Date.now(), by, action: 'approve', note: String(body.note ?? '').slice(0, 600),
      }].slice(-200)
      found.updatedAt = Date.now()
      release = { ...found }
      gate = host.releaseGate(state, found)
    })
    host.sendJson(res, 200, { ok: true, release, gate, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/publish') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const by = String(body.by ?? 'User').slice(0, 120)
    let release = null
    let forcedNote = ''
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      if (found.status === 'released') throw new Error('This release has already been published')
      const gate = host.releaseGate(state, found)
      if (!gate.ready) throw new Error(`Gate not passed: ${gate.blockers.join('; ')}`)
      // 发布准入（可配）：没满足就走强制发布，但必须写原因，留在部署日志里。
      const violations = host.releaseRuleViolations(state, found)
      const forced = violations.length > 0
      const forceNote = String(body.forceNote ?? '').slice(0, 300)
      if (forced && body.force !== true) throw new Error(`Release admission not passed: ${violations.join('; ')}. If you really must release, check "Force release" and give a reason`)
      if (forced && forceNote.trim() === '') throw new Error('A forced release requires a clear reason (it is recorded in the deployment log)')
      found.status = 'released'
      found.releasedAt = Date.now()
      found.approveBy = found.approveBy === '' ? by : found.approveBy
      found.approveAt = found.approveAt === 0 ? Date.now() : found.approveAt
      found.notes = found.notes === '' ? host.releaseNotes(state, found) : found.notes
      found.deployLog = [...(found.deployLog ?? []), {
        at: Date.now(),
        by,
        action: 'publish',
        note: `tag ${found.tagName || '—'}${found.commitSha === '' ? '' : ` · ${String(found.commitSha).slice(0, 8)}`}${forced ? ` · Forced release (${violations.join('; ')}) reason: ${forceNote}` : ''}`,
      }].slice(-200)
      found.updatedAt = Date.now()
      release = { ...found }
    })
    if (release !== null) {
      const count = (release.taskIds ?? []).length
      feishuBroadcast(
        store.snapshot().config,
        `[Release] ${release.name} ${release.tagName} · ${count} cards${forcedNote === '' ? '' : `\nForced release (${forcedNote})`}`,
        'release',
      ).catch(() => undefined)
    }
    host.sendJson(res, 200, { ok: true, release, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/gray') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'add')
    const by = String(body.by ?? 'User').slice(0, 120)
    const note = String(body.note ?? '').slice(0, 600)
    let release = null
    let gate = null
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      const batches = found.grayBatches ?? []
      if (action === 'add') {
        if (batches.length >= 20) throw new Error('At most 20 staged-rollout batches')
        const percent = Math.max(0, Math.min(100, Number(body.percent) || 0))
        if (percent <= 0) throw new Error('Staged-rollout percentage must be greater than 0, e.g. 10')
        batches.push({
          id: `g-${Date.now().toString(36)}`,
          name: String(body.name ?? '').slice(0, 120) || `Batch ${batches.length + 1} ${percent}%`,
          percent,
          status: 'pending',
          by,
          at: Date.now(),
          note,
        })
      } else {
        const target = batches.find(item => item.id === String(body.batchId ?? ''))
        if (target === undefined) throw new Error('Staged-rollout batch not found')
        if (action === 'advance') {
          if (target.status === 'passed') throw new Error('This batch has already finished')
          target.status = 'passed'
          target.at = Date.now()
          target.note = note || target.note
        } else if (action === 'start') {
          target.status = 'running'
          target.at = Date.now()
        } else if (action === 'rollback') {
          if (note === '') throw new Error('A staged-rollout rollback requires a reason')
          target.status = 'rolled_back'
          target.at = Date.now()
          target.note = note
          found.status = 'rolled_back'
          found.rollbackReason = `Staged rollout "${target.name}" rolled back: ${note}`
        } else {
          throw new Error(`unknown gray action: ${action}`)
        }
        target.by = by
      }
      found.grayBatches = batches
      found.deployLog = [...(found.deployLog ?? []), {
        at: Date.now(), by, action: `gray-${action}`, note: note || `${batches.length} batches`,
      }].slice(-200)
      found.updatedAt = Date.now()
      release = { ...found }
      gate = host.releaseGate(state, found)
    })
    host.sendJson(res, 200, { ok: true, release, gate, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/deploy') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const envId = String(body.env ?? '')
    const by = String(body.by ?? 'User').slice(0, 120)
    const note = String(body.note ?? '').trim().slice(0, 600)
    let release = null
    let deploys = []
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      const env = (state.config.environments ?? []).find(item => item.id === envId)
      if (env === undefined) throw new Error('Choose a deployment environment first (you can add one under Settings → Environments)')
      // 只写一条记录，不碰任何部署系统：平台不触发 CD。
      found.deployLog = [...(found.deployLog ?? []), {
        at: Date.now(), by, action: 'deploy', env: env.id, note: note || `Recorded deployment to "${env.name}"`,
      }].slice(-200)
      found.updatedAt = Date.now()
      deploys = host.releaseDeploys(state, found)
      release = { ...found, deploys }
    })
    host.sendJson(res, 200, { ok: true, release, deploys, mode: 'record-only', state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/release/rollback') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const reason = String(body.reason ?? '').trim().slice(0, 600)
    if (reason === '') throw new Error('A rollback requires a clear reason; it is needed for the later review')
    let release = null
    await store.mutate(state => {
      const found = state.releases.find(item => item.id === id)
      if (found === undefined) throw new Error('Release not found')
      if (found.status !== 'released') throw new Error('Only a released version can be rolled back')
      found.status = 'rolled_back'
      found.rollbackReason = reason
      found.deployLog = [...(found.deployLog ?? []), {
        at: Date.now(), by: String(body.by ?? 'User').slice(0, 120), action: 'rollback', note: reason,
      }].slice(-200)
      found.updatedAt = Date.now()
      release = { ...found }
    })
    host.sendJson(res, 200, { ok: true, release, state: host.publicState(store) })
    return true
  }
  return false
}
