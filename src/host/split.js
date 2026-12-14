// 把需求的功能点拆成卡：HTTP 路由与 studio_requirement_split 工具共用这一份。
//
// 为什么要共用：拆卡是「会话里聊完需求 → 开工」的最后一跳，以前只有 HTTP 有，
// agent 要自己拼 curl、记两套参数形状、还要知道服务端口（issue #21）。
//
// 门禁照旧（评审通过 + 澄清答完才让拆），因为那两道门才是这个流程的价值所在。
import { checklistFromAcceptance } from './acceptance.js'
import { addDraftCases } from './executor.js'
import { backendCoverageWarning, discoveryGaps, frontendOnlyWarning, vaguePointsWarning } from './discovery.js'
import { resolveRequirement, requirementRefHint, reviewRequirement } from './reviews.js'
import { partialRefusalMessage } from './execution-policy.js'

export { partialRefusalMessage }

/** A generated proposal refused AS A WHOLE: `refused` lists every card that failed and why, and `created` is always 0. */
export class PartialContentRefusal extends Error {
  constructor(outcome, proposed) {
    super(partialRefusalMessage(outcome.refused ?? [], proposed))
    this.name = 'PartialContentRefusal'
    this.code = 'partial_content_refusal'
    this.refused = outcome.refused ?? []
    this.proposed = proposed
    this.created = 0
  }
}


/** 拆卡前的提示（不拦）：说了有后端却没覆盖、说了没后端却要动接口、功能点太空。 */
export function splitWarnings(requirement) {
  return [backendCoverageWarning(requirement), frontendOnlyWarning(requirement), vaguePointsWarning(requirement)].filter(item => item !== null)
}

/**
 * 把功能点拆成卡。
 *
 * @param store      台账
 * @param input      { id（id 或编号）, pointIds?, status? }
 * @param createTask 建卡函数（路由与工具各自注入宿主实现）
 * @param createMany 可选：一次性、全有或全无地建一批卡（宿主注入）。给了就用它：任何一张被拒，一张也不建。
 */
export async function splitRequirement(store, input, createTask, createMany) {
  const before = store.snapshot()
  const requirement = resolveRequirement(before, input?.id)
  if (requirement === undefined) throw new Error(requirementRefHint(before, input?.id))
  const requested = (Array.isArray(input?.pointIds) ? input.pointIds : []).map(item => String(item))
  const column = String(input?.status ?? 'clarify')

  const approved = (requirement.review ?? null)?.status === 'approved'
  const started = ['active', 'delivered', 'closed'].includes(requirement.status)
  if (!approved && !started) throw new Error('The requirement has not passed review yet; get it reviewed before splitting into cards (studio_requirement_review decision=approve)')
  const gaps = discoveryGaps(requirement)
  if (gaps.length > 0) throw new Error('Finish the clarification questions before splitting into cards: ' + gaps.join('; '))

  const points = (requirement.points ?? []).filter(point => requested.length === 0 || requested.includes(point.id))
  if (points.length === 0) throw new Error('This requirement has no feature points to split: add them first via the points of studio_requirement_save')
  const uncovered = points.filter(point => !before.tasks.some(task => task.requirementId === requirement.id && task.pointId === point.id))
  if (uncovered.length === 0) throw new Error('All of these feature points already have cards')

  /* 产品这一棒的价值在「把需求挖到能验收」：功能点没有可判定的验收条件就不许拆卡。
     没有验收条件的卡，研发只能猜、测试只能编，后面的门禁全是空转。
     确认不适用时可在设置里关 requirementGate.requireAcceptance。 */
  const gate = before.config?.requirementGate ?? {}
  if (gate.requireAcceptance !== false) {
    const bare = uncovered.filter(point => (Array.isArray(point.acceptance) ? point.acceptance : [])
      .every(item => String(item?.text ?? '').trim() === ''))
    if (bare.length > 0) {
      throw new Error('These feature points have no verifiable acceptance criteria yet; add them before splitting into cards: '
        + bare.map(point => `${point.id} ${point.title}`).join(', ')
        + ' (write them via points[].acceptance of studio_requirement_save; if they truly do not apply, turn off requirementGate.requireAcceptance in Settings)')
    }
  }

  const inputFor = (point, index) => {
    const checklist = checklistFromAcceptance(point.acceptance)
    return {
      title: `${point.id} ${point.title}`.slice(0, 200),
      type: 'requirement',
      requirementId: requirement.id,
      pointId: point.id,
      project: requirement.project,
      iteration: requirement.iteration,
      priority: requirement.priority,
      status: column,
      requirement: point.description ?? point.title,
      // 卡的验收清单 = 这个功能点的验收条件；没写才退回按类型的通用模板
      checklist: checklist.length > 0 ? checklist : undefined,
      /* 顺序按功能点序号（order）排；**默认不串依赖**（2026-12-02 用户决定）：
         以前 p2 自动等 p1 完成才派，一条需求拆 10 张卡就只能一个一个跑，
         多出来的并发槽位全空着。真正有先后契约时，由产品/架构在卡上显式写 dependsOn。 */
      order: index,
    }
  }
  const proposals = uncovered.map(inputFor)
  const created = []
  if (typeof createMany === 'function') {
    /* ALL OR NONE (owner decision 2026-12-13): a generated split is proposed as a whole. If any proposed card is refused (PHI, placement, anything), NONE of
       the sibling cards is created and the refusal is explicit, so a requirement is never left half-split with the dirty point silently missing. */
    const outcome = await createMany(store, proposals)
    if (outcome.ok !== true) throw new PartialContentRefusal(outcome, proposals.length)
    created.push(...outcome.created)
  } else {
    for (const proposal of proposals) created.push(await createTask(store, proposal))
  }
  for (const task of created) {
    /* 产品确认（拆卡）就把用例草稿按验收条件铺到卡上：以前要等测试开工才「生成用例」，
       产品觉得方案已经定了、卡上却一条用例都没有（2026-12-01 真机）。 */
    try { await addDraftCases(store, task.id, 'Product') } catch {}
  }
  return { requirement, created, warnings: splitWarnings(requirement) }
}

/**
 * 评审 + 通过后自动拆卡（HTTP 路由与 studio_requirement_review 共用这一份）。
 *
 * 为什么放在这里：用户 2026-12-02 反馈「点了评审通过，卡没建出来，还得再点一次拆卡」。
 * 自动拆卡的门禁与手动拆卡完全一样（评审通过 + 澄清答完 + 有可判定验收条件），
 * 不满足就把原因放进 splitSkipped 原样带回去——不静默失败，也不越权替人跳过门禁。
 *
 * @returns {{ requirement, split: {created, warnings}|null, splitSkipped: string }}
 */
export async function reviewRequirementAndSplit(store, input, createTask, createMany) {
  const requirement = await reviewRequirement(store, input)
  let split = null
  let splitSkipped = ''
  if (String(input?.decision ?? '') === 'approve') {
    try {
      const out = await splitRequirement(store, { id: requirement.id }, createTask, createMany)
      split = { created: out.created, warnings: out.warnings }
    } catch (error) {
      splitSkipped = String(error?.message ?? error).slice(0, 300)
    }
  }
  return { requirement, split, splitSkipped }
}


