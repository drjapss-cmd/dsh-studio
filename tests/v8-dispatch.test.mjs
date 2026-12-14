// v8 dispatch: claim through the board gateway, Job/Agent profile + model routing, non-blocking memory, isolated reviewers.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Dispatcher, configureDispatcher } from '../src/host/dispatcher.js'
import { configureExecutor } from '../src/host/executor.js'
import { configureIntegrations } from '../src/host/integrations.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'
import { submitEvent } from '../src/host/v8-gateway.js'
import { sha, withProvenReviewers } from './helpers/p02.mjs'

function makeTask(overrides = {}) {
  return {
    id: 't-1', code: 'DEV-001', title: 'Add date filter', type: 'dev', status: 'dev_ready', role: 'dev', expert: '', domain: 'Software', project: '', requirementId: '',
    blocked: null, blockedReason: '', retryAt: 0, agentFailures: 0, dispatch: null, comments: [], history: [], checklist: [], cases: [], artifacts: [], dependsOn: [],
    createdAt: 1, updatedAt: 1, priority: 'normal', tags: [],
    v8: sanitizeV8Card({ card_goal: 'Support date filters', acceptance_criteria: ['invalid date -> 400'], boundaries: { never: 'touch auth' } }),
    ...overrides,
  }
}

async function harness(t, { tasks, repoPath = '', memory = {}, provider = undefined, routing } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-v8-dispatch-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  t.after(async () => { store.db?.close?.(); await rm(dir, { recursive: true, force: true }) })
  await store.ready
  const created = []
  const delivered = []
  await store.mutate(state => {
    state.config.agents.enabled = true
    state.config.agents.maxConcurrent = 2
    state.config.agents.workspaceDir = dir
    state.config.agents.isolation = 'none'
    withProvenReviewers(state.config)
    state.config.v8.memory = { ...state.config.v8.memory, ...memory }
    if (routing !== undefined) state.config.v8.routing = routing
    if (repoPath !== '') state.config.projects = [{ id: 'p1', name: 'P1', repoPath, services: [], repos: [] }]
    state.tasks = tasks.map(entry => makeTask({ ...(repoPath === '' ? {} : { project: 'p1' }), ...entry }))
  })
  configureExecutor({ commentTask: async () => {}, getDispatcher: () => undefined })
  configureIntegrations({ getStore: () => store, serviceOf: () => undefined })
  configureDispatcher({
    ensureWorktree: async () => undefined, commentTask: async () => {}, notifyHumans: async () => {}, submitEvent, memoryProvider: provider,
    bugSla: () => null, broadcastChange: () => {}, serviceOf: () => undefined, workProjectOf: () => undefined, serviceConflicts: () => undefined, listWorkspaces: () => [],
  })
  const live = new Set()
  const ctx = {
    agents: {
      get: id => (live.has(id) ? { abort: () => {} } : undefined),
      create: async options => {
        created.push(options)
        live.add(options.sessionId)
        return { agent: { session: { requestContext: () => ({ provider: options.agentOptions?.provider, model: options.agentOptions?.model }) }, inject: () => {}, followup: message => { delivered.push({ sessionId: options.sessionId, text: message.content[0].text }) }, abort: () => {}, dispose: async () => {} }, dispose: async () => {} }
      },
    },
    workspaceRegistry: { create: async path => ({ id: `ws:${path}`, path, sessionIds: [], attachSession: async () => {} }) },
    permissionPresets: { set: () => {} },
    sessionController: { rename: async () => {} },
    get: () => undefined,
  }
  const dispatcher = new Dispatcher(ctx, store)
  return { dispatcher, store, created, delivered, dir, task: () => store.snapshot().tasks.find(entry => entry.id === 't-1') }
}

test('dispatch claims the card through the gateway: lease, job, lane, builder agent; the prompt forbids direct board writes', async t => {
  const { dispatcher, store, delivered, task } = await harness(t, { tasks: [{}] })
  await dispatcher.tick()
  assert.equal(delivered.length, 1)
  assert.equal(task().status, 'dev', 'the gateway (not the agent) moved Ready -> In Progress')
  assert.equal(task().v8.run_state, 'Running')
  assert.match(task().v8.run_id, /^run-/)
  assert.equal(task().v8.current_job_id, 'JOB-CODE-API')
  assert.equal(task().v8.execution_lane, 'Slow Lane')
  assert.equal(task().v8.builder_agent, 'AGT-CODEX-BUILDER')
  const entry = [...dispatcher.running.values()][0]
  assert.equal(entry.jobId, 'JOB-CODE-API')
  assert.equal(entry.profileId, 'AGT-CODEX-BUILDER')
  assert.equal(entry.runId, task().v8.run_id)
  const text = delivered[0].text
  assert.match(text, /BOARD WRITES: you cannot change the board yourself/)
  assert.match(text, /build\.submitted/)
  assert.match(text, /Tools mounted for this job: .*studio_emit_event/)
  assert.doesNotMatch(text, /studio_task_update to advance/)
  assert.match(text, /If memory is slow or unavailable, the job continues without it and clearly records that\. Only stop when a required safety rule could not be loaded\./)
  void store
})

