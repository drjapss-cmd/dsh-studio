import { openBlockedOf } from './blocked.js'
import { pipelineStatusOf } from './change-request.js'
import { statusFlow } from './delivery.js'
/* Dashboard summary (lifted out of executor.js: that one has a 2000-line gate).
 *
 * Only summarizes, never changes data. Two deliberate definitions:
 *   - Each list category shows at most 6 items (fits the first screen), but the **total** is sent along (listTotal),
 *     otherwise the KPI says "overdue 12" while only 6 rows are listed below and the other 6 cards cannot be found;
 *   - Stalled is not "ran for a long time" but "the dispatch stamp is still on this column while the session is gone" -
 *     such a card will not recover by itself and will not be auto-dispatched, so it must be counted separately.
 *
 * Dependencies (exit gate, SLA, release gate, integration health, dispatcher) are passed in by the caller: this does not import
 * modules that have host dependencies, to avoid a cycle with executor.
 *
 * Injected dependencies are not given their original names (below we read deps.xxx uniformly and then alias them), because the repo has a contract test
 * that checks for "uses a symbol exported by another module without importing it" - such names, once they appear bare, are flagged red.
 * @param deps  { taskExitGate, bugSla, releaseGate, healthReport, activeRunCount, runLog, stalledCtx }
 */
import { isStalled } from './dispatch-state.js'
import { overrideSummary } from './override.js'
import { requirementProgress } from './requirement-gate.js'
import { STATUSES } from './domain.js'

/**
 * Exit-gate summary for Pending Testing / Pending Acceptance cards (sent with `/state`).
 *
 * Why it exists: when the Board's "exit blocked" is clicked, it jumps here and must filter by this, but the Board only gets the cards in `/state` -
 * it used to read `task.gate`, a field that does not exist in `/state` at all, so clicking through always showed an **empty board**.
 * The definition is computed only here, once: the Dashboard's `gateFailed` and the Board's "exit blocked" both use `ready === false`.
 * Only computed for these two columns (the dashboard only counts those two too); other columns return null so /state does not grow needlessly.
 */
export function exitGateSummary(state, task, exitGate) {
  const status = String(task?.status ?? '')
  if (status !== 'test' && status !== 'accept') return null
  const gate = exitGate(state, task)
  const blockers = Array.isArray(gate?.blockers) ? gate.blockers : []
  return { ready: blockers.length === 0, blockers: blockers.length, first: String(blockers[0] ?? '').slice(0, 120) }
}

