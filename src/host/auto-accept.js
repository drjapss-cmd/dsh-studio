// Auto-acceptance: when all exit gates on an Pending Acceptance card are green, it moves to Done automatically (user decision 2026-12-02).
//
// Why this was opened up: every item on a card has a verifiable standard (checklist / test cases / deliverables / project checks / review / child cards),
// and making a human write one more conclusion turns signing into a formality - on a real machine, 4 of 5 human sign-offs just said "confirmed / OK".
// Now: when all verifiable items are green, the dispatch tick closes it out automatically and writes a system acceptance record **with an evidence summary**;
// requirement-level acceptance sign-off still needs a human (that is the accountability anchor for "I accept this batch of deliverables", see requirement-gate.js).
//
// Pure functions live here; the dispatcher only calls them; the rules are unit-tested in tests/gates.test.mjs.
import { isExecutable } from './case-strength.js'
import { dispatchPhase } from './dispatch-state.js'
import { emitEvent } from './events.js'
import { autoAcceptAllowed } from './execution-policy.js'

/** The "signer" of auto-acceptance: not a human and not an AI - the system closes it out by rule. */
export const AUTO_ACCEPTOR = 'System'

/** Evidence summary for auto-completion: written into the sign-off record and history, answering "why is this considered done". */
export function autoAcceptNote(task) {
  const checklist = Array.isArray(task?.checklist) ? task.checklist : []
  const cases = Array.isArray(task?.cases) ? task.cases : []
  const executable = cases.filter(item => isExecutable(item))
  const passed = executable.filter(item => item.result === 'pass')
  const artifacts = Array.isArray(task?.artifacts) ? task.artifacts : []
  const readable = artifacts.filter(item => String(item?.content ?? '').trim() !== '' || String(item?.ref ?? '').trim() !== '')
  const review = String(task?.coding?.review?.status ?? '')
  const bits = [
    `Checklist ${checklist.filter(item => item.done === true).length}/${checklist.length}`,
    cases.length === 0 ? 'No test cases' : `Test cases ${passed.length}/${executable.length} passed`,
    `Deliverables ${readable.length}/${artifacts.length} readable`,
  ]
  if (review !== '') bits.push(`Code review ${review}`)
  return bits.join(' · ')
}

/**
 * Whether this card should now be closed out automatically.
 *
 * Only the "Pending Acceptance" column counts: earlier columns have not reached acceptance even if the gates are all green; Done cards are not processed again.
 * If a dispatch session is still running (`live`) or holding a concurrency slot (`busy`), do not touch it yet - it may be adding evidence.
 */
export function shouldAutoComplete(task, gate, options = {}) {
  if (task === null || task === undefined) return false
  if (String(task.status ?? '') !== 'accept') return false
  if (gate?.ready !== true) return false
  if (task.blocked !== null && task.blocked !== undefined) return false
  if (options.live === true || options.busy === true) return false
  return true
}

/**
 * Scan Pending Acceptance cards and close out those whose exit gates are all green; returns how many were closed this time.
 *
 * engine is passed in by the dispatcher (store / busy / hasLiveSession / note / exitGate),
 * so auto-acceptance does not have to live in dispatcher.js (which is at the 2000-line gate).
 */
export async function runAutoComplete(engine, state, exitGate) {
  // Automatic System acceptance is DISABLED for this demonstration (execution-policy.AUTO_ACCEPT_ENABLED): nothing is closed out by rule.
  if (!autoAcceptAllowed()) return 0
  const store = engine?.store
  if (typeof exitGate !== 'function' || store === null || store === undefined) return 0
  let count = 0
  for (const task of state?.tasks ?? []) {
    if (String(task.status ?? '') !== 'accept') continue
    const dispatch = task.dispatch ?? null
    const phase = dispatch !== null && String(dispatch.status ?? '') === 'accept'
      ? dispatchPhase(task, { isLive: sessionId => engine.hasLiveSession?.(sessionId) === true })
      : ''
    /* Only wait when "a session is actually running"; stopped / idle were stopped by a human, and if the card's gates are all green it should be closed out. */
    const live = phase === 'running'
    const busy = engine.busy?.(task.id) === true
    if (!shouldAutoComplete(task, exitGate(state, task), { live, busy })) continue
    await completeTask(store, engine, task)
    count += 1
  }
  return count
}

/** Auto-acceptance persistence: status, system sign-off record (actorKind=system), history, dispatch mark reset. */
async function completeTask(store, engine, task) {
  const note = autoAcceptNote(task)
  const at = Date.now()
  await store.mutate(draft => {
    const found = draft.tasks.find(entry => entry.id === task.id)
    if (found === undefined || String(found.status ?? '') !== 'accept') return
    found.status = 'done'
    found.version = (Number(found.version) || 0) + 1
    found.updatedAt = at
    found.signoff = { by: AUTO_ACCEPTOR, at, note, actorKind: 'system', source: 'auto' }
    found.history = [...(Array.isArray(found.history) ? found.history : []), { at, by: AUTO_ACCEPTOR, status: 'done', note: `Auto-acceptance: ${note}` }]
    if (found.dispatch !== null && typeof found.dispatch === 'object') {
      found.dispatch = { ...found.dispatch, status: '', state: 'queued', at, attempts: 0 }
    }
  })
  emitEvent('task/moved', { taskId: task.id, code: task.code ?? '', title: task.title, from: 'accept', to: 'done', by: `${AUTO_ACCEPTOR} (auto-acceptance)`, expert: '' })
  engine.note?.(`auto-accept ${task.code || task.id}: ${note}`)
}
