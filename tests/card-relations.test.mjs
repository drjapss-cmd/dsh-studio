// Card types + parent hierarchy, blocking dependencies, typed links, the Domains registry, the allowed write set,
// and the one write-path validator that enforces them (create / update / import / claim).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  ITEM_TYPE_IDS, LINK_KIND_IDS, REQUIREMENT_OPTIONAL_TYPES, RelationError, ancestorsOf, blockerMessage, canonicalType, checkDependencies, checkLinks, checkParent,
  childTypeFor, depthOf, descendantsOf, dropReferences, heymogulView, openBlockers, parentAllowed, rootKindFor, subtreeHeight,
} from '../src/host/card-graph.js'
import { resolveRelationPatch } from '../src/host/card-relations.js'
import { DEFAULT_DOMAINS, legacyDomainsFrom, resolveDomain, sanitizeDomains, setDomainArchived, upsertDomain } from '../src/host/domains.js'
import { CODE_PREFIX, TASK_TYPES, clearDeletedReferences, defaultConfig, normalizePatch } from '../src/host/domain.js'
import { configureExecutor, saveRequirement, updateTask } from '../src/host/executor.js'
import { configureV8Routes, handleV8Route } from '../src/host/routes/v8.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { resolveJob, sanitizeV8Card, sanitizeWriteSet, inWriteSet, writeSetViolations, writeSetsOverlap, publicV8 } from '../src/host/v8-card.js'
import { applyEvent, GatewayError } from '../src/host/v8-events.js'
import { pickFromPool, roleCandidates } from '../src/host/dispatch-owners.js'
import { sha } from './helpers/p02.mjs'

const card = (id, type, extra = {}) => ({ id, code: id.toUpperCase(), title: `Card ${id}`, type, status: 'dev', parent: '', dependsOn: [], links: [], ...extra })
const codeOf = fn => { try { fn(); return null } catch (error) { assert.ok(error instanceof RelationError || error instanceof GatewayError, String(error?.stack)); return error.code } }

/* ── types ─────────────────────────────────────────────────────────────────── */

test('item types: the canonical kinds, the legacy DSH kinds mapped onto them, every accepted type has a code prefix', () => {
  for (const type of ['process', 'campaign', 'idea', 'epic', 'feature', 'story', 'bug', 'spike', 'task', 'request']) assert.ok(TASK_TYPES.includes(type), `${type} (canonical)`)
  for (const type of ['requirement', 'design', 'dev', 'test', 'ops']) assert.ok(TASK_TYPES.includes(type), `${type} (legacy) is still accepted, via the mapping`)
  for (const frozen of ['process_run', 'subtask']) assert.ok(!TASK_TYPES.includes(frozen), `${frozen} is not a card kind`)
  assert.deepEqual(TASK_TYPES, ITEM_TYPE_IDS)
  for (const type of TASK_TYPES) assert.ok(CODE_PREFIX[type] !== undefined, `${type} has a code prefix`)
  assert.deepEqual([...REQUIREMENT_OPTIONAL_TYPES].sort(), ['bug', 'campaign', 'epic', 'idea', 'process', 'request', 'spike'])
  assert.equal(normalizePatch({ item_type_key: 'story' }).type, 'story', 'HeyMogul alias item_type_key')
  assert.throws(() => normalizePatch({ type: 'saga' }), /unknown type/)
  assert.throws(() => normalizePatch({ type: 'subtask' }), /unknown type/)
  assert.throws(() => normalizePatch({ type: 'process_run' }), /unknown type/)
})

