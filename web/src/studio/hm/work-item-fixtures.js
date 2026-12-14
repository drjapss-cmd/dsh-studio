/* Synthetic HeyMogul fixtures for the parts of a work item that DSH has no record for: agent pools and claims, Inbox decisions, the planning thread, run
   narratives. They are keyed by the CANONICAL card id and joined to the REAL DSH cards (src/host/demo-fixture.js creates `proj-runtime`, `epic-slice-1`,
   `task-14` ... as ordinary cards), so nothing here is a second store of work: a card's state, hierarchy, dependencies, links, blocks, artifacts, head commit and
   cancellation all come from DSH. Whatever comes from THIS file is labelled "synthetic fixture" wherever it is shown.

   Pure data and tiny pure helpers; no React, no window. Everything is synthetic and non-PHI. */

import { IDS } from './fixtures.js'

/** Full values behind the visually abbreviated hashes of the spec (spec §7: sha256:4db8…c21e). The UI may abbreviate; copy always yields the full value. */
export const HASHES = Object.freeze({
  qaVerdict: '4db8a324c318e5fa8b69e46275b46b540b9efd05e6a8cc3c87814716994ec21e',
  plan: '9f2cea5dd0cf5ca64e409a9150a1edd4d00af65748c33169d24021640ad6a104',
  planPrevious: '0b7119cb57a71100c9b66421d88fedc3137420bac1510ece45a3b20b96c25e3d',
})

/** Project metadata that DSH projects do not carry: template (decides the vocabulary), linked apps, owner label. Keyed by the DSH project id. */
export const PROJECT_META = Object.freeze({
  'proj-runtime': Object.freeze({ template: 'software_delivery', apps: Object.freeze(['Hey Mogul Command Center']), owner: 'PM Coordinator', status: 'active', location: 'loc-qa-sandbox', pinned: true }),
  'proj-q4-credentialing': Object.freeze({ template: 'business_operations', apps: Object.freeze(['Mogul Credentialing']), owner: 'Credentialing lead', status: 'active', location: 'loc-qa-sandbox', pinned: false }),
  'proj-community-education': Object.freeze({ template: 'marketing_campaign', apps: Object.freeze(['Mogul Marketing']), owner: 'Marketing lead', status: 'active', location: 'loc-qa-sandbox', pinned: false }),
})

/** The vocabulary of each template over the SAME canonical kinds (spec §8.1 / P34): label shown for a kind, by template. The kind itself never changes. */
export const TEMPLATE_VOCABULARY = Object.freeze({
  software_delivery: Object.freeze({ label: 'Software delivery', epic: 'Epic', feature: 'Feature', story: 'Story', task: 'Task', bug: 'Bug', spike: 'Spike', hierarchy: 'Epic → Story → Task' }),
  business_operations: Object.freeze({ label: 'Business operations', epic: 'Initiative', feature: 'Workstream', story: 'Work package', task: 'Task', bug: 'Issue', spike: 'Investigation', hierarchy: 'Workstream → Task' }),
  marketing_campaign: Object.freeze({ label: 'Marketing campaign', epic: 'Phase', feature: 'Phase', story: 'Deliverable', task: 'Task', bug: 'Issue', spike: 'Investigation', hierarchy: 'Phase → Deliverable → Task' }),
})
export const vocabularyFor = template => TEMPLATE_VOCABULARY[template] ?? TEMPLATE_VOCABULARY.software_delivery

/** The versioned plan artifact of proj-runtime (P35 header): one plan, no second plan store. */
export const PLAN_FIXTURE = Object.freeze({
  id: 'runtime-plan-v3.md', title: 'Runtime plan', revision: 3, supersedes: 2, author: 'PM Coordinator', hash: HASHES.plan, previousHash: HASHES.planPrevious,
  planningThread: Object.freeze({ id: 'thread-runtime-planning', name: 'Runtime planning', surface: 'chat' }),
})

