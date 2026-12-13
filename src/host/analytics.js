// Delivery analytics: first-pass rate, rework, cycle-time distribution, dwell per column, AI adoption.
// Pure functions over a state snapshot; split out of index.js to keep it under its line ratchet.

import { STATUSES, STATUS_IDS } from './domain.js'
import { automationRate } from './intervention.js'
import { dispatchWeekly, gateFirstPass, requirementDelivery } from './delivery.js'
import { coverageStrength } from './case-strength.js'
import { overrideSummary } from './override.js'

// --------------------------------------------------------------- analytics
// 效能看的是「过程和返工」，不是卡片数：一次通过率、返工率、周期分布、
// 每一列停留多久、AI 交付物被人采纳多少。

const ANALYTICS_DAYS = [7, 30, 90]

function percentile(values, ratio) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * ratio)))
  return sorted[index]
}

export const DAY = 86_400_000

/** 把一张卡的历史折成「走过哪些列、倒退过几次、每列待了多久」。 */
function taskTimeline(task) {
  const history = Array.isArray(task.history) ? task.history : []
  const steps = []
  for (const entry of history) {
    const status = String(entry?.status ?? '')
    if (status === '' || !STATUS_IDS.includes(status)) continue
    if (steps.length > 0 && steps[steps.length - 1].status === status) {
      // 同一列重复记录（比如阻塞/解除）合并，但保留最后一次时间
      steps[steps.length - 1].at = Number(entry.at) || steps[steps.length - 1].at
      continue
    }
    steps.push({ status, at: Number(entry.at) || 0, by: String(entry?.by ?? ''), note: String(entry?.note ?? '') })
  }
  if (steps.length === 0) {
    steps.push({ status: task.status, at: Number(task.createdAt) || 0, by: '', note: '' })
  }
  const rank = status => STATUS_IDS.indexOf(status)
  let backward = 0
  let reviewBack = 0
  let testBack = 0
  const dwell = {}
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const next = steps[index + 1]
    const until = next === undefined ? Date.now() : next.at
    const span = Math.max(0, until - step.at)
    if (step.status !== 'done') dwell[step.status] = (dwell[step.status] ?? 0) + span // 终态无停留
    if (next === undefined) continue
    if (rank(next.status) < rank(step.status)) {
      backward += 1
      if (step.status === 'review') reviewBack += 1
      if (step.status === 'test' || step.status === 'accept') testBack += 1
    }
  }
  const doneStep = steps.find(step => step.status === 'done')
  return {
    steps,
    backward,
    reviewBack,
    testBack,
    dwell,
    doneAt: doneStep === undefined ? 0 : doneStep.at,
    columns: steps.length,
  }
}