test('the canonical parent matrix (parity spec 8.1): every allowed and every forbidden combination', () => {
  const MATRIX = {
    process: [], campaign: [],
    idea: ['pm_project', 'process', 'campaign'],
    epic: ['pm_project', 'campaign'],
    feature: ['pm_project', 'epic', 'campaign'],
    story: ['pm_project', 'epic', 'feature', 'process', 'campaign', 'request'],
    bug: ['pm_project', 'epic', 'feature', 'campaign'],
    spike: ['pm_project', 'epic', 'feature', 'campaign'],
    task: ['feature', 'story', 'process', 'campaign', 'request'],
  }
  const parents = ['pm_project', 'process', 'campaign', 'request', 'idea', 'epic', 'feature', 'story', 'bug', 'spike', 'task']
  for (const [child, allowed] of Object.entries(MATRIX)) {
    for (const parent of parents) assert.equal(parentAllowed(child, parent), allowed.includes(parent), `${child} under ${parent}`)
  }
  // request is its own intake kind: placed under a project, and nothing else may be its parent
  assert.equal(parentAllowed('request', 'pm_project'), true)
  for (const parent of parents.filter(parent => parent !== 'pm_project')) assert.equal(parentAllowed('request', parent), false, `request under ${parent}`)
  // children generated under a parent: the kind the matrix allows, or '' when that parent allows none (the caller must REFUSE, never guess)
  assert.deepEqual(['epic', 'feature', 'story', 'process', 'campaign', 'request', 'pm_project'].map(childTypeFor), ['feature', 'story', 'task', 'task', 'feature', 'task', 'story'])
  assert.deepEqual(['task', 'bug', 'spike', 'idea'].map(childTypeFor), ['', '', '', ''], 'these kinds cannot have children')
  // legacy kinds map explicitly
  assert.deepEqual(['requirement', 'dev', 'test', 'ops', 'design'].map(type => canonicalType(type).type), ['story', 'story', 'story', 'story', 'spike'])
  assert.equal(canonicalType('requirement').legacy, true)
  assert.equal(canonicalType('process_run').type, '', 'frozen vocabulary never resolves')
})

test('checkParent: refuses self-parenting, cycles, unknown cards and the wrong parent type; accepts ids or codes', () => {
  const tasks = [card('e1', 'epic'), card('f1', 'feature', { parent: 'e1' }), card('s1', 'story', { parent: 'f1' })]
  assert.equal(checkParent(tasks, { id: 's1', type: 'story' }, 'f1').parent.id, 'f1')
  assert.equal(checkParent(tasks, { id: '', type: 'task' }, 'S1').parent.id, 's1', 'by code')
  assert.equal(checkParent(tasks, { id: 's1', type: 'story' }, '').parent, null, 'a story may sit directly under its project')
  assert.equal(codeOf(() => checkParent(tasks, { id: 's1', type: 'story' }, 's1')), 'self_parent')
  assert.equal(codeOf(() => checkParent(tasks, { id: 'e1', type: 'epic' }, 's1')), 'parent_cycle', 's1 is below e1: the cycle is reported first')
  assert.equal(codeOf(() => checkParent([...tasks, card('e2', 'epic')], { id: 'e2', type: 'epic' }, 's1')), 'parent_type_not_allowed', 'an epic can only sit under a project or campaign')
  assert.equal(codeOf(() => checkParent([...tasks, card('t1', 'task', { parent: 's1' })], { id: 's1', type: 'task' }, 't1')), 'parent_cycle', 'a card under its own descendant')
  assert.equal(codeOf(() => checkParent(tasks, { id: 'f1', type: 'feature' }, 'nope')), 'unknown_parent')
  assert.equal(codeOf(() => checkParent(tasks, { id: '', type: 'story' }, 's1')), 'parent_type_not_allowed', 'a story cannot sit under a story')
  assert.equal(codeOf(() => checkParent(tasks, { id: '', type: 'task' }, '')), 'parent_type_not_allowed', 'a task always needs a parent')
  assert.deepEqual(ancestorsOf(tasks, 's1'), ['f1', 'e1'])
  assert.deepEqual(descendantsOf(tasks, 'e1').sort(), ['f1', 's1'])
  // legacy data that already has a cycle must not hang the helpers
  const loop = [card('a', 'dev', { parent: 'b' }), card('b', 'dev', { parent: 'a' })]
  assert.deepEqual(ancestorsOf(loop, 'a'), ['b'])
  assert.deepEqual(descendantsOf(loop, 'a'), ['b'])
  assert.equal(rootKindFor(loop, loop[0]), 'pm_project', 'a cycle cannot loop the root derivation either')
})

