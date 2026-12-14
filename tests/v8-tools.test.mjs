// Agent guard (no direct board writes, only the Job's mounted tools), studio_emit_event identity, spec slices.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { defaultConfig } from '../src/host/domain.js'
import { sha } from './helpers/p02.mjs'
import { configureToolHost, registerTools } from '../src/host/tools.js'
import { SecretStore, StudioStore } from '../src/host/store.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'
import { AGENT_DENIED_TOOLS, agentToolDenial } from '../src/host/v8-guard.js'
import { mountedStudioTools } from '../src/host/v8-prompt.js'
import { submitEvent } from '../src/host/v8-gateway.js'
import { parseIndexRef, sliceSection } from '../src/host/spec-slice.js'
import { toolLevel } from '../src/host/tool-access.js'

const SHA = sha('head-1')
const config = defaultConfig()
const run = jobId => ({ jobId, profileId: 'AGT-CODEX-BUILDER', runId: 'run-1', taskId: 't-1', sessionId: 'studio-t-1-dev' })

test('agents cannot move, block, complete or sign off cards: those tools and fields are refused', () => {
  for (const name of AGENT_DENIED_TOOLS) assert.match(agentToolDenial(config, name, {}, null), /control plane/)
  assert.match(agentToolDenial(config, 'studio_task_update', { id: 't-1', status: 'review' }, null), /cannot set status/)
  assert.match(agentToolDenial(config, 'studio_task_update', { id: 't-1', blocked: true }, null), /cannot set blocked/)
  assert.equal(agentToolDenial(config, 'studio_task_update', { id: 't-1', handoff: { decision: 'x' } }, null), '', 'handoff and artifacts still work')
  assert.match(agentToolDenial(config, 'studio_task_create', { title: 'x', status: 'done' }, null), /column/)
  assert.equal(agentToolDenial({ ...config, v8: { ...config.v8, enforceEvents: false } }, 'studio_task_block', {}, null), '', 'an admin may switch enforcement off')
})

test('a dispatched run can use only the tools its Job mounts', () => {
  const api = config.v8.jobs.find(job => job.id === 'JOB-CODE-API')
  const mounted = mountedStudioTools(api)
  assert.ok(mounted.includes('studio_emit_event') && mounted.includes('studio_github_pr') && mounted.includes('studio_test_run'))
  assert.equal(agentToolDenial(config, 'studio_test_run', {}, run('JOB-CODE-API')), '')
  assert.match(agentToolDenial(config, 'studio_requirement_split', {}, run('JOB-CODE-API')), /not mounted for JOB-CODE-API/)
  assert.match(agentToolDenial(config, 'studio_github_pr', {}, run('JOB-CODE-REVIEW')), /^$|not mounted/, 'review mounts TOOL-06 for reading PR state')
  assert.equal(agentToolDenial(config, 'studio_requirement_split', {}, null), '', 'chat sessions without a job are not restricted by mounts')
  for (const job of config.v8.jobs) assert.ok(mountedStudioTools(job).length >= 3)
})

test('every new v8 tool has an access level', () => {
  assert.equal(toolLevel('studio_emit_event'), 'write')
  for (const name of ['studio_card_read', 'studio_preflight', 'studio_memory_index', 'studio_spec_slice']) assert.equal(toolLevel(name), 'read')
})

async function toolHarness(t, running) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-v8-tools-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, '.secrets.json')) })
  t.after(async () => { store.db?.close?.(); await rm(dir, { recursive: true, force: true }) })
  await store.ready
  await store.mutate(state => {
    state.tasks = [{ id: 't-1', code: 'DEV-001', title: 'x', status: 'dev', role: 'dev', blocked: null, dispatch: null, comments: [], history: [], dependsOn: [], cases: [], v8: sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, run_id: 'run-1', run_state: 'Running', builder_agent: 'AGT-CODEX-BUILDER', current_job_id: 'JOB-CODE-API' }), githubPr: null },
      { id: 't-2', code: 'DEV-002', title: 'other', status: 'dev', role: 'dev', blocked: null, comments: [], history: [], dependsOn: [], cases: [], v8: sanitizeV8Card({}) }]
  })
  const registered = []
  const ctx = { tools: { register: tool => { registered.push(tool); return () => {} } }, effect: () => () => {} }
  const audits = []
  configureToolHost({
    toolOperator: () => ({ name: 'Developer', sessionId: 'studio-t-1-dev' }), toolLevel,
    checkToolAccess: () => ({ level: 'write', denial: null }), recordAudit: async (_s, entry) => { audits.push(entry) },
    publicConfig: c => c, getActiveDispatcher: () => ({ running: new Map([['t-1#dev', running]]) }), getActiveSkills: () => undefined, submitEvent,
  })
  registerTools(ctx, store)
  const tool = name => registered.find(entry => entry.name === name)
  return { store, tool, audits, task: () => store.snapshot().tasks[0] }
}

