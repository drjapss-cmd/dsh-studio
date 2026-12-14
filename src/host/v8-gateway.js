// v8 Board Gateway entry point: validate -> commit -> side effects.
//
// Every board mutation that comes from an agent, CI or a human decision about delivery flow goes through
// `submitEvent`. The HTTP routes, the agent tool and the GitHub webhook all call this one function, so the
// rules in v8-events.js cannot be bypassed by choosing a different door.

import { GatewayError, applyEvent } from './v8-events.js'
import { projectOf, runEffects } from './integrations.js'
import { testDeployConfigured } from './github.js'
import { actualChangedPaths } from './changed-paths.js'

/** Executable cases whose latest result is a failure (a red case must stop the card from reaching a human). */
export function failedCaseCount(task) {
  return (task.cases ?? []).filter(item => item?.result === 'fail').length
}

/**
 * @param {object} store
 * @param {{name:string,payload:object,source:string,actor?:string,rawBytes?:number}} event
 * @param {{humanName?:string, audit?:Function, now?:number}} [options]
 */
export async function submitEvent(store, event, options = {}) {
  await store.ready
  let outcome = null
  const ctx = {
    humanName: options.humanName ?? '',
    casesFailed: failedCaseCount,
    deployConfigured: task => {
      const project = projectOf(store.snapshot().config, task)
      return project !== undefined && testDeployConfigured(project)
    },
  }
  // build.submitted on a card with an allowed write set is judged on the paths the commit REALLY changed (read from local git before the
  // synchronous mutation), not on the builder's own list. `options.changedPaths` lets a test supply the reader.
  if (event.name === 'build.submitted') {
    const card = store.snapshot().tasks.find(entry => entry.id === String(event.payload?.card_id ?? '') || entry.code === String(event.payload?.card_id ?? ''))
    if (card !== undefined && (card.v8?.write_set ?? []).length > 0) {
      ctx.actualChanges = await (options.changedPaths ?? actualChangedPaths)(card, String(event.payload?.head_commit_sha ?? ''))
    }
  }
  try {
    await store.mutate(draft => {
      outcome = applyEvent(draft, event, { now: options.now, ctx })
    })
  } catch (error) {
    if (typeof options.audit === 'function') {
      await Promise.resolve(options.audit({ by: event.actor || event.source, route: `v8:${event.name}`, level: 'write', status: error?.status ?? 500, ok: false, summary: String(error?.message ?? error).slice(0, 200) })).catch(() => {})
    }
    throw error
  }
  if (typeof options.audit === 'function') {
    await Promise.resolve(options.audit({ by: event.actor || event.source, route: `v8:${event.name}`, level: 'write', status: 200, ok: true, summary: `${event.name} ${outcome.task.code || outcome.task.id}${outcome.duplicate ? ' (duplicate, ignored)' : ` → ${outcome.column}`}` })).catch(() => {})
  }
  // Side effects run after the commit and never roll it back.
  const effectResults = !outcome.duplicate && outcome.effects.length > 0 ? await runEffects(store, outcome.effects, { byName: event.actor || 'System' }) : []
  const task = store.snapshot().tasks.find(entry => entry.id === outcome.task.id)
  return { ok: true, duplicate: outcome.duplicate, card: task?.id ?? '', column: task?.status ?? '', retry_count: task?.v8?.retry_count ?? 0, current_job_id: task?.v8?.current_job_id ?? '', effects: outcome.effects.length, ...(Array.isArray(effectResults) && effectResults.length > 0 ? { effect_results: effectResults } : {}) }
}

/** Map a GatewayError (or anything else) to an HTTP-ish { status, body }. */
export function errorResponse(error) {
  if (error instanceof GatewayError) return { status: error.status, body: { ok: false, error: error.code, message: error.message } }
  return { status: 500, body: { ok: false, error: 'internal', message: String(error?.message ?? error).slice(0, 300) } }
}
