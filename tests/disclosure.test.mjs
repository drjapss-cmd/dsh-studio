// Progressive disclosure: pure summary-line builders + a source-level check that the panels share <details>/Disclosure.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  Disclosure, agentSummary, deliveryDefaultOpen, deliverySummary, excerpt, getOpen, isInteractiveTarget, jobSummary, resetOpenMemory, setOpen, skillSummary,
} from '../web/src/studio/disclosure.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('jobSummary: id, name, lane, agent and enabled state on one line', () => {
  const job = { id: 'JOB-CODE-API', name: 'Test-First Backend / API Builder', lane: 'Slow Lane', agent: 'AGT-CODEX-BUILDER', enabled: true }
  assert.equal(jobSummary(job).text, 'JOB-CODE-API · Test-First Backend / API Builder · Slow Lane · AGT-CODEX-BUILDER · enabled')
  assert.equal(jobSummary({ ...job, enabled: false }).enabled, false)
  assert.match(jobSummary({ ...job, enabled: false }).text, /disabled$/)
  assert.equal(jobSummary({ id: 'JOB-X' }).text, 'JOB-X · enabled', 'missing fields are skipped, not printed as undefined')
  assert.equal(jobSummary(null).text, 'enabled')
})

test('agentSummary: id, persona, gateway, role and enabled state', () => {
  const agent = { id: 'AGT-GROK-REVIEW', persona: 'Cross-Family Adversarial Reviewer (Grok)', gateway: 'openrouter', role: 'reviewer', enabled: false }
  assert.equal(agentSummary(agent).text, 'AGT-GROK-REVIEW · Cross-Family Adversarial Reviewer (Grok) · openrouter · reviewer · disabled')
  assert.equal(agentSummary({ id: 'A' }).enabled, true, 'enabled unless explicitly false')
})

test('skillSummary: name, enabled state and project scope', () => {
  assert.equal(skillSummary({ name: 'github-pr-review', enabled: true, projects: [] }).text, 'github-pr-review · enabled · global')
  assert.equal(skillSummary({ name: 'x', enabled: false, projects: ['ord', 'crm'] }).text, 'x · disabled · projects: ord, crm')
  assert.deepEqual(skillSummary({ name: 'x', projects: [' ord ', ''] }).projects, ['ord'])
  assert.equal(skillSummary({ name: 'x' }).scope, 'global')
})

test('deliverySummary: status line shows stage, status, lane, job and attempt', () => {
  const task = { status: 'dev', v8: { retry_count: 1, current_job_id: 'JOB-CODE-API' }, v8view: { stage: 'Build / Draft', v8_status: 'In Progress', execution_lane: 'Slow Lane', current_job_id: 'JOB-CODE-API' } }
  assert.equal(deliverySummary(task).status, 'Build / Draft · In Progress · Slow Lane · job JOB-CODE-API · attempt 1 of 2')
  assert.match(deliverySummary({ v8: { retry_count: 3 }, v8view: { stage: 'Build / Draft' } }).status, /retry budget spent$/)
  assert.match(deliverySummary({ v8: { retry_count: 0 }, v8view: { stage: 'Spec', v8_status: 'Ready' } }).status, /^Spec · Ready$/)
  assert.equal(deliverySummary({}).status, 'No delivery state yet')
})

test('deliverySummary: brief shows the goal excerpt and the acceptance-criteria count', () => {
  const goal = 'Let a reviewer export the board as CSV from the toolbar without leaving the page'.repeat(3)
  const brief = deliverySummary({ v8: { card_goal: goal, acceptance_criteria: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] } }).brief
  assert.match(brief, /^Let a reviewer export/)
  assert.match(brief, /… · 3 acceptance criteria$/)
  assert.ok(brief.length < 120, 'the goal is cut to a one-line excerpt')
  assert.equal(deliverySummary({ v8: { card_goal: 'Short goal', acceptance_criteria: [{ text: 'a' }] } }).brief, 'Short goal · 1 acceptance criterion')
  assert.equal(deliverySummary({ v8: {} }).brief, 'No goal yet · 0 acceptance criteria')
})

test('deliverySummary: evidence shows head, review, CI, E2E and TEST deploy', () => {
  const task = { v8: { head_commit_sha: 'abc1234def5678', deploy: { state: 'deployed' }, ci: { status: 'green' } } }
  assert.equal(deliverySummary(task).evidence, 'head abc1234 · CI green · TEST deployed')
  const rich = { v8: { head_commit_sha: 'abc1234def', review: { verdict: 'PASS', voided: true }, ci: { status: 'red', e2e_passed: false, e2e_report_uri: 'https://x/e2e' } }, githubPr: { ci: { state: 'green' } } }
  assert.equal(deliverySummary(rich).evidence, 'head abc1234 · review PASS (voided) · CI green · E2E fail · TEST not deployed')
  assert.equal(deliverySummary({}).evidence, 'no head commit · CI not run · TEST not deployed')
})

test('deliveryDefaultOpen: brief opens while editable, evidence opens at the Human Gate, status stays folded', () => {
  assert.equal(deliveryDefaultOpen({ status: 'clarify' }, 'brief'), true)
  assert.equal(deliveryDefaultOpen({ status: 'dev' }, 'brief'), false)
  assert.equal(deliveryDefaultOpen({ status: 'accept' }, 'evidence'), true)
  assert.equal(deliveryDefaultOpen({ status: 'accept' }, 'status'), false)
})