test('nesting depth is bounded: the root is level 1 and at most 8 levels are allowed', () => {
  // process (1) > story (2) > task (3) ... a task may not be a parent, so build the deepest legal chain with epics/features/stories/process roots
  const chain = [card('p0', 'process')]
  chain.push(card('s1', 'story', { parent: 'p0' }), card('t2', 'task', { parent: 's1' }))
  assert.equal(depthOf(chain, chain[2]), 3)
  // a synthetic over-deep chain (legacy data) is refused when something is placed beneath it
  const deep = [card('d1', 'epic')]
  for (let i = 2; i <= 8; i += 1) deep.push(card(`d${i}`, i % 2 === 0 ? 'feature' : 'story', { parent: `d${i - 1}` }))
  assert.equal(depthOf(deep, deep[7]), 9, 'the chain is already at depth 9 in legacy data')
  assert.equal(codeOf(() => checkParent(deep, { id: '', type: 'task' }, 'd8')), 'depth_ceiling_exceeded')
  // moving a subtree under a deep parent counts the subtree's height
  assert.equal(subtreeHeight([card('a', 'feature'), card('b', 'story', { parent: 'a' }), card('c', 'task', { parent: 'b' })], 'a'), 3)
})

/* ── blocking dependencies ─────────────────────────────────────────────────── */

test('checkDependencies: refuses self-edges, unknown cards, direct and indirect cycles and edges to an ancestor; de-duplicates', () => {
  const tasks = [card('a', 'task'), card('b', 'task', { dependsOn: ['a'] }), card('c', 'task', { dependsOn: ['b'] }), card('p', 'feature'), card('k', 'task', { parent: 'p' })]
  assert.deepEqual(checkDependencies(tasks, { id: 'a' }, []), [])
  assert.deepEqual(checkDependencies(tasks, { id: 'c' }, ['A', 'a', 'a']), ['a'], 'codes resolve, duplicates collapse')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['a'])), 'self_dependency')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['b'])), 'dependency_cycle', 'a -> b already exists as b -> a')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['c'])), 'dependency_cycle', 'indirect: a -> c -> b -> a')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'k' }, ['p'])), 'ancestor_dependency', 'a child cannot be blocked by its own parent')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: '', parentId: 'p' }, ['p'])), 'ancestor_dependency', 'a new card under p cannot depend on p')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: 'a' }, ['ghost'])), 'unknown_dependency')
  assert.equal(codeOf(() => checkDependencies(tasks, { id: '' }, Array.from({ length: 21 }, (_, i) => `x${i}`))), 'too_many_dependencies')
})

test('open blockers: a blocker that is not Done (or unknown, or cancelled) blocks the claim; Done blockers do not', () => {
  const tasks = [card('a', 'task', { status: 'done' }), card('b', 'task', { status: 'dev', code: 'DEV-7' }), card('c', 'task', { dependsOn: ['a', 'b', 'ghost'] })]
  const open = openBlockers(tasks, tasks[2])
  assert.deepEqual(open.map(entry => [entry.id, entry.reason]), [['b', 'not_done'], ['ghost', 'missing']])
  assert.match(blockerMessage(tasks, tasks[2]), /Blocked by 2 card\(s\) that are not Done: DEV-7, ghost \(unknown card\)/)
  assert.equal(blockerMessage(tasks, tasks[0]), '')
})

function claimBoard(blockerStatus) {
  const config = defaultConfig()
  const builder = { id: 't-1', code: 'DEV-001', title: 'x', status: 'dev_ready', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], domain: 'Software', type: 'task', tags: [], project: '', dependsOn: ['t-0'], links: [], parent: '' }
  builder.v8 = sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', card_sha256: '' }, builder)
  return { config, tasks: [builder, card('t-0', 'task', { status: blockerStatus })] }
}
const claim = state => applyEvent(state, { name: 'card.claim', payload: { card_id: 't-1', job_id: 'JOB-CODE-API', agent_id: 'AGT-CODEX-BUILDER', run_id: 'run-1' }, source: 'scheduler', actor: 't' })

test('claiming is refused while any blocker is not Done and allowed once it is', () => {
  const blocked = claimBoard('dev')
  assert.equal(codeOf(() => claim(blocked)), 'unmet_dependency')
  assert.equal(blocked.tasks[0].v8.run_id, '', 'nothing was leased')
  const free = claimBoard('done')
  assert.doesNotThrow(() => claim(free))
  assert.equal(free.tasks[0].status, 'dev')
})

