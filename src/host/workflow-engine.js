// Workflow engine (HeyMogul parity P02 / P03): the card lifecycle as data, the Board projection and its move rules, the circuit breaker, and the
// human-move rules.
//
// PURE: no SQLite, HTTP, provider sessions, clock or random ids.
//
// DSH keeps ONE lifecycle (the eight columns). The HeyMogul Board projections (Backlog / Ready / In progress / In review / Blocked / Done) are a
// VIEW over it, defined here so there is one explicit mapping and no second process lifecycle (spec §9.1). Board Done means the card's completion
// conditions are met; it does not mean approved for release, deployed, or merged. CANCELLED is not Done: a cancelled card is its own lane, kept with its
// evidence and rationale, and is excluded from ordinary active-work counts by default.

import { RETRY_CAP } from './v8-contract.js'
import { isSha40 } from './card-contract.js'
import { blockerMessage, openBlockers } from './card-graph.js'

/** The canonical column (state key) each DSH column stands for, in lifecycle order. */
export const STATE_KEYS = Object.freeze(['clarify', 'design', 'dev_ready', 'dev', 'review', 'test', 'accept', 'done'])

/**
 * HeyMogul projection column -> the DSH states it SHOWS (`states`) and what dropping a card INTO it does (`drop`). The mapping is explicit in both
 * directions, and every column says in plain words what it covers (`covers`) so a person can read it off the Board.
 *   drop.status  the one canonical state a move into this column asks for (the server still enforces every gate)
 *   drop.block   dropping into it BLOCKS the card (a flag, not a column), and needs a reason
 *   drop.refuse  nothing can be dropped here; the reason is shown
 */
export const BOARD_PROJECTION = Object.freeze([
  Object.freeze({ id: 'backlog', label: 'Backlog', states: Object.freeze(['clarify', 'design']), drop: Object.freeze({ status: 'clarify' }), covers: 'Pending Clarification and Pending Design' }),
  Object.freeze({ id: 'ready', label: 'Ready', states: Object.freeze(['dev_ready']), drop: Object.freeze({ status: 'dev_ready' }), covers: 'Pending Development' }),
  Object.freeze({ id: 'in_progress', label: 'In progress', states: Object.freeze(['dev']), drop: Object.freeze({ status: 'dev' }), covers: 'In Development' }),
  Object.freeze({ id: 'in_review', label: 'In review', states: Object.freeze(['review', 'test', 'accept']), drop: Object.freeze({ status: 'review' }), covers: 'Pending Review, Pending Testing and Pending Acceptance' }),
  Object.freeze({ id: 'blocked', label: 'Blocked', states: Object.freeze([]), flag: 'blocked', drop: Object.freeze({ block: true }), covers: 'any card marked Blocked, whatever state it is in' }),
  Object.freeze({ id: 'done', label: 'Done', states: Object.freeze(['done']), drop: Object.freeze({ refuse: 'release' }), covers: 'Done (completion conditions met: not approved, merged, deployed or released)' }),
])

/** Cancelled cards are not a Board column: they are a separate, hidden-by-default lane. */
export const CANCELLED_LANE = Object.freeze({ id: 'cancelled', label: 'Cancelled', covers: 'cancelled cards (kept with their evidence and rationale; NOT Done)' })

/** Which projection column a card shows in. Cancelled cards show in the Cancelled lane; a blocked card shows under Blocked. */
export function projectionOf(task) {
  if (task?.v8?.cancelled) return CANCELLED_LANE.id
  if (task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false) return 'blocked'
  return BOARD_PROJECTION.find(column => column.states.includes(String(task?.status ?? '')))?.id ?? 'backlog'
}

/** The projection column that owns a DSH state (ignoring the Blocked flag). */
export const columnOfState = status => BOARD_PROJECTION.find(column => column.states.includes(String(status ?? '')))?.id ?? 'backlog'

/**
 * Work counts that keep Cancelled out of the ordinary numbers: `total` and `active` never include a cancelled card, and a cancelled card is never counted
 * as Done. `active` = not Done and not cancelled.
 */
export function workCounts(tasks) {
  const counts = { total: 0, active: 0, done: 0, blocked: 0, cancelled: 0 }
  for (const task of tasks ?? []) {
    if (task?.v8?.cancelled) { counts.cancelled += 1; continue }
    counts.total += 1
    if (String(task?.status ?? '') === 'done') { counts.done += 1; continue }
    counts.active += 1
    if (task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false) counts.blocked += 1
  }
  return counts
}

const refuse = (code, reason) => ({ kind: 'refused', code, reason })

