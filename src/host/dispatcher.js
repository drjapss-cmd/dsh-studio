// ------------------------------------------------------------------ dispatcher
import { DEFAULT_ROLES, FALLBACK_AGENT_MODEL, ROLE_IDS, SANDBOX_MODES, STATUSES, codingSummary, normalizeStrategy, worktreeRoot } from './domain.js'
import { pullBackUnapprovedDesign } from './dispatch-guard.js'
import { sessionIdFor } from './session-rotation.js'
import { effectiveConcurrency } from './parallel-guard.js'
import { abandonedRetry, dispatchPhase, handoffRetry, permanentAgentError, restartResume } from './dispatch-state.js'
import { autoUnblockNote, shouldAutoUnblock } from './block-until.js'
import { effectiveSandbox, sanitizeEscalation } from './escalation.js'
import { driftNote, isModelDrift, sessionDirOf } from './model-drift.js'
import { stripQuotedCode } from './mention-note.js'
import { handoffBlock } from './handoff.js'
import { planLine, testPlanSummary } from './test-plan.js'
import { COLLABORATION_BRIEF, rolePlaybookFor } from './role-playbooks.js'
import { compactTight, compactionAvailability, dispatcherDeps, healContexts } from './context-runtime.js'
import { planDispatch } from './dispatch-order.js'
import { emitEvent } from './events.js'
import { runAutoComplete } from './auto-accept.js'
import { loadTeamMemory, teamMemoryBlock } from './team-memory.js'
import { STUDIO_WORKSPACE_TITLE, dispatchDirFor, projectContext, workspaceAttachPlan } from './dispatch-cwd.js'
import { mkdir, readdir, rename, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
// 派单引擎：一卡一会话、槽位限流、幂等投递、SLA 升级。
// 需要宿主能力的少数几处走 configureDispatcher() 注入，避免这里反过来依赖 index.js。

let host = {}

/* 挂进工作区的重试间隔：刚 create 的会话头部落盘有个先后，第一次读不到就等一会儿再试。 */
const WORKSPACE_ATTACH_DELAYS = [0, 150, 400]

/** setTimeout 的 promise 版（参数顺序固定，省得每处都写一遍 new Promise）。 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function configureDispatcher(services) {
  host = services ?? {}
}

// ---------------------------------------------------------------- dispatcher

/** Display labels for the four shipped roles. */

/** What each role is expected to do with the card it is handed. */
export const ROLE_BRIEF = {
  product: 'Clarify the requirement: fill in goals, scope, and acceptance criteria and write them into the requirement fields; once work can start, advance the card to "Design".',
  architect: 'Produce the technical design: which modules change, data flow, interfaces, risks, and alternatives; write the conclusion into a comment with the key file paths; once finalized, advance to "Ready for Dev".',
  dev: 'Implement the code per the design: read the relevant source first and make small, verifiable changes; when needed open a branch and an MR and put the link in gitlabMR; after self-tests pass, advance to "In Test".',
  qa: 'Design test cases from the requirement and design, then verify: normal path, boundaries, failures; record the commands actually run and their results; on pass advance to "Awaiting Acceptance", on failure send back to "Ready for Dev" and state the reason.',
  ops: 'Turn the deliverable into something usable: runbooks, knowledge-base entries, and change and rollback plans; close out the requirement together with the product manager and put the conclusion in a deliverable (kind=doc).',
}

/** 「跑完但卡片没换列」时追加的派单指令（tick 的催派分支用）。
 *  为什么写得这么硬：agent 正常结束、只回一句结论就把卡留在原列，
 *  是 2026-11-25 用户看到「卡停着不动」的直接原因。 */
export function nudgeInstruction(column, plan = {}) {
  const label = String(column?.label ?? 'Current column')
  const attempt = Math.max(1, Math.trunc(Number(plan.attempts ?? 0)) + 1)
  return [
    `The previous round of this card has ended, but it is still in the "${label}" column without moving forward (takeover #${attempt}).`,
    'Please finish the work that belongs to this column; when you finish, you must call studio_task_update to advance the card to the next column;',
    'if you truly cannot advance it (missing information / needs a human decision / blocked by a gate), call studio_task_block and state the reason; do not just explain and stop.',
  ].join('')
}

/** 这个角色在当前配置下认不认识（config.roles 优先，默认四岗 + 运营）。 */
export function isKnownRole(config, role) {
  const wanted = String(role ?? '').trim()
  if (wanted === '') return false
  const list = Array.isArray(config?.roles) && config.roles.length > 0 ? config.roles : ROLE_IDS
  return list.includes(wanted)
}

/** 一个角色位在本领域下的候选人：本领域优先，其次通用（没有领域归属），最后其他领域。 */
export function roleCandidates(config, role, domain) {
  const pool = (config.experts ?? []).filter(expert => expert.enabled !== false && (expert.role ?? '') === role)
  const want = String(domain ?? '').trim()
  const rank = expert => (want !== '' && expert.domain === want ? 2 : (expert.domain ?? '') === '' ? 1 : 0)
  return pool.slice().sort((a, b) => rank(b) - rank(a))
}

/** Resolve one column owner (`{kind,id}`) against the roster. */
export function resolveOwner(config, owner, domain) {
  if (owner === null || typeof owner !== 'object') return undefined
  // 这一列没人负责：卡停在这等人认领，不自动派。
  if (owner.kind === 'none') return undefined
  // 角色位：泳道配的是「产品经理/研发工程师」，具体落到哪位由卡的业务领域决定。
  if (owner.kind === 'role') {
    const role = String(owner.id ?? owner.role ?? '').trim()
    if (!isKnownRole(config, role)) return undefined
    const picks = roleCandidates(config, role, domain)
    if (picks.length === 0) return undefined
    const expert = picks[0]
    return { kind: 'expert', expert, team: undefined, label: expert.name, viaRole: role }
  }
  if (owner.kind === 'team') {
    const team = (config.teams ?? []).find(entry => entry.id === owner.id)
    if (team === undefined || team.members.length === 0) return undefined
    const leadId = team.members.includes(team.lead) ? team.lead : team.members[0]
    const expert = (config.experts ?? []).find(entry => entry.id === leadId)
    if (expert === undefined) return undefined
    return { kind: 'team', team, expert, label: `Team · ${team.name}` }
  }
  const expert = (config.experts ?? []).find(entry => entry.id === owner.id)
  if (expert === undefined) return undefined
  return { kind: 'expert', expert, team: undefined, label: expert.name }
}

/**
 * 直接把「派给谁」解析成一个 mention 目标（不走 `@名字` 文本解析）。
 * 给工具 studio_task_mention 用：agent 让另一位专家接手时，不必写评论碰运气（issue #148 评论第 1 条）。
 * target 接受专家/专家团的名字或 id；kind 可以限定 expert / team / role。
 */
export function resolveMentionTarget(config, rawTarget, kind = '') {
  const raw = String(rawTarget ?? '').trim().replace(/^[@＠]/u, '').trim()
  const wantKind = String(kind ?? '').trim().toLowerCase()
  if (raw === '') return { error: 'Nobody was named to dispatch to: pass target as an expert name / expert id / team name / team id' }
  if (wantKind === 'role') {
    const roles = Array.isArray(config?.roles) && config.roles.length > 0 ? config.roles : ROLE_IDS
    if (!roles.includes(raw)) return { error: `Role "${raw}" is not in config.roles (available: ${roles.join(' / ')})` }
    return { mention: { kind: 'role', id: raw }, label: `Role slot ${raw}` }
  }
  const candidates = [
    ...(config?.experts ?? []).filter(entry => entry.enabled !== false).map(entry => ({ kind: 'expert', id: entry.id, name: entry.name })),
    ...(config?.teams ?? []).filter(entry => entry.enabled !== false).map(entry => ({ kind: 'team', id: entry.id, name: entry.name })),
  ]
  const pool = wantKind === '' ? candidates : candidates.filter(entry => entry.kind === wantKind)
  const hit = pool.find(entry => entry.id === raw || entry.name === raw)
  if (hit === undefined) {
    const names = pool.slice(0, 12).map(entry => `${entry.name} (${entry.kind === 'team' ? 'team' : 'expert'} ${entry.id})`).join(' / ')
    return { error: `No ${wantKind === 'team' ? 'team' : wantKind === 'expert' ? 'expert' : 'expert/team'} has the name or id "${raw}"${names === '' ? '' : `; available: ${names}`}` }
  }
  return { mention: { kind: hit.kind, id: hit.id }, label: hit.kind === 'team' ? `Team · ${hit.name}` : hit.name }
}

/**
 * 无卡会话由谁接话：专家就是它本人；专家团默认团长，也可以用 `member` 指定团里的某一位
 * （issue #148：「和团队聊」实际上常常只想找团队里的某个人）。
 * 纯函数，路由 / 工具 / dispatcher 共用；解析不出就返回 error。
 */
export function resolveChatSpeaker(config, target, member) {
  const wanted = String(member ?? '').trim()
  if (target === undefined || target === null) return { error: 'Nobody was named to contact: pass expert (an expert id or team id)' }
  if (target.error !== undefined) return { error: target.error }
  const experts = config?.experts ?? []
  const team = target.team
  if (team === undefined) {
    if (wanted !== '') return { error: `"${target.expert?.name ?? ''}" is an expert, not a team: member is only for teams` }
    return { expert: target.expert, team: undefined }
  }
  const members = Array.isArray(team.members) ? team.members : []
  if (wanted === '') {
    const leadId = members.includes(team.lead) ? team.lead : (members[0] ?? '')
    const lead = experts.find(entry => entry.id === leadId)
    return lead === undefined ? { error: `Team "${team.name}" has no usable members` } : { expert: lead, team }
  }
  if (!members.includes(wanted)) {
    const names = members.map(id => experts.find(entry => entry.id === id)?.name ?? id).join(' / ')
    return { error: `"${wanted}" is not among the members of team "${team.name}" (members: ${names || 'none'})` }
  }
  const picked = experts.find(entry => entry.id === wanted)
  return picked === undefined ? { error: `Expert "${wanted}" is not in the roster (listed in the team but already deleted)` } : { expert: picked, team }
}

/**
 * 「手动派单 / 发起会话」的目标：既认专家 id，也认专家团 id（团派给团长）。
 *
 * 以前 `/agents/run` 只把字符串原样塞进 `{kind:'expert'}`，于是
 * 「卡不存在」「专家 id 写错」「传的是团」三种原因都落到同一句
 * 「这一列还没人负责」（issue #148 第 3 条），而那句指向的设置面板根本解决不了问题。
 * 这里把三种情况分开，返回 { owner } 或 { error }，路由与工具共用。
 */
export function resolveDispatchTarget(config, rawId) {
  const id = String(rawId ?? '').trim()
  if (id === '') return { error: 'Nobody was named to dispatch to: pass expert (an expert id or team id)' }
  const expert = (config?.experts ?? []).find(entry => entry.id === id)
  if (expert !== undefined) {
    if (expert.enabled === false) return { error: `Expert "${expert.name}" is disabled: enable it under "Settings → Experts" first, or pick someone else` }
    return { owner: { kind: 'expert', id: expert.id }, expert, team: undefined }
  }
  const team = (config?.teams ?? []).find(entry => entry.id === id)
  if (team !== undefined) {
    if (team.enabled === false) return { error: `Team "${team.name}" is disabled: enable it under "Settings → Teams" first` }
    const members = Array.isArray(team.members) ? team.members : []
    if (members.length === 0) return { error: `Team "${team.name}" has no members: add some under "Settings → Teams" first (team lead = first member)` }
    return { owner: { kind: 'team', id: team.id }, expert: undefined, team }
  }
  const hint = (config?.experts ?? []).filter(entry => entry.enabled !== false).slice(0, 8).map(entry => entry.id).join(' / ')
  return {
    error: `No expert or team has the id "${id}"${hint === '' ? '' : ` (existing experts: ${hint})`}: check the id (not the name) under "Settings → Experts / Teams"`,
  }
}

/** 卡片业务领域：卡上写了用卡的，没写就用它所属需求的。 */
export function taskDomain(task, state) {
  const own = String(task?.domain ?? '').trim()
  if (own !== '') return own
  const requirement = (state?.requirements ?? []).find(entry => entry.id === task?.requirementId)
  return String(requirement?.domain ?? '').trim()
}

/** Who owns a card right now: the column's owner, else the card's own expert. */
export function ownerFor(config, task, column, load, state) {
  const raw = config.columns?.[column.id]
  const domain = taskDomain(task, state)
  const candidates = columnCandidates(config, column, domain)
  let resolved = pickFromPool(candidates, raw, task, column, load, domain)
  // 卡片标了业务领域、而挑出来的这位没有领域归属时，去全员里找同领域、角色位对得上的。
  if (domain.length > 0 && resolved?.kind !== 'team' && (resolved === undefined || (resolved.expert?.domain ?? '') === '')) {
    const sameDomain = (config.experts ?? []).filter(entry => entry.enabled !== false && entry.domain === domain)
    if (sameDomain.length > 0) {
      const byRole = sameDomain.find(entry => (entry.role ?? '') === (column?.role ?? ''))
      const pick = byRole ?? sameDomain[0]
      return { kind: 'expert', expert: pick, team: undefined, label: pick.name }
    }
  }
  if (resolved !== undefined) return resolved
  if (typeof task.expert === 'string' && task.expert.length > 0) {
    const fallback = resolveOwner(config, { kind: 'expert', id: task.expert })
    if (fallback !== undefined) return fallback
  }
  // 没人负责就没人负责：不再默认塞给产品经理，等人来指定。
  return undefined
}

/** 这一列的全部候选人（展开团队时取团长）。 */
export function columnCandidates(config, column, domain) {
  const raw = config.columns?.[column.id]
  if (raw === undefined || raw === null) return []
  // 角色位展开成「同角色的一组人」，再交给候选池策略挑。
  if (Array.isArray(raw.members)) {
    const out = [], seen = new Set()
    for (const member of raw.members) {
      if (member?.kind === 'role') {
        for (const expert of roleCandidates(config, String(member.id ?? ''), domain)) {
          if (seen.has(expert.id)) continue
          seen.add(expert.id)
          out.push({ kind: 'expert', expert, team: undefined, label: expert.name })
        }
        continue
      }
      const one = resolveOwner(config, member, domain)
      if (one === undefined) continue
      const key = one.expert?.id ?? ''
      if (key.length > 0 && seen.has(key)) continue
      if (key.length > 0) seen.add(key)
      out.push(one)
    }
    return out
  }
  const one = resolveOwner(config, raw, domain)
  return one === undefined ? [] : [one]
}

/** 按策略从候选池里挑一个：轮询看手上活多少，匹配看专长，或交给专家团团长。 */
export function pickFromPool(candidates, raw, task, column, load, domain = '') {
  if (candidates.length === 0) return undefined
  if (candidates.length === 1) return candidates[0]
  const strategy = normalizeStrategy(raw?.strategy)
  if (strategy === 'lead') {
    const team = candidates.find(entry => entry.kind === 'team')
    return team ?? leastLoaded(candidates, load)
  }
  if (strategy === 'best_match') {
    // 打分按「有效领域」（含从需求继承的那一份），与 columnCandidates 展开候选池的口径一致（issue #155）。
    const scored = candidates.map(entry => ({ entry, score: matchScore(entry, task, column, domain) }))
    const top = Math.max(...scored.map(item => item.score))
    return leastLoaded(scored.filter(item => item.score === top).map(item => item.entry), load)
  }
  return leastLoaded(candidates, load)
}

export function leastLoaded(candidates, load) {
  if (load === undefined || typeof load.get !== 'function') return candidates[0]
  let best = candidates[0]
  let bestLoad = Number.POSITIVE_INFINITY
  for (const entry of candidates) {
    const count = load.get(entry.expert?.id ?? '') ?? 0
    if (count < bestLoad) { best = entry; bestLoad = count }
  }
  return best
}

export function matchScore(entry, task, column, domain = '') {
  const expert = entry.expert
  if (expert === undefined) return 0
  let score = 0
  // domain 是「有效领域」：调用方传了就信它（通常是 taskDomain 的结果，含需求继承），
  // 不传才退回卡自己的 domain（老调用方/tests 兼容）。
  const wanted = String(domain ?? '').trim() || String(task?.domain ?? '').trim()
  if (expert.domain && wanted && expert.domain === wanted) score += 50
  if ((column?.role ?? '') !== '' && (expert.role ?? '') === column.role) score += 20
  const text = `${task.title ?? ''} ${task.requirement ?? ''}`.toLowerCase()
  if (text.trim() !== '') {
    for (const skill of expert.skills ?? []) {
      const key = String(skill ?? '').trim().toLowerCase()
      if (key.length >= 2 && text.includes(key)) score += 5
    }
  }
  return score
}

/**
 * People (and the board) call an expert by writing `@名字` in a comment.
 * Sorting by length keeps `@架构师助理` from also firing `@架构师`.
 */
export function parseMentions(body, config) {
  /* 先剥掉代码块与行内代码：里面写的 @架构师 通常是在**引用**规则或别人的话，
     真机踩过——开发工程师在评论里转述「@开发工程师」的用法，平台又派了一轮单。 */
  const source = stripQuotedCode(body)
  if (source.length === 0) return []
  /* 全角 ＠ → 半角 @：中文输入法默认打出来的就是全角，以前静默失效（issue #156）。 */
  const text = source.replace(/\uFF20/g, '@')
  const candidates = [
    ...(config.experts ?? []).filter(expert => expert.enabled).map(expert => ({ kind: 'expert', id: expert.id, name: expert.name })),
    ...(config.teams ?? []).filter(team => team.enabled).map(team => ({ kind: 'team', id: team.id, name: team.name })),
  ].sort((a, b) => b.name.length - a.name.length)
  /** 这段文字里这个候选人的第一次命中（不与已命中的更长候选重叠）。 */
  const hitOf = (needle, used) => {
    const token = String(needle ?? '')
    if (token.length === 0) return null
    const ascii = /^[A-Za-z0-9_-]+$/.test(token)
    let from = 0
    while (from <= text.length) {
      const at = text.indexOf(token, from)
      if (at < 0) return null
      const end = at + token.length
      // @dev 不能命中 @developer：ASCII 名字/ID 后面紧跟字母数字时不算命中。
      const next = text.charAt(end)
      const boundaryOk = !ascii || next === '' || !/[A-Za-z0-9_-]/.test(next)
      const overlap = used.some(([start, stop]) => at < stop && end > start)
      if (boundaryOk && !overlap) return [at, end]
      from = at + 1
    }
    return null
  }
  const hits = []
  const seen = new Set()
  const used = []
  for (const candidate of candidates) {
    if (candidate.name.length === 0 && candidate.id.length === 0) continue
    const spot = hitOf(`@${candidate.name}`, used) ?? hitOf(`@${candidate.id}`, used)
    if (spot === null) continue
    used.push(spot)
    const key = `${candidate.kind}:${candidate.id}`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({ ...candidate, label: candidate.kind === 'team' ? `Team · ${candidate.name}` : candidate.name })
  }
  /* 名字写不全时给一次机会：真机上专家叫「支付产品经理」，人写「@产品经理」就静默没派。
     规则：只剩一个候选人的名字**包含**这个 @token 才算命中；命中多个视为歧义，宁可不派也不派错。 */
  const loose = /@([^\s@，。、；：！？…（）【】「」《》,.;:!?()[\]]+)/gu
  for (const match of text.matchAll(loose)) {
    const at = match.index
    const end = at + match[0].length
    if (used.some(([start, stop]) => at < stop && end > start)) continue
    const token = match[1]
    if (token.length < 2) continue
    const matched = candidates.filter(candidate => candidate.name !== '' && candidate.name.includes(token))
    if (matched.length !== 1) continue
    const key = `${matched[0].kind}:${matched[0].id}`
    used.push([at, end])
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({ ...matched[0], label: matched[0].kind === 'team' ? `Team · ${matched[0].name}` : matched[0].name })
  }
  return hits
}

/** Deep-freeze a literal message object. */
export function frozen(value) {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) frozen(item)
    Object.freeze(value)
  }
  return value
}