test('open-state memory is per id and resettable', () => {
  resetOpenMemory()
  assert.equal(getOpen('a', true), true, 'falls back to defaultOpen when nothing was remembered')
  setOpen('a', false)
  assert.equal(getOpen('a', true), false, 'a remembered collapse wins over defaultOpen')
  setOpen('b', true)
  assert.equal(getOpen('b', false), true)
  assert.equal(getOpen(undefined, true), true, 'no id = never remembered')
  resetOpenMemory()
  assert.equal(getOpen('b', false), false)
})

test('isInteractiveTarget: controls inside a summary keep their own click', () => {
  const closest = selector => (selector.includes('button') ? {} : null)
  assert.equal(isInteractiveTarget({ closest }), true)
  assert.equal(isInteractiveTarget({ closest: () => null }), false)
  assert.equal(isInteractiveTarget(null), false)
})

test('excerpt collapses whitespace and truncates with an ellipsis', () => {
  assert.equal(excerpt('a  b\n c', 20), 'a b c')
  assert.equal(excerpt('x'.repeat(30), 10), `${'x'.repeat(9)}…`)
  assert.equal(excerpt(undefined), '')
})

test('Disclosure renders a native <details>/<summary> with the body kept in the DOM', async () => {
  const { provideClient } = await import('../web/src/studio/context.js')
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter(child => child !== null && child !== undefined) })
  provideClient({ h })
  resetOpenMemory()
  const tree = Disclosure({ id: 'x', summary: 'Sum', actions: 'Act', children: 'Body', defaultOpen: true, 'data-job-row': 'JOB-1' })
  assert.equal(tree.type, 'details')
  assert.equal(tree.props.open, true)
  assert.equal(tree.props['data-job-row'], 'JOB-1', 'data-* hooks reach the <details> element')
  assert.equal(tree.children[0].type, 'summary')
  const actions = tree.children[0].children.find(child => child.props?.['data-disclosure-actions'] !== undefined)
  assert.ok(actions, 'actions live in the summary line')
  let prevented = false; let stopped = false
  actions.props.onClick({ stopPropagation: () => { stopped = true }, preventDefault: () => { prevented = true }, target: { closest: () => null } })
  assert.equal(stopped && prevented, true, 'a click on empty space in the actions area neither toggles nor bubbles')
  prevented = false
  actions.props.onClick({ stopPropagation: () => {}, preventDefault: () => { prevented = true }, target: { closest: () => ({}) } })
  assert.equal(prevented, false, 'a click on a real control is left alone so the switch / button still works')
  tree.props.onToggle({ currentTarget: { open: false } })
  assert.equal(getOpen('x', true), false, 'toggling is remembered')
  assert.equal(Disclosure({ id: 'x', summary: 'Sum', defaultOpen: true }).props.open, false)
  resetOpenMemory()
})

test('source: Jobs & Agents, Skills and the Delivery tab all use the shared Disclosure', () => {
  const registry = read('web/src/studio/panels/v8-registry.js')
  const skills = read('web/src/studio/panels/integrations.js')
  const drawer = read('web/src/studio/drawer.js')
  for (const [name, src] of [['v8-registry', registry], ['integrations', skills], ['drawer', drawer]]) {
    assert.match(src, /from '\.\.?\/(\.\.\/)?disclosure\.js'|from '\.\/disclosure\.js'|from '\.\.\/disclosure\.js'/, `${name} imports the shared disclosure module`)
    assert.match(src, /h\(Disclosure,/, `${name} renders Disclosure`)
  }
  assert.match(registry, /'data-job-row': job\.id/)
  assert.match(registry, /'data-agent-row': agent\.id/)
  assert.match(registry, /id: 'v8-control-plane', defaultOpen: true/, 'Control plane is open by default')
  assert.match(registry, /id: 'v8-tools', defaultOpen: false/, 'Tools list is collapsed by default')
  assert.match(registry, /JOB_TOOL_MIN/, 'tool-count validation is kept')
  assert.match(skills, /'data-skill-row': ''/)
  assert.match(skills, /id: `skill:\$\{skill\.name\}`/)
  for (const id of ['delivery-status', 'delivery-brief', 'delivery-evidence']) {
    assert.match(drawer, new RegExp(`id: '${id}'`), `${id} keeps its section hook`)
    assert.match(drawer, new RegExp(`Disclosure, \\{ id: '${id}'`), `${id} is a disclosure`)
  }
  assert.match(drawer, /'data-human-gate': ''/, 'the Human Gate keeps its own box')
  const gate = drawer.slice(drawer.indexOf('const renderHumanGate'), drawer.indexOf('const renderDeliverySections'))
  assert.doesNotMatch(gate, /Disclosure/, 'the Human Gate is never folded')
})

test('disclosure.js stays Node-importable: no BoardUI imports', () => {
  const src = read('web/src/studio/disclosure.js')
  const imports = src.split('\n').filter(line => /^import /.test(line)).join('\n')
  assert.doesNotMatch(imports, /boardui|components\/base/i)
  assert.match(imports, /context\.js/)
  assert.match(src, /<details>|'details'/)
})
