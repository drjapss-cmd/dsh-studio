/* SYNTHETIC fixture data for the Command destination (the website's Inbox: route /w/:ws/l/:loc/inbox). Nothing here is a DSH record.

   Ported from the HeyMogul website (workspace-shell/mock/data.ts `sampleFor().workItems`): the same item shape (id / type / title / source / status / summary / at / area),
   the same sentences for the sample task. The two items that NEED a person are not typed in a second time: they are DERIVED from the shell's own Inbox fixture
   (fixtures.js INBOX_FIXTURE, the `decision` rows) so the rail's Command badge and this page's "Needs You (n)" are the same number by construction, and the ids
   (`ai-req-7`, `ai-handoff-1042`) are the ones the project Decisions tab and the card detail already link to.

   The website builds the same sample for every workspace/location it shows, with the scope inside each id. Here the ids are stable and the scope is a field, so the
   decision key (`workspaceId:locationId:id`) still separates one scope from another. Pure data and pure helpers: no React, no window, no clock. Everything is
   synthetic and non-PHI (the people are fictional, as on the website). */

import { CHAT_FIXTURE, IDS, INBOX_FIXTURE } from './fixtures.js'

export const inboxFixtureLabel = 'synthetic fixture'

/** One honest sentence for the page: where these rows come from and what a decision on them does (nothing outside this browser). */
export const inboxFixtureNote = 'These items are a synthetic fixture, not DSH records. A decision is kept in this browser only; DSH is not changed.'

const agentName = version => CHAT_FIXTURE.find(thread => thread.agentVersion === version)?.name ?? version
const frozen = items => Object.freeze(items.map(item => Object.freeze(item.fields === undefined ? item : { ...item, fields: Object.freeze(item.fields.map(field => Object.freeze({ ...field }))) })))

/** What the person acted on, written to the audit when the item is approved (the website records the GenUI card's field values the same way). */
const decisionFields = row => [{ label: 'Risk', value: row.risk }, { label: 'Run', value: row.runId }, { label: 'Card', value: row.workItemId }]

const AREAS = Object.freeze({ 'ai-req-7': 'Request review', 'ai-handoff-1042': 'Runtime handoff' })
const SUMMARIES = Object.freeze({
  'ai-req-7': 'Request v7 is ready for an independent look before it goes to TEST evaluation. Risk R3: it needs a person, not another agent.',
  'ai-handoff-1042': 'The return handoff for the contract card came back with its evidence. Decide whether it returns to the named target.',
})

const decisionRows = INBOX_FIXTURE.filter(row => row.kind === 'decision')

/** The website's Inbox rows for ONE scope. A fresh frozen array of frozen items on each call. */
export function inboxFixtureItems(workspaceId, locationId) {
  const base = { workspaceId, locationId }
  const decisions = decisionRows.map(row => ({
    id: row.id, ...base, type: row.id === 'ai-handoff-1042' ? 'handoff' : 'approval', status: 'needs_you', projectId: row.projectId,
    ...(row.id === 'ai-handoff-1042' ? { executionId: row.runId } : {}),
    title: row.title, source: agentName(row.source), summary: SUMMARIES[row.id] ?? '', at: `${row.ageMinutes}m ago`, area: AREAS[row.id] ?? '', fields: decisionFields(row),
  }))
  return frozen([
    ...decisions,
    // verbatim from the website sample: a finished task, already done, so All Inbox has an item that is not waiting for anyone
    { id: 'w-3', ...base, type: 'task', status: 'done', title: 'Update the front-desk checklist', source: 'Avery Quinn', summary: 'Added the new walk-in steps and sent the copy to the team.', at: 'Yesterday', area: 'Front Office' },
  ])
}

/** The ids the fixture carries, for cross-links and tests. */
export const inboxFixtureIds = Object.freeze([...decisionRows.map(row => row.id), 'w-3'])

/** The run this fixture's handoff item belongs to (a run is a runtime record the shell never touches here). */
export const inboxFixtureRunId = IDS.run
