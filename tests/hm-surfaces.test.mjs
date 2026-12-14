// HeyMogul scaffold surfaces (P01): pure view models, the Board Root Type filter wiring and server-rendered markup.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { CHAT_FIXTURE, IDS, INBOX_FIXTURE, chatUnreadCount, needsYouCount } from '../web/src/studio/hm/fixtures.js'
import { DSH_APP_PAGES, DSH_APP_SLUG, PHASES, SURFACES, buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import {
  SYNTHETIC_NOTICE, appsDirectoryModel, routeProblemModel, scaffoldModel,
} from '../web/src/studio/hm/scaffold-model.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const S = DEFAULT_SCOPE
const route = (surfaceId, params = {}, query = {}) => {
  const parsed = parsePath(buildPath({ ...S, surfaceId, params, query }))
  assert.equal(parsed.ok, true, `route ${surfaceId} parses`)
  return parsed
}
const SCAFFOLDS = SURFACES.filter(surface => surface.status === 'scaffold')
const PARAMS = { 'chat-group': { threadId: 't-runtime-handoff' } }
const scaffoldRoute = (surface, query = {}) => route(surface.id, PARAMS[surface.id] ?? {}, query)
const everyModel = () => SCAFFOLDS.map(surface => scaffoldModel(scaffoldRoute(surface)))

/* ── scaffold model ── */

test('scaffoldModel: every scaffold surface names its phase and says it is not implemented (exact wording)', () => {
  assert.deepEqual(SCAFFOLDS.map(surface => surface.id).sort(), ['chat', 'chat-group', 'inbox', 'processes', 'sites', 'team', 'team-routing'])
  for (const surface of SCAFFOLDS) {
    const model = scaffoldModel(scaffoldRoute(surface))
    const phase = PHASES[surface.phase]
    assert.equal(model.surfaceId, surface.id)
    assert.equal(model.title, surface.title)
    assert.deepEqual(model.phase, { id: phase.id, title: phase.title })
    const expected = phase.id === 'LATER'
      ? 'Not assigned to a prompt in this package. Not implemented in this build.'
      : `Planned for ${phase.id} — ${phase.title}. Not implemented in this build.`
    assert.equal(model.notice, expected, surface.id)
    assert.ok(model.facts.length > 0, `${surface.id} has facts`)
    assert.ok(model.routeDetail.includes(surface.id))
  }
  assert.equal(SYNTHETIC_NOTICE, 'Prototype — synthetic data — no real external effects')
})

test('scaffoldModel: refuses anything that is not an OK scaffold route (no placeholder for a real page)', () => {
  assert.equal(scaffoldModel(route('projects')), null, 'existing-dsh surface')
  assert.equal(scaffoldModel(route('apps')), null, 'shell surface')
  assert.equal(scaffoldModel({ ok: false, reason: 'malformed' }), null)
  assert.equal(scaffoldModel(undefined), null)
})

test('scaffoldModel: every control is disabled with a specific reason; links and tabs are valid canonical routes', () => {
  for (const model of everyModel()) {
    for (const entry of model.controls) {
      assert.ok(entry.id && entry.label, `${model.surfaceId} control has id and label`)
      assert.ok(entry.disabledReason.length >= 20, `${model.surfaceId}/${entry.id} has a specific reason`)
      assert.match(entry.disabledReason, /build|package/, `${entry.id} reason says what is true now`)
      if (model.phase.id !== 'LATER') assert.ok(entry.disabledReason.includes(model.phase.id), `${model.surfaceId}/${entry.id} names ${model.phase.id}`)
    }
    for (const link of model.links) {
      assert.ok(link.label.length > 0)
      assert.equal(parsePath(link.path).ok, true, `${model.surfaceId} link ${link.path}`)
    }
    for (const tab of model.tabs) {
      assert.equal(parsePath(tab.path).ok, true, `${model.surfaceId} tab ${tab.path}`)
      assert.equal(parsePath(tab.path).surfaceId, model.surfaceId, 'a tab stays on its surface')
    }
    if (model.tabs.length > 0) assert.equal(model.tabs.filter(tab => tab.active).length, 1, `${model.surfaceId} has exactly one active tab`)
  }
  const inbox = scaffoldModel(scaffoldRoute({ id: 'inbox' }))
  assert.equal(inbox.controls.find(entry => entry.id === 'approve').disabledReason, 'Decisions are implemented in P04; nothing can be approved in this build.')
})

test('Command (the former Inbox): counts and decision titles come from the fixtures, and follow modified fixtures', () => {
  const model = scaffoldModel(route('inbox'))
  const decisions = INBOX_FIXTURE.filter(item => item.kind === 'decision')
  assert.ok(model.facts.some(fact => fact.value === `${needsYouCount()} decisions need you`))
  for (const item of decisions) assert.ok(model.facts.some(fact => fact.value.includes(item.title)), `lists "${item.title}"`)
  assert.ok(!model.facts.some(fact => fact.value.includes(INBOX_FIXTURE.find(item => item.kind === 'activity').title)), 'activity is not listed as a decision')
  const modified = [{ id: 'only', kind: 'decision', state: 'needs_you', risk: 'R1', title: 'The only decision', projectId: '' }, { id: 'quiet', kind: 'activity', state: 'info', title: 'Quiet thing' }]
  const changed = scaffoldModel(route('inbox'), { inbox: modified })
  assert.ok(changed.facts.some(fact => fact.value === '1 decision needs you'))
  assert.ok(changed.facts.some(fact => fact.value.includes('The only decision')))
  assert.ok(!changed.facts.some(fact => fact.value.includes('Review request v7')), 'nothing from the default fixture leaks through')
  const none = scaffoldModel(route('inbox'), { inbox: [] })
  assert.ok(none.facts.some(fact => fact.value === '0 decisions need you'))
  assert.deepEqual(model.tabs.map(tab => tab.id), ['needs-you', 'activity', 'tasks', 'all'])
})

test('Inbox deep link: the validated item is echoed, resolved against the fixture, and unknown items are said to be unknown', () => {
  const model = scaffoldModel(route('inbox', {}, { item: 'ai-req-7', tab: 'needs-you' }))
  assert.match(model.routeDetail, /item=ai-req-7/)
  assert.match(model.routeDetail, /tab=needs-you/)
  assert.ok(model.facts.some(fact => fact.label === 'Selected item' && fact.value.includes('Review request v7')))
  assert.ok(model.links.some(link => parsePath(link.path).surfaceId === 'project'), 'links to the related project')
  const unknown = scaffoldModel(route('inbox', {}, { item: 'ai-nope' }))
  assert.ok(unknown.facts.some(fact => fact.label === 'Selected item' && /not in the synthetic Command fixture/.test(fact.value)))
  assert.ok(model.tabs.every(tab => parsePath(tab.path).query.item === 'ai-req-7'), 'switching tab keeps the deep link')
  assert.equal(scaffoldModel(route('inbox', {}, { tab: 'activity' })).tabs.find(tab => tab.active).id, 'activity')
})

test('Chat: unread total, thread names and the pinned project come from the fixture', () => {
  const model = scaffoldModel(route('chat'))
  assert.ok(model.facts.some(fact => fact.value.startsWith(`${chatUnreadCount()} unread`)))
  for (const thread of CHAT_FIXTURE.filter(entry => entry.kind !== 'project')) assert.ok(model.facts.some(fact => fact.value.includes(thread.name)), thread.name)
  const pinned = CHAT_FIXTURE.find(entry => entry.kind === 'project')
  assert.ok(model.facts.some(fact => fact.label === 'Pinned project' && fact.value.includes(pinned.name)))
  const changed = scaffoldModel(route('chat'), { chat: [{ id: 'solo', kind: 'direct', name: 'Solo Agent', unread: 7 }, { id: 'proj-x', kind: 'project', name: 'Pinned X', unread: 0 }] })
  assert.ok(changed.facts.some(fact => fact.value.startsWith('7 unread')))
  assert.ok(changed.facts.some(fact => fact.value.includes('Solo Agent')))
  assert.ok(changed.facts.some(fact => fact.label === 'Pinned project' && fact.value.includes('Pinned X')))
  assert.ok(!changed.facts.some(fact => fact.value.includes('Chief of Staff')))
  assert.deepEqual(model.tabs.map(tab => tab.id), ['sessions', 'roster'])
  assert.match(parsePath(model.tabs[1].path).query.mode, /roster/, 'Chat tabs use the `mode` parameter')
})

test('Chat group: shows the run id and the handoff target fixture', () => {
  const model = scaffoldModel(route('chat-group', { threadId: 't-runtime-handoff' }, { run: 'run-1042', tab: 'handoffs' }))
  assert.ok(model.facts.some(fact => fact.label === 'Run' && fact.value === IDS.run))
  assert.ok(model.facts.some(fact => fact.label.startsWith('Handoff target') && fact.value.includes(IDS.credentialing)))
  assert.match(model.routeDetail, /threadId=t-runtime-handoff/)
  assert.match(model.routeDetail, /run=run-1042/)
  assert.equal(model.tabs.find(tab => tab.active).id, 'handoffs')
  const fromFixture = scaffoldModel(route('chat-group', { threadId: 't-runtime-handoff' }))
  assert.ok(fromFixture.facts.some(fact => fact.label === 'Run' && fact.value === IDS.run), 'run id falls back to the thread fixture')
  const unknown = scaffoldModel(route('chat-group', { threadId: 't-unknown' }))
  assert.ok(unknown.facts.some(fact => fact.label === 'Thread' && /not in the synthetic Chat fixture/.test(fact.value)))
})

test('Processes: Templates | Active Runs | Routines tabs, the Board link, and view names', () => {
  const model = scaffoldModel(route('processes'))
  assert.deepEqual(model.tabs.map(tab => tab.label), ['Templates', 'Active Runs', 'Routines'])
  assert.deepEqual(model.tabs.map(tab => tab.id), ['templates', 'runs', 'routines'])
  assert.equal(model.tabs.find(tab => tab.active).id, 'templates')
  assert.deepEqual(model.tabs.map(tab => parsePath(tab.path).query.tab), ['templates', 'runs', 'routines'])
  assert.ok(model.facts.some(fact => fact.label === 'Tabs' && fact.value === 'Templates | Active Runs | Routines'))
  const board = model.links.find(link => link.label === 'Open Board (Root Type: Processes)')
  assert.ok(board, 'Open Board link')
  assert.equal(board.path, `/w/${S.workspaceId}/l/${S.locationId}/processes?view=board`)
  assert.equal(scaffoldModel(route('processes', {}, { tab: 'routines' })).tabs.find(tab => tab.active).id, 'routines')
  assert.match(scaffoldModel(route('processes', {}, { tab: 'routines' })).facts.map(fact => fact.value).join(' '), /schedule-trigger record that references a process_id/)
  for (const view of ['executions', 'release', 'editor']) {
    const detail = scaffoldModel(route('processes', {}, { view, run: 'run-1042' }))
    assert.ok(detail.facts.some(fact => fact.label === 'View' && fact.value.startsWith(view)), view)
    assert.match(detail.routeDetail, new RegExp(`view=${view}`))
    assert.match(detail.routeDetail, /run=run-1042/)
  }
  assert.equal(scaffoldModel(route('processes', {}, { tab: 'bogus' })).tabs.find(tab => tab.active).id, 'templates', 'an invalid tab falls back to the default instead of being echoed')
})

test('Team: pools and builders come from the shared ids and are labelled synthetic; routing reads project/workItem from the query', () => {
  const team = scaffoldModel(route('team'))
  const text = team.facts.map(fact => `${fact.label} ${fact.value}`).join('\n')
  assert.ok(text.includes(IDS.pool))
  assert.ok(text.includes('builder-one@3 busy 1/1'))
  assert.ok(text.includes('builder-two@2 eligible 1/2'))
  assert.ok(text.includes('builder-three@1 paused'))
  assert.ok(team.facts.filter(fact => fact.label.startsWith('Builder')).every(fact => /synthetic fixture/.test(fact.label)))
  assert.ok(team.links.some(link => parsePath(link.path).surfaceId === 'team-routing'))
  const routing = scaffoldModel(route('team-routing', {}, { project: 'proj-runtime', workItem: 'task-14' }))
  assert.ok(routing.facts.some(fact => fact.label === 'Project' && fact.value === 'proj-runtime'))
  assert.ok(routing.facts.some(fact => fact.label === 'Work item' && fact.value === 'task-14'))
  assert.match(routing.routeDetail, /project=proj-runtime/)
  assert.ok(scaffoldModel(route('team-routing')).facts.some(fact => fact.label === 'Project' && fact.value === 'Not set in the link'))
})

test('Sites is LATER (no prompt owns it yet); Knowledge is a real page over the canonical library and is NOT a scaffold', () => {
  const model = scaffoldModel(route('sites'))
  assert.equal(model.phase.id, 'LATER')
  assert.equal(model.notice, 'Not assigned to a prompt in this package. Not implemented in this build.')
  assert.ok(model.controls.length > 0 && model.controls.every(entry => entry.disabledReason.length >= 20))
  const knowledge = route('knowledge')
  assert.equal(knowledge.surface.status, 'shell', 'Knowledge is implemented (panel-knowledge.js), not a placeholder')
  assert.equal(knowledge.surface.phase, 'P03A')
  assert.equal(scaffoldModel(knowledge), null, 'no placeholder model exists for a real page')
})

test('vocabulary: no model offers process_run or subtask, and Routines is only a Processes tab', () => {
  const scan = JSON.stringify([...everyModel(), routeProblemModel({ reason: 'unknown_route', segments: ['x'] }), appsDirectoryModel()])
  assert.doesNotMatch(scan, /process_run|subtask/i)
  for (const model of everyModel()) {
    const text = JSON.stringify(model)
    if (model.surfaceId === 'processes') {
      assert.match(text, /Routines/)
      assert.ok(model.tabs.some(tab => tab.id === 'routines'))
    } else {
      assert.doesNotMatch(text, /routine/i, `${model.surfaceId} must not mention Routines`)
    }
  }
  assert.doesNotMatch(JSON.stringify(everyModel()), /Execute now|Run now|Connected to GitHub|Deploy/i, 'nothing implies real execution or an external effect')
})

/* ── route problems and Apps ── */

test('routeProblemModel: each reason has distinct, honest wording and leads back to Inbox in the default scope', () => {
  const inboxPath = buildPath({ ...S, surfaceId: 'inbox' })
  const results = {
    unknown_scope: parsePath('/w/ws-nope/l/loc-nope/inbox'),
    unknown_route: parsePath(`/w/${S.workspaceId}/l/${S.locationId}/does/not/exist`),
    malformed: parsePath('/not-a-route'),
    empty: parsePath(''),
  }
  const models = Object.fromEntries(Object.entries(results).map(([reason, result]) => {
    assert.equal(result.reason, reason)
    return [reason, routeProblemModel(result)]
  }))
  for (const [reason, model] of Object.entries(models)) {
    assert.equal(model.reason, reason)
    assert.deepEqual(model.action, { label: 'Open Command', path: inboxPath })
    assert.ok(model.title.length > 0 && model.message.length > 30)
    assert.doesNotMatch(`${model.title} ${model.message}`, /access denied|forbidden|unauthori[sz]ed|permission/i, `${reason} is not framed as access`)
  }
  assert.equal(new Set(Object.values(models).map(model => model.title)).size, 4, 'titles are distinct')
  assert.equal(new Set(Object.values(models).map(model => model.message)).size, 4, 'messages are distinct')
  assert.match(models.unknown_scope.message, /ws-nope/)
  assert.match(models.unknown_scope.message, /demo scope fixture/)
  assert.match(models.unknown_route.message, /does\/not\/exist/)
  assert.equal(routeProblemModel({ reason: 'something-else' }).reason, 'malformed', 'unexpected reasons degrade to malformed')
})

test('appsDirectoryModel: exactly one enabled app (DSH Delivery) with the DSH pages, and no invented apps', () => {
  const model = appsDirectoryModel()
  assert.equal(model.cards.length, 1)
  const [card] = model.cards
  assert.equal(card.id, DSH_APP_SLUG)
  assert.equal(card.title, 'DSH Delivery')
  assert.equal(card.enabled, true)
  assert.deepEqual(card.pages.map(page => page.page), DSH_APP_PAGES.map(page => page.page))
  for (const page of card.pages) {
    const parsed = parsePath(page.path)
    assert.equal(parsed.surfaceId, 'app-page')
    assert.equal(parsed.params.appSlug, DSH_APP_SLUG)
    assert.equal(parsed.params.page, page.page)
  }
  assert.equal(model.note, 'Other apps are not part of this demonstration.')
  assert.equal(model.unknownApp, '')
  const scoped = appsDirectoryModel({ workspaceId: 'ws-factory', locationId: 'loc-factory-hq' })
  assert.ok(scoped.cards[0].pages.every(page => page.path.startsWith('/w/ws-factory/l/loc-factory-hq/')), 'links follow the current scope')
  assert.equal(appsDirectoryModel(route('app', { appSlug: 'crm' })).unknownApp, 'crm')
  assert.equal(appsDirectoryModel(route('app', { appSlug: DSH_APP_SLUG })).unknownApp, '')
})

/* ── Board Root Type filter: source wiring (board.js imports BoardUI .tsx, so it cannot be imported in Node) ── */

test('board.js: Root Type select, filter-before-other-filters, clear semantics, and nothing existing was lost', () => {
  const board = read('web/src/studio/board.js')
  assert.match(board, /from '\.\/hm\/root-type\.js'/)
  assert.match(board, /filterByRootType/)
  assert.match(board, /'aria-label': 'Root type'/)
  assert.match(board, /'data-board-root-type'/)
  // classic Board keeps the plain counts; the HeyMogul projection says they are WORK ITEMS (cancelled excluded), not the number of projects
  assert.match(board, /`All root types \(\$\{rootCounts\.all\}\)`/)
  assert.match(board, /`All root types \(\$\{rootCounts\.all\} items\)`/)
  assert.match(board, /ROOT_TYPES\.map\(item => h\('option', \{ key: item\.id, value: item\.id \}, projection \? `\$\{item\.label\} \(\$\{rootCounts\[item\.id\]\} items\)` : `\$\{item\.label\} \(\$\{rootCounts\[item\.id\]\}\)`\)\)/)
  assert.match(board, /rootType = '', onRootTypeChange/)
  assert.match(board, /React\.useEffect\(\(\) => \{ setRootTypeState\(baseRootType\) \}, \[baseRootType\]\)/, 'follows the prop')
  assert.match(board, /setRootTypeFilter\(baseRootType\)/, 'Clear filters returns to the prop value')
  const scoped = board.indexOf('for (const task of filterByRootType(state.tasks, rootTypeFilter))')
  const firstFilter = board.indexOf('if (onlyBlocked && !isOpenBlocked(task)) continue')
  assert.ok(scoped > 0 && scoped < firstFilter, 'Root Type is applied before the existing filters')
  assert.match(board, /No cards under a process yet\. A card belongs to the Processes projection when its parent chain ends at a process card\./)
  assert.match(board, /No cards under a campaign yet\..*This is the same Board, not a separate one\./, 'the Campaigns projection says it is the same Board')
  assert.match(board, /data-board-root-empty/)
  assert.match(board, /emptyHint: processRootEmpty \? ROOT_EMPTY\[rootTypeFilter\]/, 'the Table shows the same explanation')
  // the toolbar order: Kanban | Table toggle, then Root Type, then search
  const toggle = board.indexOf('data-board-view-toggle')
  const rootSelect = board.indexOf("'data-board-root-type'")
  const search = board.indexOf('h(SearchField')
  assert.ok(toggle > 0 && toggle < rootSelect && rootSelect < search, 'Root Type sits right after the Kanban | Table toggle')
  // frozen vocabulary is never offered
  assert.doesNotMatch(board, /process_run|subtask/)
  // existing behaviour is intact
  assert.match(board, /'data-board-view': mode/)
  assert.match(board, /mode === 'kanban' \? 'Kanban' : 'Table'/)
  assert.match(board, /'data-action': 'import-spec'/)
  assert.match(board, /'Import Spec'/)
  assert.match(board, /ImportSpecDialog/)
  assert.match(board, /initialProject = '', initialIssue = ''/)
})

test('root-type behaviour the Board relies on: the root comes from the card (derived server-side); a card without one is a project card', async () => {
  const { filterByRootType, rootTypeCounts } = await import('../web/src/studio/hm/root-type.js')
  const cards = [{ id: 'a' }, { id: 'b', rootType: 'process' }, { id: 'c', v8: { root_type: 'pm_project' } }]
  assert.deepEqual(filterByRootType(cards, 'process').map(card => card.id), ['b'])
  assert.deepEqual(filterByRootType(cards, 'pm_project').map(card => card.id), ['a', 'c'])
  assert.equal(filterByRootType(cards, '').length, 3)
  assert.deepEqual(rootTypeCounts(cards), { all: 3, pm_project: 2, process: 1, campaign: 0 })
  assert.deepEqual(filterByRootType([{ id: 'a' }], 'process'), [], 'a card that names no root is a Project card, so the Processes projection stays honestly empty')
  assert.deepEqual(filterByRootType([{ id: 'a', rootType: 'campaign' }], 'campaign').map(card => card.id), ['a'])
})

/* ── server render (scaffolds.js imports no BoardUI, only the client context) ── */

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

async function components() {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h: React.createElement, React })
  return import('../web/src/studio/hm/scaffolds.js')
}