test('studio_emit_event: the agent identity, job and run come from the server-side dispatch entry, never from the payload', async t => {
  const { tool, task } = await toolHarness(t, run('JOB-CODE-API'))
  const emit = tool('studio_emit_event')
  // The payload tries to impersonate another agent / claim another run; the server-side entry wins or the call is refused.
  await assert.rejects(emit.execute({ event: 'build.submitted', payload: { card_id: 't-1', run_id: 'run-FORGED', head_commit_sha: SHA, evidence_ref: 'PR #1', dod_exit_code: 0 } }, {}), /not this session's run/)
  await assert.rejects(emit.execute({ event: 'build.submitted', payload: { card_id: 't-2', head_commit_sha: SHA, evidence_ref: 'PR #1', dod_exit_code: 0 } }, {}), /cannot report on t-2/)
  await assert.rejects(emit.execute({ event: 'human.release_approved', payload: { card_id: 't-1', reviewed_by: 'bot' } }, {}), /may only be emitted by: human/)
  await assert.rejects(emit.execute({ event: 'build.submitted', payload: { card_id: 't-1', head_commit_sha: SHA, evidence_ref: 'x'.repeat(17_000), dod_exit_code: 0 } }, {}), /16 KB|payload is/)
  assert.equal(task().status, 'dev', 'rejected events leave the board untouched')
  const ok = await emit.execute({ event: 'build.submitted', payload: { card_id: 'DEV-001', agent_id: 'AGT-GROK-REVIEW', head_commit_sha: SHA, evidence_ref: 'PR #1', dod_exit_code: 0 } }, {})
  assert.match(ok, /Accepted build\.submitted/)
  assert.equal(task().status, 'review')
  assert.equal(task().v8.head_commit_sha, SHA)
})

test('studio_card_read / studio_preflight / studio_spec_slice work and stay inside the project', async t => {
  const { tool, store } = await toolHarness(t, run('JOB-PLAN'))
  const repo = await mkdtemp(join(tmpdir(), 'studio-v8-spec-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  await mkdir(join(repo, 'docs'), { recursive: true })
  await writeFile(join(repo, 'docs', 'SPEC.md'), '# Spec\n\n## §1. Intro\nintro text\n\n## §3. API filter\nOnly this section.\n\n### §3.1 Validation\nISO dates.\n\n## §4. Other\nnot this\n')
  await store.mutate(state => { state.config.projects = [{ id: 'p', name: 'P', repoPath: repo, services: [], repos: [] }]; state.tasks[0].project = 'p' })
  const read = JSON.parse(await tool('studio_card_read').execute({ card_id: 'DEV-001' }, {}))
  assert.equal(read.v8.current_job_id, 'JOB-CODE-API')
  assert.equal(read.v8.v8_status, 'In Progress')
  assert.match(await tool('studio_preflight').execute({ card_id: 'DEV-001' }, {}), /Pre-flight PASSED/)
  const slice = await tool('studio_spec_slice').execute({ context_index_ref: 'docs/SPEC.md#§3-api-filter' }, {})
  assert.match(slice, /Only this section\./)
  assert.match(slice, /ISO dates\./, 'sub-sections belong to the slice')
  assert.doesNotMatch(slice, /not this|intro text/)
  await assert.rejects(tool('studio_spec_slice').execute({ file_path: '../../etc/passwd', section_anchor: 'x' }, {}), /relative path inside the project/)
})

test('spec slices: anchors by §, by slug and by number; unknown anchors list the available sections', () => {
  const md = '# T\n## §2.1 Currency fix\nfix\n## 2.2 Other\nother\n```\n## not a heading\n```\n'
  assert.equal(parseIndexRef('docs/x.md#§2.1-currency-fix').anchor, '2.1-currency-fix')
  assert.match(sliceSection(md, '§2.1').text, /fix/)
  assert.match(sliceSection(md, '2.1-currency-fix').text, /Currency fix/)
  assert.match(sliceSection(md, parseIndexRef('x.md#S2.1').anchor).text, /fix/, 'workbook-style "S2.1" anchors resolve too (parseIndexRef strips the S)')
  const miss = sliceSection(md, 'nope')
  assert.equal(miss.ok, false)
  assert.ok(miss.available.includes('2.2 Other'))
  assert.ok(!miss.available.includes('not a heading'), 'a "##" inside a code fence is not a heading')
  assert.match(sliceSection(md, '2.2').text, /not a heading/, 'but it stays part of the section body')
})
