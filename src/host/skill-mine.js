// 技能沉淀：把一张已经做完的卡上的「真实证据」压成一条可复用的 SKILL.md 草稿。
//
// 为什么不用模型写：仓库里唯一的模型入口是 ctx.agents.create（没有一次性问答 API），
// 而且「让模型总结一张卡」正好是它最会编的地方——总结出来的步骤没人能核对。
// 所以这里只做**可核对**的事：把卡上已经发生过的验收锚点、验证命令、失败、评审意见、
// 改动面原样搬到技能正文里。没有证据的段落直接不写，不补 TODO、不猜步骤。
//
// 产物默认 enabled=false（草稿）：沉淀不等于启用，人看过再启用——启用后专家派单才会注入它。
import { isSkillName, slugifySkill } from './skill-shape.js'

const MAX_LIST = 8

/** 卡片短号：DEV-001 / BUG-002 → dev-001。给技能名一个稳定的兜底。 */
function cardSlug(task) {
  const code = String(task?.code ?? '').trim()
  if (code === '') return 'card'
  return code.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** 技能名：优先用调用方给的名字；否则用卡号（标题多是中文，做不出合法 kebab）。 */
export function mineSkillName(task, wanted) {
  const trimmed = String(wanted ?? '').trim().toLowerCase()
  if (isSkillName(trimmed)) return trimmed
  return slugifySkill(`from-${cardSlug(task)}`)
}

/** 一个能跑的用例 → 一行「怎么验」。接口用例写请求，shell 用例写命令。 */
function verificationLine(item) {
  const title = String(item?.title ?? '').trim() || '(untitled test case)'
  const http = item?.http ?? null
  const shell = item?.shell ?? null
  if (http !== null && typeof http === 'object' && String(http.url ?? '').trim() !== '') {
    const status = Number(http.expectStatus) || 0
    const contains = String(http.expectContains ?? '').trim()
    return `${String(http.method ?? 'GET').toUpperCase()} ${http.url}${status > 0 ? ` → ${status}` : ''}${contains === '' ? '' : `, response contains "${contains}"`} (${title})`
  }
  if (shell !== null && typeof shell === 'object' && String(shell.command ?? '').trim() !== '') {
    const exit = Number(shell.expectExit) || 0
    const contains = String(shell.expectContains ?? '').trim()
    return `\`${shell.command}\` → exit code ${exit}${contains === '' ? '' : `, output contains "${contains}"`} (${title})`
  }
  return null
}

/** 这张卡上真实发生过的坑：阻塞、失败用例、评审要求修改、Agent 失败重试。 */
function pitfalls(task) {
  const out = []
  if (task?.blocked !== null && task?.blocked !== undefined) {
    const reason = String(task.blocked.reason ?? '').trim()
    if (reason !== '') out.push(`Card was blocked${task.blocked.by ? ` (${task.blocked.by})` : ''}: ${reason}`)
  }
  for (const item of (task?.cases ?? []).filter(entry => entry.result === 'fail').slice(0, MAX_LIST)) {
    const note = String(item.note ?? '').trim()
    out.push(`Test case "${String(item.title ?? '').trim()}" failed${note === '' ? '' : `: ${note.slice(0, 200)}`}`)
  }
  const reviewNote = String(task?.coding?.review?.note ?? '').trim()
  if (String(task?.coding?.review?.status ?? '') === 'changes_requested' && reviewNote !== '') {
    out.push(`Code review requested changes: ${reviewNote.slice(0, 300)}`)
  }
  if (Number(task?.agentFailures) > 0) out.push(`This agent failed midway ${Number(task.agentFailures)} time(s) (check which step it got stuck on before retrying)`)
  const verified = task?.coding?.verified ?? null
  if (verified !== null && verified !== undefined && verified.ok !== true) {
    const bits = []
    if (verified.branchOk !== true) bits.push(`branch mismatch (recorded ${verified.declaredBranch || '?'} / actual ${verified.branch || '?'})`)
    if ((verified.missingCommits ?? []).length > 0) bits.push(`${verified.missingCommits.length} self-reported commits are not on the branch`)
    if ((verified.missingFiles ?? []).length > 0) bits.push(`${verified.missingFiles.length} self-reported files have no actual changes`)
    if (bits.length > 0) out.push(`Run record does not match the code: ${bits.join('; ')}`)
  }
  const quality = task?.quality ?? null
  if (quality !== null && quality.ok !== true) {
    out.push(`Project check failed: \`${String(quality.cmd ?? '')}\` (${quality.timedOut === true ? 'timed out' : `exit code ${String(quality.exitCode)}`})`)
  }
  return out
}

/**
 * 从一张卡挖出一条技能草稿。
 *
 * @returns {{ok: true, skill: object, evidence: object} | {ok: false, reason: string}}
 */
export function mineSkillFromCard(state, task, { name, projects } = {}) {
  if (task === undefined || task === null) return { ok: false, reason: 'Card not found' }
  const requirement = (state?.requirements ?? []).find(item => item.id === String(task.requirementId ?? ''))
  /* 项目可能只写在需求上（拆卡时项目字段常常是空的）：范围要跟着需求走，
     否则一条只属于某个项目的做法会被当成全局技能，注入到所有项目里。 */
  const projectId = String(task.project ?? '').trim() || String(requirement?.project ?? '').trim()
  const project = (state?.config?.projects ?? []).find(item => item.id === projectId)
  const service = (project?.services ?? []).find(item => item.id === String(task.service ?? ''))
  const cases = Array.isArray(task.cases) ? task.cases : []
  const verifications = cases.map(verificationLine).filter(line => line !== null).slice(0, 12)
  const anchors = []
  for (const point of requirement?.points ?? []) {
    for (const item of point.acceptance ?? []) {
      const text = String(item?.text ?? '').trim()
      if (text !== '') anchors.push(`${point.title}: ${text}`)
    }
  }
  const hits = pitfalls(task)
  const files = (task.coding?.files ?? []).map(item => String(item.path ?? '')).filter(path => path !== '').slice(0, 10)

  // 什么证据都没有的卡不许沉淀：那样只会得到一段"看起来很对"的空话。
  const evidence = {
    verifications: verifications.length,
    pitfalls: hits.length,
    anchors: anchors.length,
    files: files.length,
    comments: (task.comments ?? []).length,
  }
  if (verifications.length + hits.length + anchors.length + files.length === 0) {
    return { ok: false, reason: 'This card has no evidence to distill (no acceptance anchors, no runnable test cases, no pitfall records, no changed files) - finish the work first; do not invent a skill from the title' }
  }

  const title = String(task.title ?? '').trim() || String(task.code ?? task.id)
  const whenToUse = [
    project === undefined ? '' : `When making similar changes in project "${project.name || project.id}"${service === undefined ? '' : `, service ${service.name || service.id}`}`,
    requirement === undefined ? '' : ` (this skill comes from requirement "${requirement.title}")`,
  ].filter(Boolean).join('')
  const scope = Array.isArray(projects) && projects.length > 0
    ? projects.map(String).filter(Boolean).slice(0, 6)
    : (projectId === '' ? [] : [projectId])

  const lines = [`# ${title}`, '']
  lines.push('## When to use', whenToUse === '' ? `When making changes like "${title}", or when touching the same module again.` : whenToUse, '')

  if (anchors.length > 0) {
    lines.push('## Acceptance anchors (from the requirement\'s acceptance criteria, not inferred)', '')
    for (const item of anchors.slice(0, 20)) lines.push(`- ${item}`)
    lines.push('')
  }
  if (verifications.length > 0) {
    lines.push('## How to verify (actually run on this card)', '')
    verifications.forEach((line, index) => lines.push(`${index + 1}. ${line}`))
    lines.push('')
  }
  if (hits.length > 0) {
    lines.push('## Pitfalls (all of them really happened on this card)', '')
    for (const item of hits) lines.push(`- ${item}`)
    lines.push('')
  }
  if (files.length > 0) {
    lines.push('## Change scope', '')
    const branch = String(task.coding?.branch ?? '').trim()
    const commits = (task.coding?.commits ?? []).length
    lines.push(`- Branch${branch === '' ? ' (not recorded)' : ` \`${branch}\``}${commits > 0 ? ` · ${commits} commits` : ''}`)
    for (const path of files) lines.push(`- \`${path}\``)
    lines.push('')
  }
  lines.push('## Source', '')
  const refs = [`Card ${String(task.code ?? task.id)}`]
  if (requirement !== undefined) refs.push(`Requirement ${String(requirement.code || requirement.id)}`)
  if (task.gitlabMR?.iid > 0) refs.push(`MR !${task.gitlabMR.iid}`)
  lines.push(`- ${refs.join(' · ')}`)
  lines.push(`- Auto-summarized from the run record of ${String(task.coding?.agent ?? 'the platform')} (${new Date().toISOString().slice(0, 10)}); no inference was hand-polished`)

  const skill = {
    name: mineSkillName(task, name),
    description: `Verification steps and pitfalls for changes like "${title}" (from ${String(task.code ?? task.id)})`.slice(0, 300),
    whenToUse: whenToUse === '' ? `When making changes like "${title}"` : whenToUse.slice(0, 400),
    content: lines.join('\n'),
    tags: [project?.key ?? project?.id ?? 'skill', 'mined'].filter(Boolean).map(tag => String(tag).toLowerCase().slice(0, 30)),
    projects: scope,
    // 草稿：人看过再启用。启用之后才会注入派单提示并落成 SKILL.md。
    enabled: false,
  }
  return { ok: true, skill, evidence }
}
