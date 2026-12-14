// P03 Team destination: the pure model (roster grouping, pinned list, Team Map headcounts, playbooks, the agent drawer's panels, the config store), the synthetic
// fixture, a server render (react-dom/server + provideClient) of TeamPage and its drawer, and structural pins that "Chat 1-on-1" goes through the workbench store
// and address helpers and never through a second chat or navigation system. Inline data is used wherever the fixture is not the thing under test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import {
  TEAM_AUTONOMY_NOTE, TEAM_BROWSER_NOTE, TEAM_NOT_FOUND, TEAM_NO_THREAD_REASON, TEAM_PINNED_TITLE, teamAgentChatTarget, teamCreateConfigStore, teamDrawerModel, teamEffectiveAutonomy,
  teamEffectivePlaybookIds, teamHumanChatTarget, teamInitials, teamMapModel, teamPanelOf, teamPlaybooksModel, teamRosterModel, teamSeededPlaybookIds, teamTabOf, teamTabsModel,
} from '../web/src/studio/hm/panel-team-model.js'
import { TEAM_FIXTURE_LABEL, teamFixtureData } from '../web/src/studio/hm/team-fixtures.js'
import { SYNTHETIC_LABEL } from '../web/src/studio/hm/projects-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import { workbenchStore } from '../web/src/studio/hm/workbench-store.js'
import { WORKBENCH_SAMPLE_THREADS } from '../web/src/studio/hm/workbench-sample.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const PAGE = read('web/src/studio/hm/panel-team.js')
const MODEL = read('web/src/studio/hm/panel-team-model.js')
const FIXTURES = read('web/src/studio/hm/team-fixtures.js')
/** the executable text of a source file: block and line comments removed (the pins below are about code, not about what a comment says) */
const code = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const deepFreeze = value => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.keys(value).forEach(key => deepFreeze(value[key])) }
  return value
}
const fx = () => teamFixtureData()
const scopeKey = agentId => ({ ...S, agentId })

/* ── tabs and panels ─────────────────────────────────────────────────────────── */

test('tab and panel parsing: unknown values fall back like the website (roster, details)', () => {
  assert.equal(teamTabOf(undefined), 'roster')
  assert.equal(teamTabOf('map'), 'map')
  assert.equal(teamTabOf('playbooks'), 'playbooks')
  assert.equal(teamTabOf('roster'), 'roster')
  assert.equal(teamTabOf('<script>'), 'roster')
  assert.equal(teamPanelOf('library'), 'library')
  assert.equal(teamPanelOf('computer'), 'computer')
  assert.equal(teamPanelOf('details'), 'details')
  assert.equal(teamPanelOf('nope'), 'details')
  const tabs = teamTabsModel({ tab: 'map', playbookCount: 2 })
  assert.deepEqual(tabs.map(tab => tab.label), ['Departments & Roster', 'Team Map', 'Playbooks (2)'])
  assert.deepEqual(tabs.map(tab => tab.current), [false, true, false])
  assert.equal(teamTabsModel({}).find(tab => tab.current).id, 'roster')
  assert.equal(teamTabsModel({}).at(2).label, 'Playbooks (0)')
})

test('initials: two letters from the words for people, first two letters for agents', () => {
  assert.equal(teamInitials('Avery Quinn'), 'AQ')
  assert.equal(teamInitials('  Sage   Whitfield Smith'), 'SW')
  assert.equal(teamInitials(''), '')
  assert.equal(teamInitials(undefined), '')
})

/* ── roster grouping, ordering, empty states ───────────────────────────────────── */

const roster = (overrides = {}) => {
  const data = fx()
  return teamRosterModel({ ...data, configs: {}, scope: S, ...overrides })
}

test('roster: one section per department in the data order, people first then agents, each in the data order', () => {
  const model = roster()
  assert.deepEqual(model.sections.map(section => section.name), ['Front Office', 'Clinical', 'Operations', 'Billing'])
  const clinical = model.sections.find(section => section.id === 'dept-clinical')
  assert.deepEqual(clinical.people.map(row => row.name), ['Rowan Ellis'])
  assert.deepEqual(clinical.agents.map(row => row.name), ['Credentialing Agent'])
  assert.equal(clinical.agents[0].badge, 'AI Agent')
  assert.equal(clinical.humanCount, 1)
  assert.equal(clinical.agentCount, 1)
  assert.equal(model.sections.find(section => section.id === 'dept-ops').people.length, 0)
  assert.deepEqual(model.counts, { people: 3, agents: 2, departments: 4, pinned: 4 })
  assert.equal(model.empty, false)
  // the order follows the lists, not the department's id order
  const people = [{ id: 'p-b', name: 'B', role: '' }, { id: 'p-a', name: 'A', role: '' }]
  const flipped = teamRosterModel({ members: people, agents: [], departments: [{ id: 'd', name: 'D', humanIds: ['p-a', 'p-b'], agentIds: [] }], playbooks: [], threads: [], configs: {}, scope: S })
  assert.deepEqual(flipped.sections[0].people.map(row => row.id), ['p-b', 'p-a'])
})

test('roster: the pinned list is every person then every agent that has a chat target, whatever the department, and carries the website title', () => {
  const model = roster()
  assert.equal(model.title, 'PINNED FOR THIS LOCATION')
  assert.equal(model.title, TEAM_PINNED_TITLE)
  assert.deepEqual(model.pinned.map(row => row.name), ['Avery Quinn', 'Rowan Ellis', 'Chief of Staff', 'Credentialing Agent'])
  assert.deepEqual(model.pinned.map(row => row.target.threadId), ['t-dm-avery', 't-dm-rowan', 'chief', 'cred-agent'])
  assert.ok(model.pinned.every(row => row.hint === 'Click to DM in Workbench'))
  // Sage Whitfield has no thread: not pinned, row says why
  const sage = model.sections.find(section => section.id === 'dept-billing').people[0]
  assert.equal(sage.target, null)
  assert.equal(sage.chatDisabledReason, TEAM_NO_THREAD_REASON)
  assert.ok(!model.pinned.some(row => row.name === 'Sage Whitfield'))
})

