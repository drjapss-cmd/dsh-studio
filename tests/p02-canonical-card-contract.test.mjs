// P02 canonical card contract and non-bypassable safety: the PURE rules and the gateway that enforces them. Everything here is deterministic and
// local (no clock, no randomness, no provider, integration, webhook, migration, deployment or external-service call). The HTTP write paths
// (create / update / import / split / children / delete / cancel / concurrency) are in tests/p02-write-paths.test.mjs.
//
// Numbers in the test names are the numbers of the P02 "Focused tests" list.
import assert from 'node:assert/strict'
import test from 'node:test'

import { existsSync, readFileSync } from 'node:fs'
import {
  CANONICAL_KINDS, FROZEN_KINDS, ITEM_TYPES, LEGACY_TYPE_MAP, LINK_KIND_IDS, MAX_DEPTH, PROVENANCE, PROVENANCE_DECISIONS, ROOT_KINDS, RUN_STATE_KEYS, canonicalType,
  childKindsAllowedUnder, isRunRef, isSha40, mayAutoRetry, parentKindAllowed,
} from '../src/host/card-contract.js'
import {
  RelationError, checkDependencies, checkLinks, checkOriginRun, checkPlacement, depthOf, heymogulView, openBlockers, rootKindFor, subtreeHeight,
} from '../src/host/card-graph.js'
import { AUTO_ACCEPT_ENABLED, autoAcceptAllowed, exemptFromDesignGate, intakeScreenText, requiredHandling, routeLane, securityPending, securityReason } from '../src/host/execution-policy.js'
import {
  evidenceCurrent, invalidateOnHeadMove, reviewerMemoryProblem, reviewerMemoryStatus, sameCommit, separationProblem, shaProblem, writeSetViolations,
} from '../src/host/evidence-gates.js'
import { BOARD_PROJECTION, STATE_KEYS, breakerAction, humanMoveRefusal, projectionOf } from '../src/host/workflow-engine.js'
import { defaultConfig } from '../src/host/domain.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'
import { sanitizeV8Config } from '../src/host/v8-contract.js'
import { ITEM_TYPES as PUBLIC_ITEM_TYPES } from '../src/host/card-graph.js'
import { GatewayError, applyEvent, applyHeadUpdate } from '../src/host/v8-events.js'
import { providerProof, sha, withProvenReviewers } from './helpers/p02.mjs'

const itemTypesPublic = () => PUBLIC_ITEM_TYPES
const card = (id, type, extra = {}) => ({ id, code: id.toUpperCase(), title: `Card ${id}`, type, status: 'dev', parent: '', dependsOn: [], links: [], project: 'p1', ...extra })
const codeOf = fn => { try { fn(); return null } catch (error) { assert.ok(error instanceof RelationError || error instanceof GatewayError, String(error?.stack)); return error.code } }

/* ═══ 1. Every allowed and forbidden parent combination ═══════════════════════════════════════════════════════════════════════════════════ */

/** One card of each canonical kind, wired so every kind can be used as a parent: roots first, then the chain beneath them. */
function zoo() {
  return [
    card('proc', 'process'), card('camp', 'campaign'),
    card('req', 'request'),
    card('idea', 'idea'), card('epic', 'epic'), card('feat', 'feature', { parent: 'epic' }), card('story', 'story', { parent: 'feat' }),
    card('bug', 'bug'), card('spike', 'spike'), card('task', 'task', { parent: 'story' }),
  ]
}
// Parent KINDS for the NINE kinds the canonical registry defines (parity spec 8.1 / `work_item_types.allowed_parent_types`). 'pm_project' = no parent card
// (directly under the project root). `request` is NOT in this table: the registry never defines it (see HEYMOGUL_DECISIONS below).
const CANONICAL_MATRIX = {
  process: [], campaign: [],
  idea: ['pm_project', 'process', 'campaign'],
  epic: ['pm_project', 'campaign'],
  feature: ['pm_project', 'epic', 'campaign'],
  story: ['pm_project', 'epic', 'feature', 'process', 'campaign', 'request'],
  bug: ['pm_project', 'epic', 'feature', 'campaign'],
  spike: ['pm_project', 'epic', 'feature', 'campaign'],
  task: ['feature', 'story', 'process', 'campaign', 'request'],
}
// Placement rules that are HEYMOGUL PRODUCT DECISIONS, accepted by the owner 2026-12-13 because the canonical extract is silent. NOT source-derived facts.
const HEYMOGUL_DECISIONS = { request: ['pm_project'] }
const MATRIX = { ...CANONICAL_MATRIX, ...HEYMOGUL_DECISIONS }
const CARD_FOR = { process: 'proc', campaign: 'camp', request: 'req', idea: 'idea', epic: 'epic', feature: 'feat', story: 'story', bug: 'bug', spike: 'spike', task: 'task' }

test('1. parent matrix: all 110 kind x parent combinations; nine kinds equal the canonical registry, request equals the HeyMogul decision', () => {
  const tasks = zoo()
  let combinations = 0
  for (const child of Object.keys(MATRIX)) {
    for (const parentKind of ['pm_project', ...Object.keys(CARD_FOR)]) {
      const isRoot = child === 'process' || child === 'campaign'
      // a root kind has no parent at all: standing alone is what it IS (allowed), and any parent card is refused
      const expected = isRoot ? parentKind === 'pm_project' : MATRIX[child].includes(parentKind)
      const ref = parentKind === 'pm_project' ? '' : CARD_FOR[parentKind]
      const code = codeOf(() => checkPlacement(tasks, { id: '', type: child, project: 'p1' }, ref))
      combinations += 1
      if (expected) assert.equal(code, null, `${child} under ${parentKind} must be ALLOWED`)
      else assert.ok(code !== null, `${child} under ${parentKind} must be REFUSED`)
    }
  }
  assert.equal(combinations, 10 * 11, 'all 110 combinations were exercised')
  // the pure predicate agrees with the placement check for every pair
  for (const child of Object.keys(MATRIX)) for (const parent of ['pm_project', ...Object.keys(CARD_FOR)]) assert.equal(parentKindAllowed(child, parent), MATRIX[child].includes(parent), `${child}/${parent}`)
  assert.equal(parentKindAllowed('process', 'pm_project'), false, 'a root kind lists no allowed parent kinds')
  assert.deepEqual(ITEM_TYPES.map(entry => entry.id).sort(), Object.keys(MATRIX).sort(), 'the contract defines exactly these ten kinds')
})

test('1. provenance: nine kinds are the canonical registry, `request` alone is a HeyMogul decision, and every row says which it is', () => {
  assert.deepEqual([...PROVENANCE_DECISIONS], ['request'], 'exactly one placement rule is a HeyMogul decision rather than a source-derived fact')
  assert.deepEqual([...CANONICAL_KINDS].sort(), Object.keys(CANONICAL_MATRIX).sort())
  assert.equal(CANONICAL_KINDS.length + PROVENANCE_DECISIONS.length, ITEM_TYPES.length)
  for (const entry of ITEM_TYPES) assert.ok(Object.values(PROVENANCE).includes(entry.provenance), `${entry.id} declares its provenance`)
  for (const [kind, parents] of Object.entries(CANONICAL_MATRIX)) {
    const entry = ITEM_TYPES.find(item => item.id === kind)
    assert.equal(entry.provenance, PROVENANCE.canonical, kind)
    assert.deepEqual([...entry.parents].sort(), [...parents].sort(), `${kind}: placement equals the canonical registry`)
  }
  const request = ITEM_TYPES.find(item => item.id === 'request')
  assert.equal(request.provenance, PROVENANCE.decision)
  assert.deepEqual([...request.parents], HEYMOGUL_DECISIONS.request)
  // the public list the forms read carries the same flag, so a UI or doc can say "proposed HeyMogul rule" without guessing
  assert.equal(itemTypesPublic().find(entry => entry.id === 'request').provenance, PROVENANCE.decision)
  assert.equal(itemTypesPublic().find(entry => entry.id === 'epic').provenance, PROVENANCE.canonical)
})

