import test from 'node:test'
import assert from 'node:assert/strict'

import { buildRequirementContext, clipUserText, feishuLinks, isSheetLink, requirementAssistPrompt } from '../src/host/requirement-assist.js'

const STATE = {
  config: {
    projects: [{
      id: 'p1', name: 'Sample Admin Console', description: 'Internal company operations console',
      services: [{ name: 'admin-api' }, { name: 'admin-web' }],
      iterations: [{ name: '11-16' }],
    }],
  },
  requirements: [{
    id: 'r1', code: 'REQ-2026-007', title: 'Admin console login', status: 'delivered', project: 'p1', updatedAt: 2,
    description: 'Lock the same account for 15 minutes after 5 consecutive failures',
    points: [{ id: 'p1', title: 'Lock after consecutive failures' }, { id: 'p2', title: 'Correct password is also rejected during the lockout' }],
    docs: [{ kind: 'prd', title: 'Login lockout PRD', content: 'Return 423 even for the correct password during the lockout' }],
  }],
  tasks: [{ id: 't1', code: 'BUG-042', title: 'Lockout implementation does not match the requirement', status: 'test', type: 'bug', project: 'p1', updatedAt: 3 }],
}

test('project context: project / existing requirements / feature points / PRD / cards all reach the context', () => {
  const context = buildRequirementContext(STATE, 'p1')
  assert.match(context, /Sample Admin Console/)
  assert.match(context, /admin-api/)
  assert.match(context, /REQ-2026-007 Admin console login/)
  assert.match(context, /Feature points: Lock after consecutive failures/)
  assert.match(context, /Login lockout PRD/)
  assert.match(context, /BUG-042 Lockout implementation does not match the requirement/)
})

test('project context: with no project specified it says so explicitly and forbids inventing', () => {
  const context = buildRequirementContext(STATE, '')
  assert.match(context, /not specified/)
  assert.match(context, /do not invent project facts/)
})

test('project context: the PRD is no longer cut at 260 chars, so later conclusions are visible', () => {
  const long = 'Start' + '.'.repeat(600) + 'KEY-CONCLUSION-FAR-DOWN'
  const state = { ...STATE, requirements: [{ ...STATE.requirements[0], docs: [{ kind: 'prd', title: 'Long PRD', content: long }] }] }
  const context = buildRequirementContext(state, 'p1')
  assert.match(context, /KEY-CONCLUSION-FAR-DOWN/)
})

test('chat prompt: first round does a duplicate check + 3-5 "To confirm" items, no longer three questions every round', () => {
  const prompt = requirementAssistPrompt({ mode: 'chat', context: 'Project: sample', messages: [{ role: 'user', content: 'Add login lockout' }] })
  assert.match(prompt, /Project: sample/)
  assert.match(prompt, /User: Add login lockout/)
  assert.match(prompt, /This is the first round/)
  assert.match(prompt, /duplicate check/)
  assert.match(prompt, /3-5 "To confirm" items/)
  assert.doesNotMatch(prompt, /only ask the 1-3 most (critical|important) questions/i)
})

test('chat prompt: later rounds write "Confirmed" first, only ask what is unanswered, and stop when enough', () => {
  const prompt = requirementAssistPrompt({
    mode: 'chat',
    context: 'Project: sample',
    messages: [
      { role: 'user', content: 'Add login lockout' },
      { role: 'assistant', content: 'No duplicate and no conflict: ...' },
      { role: 'user', content: 'Lock the same account for 15 minutes after 5 failures' },
    ],
  })
  assert.match(prompt, /This is round 2/)
  assert.match(prompt, /"Confirmed:"/)
  assert.match(prompt, /at most 2/)
  assert.match(prompt, /Do not ask again about anything already answered/)
  assert.match(prompt, /Enough information; ready to draft the PRD/)
})

test('user messages keep URLs and hyphens (otherwise the model cannot see real directory / field names)', () => {
  const url = 'https://laiyifen.feishu.cn/sheets/WgMjsX9kOhUu4otlEricXfPsnee'
  const prompt = requirementAssistPrompt({
    mode: 'chat', context: '',
    messages: [{ role: 'user', content: `Look at ${url} and the dictionary values of venus-settlement-core-server` }],
  })
  assert.ok(prompt.includes(url), 'The URL must not be truncated or altered')
  assert.ok(prompt.includes('venus-settlement-core-server'), 'Hyphens must be kept')
  assert.equal(clipUserText('a-b_c/d.e', 100), 'a-b_c/d.e')
})

test('Feishu link detection: only Feishu domains count, sheets are flagged separately', () => {
  const text = '见 https://x.feishu.cn/docx/AbC123，以及 https://example.com/a 和 https://x.feishu.cn/sheets/S1。'
  assert.deepEqual(feishuLinks(text), ['https://x.feishu.cn/docx/AbC123', 'https://x.feishu.cn/sheets/S1'])
  assert.equal(isSheetLink('https://x.feishu.cn/sheets/S1'), true)
  assert.equal(isSheetLink('https://x.feishu.cn/docx/AbC123'), false)
})