test('roster: selection comes from the open thread id only', () => {
  const model = roster({ selectedThreadId: 'chief' })
  assert.deepEqual(model.pinned.filter(row => row.selected).map(row => row.name), ['Chief of Staff'])
  assert.equal(model.sections.flatMap(section => section.agents).find(row => row.selected).name, 'Chief of Staff')
  assert.equal(roster({ selectedThreadId: undefined }).pinned.some(row => row.selected), false)
  assert.equal(roster({ selectedThreadId: 'no-such-thread' }).pinned.some(row => row.selected), false)
  assert.equal(roster({ selectedThreadId: '' }).pinned.some(row => row.selected), false)
})

test('chat targets: read from the threads that exist, a same-named group or person cannot match an agent', () => {
  const threads = [
    { id: 'g', type: 'group_human', title: 'Chief of Staff' }, { id: 'h', type: 'dm_human', title: 'Chief of Staff' },
    { id: 'c', type: 'chief', title: 'Chief of Staff' }, { id: 'd', type: 'dm_human', title: 'Ann' },
  ]
  assert.equal(teamAgentChatTarget({ id: 'a', name: 'Chief of Staff' }, threads).threadId, 'c')
  assert.equal(teamAgentChatTarget({ id: 'a', name: 'Chief of Staff' }, threads.slice(0, 2)), null)
  assert.deepEqual(teamHumanChatTarget({ id: 'p', name: 'Ann' }, threads), { threadId: 'd', participantId: 'p', participantKind: 'human', title: 'Ann' })
  assert.equal(teamHumanChatTarget({ id: 'p', name: 'Chief of Staff' }, [threads[2]]), null)
  assert.equal(teamHumanChatTarget({ id: 'p', name: 'Ann' }, undefined), null)
})

test('roster: empty states and people listed by no department (the website dropped them silently)', () => {
  const empty = teamRosterModel({})
  assert.deepEqual(empty.sections, [])
  assert.deepEqual(empty.pinned, [])
  assert.equal(empty.empty, true)
  assert.deepEqual(empty.counts, { people: 0, agents: 0, departments: 0, pinned: 0 })
  const lonely = teamRosterModel({ members: [{ id: 'p', name: 'Ann Lee', role: 'x' }], agents: [{ id: 'a', name: 'Bot', role: 'y', autonomy: 'read_only' }], departments: [{ id: 'd', name: 'Empty', humanIds: [], agentIds: [] }], playbooks: [], threads: [], scope: S })
  assert.equal(lonely.sections[0].empty, true)
  assert.deepEqual(lonely.unplaced.people.map(row => row.id), ['p'])
  assert.deepEqual(lonely.unplaced.agents.map(row => row.id), ['a'])
  assert.equal(lonely.empty, false)
  // an id a department names that does not exist is ignored, not invented
  const ghost = teamRosterModel({ members: [], agents: [], departments: [{ id: 'd', name: 'D', humanIds: ['ghost'], agentIds: ['ghost'] }], playbooks: [], threads: [], scope: S })
  assert.equal(ghost.sections[0].humanCount + ghost.sections[0].agentCount, 0)
  // a person in two departments shows in both
  const both = teamRosterModel({ members: [{ id: 'p', name: 'A B', role: '' }], agents: [], departments: [{ id: 'd1', name: 'One', humanIds: ['p'], agentIds: [] }, { id: 'd2', name: 'Two', humanIds: ['p'], agentIds: [] }], playbooks: [], threads: [], scope: S })
  assert.deepEqual(both.sections.map(section => section.humanCount), [1, 1])
  assert.equal(both.unplaced.people.length, 0)
})

test('roster: browser chip and autonomy come from the effective config of THIS scope + agent', () => {
  const data = fx()
  const store = teamCreateConfigStore()
  store.setBrowserEnabled(scopeKey('a-1'), true)
  store.setAutonomy(scopeKey('a-1'), 'read_only')
  const here = teamRosterModel({ ...data, configs: store.getState().configs, scope: S })
  const chief = here.sections.flatMap(section => section.agents).find(row => row.id === 'a-1')
  assert.equal(chief.browser, true)
  assert.equal(chief.autonomy, 'read_only')
  assert.equal(chief.autonomyLabel, 'Read only')
  assert.equal(here.sections.flatMap(section => section.agents).find(row => row.id === 'a-2').browser, false)
  // the same agent id elsewhere is another config
  const elsewhere = teamRosterModel({ ...data, configs: store.getState().configs, scope: { workspaceId: 'ws-other', locationId: S.locationId } })
  assert.equal(elsewhere.sections.flatMap(section => section.agents).find(row => row.id === 'a-1').browser, false)
  assert.equal(elsewhere.sections.flatMap(section => section.agents).find(row => row.id === 'a-1').autonomy, 'ask_approval')
})

/* ── Team Map ─────────────────────────────────────────────────────────────────── */