const EXTRACT = '/Users/mogulos/mogul-os/.kimi-work/runtime-agent-20261211/card-schema-extract-20261212/20261020030000_pm1_work_items_core.sql'
test('1. the contract equals the canonical SQL extract row by row, and the extract never defines `request` (which is why it is a HeyMogul decision)',
  { skip: existsSync(EXTRACT) ? false : `the canonical extract is not on this machine (${EXTRACT}); the provenance test above still pins the same table` },
  () => {
    const sql = readFileSync(EXTRACT, 'utf8')
    const rows = new Map([...sql.matchAll(/\(\s*'([a-z_]+)'\s*,\s*'(?:pm_project|pm_item)'\s*,\s*null\s*,\s*null\s*,\s*(?:true|false)\s*,\s*(?:true|false)\s*,\s*(?:null|'[^']*')\s*,\s*'(\[[^']*\])'/g)].map(match => [match[1], JSON.parse(match[2])]))
    assert.ok(rows.size >= 9, `parsed ${rows.size} registry rows from the extract`)
    for (const [kind, parents] of Object.entries(CANONICAL_MATRIX)) {
      if (kind === 'process' || kind === 'campaign') assert.deepEqual(rows.get(kind), [], `${kind} is a root in the extract`)
      else assert.deepEqual([...(rows.get(kind) ?? ['<missing>'])].sort(), [...parents].sort(), `${kind}: the extract and the contract agree`)
    }
    assert.equal(rows.has('request'), false, 'the extract has no registry row for request, so its own placement cannot be source-derived')
    assert.ok(rows.get('story').includes('request') && rows.get('task').includes('request'), 'the extract does name request as a PARENT of story and task')
  })

test('1. roots: a process / campaign is a root with no parent; the root kind is inherited down the chain', () => {
  const tasks = [card('p', 'process'), card('s', 'story', { parent: 'p' }), card('t', 'task', { parent: 's' }), card('e', 'epic'), card('f', 'feature', { parent: 'e' })]
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'process' }, 'e')), 'root_has_no_parent')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'campaign' }, 'p')), 'root_has_no_parent')
  assert.equal(rootKindFor(tasks, tasks[0]), 'process')
  assert.equal(rootKindFor(tasks, tasks[2]), 'process', 'a task under a story under a process lives under the process root')
  assert.equal(rootKindFor(tasks, tasks[4]), 'pm_project', 'a feature under an epic lives under the project root')
  assert.deepEqual([...ROOT_KINDS], ['pm_project', 'process', 'campaign'])
  // a card cannot claim a different root than its parent chain gives it, and a non-project root needs a parent card
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'story', rootType: 'process' }, '')), 'root_requires_parent')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'task', rootType: 'campaign' }, 's')), 'cross_root_move')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'task', rootType: 'process' }, 's')), null)
  assert.equal(checkPlacement(tasks, { id: '', type: 'task' }, 's').rootKind, 'process')
  // cross-project move
  const other = [card('a', 'epic', { project: 'p1' }), card('b', 'feature', { project: 'p2' })]
  assert.equal(codeOf(() => checkPlacement(other, { id: '', type: 'story', project: 'p1' }, 'b')), 'cross_project_move')
})

test('1. request is distinct intake: never reached by editing another card\'s type, and never changed into something else without the intake function', () => {
  const tasks = [card('r', 'request'), card('s', 'story')]
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 's', type: 'request' }, '', { previous: { type: 'story' } })), 'request_kind_function_only')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 'r', type: 'story' }, '', { previous: { type: 'request' } })), 'request_kind_function_only')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 'r', type: 'story' }, '', { previous: { type: 'request' }, viaIntakeFunction: true })), null, 'the intake function may do it')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'request' }, '')), null, 'a request can be filed under the project')
})

test('1. frozen vocabulary: process_run and subtask are never card kinds; requirement/dev/test/ops/design exist only behind the explicit legacy map', () => {
  assert.deepEqual([...FROZEN_KINDS].sort(), ['process_run', 'subtask'])
  for (const frozen of FROZEN_KINDS) {
    assert.equal(canonicalType(frozen).type, '', `${frozen} never resolves`)
    assert.ok(['frozen_kind', 'unknown_type'].includes(codeOf(() => checkPlacement([], { id: '', type: frozen }, ''))), frozen)
    assert.ok(!ITEM_TYPES.some(entry => entry.id === frozen))
  }
  assert.deepEqual(LEGACY_TYPE_MAP, { requirement: 'story', dev: 'story', design: 'spike', test: 'story', ops: 'story' })
  for (const [legacy, mapped] of Object.entries(LEGACY_TYPE_MAP)) {
    const resolved = canonicalType(legacy)
    assert.deepEqual([resolved.type, resolved.legacy, resolved.from], [mapped, true, legacy])
    assert.ok(!ITEM_TYPES.some(entry => entry.id === legacy), `${legacy} is not a canonical kind`)
    // a legacy card is judged by its canonical kind: story under project is fine, and it can parent whatever a story can parent
    assert.equal(codeOf(() => checkPlacement([], { id: '', type: legacy }, '')), null, `${legacy} standalone is placed like ${mapped}`)
  }
  assert.equal(codeOf(() => checkPlacement([card('l', 'requirement')], { id: '', type: 'task' }, 'l')), null, 'a task under a legacy requirement card (a story) is fine')
  assert.deepEqual(childKindsAllowedUnder('story'), ['story', 'task'].filter(kind => parentKindAllowed(kind, 'story')))
  assert.deepEqual(childKindsAllowedUnder('task'), [], 'a task can parent nothing')
})

test('1. a process_run is never a parent: a run-looking reference is refused with the explanation, and a real run record cannot be a card', () => {
  assert.equal(codeOf(() => checkPlacement([card('p', 'process')], { id: '', type: 'task' }, 'process_run-1042')), 'process_run_parent')
  assert.equal(codeOf(() => checkPlacement([card('p', 'process')], { id: '', type: 'task' }, 'run-1042')), 'process_run_parent')
  // the legitimate way: the card keeps the process as its parent and REFERENCES the run, set once
  assert.equal(codeOf(() => checkPlacement([card('p', 'process')], { id: '', type: 'task' }, 'p')), null)
  assert.equal(checkOriginRun('', 'run-1042'), 'run-1042')
  assert.equal(checkOriginRun('run-1042', 'run-1042'), 'run-1042', 'the same value is not a change')
  assert.equal(codeOf(() => checkOriginRun('run-1042', 'run-9')), 'origin_run_immutable')
  assert.equal(codeOf(() => checkOriginRun('', 'has spaces')), 'bad_origin_run')
  assert.equal(codeOf(() => checkOriginRun('', '../x')), 'bad_origin_run')
  assert.equal(isRunRef('run-1042'), true)
  assert.equal(isRunRef(''), false)
  assert.equal(heymogulView([], { id: 't', originProcessRunId: 'run-1042', dependsOn: [], links: [] }).origin_process_run_id, 'run-1042')
})

/* ═══ 2. Self-parent, parent cycle and excess depth ═══════════════════════════════════════════════════════════════════════════════════════ */

