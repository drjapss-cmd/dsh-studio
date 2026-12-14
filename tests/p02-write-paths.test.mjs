// P02 canonical card contract and non-bypassable safety: INTEGRATION tests of the WRITE PATHS.
//
// The unit rules live in card-relations / card-graph / evidence-gates tests. This file proves they cannot be bypassed by choosing a different door:
//   (5)   create, update, import, split and generated children all use the same validators
//   (7)   the PHI screen covers the complete payload of EVERY card of a regulated project (and fails closed)
//   (9)   build.submitted is judged on the paths a commit REALLY changed (injected reader + a real local git repo)
//   (11b) unverified provider memory never starts a review session
//   (13)  hard deletion is unavailable; cancellation preserves evidence
//   (14)  duplicate and concurrent events apply once
//
// Harness: a real in-process HTTP server on 127.0.0.1:0 around the plugin's /studio-api handler, with DSH_HOME pointing at a temp dir (the
// live ~/.dsh is never touched). The only network is loopback to that server; the PHI analyzer (127.0.0.1:5710) is STUBBED by wrapping
// globalThis.fetch. Agent-only events (build.submitted, review.verdict, delivery.resolved, ...) cannot be sent over HTTP by design, so those
// tests drive the real gateway (`submitEvent`) against a real StudioStore in a temp dir.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test'

import { actualChangedPaths } from '../src/host/changed-paths.js'
import { canonicalType } from '../src/host/card-contract.js'
import { checkParent, parentAllowed } from '../src/host/card-graph.js'
import { waitingFor } from '../src/host/dispatch-order.js'
import { Dispatcher, configureDispatcher } from '../src/host/dispatcher.js'
import { defaultConfig } from '../src/host/domain.js'
import { configureExecutor } from '../src/host/executor.js'
import { configureIntegrations } from '../src/host/integrations.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'
import { GatewayError } from '../src/host/v8-events.js'
import { submitEvent } from '../src/host/v8-gateway.js'
import { sha, withProvenReviewers } from './helpers/p02.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/* ── harness ────────────────────────────────────────────────────────────────── */

const home = mkdtempSync(join(tmpdir(), 'dsh-p02-write-paths-'))
process.env.DSH_HOME = home // BEFORE index.js is imported: every store / secret file lives under this temp dir
let server
let base
const disposers = []
const tempDirs = [home]

/** The PHI analyzer stub. `down` makes the screen unreachable; `calls` records every text the screen was asked to judge. */
const PHI_MARKER = 'SSN 123-45-6789'
const phi = { calls: [], down: false }
const realFetch = globalThis.fetch
const stubbedFetch = async (url, init) => {
  if (!String(url).startsWith('http://127.0.0.1:5710/')) return realFetch(url, init)
  const text = String(JSON.parse(String(init?.body ?? '{}')).text ?? '')
  phi.calls.push(text)
  if (phi.down) throw new Error('connect ECONNREFUSED 127.0.0.1:5710')
  return { ok: true, status: 200, json: async () => ({ findings: text.includes(PHI_MARKER) ? [{ type: 'US_SSN' }] : [] }) }
}