/* ── what a human move INTO review needs, by project template (P03A G4) ─────────────────────────────────────────────────
   The review column is software-shaped for a software project: the built head commit and a passed definition of done. A marketing or business project has no
   code run, so it declares approval-style evidence instead: a registered deliverable, or a completion note. This is the ONLY thing a template changes in the move
   rules: dependencies, permissions, Pending Acceptance, Done, cancellation and the review gate itself are identical for every template, and a project that declares
   nothing (or a template this table does not know) keeps the STRICT software rule. The web template registry (project-templates.js) mirrors the table; a test checks both. */
export const REVIEW_EVIDENCE_BY_TEMPLATE = Object.freeze({ software_delivery: 'code', custom: 'code', marketing_campaign: 'deliverable', business_operations: 'completion_note' })
export const reviewEvidenceKind = project => REVIEW_EVIDENCE_BY_TEMPLATE[String(project?.template_id ?? '')] ?? 'code'
/** The project record a card belongs to, from the config (null when it has none). */
export const projectOfTask = (config, task) => (config?.projects ?? []).find(entry => entry.id === task?.project) ?? null

const REVIEW_WHAT = Object.freeze({
  code: 'the built evidence: an exact 40-character head commit and a passed definition of done. Neither is recorded on this card yet, so it cannot be moved by hand.',
  deliverable: 'a registered deliverable: a delivered artifact on the card. None is registered yet, so it cannot be moved by hand.',
  completion_note: 'a completion note: a comment on the card saying what was done. None is recorded yet, so it cannot be moved by hand.',
})
/** '' when the card carries the evidence its template asks for before review, otherwise the sentence a person can act on. */
export function reviewEvidenceMissing(task, kind = 'code') {
  const v8 = task?.v8 ?? {}
  const met = kind === 'deliverable' ? (task?.artifacts ?? []).some(item => item !== null && typeof item === 'object' && ['delivered', 'accepted'].includes(String(item.status ?? '')) && String(item.title ?? item.ref ?? '').trim() !== '')
    : kind === 'completion_note' ? (task?.comments ?? []).some(item => String(item?.body ?? '').trim() !== '')
      : isSha40(v8.head_commit_sha) && v8.dod_gate?.status === 'Passed'
  return met ? '' : `In review needs ${REVIEW_WHAT[kind] ?? REVIEW_WHAT.code}`
}

/**
 * What a HUMAN drag / "Move to" into a projection column would do. Pure and total: a move is `noop`, a `status` change, a `block`, an `unblock`, or
 * `refused` with a reason a person can act on. Refused moves change nothing. This is a PRE-check for the Board; the server (`/task/move` -> updateTask)
 * still enforces every canonical gate, and no rule here can be bypassed by a reason or an override.
 *
 * Rules (spec 9.1, P03): a cancelled card never moves; Done is never reachable by a move; Blocked is a flag (needs a reason); a blocked card is
 * unblocked before it moves; In progress is refused while a blocker is open; In review needs the built, evidenced head commit.
 */
export function planMove(task, columnId, { tasks = [], project } = {}) {
  const evidence = reviewEvidenceKind(project)
  const plan = planMoveCore(task, columnId, { tasks, evidence })
  // Safety net: whatever the rules above decided, a status change must also pass the ONE canonical human-move rule (the same function the update door runs).
  if (plan.kind === 'status') {
    const refusal = humanMoveRefusal(task, plan.status, { evidence })
    if (refusal !== '') return refuse('human_gate', refusal)
  }
  return plan
}

function planMoveCore(task, columnId, { tasks = [], evidence = 'code' } = {}) {
  const column = BOARD_PROJECTION.find(entry => entry.id === columnId)
  if (column === undefined) return refuse('unknown_column', `"${columnId}" is not a Board column`)
  if (task?.v8?.cancelled) return refuse('cancelled', 'This card is cancelled. Cancelled is not Done: its evidence and rationale are kept, and a cancelled card never moves again.')
  const here = projectionOf(task)
  if (here === columnId) return { kind: 'noop', reason: `Already in ${column.label}.` }
  const status = String(task?.status ?? '')
  const isBlocked = here === 'blocked'
  if (column.id === 'done') {
    return refuse('release_gate', `Board Done is not a drag target: ${humanMoveRefusal(task, 'done', { evidence })}`)
  }
  if (column.id === 'blocked') {
    if (status === 'done') return refuse('already_done', 'A Done card cannot be marked Blocked; reopen it first.')
    return { kind: 'block', reason: 'A blocked card stays in its state and waits for a person: say where it is stuck.' }
  }
  if (isBlocked) {
    // A blocked card first leaves Blocked, in place; only then can it move. Moving it somewhere else in the same gesture would hide the blocker.
    if (columnOfState(status) === columnId) return { kind: 'unblock', reason: 'Clear the Blocked flag; the card stays where it is.' }
    return refuse('blocked_card', `This card is Blocked${task.blockedReason ? ` (${String(task.blockedReason).slice(0, 160)})` : ''}. Resolve the blocker and unblock it first; then move it.`)
  }
  if (status === 'done') return refuse('reopen', 'A Done card is not moved by dragging. Reopen it through a rejection or a new card.')
  if (['test', 'accept'].includes(status)) {
    return refuse('past_review', `This card is in ${columnLabelOf(status)}. It goes back only through a rejection with feedback (human.rejected), not by dragging.`)
  }
  if (column.id === 'in_progress') {
    const open = openBlockers(tasks, task)
    if (open.length > 0) return refuse('dependency_blocked', blockerMessage(tasks, task))
    return { kind: 'status', status: 'dev', reason: `Moves it to ${columnLabelOf('dev')}.` }
  }
  if (column.id === 'in_review') {
    if (status !== 'dev') {
      return refuse('not_built', evidence === 'code'
        ? `Only a built card goes to In review, and this one is in ${columnLabelOf(status)}. A build submitted by its agent moves it; nobody can skip the build.`
        : `Only work that is in production goes to review, and this one is in ${columnLabelOf(status)}. Nobody can skip the production step.`)
    }
    const missing = reviewEvidenceMissing(task, evidence)
    if (missing !== '') return refuse('evidence_missing', missing)
    return { kind: 'status', status: 'review', reason: `Moves it to ${columnLabelOf('review')}; its review can then start.` }
  }
  return { kind: 'status', status: column.drop.status, reason: `Moves it to ${columnLabelOf(column.drop.status)}.` }
}