test('2. self-parent, parent cycle and unknown parent are refused with distinct codes; an ordinary re-parent is accepted', () => {
  const tasks = [card('e', 'epic'), card('f', 'feature', { parent: 'e' }), card('s', 'story', { parent: 'f' })]
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 'f', type: 'feature' }, 'f')), 'self_parent')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 'e', type: 'epic' }, 's')), 'parent_cycle', 'the epic under its own grandchild')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 'e', type: 'epic' }, 'f')), 'parent_cycle', 'the epic under its own child')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 's', type: 'story' }, 'ghost')), 'unknown_parent')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: 's', type: 'story' }, 'e')), null, 'story re-parented from feature to its epic')
})

test('2. depth: the root is level 1, the ceiling is 8, and a child beneath a level-8 card is refused', () => {
  assert.equal(MAX_DEPTH, 8)
  assert.equal(depthOf([card('e0', 'epic')], card('e0', 'epic')), 2, 'an epic directly under a project is at level 2 (the project root is level 1)')
  assert.equal(depthOf([card('p0', 'process')], card('p0', 'process')), 1, 'a process is itself a root')
  // levels: project root 1, then each card one deeper. 7 cards deep puts the last at level 8.
  const kinds = ['epic', 'feature', 'story', 'story', 'story', 'story', 'story']
  const tasks = kinds.map((kind, index) => card(`d${index + 1}`, kind, { parent: index === 0 ? '' : `d${index}` }))
  assert.equal(depthOf(tasks, tasks[6]), 8)
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'task' }, 'd7')), 'depth_ceiling_exceeded', 'the new task would be level 9')
  assert.equal(codeOf(() => checkPlacement(tasks, { id: '', type: 'task' }, 'd6')), null, 'level 8 is allowed')
  // moving a subtree under a deep parent counts the height of what moves
  const sub = [card('top', 'feature', { project: 'p1' }), card('mid', 'story', { parent: 'top' }), card('leaf', 'task', { parent: 'mid' })]
  assert.equal(subtreeHeight(sub, 'top'), 3)
  const target = [...tasks, ...sub]
  assert.equal(codeOf(() => checkPlacement(target, { id: 'top', type: 'feature' }, 'd5')), 'parent_type_not_allowed', 'feature cannot sit under a story anyway')
  const deepEpics = [card('x1', 'epic'), ...['feature', 'story'].map((kind, i) => card(`x${i + 2}`, kind, { parent: `x${i + 1}` }))]
  assert.equal(codeOf(() => checkPlacement([...deepEpics, ...sub], { id: 'mid', type: 'story' }, 'x2')), null, 'a shallow move is fine')
})

/* ═══ 3. Dependencies: cycle, unknown blocker, cancelled blocker, replacement ═════════════════════════════════════════════════════════════ */

test('3. dependency cycle (direct and transitive), self-edge, unknown blocker and ancestor deadlock are all refused', () => {
  const tasks = [card('a', 'story'), card('b', 'story', { dependsOn: ['a'] }), card('c', 'story', { dependsOn: ['b'] }), card('p', 'feature'), card('k', 'task', { parent: 'p' })]
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['b'])), 'dependency_cycle')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['c'])), 'dependency_cycle', 'transitive a -> c -> b -> a')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['a'])), 'self_dependency')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['ghost'])), 'unknown_dependency')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'k' }, ['p'])), 'ancestor_dependency')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: '', parentId: 'p' }, ['p'])), 'ancestor_dependency', 'a card being created under p cannot depend on p')
  assert.deepEqual(checkDependencies(tasks, { id: 'c' }, ['a', 'A', 'a']), ['a'], 'codes resolve, duplicates collapse')
  assert.deepEqual(checkDependencies(tasks, { id: 'a' }, []), [], 'removing every blocker is allowed')
})

test('3. a MISSING or CANCELLED blocker stays OPEN until the edge is removed or replaced (fail closed)', () => {
  const done = card('done', 'story', { status: 'done' })
  const cancelled = card('gone', 'story', { status: 'dev', v8: { cancelled: { at: 1, by: 'u', reason: 'x' } } })
  const cancelledAfterDone = card('weird', 'story', { status: 'done', v8: { cancelled: { at: 1, by: 'u', reason: 'x' } } })
  const dependant = card('d', 'story', { dependsOn: ['done', 'gone', 'ghost', 'weird'] })
  const tasks = [done, cancelled, cancelledAfterDone, dependant]
  assert.deepEqual(openBlockers(tasks, dependant).map(entry => [entry.id, entry.reason]), [['gone', 'cancelled'], ['ghost', 'missing'], ['weird', 'cancelled']], 'cancelled wins even over a Done column; the Done blocker is satisfied')
  // replacing the edge: pointing at the Done card only releases the dependant
  assert.deepEqual(openBlockers(tasks, { ...dependant, dependsOn: ['done'] }), [])
  assert.deepEqual(openBlockers(tasks, { ...dependant, dependsOn: [] }), [], 'removing the edge releases it too')
  assert.deepEqual(checkDependencies(tasks, { id: 'd' }, ['done']), ['done'], 'replacement through the validator is accepted')
  assert.deepEqual(openBlockers(tasks, { ...dependant, dependsOn: ['gone'] }).map(entry => entry.reason), ['cancelled'], 'a cancelled blocker never completes')
})

test('3. the claim path and the scheduler use the SAME blocker calculation', async () => {
  const { waitingFor } = await import('../src/host/dispatch-order.js')
  const blockers = [card('ok', 'story', { status: 'done' }), card('cx', 'story', { status: 'dev', v8: { cancelled: { at: 1, by: 'u', reason: 'x' } } }), card('wip', 'story', { status: 'dev' })]
  const dependant = card('d', 'story', { dependsOn: ['ok', 'cx', 'wip', 'ghost'] })
  const all = [...blockers, dependant]
  const fromGraph = openBlockers(all, dependant).map(entry => entry.id).sort()
  assert.deepEqual(waitingFor(dependant, all).sort(), fromGraph, 'the scheduler waits for exactly the cards the claim path calls open')
  assert.deepEqual(waitingFor(dependant, new Map(all.map(entry => [entry.id, entry]))).sort(), fromGraph, 'also when given a Map')
  assert.deepEqual(fromGraph, ['cx', 'ghost', 'wip'])
})

/* ═══ 4. Typed links ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

test('4. all five typed non-blocking links are accepted; self, duplicate, unknown kind and unknown target are refused', () => {
  assert.deepEqual([...LINK_KIND_IDS], ['relates_to', 'discovered_from', 'follow_on_of', 'duplicates', 'supersedes'])
  const tasks = [card('a', 'story'), card('b', 'story')]
  const all = LINK_KIND_IDS.map(kind => ({ kind, target: 'b' }))
  assert.deepEqual(checkLinks(tasks, { id: 'a' }, all).map(link => link.kind), [...LINK_KIND_IDS], 'each of the five kinds to the same target is a distinct link')
  assert.deepEqual(checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'B' }, { kind: 'relates_to', target: 'b' }]), [{ kind: 'relates_to', target: 'b' }], 'a duplicate (kind, target) collapses; codes resolve')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'a' }])), 'self_link')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'blocks', target: 'b' }])), 'bad_link_kind', 'blocking is dependsOn, not a link kind')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'ghost' }])), 'unknown_link_target')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, Array.from({ length: 31 }, () => ({ kind: 'relates_to', target: 'b' })))), 'too_many_links', 'the cap counts the raw entries sent')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, Array.from({ length: 30 }, () => ({ kind: 'relates_to', target: 'b' })))), null, 'exactly the cap is fine')
})

test('4. typed links never block: a card linked to an open card is not held', () => {
  const tasks = [card('a', 'story', { links: [{ kind: 'follow_on_of', target: 'b' }] }), card('b', 'story', { status: 'dev' })]
  assert.deepEqual(openBlockers(tasks, tasks[0]), [])
  const view = heymogulView(tasks, tasks[0])
  assert.deepEqual(view.links, [{ kind: 'follow_on_of', source_item_id: 'a', target_item_id: 'b' }])
  assert.deepEqual(view.edges, [])
})

/* ═══ 6. Fast Lane cannot bypass required handling ═══════════════════════════════════════════════════════════════════════════════════════ */

