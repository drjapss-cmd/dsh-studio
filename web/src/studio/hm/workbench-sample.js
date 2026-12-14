/* SAMPLE data for the right workbench's Side chat and Inspector, mirroring the website's mock scope (rollup-switcher `mock/data`): the same people, agents,
   threads and message shapes, in the same words where the website's screenshot shows them. Nothing here is a real person, thread or file; the views label every
   use of it "Sample content, not connected". The thread ids `chief` and `cred-agent` are the Chat fixture's own (fixtures.js), so one id names one conversation. */

export const WORKBENCH_SAMPLE_LABEL = 'Sample content, not connected'

export const WORKBENCH_SAMPLE_MEMBERS = Object.freeze([
  Object.freeze({ id: 'm-avery', name: 'Avery Quinn', role: 'Practice Manager' }),
  Object.freeze({ id: 'm-rowan', name: 'Rowan Ellis', role: 'Lead Clinician' }),
])

export const WORKBENCH_SAMPLE_AGENTS = Object.freeze([
  Object.freeze({ id: 'chief', name: 'Chief of Staff', role: 'Coordinates work' }),
  Object.freeze({ id: 'cred-agent', name: 'Credentialing Agent', role: 'Tracks licenses' }),
])

/** type: dm_human | dm_agent | chief | group_hybrid (the website's badge vocabulary). */
export const WORKBENCH_SAMPLE_THREADS = Object.freeze([
  Object.freeze({ id: 't-dm-avery', type: 'dm_human', title: 'Avery Quinn', hasMention: false }),
  Object.freeze({ id: 't-dm-rowan', type: 'dm_human', title: 'Rowan Ellis', hasMention: false }),
  Object.freeze({ id: 'chief', type: 'chief', title: 'Chief of Staff', hasMention: true }),
  Object.freeze({ id: 'cred-agent', type: 'dm_agent', title: 'Credentialing Agent', hasMention: false }),
])

const message = (id, threadId, senderId, senderType, body, createdAt, seenBy = []) => Object.freeze({ id, threadId, senderId, senderType, body, createdAt, seenBy: Object.freeze(seenBy) })

export const WORKBENCH_SAMPLE_MESSAGES = Object.freeze([
  message('s-1', 't-dm-avery', 'm-avery', 'human', 'Do you have five minutes before the huddle?', '07:55'),
  message('s-2', 't-dm-avery', 'me', 'human', 'I will be there.', '07:57', ['m-avery']),
  message('s-3', 't-dm-rowan', 'm-rowan', 'human', 'The two new charts are ready for your review.', '08:10'),
  message('s-4', 'chief', 'chief', 'agent', 'Good morning. Two items need you before Friday.', '07:30'),
  message('s-5', 'chief', 'me', 'human', 'Thanks, show me the first one.', '07:32', ['chief']),
  message('s-6', 'cred-agent', 'cred-agent', 'agent', 'Three provider licenses expire this month.', '07:40'),
])

/** What the Inspector's Files sub-panel lists (the website's `data.knowledge`: title + category). */
export const WORKBENCH_SAMPLE_FILES = Object.freeze([
  Object.freeze({ id: 'k-1', title: 'Credentialing checklist', category: 'Policy' }),
  Object.freeze({ id: 'k-2', title: 'Clinic opening procedure', category: 'SOP' }),
  Object.freeze({ id: 'k-3', title: 'Provider license tracker', category: 'Sheet' }),
])

/** The website's three suggestion chips above the composer. */
export const WORKBENCH_SAMPLE_SUGGESTIONS = Object.freeze(['Audit expiring licenses this month', 'Summarise today\'s clinic bottlenecks', 'What needs me before Friday?'])

export const workbenchSampleThread = id => WORKBENCH_SAMPLE_THREADS.find(thread => thread.id === id)
