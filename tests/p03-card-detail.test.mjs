// P03 progressive card detail: the pure model (valid parents, dependency offers, incoming links, mandatory handling, cancelled view, "not recorded" evidence, every
// action's disabled reason) and server-rendered CardDetail for realistic cards (task-14 in review, task-15 blocked by q-9, task-16 dependency blocked, a cancelled
// card, a bug, a process root and a legacy requirement). Inline state objects only: nothing depends on the server. Clicks and focus need a browser (not covered here).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { ITEM_TYPES } from '../src/host/card-graph.js'
import { LEGACY_TYPE_MAP as SERVER_LEGACY, LINK_KINDS as SERVER_LINK_KINDS } from '../src/host/card-contract.js'
import { requiredHandling, riskOf as serverRiskOf } from '../src/host/execution-policy.js'
import { writeSetViolations as serverWriteSetViolations } from '../src/host/evidence-gates.js'
import {
  DONE_DISCLAIMER, FAST_SLOW_SENTENCE, LEGACY_TYPE_MAP, LINK_KINDS, LINK_KIND_IDS, SECTION_IDS, actionsFor, blockerLine, blockerRows, briefEditable, briefPatch, cancelledView, cardDetailModel,
  dependencyOptions, dependsOnPatch, domainChoices, incomingLinks, isMandatoryHandling, kindInfo, linkAddCheck, linkKindHints, linksPatch, riskOf, typeChoices, validParents, writeSetViolations,
} from '../web/src/studio/hm/card-detail-model.js'
import { workItemFixture } from '../web/src/studio/hm/work-item-fixtures.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

/* ── inline state: the demo cards as DSH returns them ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const SHA = createHash('sha1').update('heymogul-demo:task-14@candidate').digest('hex')
const OTHER_SHA = createHash('sha1').update('heymogul-demo:other').digest('hex')
const NOW = Date.UTC(2026, 11, 13, 19, 21)

const v8 = (over = {}) => ({
  parent_card_id: '', work_type: '', epic_id: '', initiative_id: '', wave_id: '', current_job_id: '', execution_lane: '', run_state: 'Idle', run_id: '', claimed_at: 0, est_duration_min: 0,
  card_goal: '', context_index_ref: '', write_set: [], context_tags: [], boundaries: { always: '', ask: '', never: '' }, acceptance_criteria: [], dod_gate: { status: 'Not Checked', ref: '' },
  related_links: [], evidence_ref: '', review_owner: '', reviewed_by: '', revision_count: 0, retry_count: 0, risk: 'low', head_commit_sha: '', card_sha256: '', builder_agent: '', prior_run_ids: [],
  failure_reasons: [], review: null, security: null, ci: { status: '', url: '', test_deploy_url: '', e2e_report_uri: '', e2e_passed: false, head_commit_sha: '', at: 0 }, approval: null, deploy: null,
  cancelled: null, ...over,
})
const brief = (goal, criteria) => ({ card_goal: goal, acceptance_criteria: criteria.map((text, index) => ({ id: `ac-${index + 1}`, text })), boundaries: { always: 'Keep full IDs and exact commit SHAs', ask: 'Anything that changes a return target', never: 'Treat Board Done as release approval' } })
const card = (id, over = {}) => ({
  id, code: over.code ?? id.toUpperCase(), title: over.title ?? id, type: 'task', parent: '', project: 'proj-runtime', status: 'dev', blocked: null, blockedReason: '', dependsOn: [], links: [], artifacts: [],
  rootType: 'pm_project', board: { column: 'in_progress' }, domain: 'Software', domainKey: 'dom-software', owner: '', priority: 'normal', tags: [], version: 3, createdAt: NOW - 86_400_000, updatedAt: NOW,
  v8: v8(), v8view: { stage: '', blockers_open: [], retry_budget_left: 3 }, originProcessRunId: '', ...over,
})

const epic = card('epic-slice-1', { title: 'Slice 1: typed handoffs', type: 'epic', code: 'RUN-001', v8: v8({ ...brief('Typed handoffs', ['Exit criteria written']) }) })
const story = card('story-typed-handoffs', { title: 'Typed handoffs with a return contract', type: 'story', parent: 'epic-slice-1', code: 'RUN-002', v8: v8(brief('A handoff carries a typed target', ['Every handoff names a target'])) })
const task12 = card('task-12', { title: 'Draft the contract.json schema', parent: 'story-typed-handoffs', status: 'done', board: { column: 'done' }, code: 'RUN-003' })
const task14 = card('task-14', {
  title: 'Implement return-handoff contract', parent: 'story-typed-handoffs', status: 'review', board: { column: 'in_review' }, code: 'RUN-004', priority: 'urgent', owner: 'software-builders (pool)',
  artifacts: [{ kind: 'doc', title: 'contract.json', status: 'delivered', ref: '/docs/contract.json' }],
  v8: v8({ ...brief('A handoff returns to its named target', ['contract.json validates', 'test-report.json is bound to the exact commit', 'One independent review is recorded']), head_commit_sha: SHA, dod_gate: { status: 'Passed', ref: 'test-report.json' }, current_job_id: 'JOB-CODE-REVIEW', write_set: ['web/src/studio/hm/**', 'tests/'], run_id: 'run-1042', prior_run_ids: ['run-1042'], card_sha256: 'a'.repeat(64), builder_agent: 'builder-two@2' }),
  v8view: { stage: 'Review', blockers_open: [], retry_budget_left: 3, execution_lane: 'Slow Lane', current_job_id: 'JOB-CODE-REVIEW', security_required: false },
})
const task15 = card('task-15', {
  title: 'Remediate review finding', parent: 'story-typed-handoffs', code: 'RUN-005', owner: 'PM Coordinator', board: { column: 'blocked' },
  blocked: { at: NOW, by: 'System', reason: 'Blocked by question q-9: which return target applies to a rejected handoff? It needs a decision from you (Inbox: Needs You).', until: 'human-decision' },
  blockedReason: 'Blocked by question q-9: which return target applies to a rejected handoff? It needs a decision from you (Inbox: Needs You).',
  links: [{ kind: 'discovered_from', target: 'task-14' }], v8: v8(brief('The review finding is remediated', ['The finding is closed on the exact head commit'])),
})
const task16 = card('task-16', { title: 'Wire the return handoff into the Chat thread', parent: 'story-typed-handoffs', status: 'dev_ready', board: { column: 'ready' }, code: 'RUN-006', dependsOn: ['task-14'], v8: v8(brief('The returned handoff appears in the group thread', ['The thread shows the return target'])), v8view: { blockers_open: ['task-14'], retry_budget_left: 3 } })
const task11 = card('task-11', {
  title: 'Free-text handoff target (superseded)', parent: 'story-typed-handoffs', code: 'RUN-007', board: { column: 'cancelled' },
  v8: v8({ ...brief('Free-text handoff targets', ['(superseded)']), cancelled: { at: NOW - 3_600_000, by: 'Demo fixture', reason: 'Superseded by the typed handoff target (task-14). Cancelled, not done.' }, head_commit_sha: OTHER_SHA }),
})
const bug = card('bug-9', { title: 'Return target lost on retry', type: 'bug', parent: 'epic-slice-1', code: 'RUN-008', severity: 'p1', v8: v8(brief('The return target survives a retry', ['Retry keeps the return target'])) })
const process = card('proc-intake', { title: 'Provider intake process', type: 'process', project: '', code: 'PRC-001', rootType: 'process', v8: v8(brief('Intake runs end to end', ['Every intake has an owner'])) })
const processStory = card('proc-story', { title: 'Collect documents', type: 'story', parent: 'proc-intake', project: '', code: 'PRC-002', rootType: 'process' })
const legacy = card('req-1', { title: 'Legacy requirement card', type: 'requirement', code: 'REQ-2026-001-01', v8: v8(brief('Old style card', ['It still renders'])) })
const authCard = card('task-auth', { title: 'Rework login and database migration', code: 'RUN-010', v8: v8(brief('Move the login flow', ['Login still works'])) })
const TASKS = [epic, story, task12, task14, task15, task16, task11, bug, process, processStory, legacy, authCard]

const DOMAINS = [{ id: 'dom-software', name: 'Software', status: 'active' }, { id: 'dom-marketing', name: 'Marketing', status: 'active' }, { id: 'dom-archive', name: 'Archive', status: 'archived' }]
const STATE = { itemTypes: ITEM_TYPES, linkKinds: SERVER_LINK_KINDS, config: { domains: DOMAINS, projects: [{ id: 'proj-runtime', name: 'HeyMogul Agent Runtime' }] }, releases: [] }
const ROUTE = { workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' }

const model = (task, over = {}) => cardDetailModel(task, TASKS, STATE, workItemFixture(task.id), { route: ROUTE, ...over })

async function mount() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  return import('../web/src/studio/hm/card-detail.js')
}
async function render(task, props = {}) {
  const { CardDetail } = await mount()
  return renderToStaticMarkup(h(CardDetail, { task, tasks: TASKS, state: STATE, itemTypes: ITEM_TYPES, domains: DOMAINS, route: ROUTE, onPatch: async () => {}, onOpenCard: () => {}, navigate: () => {}, ...props }))
}
const sectionTag = (html, id) => html.match(new RegExp(`<details[^>]*data-hm-detail-section="${id}"[^>]*>`))?.[0] ?? ''
const sectionBody = (html, id) => {
  const start = html.indexOf(`data-hm-detail-section="${id}"`)
  const next = html.indexOf('<details', start + 10)
  return html.slice(start, next < 0 ? html.length : next)
}
const decode = html => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const visible = html => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ')

/* ── drift guards: the mirrored vocabularies equal the server modules ──────────────────────────────────────────────────────────────────────────────────── */

