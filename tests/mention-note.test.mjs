// @ in review notes: previously only "comments" parsed @, so an @Developer written in a review note never woke anyone up.
import assert from 'node:assert/strict'
import test from 'node:test'

import { publishNoteMentions, stripQuotedCode } from '../src/host/mention-note.js'
import { parseMentions } from '../src/host/dispatcher.js'

const config = {
  experts: [
    { id: 'architect', name: 'Architect', enabled: true },
    { id: 'dev', name: 'Developer', enabled: true },
    { id: 'qa', name: 'QA Engineer', enabled: true },
  ],
  teams: [],
}

test('stripQuotedCode: an @ inside fenced code blocks and inline code does not count as a mention', () => {
  assert.equal(stripQuotedCode('see @Architect').includes('@Architect'), true, 'plain text is kept')
  assert.equal(stripQuotedCode('```\n@Architect\n```').includes('@Architect'), false, 'fenced code blocks must be stripped')
  assert.equal(stripQuotedCode('`@Architect`').includes('@Architect'), false, 'inline code must be stripped')
  assert.equal(stripQuotedCode('```\nunclosed code block @Architect').includes('@Architect'), false, 'unclosed ones must be stripped too')
})

test('parseMentions: an @ inside quoted code blocks no longer triggers dispatch (Developer hit duplicate dispatches)', () => {
  assert.equal(parseMentions('please avoid writing like ```\n@Developer\n``` this', config).length, 0)
  assert.equal(parseMentions('please avoid writing like `@Developer` this', config).length, 0)
  assert.deepEqual(parseMentions('@Developer this needs a change', config).map(m => m.name), ['Developer'])
})

test('parseMentions: all four expert names hit, a short form hits only if unique, an ambiguous one does not, and a full-width @ also hits', () => {
  for (const expert of config.experts) {
    assert.equal(parseMentions(`@${expert.name} take a look`, config).length, 1, expert.name)
  }
  /* 2026-11-26 relaxed: a short form hits as long as it matches exactly **one** expert's name (real machine: @ProductManager vs PaymentProductManager). */
  assert.deepEqual(parseMentions('@Arch take a look', config).map(m => m.name), ['Architect'], 'a short form hits when unique')
  /* issue #156: CJK input methods type the full-width ＠ by default, which used to fail silently (only half-width was recognised). */
  assert.equal(parseMentions('＠Architect', config).length, 1, 'a full-width ＠ must hit too')
  assert.equal(parseMentions('＠Developer take a look', config).length, 1, 'a full-width ＠ must hit too')
  const ambiguous = { experts: [...config.experts, { id: 'arch2', name: 'Architect Assistant', enabled: true }], teams: [] }
  assert.equal(parseMentions('@Arch take a look', ambiguous).length, 0, 'multiple hits count as ambiguous, no dispatch')
})

const makeStore = () => ({ snapshot: () => ({ config }) })

test('publishNoteMentions: the note is turned into a comment and dispatched one by one', async () => {
  const comments = []
  const dispatched = []
  const out = await publishNoteMentions({
    store: makeStore(),
    commentTask: async (store, id, body, by) => { comments.push({ id, body, by }) },
    dispatcher: { dispatchMention: async (taskId, mention) => { dispatched.push(`${taskId}:${mention.name}`) } },
    parseMentions,
  }, { taskId: 't-1', note: '@Developer this needs a change: pointId is not inherited', by: 'Architect' })
  assert.equal(comments.length, 1, 'the review comment must be visible in the discussion area')
  assert.match(comments[0].body, /Review comments \(Architect\)/)
  assert.deepEqual(out.mentions.map(m => m.name), ['Developer'])
  assert.deepEqual(dispatched, ['t-1:Developer'])
})

test('publishNoteMentions: a plain note without @ is also turned into a comment, but not dispatched', async () => {
  const dispatched = []
  const out = await publishNoteMentions({
    store: makeStore(),
    commentTask: async () => {},
    dispatcher: { dispatchMention: async () => { dispatched.push('x') } },
    parseMentions,
  }, { taskId: 't-1', note: 'Review passed, can go to test', by: 'Architect' })
  assert.equal(out.commented, true)
  assert.equal(dispatched.length, 0)
})

test('publishNoteMentions: an empty note does nothing (no empty comments)', async () => {
  let called = false
  const out = await publishNoteMentions({
    store: makeStore(),
    commentTask: async () => { called = true },
    dispatcher: {},
    parseMentions,
  }, { taskId: 't-1', note: '   ', by: 'Architect' })
  assert.equal(called, false)
  assert.deepEqual(out.mentions, [])
})

test('publishNoteMentions: a failed dispatch must be recorded truthfully, not swallowed', async () => {
  const out = await publishNoteMentions({
    store: makeStore(),
    commentTask: async () => {},
    dispatcher: { dispatchMention: async () => { throw new Error('Quota exceeded') } },
    parseMentions,
  }, { taskId: 't-1', note: '@Architect take a look', by: 'Developer' })
  assert.equal(out.dispatched.length, 1)
  assert.match(out.dispatched[0], /failed.*Quota exceeded/)
})

test('publishNoteMentions: with commentMode=mentions, no @ means no comment is added (sign-off / checklist notes are already on the card)', async () => {
  let commented = false
  const out = await publishNoteMentions({
    store: makeStore(),
    commentTask: async () => { commented = true },
    dispatcher: {},
    parseMentions,
  }, { taskId: 't-1', note: 'Acceptance passed, the feature meets expectations', by: 'Zhang San', commentMode: 'mentions' })
  assert.equal(commented, false, 'a plain sign-off conclusion must not be copied into a comment')
  assert.equal(out.commented, false)

  const withMention = await publishNoteMentions({
    store: makeStore(),
    commentTask: async () => { commented = true },
    dispatcher: { dispatchMention: async () => {} },
    parseMentions,
  }, { taskId: 't-1', note: 'Leftover: inventory rollback is not covered, @Developer please follow up', by: 'Zhang San', commentMode: 'mentions' })
  assert.equal(withMention.commented, true, 'a comment is added only when someone is really @-mentioned')
  assert.deepEqual(withMention.mentions.map(m => m.name), ['Developer'])
})

test('publishNoteMentions: the comment title uses the label given by the caller (a sign-off must not be titled "Review comments")', async () => {
  const bodies = []
  await publishNoteMentions({
    store: makeStore(),
    commentTask: async (store, id, body) => { bodies.push(body) },
    dispatcher: { dispatchMention: async () => {} },
    parseMentions,
  }, { taskId: 't-1', note: '@Developer please follow up', by: 'Zhang San', label: 'Acceptance sign-off' })
  assert.match(bodies[0], /Acceptance sign-off \(Zhang San\)/, 'the title must follow the source')
  assert.equal(/Review comments/.test(bodies[0]), false)
})
