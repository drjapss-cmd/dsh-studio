// v8 Board Gateway: agents emit events, the control plane validates them deterministically before the board changes.
import assert from 'node:assert/strict'
import test from 'node:test'

import { defaultConfig } from '../src/host/domain.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'
import { EVENTS, GatewayError, applyEvent, applyHeadUpdate, humanMoveBlockers, validateEnvelope } from '../src/host/v8-events.js'
import { EVENT_MAX_BYTES } from '../src/host/v8-contract.js'
import { sha, withProvenReviewers } from './helpers/p02.mjs'

const SHA = sha('head-1')
const SHA2 = sha('head-2')
const MERGE_SHA = sha('merge-1')

function board(taskOverrides = {}, extra = {}) {
  const config = withProvenReviewers(defaultConfig())
  const task = {
    id: 't-1', code: 'DEV-001', title: 'Add date filter', status: 'dev_ready', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [],
    githubPr: { number: 418, url: 'https://github.com/acme/app/pull/418', head_commit_sha: SHA },
    v8: sanitizeV8Card({ card_goal: 'Support date filters', acceptance_criteria: ['invalid date -> 400'], boundaries: { never: 'touch auth' }, ...(taskOverrides.v8 ?? {}) }),
    ...taskOverrides,
  }
  task.v8 = taskOverrides.v8 === undefined ? task.v8 : sanitizeV8Card(taskOverrides.v8)
  return { config, tasks: [task, ...(extra.tasks ?? [])] }
}
const emit = (state, name, payload, source = 'agent', options) => applyEvent(state, { name, payload, source, actor: 'tester' }, options)
const code = fn => { try { fn(); return null } catch (error) { assert.ok(error instanceof GatewayError, String(error?.stack)); return error.code } }
const card = state => state.tasks[0]

function claim(state, job = 'JOB-CODE-API', agent = 'AGT-CODEX-BUILDER', run = 'run-1') {
  return emit(state, 'card.claim', { card_id: 't-1', job_id: job, agent_id: agent, run_id: run }, 'scheduler')
}
function build(state, run = 'run-1', sha = SHA) {
  return emit(state, 'build.submitted', { card_id: 't-1', run_id: run, head_commit_sha: sha, evidence_ref: 'PR #418', dod_exit_code: 0 })
}
function review(state, verdict = 'PASS', agent = 'AGT-GROK-REVIEW', run = 'run-2', sha = SHA, fixes = []) {
  claim(state, 'JOB-CODE-REVIEW', agent, run)
  return emit(state, 'review.verdict', { card_id: 't-1', run_id: run, head_commit_sha: sha, verdict, fixes, agent_id: agent, job_id: 'JOB-CODE-REVIEW' })
}

test('envelope: payloads over 16 KB, unknown events and missing fields are rejected before anything is read', () => {
  const state = board()
  assert.equal(EVENT_MAX_BYTES, 16 * 1024)
  assert.equal(code(() => emit(state, 'build.submitted', { card_id: 't-1', run_id: 'r', head_commit_sha: SHA, evidence_ref: 'x'.repeat(EVENT_MAX_BYTES), dod_exit_code: 0 })), 'payload_too_large')
  assert.equal(code(() => emit(state, 'board.delete', { card_id: 't-1' })), 'unknown_event')
  assert.equal(code(() => emit(state, 'build.submitted', { card_id: 't-1' })), 'missing_fields')
  assert.equal(code(() => validateEnvelope('card.claim', [])), 'bad_payload')
  assert.ok(Object.keys(EVENTS).length >= 11)
})

