/* Shared synthetic continuity for the HeyMogul shell: the identities and the Inbox / Chat fixtures that rail badges are DERIVED from.

   Badge counts are never typed in by hand anywhere: `railBadges()` counts these arrays, so when P03/P04 change a fixture the badge follows.
   Identities come from the parity spec §7 so every screen tells one story. All data is synthetic and non-PHI. */

export const IDS = Object.freeze({
  project: 'proj-runtime',
  epic: 'epic-slice-1',
  story: 'story-typed-handoffs',
  task: 'task-14',
  reworkTask: 'task-15',
  run: 'run-1042',
  chief: 'chief@5',
  credentialing: 'cred-agent@3',
  pool: 'software-builders',
  builders: Object.freeze(['builder-one@3', 'builder-two@2', 'builder-three@1']),
  request: 'req-7',
  requestVersion: 7,
  redactor: 'redactor@2',
})

export const PROJECT_FIXTURES = Object.freeze([
  Object.freeze({ id: IDS.project, name: 'HeyMogul Agent Runtime', template: 'software_delivery', rootType: 'pm_project' }),
])

/** Inbox fixture. `kind` decides which tab and count it belongs to:
 *  decision = Needs You (counts toward the badge); activity and task NEVER increment the decision count (spec §11.3). */
export const INBOX_FIXTURE = Object.freeze([
  Object.freeze({ id: 'ai-req-7', kind: 'decision', state: 'needs_you', risk: 'R3', title: 'Review request v7 before TEST evaluation', source: IDS.chief, projectId: IDS.project, workItemId: IDS.task, runId: IDS.run, ageMinutes: 18 }),
  Object.freeze({ id: 'ai-handoff-1042', kind: 'decision', state: 'needs_you', risk: 'R2', title: 'Handoff return: Implement return-handoff contract', source: IDS.credentialing, projectId: IDS.project, workItemId: IDS.task, runId: IDS.run, ageMinutes: 42 }),
  Object.freeze({ id: 'ai-activity-1', kind: 'activity', state: 'info', risk: 'R0', title: 'Builder Two claimed task-14 (software-builders pool)', source: IDS.pool, projectId: IDS.project, workItemId: IDS.task, runId: IDS.run, ageMinutes: 55 }),
  Object.freeze({ id: 'ai-task-1', kind: 'task', state: 'open', risk: 'R0', title: 'Standalone task: confirm Slice 1 exit criteria wording', source: 'user-dj', projectId: '', workItemId: '', runId: '', ageMinutes: 120 }),
])

/** Chat fixture: direct threads carry unread counts; the group handoff thread and the pinned project do not add to the DM badge. */
export const CHAT_FIXTURE = Object.freeze([
  Object.freeze({ id: 'chief', kind: 'direct', name: 'Chief of Staff', agentVersion: IDS.chief, unread: 2 }),
  Object.freeze({ id: 'cred-agent', kind: 'direct', name: 'Credentialing Agent', agentVersion: IDS.credentialing, unread: 1 }),
  Object.freeze({ id: 't-runtime-handoff', kind: 'group', name: 'Runtime handoff review', runId: IDS.run, unread: 0 }),
  Object.freeze({ id: IDS.project, kind: 'project', name: 'HeyMogul Agent Runtime', unread: 0 }),
])

export const NEEDS_YOU_STATES = Object.freeze(['needs_you'])

/** Count of Inbox decisions that need a person. Activity and standalone tasks are excluded on purpose. */
export function needsYouCount(inbox = INBOX_FIXTURE) {
  return inbox.filter(item => item.kind === 'decision' && NEEDS_YOU_STATES.includes(item.state)).length
}

/** Total unread across DIRECT threads (the prototype's `totalDmUnreads`). */
export function chatUnreadCount(chat = CHAT_FIXTURE) {
  return chat.filter(thread => thread.kind === 'direct').reduce((sum, thread) => sum + Math.max(0, Number(thread.unread) || 0), 0)
}

/** Rail badge counts keyed by rail item id, derived from the fixtures. */
export function railBadges({ inbox = INBOX_FIXTURE, chat = CHAT_FIXTURE } = {}) {
  return { inbox: needsYouCount(inbox), chat: chatUnreadCount(chat) }
}
