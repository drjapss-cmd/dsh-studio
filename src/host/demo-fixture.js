// HeyMogul demonstration fixture (P03): the shared synthetic continuity of the parity spec §7, created as REAL DSH cards through the one card door.
//
// There is no second project, plan, backlog or evidence store: `proj-runtime` is a DSH project, `epic-slice-1` ... `task-15` are DSH cards (they keep the
// canonical HeyMogul ids), and the hierarchy, dependencies, links, blocks and the cancellation are the P02 contract at work. Things that DSH has no
// record for (agent pools, Inbox decisions, the planning thread, run narratives) live as labelled fixtures in the web layer (web/src/studio/hm/fixtures.js),
// joined to these cards by id.
//
// SYNTHETIC and non-PHI. Seeding is explicit (an admin route), idempotent, writes only inside the isolated store, and never calls a provider, scheduler,
// GitHub, Jenkins, OAuth, database or external message. It is a trusted in-process action: control-plane-owned fields (head commit, definition of done,
// the prior run) are set here, once, to describe the synthetic run; no event or move can fake them afterwards.

import { createHash } from 'node:crypto'

/** A deterministic 40-hex commit for a fixture (never a real commit). */
export const fixtureSha = seed => createHash('sha1').update(`heymogul-demo:${seed}`).digest('hex')

export const DEMO_PROJECTS = Object.freeze([
  Object.freeze({ id: 'proj-runtime', key: 'RUN', name: 'HeyMogul Agent Runtime', lead: 'PM Coordinator', description: 'software_delivery · synthetic fixture · linked app: Hey Mogul Command Center', status: 'active', template_id: 'software_delivery', template_version: 1 }),
  Object.freeze({ id: 'proj-q4-credentialing', key: 'CRED', name: 'Q4 Provider Credentialing', lead: 'Credentialing lead', description: 'business_operations · synthetic fixture · linked app: Mogul Credentialing', status: 'active', template_id: 'business_operations', template_version: 1 }),
  Object.freeze({ id: 'proj-community-education', key: 'EDU', name: 'Spring Community Education', lead: 'Marketing lead', description: 'marketing_campaign · synthetic fixture · non-PHI content', status: 'active', template_id: 'marketing_campaign', template_version: 1 }),
])

const SLICES = Object.freeze([
  ['epic-slice-1', 'Slice 1: typed handoffs and the return contract'],
  ['epic-slice-2', 'Slice 2: claims, fencing and duplicate suppression'],
  ['epic-slice-3', 'Slice 3: independent review (cross-family, memory off)'],
  ['epic-slice-4', 'Slice 4: exact-commit evidence'],
  ['epic-slice-5', 'Slice 5: TEST release gate'],
  ['epic-slice-6', 'Slice 6: Needs You decisions'],
  ['epic-slice-7', 'Slice 7: process runs (frozen until Slices 1-3 and 6 ship)'],
  ['epic-slice-8', 'Slice 8: schedule triggers'],
  ['epic-slice-9', 'Slice 9: recovery and reconciliation'],
])

const brief = (goal, criteria, never = 'Treat Board Done as release approval') => ({
  card_goal: goal,
  acceptance_criteria: criteria,
  boundaries: { always: 'Keep full IDs and exact commit SHAs; explain every refusal', ask: 'Anything that changes a return target', never },
})

/** The card ids this fixture owns (used to tag only them, also on a resumed run). */
export const DEMO_IDS = { has: id => demoCardInputs().some(input => input.fixtureId === id) }