test('SurfaceScaffold markup: hooks, notice, tabs, and disabled controls with visible reasons', async () => {
  const { SurfaceScaffold } = await components()
  const html = renderToStaticMarkup(React.createElement(SurfaceScaffold, { route: route('inbox', {}, { item: 'ai-req-7' }), navigate() {} }))
  assert.match(html, /data-hm-scaffold="inbox"/)
  assert.match(html, /data-hm-phase="P04"/)
  assert.match(html, /<h1[^>]*id="hm-title-inbox"[^>]*>Command<\/h1>/, 'the destination\'s LABEL is Command (the surface / route id stays inbox)')
  assert.match(html, /data-testid="hm-inbox-count"|2 decisions need you/)
  assert.ok(html.includes('Prototype — synthetic data — no real external effects'))
  assert.ok(html.includes('Planned for P04 — Chat and Inbox. Not implemented in this build.'))
  assert.match(html, /2 decisions need you/)
  assert.match(html, /role="tablist"/)
  assert.equal((html.match(/role="tab"/g) ?? []).length, 4)
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1)
  assert.match(html, /item=ai-req-7/)
  const model = scaffoldModel(route('inbox'))
  assert.equal((html.match(/aria-disabled="true"/g) ?? []).length, model.controls.length)
  assert.equal((html.match(/data-hm-disabled-reason=/g) ?? []).length, model.controls.length)
  for (const entry of model.controls) assert.ok(html.includes(entry.disabledReason), `${entry.id} reason is visible text`)
  assert.doesNotMatch(html, /<button[^>]*\sdisabled(=|\s|>)/, 'disabled controls stay focusable and explained (aria-disabled), not silently dead')
  assert.match(html, /focus-visible:ring-2/)
  assert.match(html, /min-h-11/, '44px targets')
  assert.doesNotMatch(html, /\bw-\[\d{3,}px\]|min-w-\[\d{3,}px\]/, 'no fixed wide widths')
})

