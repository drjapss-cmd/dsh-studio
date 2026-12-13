// Tool-call guard for dispatched agent sessions (the "no direct board writes" and "mount only the Job's tools" rules).
//
// An agent session is identified by the operator the tool wrapper resolves from the session id. Panel users and
// scripts have no operator, so they are not affected (the HTTP routes enforce their own human-gate rules).

import { mountedStudioTools } from './v8-prompt.js'

/** Tools that change board state or sign off work. An agent may never call these directly. */
export const AGENT_DENIED_TOOLS = new Set([
  'studio_task_block',
  'studio_task_unblock',
  'studio_task_signoff',
  'studio_requirement_signoff',
  'studio_release_save',
  'studio_release_approve',
  'studio_release_publish',
])

/** Fields of studio_task_update / studio_task_create that move or flag a card; they are control-plane-only for agents. */
export const AGENT_DENIED_FIELDS = ['status', 'blocked', 'blockedReason', 'blockedUntil', 'override', 'dependsOn', 'releaseId', 'order']

/**
 * Returns a human-readable denial, or '' when the call may proceed.
 * @param {object} config      full config (uses config.v8)
 * @param {string} toolName
 * @param {object} args
 * @param {object|null} run    the dispatcher's running entry for this session ({jobId}) or null (chat / unknown)
 */
export function agentToolDenial(config, toolName, args, run) {
  const v8 = config?.v8
  if (v8 === undefined || v8.enforceEvents === false) return ''
  if (AGENT_DENIED_TOOLS.has(toolName)) {
    return `${toolName} changes board state, which only the control plane may do. Report the outcome with studio_emit_event instead (agents never write the board directly).`
  }
  if (toolName === 'studio_task_update' || toolName === 'studio_task_create') {
    const touched = AGENT_DENIED_FIELDS.filter(field => args?.[field] !== undefined)
    if (toolName === 'studio_task_update' && touched.length > 0) {
      return `Agents cannot set ${touched.join(', ')} on a card. Moving, blocking and completing cards is done by the control plane after you emit an event (studio_emit_event); this tool still accepts the handoff, artifacts and links.`
    }
    if (toolName === 'studio_task_create' && args?.status !== undefined) {
      return 'Agents cannot choose a new card\'s column; the control plane places it. Omit "status".'
    }
  }
  // Mount enforcement only applies to a dispatched run that has a Job.
  if (run !== null && run !== undefined && String(run.jobId ?? '') !== '') {
    const job = (v8.jobs ?? []).find(entry => entry.id === run.jobId)
    if (job !== undefined) {
      const mounted = mountedStudioTools(job)
      if (!mounted.includes(toolName) && !/^studio_(task_get|task_list|task_update)$/.test(toolName)) {
        return `${toolName} is not mounted for ${job.id} (mounted: ${mounted.join(', ')}). A job only gets its own 3-5 tools; if you need more, report what is missing with studio_emit_event run.heartbeat_or_fail.`
      }
    }
  }
  return ''
}