/** Write the dispatcher record of one card without going through the tool patch filter. */
export async function markDispatch(store, id, dispatch) {
  await store.mutate(state => {
    const task = state.tasks.find(entry => entry.id === id)
    if (task !== undefined) task.dispatch = dispatch
  })
}

/**
 * Hands a card to its role agent: one Session per card, bounded concurrency,
 * and at most one delivery per (card, column) pair.
 */
/**
 * 一次派单 = 一次 AI 执行。这里留最近 300 条，用于「这个卡是谁、用哪个模型、
 * 哪一版提示词、跑了多久」的成本视图（宿主目前不回报 token，所以只统计次数与时长）。
 */
export const RUN_LOG = []

// 运行日志落盘：quality 的「派单次数 / 平均耗时」靠它，只放内存的话重启就归零。
// 同样走 side 键，不占 state、不涨 revision；写是去抖的，一次派单不会写一次盘。
const RUNS_KEY = 'agent-runs'
let runStore = null
let runTimer = null

/** 开机时把上次的派单日志读回来；store 没就绪也能调，readSide 自己会等。 */
export function attachRunLog(store) {
  if (store === null || store === undefined) return
  runStore = store
  void store.readSide(RUNS_KEY).then(saved => {
    if (!Array.isArray(saved) || saved.length === 0) return
    if (RUN_LOG.length > 0) return
    RUN_LOG.push(...saved.slice(0, 300))
  }).catch(() => { /* 读不回来就按空的重来 */ })
}

function flushRunLog() {
  if (runStore === null || runTimer !== null) return
  runTimer = setTimeout(() => {
    runTimer = null
    void runStore.writeSide(RUNS_KEY, RUN_LOG.slice(0, 300)).catch(() => {})
  }, 1500)
  runTimer.unref?.()
}

export function recordRun(entry) {
  RUN_LOG.unshift({ ...entry, at: Number(entry.at) || Date.now(), doneAt: 0, ms: 0 })
  if (RUN_LOG.length > 300) RUN_LOG.length = 300
  flushRunLog()
  return RUN_LOG[0]
}

export function settleRun(sessionId) {
  /* 同一个会话可能被派过多次（@ 派活 + tick、或手动重派），RUN_LOG 里会有多条 doneAt=0。
     以前只标最新一条，更早那条永远停在 doneAt=0 / ms=0（成本视图里的幽灵记录，
     2026-11-26 真机就攒出一条 09:16:46 永不结束的架构师记录）。会话空闲 = 它名下所有
     未结束的派单都结束了，一次全收口。 */
  const now = Date.now()
  let changed = false
  for (const entry of RUN_LOG) {
    if (entry.sessionId !== sessionId || entry.doneAt !== 0) continue
    entry.doneAt = now
    entry.ms = Math.max(0, now - entry.at)
    changed = true
  }
  if (changed) flushRunLog()
}

/** 派单日志汇总。`options.taskIds`（Set）用来按项目筛：效能页的项目筛选要对每个面板同口径，
 *  否则「按专家看质量 / AI 成本」还是全公司数字，和旁边的图表对不上。 */
export function runSummary(options = {}) {
  const byExpert = new Map()
  const byModel = new Map()
  const byPrompt = new Map()
  const byDay = new Map()
  let finished = 0
  let totalMs = 0
  const only = options?.taskIds instanceof Set ? options.taskIds : null
  const runs = only === null ? RUN_LOG : RUN_LOG.filter(run => only.has(String(run.taskId ?? '')))
  for (const run of runs) {
    const bump = (map, key) => {
      const current = map.get(key) ?? { key, runs: 0, ms: 0 }
      current.runs += 1
      current.ms += run.ms
      map.set(key, current)
    }
    bump(byExpert, run.expertId || run.expert || run.expertName || 'not recorded')
    bump(byModel, run.model || 'default')
    bump(byPrompt, run.promptVersion || 'not recorded')
    const day = new Date(run.at).toISOString().slice(0, 10)
    const currentDay = byDay.get(day) ?? { day, runs: 0 }
    currentDay.runs += 1
    byDay.set(day, currentDay)
    if (run.doneAt > 0) {
      finished += 1
      totalMs += run.ms
    }
  }
  const sort = map => [...map.values()].sort((a, b) => b.runs - a.runs)
  return {
    total: runs.length,
    finished,
    avgMs: finished > 0 ? Math.round(totalMs / finished) : 0,
    byExpert: sort(byExpert),
    byModel: sort(byModel),
    byPromptVersion: sort(byPrompt),
    days: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-14),
    note: 'Token usage is read from the studio-* session logs (one entry per model call); to show money you must first set a price list under "Costs and Budget"; models without a price are listed separately.',
  }
}

/**
 * AI 派单失败的退避计划：第 1 次失败等 base，第 2 次等 base×factor……
 * 超过 max 次就不再自动重试，改成挂阻塞等人。
 */
export function agentRetryPlan(config, failures) {
  const retry = (config?.agents ?? {}).retry ?? {}
  const max = Math.max(0, Math.min(6, Number(retry.max ?? 2)))
  const base = Math.max(1000, Math.min(600000, Number(retry.baseMs ?? 60000)))
  const factor = Math.max(1, Math.min(6, Number(retry.factor ?? 2)))
  const exhausted = failures > max
  const delayMs = exhausted ? 0 : Math.min(Math.round(base * Math.pow(factor, Math.max(0, failures - 1))), 30 * 60000)
  return { max, base, factor, exhausted, delayMs }
}

/** 记一次 AI 失败：计数、退避时间、历史、通知；超过上限就挂阻塞。 */
export async function noteAgentFailure(store, taskId, error, by = 'System', opts = {}) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === taskId)
  if (task === undefined) return undefined
  const next = Math.max(0, Number(task.agentFailures) || 0) + 1
  const permanent = permanentAgentError(error?.message ?? error)
  const plan = agentRetryPlan(state.config, next); if (permanent !== '') plan.exhausted = true
  const now = Date.now()
  const message = String(error?.message ?? error ?? 'unknown error').slice(0, 200)
  await store.mutate(draft => {
    const found = draft.tasks.find(entry => entry.id === taskId)
    if (found === undefined) return
    found.agentFailures = next
    found.retryAt = plan.exhausted ? 0 : now + plan.delayMs
    found.history = [...(found.history ?? []), {
      at: now,
      by,
      status: found.status,
      note: plan.exhausted
        ? `AI failure #${next}${permanent === '' ? '' : ` (permanent error: ${permanent}; no more automatic retries)`}; blocked and waiting for a human: ${message}`
        : `AI failure #${next}; retrying automatically in ${Math.max(1, Math.round(plan.delayMs / 1000))} s: ${message}`,
    }]
    if (plan.exhausted) found.blocked = { reason: `AI failed ${next} times in a row: ${message}`, at: now, by }
    found.updatedAt = now
  })
  if (opts.notify !== false) {
    const text = plan.exhausted
      ? `[AI failure · escalated] ${task.title}\nFailure #${next}: ${message}\nSuspended and waiting for a human; after fixing, click "Re-dispatch"`
      : `[AI failure · will retry] ${task.title}\nFailure #${next}: ${message}\nAutomatic retry in ${Math.max(1, Math.round(plan.delayMs / 1000))} s (limit ${plan.max})`
    host.feishuBroadcast(store.snapshot().config, text).catch(cause => {
      host.INTEGRATION.lastPushError = String(cause?.message ?? cause).slice(0, 300)
    })
  }
  emitEvent('agent/failed', { taskId, attempts: next, exhausted: plan.exhausted, error: message, by })
  return { failures: next, ...plan, message }
}