export function buildAnalytics(state, options = {}) {
  const now = Date.now()
  const requested = Number(options.days)
  const days = ANALYTICS_DAYS.includes(requested) ? requested : 30
  const since = now - days * DAY
  const project = String(options.project ?? '').trim()
  const inScope = state.tasks.filter(task => {
    if (project !== '' && task.project !== project) return false
    const createdAt = Number(task.createdAt) || 0
    return createdAt >= since || task.status !== 'done'
  })

  /* 需求侧同样按项目收：项目为空时是全量（全公司口径）。 */
  const scopedRequirements = project === ''
    ? (state.requirements ?? [])
    : (state.requirements ?? []).filter(item => String(item.project ?? '') === project)
  const expertNames = new Set((state.config.experts ?? []).map(expert => expert.name))
  let moved = 0
  let reworked = 0
  let reviewRework = 0
  let testRework = 0
  let done = 0
  let doneFirstPass = 0
  const cycleValues = []
  const buckets = { fast: 0, normal: 0, slow: 0, verySlow: 0 }
  const dwellTotals = {}
  const dwellCounts = {}
  const worst = []

  for (const task of inScope) {
    const timeline = taskTimeline(task)
    if (timeline.steps.length > 1) moved += 1
    if (timeline.backward > 0) {
      reworked += 1
      worst.push({ id: task.id, code: task.code ?? '', title: task.title, backward: timeline.backward, status: task.status })
    }
    if (timeline.reviewBack > 0) reviewRework += 1
    if (timeline.testBack > 0) testRework += 1
    for (const [status, span] of Object.entries(timeline.dwell)) {
      if (span <= 0) continue
      dwellTotals[status] = (dwellTotals[status] ?? 0) + span
      dwellCounts[status] = (dwellCounts[status] ?? 0) + 1
    }
    if (timeline.doneAt > 0 && timeline.doneAt >= since) {
      done += 1
      const cycle = Math.max(0, timeline.doneAt - (Number(task.createdAt) || timeline.doneAt))
      cycleValues.push(cycle)
      if (timeline.backward === 0) doneFirstPass += 1
      const cycleDays = cycle / DAY
      if (cycleDays <= 1) buckets.fast += 1
      else if (cycleDays <= 3) buckets.normal += 1
      else if (cycleDays <= 7) buckets.slow += 1
      else buckets.verySlow += 1
    }
  }

  // AI 产出：交付物是谁登记的、有没有被人验收；Coding 记录评审通过率。
  let artifactsTotal = 0
  let artifactsAi = 0
  let artifactsAiAccepted = 0
  let artifactsAiEmpty = 0
  let artifactsEmpty = 0
  let codingTasks = 0
  let codingApproved = 0
  let codingChanges = 0
  let testsTotal = 0
  let testsPassed = 0
  let merged = 0
  for (const task of inScope) {
    for (const artifact of task.artifacts ?? []) {
      if (typeof artifact !== 'object' || artifact === null) continue
      artifactsTotal += 1
      const by = String(artifact.by ?? '')
      const empty = String(artifact.content ?? '').trim() === ''
      if (empty) artifactsEmpty += 1
      const isAi = expertNames.has(by) || by.trim().toLowerCase() === 'agent'
      if (!isAi) continue
      artifactsAi += 1
      if (artifact.status === 'accepted') artifactsAiAccepted += 1
      if (empty) artifactsAiEmpty += 1
    }
    const coding = task.coding
    if (coding !== null && typeof coding === 'object') {
      codingTasks += 1
      if (coding.review?.status === 'approved') codingApproved += 1
      if (coding.review?.status === 'changes_requested') codingChanges += 1
      testsTotal += Number(coding.unitTests?.total) || 0
      testsPassed += Number(coding.unitTests?.passed) || 0
      if (coding.mergedAt > 0) merged += 1
    }
  }

  const throughput = []
  for (let offset = Math.min(days, 14) - 1; offset >= 0; offset -= 1) {
    const start = new Date(now - offset * DAY)
    start.setHours(0, 0, 0, 0)
    const from = start.getTime()
    const to = from + DAY
    let count = 0
    for (const task of inScope) {
      const timeline = taskTimeline(task)
      if (timeline.doneAt >= from && timeline.doneAt < to) count += 1
    }
    throughput.push({ day: `${start.getMonth() + 1}-${String(start.getDate()).padStart(2, '0')}`, from, count })
  }

  const columnDwell = STATUS_IDS.filter(status => status !== 'done').map(status => ({
    status,
    label: STATUSES.find(entry => entry.id === status)?.label ?? status,
    avgDays: dwellCounts[status] > 0 ? dwellTotals[status] / dwellCounts[status] / DAY : 0,
    cards: dwellCounts[status] ?? 0,
  }))

  const rate = (value, total) => (total > 0 ? value / total : 0)

  return {
    days,
    project,
    generatedAt: now,
    scope: { tasks: inScope.length, moved, done },
    overrides: overrideSummary(state, { since, project, config: state.config, max: state.config.limits?.overrideMax ?? 3 }),
    // 交付节奏三把尺子（产品定义 #9 / #10 / #14）：口径写在 src/host/delivery.js 的注释里。
    gate: gateFirstPass(inScope),
    /* 下面三处以前恒用全量（不管项目筛选），页面上却写着「项目筛选对所有分区生效」。 */
    dispatch: dispatchWeekly(inScope, { weeks: 8, now }),
    delivery: requirementDelivery(scopedRequirements),
    // 自动化率（产品定义第 13 条）：已交付需求里零人工介入的占比。「没数据」返回 null，不冒充 0%。
    automation: automationRate(
      state,
      scopedRequirements.filter(item => ['delivered', 'closed'].includes(String(item.status ?? ''))).map(item => item.id),
      state.config,
    ),
    // 用例覆盖强度（产品定义第 8 条）：带可执行断言的用例 ÷ 全部。
    // 口径只在 src/host/case-strength.js 里定义一份，这里不另算。
    cases: (() => {
      const all = inScope.flatMap(task => Array.isArray(task.cases) ? task.cases : [])
      const strength = coverageStrength(all)
      // 缺口清单：哪些卡的用例还没有可执行断言（按缺得多排序）。覆盖率低的时候，
      // 光给一个百分比没法行动，得告诉人先补哪几张。
      const byCard = inScope.map(task => {
        const own = coverageStrength(Array.isArray(task.cases) ? task.cases : [])
        return {
          id: task.id,
          code: task.code ?? '',
          title: task.title,
          total: own.total,
          executable: own.executable,
          missing: own.total - own.executable,
        }
      }).filter(row => row.missing > 0).sort((a, b) => b.missing - a.missing)
      /* 清单只回 10 条，但**总数要一起给**：前端以前拿 rows.length 当总数，
         11 张卡缺断言时界面会写「10 张卡」（与 dashboard 的 listTotal 同一类静默低报）。 */
      return { ...strength, byCard: byCard.slice(0, 10), byCardTotal: byCard.length }
    })(),
    cycle: {
      count: cycleValues.length,
      avgDays: cycleValues.length > 0 ? cycleValues.reduce((sum, value) => sum + value, 0) / cycleValues.length / DAY : 0,
      medianDays: percentile(cycleValues, 0.5) / DAY,
      p90Days: percentile(cycleValues, 0.9) / DAY,
      buckets: [
        { id: 'fast', label: '≤1 day', count: buckets.fast },
        { id: 'normal', label: '1–3 days', count: buckets.normal },
        { id: 'slow', label: '3–7 days', count: buckets.slow },
        { id: 'verySlow', label: '>7 days', count: buckets.verySlow },
      ],
    },
    rework: {
      moved,
      reworked,
      rate: rate(reworked, moved),
      reviewRework,
      testRework,
      firstPassRate: rate(doneFirstPass, done),
      worst: worst.sort((a, b) => b.backward - a.backward).slice(0, 8),
    },
    columns: columnDwell,
    throughput,
    ai: {
      artifactsTotal,
      artifactsAi,
      artifactsEmpty,
      aiShare: rate(artifactsAi, artifactsTotal),
      accepted: artifactsAiAccepted,
      acceptedRate: rate(artifactsAiAccepted, artifactsAi),
      emptyBody: artifactsEmpty,
      aiEmptyBody: artifactsAiEmpty,
      codingTasks,
      codingApproved,
      codingChanges,
      codingApprovedRate: rate(codingApproved, codingTasks),
      unitTests: testsTotal,
      unitPassed: testsPassed,
      unitPassRate: rate(testsPassed, testsTotal),
      merged,
    },
  }
}