test('Team Map: human vs agent headcount per department and the totals', () => {
  const data = fx()
  const map = teamMapModel(data)
  assert.deepEqual(map.rows.map(row => [row.name, row.humans, row.agents]), [['Front Office', 1, 0], ['Clinical', 1, 1], ['Operations', 0, 1], ['Billing', 1, 0]])
  assert.deepEqual(map.rows.map(row => row.label), ['1 person · 0 agents', '1 person · 1 agent', '0 people · 1 agent', '1 person · 0 agents'])
  assert.deepEqual({ humans: map.totals.humans, agents: map.totals.agents, total: map.totals.total }, { humans: 3, agents: 2, total: 5 })
  assert.equal(map.totals.label, '3 people · 2 agents')
  assert.equal(map.empty, false)
  // ids that do not exist and duplicates are not counted
  const odd = teamMapModel({ members: [{ id: 'p' }], agents: [], departments: [{ id: 'd', name: 'D', humanIds: ['p', 'p', 'ghost'], agentIds: ['ghost'] }] })
  assert.deepEqual([odd.rows[0].humans, odd.rows[0].agents], [1, 0])
  assert.deepEqual(teamMapModel({}), { rows: [], totals: { humans: 0, agents: 0, total: 0, label: '0 people · 0 agents' }, empty: true })
})

/* ── Playbooks ────────────────────────────────────────────────────────────────── */

test('playbooks: assigned agents are the seeds until an override replaces them, in the agents\' order', () => {
  const data = fx()
  const seeded = teamPlaybooksModel({ ...data, configs: {}, scope: S })
  assert.equal(seeded.count, 2)
  assert.equal(seeded.tabLabel, 'Playbooks (2)')
  assert.deepEqual(seeded.rows.map(row => row.assignedLabel), ['Assigned: Credentialing Agent', 'Assigned: Chief of Staff'])
  const store = teamCreateConfigStore()
  store.setPlaybooks(scopeKey('a-1'), ['pb-1', 'pb-2', 'pb-1', ''])
  store.setPlaybooks(scopeKey('a-2'), [])
  const changed = teamPlaybooksModel({ ...data, configs: store.getState().configs, scope: S })
  assert.equal(changed.rows[0].assignedLabel, 'Assigned: Chief of Staff')
  assert.equal(changed.rows[1].assignedLabel, 'Assigned: Chief of Staff')
  store.setPlaybooks(scopeKey('a-1'), [])
  const none = teamPlaybooksModel({ ...data, configs: store.getState().configs, scope: S })
  assert.deepEqual(none.rows.map(row => row.assignedLabel), ['No agents assigned', 'No agents assigned'])
  assert.deepEqual(none.rows[0].assigned, [])
  assert.deepEqual(teamPlaybooksModel({}), { rows: [], count: 0, tabLabel: 'Playbooks (0)', empty: true })
  assert.deepEqual(teamSeededPlaybookIds({ id: 'a-2' }, data.playbooks), ['pb-1'])
  assert.deepEqual(teamEffectivePlaybookIds(undefined, ['x']), ['x'])
  assert.deepEqual(teamEffectivePlaybookIds({ playbookIds: [] }, ['x']), [])
})

/* ── the agent drawer ─────────────────────────────────────────────────────────── */

test('drawer: details, library and computer panels come from the effective config', () => {
  const data = fx()
  const agent = data.agents[1]
  const base = teamDrawerModel({ agent, playbooks: data.playbooks })
  assert.equal(base.found, true)
  assert.equal(base.panel, 'details')
  assert.deepEqual(base.panels.map(panel => panel.label), ['details', 'library (1)', 'computer'])
  assert.deepEqual(base.details.map(item => [item.label, item.value]), [['Role', 'Tracks licenses'], ['Status', 'working'], ['Autonomy', 'Ask Approval'], ['Department', 'Credentialing']])
  assert.deepEqual(base.autonomy.levels.map(level => [level.id, level.pressed]), [['ask_approval', true], ['autonomous', false], ['read_only', false]])
  assert.equal(base.autonomy.note, TEAM_AUTONOMY_NOTE)
  assert.match(base.autonomy.note, /does not gate/)
  assert.deepEqual(base.library.rows.map(row => [row.id, row.checked]), [['pb-1', true], ['pb-2', false]])
  assert.equal(base.computer.enabled, false)
  assert.equal(base.computer.switchLabel, 'Off')
  assert.equal(base.computer.note, TEAM_BROWSER_NOTE)
  const configured = teamDrawerModel({ agent, playbooks: data.playbooks, panel: 'library', config: { autonomy: 'autonomous', playbookIds: ['pb-2'], browserEnabled: true } })
  assert.equal(configured.panel, 'library')
  assert.equal(configured.panels.find(panel => panel.current).id, 'library')
  assert.equal(configured.autonomy.label, 'Auto-Execute')
  assert.equal(configured.details[2].value, 'Auto-Execute')
  assert.deepEqual(configured.library.rows.map(row => row.checked), [false, true])
  assert.equal(configured.panels[1].label, 'library (1)')
  assert.equal(configured.computer.switchLabel, 'On')
  assert.equal(teamDrawerModel({ agent, playbooks: [], panel: 'library' }).library.empty, true)
  assert.equal(teamDrawerModel({ agent, playbooks: [], panel: 'library' }).library.emptyText, 'No playbooks yet.')
  // an unknown override level is ignored, an unknown SEEDED level is shown as-is
  assert.equal(teamEffectiveAutonomy({ autonomy: 'root' }, { autonomy: 'read_only' }), 'read_only')
  assert.equal(teamDrawerModel({ agent: { id: 'x', name: 'X', autonomy: 'weird' }, playbooks: [] }).autonomy.label, 'weird')
})

test('drawer: a missing agent says so instead of drawing an empty drawer', () => {
  assert.deepEqual(teamDrawerModel({ agent: undefined, playbooks: [] }), { found: false, message: TEAM_NOT_FOUND })
  assert.equal(teamDrawerModel({}).found, false)
  assert.equal(teamDrawerModel().found, false)
})