test('the mirrored vocabularies equal the server contract (legacy map, link kinds, write set, mandatory handling)', () => {
  assert.deepEqual({ ...LEGACY_TYPE_MAP }, { ...SERVER_LEGACY })
  assert.deepEqual(LINK_KINDS.map(({ id, label, inverse }) => ({ id, label, inverse })), SERVER_LINK_KINDS.map(({ id, label, inverse }) => ({ id, label, inverse })))
  assert.equal(LINK_KIND_IDS.length, 5)
  for (const id of LINK_KIND_IDS) assert.ok(linkKindHints[id].length > 20, `${id} has a plain-words hint`)
  const files = ['web/src/a.js', 'web/src/x/../y.js', '/etc/passwd', 'docs/a.md', 'web/src/studio/hm/card-detail.js', 'tests/x.test.mjs', 'other/file.js']
  for (const set of [[], ['web/src/**'], ['web/src/studio/hm/**', 'tests/'], ['docs/*.md', 'other']]) assert.deepEqual(writeSetViolations(set, files), serverWriteSetViolations(set, files))
  const samples = [
    { title: 'Add PHI export', v8: {} }, { title: 'HIPAA audit', v8: {} }, { title: 'Fix login redirect', v8: {} }, { title: 'Run database migration', v8: {} }, { title: 'Update harness', v8: {} },
    { title: 'Security wording only', v8: {} }, { title: 'Billing and payment change', v8: {} }, { title: 'Plain copy edit', v8: {} }, { title: 'x', v8: { risk: 'high' } }, { title: 'x', v8: { risk: 'low', card_goal: 'production secret rotation' } },
    { title: 'Tagged', tags: ['oauth'], v8: { context_tags: ['hipaa'] } },
  ]
  for (const sample of samples) {
    const server = requiredHandling(sample, {})
    const mine = isMandatoryHandling(sample, {})
    assert.equal(mine.mandatory, server.some(entry => entry.always), `mandatory: ${JSON.stringify(sample)}`)
    assert.equal(mine.required, server.length > 0, `required: ${JSON.stringify(sample)}`)
    assert.equal(riskOf(sample), serverRiskOf(sample), `risk: ${JSON.stringify(sample)}`)
  }
})