test('SurfaceScaffold markup: Processes exposes the three tab hooks; every scaffold renders', async () => {
  const { SurfaceScaffold } = await components()
  const html = renderToStaticMarkup(React.createElement(SurfaceScaffold, { route: route('processes', {}, { tab: 'routines' }), navigate() {} }))
  for (const tab of ['templates', 'runs', 'routines']) assert.match(html, new RegExp(`data-hm-process-tab="${tab}"`))
  assert.match(html, /id="hm-tab-processes-routines"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-hm-process-tab="routines"|data-hm-process-tab="routines"/)
  assert.ok(html.includes('Open Board (Root Type: Processes)'))
  assert.doesNotMatch(html, /process_run|subtask/)
  for (const surface of SCAFFOLDS) {
    const page = renderToStaticMarkup(React.createElement(SurfaceScaffold, { route: scaffoldRoute(surface), navigate() {} }))
    assert.match(page, new RegExp(`data-hm-scaffold="${surface.id}"`), surface.id)
    assert.match(page, new RegExp(`data-hm-phase="${surface.phase}"`), surface.id)
    if (surface.id !== 'processes') assert.doesNotMatch(page, /data-hm-process-tab/)
  }
  const nonScaffold = renderToStaticMarkup(React.createElement(SurfaceScaffold, { route: route('projects'), navigate() {} }))
  assert.equal(nonScaffold, '', 'a real surface never renders as a placeholder')
})