const LABELS = Object.freeze({ clarify: 'Pending Clarification', design: 'Pending Design', dev_ready: 'Pending Development', dev: 'In Development', review: 'Pending Review', test: 'Pending Testing', accept: 'Pending Acceptance', done: 'Done' })
const columnLabelOf = status => LABELS[status] ?? String(status)

/* ── circuit breaker (retry budget) ───────────────────────────────────────── */

/**
 * What one failure does, by how many failures the card has now:
 *   1 → switch to the fallback model and post /revise     2 → hand the card to the Delivery Manager     ≥ cap → Blocked + a human
 */
export function breakerAction(retryCountAfterFailure, cap = RETRY_CAP) {
  const count = Number(retryCountAfterFailure) || 0
  if (count >= cap) return 'halt'
  if (count === 2) return 'delivery_manager'
  return 'fallback_revise'
}

/** A card may only start a run while its retry budget is not spent. */
export function mayStartRun(task, cap = RETRY_CAP) {
  return (Number(task?.v8?.retry_count) || 0) < cap
}

/* ── human movement ───────────────────────────────────────────────────────── */

/**
 * Is a HUMAN drag / update to `target` acceptable? Returns '' when it is, otherwise the refusal.
 *
 * There is NO override: a human cannot give a reason and force a card past the canonical evidence and release gates. Pending Acceptance is opened
 * only by the control plane (CI + Test-Env E2E on the verified commit, TEST deployed), and Done is reached only by an explicit human release
 * approval from there (the `human.release_approved` event), never by moving the card. The old override parameter and the `enforceEvents = false`
 * switch are gone for these two targets.
 */
export function humanMoveRefusal(task, target, { evidence = 'code' } = {}) {
  const from = String(task?.status ?? '')
  if (target === from) return ''
  const v8 = task?.v8 ?? {}
  if (v8.cancelled) return 'This card is cancelled: cancelled cards never move again.'
  if (target === 'accept') {
    return 'Pending Acceptance is the Human Gate and only opens after GitHub CI and the Test-Env E2E passed on the verified commit and TEST is deployed (the control plane moves the card). It cannot be forced by a person.'
  }
  /* Evidence and order rules for a HUMAN move (the Board, the card panel, POST /task/update). The control plane moves cards through the gateway, never through
     this door, so none of these can be reached by an event and none has an override. */
  const ORDER = ['clarify', 'design', 'dev_ready', 'dev', 'review', 'test', 'accept', 'done']
  if (target === 'review' && reviewEvidenceMissing(task, evidence) !== '') {
    const missing = reviewEvidenceMissing(task, evidence)
    return evidence === 'code' ? `${missing.replace(/ cannot be moved by hand\.$/, ' cannot be moved by hand')}; a build submitted by its agent moves it.` : missing
  }
  // Pending Acceptance is the Human Gate, and it has an explicit way back (human.rejected, with feedback); Pending Testing has none, so the door does not strand those cards.
  if (from === 'accept' && ORDER.indexOf(target) !== -1 && ORDER.indexOf(target) < ORDER.indexOf(from)) {
    return `This card is in ${LABELS[from] ?? from}. It goes back only through the Human Gate's rejection with feedback (human.rejected), not by moving it.`
  }
  if (target === 'done') {
    return 'A card is completed only by an explicit human release approval from Pending Acceptance, after CI + Test-Env E2E passed and TEST is deployed (human.release_approved). Moving the card to Done does not approve a release, and it cannot be forced with an override.'
  }
  return ''
}
