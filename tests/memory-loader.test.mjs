// Non-blocking memory: "If memory is slow or unavailable, the job continues without it and clearly records that.
// Only stop when a required safety rule could not be loaded."
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { BUILTIN_SAFETY_RULES, MEMORY_FALLBACK_RULE, loadMemory, memoryBlock, safeJoin } from '../src/host/memory-loader.js'
import { defaultConfig } from '../src/host/domain.js'
import { sanitizeV8Config } from '../src/host/v8-contract.js'
import { v8PromptSection } from '../src/host/v8-prompt.js'
import { sanitizeV8Card } from '../src/host/v8-card.js'

const configWith = memory => ({ ...defaultConfig(), v8: sanitizeV8Config({ memory }) })
const task = { id: 't-1', code: 'DEV-001', title: 'x', tags: [], v8: sanitizeV8Card({}) }
async function project(files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-mem-'))
  for (const [name, text] of Object.entries(files)) { await mkdir(join(dir, name, '..'), { recursive: true }); await writeFile(join(dir, name), text) }
  return dir
}

test('the rule text is stated verbatim', () => {
  assert.equal(MEMORY_FALLBACK_RULE, 'If memory is slow or unavailable, the job continues without it and clearly records that. Only stop when a required safety rule could not be loaded.')
})

test('lessons load from the project when available', async t => {
  const dir = await project({ '.agile-v/lessons.md': '- always run the linter' })
  t.after(() => rm(dir, { recursive: true, force: true }))
  const result = await loadMemory({ phase: 'build', task, config: configWith({}), dir })
  assert.equal(result.status, 'loaded')
  assert.match(result.lessons, /always run the linter/)
  assert.equal(result.fatal, false)
})

test('a slow memory service times out, the job continues and the miss is recorded', async () => {
  const started = Date.now()
  const result = await loadMemory({ phase: 'plan', task, config: configWith({ timeoutMs: 200 }), dir: '', provider: () => new Promise(() => {}) })
  assert.ok(Date.now() - started < 1500, 'never waits longer than the timeout')
  assert.equal(result.fatal, false, 'slow memory is NOT a reason to stop')
  assert.equal(result.status, 'unavailable')
  assert.match(result.note, /continuing without it/)
  assert.match(result.missing.join(' '), /timed out/)
})

test('an unavailable memory service (throws) also continues', async () => {
  const result = await loadMemory({ phase: 'review', task, config: configWith({}), dir: '', provider: async () => { throw new Error('ECONNREFUSED') } })
  assert.equal(result.fatal, false)
  assert.equal(result.status, 'unavailable')
  assert.match(result.note, /ECONNREFUSED/)
})

test('partial: lessons from files load even when the service is down', async t => {
  const dir = await project({ 'docs/LESSONS.md': 'lesson A' })
  t.after(() => rm(dir, { recursive: true, force: true }))
  const result = await loadMemory({ phase: 'build', task, config: configWith({ timeoutMs: 200 }), dir, provider: () => new Promise(() => {}) })
  assert.equal(result.status, 'partial')
  assert.match(result.lessons, /lesson A/)
})

test('the ONLY stop: a required safety rule file that cannot be loaded is fatal', async t => {
  const dir = await project({})
  t.after(() => rm(dir, { recursive: true, force: true }))
  const missing = await loadMemory({ phase: 'build', task, config: configWith({ requiredSafetyFiles: ['AGENTS.md'] }), dir })
  assert.equal(missing.fatal, true)
  assert.equal(missing.status, 'fatal')
  assert.match(missing.note, /required safety rule/)
  await writeFile(join(dir, 'AGENTS.md'), 'Never merge to main.')
  const present = await loadMemory({ phase: 'build', task, config: configWith({ requiredSafetyFiles: ['AGENTS.md'] }), dir })
  assert.equal(present.fatal, false)
  assert.ok(present.safetyRules.some(rule => rule.includes('Never merge to main.')))
})

test('with nothing configured the built-in safety rules still apply and nothing is fatal', async () => {
  const result = await loadMemory({ phase: 'plan', task, config: configWith({}), dir: '' })
  assert.equal(result.fatal, false)
  assert.deepEqual(result.safetyRules.slice(0, BUILTIN_SAFETY_RULES.length), BUILTIN_SAFETY_RULES)
  assert.match(memoryBlock(result), /Safety rules \(always apply\)/)
  assert.match(memoryBlock(result), /Lessons: not available/)
  assert.match(memoryBlock(result), /continues without it/)
})

test('jobs without a lessons phase skip loading and say so', async () => {
  const result = await loadMemory({ phase: '', task, config: configWith({}), dir: '' })
  assert.equal(result.status, 'skipped')
})

test('paths that escape the project are refused', async () => {
  assert.equal(safeJoin('/tmp/p', '../etc/passwd'), null)
  assert.equal(safeJoin('/tmp/p', '/etc/passwd'), null)
  assert.ok(safeJoin('/tmp/p', 'docs/a.md').endsWith('docs/a.md'))
  const result = await loadMemory({ phase: 'plan', task, config: configWith({ lessonsFiles: ['../secret.md'] }), dir: '/tmp/p' })
  assert.match(result.missing.join(' '), /rejected/)
})

test('prompt: reviewers are told they have no memory and no builder history; the fallback rule is in every v8 prompt', async () => {
  const memory = await loadMemory({ phase: 'review', task, config: configWith({}), dir: '' })
  const config = defaultConfig().v8
  const job = config.jobs.find(entry => entry.id === 'JOB-CODE-REVIEW')
  const profile = config.agents.find(entry => entry.id === 'AGT-GROK-REVIEW')
  const text = v8PromptSection({ job, profile, task: { ...task, status: 'review' }, model: { model: 'x-ai/grok-4.6' }, memory, isolated: true })
  assert.match(text, /memory\.enabled=false/)
  assert.match(text, /BOARD WRITES: you cannot change the board yourself/)
  assert.match(text, /If memory is slow or unavailable, the job continues without it/)
  assert.match(text, /review\.verdict/)
})