test('model routing: the Agent profile\'s primary model first, its fallback model after the first failure; no manual selection', async t => {
  const first = await harness(t, { tasks: [{}] })
  await first.dispatcher.tick()
  assert.deepEqual([first.created[0].agentOptions.provider, first.created[0].agentOptions.model], ['openrouter', 'openai/codex'])
  const retry = await harness(t, { tasks: [{ v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, retry_count: 1 }) }] })
  await retry.dispatcher.tick()
  assert.deepEqual([retry.created[0].agentOptions.provider, retry.created[0].agentOptions.model], ['openrouter', 'anthropic/claude-sonnet-5.5'], '1st failure switches to the fallback model')
  const legacy = await harness(t, { tasks: [{}], routing: 'experts' })
  await legacy.dispatcher.tick()
  assert.notEqual(legacy.created[0].agentOptions.provider, 'openrouter', 'routing=experts keeps the expert\'s own model')
})

test('memory: a hung memory service does not stop the job; the miss is recorded on the card', async t => {
  const { dispatcher, delivered, task } = await harness(t, { tasks: [{}], memory: { timeoutMs: 200 }, provider: () => new Promise(() => {}) })
  await dispatcher.tick()
  assert.equal(delivered.length, 1, 'the job continued without memory')
  assert.ok(task().history.some(item => /Memory unavailable: continuing without it/.test(item.note)), 'and clearly recorded that')
  assert.match(delivered[0].text, /Lessons: not available for this run/)
})

test('memory: lessons are loaded before Build and injected', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'studio-v8-repo-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await mkdir(join(repo, '.agile-v'), { recursive: true })
  await writeFile(join(repo, '.agile-v', 'lessons.md'), 'Lesson: never use local time in exports.')
  const { dispatcher, delivered } = await harness(t, { tasks: [{}], repoPath: repo })
  await dispatcher.tick()
  assert.match(delivered[0].text, /Lesson: never use local time in exports\./)
})

test('memory: ONLY a required safety rule that fails to load stops the run (card Blocked, no session started)', async t => {
  const repo = await mkdtemp(join(tmpdir(), 'studio-v8-repo-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  const { dispatcher, delivered, task } = await harness(t, { tasks: [{}], repoPath: repo, memory: { requiredSafetyFiles: ['AGENTS.md'] } })
  await dispatcher.tick()
  assert.equal(delivered.length, 0)
  assert.ok(task().blocked)
  assert.match(task().blocked.reason, /required safety rule/)
  assert.equal(task().v8.run_state, 'Idle')
})

test('review runs are isolated: cross-family reviewer, fresh session each run, zero builder history, memory.enabled=false', async t => {
  const builderNote = { id: 'c1', author: 'Developer', body: 'SECRET BUILDER REASONING', at: 1 }
  const task0 = { status: 'review', role: 'architect', comments: [builderNote], handoff: { decision: 'BUILDER HANDOFF TEXT', assumptions: '', openQuestions: '', risks: '', impactScope: '' }, v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, builder_agent: 'AGT-CODEX-BUILDER', head_commit_sha: sha('head-1'), retry_count: 0 }), dispatch: { status: 'review', state: 'done', sessionId: 'studio-t-1-architect', at: 1 } }
  const { dispatcher, delivered, created, task } = await harness(t, { tasks: [task0] })
  await dispatcher.tick()
  assert.equal(delivered.length, 1)
  const entry = [...dispatcher.running.values()][0]
  assert.equal(entry.jobId, 'JOB-CODE-REVIEW')
  assert.ok(['AGT-GROK-REVIEW', 'AGT-CLAUDE-REVIEW'].includes(entry.profileId), 'a reviewer profile, never the builder')
  assert.notEqual(entry.profileId, 'AGT-CODEX-BUILDER')
  assert.notEqual(created[0].agentOptions.model, 'openai/codex', 'different model family than the builder')
  assert.match(created[0].sessionId, /-g1$/, 'a fresh session generation: the old session (and its history) is not resumed')
  assert.doesNotMatch(delivered[0].text, /SECRET BUILDER REASONING/)
  assert.doesNotMatch(delivered[0].text, /BUILDER HANDOFF TEXT/)
  assert.match(delivered[0].text, /memory\.enabled=false/)
  assert.match(delivered[0].text, /head_commit_sha \(the EXACT commit you reviewed\)/)
  assert.equal(task().v8.builder_agent, 'AGT-CODEX-BUILDER', 'the reviewer does not overwrite the builder identity')
})

test('the dispatcher never runs: the Human Gate column, cancelled cards, or a card whose retry budget is spent', async t => {
  const gate = await harness(t, { tasks: [{ status: 'accept', role: 'product' }] })
  await gate.dispatcher.tick()
  assert.equal(gate.delivered.length, 0, 'Pending Acceptance is for a human')
  const cancelled = await harness(t, { tasks: [{ v8: sanitizeV8Card({ card_goal: 'g', cancelled: { by: 'Alex', reason: 'dropped' } }) }] })
  await cancelled.dispatcher.tick()
  assert.equal(cancelled.delivered.length, 0)
  const spent = await harness(t, { tasks: [{ v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, retry_count: 3 }) }] })
  await spent.dispatcher.tick()
  assert.equal(spent.delivered.length, 0, 'retry_count < 3 is enforced at claim')
})

test('auto-acceptance is off: a green exit gate does not complete a card by itself (Done is a human decision)', async t => {
  const { dispatcher, task } = await harness(t, { tasks: [{ status: 'accept', role: 'product' }] })
  await dispatcher.tick()
  assert.equal(task().status, 'accept')
})