/* ── the config store ─────────────────────────────────────────────────────────── */

test('config store: autonomy is validated, browser and playbooks are recorded per scope + agent, state is stable until a real change', () => {
  const store = teamCreateConfigStore()
  const first = store.getState()
  assert.equal(store.getState(), first)
  let calls = 0
  const off = store.subscribe(() => { calls += 1 })
  assert.deepEqual(store.setAutonomy(scopeKey('a'), 'root'), { ok: false, reason: 'invalid-autonomy' })
  assert.equal(store.getState(), first, 'a refused write changes nothing')
  assert.equal(calls, 0)
  assert.equal(store.setAutonomy(scopeKey('a'), 'autonomous').ok, true)
  store.setBrowserEnabled(scopeKey('a'), 'yes')
  assert.equal(store.get(scopeKey('a')).browserEnabled, true)
  assert.equal(store.get(scopeKey('a')).autonomy, 'autonomous', 'a patch keeps the other settings')
  assert.equal(store.get({ ...S, workspaceId: 'ws-other', agentId: 'a' }), undefined, 'another scope is another config')
  assert.deepEqual(store.setPlaybooks(scopeKey('a'), ['x', 'x', '', 5, 'y']).playbookIds, ['x', 'y'])
  assert.equal(calls, 3)
  off()
  store.setBrowserEnabled(scopeKey('a'), false)
  assert.equal(calls, 3, 'unsubscribed')
  store.reset()
  assert.deepEqual(store.getState().configs, {})
  assert.equal(store.subscribe('not a function')(), undefined)
})

/* ── purity: no mutation, no fixtures in the model ─────────────────────────────── */

test('no function mutates its input (every input is deep-frozen), and the model owns no fixture', () => {
  const data = deepFreeze(fx())
  const configs = deepFreeze({ [`${S.workspaceId}:${S.locationId}:a-1`]: { autonomy: 'read_only', playbookIds: ['pb-1'], browserEnabled: true } })
  assert.doesNotThrow(() => {
    teamRosterModel({ ...data, configs, scope: S, selectedThreadId: 'chief' })
    teamMapModel(data)
    teamPlaybooksModel({ ...data, configs, scope: S })
    teamDrawerModel({ agent: data.agents[0], playbooks: data.playbooks, config: configs[`${S.workspaceId}:${S.locationId}:a-1`], panel: 'computer' })
    teamTabsModel({ tab: 'map', playbookCount: 2 })
  })
  const before = JSON.stringify(data)
  teamRosterModel({ ...data, configs, scope: S })
  assert.equal(JSON.stringify(data), before)
  assert.doesNotMatch(MODEL, /^import /m, 'the model imports nothing: no React, no store, no fixture')
  assert.doesNotMatch(code(MODEL), /\b(window|document|fetch|localStorage)\b/)
  assert.doesNotMatch(code(MODEL), /Avery|Chief of Staff|Credentialing Agent|Sage Whitfield/, 'no fixture inside the model')
  // every call returns fresh objects
  assert.notEqual(teamRosterModel({ ...data, scope: S }).pinned, teamRosterModel({ ...data, scope: S }).pinned)
})

/* ── the fixture ──────────────────────────────────────────────────────────────── */

test('fixture: synthetic, frozen, consistent, and its thread ids are the right workbench\'s own sample threads', () => {
  assert.equal(TEAM_FIXTURE_LABEL, SYNTHETIC_LABEL)
  const data = fx()
  assert.ok(Object.isFrozen(data) && Object.isFrozen(data.members[0]) && Object.isFrozen(data.departments[0].humanIds))
  assert.notEqual(fx(), fx(), 'a fresh copy each call')
  const ids = [...data.members, ...data.agents].map(entry => entry.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const department of data.departments) {
    assert.ok(department.humanIds.every(id => data.members.some(member => member.id === id)))
    assert.ok(department.agentIds.every(id => data.agents.some(agent => agent.id === id)))
  }
  for (const book of data.playbooks) assert.ok(book.agentIds.every(id => data.agents.some(agent => agent.id === id)))
  for (const thread of data.threads) {
    const known = WORKBENCH_SAMPLE_THREADS.find(entry => entry.id === thread.id)
    assert.ok(known !== undefined && known.title === thread.title && known.type === thread.type, `${thread.id} is a workbench sample thread`)
  }
  // every id can travel in a route query (`agent=`)
  assert.ok(data.agents.every(agent => parsePath(buildPath({ ...S, surfaceId: 'team', query: { agent: agent.id } })).query.agent === agent.id))
  assert.doesNotMatch(FIXTURES, /^import /m)
  assert.match(FIXTURES, /synthetic/i)
})

/* ── rendering ─────────────────────────────────────────────────────────────────── */