const briefCard = (title, v8 = {}, extra = {}) => ({ id: 't-1', title, type: 'task', status: 'design', project: 'p1', tags: [], v8: sanitizeV8Card({ card_goal: 'a goal here', acceptance_criteria: ['one'], boundaries: { never: 'x' }, ...v8 }), ...extra })

test('6. an explicit Fast Lane never suppresses required handling: regulated, PHI, security, auth, migration, harness and high-risk all force Slow Lane and the review', () => {
  const regulated = { projects: [{ id: 'p1', project_regulated: true }] }
  const cases = [
    ['regulated project', briefCard('Rename a label', { execution_lane: 'Fast Lane' }), regulated],
    ['PHI wording', briefCard('Export PHI for a patient', { execution_lane: 'Fast Lane' }), {}],
    ['HIPAA wording', briefCard('HIPAA audit view', { execution_lane: 'Fast Lane' }), {}],
    ['security wording', briefCard('Security headers', { execution_lane: 'Fast Lane' }), {}],
    ['database migration', briefCard('Add a database migration for tags', { execution_lane: 'Fast Lane' }), {}],
    ['auth', briefCard('Fix OAuth callback', { execution_lane: 'Fast Lane' }), {}],
    ['harness', briefCard('Tune the harness retry', { execution_lane: 'Fast Lane' }), {}],
    ['high risk', briefCard('Change the billing schema', { execution_lane: 'Fast Lane', risk: 'high' }), {}],
  ]
  for (const [label, task, config] of cases) {
    const routed = routeLane(task, { config })
    assert.equal(routed.lane, 'Slow Lane', `${label}: lane`)
    assert.equal(routed.overridden, true, `${label}: the explicit Fast Lane is reported as refused`)
    assert.match(routed.reason, /^Fast Lane refused: /, label)
    assert.notEqual(securityReason(task, config), '', `${label}: a security review is owed`)
    assert.equal(securityPending(task, config), true, `${label}: still pending without a PASS`)
    assert.equal(exemptFromDesignGate(task, config), false, `${label}: never exempt from the Design Gate`)
    assert.ok(requiredHandling(task, config).length > 0, label)
  }
  // negative control: genuinely small, unflagged work keeps its explicit Fast Lane
  const small = briefCard('Fix typo in the export header', { execution_lane: 'Fast Lane' })
  assert.deepEqual(routeLane(small, { config: {} }), { lane: 'Fast Lane', reason: 'set on the card', overridden: false })
  assert.equal(securityReason(small, {}), '')
  assert.equal(exemptFromDesignGate(small, {}), true)
})

// Mandatory triggers: nothing can switch these off. Each is a [label, card, config-extras] row.
const MANDATORY = [
  ['regulated project', briefCard('Rename a label', { execution_lane: 'Fast Lane' }), { projects: [{ id: 'p1', project_regulated: true }] }],
  ['PHI wording', briefCard('Export PHI for a patient', { execution_lane: 'Fast Lane' }), {}],
  ['HIPAA wording', briefCard('HIPAA audit view', { execution_lane: 'Fast Lane' }), {}],
  ['authentication (auth)', briefCard('Add auth to the export route', { execution_lane: 'Fast Lane' }), {}],
  ['authentication (OAuth)', briefCard('Fix OAuth callback', { execution_lane: 'Fast Lane' }), {}],
  ['authentication (login)', briefCard('Rework the login form', { execution_lane: 'Fast Lane' }), {}],
  ['database migration', briefCard('Add a database migration for tags', { execution_lane: 'Fast Lane' }), {}],
  ['schema migration', briefCard('Schema migration for owners', { execution_lane: 'Fast Lane' }), {}],
  ['harness', briefCard('Tune the harness retry', { execution_lane: 'Fast Lane' }), {}],
  ['high risk', briefCard('Rename a label', { execution_lane: 'Fast Lane', risk: 'high' }), {}],
]

test('6. securityReview=false + an explicit Fast Lane: EVERY mandatory trigger still forces Slow Lane, the review, and the Design Gate', () => {
  const off = extra => ({ ...extra, v8: { securityReview: false } })
  for (const [label, task, extra] of MANDATORY) {
    const config = off(extra)
    const routed = routeLane(task, { config })
    assert.deepEqual([routed.lane, routed.overridden], ['Slow Lane', true], `${label}: lane`)
    assert.match(routed.reason, /^Fast Lane refused: /, label)
    assert.notEqual(securityReason(task, config), '', `${label}: a security review is owed even with the switch off`)
    assert.equal(securityPending(task, config), true, `${label}: pending until a PASS`)
    assert.equal(exemptFromDesignGate(task, config), false, `${label}: never exempt from the Design Gate`)
    assert.ok(requiredHandling(task, config).every(trigger => trigger.always === true), `${label}: only mandatory triggers survive the switch`)
  }
  // control: the same cards with the switch ON are also refused (the switch changes nothing for mandatory triggers)
  for (const [label, task, extra] of MANDATORY) assert.equal(routeLane(task, { config: { ...extra, v8: { securityReview: true } } }).lane, 'Slow Lane', `${label} (switch on)`)
})

test('6. the ONLY optional trigger is the generic word "security": the switch relaxes it, and then an explicit Fast Lane is honoured', () => {
  const task = briefCard('Tidy the security headers', { execution_lane: 'Fast Lane' })
  assert.equal(securityReason(task, { v8: { securityReview: true } }) !== '', true, 'switch on: reviewed')
  assert.equal(routeLane(task, { config: { v8: { securityReview: true } } }).lane, 'Slow Lane', 'switch on: Slow Lane')
  assert.equal(securityReason(task, { v8: { securityReview: false } }), '', 'switch off: not reviewed')
  assert.deepEqual(routeLane(task, { config: { v8: { securityReview: false } } }), { lane: 'Fast Lane', reason: 'set on the card', overridden: false }, 'switch off: the explicit Fast Lane is honoured')
  assert.equal(exemptFromDesignGate(task, { v8: { securityReview: false } }), true)
  // a card that is BOTH optional-security and mandatory (security + login) is still mandatory
  const both = briefCard('Security review of the login form', { execution_lane: 'Fast Lane' })
  assert.equal(routeLane(both, { config: { v8: { securityReview: false } } }).lane, 'Slow Lane')
  assert.match(securityReason(both, { v8: { securityReview: false } }), /login/)
})