/** 重新派单：清掉失败计数、退避时间和系统挂的阻塞。 */
export async function clearAgentFailure(store, taskId, by = 'User') {
  const now = Date.now()
  let changed = false
  await store.mutate(draft => {
    const found = draft.tasks.find(entry => entry.id === taskId)
    if (found === undefined) return
    const wasBlocked = found.blocked !== null && found.blocked !== undefined
    found.agentFailures = 0
    found.retryAt = 0
    if (wasBlocked && ['System', '系统'].includes(String(found.blocked?.by ?? ''))) found.blocked = null
    found.history = [...(found.history ?? []), { at: now, by, status: found.status, note: 'Manually cleared the AI failure count; re-dispatching' }]
    found.updatedAt = now
    changed = true
  })
  return changed
}

/** 多实例部署时的派单租约锁：谁在 ttl 内续上租约，谁负责这一轮派单。 */
export const INSTANCE_ID = `${process.pid}-${randomBytes(3).toString('hex')}`

export function claimDispatchLock(store, ttlMs = 12_000) {
  const db = store?.db ?? null
  if (db === null) return true
  const now = Date.now()
  try {
    db.prepare('INSERT INTO locks (name, owner, at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, at = excluded.at WHERE locks.at < ?')
      .run('dispatch', INSTANCE_ID, now, now - ttlMs)
    const row = db.prepare('SELECT owner FROM locks WHERE name = ?').get('dispatch')
    return row !== undefined && row.owner === INSTANCE_ID
  } catch {
    return true
  }
}

export function dispatchLockInfo(store) {
  try {
    const row = store?.db?.prepare('SELECT owner, at FROM locks WHERE name = ?').get('dispatch')
    return row === undefined ? null : { owner: row.owner, at: Number(row.at) || 0, mine: row.owner === INSTANCE_ID }
  } catch {
    return null
  }
}

/** 目录存不存在：项目「本机代码目录」配错时，不能靠 mkdir 把空目录造出来再当成仓库用。 */
async function directoryExists(dir) {
  try {
    return (await stat(dir)).isDirectory()
  } catch {
    return false
  }
}

export class Dispatcher {
  constructor(ctx, store) {
    this.ctx = ctx
    this.store = store
    this.timer = undefined
    this.running = new Map()
    /* 无卡会话（/agents/chat）的运行态：不占卡槽位，但要能在 /agents 里看见、能被 /agents/stop 收掉。
       只活在内存里：进程重启后会话本身也不在了，没有需要恢复的。 */
    this.chats = new Map()
    this.log = []
    this.lastTickAt = 0
    this.lastError = ''
    this.deliveryVia = ''
  }

  /** The live config (a card's dispatch policy is read at tick time). */
  config() {
    return this.store.snapshot().config
  }

  /** Ring-buffer one diagnostic line. */
  note(line) {
    /* 同一条连续重复只记一次：启动自愈会被两个入口各叫一次，否则日志里成对出现。 */
    if (String(this.log[0]?.line ?? '') === String(line).slice(0, 400)) return
    this.log.unshift({ at: Date.now(), line: String(line).slice(0, 400) })
    if (this.log.length > 40) this.log.length = 40
  }

  start() {
    if (this.timer !== undefined) return
    // 上一次进程结束时正在跑的会话已经不在了，卡上的「AI 处理中」要跟着收掉。
    void this.reconcile()
    // 老会话补挂工作区：以前只注册目录不 attach，这些会话永远停在侧栏「未分组」。
    void this.healWorkspaceMembership().catch(error => { this.lastError = String(error?.message ?? error) })
    this.timer = setInterval(() => {
      this.tick().catch(error => { this.lastError = String(error?.message ?? error) })
    }, 5000)
    this.timer.unref?.()
  }

  /**
   * 开机收尾：把上次进程留下的「跑着」印记改成可续跑的形状，别让看板一直显示「AI 处理中」。
   *
   * 两种卡要接（用户 2026-11-25 反馈「重启后卡不会自己接着跑」）：
   *  ① 进程结束时还在跑：清掉本列印记（status 置空）+ 打 resume（不看自动列白名单也要派一次）；
   *  ② 上一轮正常结束、但卡片没换列：同样打 resume —— 否则它永远停在原列，
   *     要么等人点「马上处理」，要么要等下一次重启。
   * 人主动「停止」的（stopped）不动：那是人的意图，重启不该改。
   */
  async healContexts() {
    return healContexts(dispatcherDeps(this))
  }
  async reconcile() {
    await this.healContexts().catch(() => {})
    const state = this.store.snapshot()
    for (const task of state.tasks) {
      const dispatch = task.dispatch
      if (dispatch === null || typeof dispatch !== 'object') continue
      const sameColumn = String(dispatch.status ?? '') === String(task.status ?? '')
      if (dispatch.state === 'running') {
        /* 必须把 status 一起清掉：tick() 的判据是「dispatch.status === task.status 就跳过」，
           只改 state 会让这张卡永久停摆 —— 看着是"已停止"，实际再也不会被派单。
           清掉 status 之后，下一轮 tick 会重新拾起它（并把本轮记为一次 abandoned 尝试）。 */
        const retry = abandonedRetry(dispatch)
        await markDispatch(this.store, task.id, {
          ...dispatch,
          state: 'stopped',
          status: '',
          attempts: retry.attempts,
          resume: true,
          at: Date.now(),
        })
        /* 这一轮是"进程没跑完就没了"，要留痕：事件 + 卡片历史。
           以前只静默清印记，事后完全看不出这张卡崩过几次（事件账本里也只有业务事件）。 */
        emitEvent('task/abandoned', {
          taskId: task.id,
          title: task.title,
          attempts: retry.attempts,
          exhausted: retry.exhausted,
          sessionId: String(dispatch.sessionId ?? ''),
          reason: 'process-restart',
        })
        await this.store.mutate(state => {
          const target = state.tasks.find(entry => entry.id === task.id)
          if (target === undefined) return
          target.history = [...(target.history ?? []), {
            at: Date.now(),
            by: 'dispatcher',
            status: target.status,
            note: `abandoned: this card was still running when the previous process ended (attempt #${retry.attempts})`,
          }]
        }).catch(() => {})
        this.note(`Cleared the dispatch mark left by the previous process; allowing re-dispatch of ${task.id} (attempt #${retry.attempts})`)
        continue
      }
      /* 上一轮正常结束、没换列：重启后接着派一次。
         人主动停的（stopped）不碰；换过列的记录 status 与当前列已经不同，交给正常派单。 */
      if (sameColumn && restartResume(dispatch) && dispatch.advanced !== true) {
        /* 不清 at：它同时是「上一轮什么时候结束」和催派冷却的起点。
           reconcile 把它改成现在，等于重启后又白等一个冷却周期。 */
        await markDispatch(this.store, task.id, { ...dispatch, resume: true }).catch(() => {})
        await this.appendHistory(task.id, 'Restart: the card did not advance after the previous round ended; dispatching once more (no need for a human to click again from scratch)')
        this.note(`Restart resume ${task.id}: the previous round ended without advancing`)
      }
    }
  }

  stop() {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
  }

  /** Drop a card from the running set once its agent goes idle.
   *
   * 这里写的是「这一列的这一轮跑完了」：state=done + **保留 status** + advanced（有没有换列）。
   * 以前把 info 整条铺进去、state 改成 idle，status 顺势丢了 —— 下一轮 tick 就当成
   * 「这一列没派过」立刻再派一遍，同一个会话 20 秒一轮无限循环（2026-11-22 真机）。
   * 现在没换列的卡由 tick 按 handoffRetry 冷却后「催一次」，换列的直接交给下一列。 */
  settle(sessionId) {
    for (const [slot, info] of this.running) {
      if (info.sessionId !== sessionId) continue
      this.running.delete(slot)
      const task = this.store.snapshot().tasks.find(entry => entry.id === info.taskId)
      const advanced = task !== undefined && String(task.status ?? '') !== String(info.status ?? '')
      markDispatch(this.store, info.taskId, { ...info, state: 'done', advanced, at: Date.now() }).catch(() => {})
      settleRun(sessionId)
      // 会话刚空闲：趁 session 还活着，把引擎自己的 token 计量取下来（真实构成，不是估算）
      /* 上下文闸门：会话刚空闲时压一次（下一轮还要接着用这份历史）。 */
      const idleAgent = this.ctx.agents?.get?.(sessionId)
      if (idleAgent !== undefined && idleAgent !== null) void compactTight(dispatcherDeps(this), idleAgent, info).catch(() => {})
      void this.captureMeasurement(sessionId, info).catch(() => {})
      this.note(`${sessionId} went idle${advanced ? ' (moved to another column)' : ' (did not move columns)'}`)
      return
    }
  }

  /**
   * 宿主把 sessionProjections 暴露给插件，其中 tokenMeasurement 就是引擎的计量。
   * stateOf(session, key) 要的是**活会话对象**（传字符串会 session.snapshotEvents 报错），
   * 所以只能在会话还活着的时候取——会话空闲就是最后的机会。
   */

  async captureMeasurement(sessionId, info) {
    const service = host.sessionProjections
    if (service === null || service === undefined || typeof service.stateOf !== 'function') return
    const agent = this.ctx.agents?.get?.(sessionId)
    const session = agent?.session
    if (session === null || session === undefined) return
    const measured = service.stateOf(session, 'tokenMeasurement')
    if (measured === null || measured === undefined) return
    let data
    try { data = JSON.parse(JSON.stringify(measured)) } catch { return }
    await this.store.mutate(state => {
      const task = state.tasks.find(item => item.id === info.taskId)
      if (task === undefined) return
      task.insight = { source: 'tokenMeasurement', at: Date.now(), sessionId, data }
    }).catch(() => {})
    this.note('tokenMeasurement captured for ' + info.taskId)
  }

  /** Is any expert already working this card? */
  busy(taskId) {
    for (const info of this.running.values()) if (info.taskId === taskId) return true
    return false
  }

  /** Stop whatever an expert is doing on this card (still keeps its output). */
  abortTask(taskId, expertId, by = 'User') {
    let stopped = 0
    for (const [slot, info] of [...this.running]) {
      if (info.taskId !== taskId) continue
      if (typeof expertId === 'string' && expertId !== '' && info.expert !== expertId) continue
      this.running.delete(slot)
      markDispatch(this.store, info.taskId, { ...info, state: 'stopped', at: Date.now(), by: String(by).slice(0, 20) }).catch(() => {})
      /* 停止也要留痕：以前只写 state，没人知道是谁什么时候停的，界面上只能说「被停止过」。
         现在记 by，卡上能直接写「11-11 13:46 由 人/agent 停止」。 */
      this.appendHistory(info.taskId, `Stopped: the session of ${info.expert} was aborted (${String(by).slice(0, 20)})`).catch(() => {})
      try { this.ctx.agents.get(info.sessionId)?.abort?.() } catch { /* best effort */ }
      this.note(`${info.sessionId} aborted`)
      stopped += 1
    }
    return stopped
  }

  /**
   * 停掉一个无卡会话（`/agents/stop {sessionId}` 的分支）。
   * 它会 abort 驱动器并清掉运行态；会话本身留在 DSH 侧栏（transcript 不删）。
   */
  abortSession(sessionId, by = 'User') {
    const id = String(sessionId ?? '').trim()
    if (id === '') return false
    const info = this.chats.get(id)
    if (info !== undefined) {
      this.chats.delete(id)
      try { this.ctx.agents.get(id)?.abort?.() } catch { /* best effort */ }
      this.note(`chat ${id} aborted`)
      return true
    }
    /* 卡派单的会话也认 sessionId：以前只查 chats，于是 /agents/stop {sessionId} 对卡会话
       一律 stopped:false（真机 2026-11-26 停重复会话时撞到）。 */
    const entry = [...this.running.entries()].find(([, run]) => String(run?.sessionId ?? '') === id)
    if (entry !== undefined) {
      this.abortTask(entry[1].taskId, entry[1].expert, by)
      return true
    }
    try { this.ctx.agents.get(id)?.abort?.() } catch { /* best effort */ }
    return false
  }

  /** 缺陷卡超过 SLA 还没关：记一次升级并推飞书，避免一直躺着没人管。 */
  async escalateOverdue() {
    const state = this.store.snapshot()
    const now = Date.now()
    for (const task of state.tasks) {
      const sla = host.bugSla(task, state.config)
      if (sla === null || sla.state !== 'overdue') continue
      if ((Number(task.escalatedAt) || 0) > 0) continue
      const overdueHours = Math.max(1, Math.round(-sla.remaining / 3_600_000))
      await this.store.mutate(draft => {
        const found = draft.tasks.find(item => item.id === task.id)
        if (found === undefined) return
        found.escalatedAt = now
        found.history = [...(found.history ?? []), { at: now, status: found.status, by: 'System', note: `SLA exceeded by ${overdueHours} hour(s); escalation reminder sent` }]
      })
      await host.feishuBroadcast(
        this.store.snapshot().config,
        `[SLA exceeded] ${task.code || task.id} ${task.title}\nSeverity ${String(sla.severity).toUpperCase()}, overdue by about ${overdueHours} hour(s)`,
        'sla',
      ).catch(() => undefined)
      this.note(`SLA exceeded; escalated ${task.code || task.id}`)
    }
  }