test('source policy: an agent cannot claim, report CI, deploy, or approve a release; CI cannot approve; only a human can', () => {
  const state = board({ status: 'accept', v8: { ci: { status: 'green', e2e_passed: true } } })
  assert.equal(code(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'bot' }, 'agent')), 'source_not_allowed')
  assert.equal(code(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'bot' }, 'ci')), 'source_not_allowed')
  assert.equal(code(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'agent')), 'source_not_allowed')
  assert.equal(code(() => emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true }, 'agent')), 'source_not_allowed')
  assert.equal(code(() => emit(state, 'card.claim', { card_id: 't-1', job_id: 'JOB-CODE-API', agent_id: 'AGT-CODEX-BUILDER', run_id: 'r' }, 'agent')), 'source_not_allowed')
  assert.equal(card(state).status, 'accept', 'a rejected event changes nothing')
})

test('claim: atomic lease, dependencies, SHA-256 lock, agent/job pairing; the scheduler may supersede only a stale lease', () => {
  const dep = { id: 't-0', code: 'DEV-000', status: 'dev', blocked: null, dependsOn: [], v8: sanitizeV8Card({}), comments: [], history: [] }
  const state = board({ dependsOn: ['t-0'] }, { tasks: [dep] })
  assert.equal(code(() => claim(state)), 'unmet_dependency')
  dep.status = 'done'
  claim(state)
  assert.equal(card(state).status, 'dev', 'claiming a Ready card moves it to In Progress')
  assert.equal(card(state).v8.run_state, 'Running')
  assert.equal(card(state).v8.run_id, 'run-1')
  assert.equal(card(state).v8.builder_agent, 'AGT-CODEX-BUILDER')
  assert.equal(code(() => emit(state, 'card.claim', { card_id: 't-1', job_id: 'JOB-CODE-API', agent_id: 'AGT-CODEX-BUILDER', run_id: 'run-9' }, 'control-plane')), 'already_claimed')
  claim(state, 'JOB-CODE-API', 'AGT-CODEX-BUILDER', 'run-9') // scheduler supersedes a stale lease
  assert.equal(card(state).v8.run_id, 'run-9')
  assert.ok(card(state).v8.prior_run_ids.includes('run-1'))
  const wrong = board()
  assert.equal(code(() => claim(wrong, 'JOB-CODE-API', 'AGT-GROK-REVIEW')), 'agent_not_allowed')
  const locked = board({ v8: { card_sha256: 'deadbeef' } })
  assert.equal(code(() => claim(locked)), 'card_changed', 'the card changed after (or never matched) its SHA-256 lock')
})

test('build.submitted: needs the lease, a green DoD, evidence and a commit; moves to Pending Review bound to the head commit', () => {
  const state = board()
  claim(state)
  assert.equal(code(() => build(state, 'run-other')), 'lease_mismatch')
  assert.equal(code(() => emit(state, 'build.submitted', { card_id: 't-1', run_id: 'run-1', head_commit_sha: SHA, evidence_ref: 'x', dod_exit_code: 1 })), 'dod_failed')
  assert.equal(code(() => emit(state, 'build.submitted', { card_id: 't-1', run_id: 'run-1', head_commit_sha: 'not-a-sha!', evidence_ref: 'x', dod_exit_code: 0 })), 'bad_sha')
  build(state)
  assert.equal(card(state).status, 'review')
  assert.equal(card(state).v8.head_commit_sha, SHA)
  assert.equal(card(state).v8.evidence_ref, 'PR #418')
  assert.equal(card(state).v8.dod_gate.status, 'Passed')
  assert.equal(card(state).v8.run_id, '', 'the lease is released when the card moves on')
})

test('review: cross-family, fresh-context reviewer; a builder (or same family) can never review; the verdict is bound to the exact head commit', () => {
  const state = board()
  claim(state); build(state)
  assert.equal(code(() => claim(state, 'JOB-CODE-REVIEW', 'AGT-CODEX-BUILDER', 'r2')), 'agent_not_allowed')
  const sameFamily = board({ v8: { builder_agent: 'AGT-GROK-REVIEW' }, status: 'review' })
  sameFamily.tasks[0].v8.head_commit_sha = SHA
  assert.equal(code(() => claim(sameFamily, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'r3')), 'self_review')
  claim(state, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'run-2')
  assert.equal(code(() => emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: SHA2, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'stale_sha')
  assert.equal(code(() => emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: SHA, verdict: 'REVISE', fixes: [], agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'no_fixes')
  emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: SHA, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })
  assert.equal(card(state).status, 'test')
  assert.equal(card(state).v8.review.head_commit_sha, SHA)
  assert.equal(card(state).v8.reviewed_by, 'AGT-GROK-REVIEW')
})