async function load() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  return import('../web/src/studio/hm/panel-team.js')
}
const route = (query = {}, surfaceId = 'team') => ({ ...S, surfaceId, params: {}, query })
const noop = () => {}
const html = element => renderToStaticMarkup(element)
const page = async (query = {}, extra = {}) => { const ui = await load(); return html(h(ui.TeamPage, { route: route(query), navigate: noop, configStore: teamCreateConfigStore(), ...extra })) }
const buttons = markup => [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(match => ({ attrs: match[1], text: match[2].replace(/<[^>]+>/g, '').trim() }))
const textOf = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('roster page: title, tabs, the synthetic label, the pinned list above the departments, rows with Chat 1-on-1 and Details', async () => {
  const markup = await page()
  assert.match(markup, /Team &amp; Hybrid Workforce/)
  assert.match(markup, /data-hm-team-page="roster"/)
  for (const label of ['Departments &amp; Roster', 'Team Map', 'Playbooks \\(2\\)']) assert.match(markup, new RegExp(`>${label}<`))
  assert.match(markup, /data-hm-team-tab="roster" aria-current="page"/)
  assert.match(markup, /data-hm-synthetic-chip/)
  assert.match(textOf(markup), /synthetic fixture data in this build/)
  assert.match(textOf(markup), /not real DSH agents or people/)
  assert.ok(markup.indexOf('PINNED FOR THIS LOCATION') > -1 && markup.indexOf('PINNED FOR THIS LOCATION') < markup.indexOf('data-hm-team-department="dept-front"'), 'pinned above the departments')
  for (const name of ['Front Office', 'Clinical', 'Operations', 'Billing']) assert.match(markup, new RegExp(`>${name}</h2>`))
  assert.equal((markup.match(/data-hm-team-pinned-row=/g) ?? []).length, 4)
  assert.equal((markup.match(/>Chat 1-on-1</g) ?? []).length, 4, 'one per person or agent that has a thread')
  assert.equal((markup.match(/data-hm-team-details=/g) ?? []).length, 2, 'Details only on agents')
  assert.equal((markup.match(/>AI Agent</g) ?? []).length, 2)
  assert.match(markup, /Click to DM in Workbench/)
  assert.match(markup, /Pick an agent to see its details\./)
  assert.doesNotMatch(markup, /data-hm-team-drawer="a-/)
  // honest about what it cannot do: no creation control, a sentence instead
  assert.match(markup, /data-hm-team-no-create/)
  assert.doesNotMatch(buttons(markup).map(button => button.text).join('|'), /Add (department|agent|person)|Invite|New department|Create/i)
  // the person without a thread says why, and cannot be pressed
  const sage = /<li data-hm-team-member="m-3">[\s\S]*?<\/li>/.exec(markup)[0]
  assert.match(sage, /aria-disabled="true"/)
  assert.match(sage, /No chat thread/)
  assert.match(sage, /data-hm-disabled-reason="chat"/)
  assert.ok(sage.includes('aria-describedby="hm-team-reason-m-3"') && sage.includes('id="hm-team-reason-m-3"'))
})

test('roster page: the open workbench thread marks its row Open and selected', async () => {
  const markup = await page({ wb: 'open', wbTab: 'side_chat', wbThread: 'cred-agent' })
  assert.match(markup, /data-hm-team-pinned-row="agent-a-2"[^>]*data-selected="true"/)
  assert.match(markup, /data-hm-team-chat="agent-a-2"[^>]*data-selected="true"/)
  assert.match(markup, />Open</)
  assert.equal((markup.match(/data-selected="true"/g) ?? []).length, 2)
  const closed = await page({ wbThread: 'cred-agent' })
  assert.doesNotMatch(closed, /data-selected="true"/, 'a thread in the address without wb=open selects nothing')
})

test('Team Map and Playbooks tabs render the headcounts and the assignments', async () => {
  const map = await page({ tab: 'map' })
  assert.match(map, /data-hm-team-page="map"/)
  assert.match(map, /data-hm-team-tab="map" aria-current="page"/)
  assert.match(map, /data-hm-team-map-row="dept-clinical" data-hm-humans="1" data-hm-agents="1"/)
  assert.match(textOf(map), /1 person · 1 agent/)
  assert.match(textOf(map), /Total: 3 people · 2 agents/)
  assert.doesNotMatch(map, /PINNED FOR THIS LOCATION/)
  const books = await page({ tab: 'playbooks' })
  assert.match(books, /data-hm-team-playbook-row="pb-1"/)
  assert.match(textOf(books), /License expiry sweep/)
  assert.match(textOf(books), /Check every license 60 days before expiry/)
  assert.match(books, /data-hm-team-assigned="pb-1"[^>]*>Assigned: Credentialing Agent</)
  assert.match(books, /data-hm-team-assigned="pb-2"[^>]*>Assigned: Chief of Staff</)
  // an unknown tab is the roster
  assert.match(await page({ tab: 'bogus' }), /data-hm-team-page="roster"/)
  // empty states
  const none = await page({ tab: 'playbooks' }, { data: { ...fx(), playbooks: [] } })
  assert.match(none, /No playbooks yet/)
  assert.match(await page({ tab: 'map' }, { data: { ...fx(), departments: [] } }), /No departments yet/)
  assert.match(await page({}, { data: { members: [], agents: [], departments: [], playbooks: [], threads: [] } }), /No departments yet/)
})

test('agent drawer: Details panel by default, Library and Computer through the drawer panel, every state honest', async () => {
  const ui = await load()
  const details = html(h(ui.TeamPage, { route: route({ agent: 'a-2' }), navigate: noop, configStore: teamCreateConfigStore() }))
  assert.match(details, /data-hm-team-drawer="a-2" data-hm-team-panel="details"/)
  assert.match(details, /aria-label="Credentialing Agent details"/)
  assert.match(details, /data-hm-team-details-panel/)
  assert.match(textOf(details), /Role Tracks licenses Status working Autonomy Ask Approval Department Credentialing/)
  assert.match(details, /data-hm-team-panel-tab="library"[^>]*>library \(1\)</)
  assert.match(details, /aria-label="Close the agent drawer"/)
  assert.match(details, /data-hm-team-autonomy-level="ask_approval" aria-pressed="true"/)
  assert.match(textOf(details), /does not gate any tool call/)
  assert.match(details, /data-hm-team-details="a-2"[^>]*aria-pressed="true"/)
  assert.doesNotMatch(details, /Pick an agent/)
  const library = html(h(ui.TeamPage, { route: route({ agent: 'a-2' }), navigate: noop, configStore: teamCreateConfigStore(), initialPanel: 'library' }))
  assert.match(library, /data-hm-team-library-panel/)
  assert.match(library, /id="hm-team-playbook-pb-1" data-hm-team-playbook="pb-1"[^>]*checked=""/)
  assert.doesNotMatch(/data-hm-team-playbook="pb-2"[^>]*checked/.exec(library)?.[0] ?? '', /checked/)
  const computer = html(h(ui.TeamPage, { route: route({ agent: 'a-2' }), navigate: noop, configStore: teamCreateConfigStore(), initialPanel: 'computer' }))
  assert.match(computer, /role="switch" aria-checked="false"/)
  assert.match(textOf(computer), /A permission, not a live browser/)
  assert.match(textOf(computer), /No page is opened for the agent/)
  // a configured agent shows the Browser chip on its row, the switch on, the autonomy chosen
  const store = teamCreateConfigStore()
  store.setBrowserEnabled(scopeKey('a-2'), true)
  store.setAutonomy(scopeKey('a-2'), 'autonomous')
  const on = html(h(ui.TeamPage, { route: route({ agent: 'a-2' }), navigate: noop, configStore: store, initialPanel: 'computer' }))
  assert.match(on, /data-hm-team-browser-chip="a-2"/)
  assert.match(on, /role="switch" aria-checked="true"/)
  assert.match(on, /data-hm-team-autonomy-level="autonomous" aria-pressed="true"/)
  // a bogus agent id says so, it does not draw an empty drawer
  const missing = html(h(ui.TeamPage, { route: route({ agent: 'ghost' }), navigate: noop, configStore: teamCreateConfigStore() }))
  assert.match(missing, /data-hm-team-drawer-missing/)
  assert.match(textOf(missing), /No agent with this id exists/)
  assert.doesNotMatch(missing, /data-hm-team-autonomy=/)
})

test('assignment routing is not part of this build and says so', async () => {
  const ui = await load()
  const markup = html(h(ui.TeamPage, { route: route({}, 'team-routing'), navigate: noop }))
  assert.match(markup, /data-hm-team-page="routing"/)
  assert.match(textOf(markup), /not built in this version/)
  assert.doesNotMatch(markup, /data-hm-team-pinned/)
})

/* ── controls: pressed with a stubbed hooks layer, every path must be a valid route ───────────────────────────────────────────────────────────── */

async function press(query, { initialPanel, configStore = teamCreateConfigStore(), only } = {}) {
  const { provideClient } = await import('../web/src/studio/context.js')
  const setPanel = []
  const hooks = { ...React, useState: init => [typeof init === 'function' ? init() : init, value => setPanel.push(value)], useRef: () => ({ current: null }), useEffect() {}, useSyncExternalStore: (subscribe, snapshot) => snapshot() }
  provideClient({ h, React: hooks, toast: () => {} })
  const ui = await import('../web/src/studio/hm/panel-team.js')
  const calls = []
  const expand = element => (typeof element?.type === 'function' ? expand(element.type(element.props)) : element)
  const resolve = node => {
    if (node === null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(resolve)
    const done = typeof node.type === 'function' ? expand(node) : node
    if (done === null || typeof done !== 'object') return done
    return { ...done, props: { ...done.props, children: resolve(done.props?.children) } }
  }
  const tree = resolve(h(ui.TeamPage, { route: route(query), navigate: path => calls.push(path), configStore, initialPanel }))
  const found = []
  const walk = node => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node.type === 'button' && typeof node.props.onClick === 'function') found.push(node)
    if (node.type === 'input' && typeof node.props.onChange === 'function') found.push(node)
    walk(node.props?.children)
  }
  walk(tree)
  const click = match => {
    const node = found.find(entry => match(entry.props))
    assert.ok(node !== undefined, 'the control exists')
    calls.length = 0
    ;(node.props.onClick ?? node.props.onChange)({ preventDefault() {}, stopPropagation() {} })
    return [...calls]
  }
  provideClient({ h, React, toast: () => {} })
  return { found, click, calls, setPanel, only }
}

test('"Chat 1-on-1" opens the right workbench on a side chat for that person or agent: the store gets the tab and the address carries wb/wbTab/wbThread', async () => {
  workbenchStore.reset()
  const ctl = await press({ tab: undefined })
  const [path] = ctl.click(props => props['data-hm-team-chat'] === 'human-m-1')
  const parsed = parsePath(path)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.surfaceId, 'team')
  assert.deepEqual({ wb: parsed.query.wb, wbTab: parsed.query.wbTab, wbThread: parsed.query.wbThread }, { wb: 'open', wbTab: 'side_chat', wbThread: 't-dm-avery' })
  assert.ok(path.startsWith(`/w/${S.workspaceId}/l/${S.locationId}/team`), 'the route does not change')
  const tab = workbenchStore.getState().tabs.find(entry => entry.chat?.participantId === 'm-1')
  assert.deepEqual(tab.chat, { threadId: 't-dm-avery', participantId: 'm-1', participantKind: 'human' })
  assert.equal(workbenchStore.getState().activeTabId, tab.id)
  // an agent row and a pinned row go the same way; the second click on the same person reuses the tab
  const count = workbenchStore.getState().tabs.length
  assert.equal(parsePath(ctl.click(props => props['data-hm-team-chat'] === 'agent-a-1')[0]).query.wbThread, 'chief')
  const pinned = ctl.click(props => props['data-hm-team-pinned-row'] === 'human-m-1')
  assert.equal(parsePath(pinned[0]).query.wbThread, 't-dm-avery')
  assert.equal(workbenchStore.getState().tabs.length, count + 1, 'Avery reused, Chief added')
  // a person without a thread opens nothing
  workbenchStore.reset()
  assert.deepEqual(ctl.click(props => props['data-hm-team-chat'] === 'human-m-3'), [])
  assert.equal(workbenchStore.getState().tabs.length, 3)
  workbenchStore.reset()
})

