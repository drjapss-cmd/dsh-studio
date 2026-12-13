// v8 steps of a dispatch, split out of dispatcher.js (that file is at its size ratchet).
//   planV8Run        pick the Job + Agent profile (cross-family reviewer for Review / QA jobs)
//   claimAndPrepare  claim through the board gateway, start a fresh session for isolated jobs, load lessons NON-BLOCKING
//   haltForSafety    the only memory-related stop: a required safety rule could not be loaded
//   breakerForSilentRun  a run that ended without reporting an event counts as a failure for the circuit breaker

import { generationOf } from './session-rotation.js'
import { isReviewJob } from './v8-contract.js'
import { pickReviewerProfile, resolveJob, resolveProfile } from './v8-card.js'
import { newRunId } from './v8-events.js'
import { loadMemory } from './memory-loader.js'
import { projectContext } from './dispatch-cwd.js'

const CLAIMABLE = ['clarify', 'design', 'dev_ready', 'dev', 'review', 'test']

/**
 * v8: pick the Job (current_job_id, else column + domain) and the Agent profile for this run.
 * Review / QA jobs get a profile from a DIFFERENT model family than the builder. Returns null when the card
 * is in a column with no Job (the human gate) or is cancelled.
 */
export function planV8Run(task, config) {
  if (!CLAIMABLE.includes(String(task.status)) || task.v8?.cancelled || config.v8 === undefined) return null
  const job = resolveJob(config.v8, task, config.domains)
  if (job === null) return null
  let profile = resolveProfile(config.v8, job)
  if (isReviewJob(job)) {
    const paired = pickReviewerProfile(config.v8, job, String(task.v8?.builder_agent ?? ''))
    if (paired.error !== undefined) throw new Error(paired.error)
    profile = paired.profile
  }
  if (profile === null || profile === undefined) throw new Error(`Job ${job.id} has no enabled agent profile`)
  return { job, profile, runId: newRunId() }
}

/** A required safety rule could not be loaded: block the card and alert a human. */
export async function haltForSafety(store, host, task, memory) {
  await store.mutate(draft => {
    const found = draft.tasks.find(entry => entry.id === task.id)
    if (found === undefined) return
    if (found.v8 !== undefined) { found.v8.run_id = ''; found.v8.run_state = 'Idle' }
    found.blocked = { at: Date.now(), by: 'System', reason: memory.note.slice(0, 500), until: 'human-decision' }
    found.blockedReason = found.blocked.reason
    found.history = [...(found.history ?? []), { at: Date.now(), by: 'System', status: found.status, note: memory.note.slice(0, 300) }]
  }).catch(() => {})
  host.notifyHumans?.(store.snapshot().config, `[Blocked] ${task.code || task.id} ${task.title}\n${memory.note}`, 'blocked')?.catch?.(() => undefined)
}

/**
 * The scheduler claims the card through the board gateway (atomic, circuit-breaker aware), isolated jobs get a fresh
 * session (generation bump), and lessons are loaded before Plan / Build / Review.
 * Lessons are NON-BLOCKING: slow or unavailable memory never stops the job, the miss is recorded on the card.
 * Throws only for a rejected claim or a required safety rule that failed to load.
 * @returns {{ task: object, memory: object }}
 */
export async function claimAndPrepare({ store, host, task, plan, config, note, appendHistory }) {
  if (typeof host.submitEvent === 'function') {
    await host.submitEvent(store, { name: 'card.claim', source: 'scheduler', actor: 'scheduler', payload: { card_id: task.id, job_id: plan.job.id, agent_id: plan.profile.id, run_id: plan.runId } })
  }
  // Review / QA jobs ALWAYS get a new session generation (the session id is derived from the card and expert, so without a bump a
  // second review of the same card, e.g. after /revise or the hand-off to the security review, would resume the first reviewer's history).
  // Other isolated jobs only restart when a previous dispatch of this column left a session behind.
  if (isReviewJob(plan.job) || (plan.job.isolated === true && String(task.dispatch?.sessionId ?? '') !== '')) {
    await store.mutate(draft => {
      const found = draft.tasks.find(entry => entry.id === task.id)
      if (found !== undefined) found.sessionGeneration = generationOf(found) + 1
    })
  }
  const fresh = store.snapshot().tasks.find(entry => entry.id === task.id) ?? task
  const project = projectContext(config, fresh, store.snapshot().requirements)
  const memory = await loadMemory({ phase: plan.job.lessons, task: fresh, config, dir: project.repoPath, provider: host.memoryProvider })
  note(`${fresh.code || fresh.id}: ${memory.note}`)
  if (memory.status !== 'loaded' && memory.status !== 'skipped') await appendHistory(fresh.id, memory.note)
  if (memory.fatal) {
    await haltForSafety(store, host, fresh, memory)
    const stop = new Error(memory.note)
    stop.code = 'safety_rule_unavailable'
    throw stop
  }
  return { task: fresh, memory }
}

/** Rounds that end without an outcome event are FAILURES for the circuit breaker (1st fallback, 2nd Delivery Manager, then a human). */
export async function breakerForSilentRun({ store, host, task, column, plan, note }) {
  const fresh = store.snapshot().tasks.find(entry => entry.id === task.id)
  if (typeof host.submitEvent !== 'function' || fresh?.v8 === undefined || String(fresh.v8.run_id ?? '') === '') return false
  try {
    await host.submitEvent(store, { name: 'run.heartbeat_or_fail', source: 'scheduler', actor: 'scheduler', payload: { card_id: fresh.id, run_id: fresh.v8.run_id, run_state: 'Failed', blocker_note: `The agent ended ${plan.attempts} rounds in a row without reporting an outcome event (card still in "${column.label}")` } })
    note(`No outcome reported for ${task.id}; circuit breaker consulted`)
    return true
  } catch (error) {
    note(`circuit breaker call failed for ${task.id}: ${error?.message ?? error}`)
    return false
  }
}
