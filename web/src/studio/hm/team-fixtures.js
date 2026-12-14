/* The Team destination's SYNTHETIC fixture roster: the HeyMogul website's sample scope (rollup-switcher `mock/data.ts`, branch feat/team-dm-panel: three
   people, two agents, four departments, two playbooks and the chat threads the pinned list reads), with the scope tag removed from the ids.

   Nothing here is a DSH agent, a DSH user or a real person: the names are the website's invented ones, the playbooks are examples, and the page that shows
   them says so (panel-team.js). The thread ids `chief`, `cred-agent`, `t-dm-avery` and `t-dm-rowan` are the right workbench's own sample threads
   (workbench-sample.js), so one id names one conversation: a person with no thread here (Sage Whitfield, as on the website's Billing row) has no one-on-one
   to open, and the page says that instead of pretending.

   Pure data, no React, no I/O. Every export is prefixed `team`. */

export const TEAM_FIXTURE_LABEL = 'synthetic fixture'
export const TEAM_FIXTURE_NOTICE = 'The roster, departments and playbooks on this page are synthetic fixture data in this build: they are not real DSH agents or people. Autonomy, Browser and Library changes are kept in this tab only and gate nothing.'
export const TEAM_FIXTURE_NO_CREATE = 'Adding departments, people, agents or playbooks needs a team backend this build does not have, so those controls are not offered.'

const deepFreeze = value => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) deepFreeze(value[key])
  }
  return value
}

/** A fresh, frozen copy of the fixture (so no caller can edit what another one sees). */
export function teamFixtureData() {
  return deepFreeze({
    members: [
      { id: 'm-1', department: 'Front Office', name: 'Avery Quinn', role: 'Practice Manager', presence: 'online' },
      { id: 'm-2', department: 'Clinical', name: 'Rowan Ellis', role: 'Lead Clinician', presence: 'busy' },
      { id: 'm-3', department: 'Billing', name: 'Sage Whitfield', role: 'Billing Specialist', presence: 'away' },
    ],
    agents: [
      { id: 'a-1', department: 'Operations', name: 'Chief of Staff', role: 'Coordinates work', autonomy: 'ask_approval', status: 'online' },
      { id: 'a-2', department: 'Credentialing', name: 'Credentialing Agent', role: 'Tracks licenses', autonomy: 'ask_approval', status: 'working' },
    ],
    departments: [
      { id: 'dept-front', name: 'Front Office', humanIds: ['m-1'], agentIds: [] },
      { id: 'dept-clinical', name: 'Clinical', humanIds: ['m-2'], agentIds: ['a-2'] },
      { id: 'dept-ops', name: 'Operations', humanIds: [], agentIds: ['a-1'] },
      { id: 'dept-billing', name: 'Billing', humanIds: ['m-3'], agentIds: [] },
    ],
    playbooks: [
      { id: 'pb-1', name: 'License expiry sweep', instructions: 'Check every license 60 days before expiry and open a Work item for each.', agentIds: ['a-2'] },
      { id: 'pb-2', name: 'Intake handoff', instructions: 'Hand each new intake to the front desk and record the handoff in Work.', agentIds: ['a-1'] },
    ],
    threads: [
      { id: 'chief', type: 'chief', title: 'Chief of Staff' },
      { id: 't-dm-avery', type: 'dm_human', title: 'Avery Quinn' },
      { id: 't-dm-rowan', type: 'dm_human', title: 'Rowan Ellis' },
      { id: 'cred-agent', type: 'dm_agent', title: 'Credentialing Agent' },
    ],
  })
}