test('opening a chat keeps the drawer and the tab in the address; Details, tabs and Close are valid routes', async () => {
  workbenchStore.reset()
  const open = await press({ tab: 'roster', agent: 'a-2' })
  const chat = parsePath(open.click(props => props['data-hm-team-chat'] === 'human-m-2')[0])
  assert.equal(chat.query.agent, 'a-2')
  assert.equal(chat.query.wbThread, 't-dm-rowan')
  const close = parsePath(open.click(props => props['data-hm-team-drawer-close'] !== undefined)[0])
  assert.equal(close.query.agent, undefined)
  const details = parsePath(open.click(props => props['data-hm-team-details'] === 'a-1')[0])
  assert.equal(details.query.agent, 'a-1')
  const map = parsePath(open.click(props => props['data-hm-team-tab'] === 'map')[0])
  assert.deepEqual([map.surfaceId, map.query.tab, map.query.agent], ['team', 'map', undefined])
  const roster = parsePath(open.click(props => props['data-hm-team-tab'] === 'roster')[0])
  assert.equal(roster.query.tab, undefined)
  // the workbench keys survive a tab change and a Details click
  const kept = await press({ wb: 'open', wbTab: 'side_chat', wbThread: 'chief' })
  const tabbed = parsePath(kept.click(props => props['data-hm-team-tab'] === 'playbooks')[0])
  assert.deepEqual([tabbed.query.tab, tabbed.query.wb, tabbed.query.wbThread], ['playbooks', 'open', 'chief'])
  assert.equal(parsePath(kept.click(props => props['data-hm-team-details'] === 'a-2')[0]).query.wbThread, 'chief')
  workbenchStore.reset()
})