test('deleting a card removes it as a parent, a blocker and a link target everywhere', () => {
  const tasks = [card('x', 'task'), card('y', 'task', { parent: 'x', dependsOn: ['x', 'z'], links: [{ kind: 'relates_to', target: 'x' }, { kind: 'duplicates', target: 'z' }] }), card('z', 'task')]
  tasks[1].v8 = { parent_card_id: 'x' }
  const touched = clearDeletedReferences(tasks, 'x')
  assert.ok(touched.length >= 1)
  assert.equal(tasks[1].parent, '')
  assert.equal(tasks[1].v8.parent_card_id, '')
  assert.deepEqual(tasks[1].dependsOn, ['z'])
  assert.deepEqual(tasks[1].links, [{ kind: 'duplicates', target: 'z' }])
  dropReferences(tasks, 'z')
  assert.deepEqual(tasks[1].dependsOn, [])
  clearDeletedReferences([{ id: 'legacy', links: {} }], 'x') // old fixtures store links as an object: must not throw
})

/* ── typed links ───────────────────────────────────────────────────────────── */

test('links: the five kinds, existing targets, no self-links, no duplicates; they never block', () => {
  assert.deepEqual(LINK_KIND_IDS, ['relates_to', 'discovered_from', 'follow_on_of', 'duplicates', 'supersedes'])
  const tasks = [card('a', 'task'), card('b', 'task')]
  assert.deepEqual(checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'b' }, { kind: 'relates_to', target: 'B' }, { kind: 'supersedes', target: 'b' }, { kind: '', target: '' }]),
    [{ kind: 'relates_to', target: 'b' }, { kind: 'supersedes', target: 'b' }])
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'a' }])), 'self_link')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'relates_to', target: 'ghost' }])), 'unknown_link_target')
  assert.equal(codeOf(() => checkLinks(tasks, { id: 'a' }, [{ kind: 'blocks', target: 'b' }])), 'bad_link_kind')
  assert.throws(() => normalizePatch({ links: [{ kind: 'blocks', target: 'b' }] }), /unknown link type/)
  const linked = card('a', 'task', { links: [{ kind: 'relates_to', target: 'b' }] })
  assert.deepEqual(openBlockers([linked, card('b', 'task', { status: 'clarify' })], linked), [], 'a link is not a blocker')
})

test('HeyMogul view: item_type_key, parent_id and blocked_item_id -> blocker_item_id edges', () => {
  const view = heymogulView([], card('b', 'story', { parent: 'f1', dependsOn: ['a'], links: [{ kind: 'follow_on_of', target: 'c' }] }))
  assert.deepEqual([view.item_type_key, view.parent_id], ['story', 'f1'])
  assert.deepEqual(view.edges, [{ blocked_item_id: 'b', blocker_item_id: 'a' }])
  assert.deepEqual(view.links, [{ kind: 'follow_on_of', source_item_id: 'b', target_item_id: 'c' }])
  const publicView = publicV8(card('b', 'story', { parent: 'f1', dependsOn: ['a'] }), defaultConfig().v8)
  assert.deepEqual([publicView.item_type_key, publicView.parent_id, publicView.edges.length, publicView.work_type], ['story', 'f1', 1, 'Story'])
})

/* ── domains registry ──────────────────────────────────────────────────────── */

test('domains: defaults, uniqueness, archive-not-delete, unknown / archived values refused but an existing value is kept', () => {
  assert.deepEqual(DEFAULT_DOMAINS.map(entry => entry.name), ['Software', 'Marketing', 'Payments', 'Ops', 'Clinical / PHI'])
  assert.deepEqual(sanitizeDomains(null).map(entry => entry.id), ['software', 'marketing', 'payments', 'ops', 'clinical-phi'])
  assert.equal(sanitizeDomains([{ name: 'A' }, { name: 'a' }, { name: ' ' }, { name: 'B', status: 'archived', defaultJob: 'job-code-api' }]).length, 2, 'case-insensitive unique, blanks dropped')
  assert.equal(sanitizeDomains([{ name: 'B', defaultJob: 'job-code-api' }])[0].defaultJob, 'JOB-CODE-API')
  assert.equal(sanitizeDomains([{ name: 'B', defaultJob: 'not a job' }])[0].defaultJob, '')
  const list = sanitizeDomains(null)
  assert.equal(resolveDomain(list, 'payments'), 'Payments', 'canonical name')
  assert.equal(resolveDomain(list, ''), '')
  assert.throws(() => resolveDomain(list, 'Legal'), /Unknown domain "Legal".*Settings -> Domains/)
  const archived = setDomainArchived(list, 'payments', true)
  assert.throws(() => resolveDomain(archived, 'Payments'), /archived/)
  assert.equal(resolveDomain(archived, 'Payments', 'Payments'), 'Payments', 'a card that already has it keeps it')
  assert.equal(setDomainArchived(archived, 'payments', false).find(entry => entry.id === 'payments').status, 'active')
  assert.throws(() => setDomainArchived([{ id: 'a', name: 'A', status: 'active' }], 'a', true), /At least one domain must stay active/)
  assert.throws(() => upsertDomain(list, { name: 'software' }), /already exists/)
  assert.throws(() => upsertDomain(list, { name: 'X', defaultJob: 'nope' }), /not a job id/)
  const renamed = upsertDomain(list, { id: 'ops', name: 'Operations', description: 'd', defaultJob: 'JOB-CODE-API', defaultExperts: ['dev', 'dev', ''] })
  assert.deepEqual(renamed.find(entry => entry.id === 'ops'), { id: 'ops', name: 'Operations', description: 'd', status: 'active', defaultJob: 'JOB-CODE-API', defaultExperts: ['dev'], legacy: false })
  assert.deepEqual(legacyDomainsFrom(list, ['Software', 'Legal', 'legal', '', 'Claims']).map(entry => [entry.name, entry.legacy]), [['Legal', true], ['Claims', true]])
})