test('circuit breaker: 1st REVISE -> fallback model + /revise; 2nd -> JOB-DELIVERY-MGR (no human); 3rd -> Blocked + alert, no further claim', () => {
  const state = board()
  claim(state); build(state)
  const first = review(state, 'REVISE', 'AGT-GROK-REVIEW', 'run-2', SHA, [{ loc: 'api.py:42', msg: 'Missing 400' }])
  assert.equal(card(state).v8.retry_count, 1)
  assert.equal(card(state).status, 'dev', '/revise sends the card back to the builder')
  assert.equal(card(state).v8.revision_count, 1)
  assert.match(card(state).comments.at(-1).body, /\/revise[\s\S]*1\. api\.py:42: Missing 400[\s\S]*fallback model/)
  assert.equal(first.effects.some(effect => effect.type === 'github_comment'), true, '/revise is posted on the PR, bound to the commit')

  claim(state, 'JOB-CODE-API', 'AGT-CODEX-BUILDER', 'run-3'); build(state, 'run-3', SHA2)
  const second = review(state, 'REVISE', 'AGT-CLAUDE-REVIEW', 'run-4', SHA2, [{ loc: 'x', msg: 'still wrong' }])
  assert.equal(card(state).v8.retry_count, 2)
  assert.equal(card(state).v8.current_job_id, 'JOB-DELIVERY-MGR', '2nd failure flips the card to the Delivery Manager')
  assert.equal(card(state).status, 'design')
  assert.equal(card(state).blocked, null, 'humans are not woken yet')
  assert.ok(second.effects.some(effect => effect.type === 'alert' && effect.kind === 'circuit_breaker'))
  assert.deepEqual(card(state).v8.prior_run_ids.slice(-2), ['run-2', 'run-4'])

  // The Delivery Manager rewrites the brief; it goes back through pre-flight, the budget is NOT reset.
  claim(state, 'JOB-DELIVERY-MGR', 'AGT-DELIVERY-MGR', 'run-5')
  emit(state, 'delivery.resolved', { card_id: 't-1', run_id: 'run-5', action: 'rewrite_brief', card_goal: 'Clearer goal', acceptance_criteria: ['a', 'b'], agent_id: 'AGT-DELIVERY-MGR', job_id: 'JOB-DELIVERY-MGR' })
  assert.equal(card(state).status, 'design')
  assert.equal(card(state).v8.card_sha256, '', 'the lock is recomputed by pre-flight')
  assert.equal(card(state).v8.retry_count, 2)
  emit(state, 'preflight.passed', { card_id: 't-1' }, 'control-plane')
  assert.equal(card(state).status, 'dev_ready')
  assert.notEqual(card(state).v8.card_sha256, '')

  claim(state, 'JOB-CODE-API', 'AGT-CODEX-BUILDER', 'run-6'); build(state, 'run-6', SHA)
  const third = review(state, 'REVISE', 'AGT-GROK-REVIEW', 'run-7', SHA, [{ loc: 'x', msg: 'nope' }])
  assert.equal(card(state).v8.retry_count, 3)
  assert.ok(card(state).blocked, 'budget spent: Blocked')
  assert.ok(third.effects.some(effect => effect.type === 'alert' && effect.kind === 'blocked' && effect.level === 'critical'))
  card(state).blocked = null
  card(state).status = 'dev_ready'
  assert.equal(code(() => claim(state, 'JOB-CODE-API', 'AGT-CODEX-BUILDER', 'run-8')), 'circuit_breaker', 'retry_count < 3 is enforced at claim')
})