  /** Diagnostics for the panel and for debugging the agent APIs. */
  status() {
    const cfg = this.store.snapshot().config.agents
    return {
      enabled: cfg.enabled,
      maxConcurrent: cfg.maxConcurrent,
      // 实际生效的并发（隔离不足时会低于 maxConcurrent），面板据此给出提示
      effectiveMaxConcurrent: effectiveConcurrency(cfg).limit,
      isolationWarning: effectiveConcurrency(cfg).reason,
      autoStatuses: cfg.autoStatuses,
      workspaceDir: cfg.workspaceDir,
      agentPreset: cfg.agentPreset,
      sandbox: cfg.sandbox ?? 'workspace-write',
      isolation: cfg.isolation ?? 'none',
      // 每张卡的 worktree 根按它自己的仓库算（仓库内 .agents/worktrees）；这里给的是没仓库时的兜底根。
      worktreeRoot: worktreeRoot(this.store.snapshot().config),
      cleanupWorktree: cfg.cleanupWorktree ?? 'manual',
      running: [...this.running.values()].map(info => ({ ...info })),
      chats: [...this.chats.values()].map(info => ({ ...info })),
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
      deliveryVia: this.deliveryVia,
      instance: INSTANCE_ID,
      lock: dispatchLockInfo(this.store),
      compaction: compactionAvailability(this.ctx),
      log: this.log.slice(0, 20),
    }
  }

  /** One pass: hand every eligible card to its column owner, up to the cap. */
  async tick() {
    this.lastTickAt = Date.now()
    // 多实例部署时同一张卡只能被一个进程派出去：抢不到租约就跳过这一轮。
    if (!claimDispatchLock(this.store)) return
    await this.escalateOverdue()
    let state = this.store.snapshot()
    if ((await runAutoComplete(this, state, host.taskExitGate)) > 0) state = this.store.snapshot() // 自动验收：准出全绿就收口
    const cfg = state.config.agents
    if (!cfg.enabled) return
    // 卡被删掉后，替它跑着的槽位要自己收回来，否则并发名额会被幽灵会话占死。
    const alive = new Set(state.tasks.map(task => task.id))
    for (const [slot, info] of [...this.running.entries()]) {
      if (!alive.has(info.taskId)) {
        this.note(`drop ghost slot ${slot} (${info.taskId} deleted)`)
        this.abortTask(info.taskId, info.expert, 'System')
      }
    }
    // 并发只有在「每张卡一个 worktree」时才安全：隔离是 none 时多张卡会在同一目录互相覆盖。
    // effectiveConcurrency 会把这种组合的有效并发降到 1，并把原因留在状态里（不静默）。
    const concurrency = effectiveConcurrency(cfg), limit = concurrency.limit
    if (concurrency.capped === true && this.lastConcurrencyWarning !== concurrency.reason) {
      this.lastConcurrencyWarning = concurrency.reason
      this.note(concurrency.reason)
    }
    const auto = new Set(Array.isArray(cfg.autoStatuses) ? cfg.autoStatuses : [])
    /* 「跑完但没推进」催一次的档位：复用失败重试的配置 —— retry.max 次失败重试 + 首轮，
       retry.baseMs 就是两次催派之间的冷却。没有冷却的话 tick 每 5 秒一轮，
       会把「跑完→立刻再派」连成一条永不停的链（2026-11-22 真机 20 秒一轮）。 */
    const retryCfg = cfg.retry ?? {}
    const handoff = {
      maxAttempts: Math.max(1, Math.trunc(Number(retryCfg.max ?? 2)) + 1),
      cooldownMs: Math.max(0, Number(retryCfg.baseMs ?? 60_000)),
    }
    // 完成的卡按策略回收它的 worktree（manual 就留着等人看 diff）。
    if (String(cfg.cleanupWorktree ?? 'manual') === 'on_done') {
      for (const task of state.tasks) {
        if (task.status !== 'done' || task.worktree === null || task.worktree === undefined) continue
        const result = await host.removeWorktree(this.store, task, state.config)
        this.note(`cleanup worktree ${task.code || task.id}: ${result.ok ? 'removed' : (result.error ?? result.skipped ?? 'failed')}`)
      }
    }
    /* 多专家都有待办时按人轮流发牌、每人最多 ceil(上限/人数) 张（用户 2026-12-01 要求「平均分配」）。 */
    const ownerOf = task => ownerFor(state.config, task, STATUSES.find(entry => entry.id === task.status) ?? {}, this.loadByExpert(), state)
    for (const task of planDispatch(this, state.tasks, { limit, ownerOf, running: this.running })) {
      if (this.running.size >= limit) break
      if (this.busy(task.id)) continue
      // 「已完成」永远不派，哪怕 done 被勾进 autoStatuses。
      if (task.status === 'done') continue
      // 阻塞的卡停在原地等人处理，不自动往下派。
      if (task.blocked !== null && task.blocked !== undefined) {
        /* 条件型阻塞：条件满足了自动解除（人亲手挂的阻塞不在此列，见 block-until.js）。 */
        if (await this.clearSatisfiedBlock(task)) {
          // 已解除：这一轮继续按正常流程判断是否要派
        } else continue
      }
      // 上次失败还在退避窗口里：到点再试，别每 5 秒硬撞。
      if ((Number(task.retryAt) || 0) > Date.now()) continue
      const pulledBack = await pullBackUnapprovedDesign(this.store, task, state.config) // 设计未定案 → 退回设计列
      if (pulledBack !== '') { this.note(`design pull-back ${task.code || task.id} → ${pulledBack}`); continue }
      const dispatch = task.dispatch ?? null
      // 重启续跑（dispatch.resume）不受自动列白名单限制：它本来就是被打断的卡，人的意图是接着跑完
      if (!auto.has(task.status) && dispatch?.resume !== true) continue
      const column = STATUSES.find(entry => entry.id === task.status)
      if (column === undefined) continue
      /* 本列已经有印记：先判它处于什么阶段（判据与工作台「停摆」同一份，见 dispatch-state.js）。 */
      if (dispatch !== null && typeof dispatch === 'object' && String(dispatch.status ?? '') === String(task.status ?? '')) {
        const phase = dispatchPhase(task, { isLive: sessionId => this.hasLiveSession(sessionId) })
        if (phase === 'stalled') {
          /* 「印记说在跑、会话其实早就没了」（issue #157）：收回来，下一轮重派。 */
          const minutes = Math.max(1, Math.round((Date.now() - (Number(dispatch.at) || Date.now())) / 60000))
          const retry = abandonedRetry(dispatch)
          await markDispatch(this.store, task.id, {
            ...dispatch,
            state: 'stopped',
            status: '',
            attempts: retry.attempts,
            resume: true,
            at: Date.now(),
          })
          await this.appendHistory(task.id, `Dispatch mark reclaimed: session ${String(dispatch.sessionId ?? '')} stopped running about ${minutes} minute(s) ago; it will be dispatched again next round`)
          this.note(`reclaim stale dispatch ${task.id} (${minutes} min)`)
          continue
        }
        if (phase === 'done') {
          /* 正常跑完但卡片没换列（advanced 由 settle 记录）。
             换过列的不会走到这里（status 已经不同了）；没换列的冷却后催一次，
             最多 retry.max + 1 次，用完挂阻塞等人 —— 既不无限空转，也不会「跑完就再也不动」。 */
          if (dispatch.advanced === true) continue
          const plan = handoffRetry(dispatch, { ...handoff, now: Date.now() })
          if (plan.exhausted) {
            await this.parkHandoff(task, column, plan)
            continue
          }
          if (plan.waitMs > 0) continue
          await this.dispatchCard(task, column, `${task.id}:${task.status}:nudge:${plan.attempts + 1}`, {
            nudge: true,
            instruction: nudgeInstruction(column, plan),
          })
          continue
        }
        // running（会话活着）/ idle（人主动停止）：都不该再派。
        continue
      }
      await this.dispatchCard(task, column, `${task.id}:${task.status}`, {})
    }
  }

  /** 派一次并把成败记进卡：tick 的首轮与「催派」共用这一段。 */
  async dispatchCard(task, column, key, extra = {}) {
    if (extra.nudge === true) {
      await this.appendHistory(task.id, `The AI's previous round ended but the card did not change columns; the cooldown is over, dispatching again (attempt #${Number(task.dispatch?.attempts ?? 0) + 1})`)
    }
    await this.launch(task, column, key, extra).then(async () => {
      // 派单成功：把失败计数清掉，避免历史失败影响下一次判断。
      if ((Number(task.agentFailures) || 0) > 0) {
        await this.store.mutate(draft => {
          const found = draft.tasks.find(entry => entry.id === task.id)
          if (found === undefined) return
          found.agentFailures = 0
          found.retryAt = 0
        })
      }
    }).catch(async error => {
      this.lastError = String(error?.message ?? error).slice(0, 400)
      this.note(`launch ${task.id} failed: ${this.lastError}`)
      await markDispatch(this.store, task.id, { key, status: task.status, state: 'failed', error: this.lastError, at: Date.now() })
      // 失败要退避重试；连续失败超过上限就升级成人处理。
      await noteAgentFailure(this.store, task.id, error).catch(() => {})
    })
  }

  /** 催派次数用完：把卡挂成阻塞，等人补一句更具体的指令再「马上处理」。
   *  不挂阻塞的话，下次 tick 还会在同一张卡上循环判「已用尽」，看不出来需要人介入。 */
  async parkHandoff(task, column, plan) {
    const reason = `The AI ran ${plan.attempts} rounds in a row to completion without advancing this card (still in "${column.label}"); stopping to wait for a human: check what the card is missing, add a more specific instruction, then click "Handle now"`
    let parked = false
    await this.store.mutate(draft => {
      const found = draft.tasks.find(entry => entry.id === task.id)
      if (found === undefined) return
      if (found.blocked !== null && found.blocked !== undefined) return
      found.blocked = { by: 'System', at: Date.now(), reason }
      found.blockedReason = reason
      found.history = [...(found.history ?? []), { at: Date.now(), by: 'System', status: found.status, note: reason }]
      parked = true
    }).catch(() => {})
    if (parked !== true) return
    this.note(`Nudges exhausted; blocking ${task.id}`)
    emitEvent('agent/failed', { taskId: task.id, attempts: plan.attempts, exhausted: true, error: reason, by: 'System' })
    if (typeof host.feishuBroadcast === 'function') {
      host.feishuBroadcast(this.store.snapshot().config, `[AI did not advance] ${task.code || task.id} ${task.title}\n${reason}`)
        .catch(() => undefined)
    }
  }

  /**
   * Force one card through the same path, used by the panel's "马上处理" button.
   * `expertId` 可以是专家 id，也可以是专家团 id（派给团长）；`instruction` 会拼进提示词。
   * 三种失败分开报：卡不存在 / 目标不存在（或停用、团没成员）/ 这一列没人负责。
   */
  async launchNow(id, expertId, instruction) {
    const state = this.store.snapshot()
    const task = state.tasks.find(entry => entry.id === id)
    if (task === undefined) throw new Error(`Card ${id} does not exist: the board has no such card (it may have been deleted); check the card id`)
    const column = STATUSES.find(entry => entry.id === task.status) ?? STATUSES[0]
    const key = `${task.id}:${task.status}:manual:${Date.now()}`
    if (typeof expertId === 'string' && expertId.trim().length > 0) {
      const target = resolveDispatchTarget(state.config, expertId)
      if (target.error !== undefined) throw new Error(target.error)
      await this.launch(task, column, key, { owner: target.owner, instruction, manual: true })
      return
    }
    await this.launch(task, column, key, { instruction, manual: true })
  }

  /** Hand a card to whoever a comment just @mentioned. */
  async dispatchMention(taskId, mention, instruction) {
    const task = this.store.snapshot().tasks.find(entry => entry.id === taskId)
    if (task === undefined) throw new Error(`no task ${taskId}`)
    const column = STATUSES.find(entry => entry.id === task.status) ?? STATUSES[0]
    await this.launch(task, column, `${task.id}:${task.status}:mention:${Date.now()}`, {
      owner: { kind: mention.kind, id: mention.id },
      instruction,
      manual: true,
    })
  }

  /**
   * 和一位专家 / 一个专家团「发起一次会话」——不带卡。
   *
   * 为什么要有（issue #148）：会话以前是卡的副产物（`sessionId = studio-<task>-<expert>`），
   * 「先聊清楚再建卡」被逼成「先建卡 → 等 5 秒 tick 派单」，而且对话会把评论区灌满。
   * 这里造一个 `studio-chat-<expert>-<hex>` 会话：跑在 workdir（或工作区目录），
   * 用**对话模式**的提示词（不派工、不改代码、不往任何卡写评论），transcript 就是普通会话。
   * 专家团默认由团长接话；`member` 可以指定团里的某一位（见 resolveChatSpeaker）。
   */
  async startChat({ expert, member, topic, instruction, workdir } = {}) {
    const state = this.store.snapshot()
    const cfg = state.config.agents
    const target = resolveDispatchTarget(state.config, expert)
    if (target.error !== undefined) throw new Error(target.error)
    const speaker = resolveChatSpeaker(state.config, target, member)
    if (speaker.error !== undefined) throw new Error(speaker.error)
    const team = speaker.team
    const who = speaker.expert
    if (who === undefined) throw new Error(`"${String(expert ?? '')}" cannot be resolved to a specific person: the team has no usable members`)
    const said = String(topic ?? '').trim().slice(0, 500)
    const note = String(instruction ?? '').trim().slice(0, 2000)
    if (said === '' && note === '') throw new Error('Say what you want to talk about first (topic): a session without a topic would just spin')
    const sessionId = `studio-chat-${who.id}-${randomBytes(4).toString('hex')}`
    const dir = await this.chatDir(workdir, cfg)
    let workspace
    try {
      workspace = await this.ctx.workspaceRegistry.create(dir, STUDIO_WORKSPACE_TITLE)
    } catch (error) {
      this.note(`workspace: ${error?.message ?? error}`)
    }
    this.note(`Session directory: ${dir}`)
    const title = `[${who.name}] Session: ${said.slice(0, 60) || 'Untitled topic'}`
    let agent
    try {
      agent = await this.mountAgentSession({ sessionId, expert: who, cfg, dir, workspace, title, task: undefined })
      const prompt = buildChatPrompt({ expert: who, team, topic: said, instruction: note, config: state.config })
      await this.deliverChat(agent, sessionId, prompt)
    } catch (error) {
      // 会话起来了但投递失败：别把它留成一个「看着在跑、其实一句话没发出去」的幽灵会话。
      try { await this.ctx.agents.get(sessionId)?.dispose?.() } catch { /* best effort */ }
      try { this.ctx.agents.get(sessionId)?.abort?.() } catch { /* best effort */ }
      throw error
    }
    this.chats.set(sessionId, {
      sessionId,
      expert: who.id,
      expertName: who.name,
      team: team?.id ?? '',
      topic: said,
      workdir: dir,
      at: Date.now(),
    })
    this.note(`chat ${sessionId} → ${who.name}`)
    return {
      ok: true,
      sessionId,
      expert: { id: who.id, name: who.name },
      team: team === undefined ? null : { id: team.id, name: team.name, lead: team.members.includes(team.lead) ? team.lead : (team.members[0] ?? '') },
      workdir: dir,
      topic: said,
      // 会话在哪接着聊：DSH 侧栏里按这个名字找（已挂进工作区，不会落在「未分组」）。
      hint: `The session is ready: open "${title}" in the DSH sidebar to continue the chat; it will not write comments on any card.`,
    }
  }