test('domain defaults: the default job applies at Build; preferred experts win the pool pick', () => {
  const config = defaultConfig()
  config.domains = upsertDomain(config.domains, { id: 'payments', name: 'Payments', defaultJob: 'JOB-CODE-REVIEW', defaultExperts: ['expert-b'] })
  const task = { status: 'dev_ready', domain: 'Payments', type: 'task', v8: sanitizeV8Card({ card_goal: 'g' }) }
  assert.equal(resolveJob(config.v8, task, config.domains).id, 'JOB-CODE-REVIEW')
  assert.equal(resolveJob(config.v8, { ...task, domain: 'Software' }, config.domains).id, 'JOB-CODE-API', 'other domains are unaffected')
  assert.equal(resolveJob(config.v8, { ...task, v8: { ...task.v8, current_job_id: 'JOB-CODE-API' } }, config.domains).id, 'JOB-CODE-API', 'an explicit job on the card wins')
  assert.equal(resolveJob(config.v8, { ...task, status: 'review' }, config.domains).id, 'JOB-CODE-REVIEW', 'review uses its own job')
  const a = { kind: 'expert', expert: { id: 'expert-a', domain: '' }, label: 'A' }
  const b = { kind: 'expert', expert: { id: 'expert-b', domain: '' }, label: 'B' }
  assert.equal(pickFromPool([a, b], {}, {}, {}, () => 0, 'Payments', ['expert-b']).expert.id, 'expert-b')
  assert.equal(pickFromPool([a, b], {}, {}, {}, () => 0, 'Payments', []).expert.id, 'expert-a', 'no preference: unchanged behaviour')
  const experts = [{ id: 'expert-a', role: 'dev', domain: 'Payments' }, { id: 'expert-b', role: 'dev', domain: '' }]
  assert.equal(roleCandidates({ experts, domains: config.domains }, 'dev', 'Payments')[0].id, 'expert-b', 'preferred expert ranks above a domain match')
})

/* ── allowed write set ─────────────────────────────────────────────────────── */

test('write set: relative globs only; membership, violations and overlap', () => {
  assert.deepEqual(sanitizeWriteSet('src/api/**, ./docs/*.md\n/etc/passwd, ../x, C:\\w, src/a.js'), ['src/api/**', 'docs/*.md', 'src/a.js'])
  assert.equal(inWriteSet('src/api/x/y.js', ['src/api/**']), true)
  assert.equal(inWriteSet('src/other.js', ['src/api/**']), false)
  assert.equal(inWriteSet('src/api/z.js', ['src/api']), true, 'a plain directory covers everything under it')
  assert.equal(inWriteSet('docs/s/a.md', ['docs/*.md']), false, '* does not cross directories')
  assert.deepEqual(writeSetViolations(['src/api/**'], ['src/api/a.js', 'package.json']), ['package.json'])
  assert.deepEqual(writeSetViolations([], ['anything']), [], 'empty set = no restriction')
  assert.equal(writeSetsOverlap(['src/api/**'], ['src/api/v2/**']), true)
  assert.equal(writeSetsOverlap(['src/a/**'], ['src/b/**']), false)
})