test('delivery manager: split into 2-5 valid children, or escalate to a human ONLY with a reason', () => {
  const state = board({ status: 'design', v8: { current_job_id: 'JOB-DELIVERY-MGR', retry_count: 2 } })
  claim(state, 'JOB-DELIVERY-MGR', 'AGT-DELIVERY-MGR', 'run-5')
  const base = { card_id: 't-1', run_id: 'run-5', agent_id: 'AGT-DELIVERY-MGR', job_id: 'JOB-DELIVERY-MGR' }
  assert.equal(code(() => emit(state, 'delivery.resolved', { ...base, action: 'split_card', children: [{ title: 'a', card_goal: 'g', acceptance_criteria: ['x'] }] })), 'bad_split')
  assert.equal(code(() => emit(state, 'delivery.resolved', { ...base, action: 'needs_human' })), 'no_reason')
  const out = emit(state, 'delivery.resolved', { ...base, action: 'split_card', children: [{ title: 'a', card_goal: 'g', acceptance_criteria: ['x'] }, { title: 'b', card_goal: 'g', acceptance_criteria: ['y'] }] })
  assert.equal(out.effects[0].type, 'create_children')
  assert.equal(card(state).blocked.until, 'sub-cards-done', 'the parent waits for its sub-cards instead of waking a human')
})

test('Human Gate: only after CI + Test-Env E2E green on the verified commit and a TEST deploy; TEST only; URL lands in evidence_ref', () => {
  const state = board()
  claim(state); build(state); review(state)
  assert.equal(card(state).status, 'test')
  assert.equal(code(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA2, ci_status: 'green', e2e_passed: true }, 'ci')), 'stale_sha')
  // CI green but the E2E suite failed -> counts as a failure and goes back to the builder.
  const red = board(); claim(red); build(red); review(red)
  emit(red, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: false }, 'ci')
  assert.equal(card(red).status, 'dev'); assert.equal(card(red).v8.retry_count, 1)

  // Green: the control plane asks for a TEST deploy (no URL reported by CI) and stays in Pending Testing until it is live.
  const out = emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true, ci_run_url: 'https://github.com/acme/app/actions/runs/1' }, 'ci', { ctx: { deployConfigured: () => true } })
  assert.equal(card(state).status, 'test')
  assert.equal(card(state).v8.deploy.state, 'requested')
  assert.ok(out.effects.some(effect => effect.type === 'test_deploy' && effect.sha === SHA))
  // A deploy result for another environment is refused outright: production is never automatic.
  assert.equal(code(() => emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true, test_deploy_url: 'https://prod.example.com', environment: 'production' }, 'control-plane')), 'not_test_env')
  assert.equal(code(() => emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true, test_deploy_url: 'ftp://nope' }, 'control-plane')), 'bad_deploy_url')
  const done = emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: true, test_deploy_url: 'https://pr-418.test.example.com' }, 'control-plane')
  assert.equal(card(state).status, 'accept', 'Pending Acceptance = Waiting for Human')
  assert.match(card(state).v8.evidence_ref, /https:\/\/pr-418\.test\.example\.com/, 'the TEST URL is stored in evidence_ref')
  const alert = done.effects.find(effect => effect.type === 'alert')
  assert.equal(alert.kind, 'waiting_for_human')
  assert.equal(alert.pr_url, 'https://github.com/acme/app/pull/418')
  assert.equal(alert.head_commit_sha, SHA)
  assert.equal(alert.test_deploy_url, 'https://pr-418.test.example.com')

  // Done is strictly human.
  assert.equal(code(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Alex' }, 'agent')), 'source_not_allowed')
  assert.equal(code(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Mallory' }, 'human', { ctx: { humanName: 'Alex' } })), 'reviewer_mismatch')
  emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Alex', approval_note: 'Verified on TEST', merge_commit_sha: MERGE_SHA }, 'human', { ctx: { humanName: 'Alex' } })
  assert.equal(card(state).status, 'done')
  assert.equal(card(state).v8.approval.reviewed_by, 'Alex')
})

test('a failed TEST deployment rolls the card to Blocked with an incident note and a critical alert (never a silent pass)', () => {
  const state = board()
  claim(state); build(state); review(state)
  emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'ci', { ctx: { deployConfigured: () => true } })
  const out = emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: SHA, deploy_ok: false, error: 'workflow failed' }, 'control-plane')
  assert.equal(card(state).status, 'test')
  assert.match(card(state).blocked.reason, /TEST deployment failed/)
  assert.match(card(state).v8.evidence_ref, /incident: workflow failed/)
  assert.ok(out.effects.some(effect => effect.kind === 'blocked' && effect.level === 'critical'))
})

