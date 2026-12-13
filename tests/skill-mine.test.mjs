// Skill distillation loop: evidence -> draft (disabled) -> a human enables it -> dispatch injects it per project.
// One criterion only: everything carried over really happened on the card; a card without evidence is not distilled.
import assert from 'node:assert/strict'
import test from 'node:test'

import { buildExpertPrompt, configureDispatcher } from '../src/host/dispatcher.js'
import { mineSkillFromCard, mineSkillName } from '../src/host/skill-mine.js'
import { sanitizeSkill, skillFromMarkdown, skillMarkdown } from '../src/host/skill-shape.js'

const state = () => ({
  config: {
    experts: [],
    projects: [
      {
        id: 'proj-1',
        name: 'Order Center',
        key: 'ORD',
        services: [{ id: 'svc-1', name: 'order-service', repoPath: '/srv/order', baseBranch: 'main' }],
      },
    ],
  },
  requirements: [
    {
      id: 'req-1',
      code: 'REQ-2026-001',
      title: 'Add filters to the order list',
      project: 'proj-1',
      points: [{ id: 'p1', title: 'List filter', acceptance: [{ id: 'a1', text: 'After picking status=paid only paid orders remain' }] }],
    },
  ],
  tasks: [],
})

const richCard = () => ({
  id: 't-1',
  code: 'DEV-001',
  title: 'Order list filter',
  project: 'proj-1',
  service: 'svc-1',
  requirementId: 'req-1',
  blocked: null,
  cases: [
    { id: 'c1', title: 'Filter by status', result: 'pass', http: { method: 'GET', url: '/api/orders?status=paid', expectStatus: 200, expectContains: 'paid' } },
    { id: 'c2', title: 'Wrong status code', result: 'fail', note: 'Returned 500: status has no whitelist validation', http: { method: 'GET', url: '/api/orders?status=xx', expectStatus: 400 } },
    { id: 'c3', title: 'Old API does not regress', result: 'pass', shell: { command: 'pnpm test', expectExit: 0, expectContains: 'fail 0' } },
  ],
  coding: {
    agent: 'claude-code',
    branch: 'feat/order-filter',
    commits: [{ sha: 'abc1234', message: 'feat: filter' }],
    files: [{ path: 'src/order/list.js', change: 'modified' }],
    review: { status: 'changes_requested', note: 'the status parameter needs whitelist validation' },
  },
  quality: { cmd: 'npm run check', ok: false, exitCode: 2, timedOut: false },
  comments: [{ author: 'Product', body: 'the filter must whitelist statuses first' }],
})