test('chat prompt with attachments: material that could not be read is flagged so the model does not pretend to have read it', () => {
  const prompt = requirementAssistPrompt({
    mode: 'chat', context: '',
    messages: [{ role: 'user', content: 'See the attachment' }],
    attachments: ['- https://x.feishu.cn/sheets/S1: Feishu sheets do not support automatic body reading yet; paste the key fields / rows into the conversation'],
  })
  assert.match(prompt, /read by the platform/)
  assert.match(prompt, /anything that could not be read is noted below/)
  assert.match(prompt, /Feishu sheets do not support automatic body reading/)
})

test('draft prompt: asks for a complete sectioned PRD and body-only output', () => {
  const prompt = requirementAssistPrompt({ mode: 'draft', context: 'Project: sample', messages: [{ role: 'user', content: 'Fix BUG-042' }] })
  assert.match(prompt, /Background \/ Goals \/ Users and scenarios/)
  assert.match(prompt, /Output only this Markdown body/)
})

test('clarification chat: hitting the output limit keeps the generated text and is not a failure (2026-12-02 real-machine max-tokens)', async () => {
  const { streamAssistReply } = await import('../src/host/requirement-assist.js')
  let saw = null
  const llm = {
    stream: async function* (options) {
      saw = options
      yield { type: 'text-delta', text: 'First half, conclusion first' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  }
  const out = await streamAssistReply({ llm, prompt: 'A very long piece of material', mode: 'chat', provider: 'p', model: 'm' })
  assert.equal(out.ok, true, 'Having content must not count as a failure')
  assert.equal(out.reply, 'First half, conclusion first')
  assert.equal(out.truncated, true, 'It must be flagged as truncated so the UI can offer "continue"')
  assert.ok(Number(saw.maxTokens) >= 3000, 'The output limit must not still be 1200: ' + saw.maxTokens)
})

test('clarification chat: draft limit is wider; when nothing at all was produced it gives a human sentence', async () => {
  const { streamAssistReply } = await import('../src/host/requirement-assist.js')
  let saw = null
  const empty = {
    stream: async function* (options) {
      saw = options
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  }
  const out = await streamAssistReply({ llm: empty, prompt: 'x', mode: 'draft', provider: 'p', model: 'm' })
  assert.equal(out.ok, false)
  assert.equal(out.truncated, true)
  assert.ok(Number(saw.maxTokens) >= 8000, 'The draft limit must be enough for a PRD: ' + saw.maxTokens)
  assert.match(out.failure, /output limit/)
})

test('clarification chat: beyond 12 rounds only the older rounds are handed to compaction', async () => {
  const { ASSIST_VERBATIM_TURNS, assistDigestSource } = await import('../src/host/requirement-assist.js')
  const messages = Array.from({ length: 15 }, (_, index) => ({ role: index % 2 === 0 ? 'user' : 'assistant', content: 'Round ' + index }))
  assert.equal(assistDigestSource(messages.slice(0, ASSIST_VERBATIM_TURNS)).length, 0, 'No compaction within 12 rounds')
  const older = assistDigestSource(messages)
  assert.equal(older.length, 3, 'Only the oldest overflow rounds are compacted')
  assert.equal(older[0].content, 'Round 0')
})

test('clarification chat: early rounds are auto-compacted, the digest goes into the prompt (falls back to a deterministic excerpt on failure)', async () => {
  const { compactAssistHistory, requirementAssistPrompt } = await import('../src/host/requirement-assist.js')
  const messages = Array.from({ length: 15 }, (_, index) => ({ role: 'user', content: 'Round ' + index + ': key constraint' }))
  const llm = {
    stream: async function* () {
      yield { type: 'text-delta', text: '- Confirmed: phase one is mock only, no real third party' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const out = await compactAssistHistory({ llm, messages, provider: 'p', model: 'm' })
  assert.equal(out.compacted, true)
  assert.equal(out.dropped, 3)
  assert.match(out.digest, /no real third party/)
  const prompt = requirementAssistPrompt({ mode: 'chat', messages, context: '', digest: out.digest })
  assert.match(prompt, /Earlier conversation \(automatically compacted summary/, 'The digest must go into the prompt')
  assert.match(prompt, /the recent rounds win/, 'The priority on conflict must be stated')
  assert.doesNotMatch(prompt, /Round 0\b/, 'Compacted rounds no longer appear verbatim')

  const broken = { stream: async function* () { throw new Error('model is down') } }
  const fallback = await compactAssistHistory({ llm: broken, messages, provider: 'p', model: 'm' })
  assert.equal(fallback.compacted, true)
  assert.equal(fallback.fallback, true, 'A failed compaction must fall back to a deterministic excerpt, never silently drop facts')
  assert.match(fallback.digest, /Round 0/)
})