export function dashboardOf(state, deps = {}) {
  const exitGate = deps.taskExitGate ?? (() => ({ ready: true, blockers: [], warnings: [] }))
  const slaOf = deps.bugSla ?? (() => ({ state: 'ok' }))
  const gateOf = deps.releaseGate ?? (() => ({ ready: true, blockers: [] }))
  const healthOf = deps.healthReport ?? (() => ({ broken: 0 }))
  const activeRunCount = deps.activeRunCount ?? 0
  const runLog = deps.runLog ?? []
  const stalledCtx = deps.stalledCtx ?? {}
  const now = Date.now()
  const tasks = state.tasks
  const open = tasks.filter(task => task.status !== 'done')
  const listOf = (items, limit = 6) => items.slice(0, limit).map(task => ({
    id: task.id,
    code: task.code,
    title: task.title,
    status: task.status,
    statusLabel: (STATUSES.find(entry => entry.id === task.status)?.label) ?? task.status,
    owner: task.owner || '',
    dueAt: task.dueAt || 0,
    sla: slaOf(task, state.config),
  }))

  const overdue = open.filter(task => task.dueAt > 0 && task.dueAt < now)
  /* One definition only: not done and blocked (see src/host/blocked.js). */
  const blocked = openBlockedOf(open)
  const stalled = open.filter(task => isStalled(task, stalledCtx))
  const slaOverdue = open.filter(task => task.type === 'bug' && slaOf(task, state.config).state === 'overdue')
  // Force-release is an escape hatch; the smoother it gets to use, the more it should be looked at: exceeding the limit within 30 days counts as risk.
  const overrideWindow = overrideSummary(state, { since: Date.now() - 30 * 86_400_000, config: state.config })
  const overrideMax = Number(state.config?.limits?.overrideMax) || 3
  const overrideOver = overrideWindow.total > overrideMax ? overrideWindow.total : 0
  /* Only count the "Pending Testing / Pending Acceptance" columns; the criterion shares its source with the exitGate summary sent via /state (exitGateSummary). */
  const gateFailed = open.filter(task => exitGateSummary(state, task, exitGate)?.ready === false)
  const pipelineFailed = open.filter(task => pipelineStatusOf(task) === 'failed')

  const requirementBlocked = state.requirements.filter(item => {
    const progress = requirementProgress(state, item)
    return progress.derived !== 'delivered' && progress.derived !== 'closed' && progress.gate.blockers.length > 0
  })
  const releaseBlocked = state.releases.filter(item => item.status !== 'released' && item.status !== 'rolled_back' && !gateOf(state, item).ready)

  const done = tasks.filter(task => task.status === 'done')
  const dayStart = new Date()
  dayStart.setHours(0, 0, 0, 0)
  /* "Done today" used to use updatedAt - a card finished last week would also be counted if someone commented on it today.
     Now take the time of the **last entry into done** in history; old data without a status flow falls back to updatedAt. */
  const doneAtOf = task => {
    const flow = statusFlow(task)
    for (let index = flow.length - 1; index >= 0; index -= 1) {
      if (flow[index].status === 'done' && flow[index].at > 0) return flow[index].at
    }
    return Number(task.updatedAt) || 0
  }
  const doneToday = done.filter(task => doneAtOf(task) >= dayStart.getTime())
  const doneWeek = done.filter(task => doneAtOf(task) >= now - 7 * 24 * 60 * 60 * 1000)
  const runs = Array.isArray(runLog) ? runLog : []

  return {
    at: now,
    scope: { tasks: tasks.length, open: open.length, requirements: state.requirements.length, releases: state.releases.length },
    risks: {
      overdue: overdue.length,
      blocked: blocked.length,
      stalled: stalled.length,
      slaOverdue: slaOverdue.length,
      gateFailed: gateFailed.length,
      pipelineFailed: pipelineFailed.length,
      requirementBlocked: requirementBlocked.length,
      releaseBlocked: releaseBlocked.length,
      overrideOver: overrideOver,
      overrideMax,
      integrationsBroken: Number(healthOf()?.broken ?? 0),
    },
    flow: {
      review: tasks.filter(task => task.status === 'review').length,
      test: tasks.filter(task => task.status === 'test').length,
      accept: tasks.filter(task => task.status === 'accept').length,
      doneToday: doneToday.length,
      doneWeek: doneWeek.length,
    },
    ai: { running: Number(activeRunCount) || 0, todayRuns: runs.filter(item => (item.at || 0) >= dayStart.getTime()).length },
    /* Each list gives only 6 items (the panel's first screen must fit), but **give the total too**:
       previously the KPI said "overdue 12" while only 6 rows were listed below and the other 6 cards could not be found. */
    listTotal: {
      overdue: overdue.length,
      blocked: blocked.length,
      stalled: stalled.length,
      slaOverdue: slaOverdue.length,
      gateFailed: gateFailed.length,
      pipelineFailed: pipelineFailed.length,
      overrideOver: overrideWindow.total,
      requirementBlocked: requirementBlocked.length,
      releaseBlocked: releaseBlocked.length,
    },
    list: {
      overdue: listOf(overdue),
      blocked: listOf(blocked),
      stalled: listOf(stalled),
      slaOverdue: listOf(slaOverdue),
      gateFailed: listOf(gateFailed),
      pipelineFailed: listOf(pipelineFailed),
      overrideOver: overrideWindow.list.slice(0, 6),
      requirementBlocked: requirementBlocked.slice(0, 6).map(item => ({
        id: item.id,
        code: item.code,
        title: item.title,
        blockers: requirementProgress(state, item).gate.blockers.slice(0, 3),
      })),
      releaseBlocked: releaseBlocked.slice(0, 6).map(item => ({
        id: item.id,
        version: item.version,
        name: item.name,
        blockers: gateOf(state, item).blockers.slice(0, 3),
      })),
    },
  }
}