function buildBoard(writeSet) {
  const state = claimBoard('done')
  state.tasks[0].v8.write_set = writeSet
  state.tasks[0].githubPr = { number: 9, url: 'https://github.com/acme/app/pull/9', head_commit_sha: sha('abc') }
  claim(state)
  return state
}
const submit = (state, extra = {}, ctx = {}) => applyEvent(state, { name: 'build.submitted', payload: { card_id: 't-1', run_id: 'run-1', head_commit_sha: sha('abc'), evidence_ref: 'PR #9', dod_exit_code: 0, ...extra }, source: 'agent', actor: 't', agentIdentity: undefined }, { ctx })
/** The gateway reads the commit's REAL changes from git before the handler runs; here the test supplies what it read. */
const real = files => ({ actualChanges: { ok: true, files, base: 'main' } })

test('build.submitted judges the REAL changed paths against the allowed write set; an empty set restricts nothing', () => {
  const none = buildBoard([])
  assert.doesNotThrow(() => submit(none))
  const limited = buildBoard(['src/api/**'])
  // nothing could be read from git: not accepted (an unverifiable change is not an allowed one)
  assert.equal(codeOf(() => submit(limited)), 'changed_paths_unverified')
  assert.equal(codeOf(() => submit(limited, {}, { actualChanges: { ok: false, reason: 'no worktree' } })), 'changed_paths_unverified')
  // the REAL paths decide: a builder that reports only in-set files cannot hide a real change outside the set
  assert.equal(codeOf(() => submit(limited, { changed_files: ['src/api/a.js'] }, real(['src/api/a.js', 'package.json']))), 'write_set_violation')
  // ...and a builder that admits a path outside the set is refused even if git shows nothing there
  assert.equal(codeOf(() => submit(limited, { changed_files: ['src/api/a.js', 'package.json'] }, real(['src/api/a.js']))), 'write_set_violation')
  assert.equal(limited.tasks[0].status, 'dev', 'a refused build moved nothing')
  assert.doesNotThrow(() => submit(limited, { changed_files: ['src/api/a.js'] }, real(['src/api/a.js', 'src/api/v2/b.js'])))
  assert.equal(limited.tasks[0].status, 'review')
})

/* ── the write path: update, requirement domain, routes, migration ─────────── */

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-relations-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, 'secrets.json')) })
  await store.ready
  try { return await fn(store, dir) } finally {
    try { store.db?.close?.() } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 })
  }
}
const seed = async (store, ...cards) => store.mutate(state => { for (const entry of cards) state.tasks.push({ comments: [], history: [], checklist: [], cases: [], artifacts: [], tags: [], requirementId: '', domain: '', priority: 'normal', role: 'dev', blocked: null, dispatch: null, ...entry }) })
const tasksOf = store => Object.fromEntries(store.snapshot().tasks.map(entry => [entry.id, entry]))