/** The ordered card inputs. `fixtureId` is honoured ONLY by the in-process creator (options.fixtureIds); it is never read from an HTTP body. */
export function demoCardInputs() {
  const rt = { project: 'proj-runtime', domain: 'Software' }
  const inputs = []
  for (const [id, title] of SLICES) {
    inputs.push({ fixtureId: id, title, type: 'epic', ...rt, status: id === 'epic-slice-1' ? 'dev' : 'clarify', requirement: `Synthetic ${title}.`, v8: brief(title, ['The slice exit criteria are written and agreed'], 'Add a second plan or backlog store') })
  }
  inputs.push(
    { fixtureId: 'story-typed-handoffs', title: 'Typed handoffs with a return contract', type: 'story', parent: 'epic-slice-1', ...rt, status: 'dev', requirement: 'A handoff names its target, its expected artifacts and the return target.', v8: brief('A handoff carries a typed target and a typed return', ['Every handoff names a target and a return target', 'A chat message alone never satisfies a handoff']) },
    { fixtureId: 'task-12', title: 'Draft the contract.json schema', type: 'task', parent: 'story-typed-handoffs', ...rt, status: 'done', requirement: 'Schema for the return-handoff contract.', v8: brief('contract.json has a reviewed schema', ['Schema is versioned', 'Examples validate']) },
    { fixtureId: 'task-14', title: 'Implement return-handoff contract', type: 'task', parent: 'story-typed-handoffs', ...rt, status: 'review', priority: 'urgent', owner: 'software-builders (pool)', requirement: 'Implement the return-handoff contract so a handoff returns to its named target with its artifacts and exact commit.', v8: brief('A handoff returns to its named target with contract.json, test-report.json and the exact commit', ['contract.json validates against the schema', 'test-report.json is bound to the exact commit', 'One independent review is recorded for the exact head']), artifacts: [{ kind: 'doc', title: 'contract.json', status: 'delivered' }, { kind: 'report', title: 'test-report.json', status: 'delivered' }] },
    { fixtureId: 'task-15', title: 'Remediate review finding', type: 'task', parent: 'story-typed-handoffs', ...rt, status: 'dev', owner: 'PM Coordinator', requirement: 'Fix the finding raised on the return-handoff contract once the return target for a rejected handoff is decided.', v8: brief('The review finding is remediated', ['The finding is closed on the exact head commit', 'The decision in q-9 is recorded']), links: [{ kind: 'discovered_from', target: 'task-14' }] },
    { fixtureId: 'task-16', title: 'Wire the return handoff into the Chat thread', type: 'task', parent: 'story-typed-handoffs', ...rt, status: 'dev_ready', owner: 'software-builders (pool)', dependsOn: ['task-14'], requirement: 'Show the returned handoff in the group thread. Waits for task-14.', v8: brief('The returned handoff appears in the group thread', ['The thread shows the return target and artifacts']) },
    { fixtureId: 'task-11', title: 'Free-text handoff target (superseded)', type: 'task', parent: 'story-typed-handoffs', ...rt, status: 'dev', requirement: 'Superseded by the typed target. Cancelled, not done.', v8: brief('Free-text handoff targets', ['(superseded)']) },
    // a non-software and a marketing project: they use their own vocabulary (Workstream / Task, Deliverable) over the SAME canonical kinds
    { fixtureId: 'ws-credentialing-intake', title: 'Workstream: provider intake', type: 'feature', project: 'proj-q4-credentialing', domain: 'Software', status: 'dev', requirement: 'Synthetic business workstream.', v8: brief('Provider intake is tracked end to end', ['Every intake has an owner']) },
    { fixtureId: 'ws-credentialing-verification', title: 'Workstream: primary-source verification', type: 'feature', project: 'proj-q4-credentialing', domain: 'Software', status: 'clarify', requirement: 'Synthetic business workstream.', v8: brief('Verification steps are scheduled', ['Every verification has a due date']) },
    { fixtureId: 'ws-credentialing-reporting', title: 'Workstream: committee reporting', type: 'feature', project: 'proj-q4-credentialing', domain: 'Software', status: 'clarify', requirement: 'Synthetic business workstream.', v8: brief('Committee reports are drafted', ['A report template exists']) },
    { fixtureId: 'task-cred-1', title: 'Collect missing intake documents', type: 'task', parent: 'ws-credentialing-intake', project: 'proj-q4-credentialing', domain: 'Software', status: 'dev', requirement: 'Synthetic business task.', v8: brief('Missing documents are collected', ['A checklist of missing documents exists']) },
    ...['Event flyer', 'Newsletter feature', 'Class schedule page', 'Volunteer sign-up form'].map((title, index) => (
      { fixtureId: `deliverable-edu-${index + 1}`, title: `Deliverable: ${title}`, type: 'story', project: 'proj-community-education', domain: 'Marketing', status: index === 0 ? 'review' : 'clarify', requirement: 'Synthetic non-PHI marketing deliverable.', v8: brief(`${title} is published to the synthetic channel`, ['Copy is reviewed']) })),
  )
  return inputs
}