test('CI green with no TEST deployment configured and none reported blocks the card instead of skipping the gate', () => {
  const state = board()
  claim(state); build(state); review(state)
  const out = emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true }, 'ci', { ctx: { deployConfigured: () => false } })
  assert.equal(card(state).status, 'test')
  assert.ok(card(state).blocked)
  assert.ok(out.effects.some(effect => effect.kind === 'blocked'))
})

test('a failed executable test case stops the card before the Human Gate even when CI says green', () => {
  const state = board()
  claim(state); build(state); review(state)
  emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA, ci_status: 'green', e2e_passed: true, test_deploy_url: 'https://t.example.com' }, 'ci', { ctx: { casesFailed: () => 2 } })
  assert.equal(card(state).status, 'dev')
  assert.equal(card(state).v8.retry_count, 1)
})

test('head commit tracking: a new head voids the review pass and CI result and sends a reviewed card back to review', () => {
  const state = board()
  claim(state); build(state); review(state)
  assert.equal(card(state).status, 'test')
  assert.equal(applyHeadUpdate(card(state), SHA2, 1000, 'GitHub'), true)
  assert.equal(card(state).status, 'review')
  assert.equal(card(state).v8.review.voided, true)
  assert.equal(code(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: SHA2, ci_status: 'green', e2e_passed: true }, 'ci')), 'wrong_column')
  assert.equal(applyHeadUpdate(card(state), SHA2), false, 'no change, no effect')
})

test('events are idempotent: a repeated build.submitted for the same run changes nothing', () => {
  const state = board()
  claim(state)
  build(state)
  const again = build(state)
  assert.equal(again.duplicate, true)
  assert.equal(card(state).status, 'review')
})

test('cancelled cards never move again and are never deleted', () => {
  const state = board()
  emit(state, 'card.cancelled', { card_id: 't-1', reason: 'dropped' }, 'human')
  assert.equal(state.tasks.length, 1, 'evidence is preserved')
  assert.equal(code(() => claim(state)), 'cancelled')
})