test('6. end to end through the gateway: with securityReview=false and an explicit Fast Lane, a mandatory card is held for JOB-SEC-HIPAA and the optional one reaches testing', () => {
  const run = (title, extra = {}) => {
    const config = withProvenReviewers(defaultConfig())
    config.v8.securityReview = false
    if (extra.regulated) config.projects = [{ id: 'p1', project_regulated: true }]
    const state = { config, tasks: [{ id: 't-1', code: 'DEV-001', title, status: 'design', role: 'architect', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [], type: 'story', project: extra.regulated ? 'p1' : '', design: { status: 'approved' },
      v8: sanitizeV8Card({ card_goal: 'a goal here', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Fast Lane', ...(extra.risk ? { risk: 'high' } : {}) }) }] }
    const emit = (name, payload, source = 'agent') => applyEvent(state, { name, payload, source, actor: 't' })
    const head = sha(`head-${title}`)
    emit('preflight.passed', { card_id: 't-1' }, 'control-plane')
    emit('card.claim', { card_id: 't-1', job_id: 'JOB-CODE-API', agent_id: 'AGT-CODEX-BUILDER', run_id: 'r1' }, 'scheduler')
    emit('build.submitted', { card_id: 't-1', run_id: 'r1', head_commit_sha: head, evidence_ref: 'PR', dod_exit_code: 0 })
    emit('card.claim', { card_id: 't-1', job_id: 'JOB-CODE-REVIEW', agent_id: 'AGT-GROK-REVIEW', run_id: 'r2' }, 'scheduler')
    emit('review.verdict', { card_id: 't-1', run_id: 'r2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })
    return state.tasks[0]
  }
  for (const [title, extra] of [['Export PHI for a patient'], ['Fix OAuth callback'], ['Rework the login form'], ['Add a database migration for tags'], ['Tune the harness retry'], ['Rename a label', { regulated: true }], ['Rename a label', { risk: true }]]) {
    const result = run(title, extra)
    assert.equal(result.status, 'review', `${title}: held in Pending Review`)
    assert.equal(result.v8.current_job_id, 'JOB-SEC-HIPAA', `${title}: the security review is next`)
    assert.equal(result.v8.execution_lane, 'Slow Lane', `${title}: stored as Slow Lane`)
  }
  assert.equal(run('Tidy the security headers').status, 'test', 'the optional generic trigger is relaxed by the switch')
})

test('6. through the gateway: preflight stores Slow Lane for a flagged card that asked for Fast, and the code-review PASS routes it to JOB-SEC-HIPAA, not to testing', () => {
  const config = withProvenReviewers(defaultConfig())
  const state = {
    config,
    tasks: [{ id: 't-1', code: 'DEV-001', title: 'Export PHI', status: 'design', role: 'architect', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [], type: 'story', project: '',
      design: { status: 'approved' }, // a PHI card is high risk: its design is approved before pre-flight (the Design Gate is not what this test is about)
      v8: sanitizeV8Card({ card_goal: 'Export patient data', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Fast Lane' }) }],
  }
  const emit = (name, payload, source = 'agent') => applyEvent(state, { name, payload, source, actor: 't' })
  emit('preflight.passed', { card_id: 't-1' }, 'control-plane')
  assert.equal(state.tasks[0].v8.execution_lane, 'Slow Lane', 'the stored lane is Slow: the explicit Fast request was refused')
  assert.match(state.tasks[0].history.at(-1).note, /Fast Lane refused/)
  const head = sha('head-1')
  emit('card.claim', { card_id: 't-1', job_id: 'JOB-CODE-API', agent_id: 'AGT-CODEX-BUILDER', run_id: 'r1' }, 'scheduler')
  emit('build.submitted', { card_id: 't-1', run_id: 'r1', head_commit_sha: head, evidence_ref: 'PR', dod_exit_code: 0 })
  emit('card.claim', { card_id: 't-1', job_id: 'JOB-CODE-REVIEW', agent_id: 'AGT-GROK-REVIEW', run_id: 'r2' }, 'scheduler')
  emit('review.verdict', { card_id: 't-1', run_id: 'r2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })
  assert.equal(state.tasks[0].status, 'review', 'held in Pending Review')
  assert.equal(state.tasks[0].v8.current_job_id, 'JOB-SEC-HIPAA', 'the security review is next')
})

/* ═══ 7 (pure half). The complete intake payload is what gets screened ═══════════════════════════════════════════════════════════════════ */

test('7. the screened text is the COMPLETE untrusted payload; ids and flags are not text', () => {
  const marker = field => `SECRET-${field}`
  const payload = {
    title: marker('title'), requirement: marker('requirement'), tags: [marker('tag')], owner: marker('owner'), expert: marker('expert'),
    v8: { card_goal: marker('goal'), acceptance_criteria: [{ text: marker('criterion') }, marker('plain-criterion')], boundaries: { always: marker('always'), ask: marker('ask'), never: marker('never') }, context_tags: [marker('ctx')] },
    checklist: [{ text: marker('check') }], handoff: { decision: marker('handoff'), risks: marker('risk') },
    artifacts: [{ title: marker('art-title'), content: marker('art-body') }], cases: [{ title: marker('case') }],
    // not text: must not be screened, and a caller-supplied `screened` flag is not text either
    screened: true, id: 't-1', by: 'someone', project: 'p1', parent: 'x', dependsOn: ['y'], priority: 'normal', order: 3, blocked: false,
  }
  const text = intakeScreenText(payload)
  for (const field of ['title', 'requirement', 'tag', 'owner', 'expert', 'goal', 'criterion', 'plain-criterion', 'always', 'ask', 'never', 'ctx', 'check', 'handoff', 'risk', 'art-title', 'art-body', 'case']) {
    assert.ok(text.includes(marker(field)), `the screen sees ${field}`)
  }
  assert.ok(!text.includes('someone'), 'the actor is not content')
  assert.equal(intakeScreenText(null), '')
  assert.ok(intakeScreenText({ title: 'x'.repeat(500_000) }).length <= 200_000, 'bounded')
})

/* ═══ 8. Short, uppercase, malformed and stale SHAs ══════════════════════════════════════════════════════════════════════════════════════ */

test('8. only a full lowercase 40-hex SHA is a commit binding; every other shape is refused with its own reason', () => {
  const good = sha('x')
  assert.equal(isSha40(good), true)
  assert.equal(shaProblem(good), '')
  const bad = {
    short7: good.slice(0, 7), short12: good.slice(0, 12), short39: good.slice(0, 39), long41: `${good}0`, sha256: good + good.slice(0, 24),
    upper: good.toUpperCase(), mixed: `${good.slice(0, 20)}${good.slice(20).toUpperCase()}`, padded: ` ${good}`, trailing: `${good}\n`, nonhex: `${good.slice(0, 39)}g`,
    empty: '', word: 'main', injection: 'abc123; rm -rf /', number: 1234, nil: null, undef: undefined, object: {}, array: [good],
  }
  for (const [name, value] of Object.entries(bad)) {
    assert.equal(isSha40(value), false, name)
    assert.notEqual(shaProblem(value), '', `${name} must be refused`)
  }
  assert.match(shaProblem(bad.short7), /only 7 characters/)
  assert.match(shaProblem(bad.upper), /lowercase/)
  assert.match(shaProblem(bad.long41), /exactly 40/)
  assert.match(shaProblem(bad.padded), /whitespace/)
  assert.match(shaProblem(bad.nonhex), /not hexadecimal/)
  assert.equal(sameCommit(good, good), true)
  assert.equal(sameCommit(bad.short7, bad.short7), false, 'two equal malformed values are not a match')
  assert.equal(sameCommit(good, sha('y')), false)
})

function reviewBoard(extra = {}) {
  const config = withProvenReviewers(defaultConfig())
  const task = { id: 't-1', code: 'DEV-001', title: 'Add filter', status: 'dev_ready', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [], type: 'story', project: '',
    v8: sanitizeV8Card({ card_goal: 'goal here', acceptance_criteria: ['a'], boundaries: { never: 'x' } }), ...extra }
  return { config, tasks: [task] }
}
const emit = (state, name, payload, source = 'agent', options) => applyEvent(state, { name, payload, source, actor: 't' }, options)
const claim = (state, job = 'JOB-CODE-API', agent = 'AGT-CODEX-BUILDER', run = 'run-1') => emit(state, 'card.claim', { card_id: 't-1', job_id: job, agent_id: agent, run_id: run }, 'scheduler')
const build = (state, head, run = 'run-1') => emit(state, 'build.submitted', { card_id: 't-1', run_id: run, head_commit_sha: head, evidence_ref: 'PR', dod_exit_code: 0 })
const verdict = (state, head, verdict = 'PASS', agent = 'AGT-GROK-REVIEW', run = 'run-2') => {
  claim(state, 'JOB-CODE-REVIEW', agent, run)
  return emit(state, 'review.verdict', { card_id: 't-1', run_id: run, head_commit_sha: head, verdict, fixes: verdict === 'REVISE' ? [{ loc: 'a', msg: 'fix it' }] : [], agent_id: agent, job_id: 'JOB-CODE-REVIEW' })
}

test('8. the gateway refuses every malformed SHA on every event that carries one, before anything changes', () => {
  const good = sha('head')
  const malformed = [good.slice(0, 7), good.toUpperCase(), `${good}0`, ` ${good}`, 'zzzz', '']
  // build.submitted
  for (const value of malformed) {
    const state = reviewBoard(); claim(state)
    assert.ok(['bad_sha', 'missing_fields'].includes(codeOf(() => build(state, value))), `build.submitted ${JSON.stringify(value).slice(0, 20)}`)
    assert.equal(state.tasks[0].status, 'dev', 'nothing moved')
    assert.equal(state.tasks[0].v8.head_commit_sha, '', 'no head was recorded')
  }
  // review.verdict, security.verdict, ci.e2e_result, test.deployed, release approval merge sha
  const reviewed = () => { const state = reviewBoard(); claim(state); build(state, good); verdict(state, good); return state }
  for (const value of malformed.slice(0, 5)) {
    const state = reviewed()
    assert.equal(state.tasks[0].status, 'test', 'review PASS reached testing')
    assert.equal(codeOf(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: value, ci_status: 'green', e2e_passed: true }, 'ci')), 'bad_sha', `ci ${value.slice(0, 8)}`)
    assert.equal(codeOf(() => emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: value, deploy_ok: true }, 'ci')), 'bad_sha', `deploy ${value.slice(0, 8)}`)
  }
  for (const value of malformed.slice(0, 5)) {
    const state = reviewBoard(); claim(state); build(state, good)
    claim(state, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'run-2')
    assert.equal(codeOf(() => emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: value, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'bad_sha', `review ${value.slice(0, 8)}`)
    assert.equal(state.tasks[0].v8.review, null, 'no verdict was recorded')
  }
  // a merge binding on the human release approval
  const accept = reviewBoard({ status: 'accept' })
  accept.tasks[0].v8 = sanitizeV8Card({ ...accept.tasks[0].v8, ci: { status: 'green', e2e_passed: true, head_commit_sha: good } })
  assert.equal(codeOf(() => emit(accept, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Dr J', merge_commit_sha: good.slice(0, 7) }, 'human')), 'bad_sha')
  assert.equal(codeOf(() => emit(accept, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Dr J', merge_commit_sha: good }, 'human')), null, 'a full merge sha is accepted')
  assert.equal(accept.tasks[0].status, 'done')
  assert.equal(accept.tasks[0].v8.approval.merge_commit_sha, good)
})

test('8. a STALE SHA (valid format, but not the card\'s current head) is refused for review, security, CI and deployment', () => {
  const old = sha('old-head')
  const head = sha('new-head')
  const state = reviewBoard(); claim(state); build(state, head)
  claim(state, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'run-2')
  assert.equal(codeOf(() => emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: old, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'stale_sha')
  assert.equal(state.tasks[0].v8.review, null)
  emit(state, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })
  assert.equal(codeOf(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: old, ci_status: 'green', e2e_passed: true }, 'ci')), 'stale_sha')
  assert.equal(codeOf(() => emit(state, 'test.deployed', { card_id: 't-1', head_commit_sha: old, deploy_ok: true }, 'ci')), 'stale_sha')
  assert.equal(state.tasks[0].v8.ci.e2e_passed, false)
})

test('8. applyHeadUpdate (the GitHub sync) never records a malformed head and says why on the card', () => {
  const task = reviewBoard().tasks[0]
  const good = sha('h1')
  assert.equal(applyHeadUpdate(task, good, 1), true)
  assert.equal(task.v8.head_commit_sha, good)
  for (const value of [good.slice(0, 7), good.toUpperCase(), ` ${good}`, 'main', '', null, undefined, 42]) {
    assert.equal(applyHeadUpdate(task, value, 2), false, String(value))
    assert.equal(task.v8.head_commit_sha, good, 'the recorded head is untouched')
  }
  assert.ok(task.history.some(entry => /ignored head update/.test(entry.note)), 'a malformed head is explained in the history, not guessed')
})

/* ═══ 10. Head movement invalidates prior evidence ═══════════════════════════════════════════════════════════════════════════════════════ */

function passedBoard() {
  const head = sha('h1')
  const state = reviewBoard(); claim(state); build(state, head); verdict(state, head)
  emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: head, ci_status: 'green', e2e_passed: true, test_deploy_url: 'https://test.example.com/app' }, 'ci')
  return { state, head }
}

test('10. a new head voids the review, the security verdict, the CI/E2E result and the TEST deployment, and sends the card back to review', () => {
  const { state, head } = passedBoard()
  const task = state.tasks[0]
  assert.equal(task.status, 'accept', 'precondition: the card reached the Human Gate on the first head')
  task.v8.security = { verdict: 'PASS', head_commit_sha: head, run_id: 'r', reviewer_agent: 'AGT-SEC-HIPAA', at: 1, fixes: [], voided: false }
  assert.equal(evidenceCurrent(task.v8.review, head), true)
  assert.equal(task.v8.ci.e2e_passed, true)
  assert.equal(task.v8.deploy.state, 'deployed')
  const next = sha('h2')
  assert.equal(applyHeadUpdate(task, next, 5), true)
  assert.equal(task.v8.review.voided, true, 'review')
  assert.equal(task.v8.security.voided, true, 'security')
  assert.deepEqual([task.v8.ci.status, task.v8.ci.e2e_passed, task.v8.ci.head_commit_sha, task.v8.ci.test_deploy_url], ['', false, '', ''], 'CI / E2E and its TEST url')
  assert.equal(task.v8.deploy.state, 'stale', 'TEST deployment receipt')
  assert.equal(task.v8.deploy.stale, true)
  assert.equal(task.status, 'review', 'back to Pending Review')
  assert.equal(evidenceCurrent(task.v8.review, next), false, 'the old review is not evidence for the new head')
  assert.match(task.history.at(-1).note, /voided: review, security review, CI \/ E2E result, TEST deployment/)
  // and the old evidence cannot be re-used to reach the Human Gate for the new head
  assert.equal(codeOf(() => emit(state, 'ci.e2e_result', { card_id: 't-1', head_commit_sha: next, ci_status: 'green', e2e_passed: true }, 'ci')), 'wrong_column')
})

test('10. a build.submitted with a different head voids earlier evidence too; the same head does not void a PASS it still matches', () => {
  const v8 = { head_commit_sha: sha('a'), review: { verdict: 'PASS', head_commit_sha: sha('a'), voided: false }, security: null, ci: { status: 'green', e2e_passed: true, head_commit_sha: sha('a') }, deploy: { state: 'deployed', sha: sha('a'), url: 'u' } }
  assert.deepEqual(invalidateOnHeadMove({ ...v8, review: { ...v8.review } , ci: { ...v8.ci }, deploy: { ...v8.deploy } }, sha('b')), ['review', 'CI / E2E result', 'TEST deployment'])
  const same = { ...v8, review: { ...v8.review }, ci: { status: '', e2e_passed: false, head_commit_sha: '' }, deploy: null }
  assert.deepEqual(invalidateOnHeadMove(same, sha('a')), [], 'nothing to void when nothing is bound to another commit')
  assert.equal(same.review.voided, false)
  // gateway: rebuilding on a new head voids the old review
  const head = sha('h1')
  const state = reviewBoard(); claim(state); build(state, head); verdict(state, head)
  state.tasks[0].status = 'dev'; state.tasks[0].v8.run_id = 'run-3'; state.tasks[0].v8.run_state = 'Running'
  build(state, sha('h2'), 'run-3')
  assert.equal(state.tasks[0].v8.review.voided, true)
  assert.equal(state.tasks[0].v8.head_commit_sha, sha('h2'))
})

/* ═══ 9 (pure half). Changed paths outside the write set ═════════════════════════════════════════════════════════════════════════════════ */

test('9. write-set check: paths outside are violations, escaping paths always are, an empty set restricts nothing', () => {
  const set = ['src/api/**', 'docs/readme.md']
  assert.deepEqual(writeSetViolations(set, ['src/api/a.js', 'src/api/v2/b.js', 'docs/readme.md']), [])
  assert.deepEqual(writeSetViolations(set, ['src/api/a.js', 'package.json', 'src/other/x.js']), ['package.json', 'src/other/x.js'])
  assert.deepEqual(writeSetViolations(set, ['../etc/passwd', '/abs/file', 'src/api/../../x']), ['../etc/passwd', '/abs/file', 'src/api/../../x'], 'escapes are never inside')
  assert.deepEqual(writeSetViolations([], ['anything']), [])
  assert.deepEqual(writeSetViolations(['src/api'], ['src/api/a.js', 'src/apix/a.js']), ['src/apix/a.js'], 'a directory pattern does not match a sibling that shares its prefix')
})

/* ═══ 11. Reviewer separation and provider memory ════════════════════════════════════════════════════════════════════════════════════════ */

test('11. same-agent and same-family reviews are refused at claim, review verdict and security verdict', () => {
  const head = sha('h')
  // same family: make the Claude reviewer share the builder's family
  const state = reviewBoard()
  state.config.v8.agents.find(agent => agent.id === 'AGT-CLAUDE-REVIEW').family = state.config.v8.agents.find(agent => agent.id === 'AGT-CODEX-BUILDER').family
  claim(state); build(state, head)
  assert.equal(codeOf(() => claim(state, 'JOB-CODE-REVIEW', 'AGT-CLAUDE-REVIEW', 'run-2')), 'self_review', 'claim: same family')
  assert.equal(state.tasks[0].v8.run_id, '', 'no lease was taken')
  // same agent: the builder cannot claim the review of its own card
  assert.ok(['self_review', 'agent_not_allowed'].includes(codeOf(() => claim(state, 'JOB-CODE-REVIEW', 'AGT-CODEX-BUILDER', 'run-3'))))
  // a verdict from a same-family reviewer is refused even if a lease somehow existed
  const lease = reviewBoard(); claim(lease); build(lease, head)
  lease.tasks[0].v8.run_id = 'run-2'; lease.tasks[0].v8.run_state = 'Running'; lease.tasks[0].v8.current_job_id = 'JOB-CODE-REVIEW'
  lease.config.v8.agents.find(agent => agent.id === 'AGT-CLAUDE-REVIEW').family = lease.config.v8.agents.find(agent => agent.id === 'AGT-CODEX-BUILDER').family
  assert.equal(codeOf(() => emit(lease, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-CLAUDE-REVIEW', reviewer_agent: 'AGT-CLAUDE-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'self_review')
  assert.equal(lease.tasks[0].v8.review, null)
  // negative control: the cross-family reviewer is accepted
  const ok = reviewBoard(); claim(ok); build(ok, head); verdict(ok, head)
  assert.equal(ok.tasks[0].v8.review.verdict, 'PASS')
  // pure form
  assert.equal(separationProblem({ id: 'a', family: 'openai' }, { id: 'a', family: 'openai' }), 'a builder can never review its own card')
  assert.match(separationProblem({ id: 'a', family: 'openai' }, { id: 'b', family: 'openai' }), /share the model family "openai"/)
  assert.equal(separationProblem({ id: 'a', family: 'openai' }, { id: 'b', family: 'xai' }), '')
  assert.match(separationProblem({ id: 'a', family: 'openai' }, undefined), /unknown/)
})

test('11. provider memory: unproven = UNVERIFIED and fails closed; only a provider receipt verifies; prompt text and a config flag are not proof', () => {
  const declared = { id: 'R', memory: { enabled: false } }
  assert.equal(reviewerMemoryStatus(declared), 'unverified', 'declared off, nothing proves the provider enforces it')
  assert.equal(reviewerMemoryStatus({ id: 'R', memory: { enabled: true } }), 'enabled')
  assert.equal(reviewerMemoryStatus({ id: 'R' }), 'enabled', 'no declaration at all')
  assert.equal(reviewerMemoryStatus({ id: 'R', memory: { enabled: false, proof: providerProof() } }), 'verified')
  for (const proof of [{}, { provider_enforced: false, evidence_ref: 'x', checked_at: 1 }, { provider_enforced: true, evidence_ref: '', checked_at: 1 }, { provider_enforced: true, evidence_ref: 'x', checked_at: 0 }, { provider_enforced: 'yes', evidence_ref: 'x', checked_at: 1 }, 'receipt']) {
    assert.equal(reviewerMemoryStatus({ id: 'R', memory: { enabled: false, proof } }), 'unverified', JSON.stringify(proof))
  }
  assert.match(reviewerMemoryProblem(declared), /UNVERIFIED/)
  assert.match(reviewerMemoryProblem({ id: 'R', memory: { enabled: true } }), /memory enabled/)
  assert.equal(reviewerMemoryProblem({ id: 'R', memory: { enabled: false, proof: providerProof() } }), '')
  // the sanitizer keeps ONLY a complete receipt, and a reviewer's `enabled` is still forced off (a declaration, never proof)
  const cfg = sanitizeV8Config({ agents: [{ id: 'AGT-GROK-REVIEW', role: 'reviewer', memory: { enabled: true, proof: { provider_enforced: true, evidence_ref: 'r', checked_at: 5 } } }, { id: 'AGT-CLAUDE-REVIEW', role: 'reviewer', memory: { proof: { provider_enforced: true } } }] })
  const grok = cfg.agents.find(agent => agent.id === 'AGT-GROK-REVIEW')
  const claude = cfg.agents.find(agent => agent.id === 'AGT-CLAUDE-REVIEW')
  assert.equal(grok.memory.enabled, false)
  assert.deepEqual(grok.memory.proof, { provider_enforced: true, evidence_ref: 'r', checked_at: 5 })
  assert.equal(claude.memory.proof, null, 'an incomplete receipt is dropped')
  for (const agent of defaultConfig().v8.agents) assert.notEqual(reviewerMemoryStatus(agent), 'verified', `${agent.id}: the shipped defaults carry no provider receipt`)
})

test('11. an unverified or memory-enabled reviewer is refused at claim, at review.verdict and at security.verdict (fail closed), and a proven one is accepted', () => {
  const head = sha('h')
  // claim
  const unproven = reviewBoard(); for (const agent of unproven.config.v8.agents) agent.memory = { enabled: false, proof: null }
  claim(unproven); build(unproven, head)
  assert.equal(codeOf(() => claim(unproven, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'run-2')), 'memory_unverified')
  assert.equal(unproven.tasks[0].v8.run_id, '', 'no lease was taken on an unverified path')
  assert.equal(unproven.tasks[0].status, 'review', 'the card waits; nothing ran')
  // verdict (a lease that predates the proof being withdrawn)
  const withdrawn = reviewBoard(); claim(withdrawn); build(withdrawn, head); claim(withdrawn, 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW', 'run-2')
  withdrawn.config.v8.agents.find(agent => agent.id === 'AGT-GROK-REVIEW').memory = { enabled: false, proof: null }
  assert.equal(codeOf(() => emit(withdrawn, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'memory_unverified')
  assert.equal(withdrawn.tasks[0].v8.review, null)
  withdrawn.config.v8.agents.find(agent => agent.id === 'AGT-GROK-REVIEW').memory = { enabled: true, proof: providerProof() }
  assert.equal(codeOf(() => emit(withdrawn, 'review.verdict', { card_id: 't-1', run_id: 'run-2', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-GROK-REVIEW', job_id: 'JOB-CODE-REVIEW' })), 'memory_enabled', 'memory enabled is a different, also refused, state')
  // security verdict
  const sec = reviewBoard({ title: 'Export PHI' }); claim(sec); build(sec, head); verdict(sec, head)
  assert.equal(sec.tasks[0].v8.current_job_id, 'JOB-SEC-HIPAA')
  claim(sec, 'JOB-SEC-HIPAA', 'AGT-SEC-HIPAA', 'run-3')
  sec.config.v8.agents.find(agent => agent.id === 'AGT-SEC-HIPAA').memory = { enabled: false, proof: null }
  assert.equal(codeOf(() => emit(sec, 'security.verdict', { card_id: 't-1', run_id: 'run-3', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-SEC-HIPAA', job_id: 'JOB-SEC-HIPAA' })), 'memory_unverified')
  // negative control: the same flow with proven reviewers succeeds end to end
  const proven = reviewBoard({ title: 'Export PHI' }); claim(proven); build(proven, head); verdict(proven, head); claim(proven, 'JOB-SEC-HIPAA', 'AGT-SEC-HIPAA', 'run-3')
  emit(proven, 'security.verdict', { card_id: 't-1', run_id: 'run-3', head_commit_sha: head, verdict: 'PASS', agent_id: 'AGT-SEC-HIPAA', job_id: 'JOB-SEC-HIPAA' })
  assert.equal(proven.tasks[0].status, 'test')
})

/* ═══ 12. Automatic System acceptance and the human override ═════════════════════════════════════════════════════════════════════════════ */

test('12. automatic System acceptance is a constant, not a setting: no config value turns it on', () => {
  assert.equal(AUTO_ACCEPT_ENABLED, false)
  assert.equal(autoAcceptAllowed(), false)
  for (const input of [{ autoAccept: true }, { autoAccept: 'true' }, { autoAccept: 1 }, { enforceEvents: false, autoAccept: true }]) {
    assert.equal(sanitizeV8Config(input).autoAccept, false, JSON.stringify(input))
  }
  assert.equal(defaultConfig().v8.autoAccept, false)
})

test('12. no human move can bypass the Human Gate: accept and done are refused with and without a reason, cancelled cards never move', () => {
  const at = status => ({ status, v8: { ci: { e2e_passed: true, status: 'green' } } })
  assert.match(humanMoveRefusal(at('test'), 'accept'), /Human Gate/)
  assert.match(humanMoveRefusal(at('accept'), 'done'), /explicit human release approval/, 'even with CI and E2E green')
  assert.match(humanMoveRefusal(at('dev'), 'done'), /explicit human release approval/)
  // ordinary moves are unaffected ...
  assert.equal(humanMoveRefusal(at('clarify'), 'design'), '')
  assert.equal(humanMoveRefusal(at('dev_ready'), 'dev'), '')
  assert.equal(humanMoveRefusal(at('review'), 'dev'), '', 'sending a reviewed card back to development is a normal move')
  // ... but the update door is the SAME rule the Board uses: In review needs exact built evidence, Pending Testing is the control plane's, and Pending Acceptance only goes back through human.rejected
  const built = { status: 'dev', v8: { head_commit_sha: sha('h'), dod_gate: { status: 'Passed' } } }
  assert.equal(humanMoveRefusal(built, 'review'), '', 'evidence recorded: allowed')
  for (const v8 of [{}, { head_commit_sha: sha('h') }, { dod_gate: { status: 'Passed' } }, { head_commit_sha: sha('h').slice(0, 7), dod_gate: { status: 'Passed' } }, { head_commit_sha: sha('h'), dod_gate: { status: 'Not Checked' } }]) {
    assert.match(humanMoveRefusal({ status: 'dev', v8 }, 'review'), /In review needs the built evidence/, JSON.stringify(v8))
  }
  assert.equal(humanMoveRefusal(at('review'), 'test'), '', 'the legacy review-approval path (a person approves the review, then advances) still reaches Pending Testing')
  assert.match(humanMoveRefusal(at('accept'), 'dev'), /human\.rejected/, 'out of Pending Acceptance: only the Human Gate rejection')
  assert.match(humanMoveRefusal(at('accept'), 'dev_ready'), /human\.rejected/)
  assert.equal(humanMoveRefusal(at('test'), 'dev'), '', 'Pending Testing has no rejection event, so the door does not strand it')
  assert.equal(humanMoveRefusal(at('accept'), 'accept'), '', 'a no-op is not a move')
  assert.match(humanMoveRefusal({ status: 'dev', v8: { cancelled: { at: 1 } } }, 'review'), /cancelled/)
  // the only way to Done is the explicit event, from Pending Acceptance, after CI + E2E
  const state = reviewBoard({ status: 'accept' })
  state.tasks[0].v8 = sanitizeV8Card({ ...state.tasks[0].v8, ci: { status: 'green', e2e_passed: true, head_commit_sha: sha('h') } })
  assert.equal(codeOf(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'x' }, 'agent')), 'source_not_allowed')
  assert.equal(codeOf(() => emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'x' }, 'scheduler')), 'source_not_allowed')
  emit(state, 'human.release_approved', { card_id: 't-1', reviewed_by: 'Dr J' }, 'human')
  assert.equal(state.tasks[0].status, 'done')
  assert.equal(state.tasks[0].signoff.actorKind, 'human')
})

/* ═══ circuit breaker and projection (preserved behaviour, now in the workflow engine) ═══════════════════════════════════════════════════ */

test('workflow engine: first failure -> fallback + revise, second -> Delivery Manager, cap -> halt; the Board projection covers every column exactly once', () => {
  assert.deepEqual([1, 2, 3, 4].map(count => breakerAction(count)), ['fallback_revise', 'delivery_manager', 'halt', 'halt'])
  assert.deepEqual([...STATE_KEYS], ['clarify', 'design', 'dev_ready', 'dev', 'review', 'test', 'accept', 'done'])
  const covered = BOARD_PROJECTION.flatMap(column => column.states)
  assert.deepEqual([...covered].sort(), [...STATE_KEYS].sort(), 'every DSH column is in exactly one projection column')
  assert.equal(new Set(covered).size, covered.length)
  assert.deepEqual(BOARD_PROJECTION.map(column => column.label), ['Backlog', 'Ready', 'In progress', 'In review', 'Blocked', 'Done'])
  assert.equal(projectionOf({ status: 'dev' }), 'in_progress')
  assert.equal(projectionOf({ status: 'accept' }), 'in_review')
  assert.equal(projectionOf({ status: 'dev', blocked: { reason: 'x' } }), 'blocked')
  assert.equal(projectionOf({ status: 'dev', v8: { cancelled: { at: 1 } } }), 'cancelled', 'a cancelled card is its OWN lane: kept with its evidence, and never shown as Done')
  assert.equal(projectionOf({ status: 'done', v8: { cancelled: { at: 1 } } }), 'cancelled', 'even one that had reached Done')
  assert.ok(RUN_STATE_KEYS.includes('result_unknown') && RUN_STATE_KEYS.length === 20)
  assert.equal(mayAutoRetry('result_unknown'), false, 'an uncertain outcome is reconciled, never blindly retried')
  assert.equal(mayAutoRetry('recovery_required'), false)
  assert.equal(mayAutoRetry('failed'), true)
})