/** The state-only facts of the synthetic run (control-plane fields). */
const RUN_FACTS = Object.freeze({
  'task-14': { head_commit_sha: fixtureSha('task-14@candidate'), dod_gate: { status: 'Passed', ref: 'test-report.json' }, evidence_ref: 'run-1042 · contract.json · test-report.json', prior_run_ids: ['run-1042'], current_job_id: 'JOB-CODE-REVIEW', run_state: 'Idle' },
})

const BLOCKED = Object.freeze({
  'task-15': 'Blocked by question q-9: which return target applies to a rejected handoff? It needs a decision from you (Inbox: Needs You). Nothing is waiting on a model.',
})

/**
 * Create the HeyMogul demo fixture. Idempotent: returns { seeded: false } when it is already there.
 * @param store
 * @param deps { createTasks, applyConfig, upsertById, submitEvent, now }
 */
export async function seedHeyMogulDemo(store, { createTasks, applyConfig, upsertById, submitEvent, now = Date.now }) {
  const snapshot = store.snapshot()
  const present = snapshot.tasks.some(task => task.id === 'epic-slice-1')
  // COMPLETE = the last step ran (task-11 is cancelled). Cards present but not complete means an earlier run was interrupted: finish it, never leave a half fixture.
  const complete = snapshot.tasks.some(task => task.id === 'task-11' && task.v8?.cancelled)
  /* A fixture seeded before project records carried their template reference gets just that reference added (nothing else about the project changes), so its Board moves are judged by the template it shows. */
  const missingRef = DEMO_PROJECTS.filter(project => (snapshot.config.projects ?? []).some(entry => entry.id === project.id && entry.template_id === undefined))
  if (missingRef.length > 0) await applyConfig(store, { projects: missingRef.reduce((list, project) => upsertById(list, { id: project.id, template_id: project.template_id, template_version: project.template_version }), snapshot.config.projects ?? []) })
  if (present && complete) return { seeded: false, reason: 'The HeyMogul demo fixture is already present.', projects: DEMO_PROJECTS.map(project => project.id) }
  let created = []
  if (!present) {
    const projects = DEMO_PROJECTS.reduce((list, project) => upsertById(list, { ...project, iterations: [] }), snapshot.config.projects ?? [])
    await applyConfig(store, { projects })
    const outcome = await createTasks(store, demoCardInputs(), { fixtureIds: true })
    if (outcome.ok !== true) {
      return { seeded: false, refused: outcome.refused, reason: `The fixture was refused as a whole (${outcome.refused.map(item => `${item.title}: ${item.message}`).join(' | ')}). Nothing was created.` }
    }
    created = outcome.created
  }
  const at = now()
  // Every step below is idempotent (set only what is not already set), so a retry after an interruption converges on the same fixture.
  await store.mutate(state => {
    for (const [id, facts] of Object.entries(RUN_FACTS)) {
      const task = state.tasks.find(entry => entry.id === id)
      if (task !== undefined && !task.v8.head_commit_sha) Object.assign(task.v8, { ...facts, dod_gate: { ...facts.dod_gate } })
    }
    for (const [id, reason] of Object.entries(BLOCKED)) {
      const task = state.tasks.find(entry => entry.id === id)
      if (task === undefined || task.blocked) continue
      task.blocked = { at, by: 'System', reason, until: 'human-decision' }
      task.blockedReason = reason
    }
    for (const task of state.tasks) if (DEMO_IDS.has(task.id) && task.tags?.includes?.('synthetic') !== true) task.tags = [...(task.tags ?? []), 'synthetic']
  })
  // Cancellation goes through the real event (it keeps the card, records who and why, and never moves again). Last, so its presence marks the fixture complete.
  await submitEvent(store, { name: 'card.cancelled', source: 'control-plane', actor: 'Demo fixture', payload: { card_id: 'task-11', reason: 'Superseded by the typed handoff target (task-14). Cancelled, not done.' } })
  return { seeded: true, resumed: present, projects: DEMO_PROJECTS.map(project => project.id), created: created.length }
}