test('updateTask validates domain / parent / dependsOn / links in one place; a refused write changes nothing', async () => {
  configureExecutor(new Proxy({}, { get: () => () => undefined }))
  await withStore(async store => {
    await seed(store, card('e1', 'epic'), card('f1', 'feature'), card('s1', 'story'), card('t1', 'task', { domain: 'Legal' }), card('t2', 'task'))
    // parent
    await updateTask(store, 'f1', { parent: 'e1' })
    assert.equal(tasksOf(store).f1.parent, 'e1')
    assert.equal(tasksOf(store).f1.v8.parent_card_id, 'e1', 'the v8 mirror follows')
    await updateTask(store, 's1', { parent_id: 'F1' }) // HeyMogul alias + code lookup
    assert.equal(tasksOf(store).s1.parent, 'f1')
    await assert.rejects(() => updateTask(store, 'e1', { parent: 's1' }), /cycle/)
    await assert.rejects(() => updateTask(store, 't2', { type: 'epic', parent: 'e1' }), /can only sit under/)
    await assert.rejects(() => updateTask(store, 'f1', { parent: 'f1' }), /own parent/)
    await assert.rejects(() => updateTask(store, 't2', { parent: 'ghost' }), /does not exist/)
    await updateTask(store, 'f1', { parent: '' })
    assert.equal(tasksOf(store).f1.parent, '')
    assert.equal(tasksOf(store).f1.v8.parent_card_id, '', 'clearing the parent clears the mirror too')
    // a type change under an existing parent is re-checked
    await updateTask(store, 'f1', { parent: 'e1' })
    await assert.rejects(() => updateTask(store, 'f1', { type: 'epic' }), /can only sit under/)
    assert.equal(tasksOf(store).f1.type, 'feature')
    // dependencies
    await updateTask(store, 't2', { dependsOn: ['t1'] })
    assert.deepEqual(tasksOf(store).t2.dependsOn, ['t1'])
    await assert.rejects(() => updateTask(store, 't1', { dependsOn: ['t2'] }), /cycle/)
    await assert.rejects(() => updateTask(store, 't1', { dependsOn: ['t1'] }), /itself/)
    await assert.rejects(() => updateTask(store, 's1', { dependsOn: ['f1'] }), /parent|deadlock/)
    await assert.rejects(() => updateTask(store, 's1', { blocked_by: ['ghost'] }), /does not exist/)
    assert.deepEqual(tasksOf(store).t1.dependsOn, [], 'refused writes left the card untouched')
    // moving under a parent that is already a blocker is refused too
    await updateTask(store, 't2', { dependsOn: ['s1'] })
    await assert.rejects(() => updateTask(store, 't2', { type: 'task', parent: 's1' }), /parent of this card|deadlock/)
    assert.equal(tasksOf(store).t2.parent, '', 'the refused re-parent changed nothing')
    // links
    await updateTask(store, 't1', { links: [{ kind: 'relates_to', target: 't2' }, { kind: 'supersedes', target: 's1' }] })
    assert.equal(tasksOf(store).t1.links.length, 2)
    await assert.rejects(() => updateTask(store, 't1', { links: [{ kind: 'relates_to', target: 't1' }] }), /itself/)
    // domain: unknown refused, registered accepted (canonical name), an existing legacy value survives an unrelated edit
    await assert.rejects(() => updateTask(store, 't2', { domain: 'Legal' }), /Unknown domain "Legal"/)
    await updateTask(store, 't2', { domain: 'payments' })
    assert.equal(tasksOf(store).t2.domain, 'Payments')
    await updateTask(store, 't1', { priority: 'urgent', domain: 'Legal' })
    assert.equal(tasksOf(store).t1.domain, 'Legal', 'the value the card already has is kept')
    await store.mutate(state => { state.config.domains = setDomainArchived(state.config.domains, 'payments', true) })
    await assert.rejects(() => updateTask(store, 't1', { domain: 'Payments' }), /archived/)
    await updateTask(store, 't2', { title: 'renamed' })
    assert.equal(tasksOf(store).t2.domain, 'Payments', 'an archived domain stays on the cards that have it')
  })
})

test('saveRequirement takes its domain from the registry', async () => {
  configureExecutor(new Proxy({}, { get: () => () => undefined }))
  await withStore(async store => {
    const saved = await saveRequirement(store, { title: 'R1', domain: 'marketing' })
    assert.equal(saved.domain, 'Marketing')
    await assert.rejects(() => saveRequirement(store, { title: 'R2', domain: 'Legal' }), /Unknown domain/)
    assert.equal((await saveRequirement(store, { title: 'R3' })).domain, '')
  })
})

const callRoute = async (store, method, route, body = {}) => {
  let payload = null
  configureV8Routes({ readJsonBody: async () => body, sendJson: (res, status, out) => { payload = { status, out } }, publicState: () => ({ config: store.snapshot().config }), applyConfig: async () => {}, upsertById: list => list, recordAudit: () => {}, createTask: async () => ({}), getSyncTimer: () => undefined })
  const handled = await handleV8Route({ method, route, req: { headers: {} }, res: {}, store, url: new URL('http://x' + route) })
  assert.equal(handled, true, `${route} is handled`)
  return payload
}