test('legacy move path: humans can never drag a card into Pending Acceptance or to Done, with or without an override; ordinary moves still work and nothing is recorded', () => {
  const config = defaultConfig()
  const green = () => sanitizeV8Card({ ci: { status: 'green', e2e_passed: true } })
  const dev = { status: 'dev', v8: sanitizeV8Card({}), history: [] }
  // Pending Acceptance is the Human Gate: the control plane opens it, a person cannot force it - no override argument unlocks it.
  assert.match(humanMoveBlockers(config, dev, 'accept'), /^Pending Acceptance is the Human Gate and only opens after GitHub CI/)
  assert.match(humanMoveBlockers(config, dev, 'accept', 'hotfix approved by CTO'), /^Pending Acceptance is the Human Gate and only opens after GitHub CI/, 'an override reason is ignored')
  assert.match(humanMoveBlockers(config, { status: 'test', v8: green(), history: [] }, 'accept', 'override'), /Human Gate/, 'even with CI + E2E green the person cannot drag it in')
  // Done is reached only by human.release_approved from Pending Acceptance - never by moving the card, even when E2E passed.
  assert.match(humanMoveBlockers(config, { status: 'accept', v8: sanitizeV8Card({}), history: [] }, 'done'), /^A card is completed only by an explicit human release approval/)
  assert.match(humanMoveBlockers(config, { status: 'accept', v8: green(), history: [] }, 'done'), /^A card is completed only by an explicit human release approval/, 'green CI + E2E no longer allows the drag')
  assert.match(humanMoveBlockers(config, { status: 'accept', v8: green(), history: [] }, 'done', 'hotfix approved by CTO'), /^A card is completed only by an explicit human release approval/, 'an override reason is ignored')
  assert.match(humanMoveBlockers({ v8: { enforceEvents: false } }, dev, 'done'), /^A card is completed only by an explicit human release approval/, 'there is no enforceEvents switch to turn the rule off')
  assert.match(humanMoveBlockers({ v8: { enforceEvents: false } }, dev, 'accept'), /Human Gate/, 'there is no enforceEvents switch to turn the rule off')
  // Ordinary moves between non-gate columns are unaffected, as is a no-op move onto the column the card is already in.
  const built = { status: 'dev', v8: sanitizeV8Card({ head_commit_sha: 'a'.repeat(40), dod_gate: { status: 'Passed' } }), history: [] }
  assert.equal(humanMoveBlockers(config, built, 'review'), '', 'a BUILT card (exact head commit + passed definition of done) can be moved to review')
  assert.match(humanMoveBlockers(config, dev, 'review'), /^In review needs the built evidence/, 'an unbuilt card cannot be forced into review by hand')
  assert.equal(humanMoveBlockers(config, dev, 'design'), '')
  assert.match(humanMoveBlockers(config, { status: 'accept', v8: green(), history: [] }, 'dev'), /human\.rejected/, 'going back from the Human Gate is the gate\'s own rejection (human.rejected), not a move')
  assert.equal(humanMoveBlockers(config, { status: 'accept', v8: green(), history: [] }, 'accept'), '')
  // A cancelled card refuses every move.
  assert.match(humanMoveBlockers(config, { status: 'dev', v8: sanitizeV8Card({ cancelled: { at: 1, by: 'tester', reason: 'dropped' } }), history: [] }, 'review'), /cancelled/)
  // The check is a pure refusal: a refused move leaves the card untouched, so no override is recorded.
  const before = JSON.stringify(dev)
  humanMoveBlockers(config, dev, 'done', 'hotfix approved by CTO')
  humanMoveBlockers(config, dev, 'accept', 'hotfix approved by CTO')
  assert.equal(JSON.stringify(dev), before, 'nothing (no override, no history) is written for a refused move')
  assert.deepEqual(dev.history, [])
  assert.equal(dev.override, undefined)
})

test('Design Gate: off by default; pre-flight passes without approval, but a high-risk card is gated either way', () => {
  const state = board({ status: 'design' })
  assert.equal(state.config.design.enabled, false, 'Design Gate is off by default')
  emit(state, 'preflight.passed', { card_id: 't-1' }, 'control-plane')
  assert.equal(card(state).status, 'dev_ready')
  const risky = board({ status: 'design', title: 'Change the billing schema' })
  assert.equal(code(() => emit(risky, 'preflight.passed', { card_id: 't-1' }, 'control-plane')), 'design_gate')
  risky.tasks[0].design = { status: 'approved' }
  emit(risky, 'preflight.passed', { card_id: 't-1' }, 'control-plane')
  assert.equal(card(risky).status, 'dev_ready')
  const gated = board({ status: 'design', v8: { work_type: 'Feature', card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' } } })
  gated.config.design.enabled = true
  assert.equal(code(() => emit(gated, 'preflight.passed', { card_id: 't-1' }, 'control-plane')), 'design_gate', 'gate ON holds a Slow Lane (Feature) card')
  const smallCard = board({ status: 'design' })
  smallCard.config.design.enabled = true
  emit(smallCard, 'preflight.passed', { card_id: 't-1' }, 'control-plane')
  assert.equal(card(smallCard).status, 'dev_ready', 'gate ON still lets a small, low-risk Fast Lane card through')
})