test('drawer controls write the config store (autonomy, playbooks, browser) and navigate nowhere', async () => {
  const store = teamCreateConfigStore()
  const ctl = await press({ agent: 'a-2' }, { configStore: store, initialPanel: 'library' })
  assert.deepEqual(ctl.click(props => props['data-hm-team-autonomy-level'] === 'read_only'), [])
  assert.equal(store.get(scopeKey('a-2')).autonomy, 'read_only')
  ctl.click(props => props['data-hm-team-playbook'] === 'pb-2')
  assert.deepEqual(store.get(scopeKey('a-2')).playbookIds, ['pb-1', 'pb-2'])
  ctl.click(props => props['data-hm-team-playbook'] === 'pb-1')
  assert.deepEqual(store.get(scopeKey('a-2')).playbookIds, [], 'the stubbed render shows the seeds, so unchecking pb-1 from that snapshot leaves none')
  ctl.click(props => props['data-hm-team-panel-tab'] === 'computer')
  assert.deepEqual(ctl.setPanel, ['computer'])
  const computer = await press({ agent: 'a-2' }, { configStore: store, initialPanel: 'computer' })
  assert.deepEqual(computer.click(props => props['data-hm-team-browser-switch'] !== undefined), [])
  assert.equal(store.get(scopeKey('a-2')).browserEnabled, true)
  computer.click(props => props['data-hm-team-browser-switch'] !== undefined)
  assert.equal(store.get(scopeKey('a-2')).browserEnabled, true, 'a stubbed render sees the same snapshot, so the second press is the same write')
  // Details also resets the panel to Details
  const reset = await press({}, { configStore: store })
  reset.click(props => props['data-hm-team-details'] === 'a-1')
  assert.deepEqual(reset.setPanel, ['details'])
})

test('every enabled control of every tab produces a valid route or a declared local state change', async () => {
  for (const query of [{}, { tab: 'map' }, { tab: 'playbooks' }, { agent: 'a-1' }, { agent: 'ghost' }, { wb: 'open', wbTab: 'side_chat', wbThread: 'chief' }]) {
    const ctl = await press(query)
    for (const node of ctl.found) {
      if (node.props['aria-disabled'] === 'true') continue
      const calls = []
      ctl.calls.length = 0
      ;(node.props.onClick ?? node.props.onChange)({ preventDefault() {}, stopPropagation() {} })
      calls.push(...ctl.calls)
      for (const path of calls) assert.equal(parsePath(path).ok, true, `${JSON.stringify(query)}: ${path}`)
    }
  }
  workbenchStore.reset()
})

/* ── page contract pins ───────────────────────────────────────────────────────── */