/** Per-card fixture facts, keyed by the canonical card id. */
export const WORK_ITEM_FIXTURES = Object.freeze({
  'task-14': Object.freeze({
    assignment: Object.freeze({
      mode: 'pool', pool: IDS.pool, selected: 'builder-two@2',
      candidates: Object.freeze([
        Object.freeze({ id: 'builder-one@3', state: 'busy', detail: '1/1 busy: a direct assignment would wait' }),
        Object.freeze({ id: 'builder-two@2', state: 'selected', detail: '1/2 eligible: selected from the pool' }),
        Object.freeze({ id: 'builder-three@1', state: 'paused', detail: 'paused: not eligible' }),
      ]),
    }),
    claim: Object.freeze({ runId: IDS.run, note: 'A duplicate assignment returns the existing fenced claim for run-1042; no second claim is created.', fenced: true }),
    expectedArtifacts: Object.freeze([
      Object.freeze({ name: 'contract.json', schema: 'handoff-contract@1', state: 'delivered' }),
      Object.freeze({ name: 'test-report.json', schema: 'test-report@1', state: 'delivered', boundTo: `sha256:${HASHES.qaVerdict}` }),
      Object.freeze({ name: 'exact commit', schema: '40-hex SHA', state: 'recorded' }),
    ]),
    qa: Object.freeze({ verdict: 'PASS', boundTo: `sha256:${HASHES.qaVerdict}`, note: 'The QA verdict is bound to this exact hash; it does not stand in for the independent review.' }),
    review: Object.freeze({ required: 'Independent review (a different agent and model family, provider memory proven off)', state: 'outstanding', note: 'No provider receipt exists in this prototype, so a real review would be refused (memory_unverified). Nothing here claims otherwise.' }),
    returnHandoff: Object.freeze({ target: 'Runtime handoff review', thread: 't-runtime-handoff', note: 'Returns to the PM Coordinator thread with the three expected artifacts.' }),
    decision: Object.freeze({ id: 'ai-handoff-1042', surface: 'inbox', label: 'Handoff return: Implement return-handoff contract' }),
  }),
  'task-15': Object.freeze({
    assignment: Object.freeze({ mode: 'direct', agent: 'PM Coordinator' }),
    needsYou: Object.freeze({ id: 'q-9', inboxItem: 'ai-handoff-1042', question: 'Which return target applies to a rejected handoff?', state: 'needs_you' }),
    flag: 'An unaddressed "done" chat message about this card is flagged: it is not completion. Only the recorded evidence and the Needs You decision are.',
  }),
  'task-16': Object.freeze({
    assignment: Object.freeze({ mode: 'pool', pool: IDS.pool, selected: '', candidates: Object.freeze([]) }),
    waiting: 'Waits for task-14 through a blocking dependency. It cannot be started until task-14 is Done.',
  }),
})
export const workItemFixture = id => WORK_ITEM_FIXTURES[String(id ?? '')] ?? null

/** Run narratives (Runs & Handoffs). A run is a runtime record, never a card: it is correlated to cards by id. */
export const RUN_FIXTURES = Object.freeze([
  Object.freeze({ id: IDS.run, cardId: 'task-14', title: 'Runtime design review / Slice 1 correlation', state: 'in_review', pool: IDS.pool, agent: 'builder-two@2', threadId: 't-runtime-handoff', processSurface: 'processes' }),
])

/** Decisions that need a person. Counts toward the Inbox badge only through src fixtures.INBOX_FIXTURE; these are the project-scoped links. */
export const DECISION_FIXTURES = Object.freeze([
  Object.freeze({ id: 'q-9', cardId: 'task-15', title: 'Which return target applies to a rejected handoff?', state: 'needs_you', inboxItem: 'ai-handoff-1042' }),
  Object.freeze({ id: 'ai-req-7', cardId: null, title: 'Review request v7 before TEST evaluation', state: 'needs_you', inboxItem: 'ai-req-7' }),
])

/* ── project-level Preview states (development-only selector; local fixture state only, never an external effect) ─────────────────────────────────────────── */
export const PREVIEW_STATES = Object.freeze([
  Object.freeze({ id: 'populated', label: 'Populated', note: 'The synthetic fixture exactly as seeded.' }),
  Object.freeze({ id: 'loading', label: 'Loading', note: 'The first read is in flight: nothing is claimed yet.' }),
  Object.freeze({ id: 'empty_backlog', label: 'Empty backlog', note: 'A project with no work items yet.' }),
  Object.freeze({ id: 'dependency_blocked', label: 'Dependency blocked', note: 'task-16 waits for task-14.' }),
  Object.freeze({ id: 'waiting_capacity', label: 'Waiting for capacity', note: 'The pool has no eligible builder right now (builder-one busy, builder-three paused).' }),
  Object.freeze({ id: 'in_review', label: 'In review', note: 'task-14 is built and waits for its independent review.' }),
  Object.freeze({ id: 'evidence_missing', label: 'Evidence missing', note: 'A card claims to be built but the exact head commit or the definition of done is not recorded.' }),
  Object.freeze({ id: 'late_completion', label: 'Late completion', note: 'A "done" message arrived without evidence: it is flagged, not accepted.' }),
  Object.freeze({ id: 'stale_plan', label: 'Stale plan', note: 'Plan revision 2 is still shown; revision 3 supersedes it.' }),
  Object.freeze({ id: 'error', label: 'Error', note: 'The project read failed. This is an error, not zero work items.' }),
  Object.freeze({ id: 'denied', label: 'Denied', note: 'You may not read this project. The details stay hidden; this is not zero work items.' }),
])
export const PREVIEW_STATE_IDS = Object.freeze(PREVIEW_STATES.map(entry => entry.id))