test('domain routes: list with usage, add, edit, archive / restore; bad defaults are refused; never deletes', async () => {
  configureExecutor(new Proxy({}, { get: () => () => undefined }))
  await withStore(async store => {
    await seed(store, card('t1', 'task', { domain: 'Payments' }), card('t2', 'task', { domain: 'payments' }))
    const listed = (await callRoute(store, 'GET', '/domains')).out.domains
    assert.deepEqual([listed.find(entry => entry.id === 'payments').cards, listed.find(entry => entry.id === 'software').cards], [2, 0])
    const added = (await callRoute(store, 'POST', '/domains/save', { domain: { name: 'Legal', description: 'Contracts', defaultJob: 'JOB-CODE-API' } })).out.domains
    assert.ok(added.some(entry => entry.name === 'Legal' && entry.defaultJob === 'JOB-CODE-API'))
    await assert.rejects(() => callRoute(store, 'POST', '/domains/save', { domain: { name: 'X', defaultJob: 'JOB-NOPE' } }), /not in the Jobs registry/)
    await assert.rejects(() => callRoute(store, 'POST', '/domains/save', { domain: { name: 'X', defaultExperts: ['ghost'] } }), /Unknown expert/)
    await assert.rejects(() => callRoute(store, 'POST', '/domains/save', { domain: { name: 'legal' } }), /already exists/)
    const edited = (await callRoute(store, 'POST', '/domains/save', { domain: { id: 'legal', name: 'Legal & Compliance' } })).out.domains
    assert.equal(edited.find(entry => entry.id === 'legal').name, 'Legal & Compliance')
    const archived = (await callRoute(store, 'POST', '/domains/archive', { id: 'legal', archived: true })).out.domains
    assert.equal(archived.find(entry => entry.id === 'legal').status, 'archived')
    assert.equal(archived.length, edited.length, 'archiving never deletes')
    assert.equal((await callRoute(store, 'POST', '/domains/archive', { id: 'legal', archived: false })).out.domains.find(entry => entry.id === 'legal').status, 'active')
  })
})

test('the domain write routes are admin routes', async () => {
  const { ADMIN_ROUTES } = await import('../src/host/domain.js')
  const has = route => (ADMIN_ROUTES instanceof Set ? ADMIN_ROUTES.has(route) : ADMIN_ROUTES.includes(route))
  assert.ok(has('/domains/save') && has('/domains/archive'))
})

test('migration (schema 12): free-text domains already on cards, requirements and experts become legacy registry entries, once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-relations-mig-'))
  try {
    const file = join(dir, 'state.json')
    writeFileSync(file, JSON.stringify({
      revision: 3, updatedAt: Date.now(),
      config: { schema: 11, experts: [{ id: 'x', name: 'X', role: 'dev', domain: 'Claims' }] },
      tasks: [{ id: 't1', title: 'a', type: 'dev', status: 'dev', domain: 'Legal', links: {} }, { id: 't2', title: 'b', type: 'dev', status: 'dev', domain: 'software' }],
      requirements: [{ id: 'r1', title: 'R', domain: 'Fulfilment' }], releases: [], audit: [],
    }), 'utf8')
    const open = () => new StudioStore(file, { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, 'secrets.json')) })
    let store = open(); await store.ready
    const domains = store.snapshot().config.domains
    assert.equal(store.snapshot().config.schema, 12)
    assert.deepEqual(domains.filter(entry => entry.legacy).map(entry => entry.name).sort(), ['Claims', 'Fulfilment', 'Legal'])
    assert.ok(domains.some(entry => entry.name === 'Software' && !entry.legacy), 'a case-insensitive match uses the default, not a legacy duplicate')
    assert.equal(store.snapshot().tasks[0].domain, 'Legal', 'cards keep their value')
    assert.deepEqual(store.snapshot().tasks[0].links, [], 'legacy object-shaped links become the new array')
    await store.mutate(state => { state.config.domains = setDomainArchived(state.config.domains, 'legal', true) })
    store.db.close(); store = open(); await store.ready
    assert.equal(store.snapshot().config.domains.find(entry => entry.id === 'legal').status, 'archived', 'the migration does not run twice')
    store.db.close()
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }) }
})

test('resolveRelationPatch: create-time parent / dependency checks use the new card\'s own parent as its ancestor', () => {
  const state = { config: defaultConfig(), tasks: [card('p1', 'feature'), card('x', 'task')] }
  assert.throws(() => resolveRelationPatch(state, null, { type: 'story', parent: 'p1', dependsOn: ['p1'] }), /parent/)
  const ok = resolveRelationPatch(state, null, { type: 'story', parent: 'P1', dependsOn: ['x'], domain: 'ops', links: [{ kind: 'relates_to', target: 'x' }] })
  assert.deepEqual([ok.parent, ok.dependsOn, ok.domain, ok.links], ['p1', ['x'], 'Ops', [{ kind: 'relates_to', target: 'x' }]])
  assert.throws(() => resolveRelationPatch(state, null, { type: 'saga' }), /Unknown card type/)
})