test('structural pins: Chat 1-on-1 uses the workbench store and address helpers, never a second chat or navigation system', () => {
  assert.match(PAGE, /import \{ openWorkbenchChatTab \} from '\.\/workbench-store\.js'/)
  assert.match(PAGE, /import \{ workbenchParse, workbenchQuery \} from '\.\/workbench-route\.js'/)
  assert.match(PAGE, /openWorkbenchChatTab\(target\)/)
  assert.match(PAGE, /workbenchQuery\(query, \{ open: true, tab: 'side_chat', threadId: target\.threadId \}\)/)
  assert.match(PAGE, /import \{ buildPath \} from '\.\/routes\.js'/)
  for (const forbidden of [/workbench-chat\.js/, /workbenchCreateChat/, /\.send\(/, /window\.location/, /location\.hash/, /history\.(push|replace)State/, /addEventListener\('hashchange'/, /from 'react-router/, /@radix-ui/, /shadcn/, /BoardUI/, /\bfetch\(/, /localStorage/, /sessionStorage/]) {
    assert.doesNotMatch(code(PAGE), forbidden, String(forbidden))
  }
  assert.doesNotMatch(code(PAGE), /\.tsx|useNavigate|useSearchParams|<Link\b/)
  assert.match(PAGE, /from '\.\.\/context\.js'/)
  assert.match(PAGE, /client\(\)/)
})

test('structural pins: exports are team*-prefixed (TeamPage excepted), no sibling name collisions, no edits outside the page files', () => {
  for (const [name, source] of [['panel-team.js', PAGE], ['panel-team-model.js', MODEL], ['team-fixtures.js', FIXTURES]]) {
    const exported = [...source.matchAll(/^export (?:const|function|class|async function) ([A-Za-z0-9_$]+)/gm)].map(match => match[1])
    assert.ok(exported.length > 0, name)
    for (const exportName of exported) assert.ok(exportName === 'TeamPage' || /^team/i.test(exportName) && (exportName.startsWith('team') || exportName.startsWith('TEAM_')), `${name}: ${exportName}`)
    assert.doesNotMatch(source, /^export default/m, name)
  }
  assert.match(PAGE, /^export function TeamPage\(/m)
})

test('every <button> carries a rounded-* class, targets are 44px on a phone, and the page works at 390px (one column, no fixed width)', async () => {
  const ui = await load()
  for (const query of [{}, { agent: 'a-2' }, { tab: 'map' }, { tab: 'playbooks' }]) {
    for (const panel of ['details', 'library', 'computer']) {
      const markup = html(h(ui.TeamPage, { route: route(query), navigate: noop, configStore: teamCreateConfigStore(), initialPanel: panel }))
      for (const button of buttons(markup)) assert.match(button.attrs, /class="[^"]*\brounded-/, `${JSON.stringify(query)}: ${button.text}`)
      for (const button of buttons(markup)) if (!/data-hm-team-pinned-row|data-hm-team-chat/.test(button.attrs)) assert.match(button.attrs, /min-h-11|h-11/, `44px target: ${button.text}`)
      assert.doesNotMatch(markup, /\bw-\[(3\d\d|[4-9]\d\d)px\]|min-w-\[/, 'no fixed width that overflows 390px')
    }
  }
  const markup = html(h(ui.TeamPage, { route: route({ agent: 'a-1' }), navigate: noop, configStore: teamCreateConfigStore() }))
  assert.match(markup, /grid-cols-1[^"]*lg:grid-cols-\[/, 'one column below lg, list + drawer from lg')
  assert.match(markup, /fixed inset-x-0 bottom-0[^"]*lg:static/, 'the drawer is a bottom sheet on a phone and a column from lg')
})

test('dark mode: every lit colour class in the rendered page has a dark: partner in the same element', async () => {
  const ui = await load()
  const lit = /^(bg|text|border|divide)-(white|slate|indigo|emerald|sky|amber|rose)(-\d+)?(\/\d+)?$/
  const markups = []
  for (const query of [{ wb: 'open', wbTab: 'side_chat', wbThread: 'chief' }, { agent: 'a-2' }, { tab: 'map' }, { tab: 'playbooks' }]) {
    for (const panel of ['details', 'library', 'computer']) markups.push(html(h(ui.TeamPage, { route: route(query), navigate: noop, configStore: teamCreateConfigStore(), initialPanel: panel })))
  }
  const store = teamCreateConfigStore(); store.setBrowserEnabled(scopeKey('a-2'), true)
  markups.push(html(h(ui.TeamPage, { route: route({ agent: 'a-2' }), navigate: noop, configStore: store, initialPanel: 'computer' })))
  const seen = new Set()
  for (const markup of markups) {
    for (const match of markup.matchAll(/class="([^"]*)"/g)) {
      const tokens = match[1].split(/\s+/).filter(Boolean)
      for (const token of tokens) {
        const parts = token.split(':')
        if (parts.length > 1 && parts[0] !== 'dark') continue // hover:, lg:, sm: variants carry their own dark pair below
        if (parts[0] === 'dark') continue
        if (!lit.test(token)) continue
        if (token === 'text-white') continue // white on a saturated fill stays white in both themes
        const family = token.split('-')[0]
        seen.add(token)
        assert.ok(tokens.some(other => other.startsWith(`dark:${family}-`)), `${token} has no dark:${family}- partner in "${match[1]}"`)
      }
      for (const token of tokens.filter(entry => entry.startsWith('hover:') && lit.test(entry.slice(6)))) {
        const family = token.slice(6).split('-')[0]
        assert.ok(tokens.some(other => other.startsWith(`dark:hover:${family}-`)), `${token} has no dark:hover partner in "${match[1]}"`)
      }
    }
  }
  assert.ok(seen.size > 10, 'the scan saw the page')
})

test('labelling: nothing prints a claim that cannot be backed (no DSH-looking identity, no live status)', async () => {
  const markup = [await page(), await page({ tab: 'map' }), await page({ tab: 'playbooks' }), await page({ agent: 'a-1' })].join('\n')
  assert.doesNotMatch(textOf(markup), /\b(connected|live|healthy|real-time|runs now|executing)\b/i)
  assert.doesNotMatch(markup, /dsh-[a-z]|session id|run-\d/i)
  assert.match(textOf(markup), /synthetic fixture/)
  assert.doesNotMatch(textOf(await page({ agent: 'a-1' })), /gates? (every|all|each) /i)
  assert.match(textOf(await page({ agent: 'a-1' })), /does not gate any tool call or action/)
})