  /** 无卡会话跑在哪个目录：显式 workdir 优先（必须存在），否则工作区目录。 */
  async chatDir(workdir, cfg) {
    const wanted = String(workdir ?? '').trim().replace(/^~(?=$|[/\\])/, homedir())
    if (wanted !== '') {
      if (!(await directoryExists(wanted))) throw new Error(`Working directory does not exist: ${wanted} (create it first, or leave it empty to use the workspace directory)`)
      return wanted
    }
    const base = (cfg?.workspaceDir ?? '').trim() || join(homedir(), 'dsh-workspace')
    await mkdir(base, { recursive: true })
    return base
  }

  /** 对话模式的投递：没有「完成后推进卡片」那套工位要求（那是派单，不是聊天）。 */
  async deliverChat(agent, sessionId, text) {
    const stamp = Date.now()
    await compactTight(dispatcherDeps(this), agent, undefined).catch(() => {})

    agent.inject({
      id: `studio:${sessionId}:${stamp}:frame`,
      role: 'user',
      content: [{ type: 'text', text: '[Requirements & Tasks Workspace · Session] This is a conversation, not a dispatch: do not start work, do not change code, do not create cards or write board comments unless the human explicitly asks.' }],
      source: { kind: 'user' },
    })
    agent.followup({
      id: `studio:${sessionId}:${stamp}:body`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    })
    this.deliveryVia = 'followup'
    return 'followup'
  }

  /** 会话是否真的还活着：先看本进程的槽位，再问宿主（issue #157 的判定靠它）。 */
  hasLiveSession(sessionId) {
    const id = String(sessionId ?? '')
    if (id === '') return false
    for (const info of this.running.values()) if (String(info.sessionId ?? '') === id) return true
    try { return this.ctx?.agents?.get?.(id) !== undefined } catch { return false }
  }

  /** 卡片历史里补一句（列没变，但要让后翻的人看到发生过什么）。 */
  async appendHistory(taskId, note) {
    const text = String(note ?? '').slice(0, 400)
    if (text === '') return
    try {
      await this.store.mutate(state => {
        const found = state.tasks.find(item => item.id === taskId)
        if (found === undefined) return
        found.history = [...(found.history ?? []), { at: Date.now(), status: found.status, by: 'System', note: text }]
      })
    } catch { /* 历史写不进去不影响派单决策 */ }
  }

