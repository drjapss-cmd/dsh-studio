// Who a card is dispatched to: role slots, expert pools, @mentions and chat speakers. Pure functions of the config and
// the card; split out of dispatcher.js (re-exported there, so existing imports keep working).

import { ROLE_IDS, normalizeStrategy } from './domain.js'
import { stripQuotedCode } from './mention-note.js'
import { findDomain } from './domains.js'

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
  // Settings -> Domains can name preferred experts for a domain; they come first, then experts whose own domain matches, then generalists.
  const preferred = new Set(findDomain(config.domains, want)?.defaultExperts ?? [])
  const rank = expert => (preferred.has(expert.id) ? 3 : want !== '' && expert.domain === want ? 2 : (expert.domain ?? '') === '' ? 1 : 0)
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
  let resolved = pickFromPool(candidates, raw, task, column, load, domain, findDomain(config.domains, domain)?.defaultExperts ?? [])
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
export function pickFromPool(candidates, raw, task, column, load, domain = '', preferredExperts = []) {
  if (candidates.length === 0) return undefined
  // Experts that Settings -> Domains prefers for this card's domain are picked from first, whatever the pool strategy is.
  const favored = candidates.filter(entry => preferredExperts.includes(entry.expert?.id))
  if (favored.length > 0) candidates = favored
  if (candidates.length === 1) return candidates[0]
  const strategy = normalizeStrategy(raw?.strategy)
  if (strategy === 'lead') {
    const team = candidates.find(entry => entry.kind === 'team')
    return team ?? leastLoaded(candidates, load)
  }
  if (strategy === 'best_match') {
    // 打分按「有效领域」（含从需求继承的那一份），与 columnCandidates 展开候选池的口径一致（issue #155）。
    const scored = candidates.map(entry => ({ entry, score: matchScore(entry, task, column, domain, preferredExperts) }))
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

export function matchScore(entry, task, column, domain = '', preferredExperts = []) {
  const expert = entry.expert
  if (expert === undefined) return 0
  let score = 0
  // domain 是「有效领域」：调用方传了就信它（通常是 taskDomain 的结果，含需求继承），
  // 不传才退回卡自己的 domain（老调用方/tests 兼容）。
  const wanted = String(domain ?? '').trim() || String(task?.domain ?? '').trim()
  if (expert.domain && wanted && expert.domain === wanted) score += 50
  if (preferredExperts.includes(expert.id)) score += 60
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