test('miner: carries the real evidence on the card into the skill; sections without evidence are not written', () => {
  const mined = mineSkillFromCard(state(), richCard())
  assert.equal(mined.ok, true, mined.reason)
  const body = mined.skill.content
  assert.match(body, /## Acceptance anchors/, 'must have the requirement acceptance criteria')
  assert.match(body, /After picking status=paid only paid orders remain/)
  assert.match(body, /## How to verify/, 'must have commands/requests that were really run')
  assert.match(body, /GET \/api\/orders\?status=paid → 200/, 'an API case must be written as a request')
  assert.match(body, /`pnpm test` → exit code 0/, 'a shell case must be written as a command')
  assert.match(body, /## Pitfalls/)
  assert.match(body, /Returned 500: status has no whitelist validation/, 'a failed case must carry its reason')
  assert.match(body, /Code review requested changes: the status parameter needs whitelist validation/)
  assert.match(body, /Project check failed/, 'the project check result is also a pitfall')
  assert.match(body, /## Change scope/)
  assert.match(body, /feat\/order-filter/)
  assert.match(body, /## Source/)
  assert.match(body, /Card DEV-001 · Requirement REQ-2026-001/, 'the origin must be traceable')
  assert.ok(!/TODO|to be added|suggest/i.test(body), 'no to-dos or generic advice allowed')
  assert.equal(mined.skill.enabled, false, 'a distilled skill must be a draft')
  assert.deepEqual(mined.skill.projects, ['proj-1'], 'scope is limited to the card project by default')

  // The card project is empty and the project is only on the requirement (common after splitting cards): the scope follows the requirement and must not degrade into a global skill
  const inherited = mineSkillFromCard(state(), { ...richCard(), project: '', service: '' })
  assert.deepEqual(inherited.skill.projects, ['proj-1'], 'when the project is only on the requirement, the skill scope is still limited to that project')
  assert.equal(mined.evidence.verifications, 3)
  assert.equal(mined.evidence.anchors, 1)
})

test('miner: a card with no evidence at all is not distilled (no inventing a skill from the title)', () => {
  const mined = mineSkillFromCard(state(), {
    id: 't-2', code: 'DEV-002', title: 'Empty card', project: 'proj-1', cases: [], coding: null, comments: [], blocked: null,
  })
  assert.equal(mined.ok, false)
  assert.match(mined.reason, /no evidence to distill/)
})

test('miner: skill names use kebab-case; a non-ASCII label falls back to from-<card code>', () => {
  assert.equal(mineSkillName({ code: 'DEV-001' }, 'order-filter-check'), 'order-filter-check')
  assert.equal(mineSkillName({ code: 'DEV-001' }, '不合法的名字'), 'from-dev-001')
  assert.equal(mineSkillName({ code: '', id: 't-1' }, ''), 'from-card')
})

test('skill shape: projects can be written to the frontmatter and read back; an empty scope writes no such line', () => {
  const skill = sanitizeSkill({ name: 'order-filter', description: 'd', content: '# x', tags: ['a'], projects: ['proj-1', ' proj-2 '], enabled: false })
  assert.deepEqual(skill.projects, ['proj-1', 'proj-2'])
  const markdown = skillMarkdown(skill)
  assert.match(markdown, /^projects: proj-1, proj-2$/m)
  const back = skillFromMarkdown('SKILL.md', markdown)
  assert.equal(back.name, 'order-filter')
  assert.deepEqual(back.projects, ['proj-1', 'proj-2'])
  assert.match(back.content, /# x/)

  const global = skillMarkdown(sanitizeSkill({ name: 'g', description: 'd', content: '# y' }))
  assert.ok(!/^projects:/m.test(global), 'a global skill must not write a projects line')
  assert.deepEqual(skillFromMarkdown('SKILL.md', global).projects, [])
})

test('dispatch injection: disabled skills and skills of other projects are not injected; global ones still are', () => {
  const library = {
    get: name => ({
      'order-filter': { name: 'order-filter', description: 'Order filter', enabled: true, projects: ['proj-1'] },
      'pay-check': { name: 'pay-check', description: 'Reconciliation', enabled: true, projects: ['proj-9'] },
      'draft-one': { name: 'draft-one', description: 'Draft', enabled: false, projects: [] },
      'global-one': { name: 'global-one', description: 'General', enabled: true, projects: [] },
    })[name],
  }
  configureDispatcher(new Proxy({ getActiveSkills: () => library }, {
    get: (target, key) => (key in target ? target[key] : () => undefined),
  }))
  const expert = { id: 'e-1', name: 'Developer', emoji: '🛠️', role: 'dev', skills: ['order-filter', 'pay-check', 'draft-one', 'global-one', 'not-in-library'] }
  const task = { id: 't-1', code: 'DEV-001', title: 'x', comments: [], cases: [], project: 'proj-1' }
  const prompt = String(buildExpertPrompt(task, expert, { label: 'In Development' }, { experts: [expert], projects: [] }, undefined, '', undefined, {}, []))
  assert.match(prompt, /order-filter \(Order filter\)/, 'a skill of the same project must be injected')
  assert.match(prompt, /global-one \(General\)/, 'a global skill must be injected')
  assert.match(prompt, /not-in-library/, 'a name not in the library stays as is (may be a host built-in skill)')
  assert.match(prompt, /Skills not applicable to this project: .*pay-check.*only for proj-9/, 'say why a skill of another project is not used')
  assert.match(prompt, /draft-one \(disabled\)/, 'a disabled skill must be explained')
})