const api = async (path, body) => {
  const init = body === undefined
    ? { method: 'GET', headers: { 'x-studio-user': 'p02-write-paths' } }
    : { method: 'POST', headers: { 'x-studio-user': 'p02-write-paths', 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const response = await fetch(base + path, init)
  let payload = {}
  try { payload = await response.json() } catch { /* not JSON */ }
  return { status: response.status, body: payload }
}
const boardTasks = async () => (await api('/state')).body.state.tasks
const cardByTitle = async title => (await boardTasks()).find(task => task.title === title)
const messageOf = response => String(response.body?.error ?? response.body?.message ?? '')

before(async () => {
  globalThis.fetch = stubbedFetch
  const handlers = []
  /* Fake ctx: only the hooks index.js apply() needs (same technique as tests/docs-config.test.mjs). */
  const ctx = {
    tools: { register: tool => { void tool; return () => {} } },
    systemPrompt: { section: () => () => {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({ webServer: { register(route) { handlers.push(route); return () => {} } } })
      } else if (deps.includes('agents')) {
        try {
          cb({
            on: () => () => {},
            sessionController: {},
            workspaceRegistry: { list: () => [] },
            permissionPresets: {},
            agentDefaultModel: { currentSelection: () => undefined },
            sessionProjections: {},
          })
        } catch { /* a dispatcher that cannot start does not matter for the route assertions */ }
      }
      return () => {}
    },
    get() { return undefined },
    provide() {},
    log() {},
  }
  const mod = await import('../index.js')
  mod.apply(ctx)
  assert.ok(handlers.length > 0 && typeof handlers[0]?.handler === 'function', 'no /studio-api route handler was registered')
  server = createServer((req, res) => handlers[0].handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}/studio-api`
  // one regulated project (PHI screen on) and one ordinary project (never screened)
  assert.equal((await api('/projects/save', { id: 'clinic', name: 'Clinic', project_regulated: true })).status, 200)
  assert.equal((await api('/projects/save', { id: 'plain', name: 'Plain' })).status, 200)
})

after(async () => {
  globalThis.fetch = realFetch
  if (server !== undefined) await new Promise(resolve => server.close(resolve))
  for (const dispose of disposers.reverse()) { try { dispose() } catch { /* best effort */ } }
  for (const dir of tempDirs) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ } }
})

const newRequirement = async (title, project = 'plain', extra = {}) => {
  const saved = await api('/requirement/save', { title, project, ...extra })
  assert.equal(saved.status, 200, `requirement save: ${messageOf(saved)}`)
  return saved.body.requirement
}

/** Review-approve a requirement WITHOUT letting the approval auto-split it is not possible (approve splits); returns the review response. */
const approve = id => api('/requirement/review', { id, decision: 'approve', by: 'Architect' })

/** A real StudioStore in its own temp dir, for the tests that must submit agent-only events. */
async function tempStore(t, mutate = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-p02-store-'))
  tempDirs.push(dir)
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  t.after(() => { try { store.db?.close?.() } catch { /* already closed */ } try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ } })
  await store.ready
  await store.mutate(state => { mutate(state) })
  return store
}

const refusal = async promise => {
  let failure = null
  try { await promise } catch (error) { failure = error }
  assert.ok(failure !== null, 'expected the gateway to refuse this event, but it was accepted')
  assert.ok(failure instanceof GatewayError, `expected a GatewayError, got ${String(failure?.stack ?? failure)}`)
  return failure
}

/** A builder-stage card the way the board stores it (shape of tests/card-relations.test.mjs claimBoard). */
const boardCard = (id, extra = {}) => {
  const card = {
    id, code: id.toUpperCase(), title: `Card ${id}`, status: 'dev_ready', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], checklist: [], cases: [], artifacts: [],
    domain: 'Software', type: 'task', tags: [], project: '', requirementId: '', dependsOn: [], links: [], parent: '', createdAt: 1, updatedAt: 1, ...extra,
  }
  card.v8 = sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', card_sha256: '', ...(extra.v8 ?? {}) }, card)
  return card
}
const claimPayload = (card, run, job = 'JOB-CODE-API', agent = 'AGT-CODEX-BUILDER') => ({ card_id: card, job_id: job, agent_id: agent, run_id: run })
const claimEvent = (card, run, extra = {}) => ({ name: 'card.claim', payload: claimPayload(card, run), source: 'control-plane', actor: 'p02', ...extra })
const buildEvent = (card, run, head, extra = {}) => ({ name: 'build.submitted', payload: { card_id: card, run_id: run, head_commit_sha: head, evidence_ref: 'PR #1', dod_exit_code: 0, ...extra }, source: 'agent', actor: 'p02' })
const cardOf = (store, id) => store.snapshot().tasks.find(entry => entry.id === id)

/* ═══════════════ (5) create, update, import, split and generated children use the same validators ═══════════════ */

test('(5) create, update, import, split and generated children all use the same validators: a task with no parent is refused with the SAME reason everywhere', async t => {
  // The reason the pure validator gives is the oracle: every door must say exactly this.
  let oracle = ''
  try { checkParent([], { id: '', type: 'task' }, '') } catch (error) { oracle = error.message }
  assert.match(oracle, /A task can only sit under feature \/ story \/ process \/ campaign \/ request/, 'sanity: the oracle is the matrix refusal')

  const requirement = await newRequirement('P02 write paths: placement')
  const mk = async (title, type, parent) => {
    const created = await api('/task/create', { title, type, project: 'plain', requirementId: requirement.id, ...(parent === undefined ? {} : { parent }) })
    assert.equal(created.status, 200, `${title}: ${messageOf(created)}`)
    return created.body.task
  }
  const feature = await mk('P5 feature', 'feature')
  const story = await mk('P5 story', 'story', feature.id)
  const story2 = await mk('P5 story two', 'story', feature.id)

  /* create ─ refused, and the same payload WITH a legal parent is accepted (negative control: the refusal is about the parent, not the payload). */
  const orphanCreate = await api('/task/create', { title: 'P5 orphan task (create)', type: 'task', project: 'plain', requirementId: requirement.id })
  assert.equal(orphanCreate.status, 400, 'a task with no parent must be refused by /task/create')
  assert.ok(messageOf(orphanCreate).includes(oracle), `create must give the matrix reason.\nexpected to include: ${oracle}\ngot: ${messageOf(orphanCreate)}`)
  assert.equal(await cardByTitle('P5 orphan task (create)'), undefined, 'a refused card is not on the board')
  const goodTask = await mk('P5 valid task', 'task', story.id)
  assert.equal(goodTask.parent, story.id, 'the same kind of card with a legal parent is accepted')
  assert.equal((await boardTasks()).find(task => task.id === goodTask.id).rootType, 'pm_project', 'the root is derived from the parent chain')

  /* update ─ a type change that would orphan the card, and a re-parent to "no parent". */
  const retype = await api('/task/update', { id: story2.id, patch: { type: 'task', parent: '' } })
  assert.equal(retype.status, 400, 'turning a project-level story into a parentless task must be refused by /task/update')
  assert.ok(messageOf(retype).includes(oracle), `update (type change) must give the same reason.\ngot: ${messageOf(retype)}`)
  assert.equal((await boardTasks()).find(task => task.id === story2.id).type, 'story', 'a refused update changed nothing')
  const reparent = await api('/task/update', { id: goodTask.id, patch: { parent: '' } })
  assert.equal(reparent.status, 400, 'detaching a task from its parent must be refused by /task/update')
  assert.ok(messageOf(reparent).includes(oracle), `update (re-parent) must give the same reason.\ngot: ${messageOf(reparent)}`)
  assert.equal((await boardTasks()).find(task => task.id === goodTask.id).parent, story.id, 'the task is still under its parent')
  const moved = await api('/task/update', { id: goodTask.id, patch: { parent: story2.id } })
  assert.equal(moved.status, 200, `negative control: re-parenting to another legal parent is accepted (${messageOf(moved)})`)
  assert.equal((await boardTasks()).find(task => task.id === goodTask.id).parent, story2.id)

  /* import ─ the orphan is REPORTED refused with the same reason; its legal sibling is created. */
  const markdown = [
    '## Feature: P5 imported feature', '- work_type: Feature', '', '**Goal:** Ship the imported feature.', '', '### Acceptance Criteria', '1. It works', '',
    '### Subtask: P5 imported valid child', '- work_type: Subtask', '', '**Goal:** A task under its feature.', '', '#### Acceptance Criteria', '- child works', '',
    '## Task: P5 imported orphan task', '- work_type: Task', '', '**Goal:** A task with no parent.', '', '### Acceptance Criteria', '1. nothing', '',
  ].join('\n')
  const imported = await api('/spec/import', { name: 'p5.md', text: markdown, project: 'plain', dryRun: false })
  assert.equal(imported.status, 200, `import: ${messageOf(imported)}`)
  const orphanResult = imported.body.results.find(entry => entry.title === 'P5 imported orphan task')
  assert.ok(orphanResult?.refused === true, `the parentless imported task must be REPORTED refused: ${JSON.stringify(imported.body.results)}`)
  assert.ok(String(orphanResult.reason).includes(oracle), `import must give the same reason.\ngot: ${orphanResult.reason}`)
  assert.equal(await cardByTitle('P5 imported orphan task'), undefined, 'the refused import item was not created')
  const validImport = imported.body.results.find(entry => entry.title === 'P5 imported valid child')
  assert.ok(validImport?.id !== undefined && validImport.refused !== true, `negative control: the legal imported task is created (${JSON.stringify(validImport)})`)
  assert.equal(imported.body.refused, 1, 'the response counts exactly the refused item')
  assert.ok(imported.body.created >= 2, 'the legal cards of the same upload were created')

  /* generated children ─ a child is always created UNDER its parent, in the kind the matrix allows: a parent that allows no children refuses them all
     (never a guess), and a legal parent accepts them. A parent whose placement the validator refuses (depth ceiling) is refused with the matrix text. */
  const store = await tempStore(t, state => {
    state.tasks = [
      boardCard('bug-parent', { type: 'bug', status: 'design', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
      boardCard('story-parent', { type: 'story', status: 'design', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
    ]
  })
  const split = (card, titles) => submitEvent(store, {
    name: 'delivery.resolved', source: 'agent', actor: 'p02',
    payload: { card_id: card, run_id: 'dm-1', agent_id: 'AGT-DELIVERY-MGR', action: 'split_card', children: titles.map(title => ({ title, card_goal: `Goal of ${title}`, acceptance_criteria: [`${title} is done`] })) },
  })
  await split('bug-parent', ['G1 child a', 'G1 child b'])
  const bugParent = cardOf(store, 'bug-parent')
  assert.equal(store.snapshot().tasks.filter(entry => entry.parent === 'bug-parent').length, 0, 'a bug cannot have children: nothing was generated under it')
  assert.match(bugParent.blocked?.reason ?? '', /^Partial-content refusal: none of the 2 proposed card\(s\) were created, because 2 of them were refused/, 'the parent says the whole proposal was refused')
  assert.match(bugParent.blocked.reason, /cannot have children/)
  await split('story-parent', ['G2 child a', 'G2 child b'])
  const storyKids = store.snapshot().tasks.filter(entry => entry.parent === 'story-parent')
  assert.deepEqual(storyKids.map(entry => entry.type), ['task', 'task'].sort(), 'negative control: a story takes task children (the kind the matrix allows under it)')
  assert.ok(storyKids.every(entry => parentAllowed(entry.type, 'story')))
  assert.equal(cardOf(store, 'story-parent').blocked?.until, 'sub-cards-done', 'no refusal: the parent just waits for its sub-cards')

  // legacy data already at the depth ceiling: the SAME placement validator refuses the generated child, with its own text
  const deep = [boardCard('d1', { type: 'epic', status: 'dev' })]
  for (let level = 2; level <= 8; level += 1) deep.push(boardCard(`d${level}`, { type: level % 2 === 0 ? 'feature' : 'story', status: level === 8 ? 'design' : 'dev', parent: `d${level - 1}`, ...(level === 8 ? { v8: { current_job_id: 'JOB-DELIVERY-MGR' } } : {}) }))
  const deepStore = await tempStore(t, state => { state.tasks = deep })
  let ceiling = ''
  try { checkParent(deep, { id: '', type: 'story' }, 'd8') } catch (error) { ceiling = error.message }
  assert.ok(ceiling.length > 0, 'sanity: the validator refuses a child under a depth-8 parent')
  await submitEvent(deepStore, { name: 'delivery.resolved', source: 'agent', actor: 'p02', payload: { card_id: 'd8', run_id: 'dm-2', agent_id: 'AGT-DELIVERY-MGR', action: 'split_card', children: [{ title: 'too deep a', card_goal: 'g', acceptance_criteria: ['a'] }, { title: 'too deep b', card_goal: 'g', acceptance_criteria: ['a'] }] } })
  assert.equal(deepStore.snapshot().tasks.filter(entry => entry.parent === 'd8').length, 0, 'no generated child was created beyond the depth ceiling')
  assert.ok(cardOf(deepStore, 'd8').blocked.reason.includes(ceiling.slice(0, 60)), `the generated-child refusal carries the validator's own text.\nexpected: ${ceiling}\ngot: ${cardOf(deepStore, 'd8').blocked.reason}`)
})

test('(5) splitting a requirement creates only legal cards: the legacy "requirement" kind is a story directly under its project', async () => {
  const requirement = await newRequirement('P02 split legality', 'plain', {
    discovery: { server: 'No server', auth: 'No auth', boundary: 'UI only' },
    points: [
      { id: 'p1', title: 'First point', acceptance: ['first point works'] },
      { id: 'p2', title: 'Second point', acceptance: ['second point works'] },
    ],
  })
  const unreviewed = await api('/requirement/split', { id: requirement.id })
  assert.equal(unreviewed.status, 400, 'the split door keeps its review gate')
  const review = await approve(requirement.id)
  assert.equal(review.status, 200, `review: ${messageOf(review)}`)
  assert.equal(review.body.splitSkipped, '', `approval splits through the same door: ${review.body.splitSkipped}`)
  assert.equal(review.body.split.created.length, 2)
  const cards = (await boardTasks()).filter(task => task.requirementId === requirement.id)
  assert.equal(cards.length, 2)
  for (const card of cards) {
    const kind = canonicalType(card.type).type
    assert.equal(kind, 'story', `${card.title}: legacy "${card.type}" maps to story`)
    assert.equal(card.parent, '', 'a split card sits directly under its project')
    assert.equal(card.rootType, 'pm_project')
    assert.ok(parentAllowed(kind, 'pm_project'), 'the matrix allows this kind directly under a project')
  }
  // negative control: a second split has nothing left to create (no duplicate cards through the same door)
  const again = await api('/requirement/split', { id: requirement.id })
  assert.equal(again.status, 400, 'all feature points already have cards')
  assert.equal((await boardTasks()).filter(task => task.requirementId === requirement.id).length, 2)
})

test('(5) structural guard: cards are created ONLY through createTask, and every writer goes through the one validator', () => {
  const read = file => readFileSync(join(ROOT, file), 'utf8')
  const sources = []
  const walk = dir => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${name}`
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel)
      else if (name.endsWith('.js')) sources.push(rel)
    }
  }
  walk('src')
  sources.push('index.js')
  const writers = sources.filter(file => /\btasks\s*\.\s*(unshift|push)\s*\(/.test(read(file)))
  assert.deepEqual(writers, ['index.js'], `only index.js may add a card to state.tasks (found: ${writers.join(', ')})`)
  const index = read('index.js')
  assert.equal(index.match(/state\.tasks\.unshift\(/g)?.length, 1, 'index.js has exactly one state.tasks.unshift(')
  // one assembler (buildTask) validates through resolveRelationPatch; the single create and the all-or-none batch BOTH build through it, then screen, then insert
  const buildBody = index.slice(index.indexOf('function buildTask('), index.indexOf('function insertBuiltTask('))
  assert.ok(buildBody.includes('resolveRelationPatch(state, null, patch)'), 'buildTask validates through resolveRelationPatch before anything is written')
  const createBody = index.slice(index.indexOf('async function createTask('), index.indexOf('async function createTasks('))
  assert.ok(/buildTask\(store\.snapshot\(\), input(?:, options)?\)/.test(createBody) && createBody.indexOf('buildTask(') < createBody.indexOf('screenForCreate('), 'createTask: placement is judged before the PHI screen runs')
  const batchBody = index.slice(index.indexOf('async function createTasks('), index.indexOf('/** 标题归一后比较'))
  assert.ok(batchBody.includes('buildTask(virtual, input, options)') && batchBody.includes('buildTask(state, input, options)'), 'createTasks validates every card in phase 1 and builds them again inside ONE mutation')
  assert.ok(batchBody.indexOf('store.mutate(') > batchBody.indexOf('return { ok: false, created: [], refused'), 'createTasks writes nothing before every card has passed phase 1')
  assert.equal((batchBody.match(/store\.mutate\(/g) ?? []).length, 1, 'the batch is ONE mutation, so a throw rolls every sibling back')
  const executor = read('src/host/executor.js')
  assert.ok(/resolveRelationPatch\(state, task, normalized\)/.test(executor.slice(executor.indexOf('export async function updateTask'))), 'executor.updateTask validates through resolveRelationPatch')
  // the other creators hold no card list of their own: they only call the injected createTask door
  assert.ok(/deps\.createTask\(store, input/.test(read('src/host/spec-import.js')), 'spec-import creates through deps.createTask')
  assert.ok(/host\.createTasks\(store, proposals\)/.test(read('src/host/integrations.js')), 'create_children creates ALL OR NONE through host.createTasks (the one atomic door)')
  assert.ok(!/host\.createTask\(store/.test(read('src/host/integrations.js')), 'create_children never falls back to one-by-one creation')
  assert.ok(/await createMany\(store, proposals\)/.test(read('src/host/split.js')), 'a requirement split creates all or none through createMany')
  assert.ok(/host\.createTask\(store, body\)/.test(read('src/host/routes/tasks.js')), '/task/create creates through host.createTask')
  assert.ok(/host\.createTask\(store, input\)/.test(read('src/host/tools.js')), 'the studio_task_create tool creates through host.createTask')
  for (const file of ['src/host/spec-import.js', 'src/host/integrations.js', 'src/host/split.js', 'src/host/routes/tasks.js', 'src/host/routes/requirements.js', 'src/host/routes/v8.js', 'src/host/tools.js']) {
    assert.ok(!/\bstate\.tasks\s*=\s*\[/.test(read(file)) && !/\.tasks\s*\.\s*(unshift|push|splice)\(/.test(read(file)), `${file} does not write cards into the ledger directly`)
  }
})

/* ═══════════════ (7) full-payload screening ═══════════════ */

test('(7) full-payload screening: PHI hidden in any field of any card of a regulated project is refused, and `screened:true` cannot skip it', async () => {
  const requirement = await newRequirement('P02 regulated payloads', 'clinic')
  const parentCard = await api('/task/create', { title: 'P7 clean feature', type: 'feature', project: 'clinic', requirementId: requirement.id })
  assert.equal(parentCard.status, 200, `negative control: a clean card is created in the regulated project (${messageOf(parentCard)})`)
  const clean = { type: 'bug', project: 'clinic' }
  const hidden = [
    ['brief goal (body.v8.card_goal)', { v8: { card_goal: `Patient ${PHI_MARKER} must be exported` } }],
    ['checklist item', { checklist: [{ text: `Verify ${PHI_MARKER}` }] }],
    ['handoff', { handoff: { decision: `Use ${PHI_MARKER} as the key` } }],
    ['tags', { tags: ['ok', PHI_MARKER] }],
    ['artifact body', { artifacts: [{ kind: 'doc', title: 'Notes', content: `Patient record ${PHI_MARKER}` }] }],
    ['requirement text body', { requirement: `Background: ${PHI_MARKER}` }],
    ['card that HAS a parent and a requirementId', { type: 'story', parent: parentCard.body.task.id, requirementId: requirement.id, requirement: `Under a parent: ${PHI_MARKER}` }],
  ]
  for (const [where, extra] of hidden) {
    const title = `P7 PHI in ${where}`
    const before = phi.calls.length
    const refused = await api('/task/create', { title, ...clean, ...extra })
    assert.ok([400, 422].includes(refused.status), `${where}: expected 400/422, got ${refused.status} ${messageOf(refused)}`)
    assert.match(messageOf(refused), /PHI detected/i, `${where}: the refusal names the PHI detection`)
    assert.equal(await cardByTitle(title), undefined, `${where}: the refused card is not on the board`)
    assert.equal(phi.calls.length, before + 1, `${where}: the screen really looked at this payload`)
    assert.ok(phi.calls.at(-1).includes(PHI_MARKER), `${where}: the PHI text was part of what the screen judged (the complete payload is screened)`)
    // negative control: the SAME payload shape with the PHI removed passes
    const sanitized = JSON.parse(JSON.stringify({ title: `${title} (clean)`, ...clean, ...extra }).split(PHI_MARKER).join('redacted'))
    const accepted = await api('/task/create', sanitized)
    assert.equal(accepted.status, 200, `${where}: negative control, the clean twin is accepted (${messageOf(accepted)})`)
  }
  // a client cannot say "already screened": the flag is ignored over HTTP, at the top level and inside the brief
  for (const [label, extra] of [['top-level', { screened: true }], ['inside v8', { v8: { card_goal: `x ${PHI_MARKER}`, screened: true } }], ['in a header-like field', { screened: 'true', requirement: `by ${PHI_MARKER}` }]]) {
    const title = `P7 screened flag ${label}`
    const refused = await api('/task/create', { title, ...clean, requirement: `body ${PHI_MARKER}`, ...extra })
    assert.ok([400, 422].includes(refused.status) && /PHI detected/i.test(messageOf(refused)), `screened:true (${label}) must not bypass the screen: ${refused.status} ${messageOf(refused)}`)
    assert.equal(await cardByTitle(title), undefined)
  }
})

test('(7) the screen fails CLOSED, runs only for regulated projects, and a clean payload passes', async () => {
  // screen unreachable: the card is NOT created (a silent skip would leak PHI into agent context)
  phi.down = true
  try {
    const before = phi.calls.length
    const down = await api('/task/create', { title: 'P7 screen down', type: 'bug', project: 'clinic', requirement: 'perfectly clean text' })
    assert.ok([400, 422, 503].includes(down.status), `expected a refusal while the screen is unreachable, got ${down.status}`)
    assert.match(messageOf(down), /could not be reached|not created/i, 'the refusal says the screen was unreachable and nothing was created')
    assert.equal(await cardByTitle('P7 screen down'), undefined, 'fail closed: no card without a screen verdict')
    assert.equal(phi.calls.length, before + 1, 'the screen was attempted')
  } finally { phi.down = false }
  // negative control: the same card with the screen reachable is created
  const up = await api('/task/create', { title: 'P7 screen up', type: 'bug', project: 'clinic', requirement: 'perfectly clean text' })
  assert.equal(up.status, 200, messageOf(up))
  assert.ok(await cardByTitle('P7 screen up'))

  // an ordinary project is never screened: even text the analyzer would flag creates the card, and the analyzer is not called
  const calls = phi.calls.length
  const plain = await api('/task/create', { title: 'P7 plain project', type: 'bug', project: 'plain', requirement: `an ordinary project ${PHI_MARKER}` })
  assert.equal(plain.status, 200, `a non-regulated project is never screened: ${messageOf(plain)}`)
  assert.equal(phi.calls.length, calls, 'the PHI analyzer was not called for a non-regulated project')
  // ...and neither is a card with no project at all
  const none = await api('/task/create', { title: 'P7 no project', type: 'bug', requirement: PHI_MARKER })
  assert.equal(none.status, 200, messageOf(none))
  assert.equal(phi.calls.length, calls, 'no project, no screen')
})

test('(7) import and split screen too: the importer screens the whole upload once; every split card is screened with its requirement link', async () => {
  // import: PHI anywhere in the upload -> 422, nothing created
  const dirty = ['## Feature: P7 import dirty', '- work_type: Feature', '', `**Goal:** Patient ${PHI_MARKER}`, '', '### Acceptance Criteria', '1. ok', ''].join('\n')
  const refused = await api('/spec/import', { name: 'dirty.md', text: dirty, project: 'clinic', dryRun: false })
  assert.equal(refused.status, 422, `a regulated import with PHI is refused at the door: ${messageOf(refused)}`)
  assert.equal(refused.body.error, 'phi_detected')
  assert.equal(await cardByTitle('P7 import dirty'), undefined)
  // a clean two-card upload is screened ONCE as a whole (the importer passes the in-process {screened:true} option after that), and created
  const cleanSpec = ['## Feature: P7 import clean', '- work_type: Feature', '', '**Goal:** Clean feature.', '', '### Acceptance Criteria', '1. ok', '', '### Subtask: P7 import clean child', '- work_type: Subtask', '', '**Goal:** Clean child.', '', '#### Acceptance Criteria', '- ok', ''].join('\n')
  const before = phi.calls.length
  const ok = await api('/spec/import', { name: 'clean.md', text: cleanSpec, project: 'clinic', dryRun: false })
  assert.equal(ok.status, 200, messageOf(ok))
  assert.equal(ok.body.created, 2, 'both cards were created')
  assert.equal(phi.calls.length, before + 1, 'the whole upload was screened exactly once')
  assert.ok(phi.calls.at(-1).includes('Clean child'), 'that one screen covered every card of the upload')

  // split: PHI in a feature point -> no card is created
  const dirtyReq = await newRequirement('P7 dirty requirement', 'clinic', {
    discovery: { server: 'x', auth: 'x', boundary: 'x' },
    points: [{ id: 'p1', title: `Export for ${PHI_MARKER}`, acceptance: ['it exports'] }],
  })
  const dirtyReview = await approve(dirtyReq.id)
  assert.equal(dirtyReview.status, 200, messageOf(dirtyReview))
  assert.equal(dirtyReview.body.split, null, 'the automatic split created nothing')
  assert.match(dirtyReview.body.splitSkipped, /PHI detected/i, 'and says why: the feature point carries PHI')
  const split = await api('/requirement/split', { id: dirtyReq.id })
  assert.equal(split.status, 400, 'splitting a feature point that carries PHI is refused')
  assert.match(messageOf(split), /PHI detected/i)
  assert.equal((await boardTasks()).filter(task => task.requirementId === dirtyReq.id).length, 0, 'no card was created from the dirty point')
  // clean points: each created card is screened individually even though it carries a requirementId
  const cleanReq = await newRequirement('P7 clean requirement', 'clinic', {
    discovery: { server: 'x', auth: 'x', boundary: 'x' },
    points: [{ id: 'p1', title: 'Clean point one', acceptance: ['one works'] }, { id: 'p2', title: 'Clean point two', acceptance: ['two works'] }],
  })
  const calls = phi.calls.length
  const done = await approve(cleanReq.id)
  assert.equal(done.status, 200, messageOf(done))
  assert.equal(done.body.split.created.length, 2, done.body.splitSkipped)
  assert.equal(phi.calls.length, calls + 2, 'each split card (they all carry a requirementId) went through its own screen')
})

test('(7) generated children are untrusted: a child with PHI is not created and the parent is Blocked with the REFUSED reason; an unscreenable child is refused too', async t => {
  const store = await tempStore(t, state => {
    state.config.projects = [{ id: 'clinic', name: 'Clinic', project_regulated: true, services: [], iterations: [] }, { id: 'plain', name: 'Plain', project_regulated: false, services: [], iterations: [] }]
    state.tasks = [
      boardCard('dm-phi', { type: 'story', status: 'design', project: 'clinic', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
      boardCard('dm-down', { type: 'story', status: 'design', project: 'clinic', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
      boardCard('dm-plain', { type: 'story', status: 'design', project: 'plain', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
      boardCard('dm-leaf-up', { type: 'story', status: 'dev', project: 'plain' }),
      boardCard('dm-leaf', { type: 'task', status: 'design', project: 'plain', parent: 'dm-leaf-up', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }),
    ]
  })
  const split = (card, children) => submitEvent(store, { name: 'delivery.resolved', source: 'agent', actor: 'p02', payload: { card_id: card, run_id: 'dm-1', agent_id: 'AGT-DELIVERY-MGR', action: 'split_card', children } })
  const child = (title, goal = `Goal of ${title}`) => ({ title, card_goal: goal, acceptance_criteria: [`${title} done`] })
  const kids = parent => store.snapshot().tasks.filter(entry => entry.parent === parent)

  // PHI in the second child's brief goal: ALL OR NONE (owner decision 2026-12-13): not even the clean sibling is created
  const outcome = await split('dm-phi', [child('clean child'), child('dirty child', `Handle ${PHI_MARKER}`)])
  assert.deepEqual(kids('dm-phi').map(entry => entry.title), [], 'NONE of the proposed siblings was created, not even the clean one')
  const blocked = cardOf(store, 'dm-phi').blocked
  assert.ok(blocked !== null, 'the parent is Blocked')
  assert.equal(blocked.until, 'human-decision', 'a person decides what to do about the refused proposal')
  assert.match(blocked.reason, /^Partial-content refusal: none of the 2 proposed card\(s\) were created, because 1 of them was refused/)
  assert.match(blocked.reason, /dirty child: .*PHI detected/i, 'the reason names the refused child and carries the screen verdict')
  assert.equal(cardOf(store, 'dm-phi').blockedReason, blocked.reason, 'the legacy mirror says the same')
  // the explicit refusal is returned to the caller...
  assert.equal(outcome.ok, true, 'the event itself committed')
  assert.deepEqual(outcome.effect_results.map(entry => [entry.type, entry.status, entry.code, entry.created, entry.proposed]), [['create_children', 'refused', 'partial_content_refusal', 0, 2]])
  assert.deepEqual(outcome.effect_results[0].refused.map(entry => entry.title), ['dirty child'])
  // ...and the rationale is PRESERVED on the card, not just in a transient log
  const kept = cardOf(store, 'dm-phi')
  assert.deepEqual([kept.v8.split_refusal.kind, kept.v8.split_refusal.proposed, kept.v8.split_refusal.created], ['partial_content_refusal', 2, 0])
  assert.deepEqual(kept.v8.split_refusal.refused.map(entry => entry.title), ['dirty child'])
  assert.ok(kept.history.some(entry => /create_children refused as a whole/.test(entry.note)), 'history')
  assert.ok(kept.comments.some(entry => /refused as a whole and NO sub-card was created/.test(entry.body) && /dirty child/.test(entry.body)), 'a comment lists every refused child')

  // screen unreachable: BOTH children are refused (nothing generated without a verdict)
  phi.down = true
  try { await split('dm-down', [child('down a'), child('down b')]) } finally { phi.down = false }
  assert.equal(kids('dm-down').length, 0, 'fail closed for generated children')
  assert.match(cardOf(store, 'dm-down').blocked.reason, /^Partial-content refusal: none of the 2 proposed card\(s\) were created, because 2 of them were refused/)

  // negative controls: the same split in a NON-regulated project is created whole, and the parent just waits for its sub-cards
  const calls = phi.calls.length
  await split('dm-plain', [child('plain a', `Mentions ${PHI_MARKER}`), child('plain b')])
  assert.equal(kids('dm-plain').length, 2, 'a non-regulated project is not screened')
  assert.equal(phi.calls.length, calls, 'the analyzer was not called')
  assert.equal(cardOf(store, 'dm-plain').blocked.until, 'sub-cards-done')

  // a parent kind that allows no children (a task): every generated child is refused
  await split('dm-leaf', [child('leaf a'), child('leaf b')])
  assert.equal(kids('dm-leaf').length, 0)
  assert.match(cardOf(store, 'dm-leaf').blocked.reason, /^Partial-content refusal: none of the 2 proposed card\(s\) were created/)
  assert.match(cardOf(store, 'dm-leaf').blocked.reason, /a task card cannot have children/)
})

/* ═══════════════ (9) changed paths: integration half ═══════════════ */

async function buildBoardStore(t, { writeSet, worktree = null }) {
  return tempStore(t, state => {
    state.tasks = [boardCard('t-1', { status: 'dev_ready', worktree, v8: { write_set: writeSet } })]
  })
}

test('(9) build.submitted is judged on the REAL changed paths: outside the write set is refused (422), unreadable is refused (409), inside is accepted', async t => {
  const head = sha('p9-head')
  const reader = result => async (card, requestedSha) => { reader.calls.push([card.id, requestedSha]); return result }
  reader.calls = []

  // 1. real paths outside the allowed set -> 422 write_set_violation, and nothing moved
  const outside = await buildBoardStore(t, { writeSet: ['src/api/**'] })
  await submitEvent(outside, claimEvent('t-1', 'run-1'))
  const violation = await refusal(submitEvent(outside, buildEvent('t-1', 'run-1', head, { changed_files: ['src/api/a.js'] }), { changedPaths: reader({ ok: true, files: ['src/api/a.js', 'package.json'] }) }))
  assert.equal(violation.code, 'write_set_violation')
  assert.equal(violation.status, 422)
  assert.match(violation.message, /package\.json/, 'the refusal names the offending file')
  assert.equal(cardOf(outside, 't-1').status, 'dev', 'a refused build moved nothing')
  assert.equal(cardOf(outside, 't-1').v8.head_commit_sha, '', 'and bound no commit')
  assert.deepEqual(reader.calls.at(-1), ['t-1', head], 'the gateway asked the reader about exactly the submitted commit')

  // 2. the real paths cannot be read -> 409 changed_paths_unverified (an unverifiable change is not an allowed one)
  const unreadable = await refusal(submitEvent(outside, buildEvent('t-1', 'run-1', head), { changedPaths: reader({ ok: false, reason: 'this card has no worktree' }) }))
  assert.equal(unreadable.code, 'changed_paths_unverified')
  assert.equal(unreadable.status, 409)
  assert.match(unreadable.message, /no worktree/, 'the reader\'s reason is surfaced')
  assert.equal(cardOf(outside, 't-1').status, 'dev')

  // 3. everything inside the allowed set -> accepted (negative control for 1 and 2: the same card, the same commit)
  const accepted = await submitEvent(outside, buildEvent('t-1', 'run-1', head, { changed_files: ['src/api/a.js'] }), { changedPaths: reader({ ok: true, files: ['src/api/a.js', 'src/api/v2/b.js'] }) })
  assert.equal(accepted.duplicate, false)
  assert.equal(accepted.column, 'review')
  assert.equal(cardOf(outside, 't-1').v8.head_commit_sha, head, 'the accepted build is bound to its commit')

  // 4. a card WITHOUT a write set is not restricted and never reads git
  const free = await buildBoardStore(t, { writeSet: [] })
  await submitEvent(free, claimEvent('t-1', 'run-1'))
  const spy = reader({ ok: false, reason: 'must not be asked' })
  const before = reader.calls.length
  await submitEvent(free, buildEvent('t-1', 'run-1', head), { changedPaths: spy })
  assert.equal(reader.calls.length, before, 'no write set, no git read')
  assert.equal(cardOf(free, 't-1').status, 'review')
})

const gitAvailable = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()

test('(9) actualChangedPaths on a REAL git repo: lists the commit\'s files against the base branch, both names of a rename, and refuses what it cannot inspect', { skip: gitAvailable ? false : 'git is not on PATH: the real-repository half of (9) cannot run here' }, async t => {
  const repo = mkdtempSync(join(tmpdir(), 'dsh-p02-git-'))
  tempDirs.push(repo)
  t.after(() => { try { rmSync(repo, { recursive: true, force: true }) } catch { /* best effort */ } })
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' }
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=P02 Test', '-c', 'user.email=p02@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('symbolic-ref', 'HEAD', 'refs/heads/main') // portable across git versions (no `init -b`)
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'keep.txt'), 'this file will be renamed so git sees a rename\nwith enough content to be similar\nline three\nline four\n')
  git('add', '-A'); git('commit', '-q', '-m', 'base')
  const baseSha = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-b', 'feature')
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
  git('mv', 'keep.txt', 'moved.txt')
  writeFileSync(join(repo, 'src', 'new.js'), 'export const x = 1\n')
  git('add', '-A'); git('commit', '-q', '-m', 'feature work')
  const head = git('rev-parse', 'HEAD')
  assert.notEqual(head, baseSha)
  const task = { id: 't-git', worktree: { path: repo, base: 'main' } }
  const notARepo = mkdtempSync(join(tmpdir(), 'dsh-p02-notgit-'))
  tempDirs.push(notARepo)
  t.after(() => { try { rmSync(notARepo, { recursive: true, force: true }) } catch { /* best effort */ } })

  const out = await actualChangedPaths(task, head)
  assert.equal(out.ok, true, `the commit can be inspected: ${out.reason}`)
  assert.deepEqual([...out.files].sort(), ['a.txt', 'keep.txt', 'moved.txt', 'src/new.js'], 'files of the commit relative to the base branch, with BOTH names of the rename (--no-renames)')
  assert.equal(out.base, 'main')
  // refusals: every one is ok:false with a reason, never a throw
  for (const [label, run, expected] of [
    ['a short sha', () => actualChangedPaths(task, head.slice(0, 7)), /40-hex/],
    ['an uppercase sha', () => actualChangedPaths(task, head.toUpperCase()), /40-hex/],
    ['an unknown commit', () => actualChangedPaths(task, sha('not-in-this-repo')), /not in the card's worktree/],
    ['a card with no worktree', () => actualChangedPaths({ id: 't-none' }, head), /no worktree/],
    ['a worktree path that is not a repository', () => actualChangedPaths({ id: 't-bad', worktree: { path: notARepo, base: 'main' } }, head), /not in the card's worktree/],
  ]) {
    const bad = await run()
    assert.equal(bad.ok, false, `${label} must be refused`)
    assert.match(bad.reason, expected, `${label}: reason`)
  }

  // end to end through the REAL gateway reader (no injected changedPaths): the repo above decides
  const gateway = async (writeSet, runId) => {
    const store = await buildBoardStore(t, { writeSet, worktree: task.worktree })
    await submitEvent(store, claimEvent('t-1', runId))
    return { store, run: () => submitEvent(store, buildEvent('t-1', runId, head)) }
  }
  // a write set that forgets the rename's OLD name: the rename cannot hide a path outside the set
  const hidden = await gateway(['a.txt', 'moved.txt', 'src/**'], 'run-git-1')
  const violation = await refusal(hidden.run())
  assert.equal(violation.code, 'write_set_violation')
  assert.match(violation.message, /keep\.txt/, 'the old name of the rename is judged too')
  // a write set that covers every real change accepts the same commit
  const covered = await gateway(['a.txt', 'keep.txt', 'moved.txt', 'src/**'], 'run-git-2')
  assert.equal((await covered.run()).column, 'review')
  assert.equal(cardOf(covered.store, 't-1').v8.head_commit_sha, head)
  // a card with a write set but no worktree at all cannot be verified
  const nowhere = await buildBoardStore(t, { writeSet: ['src/**'] })
  await submitEvent(nowhere, claimEvent('t-1', 'run-git-3'))
  assert.equal((await refusal(submitEvent(nowhere, buildEvent('t-1', 'run-git-3', head)))).code, 'changed_paths_unverified')
})

/* ═══════════════ (13) hard deletion is unavailable; cancellation preserves evidence ═══════════════ */

async function evidenceOf(id) {
  const parts = (await api('/task/parts', { id })).body
  const comments = (await api('/task/comments', { id })).body.comments
  const card = (await boardTasks()).find(task => task.id === id)
  return { checklist: parts.checklist, cases: parts.cases.map(item => item.title), history: parts.history, comments: comments.map(item => item.body), artifacts: (card?.artifacts ?? []).map(item => item.title), present: card !== undefined }
}

test('(13) hard deletion is unavailable: /task/delete and /reset answer 405 hard_delete_disabled and every card keeps all its evidence', async () => {
  const created = await api('/task/create', {
    title: 'P13 evidence card', type: 'bug', project: 'plain',
    checklist: [{ text: 'first thing' }, { text: 'second thing' }],
    artifacts: [{ kind: 'doc', title: 'Design note', content: 'the rationale' }],
    cases: [{ title: 'case one', expected: 'works' }],
    handoff: { decision: 'we decided this' },
  })
  assert.equal(created.status, 200, messageOf(created))
  const id = created.body.task.id
  assert.equal((await api('/task/comment', { id, body: 'a durable comment', author: 'QA' })).status, 200)
  const before = await evidenceOf(id)
  assert.equal(before.checklist.length >= 2, true)
  assert.deepEqual(before.comments, ['a durable comment'])
  assert.deepEqual(before.cases, ['case one'])
  assert.deepEqual(before.artifacts, ['Design note'])
  const cardsBefore = (await boardTasks()).length

  // the destructive-operation guard comes first (400 without the confirmation word); with it, the route still refuses
  const unconfirmed = await api('/task/delete', { id })
  assert.equal(unconfirmed.status, 400)
  assert.equal(unconfirmed.body.code, 'confirm_required')
  const deleted = await api('/task/delete', { id, confirm: 'DELETE' })
  assert.equal(deleted.status, 405, 'even a confirmed delete is refused')
  assert.equal(deleted.body.error, 'hard_delete_disabled')
  assert.deepEqual(await evidenceOf(id), before, 'the card, its comments, history, checklist, artifacts and cases are all still there, unchanged')

  const wipeUnconfirmed = await api('/reset', {})
  assert.equal(wipeUnconfirmed.status, 400)
  const wipe = await api('/reset', { confirm: 'RESET' })
  assert.equal(wipe.status, 405)
  assert.equal(wipe.body.error, 'hard_delete_disabled')
  assert.equal((await boardTasks()).length, cardsBefore, 'a board wipe removed no card')
  assert.deepEqual(await evidenceOf(id), before)
})

test('(13) cancellation preserves evidence, blocks every further move, is refused on a Done card, and a cancelled blocker still blocks its dependant until the edge is removed', async t => {
  const created = await api('/task/create', {
    title: 'P13 to be cancelled', type: 'bug', project: 'plain',
    checklist: [{ text: 'keep me' }], artifacts: [{ kind: 'doc', title: 'Keep note', content: 'body' }], cases: [{ title: 'keep case', expected: 'x' }],
  })
  const id = created.body.task.id
  await api('/task/comment', { id, body: 'keep this comment', author: 'QA' })
  const before = await evidenceOf(id)
  const statusBefore = (await boardTasks()).find(task => task.id === id).status

  const missingReason = await api('/v8/events', { event: 'card.cancelled', payload: { card_id: id } })
  assert.equal(missingReason.status, 422, 'a cancellation must say why')
  // (the HTTP reply of this call is asserted by its own test below; here the COMMITTED outcome is what matters)
  await api('/v8/events', { event: 'card.cancelled', payload: { card_id: id, reason: 'superseded by the new plan' } })
  const after = await evidenceOf(id)
  assert.equal(after.present, true, 'the cancelled card is still on the board')
  assert.deepEqual({ ...after, history: undefined }, { ...before, history: undefined }, 'checklist, cases, comments and artifacts are untouched by the cancellation')
  assert.ok(after.history.length > before.history.length, 'the cancellation itself is added to the history')
  assert.ok(after.history.slice(0, before.history.length).every((entry, index) => entry.note === before.history[index].note), 'earlier history entries are preserved verbatim')
  assert.match(after.history.at(-1).note, /card\.cancelled: superseded by the new plan .*never deleted/)
  const read = (await api(`/v8/cards/${id}`)).body.card.v8
  assert.equal(read.cancelled.reason, 'superseded by the new plan')
  assert.ok(String(read.cancelled.by).length > 0, 'who cancelled it is recorded')
  assert.ok(read.cancelled.at > 0, 'when it was cancelled is recorded')

  // every further move is refused; a card that was NOT cancelled can make the same move (negative control)
  const move = await api('/task/update', { id, patch: { status: 'design' } })
  assert.equal(move.status, 400, 'a cancelled card cannot be moved')
  assert.match(messageOf(move), /cancelled/i)
  assert.equal((await boardTasks()).find(task => task.id === id).status, statusBefore, 'the cancelled card stayed where it was')
  const live = await api('/task/create', { title: 'P13 stays alive', type: 'bug', project: 'plain' })
  const liveMove = await api('/task/update', { id: live.body.task.id, patch: { status: 'design' } })
  assert.equal(liveMove.status, 200, `negative control: the same move works on a live card (${messageOf(liveMove)})`)

  // a cancelled card is still an OPEN blocker for its dependant (fail closed), in the state view AND in the scheduler's own calculation
  const dependant = await api('/task/create', { title: 'P13 dependant', type: 'bug', project: 'plain', dependsOn: [id] })
  assert.equal(dependant.status, 200, messageOf(dependant))
  const depId = dependant.body.task.id
  const open = async () => {
    const tasks = await boardTasks()
    const card = tasks.find(task => task.id === depId)
    return { view: card.v8view.blockers_open, waiting: waitingFor(card, new Map(tasks.map(task => [task.id, task]))) }
  }
  assert.deepEqual((await open()).view, [id], 'blockers_open lists the cancelled blocker')
  assert.deepEqual((await open()).waiting, [id], 'the scheduler waits for it too (same openBlockers)')
  // negative control: a live, unfinished blocker is open as well, but removing the edge is what frees the dependant
  const cleared = await api('/task/update', { id: depId, patch: { dependsOn: [] } })
  assert.equal(cleared.status, 200, messageOf(cleared))
  assert.deepEqual((await open()).view, [], 'removing the dependency edge frees the dependant')
  assert.deepEqual((await open()).waiting, [])
  // ...and replacing the edge with another card works the same way
  const replacement = await api('/task/update', { id: depId, patch: { dependsOn: [live.body.task.id] } })
  assert.equal(replacement.status, 200, messageOf(replacement))
  assert.deepEqual((await open()).view, [live.body.task.id], 'now blocked by the live card instead (not Done), no longer by the cancelled one')

  // a Done card can never be cancelled
  const store = await tempStore(t, state => { state.tasks = [boardCard('done-1', { status: 'done' })] })
  const done = await refusal(submitEvent(store, { name: 'card.cancelled', payload: { card_id: 'done-1', reason: 'too late' }, source: 'human', actor: 'p02' }))
  assert.equal(done.code, 'already_done')
  assert.equal(done.status, 409)
  assert.equal(cardOf(store, 'done-1').v8.cancelled, null, 'a Done card carries no cancellation')
  assert.equal(cardOf(store, 'done-1').status, 'done')
})

test('(13) POST /v8/events card.cancelled answers 200 with the new state (and does not fail after committing)', async () => {
  const created = await api('/task/create', { title: 'P13 cancel reply', type: 'bug', project: 'plain' })
  const id = created.body.task.id
  const cancelled = await api('/v8/events', { event: 'card.cancelled', payload: { card_id: id, reason: 'no longer needed' } })
  assert.equal(cancelled.status, 200, `the cancellation committed, so the reply must be a success: ${JSON.stringify(cancelled.body).slice(0, 200)}`)
  assert.equal(cancelled.body.ok, true)
})

test('(13) a failed test case opens its bug: linked by discovered_from, and parented to the failing card ONLY where the matrix allows a bug under it', async () => {
  const requirement = await newRequirement('P13 bug-from-case requirement')
  const make = async (title, type) => {
    const created = await api('/task/create', { title, type, project: 'plain', requirementId: requirement.id })
    assert.equal(created.status, 200, `${type} create: ${messageOf(created)}`)
    return created.body.task
  }
  const failCase = async card => {
    const added = await api('/task/case', { id: card.id, action: 'add', cases: [{ title: `case of ${card.title}`, expected: 'it works', url: '/x', method: 'GET', expectStatus: 200 }] })
    assert.equal(added.status, 200, `add case: ${messageOf(added)}`)
    const caseId = (added.body.task?.cases ?? (await api('/task/parts', { id: card.id })).body.cases ?? [])[0]?.id
    assert.ok(caseId, 'the case has an id')
    return api('/task/case', { id: card.id, action: 'update', caseId, result: 'fail', note: 'actual: boom' })
  }
  // a bug can NOT sit under a story or a task: it stands under its project, linked back to the card it was discovered from
  const story = await make('P13 story with a failing case', 'story')
  const underStory = await failCase(story)
  assert.equal(underStory.status, 200)
  assert.equal(String(underStory.body.autoBugError ?? ''), '', `the bug was created, not refused: ${underStory.body.autoBugError}`)
  const storyBug = (await boardTasks()).find(task => task.type === 'bug' && task.bugSource?.taskId === story.id)
  assert.ok(storyBug, 'a failed case on a story opens a bug')
  assert.equal(storyBug.parent, '', 'a bug cannot be a child of a story, so it has no parent card')
  assert.deepEqual(storyBug.links, [{ kind: 'discovered_from', target: story.id }], 'discovered_from points at the failing card')
  assert.equal(storyBug.bugSource.taskId, story.id, 'bugSource stays the exact correlation for the fix-and-retest loop')
  assert.equal(storyBug.rootType, 'pm_project')
  // negative control: under a FEATURE a bug is allowed, so the original parenting is kept
  const feature = await make('P13 feature with a failing case', 'feature')
  const underFeature = await failCase(feature)
  assert.equal(String(underFeature.body.autoBugError ?? ''), '', String(underFeature.body.autoBugError))
  const featureBug = (await boardTasks()).find(task => task.type === 'bug' && task.bugSource?.taskId === feature.id)
  assert.ok(featureBug, 'a failed case on a feature opens a bug')
  assert.equal(featureBug.parent, feature.id, 'a bug may sit under a feature')
  assert.deepEqual(featureBug.links, [{ kind: 'discovered_from', target: feature.id }])
})

/* ═══════════════ (3b) spec-import DRY RUN = the same validators as apply ═══════════════ */

const DRY_SPEC = `# Dry-run parity spec

## Card: Billing epic
- work_type: Epic

**Goal:** Everything billing.

### Acceptance Criteria
1. It ships

### Boundaries
- Never: touch auth

### Feature: Usage export
- work_type: Feature

**Goal:** Export usage.

### Acceptance Criteria
1. CSV downloads

### Boundaries
- Never: touch auth

#### Subtask: Validate dates
- depends_on: Usage export

**Goal:** Reject bad ranges.

#### Acceptance Criteria
1. end < start is rejected

#### Boundaries
- Never: touch auth

## Card: Orphan task
- work_type: Task

**Goal:** A task with no parent.

### Acceptance Criteria
1. Exists

### Boundaries
- Never: x

## Card: Task with a ghost dependency
- work_type: Story
- depends_on: Nothing like this exists

**Goal:** Depends on a card that is not there.

### Acceptance Criteria
1. Exists

### Boundaries
- Never: x

## Card: Story that names a missing parent
- work_type: Story
- parent: A card nobody wrote

**Goal:** Names a parent that does not exist.

### Acceptance Criteria
1. Exists

### Boundaries
- Never: x

## Card: A bug
- work_type: Bug

**Goal:** A defect.

### Acceptance Criteria
1. Fixed

### Boundaries
- Never: x

### Subtask: Child of a bug
**Goal:** A bug cannot have children.

#### Acceptance Criteria
1. Exists

#### Boundaries
- Never: x
`

test('(3b) dry run: every refusal and blocked card is reported BEFORE apply, and apply produces exactly the same verdicts and reasons', async () => {
  const dry = await api('/spec/import', { name: 'dry.md', text: DRY_SPEC, project: 'plain', dryRun: true })
  assert.equal(dry.status, 200, messageOf(dry))
  assert.equal(dry.body.dryRun, true)
  const before = (await boardTasks()).length
  const byTitle = Object.fromEntries(dry.body.items.map(item => [item.title, item]))
  const verdict = title => byTitle[title]?.verdict
  assert.equal(verdict('Billing epic'), 'ok')
  assert.equal(verdict('Usage export'), 'ok')
  assert.equal(verdict('Validate dates'), 'blocked', 'it names a dependency that exists only as a title, which cannot be resolved to a card')
  assert.equal(verdict('Orphan task'), 'refused', 'a task with no parent')
  assert.match(byTitle['Orphan task'].refusal, /can only sit under feature \/ story \/ process \/ campaign \/ request/)
  assert.equal(verdict('Task with a ghost dependency'), 'blocked')
  assert.match(byTitle['Task with a ghost dependency'].dependency_problems.join(' '), /does not match any card in this file or on the board/)
  assert.equal(verdict('Story that names a missing parent'), 'refused')
  assert.match(byTitle['Story that names a missing parent'].refusal, /matches no card on the board or in this file/)
  assert.equal(verdict('A bug'), 'ok')
  assert.equal(verdict('Child of a bug'), 'refused')
  assert.match(byTitle['Child of a bug'].refusal, /bug card cannot have children/)
  assert.deepEqual(dry.body.counts, { ok: 3, refused: 3, blocked: 2, skipped: 0 })
  assert.equal(dry.body.screen.status, 'not_required')
  assert.equal(dry.body.can_apply, true)
  assert.equal((await boardTasks()).length, before, 'the dry run wrote nothing')

  // apply: same input, and every verdict and reason is the one the preview gave
  const applied = await api('/spec/import', { name: 'dry.md', text: DRY_SPEC, project: 'plain', dryRun: false })
  assert.equal(applied.status, 200, messageOf(applied))
  const result = Object.fromEntries(applied.body.results.map(entry => [entry.title, entry]))
  for (const item of dry.body.items) {
    const outcome = result[item.title]
    if (item.verdict === 'refused') {
      assert.equal(outcome.refused, true, `${item.title}: apply refuses what the dry run refused`)
      assert.equal(outcome.reason, item.refusal, `${item.title}: the same reason text`)
    } else {
      assert.ok(outcome.id, `${item.title}: apply creates what the dry run accepted`)
      assert.equal(outcome.blocked === true, item.verdict === 'blocked', `${item.title}: blocked in apply exactly when blocked in the dry run`)
      if (item.verdict === 'blocked') assert.deepEqual(outcome.dependency_problems, item.dependency_problems, `${item.title}: the same dependency problems`)
    }
  }
  assert.equal(applied.body.created, dry.body.counts.ok + dry.body.counts.blocked)
  assert.equal(applied.body.refused, dry.body.counts.refused)
  assert.equal(applied.body.blocked, dry.body.counts.blocked)
  assert.equal((await boardTasks()).length, before + applied.body.created, 'only the cards the preview accepted exist, and nothing was silently re-parented')
  // fail closed: nothing that names a missing parent was created detached, and the blocked card kept its reason
  assert.equal((await boardTasks()).some(task => task.title === 'Story that names a missing parent'), false)
  const blocked = (await boardTasks()).find(task => task.title === 'Task with a ghost dependency')
  assert.ok(blocked.blocked && /does not match any card/.test(String(blocked.blockedReason)), 'the blocked card keeps the rationale')
})

test('(3b) dry run: a type that is changed to fit its parent (feature under a feature becomes a story) is announced in the preview and in the result, and a parent cycle is refused', async () => {
  const spec = `## Card: Parent feature
- work_type: Feature

**Goal:** g

### Acceptance Criteria
1. a

### Boundaries
- Never: x

### Feature: Feature under a feature
**Goal:** a feature cannot sit under a feature

#### Acceptance Criteria
1. a

#### Boundaries
- Never: x

## Card: Cycle A
- work_type: Story
- parent: Cycle B

**Goal:** g

### Acceptance Criteria
1. a

### Boundaries
- Never: x

## Card: Cycle B
- work_type: Story
- parent: Cycle A

**Goal:** g

### Acceptance Criteria
1. a

### Boundaries
- Never: x
`
  const dry = await api('/spec/import', { name: 'fit.md', text: spec, project: 'plain', dryRun: true })
  const item = Object.fromEntries(dry.body.items.map(entry => [entry.title, entry]))
  assert.equal(item['Feature under a feature'].verdict, 'ok')
  assert.match(item['Feature under a feature'].notes.join(' '), /type changed from feature to story to fit under/)
  assert.equal(item['Cycle A'].verdict, 'refused')
  assert.equal(item['Cycle B'].verdict, 'refused')
  assert.match(`${item['Cycle A'].refusal} ${item['Cycle B'].refusal}`, /loops back on itself|was not created/)
  const applied = await api('/spec/import', { name: 'fit.md', text: spec, project: 'plain', dryRun: false })
  const made = applied.body.results.find(entry => entry.title === 'Feature under a feature')
  assert.deepEqual(made.notes, item['Feature under a feature'].notes, 'apply announces the same type change')
  assert.equal(applied.body.results.filter(entry => entry.refused).length, 2)
})

test('(3b) dry run reports the PHI screen for a regulated project (refused / unreachable) and does not create anything; a clean upload says so', async () => {
  const spec = (goal) => `## Card: Clinic card
- work_type: Story

**Goal:** ${goal}

### Acceptance Criteria
1. a

### Boundaries
- Never: x
`
  const before = (await boardTasks()).length
  const dirty = await api('/spec/import', { name: 'phi.md', text: spec(`Patient ${PHI_MARKER} must be exported`), project: 'clinic', dryRun: true })
  assert.equal(dirty.status, 200)
  assert.equal(dirty.body.screen.status, 'refused')
  assert.equal(dirty.body.screen.code, 'phi_detected')
  assert.equal(dirty.body.can_apply, false, 'the preview says apply would be refused')
  const clean = await api('/spec/import', { name: 'ok.md', text: spec('Export the usage report'), project: 'clinic', dryRun: true })
  assert.equal(clean.body.screen.status, 'clean')
  assert.equal(clean.body.can_apply, true)
  phi.down = true
  try {
    const down = await api('/spec/import', { name: 'ok.md', text: spec('Export the usage report'), project: 'clinic', dryRun: true })
    assert.equal(down.body.screen.status, 'refused')
    assert.equal(down.body.screen.code, 'screen_unavailable', 'an unreachable screen refuses (fail closed), exactly as apply would')
    assert.equal(down.body.can_apply, false)
  } finally { phi.down = false }
  // and apply agrees with the preview
  const applied = await api('/spec/import', { name: 'phi.md', text: spec(`Patient ${PHI_MARKER} must be exported`), project: 'clinic', dryRun: false })
  assert.equal(applied.status, 422)
  assert.equal((await boardTasks()).length, before, 'nothing was created by any of these')
  // a non-regulated project is never screened by the dry run either
  const calls = phi.calls.length
  await api('/spec/import', { name: 'plain.md', text: spec('Export'), project: 'plain', dryRun: true })
  assert.equal(phi.calls.length, calls, 'no screen call for a non-regulated project')
})

/* ═══════════════ (4) generated split: ALL OR NONE ═══════════════ */

test('(4) a requirement split is all-or-none: ONE dirty point among three creates NO card and the refusal says so; once fixed, all three are created', async () => {
  const requirement = await newRequirement('P4 all-or-none split', 'clinic', {
    discovery: { server: 'x', auth: 'x', boundary: 'x' },
    points: [
      { id: 'p1', title: 'Clean point one', acceptance: ['one works'] },
      { id: 'p2', title: 'The dirty point', acceptance: [`export for ${PHI_MARKER}`] },
      { id: 'p3', title: 'Clean point three', acceptance: ['three works'] },
    ],
  })
  const cardsOf = async () => (await boardTasks()).filter(task => task.requirementId === requirement.id)
  const review = await approve(requirement.id)
  assert.equal(review.status, 200, messageOf(review))
  assert.equal(review.body.split, null, 'the automatic split created nothing')
  assert.match(review.body.splitSkipped, /^Partial-content refusal: none of the 3 proposed card\(s\) were created, because 1 of them was refused/, 'and says it refused the proposal as a whole')
  assert.equal((await cardsOf()).length, 0, 'NOT EVEN the two clean points became cards (before: they did, leaving the requirement half-split)')
  const direct = await api('/requirement/split', { id: requirement.id })
  assert.equal(direct.status, 400)
  assert.match(messageOf(direct), /Partial-content refusal: none of the 3 proposed card\(s\) were created/)
  assert.match(messageOf(direct), /The dirty point: .*PHI detected/i, 'it names the refused card and why')
  assert.equal((await cardsOf()).length, 0, 'a retry of the same proposal still creates nothing')
  // fix the dirty point and propose again: the same three points now create all three, once
  const fixed = await api('/requirement/save', { id: requirement.id, points: [
    { id: 'p1', title: 'Clean point one', acceptance: ['one works'] },
    { id: 'p2', title: 'The fixed point', acceptance: ['two works'] },
    { id: 'p3', title: 'Clean point three', acceptance: ['three works'] },
  ] })
  assert.equal(fixed.status, 200, messageOf(fixed))
  const again = await api('/requirement/split', { id: requirement.id })
  assert.equal(again.status, 200, messageOf(again))
  assert.equal(again.body.created.length, 3, 'all three are created together')
  assert.equal((await cardsOf()).length, 3)
})

test('(4) a requirement split in a NON-regulated project is unchanged: the marker is not screened, so every point becomes a card', async () => {
  const requirement = await newRequirement('P4 plain split', 'plain', {
    discovery: { server: 'x', auth: 'x', boundary: 'x' },
    points: [{ id: 'p1', title: 'Point one', acceptance: [`mentions ${PHI_MARKER}`] }, { id: 'p2', title: 'Point two', acceptance: ['two works'] }],
  })
  const review = await approve(requirement.id)
  assert.equal(review.status, 200, messageOf(review))
  assert.equal(review.body.split.created.length, 2)
})

test('(4) a refused generated split lists EVERY refused child; a fully clean proposal is created whole (control); a failure inside the one mutation rolls every sibling back', async t => {
  const store = await tempStore(t, state => {
    state.config.projects = [{ id: 'clinic', name: 'Clinic', project_regulated: true, services: [], iterations: [] }]
    state.tasks = ['dm-many', 'dm-ok', 'dm-race'].map(id => boardCard(id, { type: 'story', status: 'design', project: 'clinic', v8: { current_job_id: 'JOB-DELIVERY-MGR' } }))
  })
  const split = (card, children) => submitEvent(store, { name: 'delivery.resolved', source: 'agent', actor: 'p02', payload: { card_id: card, run_id: `dm-${card}`, agent_id: 'AGT-DELIVERY-MGR', action: 'split_card', children } })
  const child = (title, goal = `Goal of ${title}`) => ({ title, card_goal: goal, acceptance_criteria: [`${title} done`] })
  const kids = parent => store.snapshot().tasks.filter(entry => entry.parent === parent)

  // two dirty children among three: both are listed, none of the three is created
  const many = await split('dm-many', [child('dirty one', `Has ${PHI_MARKER}`), child('clean middle'), child('dirty two', `Also ${PHI_MARKER}`)])
  assert.equal(kids('dm-many').length, 0)
  assert.deepEqual(many.effect_results[0].refused.map(entry => entry.title), ['dirty one', 'dirty two'], 'EVERY refused child is reported, not just the first')
  assert.match(cardOf(store, 'dm-many').blocked.reason, /because 2 of them were refused \(dirty one: .*dirty two: /)
  assert.equal(cardOf(store, 'dm-many').v8.split_refusal.refused.length, 2)

  // control: the same shape, all clean, is created whole and the parent just waits for its sub-cards
  const ok = await split('dm-ok', [child('ok a'), child('ok b'), child('ok c')])
  assert.equal(kids('dm-ok').length, 3)
  assert.deepEqual(ok.effect_results.map(entry => [entry.status, entry.created, entry.proposed]), [['created', 3, 3]])
  assert.equal(cardOf(store, 'dm-ok').blocked?.until, 'sub-cards-done')
  assert.equal(cardOf(store, 'dm-ok').v8.split_refusal ?? null, null, 'no refusal record when nothing was refused')

  // the parent disappears between the validation phase and the single mutation (a concurrent change): the batch throws INSIDE the mutation, which rolls ALL siblings back
  const original = store.mutate.bind(store)
  let calls = 0 // call 1 = the gateway applying the event; call 2 = the generated split's ONE mutation (phase 2), where the parent is pulled away
  store.mutate = fn => original(state => {
    calls += 1
    if (calls === 2) state.tasks = state.tasks.filter(entry => entry.id !== 'dm-race')
    return fn(state)
  })
  let raced
  try { raced = await split('dm-race', [child('race a'), child('race b')]) } finally { store.mutate = original }
  assert.equal(store.snapshot().tasks.some(entry => entry.title === 'race a' || entry.title === 'race b'), false, 'no sibling survived the failed batch')
  assert.equal(cardOf(store, 'dm-race')?.id, 'dm-race', 'the rolled-back mutation also restored the parent')
  assert.ok(raced !== undefined)
})

/* ═══════════════ (14) duplicate and concurrent events ═══════════════ */

const flowStore = (t, config = defaultConfig(), extra = {}) => tempStore(t, state => {
  state.config = config
  state.tasks = [boardCard('t-1', extra)]
})

test('(14) two concurrent claims with different run ids: exactly one wins, the other is refused already_claimed, one lease', async t => {
  const store = await flowStore(t)
  const results = await Promise.allSettled([submitEvent(store, claimEvent('t-1', 'run-A')), submitEvent(store, claimEvent('t-1', 'run-B'))])
  const won = results.filter(entry => entry.status === 'fulfilled')
  const lost = results.filter(entry => entry.status === 'rejected')
  assert.equal(won.length, 1, 'exactly one claim succeeds')
  assert.equal(lost.length, 1, 'exactly one claim is refused')
  assert.ok(lost[0].reason instanceof GatewayError)
  assert.equal(lost[0].reason.code, 'already_claimed')
  assert.equal(lost[0].reason.status, 409)
  const winner = results.findIndex(entry => entry.status === 'fulfilled') === 0 ? 'run-A' : 'run-B'
  const card = cardOf(store, 't-1')
  assert.equal(card.v8.run_id, winner, 'the card holds exactly one lease: the winner\'s')
  assert.equal(card.v8.run_state, 'Running')
  assert.equal(card.history.filter(entry => /card\.claim/.test(entry.note)).length, 1, 'only the winning claim left a history entry')
  assert.equal(card.status, 'dev')
})

test('(14) the same claim twice with the same run id applies once: duplicate:true, no second history entry or effect', async t => {
  const store = await flowStore(t)
  const first = await submitEvent(store, claimEvent('t-1', 'run-1'))
  assert.equal(first.duplicate, false)
  const snapshot = JSON.stringify(cardOf(store, 't-1'))
  const second = await submitEvent(store, claimEvent('t-1', 'run-1'))
  assert.equal(second.duplicate, true, 'the replay is recognised')
  assert.equal(second.effects, 0, 'a duplicate has no second effect')
  assert.equal(JSON.stringify(cardOf(store, 't-1')), snapshot, 'the replay changed nothing at all (not even updatedAt)')
  assert.equal(cardOf(store, 't-1').history.filter(entry => /card\.claim/.test(entry.note)).length, 1)
  // negative control: a DIFFERENT run id is a different event and is judged on its merits (refused: the card is leased)
  assert.equal((await refusal(submitEvent(store, claimEvent('t-1', 'run-2')))).code, 'already_claimed')
})

test('(14) duplicate build.submitted and review.verdict (same run, same sha) apply once and leave the card unchanged', async t => {
  const config = withProvenReviewers(defaultConfig())
  const store = await flowStore(t, config)
  const head = sha('p14-head')
  await submitEvent(store, claimEvent('t-1', 'run-b'))
  const built = await submitEvent(store, buildEvent('t-1', 'run-b', head))
  assert.equal(built.duplicate, false)
  assert.equal(built.column, 'review')
  let snapshot = JSON.stringify(cardOf(store, 't-1'))
  const builtAgain = await submitEvent(store, buildEvent('t-1', 'run-b', head))
  assert.equal(builtAgain.duplicate, true, 'a replayed build.submitted is ignored')
  assert.equal(builtAgain.effects, 0)
  assert.equal(JSON.stringify(cardOf(store, 't-1')), snapshot, 'build replay: state unchanged')
  assert.equal(cardOf(store, 't-1').history.filter(entry => /build\.submitted/.test(entry.note)).length, 1)

  // a cross-family reviewer with a provider receipt claims the review and passes it
  await submitEvent(store, { name: 'card.claim', source: 'control-plane', actor: 'p02', payload: claimPayload('t-1', 'run-r', 'JOB-CODE-REVIEW', 'AGT-GROK-REVIEW') })
  const verdict = { name: 'review.verdict', source: 'agent', actor: 'p02', payload: { card_id: 't-1', run_id: 'run-r', agent_id: 'AGT-GROK-REVIEW', head_commit_sha: head, verdict: 'PASS' } }
  const reviewed = await submitEvent(store, verdict)
  assert.equal(reviewed.duplicate, false, 'the first verdict applies')
  assert.equal(cardOf(store, 't-1').v8.review.verdict, 'PASS')
  snapshot = JSON.stringify(cardOf(store, 't-1'))
  const reviewedAgain = await submitEvent(store, verdict)
  assert.equal(reviewedAgain.duplicate, true, 'a replayed review.verdict is ignored')
  assert.equal(reviewedAgain.effects, 0)
  assert.equal(JSON.stringify(cardOf(store, 't-1')), snapshot, 'verdict replay: state unchanged')
  // negative control: a DIFFERENT verdict for the same run is a different event: it is judged on its merits (here refused, the card has left Review), never swallowed as a duplicate
  const different = { ...verdict, payload: { ...verdict.payload, verdict: 'REVISE', fixes: [{ loc: 'a.js', msg: 'rework' }] } }
  const judged = await refusal(submitEvent(store, different))
  assert.ok(['wrong_column', 'lease_mismatch'].includes(judged.code), `a changed verdict is evaluated, not treated as a duplicate (got ${judged.code})`)
  assert.equal(JSON.stringify(cardOf(store, 't-1')), snapshot, 'and its refusal changed nothing')
})

test('(14) ten concurrent distinct-event_id heartbeats neither corrupt nor duplicate anything', async t => {
  const store = await flowStore(t)
  await submitEvent(store, claimEvent('t-1', 'run-1'))
  const beats = Array.from({ length: 10 }, (_, index) => submitEvent(store, { name: 'run.heartbeat_or_fail', source: 'control-plane', actor: 'p02', payload: { card_id: 't-1', run_id: 'run-1', run_state: 'Running', event_id: `hb-${index}` } }))
  const results = await Promise.all(beats)
  assert.ok(results.every(entry => entry.ok === true && entry.duplicate === false), 'every distinct heartbeat applied')
  const card = cardOf(store, 't-1')
  assert.equal(card.v8.run_id, 'run-1', 'the lease is intact')
  assert.equal(card.v8.run_state, 'Running')
  assert.equal(card.status, 'dev')
  assert.equal(card.v8.retry_count, 0, 'a heartbeat is not a failure')
  const keys = card.v8.applied_events
  for (let index = 0; index < 10; index += 1) assert.equal(keys.filter(key => key === `hb-${index}`).length, 1, `hb-${index} was recorded exactly once`)
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(store.snapshot())), 'the store is still serialisable')
  // the SAME event_id fired concurrently applies once
  const same = await Promise.all(Array.from({ length: 5 }, () => submitEvent(store, { name: 'run.heartbeat_or_fail', source: 'control-plane', actor: 'p02', payload: { card_id: 't-1', run_id: 'run-1', run_state: 'Running', event_id: 'hb-same' } })))
  assert.equal(same.filter(entry => entry.duplicate === false).length, 1, 'exactly one of five identical concurrent events applied')
  assert.equal(same.filter(entry => entry.duplicate === true).length, 4)
})

/* ═══════════════ (11b) unverified provider memory never starts a review session ═══════════════ */

const reviewStage = async (t, config) => {
  const store = await flowStore(t, config)
  await submitEvent(store, claimEvent('t-1', 'run-b'))
  await submitEvent(store, buildEvent('t-1', 'run-b', sha('p11-head')))
  assert.equal(cardOf(store, 't-1').status, 'review')
  return store
}
const reviewClaim = (run, agent = 'AGT-GROK-REVIEW') => ({ name: 'card.claim', source: 'control-plane', actor: 'p02', payload: claimPayload('t-1', run, 'JOB-CODE-REVIEW', agent) })

test('(11b) a review claim is refused memory_unverified with the default config, succeeds once the provider receipt exists, and a same-family reviewer is refused self_review', async t => {
  const defaults = defaultConfig()
  assert.ok(defaults.v8.agents.every(agent => agent.memory?.proof === undefined || agent.memory.proof === null || agent.memory.proof.provider_enforced !== true), 'sanity: the default profiles carry no provider proof')
  const store = await reviewStage(t, defaults)
  for (const reviewer of ['AGT-GROK-REVIEW', 'AGT-CLAUDE-REVIEW']) {
    const refused = await refusal(submitEvent(store, reviewClaim('run-r', reviewer)))
    assert.equal(refused.code, 'memory_unverified', `${reviewer}: no provider proof, no real review`)
    assert.equal(refused.status, 403)
  }
  assert.equal(cardOf(store, 't-1').v8.run_id, '', 'a refused claim took no lease')
  assert.equal(cardOf(store, 't-1').v8.run_state, 'Succeeded', 'and started no run')

  // negative control: the SAME claim on the SAME card succeeds once the profiles carry the provider receipt
  await store.mutate(state => { withProvenReviewers(state.config) })
  const claimed = await submitEvent(store, reviewClaim('run-r'))
  assert.equal(claimed.duplicate, false)
  assert.equal(cardOf(store, 't-1').v8.run_id, 'run-r', 'with proof the review run holds the lease')
  assert.equal(cardOf(store, 't-1').v8.run_state, 'Running')

  // proof alone is not enough: a reviewer in the builder's model family is refused (cross-family review)
  const same = await reviewStage(t, withProvenReviewers(defaultConfig()))
  await same.mutate(state => { state.tasks.find(entry => entry.id === 't-1').v8.builder_agent = 'AGT-SEC-HIPAA' }) // an xai builder; AGT-GROK-REVIEW is xai too
  const self = await refusal(submitEvent(same, reviewClaim('run-s', 'AGT-GROK-REVIEW')))
  assert.equal(self.code, 'self_review')
  assert.equal(self.status, 403)
  assert.match(self.message, /family/)
  assert.equal(cardOf(same, 't-1').v8.run_id, '', 'no lease for a self-review')
})

test('(11b) the dispatcher starts NO review session when the claim is refused (default config), and starts exactly one once the receipt exists', async t => {
  // Technique of tests/v8-hardening.test.mjs. These configure* calls replace module-level hooks, which is why this test runs LAST in the file.
  const run = async proven => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-p02-dispatch-'))
    tempDirs.push(dir)
    const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
    t.after(() => { try { store.db?.close?.() } catch { /* closed */ } try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ } })
    await store.ready
    const created = []
    const delivered = []
    const head = sha('p11-dispatch-head')
    await store.mutate(state => {
      Object.assign(state.config.agents, { enabled: true, maxConcurrent: 2, workspaceDir: dir, isolation: 'none' })
      if (proven) withProvenReviewers(state.config)
      state.tasks = [{
        id: 't-1', code: 'DEV-001', title: 'Review me', type: 'dev', status: 'review', role: 'architect', expert: '', domain: 'Software', project: '', requirementId: '', blocked: null, blockedReason: '', retryAt: 0, agentFailures: 0, dispatch: null,
        comments: [], history: [], checklist: [], cases: [], artifacts: [], dependsOn: [], createdAt: 1, updatedAt: 1, priority: 'normal', tags: [],
        v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, execution_lane: 'Slow Lane', builder_agent: 'AGT-CODEX-BUILDER', head_commit_sha: head, current_job_id: 'JOB-CODE-REVIEW' }),
      }]
    })
    configureExecutor({ commentTask: async () => {}, getDispatcher: () => undefined })
    configureIntegrations({ getStore: () => store, serviceOf: () => undefined })
    configureDispatcher({ ensureWorktree: async () => undefined, commentTask: async () => {}, notifyHumans: async () => {}, submitEvent, bugSla: () => null, broadcastChange: () => {}, serviceOf: () => undefined, workProjectOf: () => undefined, serviceConflicts: () => undefined, listWorkspaces: () => [] })
    const live = new Set()
    const ctx = {
      agents: {
        get: id => (live.has(id) ? { abort: () => {} } : undefined),
        create: async options => {
          created.push(options); live.add(options.sessionId)
          return { agent: { session: { requestContext: () => ({ provider: options.agentOptions?.provider, model: options.agentOptions?.model }) }, inject: () => {}, followup: message => { delivered.push(message.content[0].text) }, abort: () => {}, dispose: async () => {} }, dispose: async () => {} }
        },
      },
      workspaceRegistry: { create: async path => ({ id: `ws:${path}`, path, sessionIds: [], attachSession: async () => {} }) },
      permissionPresets: { set: () => {} },
      sessionController: { rename: async () => {} },
      get: () => undefined,
    }
    const dispatcher = new Dispatcher(ctx, store)
    await dispatcher.tick()
    return { created, delivered, running: dispatcher.running.size, card: store.snapshot().tasks[0] }
  }
  const refused = await run(false)
  assert.equal(refused.created.length, 0, 'no agent session was created: the claim was refused before any session started')
  assert.equal(refused.delivered.length, 0, 'and no prompt was delivered to a reviewer')
  assert.equal(refused.running, 0, 'nothing is running')
  assert.equal(refused.card.v8.run_id, '', 'the card holds no review lease')
  assert.equal(refused.card.status, 'review', 'the card is still waiting for a verified reviewer')
  // negative control: identical card and dispatcher, but the provider receipt exists -> a session starts
  const proven = await run(true)
  assert.equal(proven.created.length, 1, 'with the receipt, exactly one fresh review session starts')
  assert.equal(proven.delivered.length, 1)
})

test('(3b) review finding 4: an import INTO A REQUIREMENT numbers its cards; a depends_on that names the code a card of the SAME upload will receive resolves in the dry run exactly as in apply (the preview used to say Blocked)', async () => {
  const requirement = await newRequirement('P3b numbered import', 'plain', { discovery: { server: 'x', auth: 'x', boundary: 'x' }, points: [{ id: 'p1', title: 'Point', acceptance: ['works'] }] })
  const card = (title, extra = '') => `## Card: ${title}
- work_type: Bug
${extra}
**Goal:** g

### Acceptance Criteria
1. a

### Boundaries
- Never: x

`
  // a fresh requirement has no bug yet, so the first bug of this upload receives BUG-001
  const spec = card('Receives the code') + card('Depends on that code', '- depends_on: BUG-001\n')
  const dry = await api('/spec/import', { name: 'codes.md', text: spec, project: 'plain', requirementId: requirement.id, dryRun: true })
  assert.equal(dry.status, 200, messageOf(dry))
  const verdict = Object.fromEntries(dry.body.items.map(item => [item.title, item]))
  assert.equal(verdict['Depends on that code'].verdict, 'ok', `the dry run resolves BUG-001: ${(verdict['Depends on that code'].dependency_problems ?? []).join(' ')}`)
  const real = await api('/spec/import', { name: 'codes.md', text: spec, project: 'plain', requirementId: requirement.id, dryRun: false })
  assert.equal(real.status, 200, messageOf(real))
  const byTitle = Object.fromEntries(real.body.results.map(entry => [entry.title, entry]))
  assert.equal(byTitle['Receives the code'].code, 'BUG-001', 'apply really assigned the predicted code')
  assert.notEqual(byTitle['Depends on that code'].blocked, true, 'and apply kept the dependency (not blocked), exactly as the preview said')
})