  /** 每个专家手上正在跑几张卡——轮询策略靠它挑人。 */
  loadByExpert() {
    const map = new Map()
    for (const info of this.running.values()) {
      const key = info.expert ?? ''
      if (key.length === 0) continue
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }

  async launch(task, column, key, extra = {}) {
    const config = this.store.snapshot().config
    const cfg = config.agents
    const resolved = extra.owner !== undefined
      ? resolveOwner(config, extra.owner)
      : ownerFor(config, task, column, this.loadByExpert(), this.store.snapshot())
    if (resolved === undefined) {
      throw new Error(`The "${column.label}" column has no owner yet: pick an expert on the card, or assign one under "Settings → Column Owners"`)
    }
    const expert = resolved.expert
    const sessionId = sessionIdFor(task, expert.id)   // 换代后是 -g<N> 后缀（issue #243）
    const slot = `${task.id}#${expert.id}`
    /* 同一张卡只允许一轮：手动派单与 tick 会在同一秒各起一个会话（真机 2026-11-26）。
       同槽位（同卡同专家）重派仍是替换，不算冲突。 */
    const otherRun = [...this.running.entries()]
      .find(([key, run]) => key !== slot && String(run?.taskId ?? '') === String(task.id ?? ''))
    if (otherRun !== undefined) {
      throw new Error(`This card already has a round running (${otherRun[1].sessionId} · ${otherRun[1].expert}): wait for it to finish before dispatching, or click "Stop" on the card first`)
    }
    /* 并发槽位：tick 在循环里判过一次，但「马上处理」/@ 派活这类手动入口以前绕过它 ——
       isolation=none 时两张卡能在同一目录同时改代码，正是 parallel-guard 要防的。
       同一个槽位再派（同一张卡同一位专家）是替换，不占新名额。 */
    const limit = effectiveConcurrency(cfg).limit
    if (this.running.has(slot) === false && this.running.size >= limit) {
      throw new Error(`Concurrency is full (current limit ${limit} sessions): wait for running sessions to finish; or set "Settings → Auto-dispatch → Code isolation" to worktree and raise the concurrency; you can also click "Stop" on a running card first`)
    }
    /* 这是这一列的第几次尝试（催派 / 崩溃续跑的计数，上限见 config.agents.retry.max）：
       - 人手动派的（马上处理 / @ 派活）：重新计数，别让人被 AI 的失败次数挡住；
       - 同一列再来一次（催派）或重启续跑：在原有次数上 +1；
       - 换了一列（正常推进）：从 1 开始。 */
    const prior = task.dispatch ?? null
    const sameColumn = prior !== null && typeof prior === 'object'
      && String(prior.status ?? '') === String(task.status ?? '')
    const previousAttempts = Number(prior?.attempts) || 0
    const attempts = extra.manual === true
      ? 1
      : ((sameColumn || prior?.resume === true) ? previousAttempts + 1 : 1)
    this.running.set(slot, {
      taskId: task.id,
      sessionId,
      expert: expert.id,
      team: resolved.team?.id ?? '',
      at: Date.now(),
      status: task.status,
      attempts,
      key,
      state: 'running',
    })
    try {
      const agent = await this.ensureSession(sessionId, task, expert, cfg)
      await markDispatch(this.store, task.id, {
        key,
        status: task.status,
        expert: expert.id,
        team: resolved.team?.id ?? '',
        sessionId,
        state: 'running',
        attempts,
        at: Date.now(),
      })
      const requirement = this.store.snapshot().requirements.find(entry => entry.id === task.requirementId)
      // 团级记忆：这个团最近经手过什么，接活前先看一眼。
      let teamMemory = []
      if (resolved.team !== undefined) {
        const memory = await loadTeamMemory(this.store).catch(() => ({}))
        teamMemory = Array.isArray(memory[resolved.team.id]) ? memory[resolved.team.id] : []
      }
      const prompt = buildExpertPrompt(task, expert, column, config, resolved.team, extra.instruction, requirement, this.store.snapshot(), teamMemory)
      const via = await this.deliver(agent, sessionId, prompt)
      this.deliveryVia = via
      this.lastError = ''
      recordRun({
        taskId: task.id,
        taskCode: task.code || task.id,
        sessionId,
        expert: expert.id,
        // 卡上真正指派的专家 id：列负责人是「角色位」时，expert.id 是角色（dev），
        // 只按它统计会把同一个人的记录拆成两行（dev 有派单、expert-xxx 有卡）。
        expertId: String(task.expert ?? ''),
        expertName: expert.name,
        model: String(this.modelFor(expert)?.model ?? ''),
        promptVersion: String(expert.promptVersion ?? ''),
      })
      this.note(`dispatched ${task.id} → ${expert.name} via ${via}`)
    } catch (error) {
      this.running.delete(slot)
      throw error
    }
  }

  /**
   * 会话的模型是否和配置对不上；对不上就 abort + 归档目录 + 重建一次。
   * 只重建一次：重建后仍不一致说明宿主把型号固定在别处（例如 preset），
   * 那种情况**直接放弃这一轮**并写明原因 —— 继续拿旧型号跑只会烧 token、撞 503
   * （2026-11-25 真机：评论写着「已归档并重建」，实际还在用 pro 跑了 16 轮才 503）。
   */
  async guardModelDrift({ handle, sessionId, dir, agentOptions, task, openSession }) {
    const readModel = candidate => candidate?.agent?.session?.requestContext?.()
    const current = readModel(handle)
    if (isModelDrift(current, agentOptions) === false) return handle
    const note = driftNote(current, agentOptions)
    this.note(note)
    try { await handle.dispose?.() } catch (error) { this.note(`dispose failed: ${error?.message ?? error}`) }
    /* 旧会话目录是按「创建时的 cwd」分 slug 存的，卡的派单目录后来会变
       （兜底目录 → 项目仓库 / 需求分组）。以前直接用当前 dir 算路径，
       rename 扑空 → create 又撞「已存在」→ 回退 resume，重建等于没做。 */
    const from = await this.locateSessionDir(sessionId, dir)
    let archived = false
    let archiveError = ''
    let archivedTo = ''
    if (from !== '') {
      /* 归档必须挪到 sessions/ **之外**：宿主启动时会扫 sessions/<slug>/* 并校验每个目录头里的
         id/cwd，原地留一个 .stale-* 会被判「corrupt session log」，整个 workspace 服务起不来
         （2026-11-26 .218 实测：重启后 /studio-api 全部挂起）。 */
      archivedTo = join(this.archiveRoot(), basename(dirname(from)), `${basename(from)}.stale-${Date.now()}`)
      try {
        await mkdir(dirname(archivedTo), { recursive: true })
        await rename(from, archivedTo)
        archived = true
      } catch (error) {
        archiveError = String(error?.message ?? error)
        this.note(`Failed to archive the old session (${from}): ${archiveError}`)
      }
    } else {
      archiveError = 'old session directory not found'
      this.note(`Failed to archive the old session: ${archiveError} (${sessionId})`)
    }
    const rebuilt = await openSession()
    const after = readModel(rebuilt)
    if (isModelDrift(after, agentOptions)) {
      const still = `${after?.provider ?? '?'}/${after?.model ?? '?'}`
      const detail = `it is still ${still} after rebuilding: the host may pin the model elsewhere`
      this.note(detail)
      await this.commentDrift(task, `${note} However the old session ${archived ? `was archived (${archivedTo})` : `failed to archive (${archiveError})`}, and ${detail}; this round will not run (continuing would only hit 503 with the old model). Restart dsh first, or delete the old session directory by hand and dispatch again.`)
      throw new Error(`The session model is still ${still}, but the configuration asks for ${agentOptions?.provider ?? ''}/${agentOptions?.model ?? ''}: the old session ${archived ? 'was archived' : `failed to archive (${archiveError})`}, and the model did not change after rebuilding`)
    }
    await this.commentDrift(task, `${note}${from === '' ? ' (old session directory not found)' : ` (old session ${from}, ${archived ? `archived to ${archivedTo}` : 'not archived'})`}; rebuilt per the configuration.`)
    this.note(`Session rebuilt per the configuration (${agentOptions?.provider ?? ''}/${agentOptions?.model ?? ''})`)
    return rebuilt
  }

  /** 归档目录：故意放在 `~/.dsh/sessions-archive`，不参与宿主的工作区扫描。测试可覆盖。 */
  archiveRoot() {
    return join(homedir(), '.dsh', 'sessions-archive')
  }

  /**
   * 旧会话的真实目录。
   *
   * 宿主的会话目录是 `<home>/.dsh/sessions/<cwd-slug>/<sessionId>`，slug 来自**创建时**的 cwd；
   * 卡的派单目录后来会变（项目仓库 / 兜底目录 / 需求分组），按当前 dir 硬算会找不到。
   * 顺序：当前 dir 推算 → 宿主 sessionPersistence.stat 的 location → 扫 sessions 下每个 slug。
   * 都找不到返回空串，调用方据此走「归档失败」的真实分支。
   */
  async locateSessionDir(sessionId, dir) {
    const id = String(sessionId ?? '')
    if (id === '') return ''
    const preferred = sessionDirOf(homedir(), dir, id)
    if (preferred !== '' && await directoryExists(preferred)) return preferred
    const location = await this.sessionLocationPath(id)
    if (location !== '') {
      if (await directoryExists(location)) return location
      // 有的后端给的是会话文件路径：目录名通常就是 sessionId。
      const parent = dirname(location)
      if (parent.includes(id) && await directoryExists(parent)) return parent
    }
    const root = join(homedir(), '.dsh', 'sessions')
    try {
      for (const slug of await readdir(root)) {
        const candidate = join(root, slug, id)
        if (await directoryExists(candidate)) return candidate
      }
    } catch { /* 没有会话目录就按找不到处理 */ }
    return ''
  }

  /** 宿主持久化里这条会话的位置（老后端可能没有 location，返回空串）。 */
  async sessionLocationPath(sessionId) {
    const persistence = this.ctx?.get?.('sessionPersistence')
    if (persistence === undefined || typeof persistence?.stat !== 'function') return ''
    try {
      const snapshot = await persistence.stat(sessionId)
      return String(snapshot?.location?.path ?? '')
    } catch {
      return ''
    }
  }

  /** 漂移写进卡上：否则只有翻会话日志才知道「配置是 Flash、实际跑 Pro」。 */
  async commentDrift(task, note) {
    if (typeof host.commentTask !== 'function' || task === undefined) return
    try { await host.commentTask(this.store, task.id, note, 'System', 'agent') } catch { /* 留言失败不影响派单 */ }
  }

  /**
   * Open the card's Session through the Agent factory. `agents.create` starts
   * the driver loop, so a followup message actually wakes a turn; the session
   * controller alone only records the conversation.
   */
  async ensureSession(sessionId, task, expert, cfg) {
    const ctx = this.ctx
    const live = ctx.agents.get(sessionId)
    if (live !== undefined) return live
    const base = (cfg.workspaceDir ?? '').trim() || join(homedir(), 'dsh-workspace')
    const cfgNow = this.config()
    const snapshot = this.store.snapshot()
    /* 工作区分组：card = 一卡一 worktree；requirement = 一个需求一个文件夹。
       requirement 模式下产品/架构/测试跑需求共享 worktree；同一需求有多张研发卡在
       dev/review 时，研发卡仍各自建卡级 worktree（用户要的文件级隔离）。 */
    const grouping = String(cfgNow?.agents?.workspaceGrouping ?? 'card') === 'requirement' ? 'requirement' : 'card'
    const requirement = (snapshot.requirements ?? []).find(item => item.id === String(task.requirementId ?? ''))
    const isDevRole = String(task.role ?? '') === 'dev'
    let worktree
    let requirementWorktree
    try {
      if (grouping === 'requirement' && requirement !== undefined) {
        const concurrentDev = isDevRole && (snapshot.tasks ?? []).some(other => other.id !== task.id
          && String(other.requirementId ?? '') === String(task.requirementId ?? '')
          && String(other.role ?? '') === 'dev'
          && ['dev', 'review'].includes(String(other.status ?? '')))
        if (concurrentDev) {
          worktree = await host.ensureWorktree(this.store, task, cfgNow)
        } else if (typeof host.ensureRequirementWorktree === 'function') {
          requirementWorktree = await host.ensureRequirementWorktree(this.store, task, cfgNow, host.listWorkspaces)
          if (requirementWorktree?.skipped !== undefined) this.note(`requirement worktree skipped: ${requirementWorktree.skipped}`)
          if (isDevRole && String(requirementWorktree?.path ?? '') !== '') {
            worktree = requirementWorktree
            try {
              await this.store.mutate(draft => {
                const target = draft.tasks.find(entry => entry.id === task.id)
                if (target !== undefined) target.worktree = requirementWorktree
              })
            } catch (error) { this.note(`record shared worktree: ${error?.message ?? error}`) }
          }
        }
      } else {
        worktree = await host.ensureWorktree(this.store, task, cfgNow)
      }
    } catch (error) {
      this.note(`worktree: ${error?.message ?? error}`)
    }
    if (worktree?.skipped !== undefined) this.note(`worktree skipped: ${worktree.skipped}`)
    /* 会话跑在哪个目录，决定了它在 DSH 侧栏里属于哪个工作区（按 canonical cwd 归属）：
       项目配了「本机代码目录」就跑到那个仓库里，会话才落在项目工作区下；否则退回工作区目录。
       以前一律跑 workspaceDir 的临时目录，派出去的会话只能落在「未分组」。 */
    const context = projectContext(cfgNow, task, snapshot.requirements)
    const plan = dispatchDirFor({ task, worktree, context, fallbackDir: base, grouping, requirement, requirementWorktree })
    let dir = plan.dir !== '' ? plan.dir : base
    let title = plan.title
    if (plan.kind === 'repo' && !(await directoryExists(dir))) {
      this.note(`Project code directory does not exist; falling back to the workspace directory: ${dir}`)
      dir = base
      title = STUDIO_WORKSPACE_TITLE
    }
    await mkdir(dir, { recursive: true })
    /* 注册目录（create）只保证这个路径在工作区列表里；会话要不要显示在它下面，
       看的是工作区名单（sessionIds）。两件事分开做，缺了后者就只剩「未分组」。 */
    let workspace
    try {
      workspace = await ctx.workspaceRegistry.create(dir, title)
    } catch (error) {
      this.note(`workspace: ${error?.message ?? error}`)
    }
    this.note(`Session directory (${title}): ${dir}`)
    /* 会话本体（模型/预设/漂移守卫/工作区/沙箱/改名）与无卡会话共用，见 mountAgentSession。 */
    return await this.mountAgentSession({
      sessionId,
      expert,
      cfg,
      dir,
      workspace,
      task,
      // 卡派单在 worktree 隔离下要提权写主仓 .git；无卡会话没有 worktree，不提权。
      escalateForWorktree: String(cfg.isolation ?? 'none') === 'worktree',
    })
  }

  /**
   * 会话的公共部分：卡派单与 `/agents/chat`（无卡会话）共用。
   *
   * 为什么抽出来：无卡会话要的是一模一样的会话（同一个模型、同一个预设、同一个沙箱口径），
   * 只是没有卡、目录与标题不同。复制一份的逻辑迟早会漂：一边改了审批策略、另一边忘掉，
   * 表现就是「卡上能跑、会话里跑不动」。
   */
  async mountAgentSession({ sessionId, expert, cfg, dir, workspace, title = '', task, escalateForWorktree = false }) {
    const ctx = this.ctx
    let agent
    // A session created by the factory carries no model unless we hand one in;
    // without it every turn ends with "agent has no provider/model".
    const agentOptions = this.modelFor(expert)
    // `meta.agentPreset` only snapshots the name — the tools/persona arrive
    // through the factory's setup callback, which mounts the preset into the
    // new agent's scope. Without it the card agent sees no shell and no fs.
    const composition = await this.composeSession(expert, cfg)
    const options = {
      sessionId,
      meta: { cwd: dir, ...(composition !== undefined ? { agentPreset: composition.agentPreset } : {}) },
      ...(composition !== undefined ? { setup: composition.setup } : {}),
      ...(agentOptions !== undefined ? { agentOptions } : {}),
    }
    /* 开一次会话：先 create，撞到同名会话就退回 resume。两条路都返回 handle ——
       漂移守卫要靠 handle.dispose() 才能真正把这轮会话换掉。 */
    const openSession = async () => {
      try {
        return await ctx.agents.create(options)
      } catch (error) {
        this.note(`create fell back to resume: ${error?.message ?? error}`)
        return await ctx.agents.resume({
          resumeSessionId: sessionId,
          ...(composition !== undefined ? { setup: composition.setup } : {}),
          ...(agentOptions !== undefined ? { agentOptions } : {}),
        })
      }
    }
    let handle = await openSession()
    /* 模型漂移守卫：宿主把模型固化在会话创建时，改专家设置不影响老会话；
       create 撞到老会话又会静默 resume。于是「配 Flash、实际跑 Pro」能一直存在，
       直到有人去解会话日志才发现。这里每次派单前比一次，不一致就归档旧会话重建。 */
    handle = await this.guardModelDrift({ handle, sessionId, dir, agentOptions, task, openSession })
    /* 会话落进了工作区目录还不够：DSH 之后不再按 cwd 自动归组，必须显式 attach，
       否则侧栏里它仍然在「未分组」里躺着（这一条 2026-11-23 那轮只做了一半）。 */
    await this.joinWorkspace({ workspace, dir, sessionId })
    await compactTight(dispatcherDeps(this), handle?.agent, { taskId: String(task?.id ?? '') }).catch(() => {})
    agent = handle.agent
    /* 沙箱档位：专家自己的设置优先，否则跟随全局；再叠一层「提权审批」口径：
       allow（默认）= 始终允许完全访问 → 直接以 danger-full-access 运行，不再逐次审批；
       deny = 把沙箱当边界用（workspace-write / 只读）。只读永远优先。
       以前 allow 只是「审批时答 allowed-once」，而 DSH 只有逐次放行，
       于是无人值守会话每碰一次边界就被重问一次（agent 会停下来等、甚至整轮挂死）。 */
    const wanted = String(expert?.sandbox ?? '').trim() || String(cfg.sandbox ?? '').trim()
    let sandbox = effectiveSandbox({ expertSandbox: expert?.sandbox, globalSandbox: cfg.sandbox, escalation: cfg.escalation })
    if (!SANDBOX_MODES.includes(wanted) && wanted !== '') this.note(`sandbox "${wanted}" is not recognized; running with workspace-write`)
    const escalationMode = sanitizeEscalation(cfg.escalation)
    if (escalationMode === 'allow' && sandbox === 'danger-full-access' && wanted !== 'danger-full-access') {
      this.note('Elevation approval = auto-approve: the session runs directly with danger-full-access (no per-request approval)')
    }
    // worktree 隔离时，提交要写主仓的 .git（在 worktree 之外），workspace-write 会直接拒绝并弹审批；
    // 无人值守的会话就卡死等审批（2026-11-16 实测：approval/asked 后再无动作）。
    // 所以 worktree 模式一律提权到 danger-full-access，并在卡上留一句解释。
    if (escalateForWorktree === true && sandbox !== 'danger-full-access') {
      sandbox = 'danger-full-access'
      this.note('Worktree isolation needs to write the main repo .git to commit; raising the sandbox to danger-full-access')
    }
    try {
      ctx.permissionPresets.set(agent.session, sandbox)
    } catch (error) {
      this.note(`permission preset ${sandbox} failed: ${error?.message ?? error}`)
    }
    /* 审批策略显式设成 ask：有的部署把 workspace-write 这一档的 approval 配成 never，
       那样提权请求根本到不了平台手上（只能被静默拒绝），「自动批准」也就是摆设。
       danger-full-access 本来就不问人，跳过。真正怎么答由 index.js 的 approval/request 决定。 */
    if (sandbox !== 'danger-full-access') {
      try {
        this.ctx.get?.('approval')?.setPolicy?.(agent, 'ask')
      } catch (error) {
        this.note(`approval policy ask failed: ${error?.message ?? error}`)
      }
    }
    const sessionTitle = task === undefined
      ? (String(title ?? '') !== '' ? String(title) : `[${expert.name}] Session`)
      : `[${expert.name}] ${task.title}`
    try {
      await ctx.sessionController.rename({ sessionId, title: sessionTitle.slice(0, 120) })
    } catch (error) {
      this.note(`rename failed: ${error?.message ?? error}`)
    }
    return agent
  }

  /**
   * 把一个刚建好的会话挂进它所属的工作区名单。
   *
   * 宿主的归组规则：`workspaceRegistry` 只在**首次初始化**时按会话头的 canonical cwd
   * 做一次性 bootstrap；之后 `sessionIds` 是显式名单，只有 `attachSession()` 会往里加。
   * 所以「会话跑在项目目录里」不自动等于「它显示在项目工作区下」—— 少了这一步，
   * 派单会话会一直留在侧栏「未分组」里，人从侧栏看不出这张卡在改哪个仓库。
   *
   * 刚 create 出来的会话，头部可能还没落进持久化快照（attach 会读它校验 cwd），
   * 所以给几次重试；仍然失败只记一行日志，不影响派单本身。
   */
  /** 条件已满足的阻塞：清标记并写一条「系统自动解除」历史。返回是否解除了。 */
  async clearSatisfiedBlock(task) {
    const state = this.store.snapshot()
    if (!shouldAutoUnblock(task, state.tasks)) return false
    const note = autoUnblockNote(task)
    await this.store.mutate(current => {
      const found = current.tasks.find(item => item.id === task.id)
      if (found === undefined || found.blocked === null || found.blocked === undefined) return
      found.blocked = null
      found.blockedReason = ''
      found.updatedAt = Date.now()
      found.history = [...(found.history ?? []), { at: found.updatedAt, by: 'System', status: found.status, note }].slice(-100)
    })
    this.note(`Automatically unblocked: ${task.id} (${note})`)
    return true
  }

  /** 把会话从其它工作区的名单里摘掉（只留它真正归的那个）。宿主启动校验靠这条不重复。 */
  async detachFromOtherWorkspaces(keepId, sessionId) {
    const registry = this.ctx?.workspaceRegistry
    if (typeof registry?.list !== 'function') return
    let entities = []
    try { entities = registry.list() } catch (error) { this.note(`workspace list: ${error?.message ?? error}`); return }
    for (const entity of entities) {
      if (String(entity?.id ?? '') === String(keepId)) continue
      if (typeof entity.detachSession !== 'function') continue
      if (!(entity.sessionIds ?? []).some(id => String(id) === String(sessionId))) continue
      try {
        await entity.detachSession(sessionId)
        this.note(`Session ${sessionId} detached from workspace ${entity.title ?? entity.id} (a session can belong to only one workspace)`)
      } catch (error) {
        this.note(`Failed to detach the session from the old workspace: ${error?.message ?? error}`)
      }
    }
  }

  async joinWorkspace({ workspace, dir, sessionId }) {
    const registry = this.ctx?.workspaceRegistry
    let target = workspace
    if (target === undefined && typeof registry?.resolveByPath === 'function') {
      try { target = await registry.resolveByPath(dir) } catch (error) { this.note(`workspace lookup: ${error?.message ?? error}`) }
    }
    if (target === undefined || typeof target.attachSession !== 'function') return false
    /* 同一个会话只能属于一个工作区：宿主启动时会校验，一个 id 出现在两个工作区里会让
       workspaceRegistry 起不来（/studio-api 全挂，2026-11-26 .218 两次实测）。会话按
       创建时的 cwd 归组，卡后来换了派单目录再 attach 就会重复登记 —— 先摘旧的再挂新的。 */
    await this.detachFromOtherWorkspaces(target.id, sessionId)
    let last
    for (const wait of WORKSPACE_ATTACH_DELAYS) {
      if (wait > 0) await sleep(wait)
      try {
        await target.attachSession(sessionId)
        return true
      } catch (error) { last = error }
    }
    this.note(`The session could not be attached to a workspace (the sidebar will show it as "Ungrouped"): ${last?.message ?? last}`)
    return false
  }

  /**
   * 开机自愈：把「cwd 就在某个已注册工作区里、却不在它的名单上」的老会话补挂进去。
   *
   * 以前只 `workspaceRegistry.create()` 了目录、没 attach，于是那些派单会话虽然跑在
   * 正确的目录里，却一直停在「未分组」。只动 `studio-` 开头的会话：别人的会话不归我们管。
   * @returns 实际补挂的数量（0 表示没有要修的）。
   */
  async healWorkspaceMembership() {
    const registry = this.ctx?.workspaceRegistry
    const persistence = this.ctx?.get?.('sessionPersistence')
    if (typeof registry?.list !== 'function' || typeof persistence?.list !== 'function') return 0
    const entities = new Map()
    const workspaces = []
    try {
      for (const entity of registry.list()) {
        entities.set(String(entity.id), entity)
        workspaces.push({ id: entity.id, path: entity.path, sessionIds: entity.sessionIds })
      }
    } catch (error) {
      this.note(`Failed to read the workspace list: ${error?.message ?? error}`)
      return 0
    }
    let sessions = []
    try {
      sessions = (await persistence.list())
        .map(snapshot => snapshot?.header)
        .filter(header => header !== undefined && String(header.id ?? '').startsWith('studio-'))
        .map(header => ({ id: String(header.id), cwd: String(header.cwd ?? '') }))
    } catch (error) {
      this.note(`Failed to read the session header: ${error?.message ?? error}`)
      return 0
    }
    const plan = workspaceAttachPlan({ sessions, workspaces })
    let attached = 0
    for (const item of plan) {
      const entity = entities.get(item.workspaceId)
      if (entity === undefined) continue
      try {
        await this.detachFromOtherWorkspaces(entity.id, item.sessionId)
        await entity.attachSession(item.sessionId)
        attached += 1
      } catch (error) {
        this.note(`Failed to attach ${item.sessionId}: ${error?.message ?? error}`)
      }
    }
    if (attached > 0) this.note(`Attached ${attached} old dispatch session(s) to workspaces (they were previously under "Ungrouped")`)
    return attached
  }

  /**
   * Resolve the role's agent preset and return the composition the factory
   * needs: the preset id for the session header, plus a setup callback that
   * mounts its tools and persona into the new agent's scope.
   */
  async composeSession(expert, cfg) {
    const presets = this.ctx.get?.('agentPresets')
    if (presets === undefined) return undefined
    const wanted = String(expert.preset ?? '').trim() || cfg.agentPreset || 'standard'
    try {
      const resolved = await presets.resolve(wanted)
      return {
        agentPreset: resolved.id,
        setup: async scope => { await presets.mount(scope, resolved.id) },
      }
    } catch (error) {
      this.note(`preset "${wanted}" unavailable: ${error?.message ?? error}`)
      return undefined
    }
  }

  /**
   * Model for one expert: its own setting ("provider/model" or a bare model id,
   * in which case the host default provider is borrowed), else the fallback.
   * 专家的 model 是唯一来源——旧的「角色模板」兜底已删（键是 expert.id，自定义
   * 专家永远命不中，等于死代码）。
   */
  modelFor(expert) {
    const current = this.ctx.agentDefaultModel?.currentSelection?.()
    const configured = String(expert?.model ?? '').trim()
    if (typeof configured === 'string' && configured.trim() !== '') {
      const spec = configured.trim()
      const slash = spec.indexOf('/')
      const provider = slash > 0 ? spec.slice(0, slash) : current?.provider
      const model = slash > 0 ? spec.slice(slash + 1) : spec
      if (provider !== undefined && provider !== '') {
        return { provider, model, ...(current?.reasoningEffort ? { reasoningEffort: current.reasoningEffort } : {}) }
      }
    }
    // 最后兜底不用宿主默认模型：宿主默认可能是当前不可用的型号（deepseek-v4-pro 在
    // distributor 上没有通道，整轮 turn/end 直接 503，表现为「派了但没讨论」）。
    return {
      provider: String(current?.provider ?? 'deepseek-official'),
      model: FALLBACK_AGENT_MODEL,
      ...(current?.reasoningEffort ? { reasoningEffort: current.reasoningEffort } : {}),
    }
  }

  /** Diagnostics: which card sessions are live and what the driver thinks. */
  async probePrompt() {
    const live = (this.ctx.agents.list?.() ?? []).map(agent => ({
      id: agent.id,
      status: agent.status,
    }))
    return { live, running: [...this.running.keys()] }
  }

  /**
   * Deliver the work order. `inject` stages framing without waking the driver,
   * `followup` queues the user turn and wakes it — both must carry a serializable
   * source listed in MessageSourceMap (`user` is the one every build has).
   */
  async deliver(agent, sessionId, text) {
    const stamp = Date.now()
    /* 开新一轮前先过上下文闸门：resume 回来的老会话可能一进来就已经 90%+。 */
    await compactTight(dispatcherDeps(this), agent, undefined).catch(() => {})
    agent.inject({
      id: `studio:${sessionId}:${stamp}:frame`,
      role: 'user',
      content: [{ type: 'text', text: '[Requirements & Tasks Workspace · Dispatch] Below is the work instruction sent from the board. When finished you must call studio_task_comment to record the conclusion, and call studio_task_update to advance the card to the next column.' }],
      source: { kind: 'user' },
    })
    agent.followup({
      id: `studio:${sessionId}:${stamp}:body`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    })
    this.deliveryVia = 'followup'
    return 'followup'
  }
}

/**
 * 无卡会话的提示词（issue #148）：对话模式，不是工位派单。
 * 与 buildExpertPrompt 的分工：那边是「接手一张卡、干完推进列」，这边是「和人聊清楚再决定建不建卡」。
 */
export function buildChatPrompt({ expert, team, topic, instruction, config }) {
  const members = team === undefined
    ? ''
    : (team.members ?? [])
      .map(id => (config?.experts ?? []).find(entry => entry.id === id))
      .filter(Boolean)
      .map(entry => `- @${entry.name}: ${entry.description || ROLE_BRIEF[entry.role] || 'collaborate according to the division of work'}`)
      .join('\n')
  return [
    `You are "${expert.name}", an expert in the Requirements & Tasks Workspace. You are now talking with a human, not picking up a work order.`,
    expert.description ? `\nYour role: ${expert.description}` : '',
    expert.domain ? `\nBusiness domain: ${expert.domain} (base your judgments and trade-offs on this domain's norms and risk appetite)` : '',
    (expert.skills ?? []).length > 0 ? `\nSkills you can use: ${(expert.skills ?? []).join(', ')} (load them with the skill tool when needed)` : '',
    team !== undefined ? `\nYou are in the team "${team.name}" and you answer first this time (you are the team lead). Team members:\n${members}\nWhen a member should take over, write "@name + what you want them to do" in your reply, and the human decides whether to pass it on.` : '',
    '',
    'Ground rules for this session:',
    '1) This is a discussion, not the start of work: do not change code, do not create cards, and do not write comments on the board unless the human explicitly asks you to.',
    '2) Give trade-offs and risks first, then recommendations; if you are unsure, say so and state who should decide (who signs off, and by when).',
    '3) When you need facts (existing implementation, past cards, documents), read them yourself; do not conclude from impressions.',
    '4) When the discussion is ready to land, give the human a block they can copy directly as a requirement/card description: title + one-sentence background + acceptance points (verifiable); the human decides whether to create it.',
    '',
    `Topic: ${topic}`,
    String(instruction ?? '') !== '' ? `\nAdditional notes: ${instruction}` : '',
  ].join('\n')
}

/** The work order one expert (or a whole team) receives. */
export function buildExpertPrompt(task, expert, column, config, team, instruction, requirement, state, teamMemory = []) {
  const recent = (task.comments ?? []).slice(-6).map(entry => `- [${entry.author}] ${entry.body}`).join('\n')
  const members = team === undefined
    ? ''
    : (team.members ?? [])
      .map(id => (config.experts ?? []).find(entry => entry.id === id))
      .filter(Boolean)
      .map(entry => `- @${entry.name}: ${entry.description || ROLE_BRIEF[entry.id] || 'collaborate according to the division of work'}`)
      .join('\n')
  return [
    `You are "${expert.name}", an expert in the Requirements & Tasks Workspace. You are now taking over a card on the work board.`,
    expert.description ? `\nYour role: ${expert.description}` : '',
    expert.domain ? `\nBusiness domain: ${expert.domain} (base your judgments and trade-offs on this domain's norms and risk appetite)` : '',
    (expert.skills ?? []).length > 0 ? (() => {
      /* 技能注入按「这个项目用得上吗」过滤：
         - 停用的技能不注入（它也没落成 SKILL.md，注入只会让 agent 去加载一个不存在的东西）；
         - 声明了 projects 的技能只在这些项目里注入，其余情况给一句「这个项目用不上」，避免救命技能被静默吞掉。
         注入还没就绪时必须容忍没有技能库（以前写成裸 activeSkills，一派单就 ReferenceError）。 */
      const library = host.getActiveSkills?.()
      const projectId = String(task.project ?? '').trim()
      const usable = []
      const skipped = []
      for (const name of expert.skills ?? []) {
        const known = library?.get?.(name)
        if (known === undefined) {
          usable.push(name)
          continue
        }
        if (known.enabled === false) {
          skipped.push(`${name} (disabled)`)
          continue
        }
        const scope = Array.isArray(known.projects) ? known.projects : []
        if (scope.length > 0 && !scope.includes(projectId)) {
          skipped.push(`${name} (only for ${scope.join(' / ')})`)
          continue
        }
        usable.push(`${name} (${known.description})`)
      }
      if (usable.length === 0) return skipped.length === 0 ? '' : `\nSkills not applicable to this project: ${skipped.join(', ')}`
      const tail = skipped.length === 0 ? '' : `\nSkills not applicable to this project: ${skipped.join(', ')}`
      return `\nSkills you can use: ${usable.join(', ')}. When needed, call the skill tool to load the relevant skill, then follow its instructions.${tail}`
    })() : '',
    team !== undefined ? `\nYou are collaborating in the team "${team.name}". Team members:\n${members}` : '',
    /* 图里「选中交互稿与 PRD 交给研发」那根箭头：定案的那一稿要真的进派单提示词，
       否则研发只能照自己的理解做，设计评审就白评了。 */
    (() => {
      const design = task.design ?? null
      if (design === null) return ''
      const drafts = Array.isArray(design.drafts) ? design.drafts : []
      const picked = drafts.find(item => item.id === design.chosenId)
      if (picked !== undefined) {
        const others = drafts.length - 1
        return `\nFinal design (implement according to this draft; do not redesign it by your own interpretation): ${picked.name}${picked.link === '' ? '' : ` ${picked.link}`}${picked.note === '' ? '' : ` (${picked.note})`}${others > 0 ? `; ${others} other draft(s) not adopted` : ''}`
      }
      if (design.link !== '') return `\nDesign draft: ${design.link} (not finalized yet; confirm which draft it is before implementing)`
      if (drafts.length > 0) return `\nThe design has ${drafts.length} draft(s) but none is finalized: confirm which draft to use before starting`
      return ''
    })(),
    teamMemoryBlock(teamMemory),
    '',
    `Card ID: ${task.id}${task.code ? ` (${task.code})` : ''}`,
    `Title: ${task.title}`,
    (() => {
      if (requirement === undefined) return ''
      const links = requirement.links ?? {}
      const extra = [links.prd ? `PRD ${links.prd}` : '', links.proto ? `Prototype ${links.proto}` : '', links.acceptance ? `Acceptance criteria ${links.acceptance}` : ''].filter(Boolean).join('; ')
      return `Requirement: ${requirement.code || requirement.id} | ${requirement.title}${extra ? ` (${extra})` : ''}`
    })(),
    /* 功能点的验收条件必须进提示词：以前任何角色都看不到「要验什么」，只能自己从标题猜。
       测试尤其需要逐条对：验收条件才是「测全面」的锚点，不是用例数量。 */
    (() => {
      if (requirement === undefined) return ''
      const points = Array.isArray(requirement.points) ? requirement.points : []
      if (points.length === 0) return ''
      const shown = points.slice(0, 8)
      const lines = shown.map(point => {
        const acceptance = (Array.isArray(point.acceptance) ? point.acceptance : [])
          .filter(item => String(item.text ?? '').trim() !== '')
          .slice(0, 4)
        const head = `- ${point.id} ${point.title}`
        if (acceptance.length === 0) return `${head} (no acceptance criteria written yet)`
        return `${head}\n${acceptance.map(item => `  · ${item.id} ${String(item.text).slice(0, 120)}`).join('\n')}`
      })
      const more = points.length > shown.length ? `\n(${points.length - shown.length} more feature point(s) not listed; use studio_requirement_get to see them all)` : ''
      return `\nFeature points and acceptance criteria of the requirement (work and acceptance both check against these item by item; do not invent your own standard):\n${lines.join('\n')}${more}`
    })(),
    `Current column: ${column.label}`,
    `Priority: ${task.priority}`,
    task.project ? `Project: ${(config.projects ?? []).find(entry => entry.id === task.project)?.name ?? task.project}${task.iteration ? ` · Iteration ${(config.projects ?? []).find(entry => entry.id === task.project)?.iterations?.find(iter => iter.id === task.iteration)?.name ?? task.iteration}` : ''}` : '',
    task.dueAt > 0 ? `Due: ${new Date(task.dueAt).toISOString().slice(0, 10)}` : '',
    (() => {
      const service = host.serviceOf(config, task)
      if (service === undefined) return ''
      const hasWorktree = task.worktree !== null && task.worktree !== undefined
      if (hasWorktree) return `Service: ${service.name} (see the worktree below; do not edit in the service's main directory)`
      const base = String(service.baseBranch ?? '').trim() || 'main'
      return `Service: ${service.name}${service.repoPath ? ` (local code directory ${service.repoPath}, base branch ${base})` : ' (this service has no local code directory configured yet)'}`
    })(),
    (() => {
      const service = host.serviceOf(config, task)
      const project = host.workProjectOf(config, task)
      if (service === undefined || project === undefined) return ''
      const names = (service.dependsOn ?? [])
        .map(id => (project.services ?? []).find(one => one.id === id)?.name)
        .filter(name => name !== undefined)
      if (names.length === 0) return ''
      return `This service depends on: ${names.join(', ')} (changes to those services land first; if this card must change an interface they depend on, state the compatibility plan in a comment first and do not change the protocol directly)`
    })(),
    (() => {
      const conflict = host.serviceConflicts(state ?? { config, tasks: [task] }, task)
      if (conflict === undefined) return ''
      return `Parallel work on the same service: ${conflict.count} other card(s) on this service are being changed (${conflict.tasks.map(item => item.code).join(', ')}). Change only the scope of this card; before touching shared files, look at the other branches and, if needed, say so in a comment so you do not overwrite others' changes.`
    })(),
    task.owner ? `Business owner: ${task.owner}` : '',
    task.expert ? `Expert registered on the card: ${task.expert} (informational only; the dispatch target this time is the person resolved as the owner of this column, see the beginning)` : '',
    (task.checklist ?? []).length > 0
      ? `\nChecklist for this card (tick each item as you finish it; do not tick unfinished items):\n${(task.checklist ?? []).map(item => `${item.done ? '☑' : '☐'} ${item.id} ${item.text}${item.note ? ` (${item.note})` : ''}`).join('\n')}`
      : '',
    (task.artifacts ?? []).length > 0
      ? `\nRegistered deliverables:\n${(task.artifacts ?? []).map(item => `- [${item.kind}] ${item.title}${item.ref ? ` → ${item.ref}` : ''} (${item.status})`).join('\n')}`
      : '',
    (task.cases ?? []).length > 0
      ? `\nRegistered test cases:\n${(task.cases ?? []).map(item => `- ${item.result === 'pass' ? '✅' : item.result === 'fail' ? '❌' : item.result === 'skip' ? '⏭️' : '⬜'} ${item.id} ${item.title}${item.expected ? ` (expected: ${item.expected})` : ''}${item.note ? ` — ${item.note}` : ''}`).join('\n')}`
      : '',
    /* 卡上有「跑不了」的用例时，不看列：谁接手谁负责补断言。
       以前只有测试列的提示词提这件事，于是别的列推进卡片时把 41 条空壳一路带到了待验收。 */
    (() => {
      /* 判「跑不了」要认四种执行方式：以前漏了 browser，浏览器用例被当成空壳，
         提示词反复让专家去补一条已经能跑的用例。 */
      const bare = (task.cases ?? []).filter(item => item.http == null && item.shell == null && item.db == null && item.browser == null)
      if (bare.length === 0) return ''
      const names = bare.slice(0, 5).map(item => item.title).join(', ')
      return `\n${bare.length} test case(s) on this card have no executable assertion (they cannot run and do not count toward coverage): ${names}${bare.length > 5 ? ', …' : ''}.
They cannot pass by being "marked as passed". When you have the matching verification conditions, use studio_task_add_cases to add the assertions (API: method + path + expectStatus; shell: command + expectExit; database: db; browser: browser; you may set tier=unit / integration / e2e); the tool trial-runs one case on the spot and returns the result to you; if you truly cannot add them, say why in a comment; do not leave empty shells.`
    })(),
    (task.gitlabMR?.iid ?? 0) > 0 ? `\nLinked MR: !${task.gitlabMR.iid} ${task.gitlabMR.title} (${task.gitlabMR.state})${task.gitlabMR.url ? ` ${task.gitlabMR.url}` : ''}` : '',
    task.coding !== null && task.coding !== undefined && codingSummary(task.coding) !== ''
      ? `\nAI Coding run record for this step: ${codingSummary(task.coding)}${task.coding.branch ? ` (branch ${task.coding.branch})` : ''}${task.coding.review.status === 'changes_requested' && task.coding.review.note ? `\nReview comments: ${task.coding.review.note}` : ''}`
      : '',
    task.reqBaseline ? `\nThis card was opened against requirement baseline ${task.reqBaseline.version} (${task.reqBaseline.title}); your changes must target this version.` : '',
    task.worktree !== null && task.worktree !== undefined
      ? `\nYour working directory is this card's dedicated git worktree: ${task.worktree.path}${task.worktree.serviceName ? ` (service: ${task.worktree.serviceName})` : ''}\nBranch ${task.worktree.branch} (base ${task.worktree.base}), repository ${task.worktree.repo}. Change code only in this directory and commit to this branch; do not touch anyone else's worktree or the main branch.`
      : '',
    /* 四棒共用的协作约定：先读上游交接、逐条回应未决、给下一棒三句话、要谁配合就 @谁。
       放在需求口径之后、角色手册之前：先知道「和谁协作」，再看「自己这一棒做什么」。 */
    COLLABORATION_BRIEF,
    /* 角色手册按卡当前所在的列注入（产品/架构/研发/评审各一份，测试在下面单独生成），
       里面带当前事实：功能点缺不缺验收、设计定没定案、执行记录与项目检查跑没跑。 */
    rolePlaybookFor(column.id, task, requirement),
    /* 澄清 / 方案阶段先查历史：重复造轮子是这个阶段最贵的浪费，而且事后没人看得出查没查过。
       命中要贴回卡上，没命中也要留一句——否则「跳过」和「查了没找到」长得一模一样（REQ-2026-001 / p3）。 */
    column.id === 'clarify' || column.id === 'design'
      ? `\nThis is the clarification/design stage: **check the history first, then start writing**.
Use the knowledge-base retrieval tools available in the session (registered locally as weknora_search / weknora_ask) to search the core business terms of this requirement: look up "how the last similar problem was decided"; do not search by the requirement title.
- Hit: in a comment, state what you searched, which requirement was hit (REQ code / document name / section), whether you will reuse or overturn it, and why;
- No hit: still write one sentence, "Searched, no hit"; do not skip silently;
- Retrieval tool error: paste the original error text; do not report "query failed" as "no hit";
- No retrieval tool in the session: state "This session has no knowledge-base retrieval tool"; do not claim to have searched.
This comment is part of this stage's deliverables: without it, clarification/design is not done.`
      : '',
    task.requirement ? `\nRequirement description:\n${task.requirement}` : '',
    column.id === 'test'
      ? (() => {
          const summary = testPlanSummary(task.cases ?? [], task.testPlan)
          const gaps = summary.gaps
          return [
            '\nThis is the testing stage: the goal is to **verify this card thoroughly**, not to turn test cases green. Work along the three lines; do not skip any line that can be verified.',
            '',
            'Step one is to align the acceptance baseline: the requirement feature points and acceptance criteria listed above, this card\'s checklist, and the changed files in the developer\'s run record. List "what changed → which acceptance criterion → which test line verifies it" as a small table in a comment, then start writing test cases.',
            '',
            'How to implement each of the three lines (register all with studio_task_add_cases; you may set tier explicitly, otherwise it is inferred from the assertions):',
            '· Unit tests (tier=unit): for the functions and branches added/modified in this change, first run the repository\'s existing unit tests, then add boundary values, error branches, and empty input. Write them as shell cases {title, command, tier:"unit", expectExit:0, expectContains?, cwd} (an admin must enable allowShell first), with cwd pointing to this card\'s worktree; write the command to match the repository (node --test tests/x.test.mjs / npm test / pnpm vitest run / pytest -q / go test ./... etc.). Get one passing before registering in bulk.',
            '· Integration tests (tier=integration): APIs, database, and contracts between services. For multi-step API cases use steps: [{method,url,expectStatus,expectContains,extract}] (for example log in to get a token → call the business API → fetch details with the returned id); assert on the business code, not only the status code. For database assertions use {db:{file, sql, expectColumn, expectValue}} (allowDb must be enabled first).',
            '· End-to-end tests (tier=e2e): open a real browser and walk the main flow and key failure paths from the user entry point: {browser:{url, expectText, expectSelector, steps:[{click},{fill,text},{waitFor}]}} (allowBrowser must be enabled first). For cards with no frontend change, state in the test plan that this line does not apply and give the reason.',
            '',
            'Hard requirements:',
            '1. Every case must be runnable: studio_task_add_cases trial-runs the first one on the spot; if it cannot run, fix the assertion/address and call again; do not write "cases" that have only a title and no assertion (that is a to-do, not a case). When the card already has an empty shell with the same name, the tool **upgrades it in place** to an executable case (no duplicate is added); just add the assertions and call again. For cases that truly cannot run (manual operation, connecting a device, checking a third-party system), register them with studio_task_case as descriptive cases, run them yourself, then fill in the result and state the evidence.',
            '2. Use studio_test_run to have the platform really run them (send requests, compare status codes and response bodies, write back results, keep run records). **As soon as a case is judged fail, the platform automatically opens a bug card (linked to the same requirement, with this card as the parent task); do not create one by hand and do not create duplicates**.',
            '3. Three-line exit: each of the three lines must either have executable cases with results, or have "not applicable + reason" stated via studio_task_test_plan (for example this change only touches backend APIs and has no frontend change → e2e does not apply). The exit gate is judged on this; a missing line is blocked.',
            '4. Register a test report (studio_task_artifact, kind=report): per line the number of cases / passed / failed / not run, the actual results and reproduction paths of failures, and remaining risks.',
            '5. All passed → advance to "Awaiting Acceptance"; any case failed → @ the developer and send it back to "In Development".',
            '',
            `Current test progress of this card: ${planLine(summary)}.`,
            gaps.length === 0
              ? 'All three lines already have executable cases.'
              : `Gaps: ${gaps.map(gap => `${gap.label} (${gap.why})`).join(', ')} — add runnable cases, or state not applicable + reason via studio_task_test_plan.`,
            task.bugSource == null ? '' : `\nThis card comes from bug ${task.bugSource.code || task.bugSource.taskId} (case "${task.bugSource.caseTitle}"). The fix has entered "In Test", and the platform reset the source case to pending: re-run this one case, and once it passes advance this card to "Awaiting Acceptance" and close the bug.`,
          ].join('\n')
        })()
      : '',
    task.type === 'bug'
      ? `\nThis is a bug card (severity ${String(task.severity || 'p2').toUpperCase()}), not a new requirement, and it is handled differently:
- Reproduce first: state the trigger conditions, environment, actual result, and expected result; if you cannot reproduce it, say what information is missing.
- Then locate the root cause: point out which layer / module / change caused it, and paste anything git log or git blame can back up.
- Keep the fix minimal and change only code related to the bug; list the changed files, impact scope, and regression points in a comment.
- When fixed, advance to "In Test" and give the reproduction steps and regression checklist to QA.`
      : '',
    task.gitlabIssue ? `\nGitLab Issue: ${task.gitlabIssue}` : '',
    task.blockedReason ? `\nPrevious blocked reason: ${task.blockedReason}` : '',
    /* 交接契约放在最近评论之前：评论是流水，决策/未决/风险才是下一棒先要看的结论面。 */
    handoffBlock(task.handoff),
    recent ? `\nRecent comments:\n${recent}` : '',
    instruction ? `\nSomeone just @-mentioned you on the board:\n${instruction}` : '',
    '',
    /* 空提示词时退内置职责：按**角色位**取，不是按 expert.id —— 自建专家的 id 是
       slug/hash，以前永远查不到，只会拿到一句「按卡上的要求推进工作」。 */
    expert.prompt ? `Work requirements (from the admin configuration):\n${expert.prompt}` : `Your responsibility: ${ROLE_BRIEF[expert.role] ?? ROLE_BRIEF[expert.id] ?? 'advance the work as the card requires.'}`,
    '',
    'How to work:',
    `1. First read the full content of this card with studio_task_get (id=${task.id}).`,
    '2. When you need to change code, work inside the working directory, in small, verifiable steps.',
    '3. After each step, leave evidence with studio_task_comment: conclusion, changed files, commands run and their results. Before handing off to the next step, use the handoff of studio_task_update to state decisions / assumptions / open questions / risks / impact scope, so the next step does not have to guess from the comments.',
    `   When calling, always set author to your own name "${expert.name}"; the board uses it to display human and AI messages separately.`,
    '4. Register what you produce: for documents/MRs/test cases/reports, record one with studio_task_artifact (kind + title + ref + content body); the system writes the body as a Markdown document under the "Requirement folder" of Feishu Drive; also put the key points in the artifacts field of studio_task_update.',
    '5. Tick checklist items one at a time with studio_task_check (with evidence); this step is only really done when the whole checklist is ticked.',
    `6. When finished, use studio_task_update to advance the status to the next column (the current column is "${column.label}"); if you really cannot advance, call studio_task_block and state clearly where it is stuck; do not force it.`,
    team !== undefined
      ? '7. When you need other experts in the team to cooperate, write @TheirName in a comment and state what you want them to do; the board will dispatch the work to them.'
      : '7. Handle only this one card; do not change other cards in passing; stop when done and do not spin idly.',
  ].filter(line => line !== '').join('\n')
}