/* ── model ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('model: valid parents follow the canonical matrix (a task needs a parent; a process takes none; no self, no descendant, same root)', () => {
  const t = validParents(task14, TASKS, ITEM_TYPES)
  assert.equal(t.required, true)
  assert.equal(t.topLevel, false)
  assert.equal(t.placeholder, 'Choose a parent card')
  assert.deepEqual(t.candidates.map(entry => entry.id).sort(), ['req-1', 'story-typed-handoffs'], 'a task sits under a story, and a legacy requirement counts as a story (the epic, the bug and the process story are not offered)')
  assert.equal(t.current.id, 'story-typed-handoffs')
  assert.equal(t.currentValid, true)
  assert.match(t.hint, /always sits under another card/)

  const orphan = validParents(card('task-orphan', { parent: '' }), [...TASKS, card('task-orphan')], ITEM_TYPES)
  assert.equal(orphan.needsChoice, true, 'a task without a parent must choose one')

  const proc = validParents(process, TASKS, ITEM_TYPES)
  assert.equal(proc.topLevel, true)
  assert.deepEqual(proc.candidates, [])
  assert.match(proc.hint, /root: it takes no parent/)

  const b = validParents(bug, TASKS, ITEM_TYPES)
  assert.equal(b.required, false)
  assert.deepEqual(b.candidates.map(entry => entry.id), ['epic-slice-1'], 'a bug sits under an epic (not under a story or itself)')
  assert.equal(b.placeholder, 'No parent')

  const e = validParents(epic, TASKS, ITEM_TYPES)
  assert.ok(!e.candidates.some(entry => entry.id === 'epic-slice-1' || entry.id === 'story-typed-handoffs'), 'never itself or a descendant')

  const ps = validParents(processStory, TASKS, ITEM_TYPES)
  assert.deepEqual(ps.candidates.map(entry => entry.id), ['proc-intake'], 'a story under a process stays under the process root: only the process is offered, no project cards')
  assert.equal(ps.root, 'process')
  const crossProject = validParents(card('story-x', { type: 'story', project: 'proj-other' }), [...TASKS, card('story-x', { type: 'story', project: 'proj-other' })], ITEM_TYPES)
  assert.ok(!crossProject.candidates.some(entry => entry.id === 'epic-slice-1'), 'no cross-project move')
})

test('model: kind choices disable what the current placement would refuse, with the reason', () => {
  const choices = typeChoices(task14, TASKS, ITEM_TYPES)
  assert.ok(!choices.some(choice => choice.id === 'request'), 'a request is never offered')
  assert.equal(choices.find(choice => choice.id === 'task').disabled, false)
  const epicChoice = choices.find(choice => choice.id === 'epic')
  assert.equal(epicChoice.disabled, true)
  assert.match(epicChoice.reason, /not allowed under/)
  const storyChoices = typeChoices(story, TASKS, ITEM_TYPES)
  assert.match(storyChoices.find(choice => choice.id === 'bug').reason, /strand/, 'changing the story to a bug would strand its task children')
})

test('model: dependency offers never include itself, an ancestor, a card that depends on it (cycle), a chosen blocker or a cancelled card', () => {
  const offer = dependencyOptions(task14, TASKS).options.map(entry => entry.id)
  assert.ok(!offer.includes('task-14'), 'no self')
  assert.ok(!offer.includes('story-typed-handoffs') && !offer.includes('epic-slice-1'), 'no ancestor (it would deadlock)')
  assert.ok(!offer.includes('task-16'), 'task-16 already depends on task-14: a cycle')
  assert.ok(!offer.includes('task-11'), 'cancelled cards are not offered')
  assert.deepEqual(dependencyOptions(task14, TASKS).excludedCancelled, ['task-11'])
  assert.ok(offer.includes('task-12') && offer.includes('task-15'))
  const sixteen = dependencyOptions(task16, TASKS).options.map(entry => entry.id)
  assert.ok(!sixteen.includes('task-14'), 'already a blocker')
  assert.deepEqual(dependsOnPatch(['a', 'b']), { dependsOn: ['a', 'b'] })
  const many = card('task-many', { dependsOn: Array.from({ length: 20 }, (_, i) => `x${i}`) })
  assert.equal(dependencyOptions(many, [...TASKS, many]).full, true)
})

test('model: blocker rows show the board column as text and whether the blocker is open; cancelled and missing blockers are OPEN with the reason', () => {
  const [row] = blockerRows(task16, TASKS, STATE)
  assert.equal(row.id, 'task-14')
  assert.equal(row.open, true)
  assert.equal(row.columnLabel, 'In review')
  assert.equal(row.stateLabel, 'Pending Review')
  const done = card('t-d', { dependsOn: ['task-12'] })
  assert.equal(blockerRows(done, TASKS, STATE)[0].open, false)
  const cancelled = card('t-c', { dependsOn: ['task-11'] })
  const [c] = blockerRows(cancelled, TASKS, STATE)
  assert.equal(c.open, true)
  assert.equal(c.reason, 'cancelled')
  assert.match(c.explanation, /a cancelled blocker never completes: remove or replace the edge/)
  const [m] = blockerRows(card('t-m', { dependsOn: ['ghost'] }), TASKS, STATE)
  assert.equal(m.open, true)
  assert.equal(m.reason, 'missing')
})

test('model: incoming links carry the inverse label; typed links are validated and never block', () => {
  const incoming = incomingLinks(task14, TASKS, SERVER_LINK_KINDS)
  assert.equal(incoming.length, 1)
  assert.equal(incoming[0].label, 'Led to discovery of')
  assert.equal(incoming[0].from.id, 'task-15')
  assert.equal(incomingLinks(task15, TASKS).length, 0)
  assert.equal(linkAddCheck(task14, TASKS, { kind: 'supersedes', target: 'task-11' }).ok, true, 'a link can point at a cancelled card: it never blocks')
  assert.equal(linkAddCheck(task14, TASKS, { kind: 'supersedes', target: 'task-14' }).ok, false)
  assert.equal(linkAddCheck(task15, TASKS, { kind: 'discovered_from', target: 'task-14' }).ok, false, 'duplicate')
  assert.equal(linkAddCheck(task14, TASKS, { kind: 'blocks', target: 'task-12' }).ok, false, 'unknown kind')
  assert.deepEqual(linksPatch([{ kind: 'relates_to', target: 'task-12' }, { kind: '', target: '' }]), { links: [{ kind: 'relates_to', target: 'task-12' }] })
  const m = model(task15)
  assert.equal(m.relations.links.outgoing[0].label, 'Discovered from')
  assert.match(m.relations.links.statement, /Links never block/)
  assert.equal(m.relations.dependencies.open, 0, 'a link does not make task-15 dependency-blocked')
})

test('model: mandatory security handling is detected from PHI, HIPAA, auth, login, database migration, harness and high risk', () => {
  for (const title of ['Export PHI report', 'HIPAA review', 'Rework login', 'Fix auth callback', 'Run database migration', 'Update the harness', 'Production billing change']) {
    const result = isMandatoryHandling({ title, v8: {} }, {})
    assert.equal(result.mandatory, true, title)
  }
  assert.equal(isMandatoryHandling({ title: 'Plain copy edit', v8: {} }, {}).required, false)
  const optional = isMandatoryHandling({ title: 'Security wording', v8: {} }, {})
  assert.equal(optional.mandatory, false)
  assert.equal(optional.required, true)
  assert.equal(isMandatoryHandling({ title: 'x', project: 'p', v8: {} }, { config: { projects: [{ id: 'p', project_regulated: true }] } }).mandatory, true)
  assert.equal(model(authCard).execution.securityReview.line, 'Required security review: yes (mandatory)')
  assert.match(model(task14).execution.securityReview.line, /no trigger found/)
})

test('model: the cancelled view says who, when and why, keeps the evidence and disables every edit', () => {
  assert.equal(cancelledView(task14), null)
  const view = cancelledView(task11)
  assert.equal(view.title, 'Cancelled — not Done')
  assert.equal(view.by, 'Demo fixture')
  assert.equal(view.at, '2026-12-13 18:21 UTC')
  assert.match(view.reason, /Superseded by the typed handoff target/)
  assert.match(view.kept, /Evidence and history are kept/)
  const m = model(task11)
  assert.equal(m.cancelled.title, 'Cancelled — not Done')
  assert.equal(m.brief.editable, false)
  assert.equal(m.summary.typeEditable, false)
  assert.equal(m.relations.dependencies.editable, false)
  assert.match(m.header.line.text, /Cancelled — not Done/)
  assert.equal(m.header.markers[0].id, 'cancelled')
  for (const action of m.actions) {
    assert.equal(action.enabled, false)
    assert.match(action.reason, /Cancelled — not Done/)
  }
  assert.equal(m.sections.find(section => section.id === 'evidence').defaultOpen, true, 'the kept evidence is open')
})

test('model: missing evidence is "not recorded", never a pass; task-14 shows what exists and what is outstanding', () => {
  const bare = model(card('t-bare', { status: 'dev' }))
  for (const id of ['head', 'dod', 'qa', 'review', 'security', 'ci', 'deploy', 'approval']) {
    const row = bare.evidence.rows.find(entry => entry.id === id)
    assert.equal(row.state, 'not_recorded', id)
    assert.match(row.text, /not recorded/, id)
  }
  assert.match(bare.evidence.changedText, /not recorded/)
  assert.equal(bare.execution.assignment.mode, 'not_recorded')
  assert.match(bare.execution.assignment.text, /not recorded/)

  const m = model(task14)
  const row = id => m.evidence.rows.find(entry => entry.id === id)
  assert.equal(row('head').state, 'recorded')
  assert.equal(row('head').sha, SHA)
  assert.equal(row('dod').state, 'recorded')
  assert.equal(row('qa').fixture, true)
  assert.match(row('qa').hash, /^sha256:[0-9a-f]{64}$/)
  assert.equal(row('review').state, 'outstanding')
  assert.match(row('review').text, /outstanding/)
  assert.match(row('review').detail, /memory_unverified/)
  assert.equal(row('review').fixture, true)
  assert.equal(row('security').state, 'not_recorded')
  assert.equal(row('ci').state, 'not_recorded')
  assert.equal(row('deploy').state, 'not_recorded')
  assert.equal(m.evidence.disclaimer, DONE_DISCLAIMER)
  assert.equal(m.evidence.needsYou.length, 2, 'two Inbox decisions point at task-14')

  const stale = model(card('t-stale', { status: 'review', v8: v8({ head_commit_sha: SHA, review: { verdict: 'PASS', head_commit_sha: OTHER_SHA, voided: false } }) }))
  assert.equal(stale.evidence.rows.find(entry => entry.id === 'review').state, 'stale', 'a review of an older commit is not current evidence')
  const voided = model(card('t-void', { status: 'review', v8: v8({ head_commit_sha: SHA, review: { verdict: 'PASS', head_commit_sha: SHA, voided: true } }) }))
  assert.equal(voided.evidence.rows.find(entry => entry.id === 'review').state, 'void')
  const short = model(card('t-short', { v8: v8({ head_commit_sha: 'abc1234' }) }))
  assert.equal(short.evidence.rows.find(entry => entry.id === 'head').state, 'not_recorded', 'a short SHA is not a binding')
})

test('model: every action is enabled or disabled with a SPECIFIC reason, and the evidence gates come first', () => {
  const reasons = actions => Object.fromEntries(actions.map(action => [action.id, action]))
  const a14 = reasons(model(task14).actions)
  assert.equal(a14.request_review.enabled, false)
  assert.match(a14.request_review.reason, /memory_unverified/)
  assert.equal(a14.open_human_gate.enabled, false)
  assert.match(a14.open_human_gate.reason, /Pending Acceptance/)
  assert.equal(a14.open_needs_you.enabled, true)
  assert.equal(a14.block.enabled, true)
  assert.equal(a14.cancel.enabled, true)

  const noSha = reasons(actionsFor(card('t-ns', { status: 'review' }), TASKS, STATE, null))
  assert.match(noSha.request_review.reason, /No exact 40-character head commit/)
  const noDod = reasons(actionsFor(card('t-nd', { status: 'review', v8: v8({ head_commit_sha: SHA }) }), TASKS, STATE, null))
  assert.match(noDod.request_review.reason, /definition of done/)
  const wrongState = reasons(actionsFor(card('t-ws', { status: 'dev' }), TASKS, STATE, null))
  assert.match(wrongState.request_review.reason, /only in Pending Review; this card is in In Development/)
  assert.match(wrongState.open_needs_you.reason, /No Needs You item/)
  const blockedReview = reasons(actionsFor(card('t-br', { status: 'review', dependsOn: ['task-14'], v8: v8({ head_commit_sha: SHA, dod_gate: { status: 'Passed', ref: '' } }) }), TASKS, STATE, null))
  assert.match(blockedReview.request_review.reason, /Blocked by 1 open blocking card/)
  const accept = reasons(actionsFor(card('t-ac', { status: 'accept', v8: v8({ head_commit_sha: SHA, dod_gate: { status: 'Passed', ref: '' } }) }), TASKS, STATE, null))
  assert.match(accept.open_human_gate.reason, /Evidence not recorded: .*CI \/ E2E.*TEST deployment/)
  const ready = reasons(actionsFor(card('t-rd', { status: 'accept', v8: v8({ head_commit_sha: SHA, dod_gate: { status: 'Passed', ref: '' }, ci: { status: 'success', e2e_passed: true, head_commit_sha: SHA, test_deploy_url: 'https://test.example.test' }, deploy: { state: 'requested', at: 1, url: 'https://test.example.test', sha: SHA, error: '' } }) }), TASKS, STATE, null))
  assert.equal(ready.open_human_gate.enabled, true)
  assert.match(reasons(actionsFor(task12, TASKS, STATE, null)).cancel.reason, /Done card cannot be cancelled/)
  assert.equal(reasons(actionsFor(task15, TASKS, STATE, workItemFixture('task-15'))).unblock.enabled, true)
  assert.ok(!('block' in reasons(actionsFor(task15, TASKS, STATE, null))), 'a blocked card offers Clear the Blocked flag, not Mark Blocked')
  const readOnly = actionsFor(task14, TASKS, STATE, null, { readOnly: true })
  for (const action of readOnly) assert.match(action.reason, /Read-only view/)
  for (const task of TASKS) for (const action of model(task).actions) if (!action.enabled) assert.ok(action.reason.length >= 25, `${task.id}/${action.id} has a specific reason`)
})

test('model: seven sections in order, open by default as the order rule says, each with a heading level and a count', () => {
  const m = model(task14)
  assert.deepEqual(m.sections.map(section => section.id), ['summary', 'brief', 'relations', 'context', 'execution', 'evidence', 'advanced'])
  assert.deepEqual(m.sections.map(section => section.id), [...SECTION_IDS])
  for (const section of m.sections) { assert.equal(section.level, 3); assert.ok(section.summary.length > 5, section.id) }
  const open = task => Object.fromEntries(model(task).sections.map(section => [section.id, section.defaultOpen]))
  assert.deepEqual(open(task14), { summary: true, brief: false, relations: true, context: false, execution: false, evidence: true, advanced: false })
  assert.equal(open(task15).relations, true, 'blocked')
  assert.equal(open(task16).evidence, true, 'dependency blocked')
  assert.deepEqual(open(authCard), { summary: true, brief: false, relations: false, context: false, execution: false, evidence: false, advanced: false })
})

test('model: header line, kind label, domain choices, brief rules', () => {
  assert.equal(kindInfo('requirement', ITEM_TYPES).label, 'Story (legacy requirement)')
  assert.equal(kindInfo('design', ITEM_TYPES).label, 'Spike (legacy design)')
  assert.equal(kindInfo('task', ITEM_TYPES).label, 'Task')
  assert.match(blockerLine(task15, TASKS, STATE, workItemFixture('task-15')).text, /^Blocked: Blocked by question q-9.*Next: a person answers in Command \(Needs You\)/)
  assert.match(blockerLine(task16, TASKS, STATE, null).text, /^Waiting for 1 blocking card\(s\): RUN-004 \(In review\)/)
  assert.match(blockerLine(task14, TASKS, STATE, workItemFixture('task-14')).text, /outstanding/)
  assert.equal(blockerLine(task12, TASKS, STATE, null).text, DONE_DISCLAIMER)
  const d = domainChoices(task14, DOMAINS)
  assert.equal(d.value, 'dom-software', 'the stable key is submitted')
  assert.equal(d.label, 'Software', 'the renamable label is shown')
  assert.deepEqual(d.options.map(option => option.label), ['Software', 'Marketing'])
  const renamed = domainChoices(task14, [{ id: 'dom-software', name: 'Software delivery', status: 'active' }])
  assert.equal(renamed.options[0].label, 'Software delivery')
  assert.equal(renamed.value, 'dom-software')
  const old = domainChoices(card('t-old', { domain: 'Cardiology', domainKey: '' }), DOMAINS)
  assert.equal(old.legacy, true)
  assert.ok(old.options.some(option => option.label === 'Cardiology (legacy)' && option.value === 'Cardiology'))
  assert.equal(briefEditable(card('c', { status: 'clarify' })).editable, true)
  assert.equal(briefEditable(card('c', { status: 'design' })).editable, true)
  assert.match(briefEditable(task14).reason, /locked after Pending Design/)
  assert.deepEqual(briefPatch({ card_goal: ' Goal ', acceptance: 'one\n\n two \n', always: ' a ', ask: '', never: 'n' }), { card_goal: 'Goal', acceptance_criteria: ['one', 'two'], boundaries: { always: 'a', ask: '', never: 'n' } })
})

/* ── rendering ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('CardDetail: seven <details> sections in order, each with a heading, an accessible name and a count; Summary open by default', async () => {
  for (const task of [task14, task15, task16, task11, bug, process, legacy]) {
    const html = await render(task)
    const ids = [...html.matchAll(/<details[^>]*data-hm-detail-section="([a-z]+)"/g)].map(match => match[1])
    assert.deepEqual(ids, ['summary', 'brief', 'relations', 'context', 'execution', 'evidence', 'advanced'], task.id)
    for (const id of ids) {
      const tag = sectionTag(html, id)
      assert.match(tag, /aria-labelledby="hm-detail-[^"]+"/, `${task.id}/${id} has an accessible name`)
      assert.match(html, new RegExp(`<summary[^>]*data-hm-detail-summary="${id}"[^>]*><h3 id="hm-detail-${task.id}-${id}"[^>]*>[A-Z][a-z]+</h3><span[^>]*data-hm-section-summary="${id}"[^>]*>[^<]{6,}</span>`), `${task.id}/${id} summary line`)
    }
    assert.match(sectionTag(html, 'summary'), /\sopen=""/)
    assert.match(html, /<h2 id="hm-detail-[^"]+-title"/, 'the card title is the h2')
    assert.match(html, /data-hm-blocker-line="/)
  }
})

test('CardDetail: task-14 (in review) opens Relations and Evidence, says the review is outstanding, labels fixtures and carries the FULL head SHA', async () => {
  const html = await render(task14)
  assert.match(sectionTag(html, 'evidence'), /\sopen=""/)
  assert.match(sectionTag(html, 'relations'), /\sopen=""/)
  assert.doesNotMatch(sectionTag(html, 'advanced'), /\sopen=""/)
  assert.doesNotMatch(sectionTag(html, 'brief'), /\sopen=""/)
  const evidence = visible(sectionBody(html, 'evidence'))
  assert.match(evidence, /Independent review: outstanding/)
  assert.match(evidence, /memory_unverified/)
  assert.match(evidence, /No provider receipt exists/)
  assert.match(evidence, /synthetic fixture/)
  assert.match(evidence, /QA verdict: PASS/)
  assert.match(evidence, /Security verdict: not recorded/)
  assert.match(evidence, /CI \/ E2E: not recorded/)
  assert.match(evidence, /TEST deployment: not recorded/)
  assert.ok(evidence.includes(DONE_DISCLAIMER))
  assert.match(html, new RegExp(`data-hm-copy-id="${SHA}"`), 'the head commit copies the FULL 40-hex SHA')
  assert.match(html, new RegExp(`aria-label="Copy full head commit SHA: ${SHA}"`))
  assert.ok(visible(html).includes(SHA), 'all 40 hex are visible')
  assert.match(html, new RegExp(`data-hm-copy-id="run-1042"`), 'the claim run id is copyable')
  assert.match(html, /data-hm-copy-id="4db8a324c318e5fa8b69e46275b46b540b9efd05e6a8cc3c87814716994ec21e"/, 'the QA verdict hash copies in full')
  assert.match(html, /data-hm-inbox-link="ai-handoff-1042"/)
  assert.match(html, /href="#hm:\/w\/ws-heymogul\/l\/loc-qa-sandbox\/inbox\?tab=needs-you&amp;item=ai-handoff-1042"/)
  const exec = visible(sectionBody(html, 'execution'))
  assert.match(exec, /Pool assignment: software-builders · selected builder-two@2/)
  assert.match(exec, /builder-one@3 · busy/)
  assert.match(exec, /builder-three@1 · paused/)
  assert.match(exec, /duplicate assignment returns the existing fenced claim/)
  assert.ok(exec.includes(`${FAST_SLOW_SENTENCE}.`))
  assert.match(exec, /Retry budget 3 of 3 left/)
  assert.match(visible(sectionBody(html, 'brief')), /locked after Pending Design/)
  assert.match(visible(sectionBody(html, 'evidence')), /Allowed write set: 2 pattern/)
})

test('CardDetail: actions come AFTER the blockers, relations and evidence in DOM order, under the heading Actions, each disabled with a visible reason', async () => {
  for (const task of [task14, task15, task16, task11, bug, legacy]) {
    const html = await render(task)
    const at = needle => { const i = html.indexOf(needle); assert.ok(i >= 0, `${task.id}: ${needle}`); return i }
    const blockers = at('data-hm-digest="blockers"')
    const relations = at('data-hm-digest="relations"')
    const evidence = at('data-hm-digest="evidence"')
    const actions = at('data-hm-actions')
    assert.ok(blockers < actions && relations < actions && evidence < actions, `${task.id}: the digest precedes the actions`)
    assert.ok(at('data-hm-blocker-line') < actions, 'the blocker line is in the header')
    assert.ok(at('data-hm-detail-section="relations"') < at('data-hm-detail-section="evidence"'))
    assert.match(html.slice(actions), /<h4[^>]*>Actions<\/h4>/)
    assert.ok(actions < at('data-hm-detail-section="brief"'), 'the Actions are the bottom of Summary')
    const buttons = [...html.matchAll(/<li[^>]*data-hm-action="([a-z_]+)"[^>]*data-enabled="false"[\s\S]*?<\/li>/g)]
    assert.ok(buttons.length >= 3, task.id)
    for (const [block, id] of buttons) {
      assert.match(block, /aria-disabled="true"/, `${task.id}/${id}`)
      assert.match(block, new RegExp(`data-hm-disabled-reason="${id}"[^>]*>Disabled: [^<]{20,}`), `${task.id}/${id} shows its reason as text`)
      assert.doesNotMatch(block, /\sdisabled(=|\s|>)/, 'stays focusable and explained')
    }
  }
})

test('CardDetail: task-15 is blocked by q-9 with a Needs You item and a link to the Inbox; Relations and Evidence are open', async () => {
  const html = await render(task15)
  const header = html.slice(html.indexOf('data-hm-detail-header'), html.indexOf('data-hm-detail-section="summary"'))
  assert.match(visible(header), /Blocked: Blocked by question q-9/)
  assert.match(visible(header), /Next: a person answers in Command \(Needs You\)/)
  assert.match(header, /data-hm-marker="blocked"/)
  assert.match(header, /data-hm-marker="needs_you"/)
  assert.match(visible(header), /Needs You \(synthetic fixture\)/)
  assert.match(sectionTag(html, 'relations'), /\sopen=""/)
  assert.match(sectionTag(html, 'evidence'), /\sopen=""/)
  const evidence = sectionBody(html, 'evidence')
  assert.match(evidence, /data-needs-you="q-9"/)
  assert.match(evidence, /Which return target applies to a rejected handoff\?/)
  assert.match(evidence, /data-hm-inbox-link="ai-handoff-1042"/)
  assert.match(visible(sectionBody(html, 'execution')), /unaddressed "done" chat message/)
  assert.match(html, /data-hm-action="unblock"/)
  assert.match(visible(sectionBody(html, 'relations')), /Discovered from/)
})

test('CardDetail: task-16 is dependency blocked: the blocker is OPEN, shown with its board column as text', async () => {
  const html = await render(task16)
  assert.match(html, /data-hm-marker="dependency"/)
  assert.match(visible(html.slice(0, html.indexOf('data-hm-detail-section="summary"'))), /Waiting for 1 blocking card\(s\): RUN-004 \(In review\)/)
  const relations = sectionBody(html, 'relations')
  assert.match(relations, /data-dependency="task-14" data-open="1"/)
  assert.match(visible(relations), /Board: In review/)
  assert.match(visible(relations), /Open: this card cannot be claimed until the blocker is Done/)
  assert.match(relations, /aria-label="Remove blocking dependency RUN-004"/)
  assert.match(relations, /data-field="depends-on-add"/)
  assert.match(sectionTag(html, 'relations'), /\sopen=""/)
  assert.match(visible(sectionBody(html, 'execution')), /Waits for task-14 through a blocking dependency/)
  const digest = visible(html.slice(html.indexOf('data-hm-digest="blockers"'), html.indexOf('data-hm-digest="relations"')))
  assert.match(digest, /RUN-004.*In review.*Open/)
})

test('CardDetail: a cancelled card shows a distinct banner, keeps its evidence and disables every edit control with the reason', async () => {
  const html = await render(task11)
  const banner = visible(html.slice(html.indexOf('data-hm-cancelled-banner'), html.indexOf('data-hm-detail-section="summary"')))
  assert.match(banner, /Cancelled — not Done/)
  assert.match(banner, /Cancelled by Demo fixture on 2026-12-13 18:21 UTC/)
  assert.match(banner, /Reason: Superseded by the typed handoff target/)
  assert.match(banner, /Evidence and history are kept/)
  assert.match(html, /data-hm-marker="cancelled"/)
  assert.doesNotMatch(visible(html), /Board: Done/, 'cancelled is not Done')
  assert.match(html, /data-hm-board-column="cancelled"/)
  assert.match(visible(sectionBody(html, 'summary')), /every edit control is disabled/)
  for (const control of html.match(/<(input|select|textarea)\b[^>]*>/g)) assert.match(control, /\sdisabled=""/, control)
  for (const control of html.match(/<button\b[^>]*data-hm-(save|add|remove)[^>]*>/g)) assert.match(control, /\sdisabled=""/, control)
  assert.match(sectionTag(html, 'evidence'), /\sopen=""/)
  assert.match(html, new RegExp(`data-hm-copy-id="${OTHER_SHA}"`), 'its recorded head commit is still shown and copyable')
  assert.equal([...html.matchAll(/data-enabled="true"/g)].length, 0, 'no action is enabled on a cancelled card')
})

test('CardDetail: a bug card offers only valid parents; a process root takes no parent; a legacy requirement shows as Story (legacy requirement)', async () => {
  const bugHtml = await render(bug)
  const parentSelect = bugHtml.match(/<select[^>]*data-field="parent"[\s\S]*?<\/select>/)[0]
  assert.match(parentSelect, /value="epic-slice-1"/)
  assert.doesNotMatch(parentSelect, /value="story-typed-handoffs"|value="bug-9"/)
  assert.match(visible(bugHtml.slice(0, bugHtml.indexOf('data-hm-detail-section="summary"'))), /Bug/)

  const taskHtml = await render(task14)
  const taskParent = taskHtml.match(/<select[^>]*data-field="parent"[\s\S]*?<\/select>/)[0]
  assert.match(taskParent, /data-parent-required="1"/)
  assert.match(taskParent, /<option value="" disabled="">Choose a parent card<\/option>/)

  const processHtml = await render(process)
  const processParent = processHtml.match(/<select[^>]*data-field="parent"[\s\S]*?<\/select>/)[0]
  assert.match(processParent, /\sdisabled=""/)
  assert.match(visible(processHtml), /A process or campaign is a root: it takes no parent/)
  assert.match(visible(sectionBody(processHtml, 'relations')), /This is a root \(process\): it has no parent/)
  assert.match(visible(sectionBody(processHtml, 'context')), /Processes \(the card sits under a process\)/)
  assert.match(processHtml, /data-hm-kind="process"/)

  const legacyHtml = await render(legacy)
  assert.ok(visible(legacyHtml).includes('Story (legacy requirement)'))
  assert.match(legacyHtml.match(/<select[^>]*data-field="type"[^>]*>/)[0], /\sdisabled=""/)
  assert.match(visible(legacyHtml), /stored as the legacy type "requirement"/)
})

test('CardDetail: all five link kinds are offered with a plain-words hint; links never block; incoming links use the inverse label', async () => {
  const html = await render(task14)
  const relations = sectionBody(html, 'relations')
  for (const kind of LINK_KINDS) {
    assert.match(relations, new RegExp(`data-hm-link-kind="${kind.id}"`), `${kind.id} legend`)
    assert.match(relations, new RegExp(`<option value="${kind.id}"[^>]*>${kind.label}</option>`), `${kind.id} option`)
    assert.ok(visible(relations).includes(kind.hint), `${kind.id} hint`)
  }
  assert.match(visible(relations), /Links never block/)
  assert.match(relations, /data-hm-incoming="1"/)
  assert.match(visible(relations), /Led to discovery of/)
  assert.match(relations, /data-hm-open-card="task-15"/)
  assert.match(visible(relations), /Review Owner: not recorded/)
  assert.match(visible(relations), /Set by the control plane from events; cannot be edited/)
  assert.match(visible(relations), /Related links/)
  assert.match(visible(relations), /contract\.json: \/docs\/contract\.json/, 'related links aggregate the artifact refs')
  assert.match(visible(relations), /Level 4/)
  assert.match(visible(relations), /This card blocks \(1\)/)
})

test('CardDetail: control-plane-owned fields are read-only text with no input; ids and hashes are copyable in full', async () => {
  const html = await render(task14)
  const advanced = sectionBody(html, 'advanced')
  assert.doesNotMatch(advanced, /<(input|select|textarea)\b/)
  assert.match(visible(advanced), /Set by the control plane from events; cannot be edited/)
  for (const label of ['Card id', 'Run id', 'Origin process run id', 'Card SHA-256', 'Revision count', 'Retry history', 'Failure reasons', 'Version', 'Created', 'Updated']) assert.ok(visible(advanced).includes(label), label)
  assert.match(advanced, /data-hm-copy-id="task-14"/)
  assert.match(advanced, new RegExp(`data-hm-copy-id="${'a'.repeat(64)}"`))
  assert.match(visible(advanced), /Created 2026-12-12 19:21 UTC/)
  for (const section of ['execution', 'evidence']) assert.doesNotMatch(sectionBody(html, section), /<(input|select|textarea)\b/, `${section} has no input`)
  const cancelled = await render(task11)
  assert.doesNotMatch(sectionBody(cancelled, 'advanced'), /<(input|select|textarea)\b/)
})

test('CardDetail: editable controls exist for an editable card; a read-only view and a missing save handler disable them with a visible reason', async () => {
  const html = await render(task14)
  for (const field of ['priority', 'type', 'parent', 'domain']) assert.match(html, new RegExp(`<select[^>]*data-field="${field}"`), field)
  assert.match(html, /<input[^>]*type="text"/)
  const domain = html.match(/<select[^>]*data-field="domain"[\s\S]*?<\/select>/)[0]
  assert.match(domain, /<option value="dom-software" selected="">Software<\/option>|<option value="dom-software">Software<\/option>/)
  assert.doesNotMatch(domain, /Archive/, 'archived domains are not offered')
  assert.doesNotMatch(html, /data-hm-edit-disabled/)
  const ro = await render(task14, { readOnly: true })
  assert.match(visible(ro), /Read-only view: you cannot edit this card/)
  for (const control of ro.match(/<(input|select|textarea)\b[^>]*>/g)) assert.match(control, /\sdisabled=""/)
  const noHandler = await render(task14, { onPatch: undefined })
  assert.match(visible(noHandler), /No save handler is attached/)
  const clarify = card('t-cl', { status: 'clarify', parent: 'story-typed-handoffs', v8: v8(brief('Goal', ['One', 'Two'])) })
  const { CardDetail } = await mount()
  const briefHtml = renderToStaticMarkup(h(CardDetail, { task: clarify, tasks: [...TASKS, clarify], state: STATE, itemTypes: ITEM_TYPES, domains: DOMAINS, route: ROUTE, onPatch: async () => {} }))
  assert.match(briefHtml, /data-hm-brief-edit/)
  assert.match(briefHtml, /<textarea[^>]*>One\nTwo<\/textarea>/)
  assert.match(briefHtml, /data-hm-save="brief"/)
})

test('CardDetail: no hex colours, dark: partners everywhere, 44px targets, button shapes, and no claim that anything is live, connected, approved, deployed, released or merged', async () => {
  const sources = { model: read('web/src/studio/hm/card-detail-model.js'), component: read('web/src/studio/hm/card-detail.js') }
  for (const [name, source] of Object.entries(sources)) {
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b(?![\w-])/, `${name} has no hex colour`)
    assert.doesNotMatch(source, /import[^\n]*BoardUI/, `${name} imports no BoardUI`)
  }
  assert.ok((sources.component.match(/dark:/g) ?? []).length >= 40, 'dark: partners are present')
  assert.match(sources.component, /min-h-11/)
  assert.match(sources.component, /focus-visible:ring-2/)
  for (const task of [task14, task15, task16, task11, bug, process, legacy]) {
    const html = await render(task)
    assert.doesNotMatch(html, /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b(?![\w:-])/, `${task.id}: no hex colour in the markup`)
    for (const [attr] of html.matchAll(/class="[^"]*"/g)) {
      if (attr.includes('bg-white')) assert.ok(attr.includes('dark:bg-slate-900'), `bg-white needs its dark partner: ${attr}`)
      if (/(?<![:\w-])text-slate-900/.test(attr)) assert.ok(attr.includes('dark:text-slate-100'), `text-slate-900 needs its dark partner: ${attr}`)
      if (/(?<![:\w-])border-slate-200/.test(attr)) assert.ok(attr.includes('dark:border-slate-700'), `border-slate-200 needs its dark partner: ${attr}`)
    }
    for (const [button] of html.matchAll(/<button\b[^>]*>/g)) assert.match(button, /class="[^"]*\brounded-/, `every button carries a rounded-* class: ${button}`)
    for (const [button] of html.matchAll(/<button\b[^>]*data-hm-(?:save|add|remove)[^>]*>/g)) assert.match(button, /min-h-11/, 'buttons are at least 44px')
    const claims = visible(html).split(DONE_DISCLAIMER).join('')
    assert.doesNotMatch(claims, /\b(live|connected|approved|deployed|released|merged)\b/i, `${task.id}: no positive claim`)
    assert.doesNotMatch(claims, /\b(is|was|are|been) (approved|deployed|released|merged|live|connected)\b/i)
  }
})

test('CardDetail: the component renders without a fixture, tasks list or handlers (an unknown card never claims evidence)', async () => {
  const lone = card('t-lone', { title: 'Lone card', type: 'story', code: '' })
  const { CardDetail } = await mount()
  const html = renderToStaticMarkup(h(CardDetail, { task: lone, tasks: [lone], state: {} }))
  assert.match(html, /data-hm-detail-section="advanced"/)
  assert.match(visible(html), /Independent review: not recorded/)
  assert.match(visible(html), /No save handler is attached/)
  assert.match(visible(html), /Disabled: No action handler is attached|Disabled: /)
  assert.doesNotMatch(visible(html), /synthetic fixture/, 'no fixture, no fixture label')
})

test('a DISABLED action looks disabled (the tour showed Save buttons on a cancelled card that looked clickable): both the detail and the project tabs carry disabled: variants with dark partners', async () => {
  const { readFileSync } = await import('node:fs')
  for (const [file, names] of [['card-detail.js', ['BUTTON']], ['project-style.js', ['BTN', 'BTN_QUIET']]]) {
    const source = readFileSync(new URL(`../web/src/studio/hm/${file}`, import.meta.url), 'utf8')
    for (const name of names) {
      const line = source.split('\n').find(row => new RegExp(`^(export )?const ${name} = `).test(row))
      assert.ok(line !== undefined, `${file} ${name}`)
      for (const token of ['disabled:cursor-not-allowed', 'disabled:bg-slate-100', 'dark:disabled:bg-slate-800', 'disabled:text-slate-600']) assert.ok(line.includes(token), `${file} ${name} has ${token}`)
    }
  }
})