test('AppsDirectory and RouteProblem markup', async () => {
  const { AppsDirectory, RouteProblem } = await components()
  const apps = renderToStaticMarkup(React.createElement(AppsDirectory, { route: route('apps'), navigate() {} }))
  assert.match(apps, /data-hm-app="dsh-delivery"/)
  assert.equal((apps.match(/data-hm-app="/g) ?? []).length, 1, 'only one app card')
  for (const page of DSH_APP_PAGES) assert.match(apps, new RegExp(`data-hm-app-page="${page.page}"`))
  assert.ok(apps.includes('DSH Delivery'))
  assert.ok(apps.includes('Other apps are not part of this demonstration.'))
  const unknown = renderToStaticMarkup(React.createElement(AppsDirectory, { route: route('app', { appSlug: 'crm' }), navigate() {} }))
  assert.match(unknown, /data-hm-unknown-app="crm"/)
  for (const reason of ['unknown_scope', 'unknown_route', 'malformed', 'empty']) {
    const result = reason === 'unknown_scope' ? parsePath('/w/ws-nope/l/loc-nope/inbox') : reason === 'unknown_route' ? parsePath(`/w/${S.workspaceId}/l/${S.locationId}/zzz`) : reason === 'malformed' ? parsePath('/bad') : parsePath('')
    const html = renderToStaticMarkup(React.createElement(RouteProblem, { result, navigate() {} }))
    assert.match(html, new RegExp(`data-hm-route-error="${reason}"`))
    assert.ok(html.includes('Open Command'))
  }
  const escaped = renderToStaticMarkup(React.createElement(RouteProblem, { result: { ok: false, reason: 'unknown_route', segments: ['<script>alert(1)</script>'] }, navigate() {} }))
  assert.ok(!escaped.includes('<script>'), 'untrusted route text is escaped')
})

test('navigation callbacks receive canonical paths', async () => {
  const { SurfaceScaffold, AppsDirectory, RouteProblem } = await components()
  /* The harness calls components as plain functions (no renderer), so the hooks the host cards use are replaced by pure equivalents. */
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h: React.createElement, React: { ...React, useMemo: factory => factory(), useCallback: fn => fn, useSyncExternalStore: (subscribe, snapshot) => snapshot() } })
  const calls = []
  const walk = (node, visit) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
    visit(node)
    walk(node.props?.children, visit)
  }
  // Resolve function components one level so the element tree exposes the onClick handlers.
  const expand = element => (typeof element.type === 'function' ? expand(element.type(element.props)) : element)
  const clickAll = tree => walk(tree, node => { if (typeof node.props?.onClick === 'function' && node.props['aria-disabled'] !== 'true') node.props.onClick({ preventDefault() {} }) })
  const resolve = element => {
    const root = expand(element)
    const visit = node => {
      if (node === null || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.map(visit)
      const resolved = typeof node.type === 'function' ? expand(node) : node
      return { ...resolved, props: { ...resolved.props, children: visit(resolved.props?.children) } }
    }
    return visit(root)
  }
  const navigate = path => calls.push(path)
  clickAll(resolve(React.createElement(SurfaceScaffold, { route: route('processes'), navigate })))
  assert.ok(calls.length >= 4, 'three tabs and the Board link navigate')
  assert.ok(calls.every(path => parsePath(path).ok), 'every navigation target is a valid route')
  assert.ok(calls.includes(`/w/${S.workspaceId}/l/${S.locationId}/processes?view=board`))
  calls.length = 0
  clickAll(resolve(React.createElement(AppsDirectory, { route: route('apps'), navigate })))
  assert.equal(calls.length, DSH_APP_PAGES.length + 3, 'the five DSH pages plus the three Apps tabs navigate')
  assert.ok(calls.every(path => parsePath(path).ok))
  calls.length = 0
  clickAll(resolve(React.createElement(RouteProblem, { result: { ok: false, reason: 'empty' }, navigate })))
  assert.deepEqual(calls, [buildPath({ ...S, surfaceId: 'inbox' })])
})

/* ── regressions found by LOOKING at screenshots (no automated check had caught them) ─────────────────────────────────────────────────── */

test('Board never scrolls the page around it: the first-column effect moves only the board row, not scrollIntoView on every ancestor', () => {
  const board = readFileSync(new URL('../web/src/studio/board.js', import.meta.url), 'utf8')
  assert.ok(!/\.scrollIntoView\(/.test(board), 'scrollIntoView() scrolls every scrollable ancestor: inside the HeyMogul outlet it hid the toolbar and projection bar on load')
  assert.match(board, /const row = rowRef\.current[\s\S]{0,400}row\.scrollBy\(\{ left: delta/)
})

test('project frame tabs carry a rounded-* class (the Studio button reset strips padding from any button without one) and real padding', () => {
  const frame = readFileSync(new URL('../web/src/studio/hm/project-frame.js', import.meta.url), 'utf8')
  const base = /const TAB_BASE = '([^']+)'/.exec(frame)[1]
  assert.match(base, /\brounded-lg\b/)
  assert.match(base, /\bpx-4\b/)
  assert.match(base, /\bmin-h-11\b/)
  assert.match(frame, /className: TAB_BASE \+/)
  // every plain <button> in the HeyMogul components states its own rounded-* so the reset cannot strip it
  for (const file of ['project-frame.js', 'scaffolds.js']) {
    const source = readFileSync(new URL(`../web/src/studio/hm/${file}`, import.meta.url), 'utf8')
    for (const match of source.matchAll(/h\('button',\s*\{([^}]*)\}/g)) {
      if (!/className/.test(match[1])) continue
      const named = /className: ([A-Z_]+)\b/.exec(match[1])
      const text = named === null ? match[1] : (new RegExp(`const ${named[1]} = [\`']([^\`']+)`).exec(source)?.[1] ?? match[1])
      assert.ok(/rounded-/.test(text) || /TAB_BASE|DISABLED_BUTTON|LINK|ACTION|BUTTON/.test(match[1]), `${file}: a button without rounded-*: ${match[1].slice(0, 90)}`)
    }
  }
})
