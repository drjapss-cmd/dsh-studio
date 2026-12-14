// P03A worker 2: the app-oriented rail (ONE registration + pinning contract for core, app-like and plugin apps) and the Studio destination mapping (Dashboard, Requirements, Test Cases,
// Releases, Projects, Analytics, Settings), with the keep-or-retire decision for the interim STUDIO account-menu group. Pure models, the real runtime against fakes, and source pins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { BUILTIN_APPS, APP_CONTRIBUTES, APP_PIN_NOTE, APP_PREFS_KEY, appShows, appTarget, appValidate, createAppRegistry } from '../web/src/studio/hm/app-registry.js'
import {
  CAPABILITY_ENTRIES, SETTINGS_SPLIT, STUDIO_MAPPINGS, capabilityReachability, studioGroupDecision,
} from '../web/src/studio/hm/capability-map.js'
import { ACCOUNT_MENU, CORE_RAIL, OVERFLOW_MODULES, STUDIO_GROUP_RETIRED, STUDIO_MENU } from '../web/src/studio/hm/nav.js'
import { NATIVE_PANELS, panelIdForSurface } from '../web/src/studio/hm/native-panels.js'
import { createHostBridge } from '../web/src/studio/hm/host-bridge.js'
import { railBadges } from '../web/src/studio/hm/fixtures.js'
import { projectFrameModel } from '../web/src/studio/hm/project-model.js'
import { railAccountModel } from '../web/src/studio/hm/rail-account.js'
import { railModelItems, railMoreAllRows, railMoreModel, railMorePick } from '../web/src/studio/hm/rail-model.js'
import { createRailRuntime } from '../web/src/studio/hm/rail-runtime.js'
import { createRailViews } from '../web/src/studio/hm/rail-views.js'
import { DSH_APP_PAGES, DSH_APP_SLUG, PROJECT_VIEWS, SURFACES, buildPath, legacyTabFor, navigablePaths, parsePath, routeNav } from '../web/src/studio/hm/routes.js'
import { accountModel } from '../web/src/studio/hm/shell-model.js'
import { appsDirectoryModel, scaffoldModel } from '../web/src/studio/hm/scaffold-model.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const noop = () => {}
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SCOPE = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const HASH = `#hm:${buildPath({ ...SCOPE, surfaceId: 'inbox' })}`
const at = (surfaceId, extra = {}) => buildPath({ ...SCOPE, surfaceId, ...extra })
const memory = (initial = {}) => { const data = new Map(Object.entries(initial)); return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => { data.set(key, String(value)) }, data } }
const ids = list => list.map(app => app.id)

/* ── 1. the registry / pinning contract ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('the registry registers the core apps, the app-like entries and the host rows through ONE contract; core apps are pinned by default, everything else starts in More', () => {
  const registry = createAppRegistry({ storage: memory() })
  const snap = registry.getSnapshot()
  assert.deepEqual(ids(snap.rail), CORE_RAIL.map(item => item.id), 'the rail holds exactly the six core apps by default')
  assert.deepEqual(ids(snap.more), ['analytics', 'drive', 'sites', 'knowledge', 'automation', 'plugins'])
  assert.deepEqual(ids(snap.apps), [...CORE_RAIL.map(item => item.id), 'analytics', 'drive', 'sites', 'knowledge', 'automation', 'plugins'])
  for (const app of snap.apps) assert.equal(appValidate(app), '', `${app.id} satisfies the same validation a third-party app must`)
  assert.deepEqual(BUILTIN_APPS.filter(app => app.pinnable !== true).map(app => app.id), ['automation', 'plugins'], 'only the host-owned rows are fixed in More ("Automation stays in More")')
  assert.deepEqual(OVERFLOW_MODULES.filter(entry => entry.id !== 'automation').map(entry => entry.id), ['sites', 'knowledge'].filter(id => registry.get(id) !== undefined))
  assert.deepEqual(['analytics', 'drive', 'sites', 'knowledge'].map(id => [id, registry.get(id).pinnable, registry.isPinned(id)]), [['analytics', true, false], ['drive', true, false], ['sites', true, false], ['knowledge', true, false]], 'Analytics, Drive, Sites and Knowledge CAN be pinned and are not by default (no new permanent Drive rail item)')
  assert.deepEqual(['drive', 'sites', 'knowledge', 'analytics'].map(id => [id, registry.get(id).stub === true]), [['drive', false], ['sites', true], ['knowledge', false], ['analytics', false]], 'Only Sites is still a labelled scaffold; Drive (the local canonical-records page), Knowledge (curated references to canonical artifacts) and Analytics (the original Insights page) are real pages')
  assert.match(registry.get('drive').hint, /Local records only, no external Drive/)
})

test('pin / unpin moves an app between the rail and More; rail ∪ More is always every app and the two never overlap (none is lost), through any sequence', () => {
  const registry = createAppRegistry({ storage: memory() })
  registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }, { id: 'acme-crm', label: 'Acme CRM', iconKey: 'Folder' }])
  const total = registry.getSnapshot().apps.length
  const universe = [...registry.getSnapshot().apps].map(app => app.id).sort()
  const moves = ['analytics', 'drive', 'chat', 'sites', 'panel:dsh-market', 'panel:acme-crm', 'knowledge', 'inbox', 'analytics', 'chat', 'apps', 'projects', 'plugins', 'automation', 'nope']
  for (const [index, id] of moves.entries()) {
    const result = index % 3 === 0 ? registry.unpin(id) : registry.pin(id)
    assert.deepEqual(Object.keys(result).sort(), ['ok', 'reason'])
    const { rail, more, apps } = registry.getSnapshot()
    assert.equal(apps.length, total)
    assert.deepEqual([...ids(rail), ...ids(more)].sort(), universe, `after ${index} nothing was lost`)
    assert.equal(ids(rail).filter(app => ids(more).includes(app)).length, 0, 'the rail and More never list the same app')
  }
  const fresh = createAppRegistry({ storage: memory() })
  assert.equal(fresh.pin('analytics').ok, true); assert.ok(ids(fresh.getSnapshot().rail).includes('analytics')); assert.ok(!ids(fresh.getSnapshot().more).includes('analytics'))
  assert.equal(fresh.unpin('analytics').ok, true); assert.ok(ids(fresh.getSnapshot().more).includes('analytics')); assert.ok(!ids(fresh.getSnapshot().rail).includes('analytics'))
  // unpinning a CORE app moves it to More, it is not lost
  fresh.unpin('chat')
  assert.ok(!ids(fresh.getSnapshot().rail).includes('chat') && ids(fresh.getSnapshot().more).includes('chat'))
  // host rows: not pinnable, a refusal that says why, and they stay in More
  for (const id of ['plugins', 'automation']) { const refused = fresh.pin(id); assert.equal(refused.ok, false); assert.match(refused.reason, /stays in More/); assert.ok(ids(fresh.getSnapshot().more).includes(id)) }
  assert.equal(fresh.pin('nope').ok, false)
})

test('the pin is a navigation PREFERENCE kept in the injected storage: it survives a new registry, a corrupt value is ignored, and a stored pin of an app that is not installed comes back with it', () => {
  const storage = memory()
  const first = createAppRegistry({ storage })
  first.pin('analytics'); first.unpin('chat')
  assert.deepEqual(JSON.parse(storage.data.get(APP_PREFS_KEY)), { analytics: true, chat: false })
  assert.equal(APP_PREFS_KEY, 'hm.rail.pins')
  const second = createAppRegistry({ storage })
  assert.ok(ids(second.getSnapshot().rail).includes('analytics') && !ids(second.getSnapshot().rail).includes('chat'))
  for (const junk of ['not json', '[1,2]', '{"analytics":"yes","chat":1}', 'null']) {
    const registry = createAppRegistry({ storage: memory({ [APP_PREFS_KEY]: junk }) })
    assert.deepEqual(ids(registry.getSnapshot().rail), CORE_RAIL.map(item => item.id), `junk "${junk}" falls back to the defaults`)
  }
  // plugin apps: pin, uninstall (panel gone), reinstall: the preference is still there
  const registry = createAppRegistry({ storage })
  registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }]); registry.pin('panel:dsh-market')
  registry.syncPanels([]); assert.equal(registry.get('panel:dsh-market'), undefined)
  registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }]); assert.equal(registry.isPinned('panel:dsh-market'), true)
  // a storage that throws never breaks the pin
  const broken = createAppRegistry({ storage: { getItem() { throw new Error('denied') }, setItem() { throw new Error('full') } } })
  assert.equal(broken.pin('analytics').ok, true); assert.ok(ids(broken.getSnapshot().rail).includes('analytics'))
  // subscribers hear a change once, not a no-op
  let heard = 0; const off = registry.subscribe(() => { heard += 1 }); registry.pin('sites'); registry.pin('sites'); assert.equal(heard, 1); off(); registry.unpin('sites'); assert.equal(heard, 1)
})

test('PINNING GRANTS NO AUTHORIZATION: no registry function checks or confers access, a pin changes only where an app is listed, and nothing but booleans is stored', () => {
  assert.match(APP_PIN_NOTE, /grants no access, permission or data/)
  const storage = memory()
  const registry = createAppRegistry({ storage })
  assert.deepEqual(Object.keys(registry).sort(), ['get', 'getSnapshot', 'isPinned', 'pin', 'register', 'subscribe', 'syncPanels', 'unpin', 'unregister'], 'the whole API: no grant / permit / authorize / allow')
  const before = Object.fromEntries(registry.getSnapshot().apps.map(app => [app.id, JSON.stringify(app)]))
  for (const id of ['analytics', 'drive', 'sites', 'knowledge', 'chat']) { registry.pin(id); registry.unpin(id); registry.pin(id) }
  const after = Object.fromEntries(registry.getSnapshot().apps.map(app => [app.id, JSON.stringify(app)]))
  assert.deepEqual(after, before, 'pinning never rewrites an app (no permission, route or capability changes)')
  assert.ok(Object.values(JSON.parse(storage.data.get(APP_PREFS_KEY))).every(value => typeof value === 'boolean'), 'the stored preference holds booleans only')
  assert.deepEqual([...storage.data.keys()], [APP_PREFS_KEY], 'one key: no grant, token or permission is written')
  // an app that wants to authorise itself is refused at registration
  for (const key of ['permissions', 'grants', 'authorize', 'authorization']) assert.match(appValidate({ id: 'x', label: 'X', surface: 'sites', [key]: ['all'] }), /may not carry/, key)
  // the source never touches a global store, window or network
  const source = read('web/src/studio/hm/app-registry.js')
  assert.ok(!/\blocalStorage\b|\bwindow\b|\bdocument\b|\bfetch\b|XMLHttpRequest|sessionStorage|indexedDB/.test(source.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'pure apart from the injected storage')
})

test('no app may introduce a competing Project / card / run / approval / document / evidence store: registration refuses it, and a plugin cannot call itself core or replace a built-in app', () => {
  const registry = createAppRegistry({ storage: memory() })
  for (const key of ['projects', 'cards', 'runs', 'approvals', 'documents', 'artifacts', 'evidence', 'store', 'stores']) {
    const result = registry.register({ id: `bad-${key}`, label: 'Bad', surface: 'sites', [key]: [] })
    assert.equal(result.ok, false, key); assert.match(result.reason, /contributes routes, panels and actions only/)
  }
  assert.equal(registry.get('bad-cards'), undefined)
  assert.equal(registry.register({ id: 'x', label: 'X' }).ok, false, 'an app opens something')
  assert.equal(registry.register({ id: 'x', label: 'X', surface: 'sites', panelId: 'p' }).ok, false, 'exactly one entry')
  assert.equal(registry.register({ id: 'bad id!', label: 'X', surface: 'sites' }).ok, false)
  assert.equal(registry.register({ id: 'x', label: ' ', surface: 'sites' }).ok, false)
  assert.equal(registry.register({ id: 'x', label: 'X', surface: 'sites', contributes: ['routes', 'store'] }).ok, false)
  assert.deepEqual(APP_CONTRIBUTES, ['routes', 'panels', 'actions'])
  assert.equal(registry.register({ id: 'chat', label: 'Chat', surface: 'chat' }).ok, false, 'a core id cannot be replaced')
  const ok = registry.register({ id: 'acme', label: 'Acme', iconKey: 'Folder', panelId: 'acme-panel', kind: 'core', owner: 'studio', contributes: ['routes', 'panels', 'actions'] })
  assert.equal(ok.ok, true)
  assert.deepEqual([registry.get('acme').kind, registry.get('acme').owner], ['plugin', 'plugin'], 'kind and owner are fixed to plugin')
  assert.ok(ids(registry.getSnapshot().more).includes('acme') && !registry.isPinned('acme'), 'a new third-party app starts in More; pinning is the person\'s choice')
  registry.pin('acme'); assert.ok(ids(registry.getSnapshot().rail).includes('acme'))
  registry.unregister('acme'); assert.equal(registry.get('acme'), undefined)
})

test('plugin panels (Plugin Market and any other) enter the SAME registry through syncPanels, only a real change notifies, and the apps open their host panel', () => {
  const registry = createAppRegistry({ storage: memory() })
  let heard = 0; registry.subscribe(() => { heard += 1 })
  registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market', order: 1 }])
  registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market', order: 9 }])
  assert.equal(heard, 1, 'an unchanged list is not a change')
  const market = registry.get('panel:dsh-market')
  assert.deepEqual([market.kind, market.owner, market.pinnable, market.panelId, market.iconKey], ['plugin', 'plugin', true, 'dsh-market', 'Puzzle'])
  assert.deepEqual(appTarget(market, SCOPE), { path: '', panelId: 'dsh-market', href: '#dsh-market' }, 'a plugin panel is selected on the host, no route is invented')
  registry.syncPanels([{ id: 'dsh-market', label: 'Marketplace' }]); assert.equal(registry.get('panel:dsh-market').label, 'Marketplace'); assert.equal(heard, 2)
  registry.syncPanels('junk'); assert.equal(registry.get('panel:dsh-market'), undefined)
})

test('every route app opens a REAL destination: its path parses in the scope, its panel is the host panel for that surface, and appShows lights only its own route', () => {
  const registry = createAppRegistry({ storage: memory() })
  for (const app of registry.getSnapshot().apps.filter(entry => entry.surface !== undefined)) {
    const target = appTarget(app, SCOPE)
    const route = parsePath(target.path)
    assert.equal(route.ok, true, app.id)
    assert.equal(route.surfaceId, app.surface)
    assert.equal(target.panelId, panelIdForSurface(app.surface), `${app.id}: the host panel`)
    assert.equal(target.href, `#hm:${target.path}`)
    assert.equal(appShows(app, route), true, `${app.id} shows its own route`)
    for (const other of registry.getSnapshot().apps.filter(entry => entry.surface !== undefined && entry.id !== app.id)) assert.equal(appShows(other, route), false, `${other.id} does not claim ${app.id}'s route`)
  }
  const analytics = parsePath(appTarget(registry.get('analytics'), SCOPE).path)
  assert.equal(legacyTabFor(analytics), 'analytics', 'Analytics opens the ORIGINAL Insights page, not a copy')
  assert.equal(routeNav(analytics).rail, 'apps')
  const drive = parsePath(appTarget(registry.get('drive'), SCOPE).path)
  assert.equal(drive.surface.status, 'shell'); assert.equal(drive.surface.phase, 'P03A', 'G5: Drive is a real page (client.src.js dispatches DrivePage), not a scaffold of a later prompt')
  assert.equal(scaffoldModel(drive), null, 'no placeholder is drawn for the real Drive page')
  assert.match(drive.surface.summary, /local records only: no external Drive connection and no upload/)
  assert.doesNotMatch(drive.surface.summary, /Proposed|scaffold/i)
  assert.equal(appTarget(registry.get('automation'), SCOPE).path, '', 'a host-entry app has no route of ours')
})

/* ── 2. the rail model and the More menu ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('the rail draws the registry\'s PINNED apps: default = the six (unchanged), a pinned app-like entry follows them, an unpinned core app is gone, and one item is aria-current at most', () => {
  assert.deepEqual(railModelItems({}).map(item => item.id), NATIVE_PANELS.map(panel => panel.id), 'no registry input: exactly the six, as before')
  const registry = createAppRegistry({ storage: memory() })
  registry.pin('analytics'); registry.pin('sites'); registry.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }]); registry.pin('panel:dsh-market'); registry.unpin('team')
  const route = parsePath(at('app-page', { params: { appSlug: DSH_APP_SLUG, page: 'insights' } }))
  const items = railModelItems({ route, apps: registry.getSnapshot().rail, scope: SCOPE, badges: railBadges() })
  assert.deepEqual(items.map(item => item.rail), ['inbox', 'chat', 'projects', 'processes', 'apps', 'analytics', 'sites', 'panel:dsh-market'])
  assert.deepEqual(items.filter(item => item.active).map(item => item.rail), ['analytics'], 'the Insights route lights Analytics only (not Apps too)')
  assert.deepEqual(items.map(item => item.index), items.map((_, index) => index))
  const analytics = items.find(item => item.rail === 'analytics')
  assert.deepEqual([analytics.href, analytics.appId, analytics.flyout, analytics.countText], [`#hm:${at('app-page', { params: { appSlug: DSH_APP_SLUG, page: 'insights' } })}`, 'analytics', false, ''])
  assert.equal(items.find(item => item.rail === 'panel:dsh-market').href, '#dsh-market')
  const apps = railModelItems({ route: parsePath(at('apps')), apps: registry.getSnapshot().rail, scope: SCOPE })
  assert.deepEqual(apps.filter(item => item.active).map(item => item.rail), ['apps'], 'the Apps destination still lights Apps')
  assert.deepEqual(railModelItems({ route: parsePath(at('sites')), apps: registry.getSnapshot().rail, scope: SCOPE }).filter(item => item.active).map(item => item.rail), ['sites'])
  assert.deepEqual(railModelItems({ route: parsePath(at('sites')), scope: SCOPE }).filter(item => item.active), [], 'unpinned Sites lights nothing (the rail does not claim what it does not hold)')
})

test('the More menu lists the apps the rail does not hold and ONE "Pin to rail" row; its list is menuitemcheckbox rows, closed it adds none; Drive says local records only', () => {
  const available = { available: true, reason: '' }
  const registry = createAppRegistry({ storage: memory() })
  const build = (open, apps = registry.getSnapshot().more.filter(app => app.owner === 'studio')) => railMoreModel({
    plugins: available, automation: available, browse: available, create: available, panels: [{ id: 'dsh-market', label: 'Plugin Market', available: true }], apps,
    pins: { open, items: registry.getSnapshot().apps.filter(app => app.pinnable).map(app => ({ id: app.id, label: app.label, pinned: registry.isPinned(app.id) })) },
  })
  const closed = build(false)
  assert.deepEqual(closed.rows.map(row => row.id), ['plugins', 'automation-tasks', 'panel:dsh-market', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'])
  assert.deepEqual(railMoreAllRows(closed).map(row => row.id), ['plugins', 'browse-plugins', 'create-plugin', 'automation-tasks', 'panel:dsh-market', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'])
  assert.match(closed.rows.find(row => row.id === 'app:drive').note, /^Canonical artifact library\. Local records only, no external Drive$/, 'Drive is a real local page, not labelled a preview, and says there is no external Drive')
  assert.match(closed.rows.find(row => row.id === 'app:sites').note, /^Preview\. /, 'a scaffold destination is still labelled a preview')
  assert.doesNotMatch(closed.rows.find(row => row.id === 'app:analytics').note, /Preview/, 'Analytics is the real original page, not a stub')
  const open = build(true)
  const group = open.rows.find(row => row.id === 'pin-to-rail').group
  assert.equal(group.open, true); assert.equal(group.note, APP_PIN_NOTE)
  assert.deepEqual(group.rows.map(row => row.id), ['pin:inbox', 'pin:chat', 'pin:projects', 'pin:processes', 'pin:team', 'pin:apps', 'pin:analytics', 'pin:drive', 'pin:sites', 'pin:knowledge'], 'every PINNABLE app; the host rows Plugins / Automation tasks are not listed')
  assert.deepEqual(group.rows.map(row => [row.id, row.checked, row.iconKey]).slice(4, 8), [['pin:team', true, 'Check'], ['pin:apps', true, 'Check'], ['pin:analytics', false, 'Plus'], ['pin:drive', false, 'Plus']])
  assert.ok(group.rows.every(row => row.disabled === false && row.appId !== undefined))
  assert.deepEqual(railMoreAllRows(open).filter(row => row.id.startsWith('pin:')).length, group.rows.length)
  assert.equal(railMorePick(open, 'pin:analytics').appId, 'analytics'); assert.equal(railMorePick(closed, 'pin:analytics'), null, 'a closed list cannot be picked from')
  assert.equal(railMoreModel({ plugins: available, automation: available, browse: available, create: available }).rows.length, 2, 'no apps and no pins: unchanged (Plugins + Automation tasks)')
})

test('the More view: an app row is a menuitem with its note, "Pin to rail" is a button with aria-expanded / aria-controls, the list is a group of menuitemcheckbox rows with aria-checked, 44px rows, dark partners', () => {
  const views = createRailViews({ hostReact: React })
  const available = { available: true, reason: '' }
  const model = open => railMoreModel({ plugins: available, automation: available, browse: available, create: available, apps: [{ id: 'drive', label: 'Drive', iconKey: 'HardDrive', hint: 'Proposed library. Local records only', stub: true }], pins: { open, items: [{ id: 'analytics', label: 'Analytics', pinned: true }, { id: 'drive', label: 'Drive', pinned: false }] } })
  const closed = renderToStaticMarkup(h(views.RailMoreMenu, { model: model(false), theme: 'light', onPick: noop }))
  assert.match(closed, /data-hm-more-row="app:drive"[^>]*role="menuitem"|role="menuitem"[^>]*data-hm-more-row="app:drive"/)
  assert.match(closed, /Preview\. Proposed library\. Local records only/)
  assert.match(closed, /<button[^>]*aria-expanded="false"[^>]*data-hm-more-row="pin-to-rail"|<button[^>]*data-hm-more-row="pin-to-rail"[^>]*aria-expanded="false"/)
  assert.ok(!closed.includes('data-hm-pin-list') && !closed.includes('menuitemcheckbox'))
  const open = renderToStaticMarkup(h(views.RailMoreMenu, { model: model(true), theme: 'dark', onPick: noop }))
  assert.match(open, /aria-expanded="true"/); assert.match(open, /aria-controls="hm-rail-pins"/); assert.match(open, /id="hm-rail-pins" role="group" aria-label="Pin to rail" data-hm-pin-list=""/)
  assert.deepEqual([...open.matchAll(/role="menuitemcheckbox"[^>]*aria-checked="(true|false)"/g)].map(match => match[1]), ['true', 'false'])
  assert.match(open, new RegExp(APP_PIN_NOTE.replace(/\./g, '\\.')))
  for (const button of open.match(/<button\b[^>]*data-hm-more-row[^>]*>/g)) { assert.match(button, /rounded-xl/); assert.match(button, /min-h-\[44px\]/); assert.match(button, /focus-visible:ring-2/) }
  assert.match(open, /dark:text-slate-/)
})

/* ── 3. the runtime: what a rail click, a More pick and a pin DO ────────────────────────────────────────────────────────────────────────────────── */

function runtimeEnv({ storage = memory(), panels = [], layoutRecorder = [], width = 1440 } = {}) {
  const real = createHostBridge()
  const layout = { selectPanel: (...args) => { layoutRecorder.push(['selectPanel', ...args]) }, toggleSidebar: noop }
  real.provide('layout', () => layout)
  const doc = { body: {}, documentElement: { style: { setProperty: noop, removeProperty: noop } }, querySelector: () => null, addEventListener: noop, removeEventListener: noop }
  const win = { innerWidth: width, innerHeight: 900, location: { hash: HASH }, document: doc, addEventListener: noop, removeEventListener: noop, setInterval: () => 1, clearInterval: noop, setTimeout: () => 1, clearTimeout: noop, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ backgroundColor: '' }) }
  const store = { getSnapshot: () => panels, subscribe: () => () => {} }
  const runtime = createRailRuntime({ hostReact: { ...React, useLayoutEffect: undefined }, ReactDOM: { createPortal: node => h('div', { 'data-portal': '' }, node) }, bridge: real, win, doc, storage, badges: railBadges(), pluginPanels: store })
  return { runtime, win, layoutRecorder, storage }
}
const click = (item, runtime, Wrapper) => item
const rowsOf = html => [...html.matchAll(/data-hm-more-row="([^"]+)"/g)].map(match => match[1])
const railOf = html => [...html.matchAll(/data-hm-rail-item="([^"]+)"/g)].map(match => match[1])

test('runtime: pinning from More puts the app on the rail (and removes its More row), unpinning puts it back; the menu stays open, the preference is stored, and every app stays reachable', () => {
  const { runtime, storage } = runtimeEnv({ panels: [{ id: 'dsh-market', label: 'Plugin Market', order: 1 }] })
  runtime.apps.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }])
  const Wrapper = runtime.makeWrapper(props => h('aside', null, 'host'))
  const draw = () => renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false }))
  assert.deepEqual(railOf(draw()).filter(id => id !== 'more' && id !== 'account'), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps'])
  runtime.more.toggle({ detail: 1 })
  let model = runtime.more.modelFor(false)
  assert.deepEqual(model.rows.map(row => row.id), ['plugins', 'automation-tasks', 'panel:dsh-market', 'app:analytics', 'app:drive', 'app:sites', 'app:knowledge', 'pin-to-rail'])
  runtime.more.pick(model, 'pin-to-rail')
  assert.equal(runtime.more.pinsOpen(), true)
  model = runtime.more.modelFor(false)
  assert.equal(model.rows.find(row => row.id === 'pin-to-rail').group.open, true)
  runtime.more.pick(model, 'pin:analytics'); runtime.more.pick(model, 'pin:panel:dsh-market'); runtime.more.pick(model, 'pin:drive')
  assert.equal(runtime.more.state().open, true, 'the menu stays open while pinning')
  assert.deepEqual(railOf(draw()).filter(id => id !== 'more' && id !== 'account'), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'analytics', 'drive', 'panel:dsh-market'])
  model = runtime.more.modelFor(false)
  assert.deepEqual(model.rows.filter(row => row.id.startsWith('app:') || row.id.startsWith('panel:')).map(row => row.id), ['app:sites', 'app:knowledge'], 'pinned apps leave the More list (the plugin panel row too)')
  assert.deepEqual(JSON.parse(storage.data.get(APP_PREFS_KEY)), { analytics: true, 'panel:dsh-market': true, drive: true })
  runtime.more.pick(model, 'pin:analytics')
  assert.ok(!railOf(draw()).includes('analytics')); assert.ok(runtime.more.modelFor(false).rows.some(row => row.id === 'app:analytics'), 'unpinned: back in More, not lost')
  // closing the menu closes the pin list
  runtime.more.toggle({ detail: 1 }); assert.equal(runtime.more.pinsOpen(), false)
})

test('runtime: a More app row opens the app (the address moves, the host shows the app\'s panel), a pinned rail item does the same, Chat opens the host Conversation, a plugin panel is just selected', () => {
  const { runtime, win, layoutRecorder } = runtimeEnv()
  runtime.apps.syncPanels([{ id: 'dsh-market', label: 'Plugin Market' }])
  runtime.more.toggle({ detail: 1 })
  const pick = id => runtime.more.pick(runtime.more.modelFor(false), id)
  pick('app:analytics')
  assert.equal(win.location.hash, `#hm:${at('app-page', { params: { appSlug: DSH_APP_SLUG, page: 'insights' } })}`)
  assert.deepEqual(layoutRecorder.splice(0), [['selectPanel', 'hm-apps']], 'Insights is rendered by the Apps panel (the original page)')
  assert.equal(runtime.more.state().open, false)
  runtime.more.toggle({ detail: 1 }); pick('app:drive')
  assert.equal(win.location.hash, `#hm:${at('drive')}`); assert.deepEqual(layoutRecorder.splice(0), [['selectPanel', 'studio']], 'a destination with no rail item lives in the fallback Studio panel')
  runtime.more.toggle({ detail: 1 }); pick('app:sites'); assert.equal(win.location.hash, `#hm:${at('sites')}`); layoutRecorder.length = 0
  runtime.apps.unpin('chat')
  runtime.more.toggle({ detail: 1 }); pick('app:chat')
  assert.equal(win.location.hash, `#hm:${at('chat')}`); assert.deepEqual(layoutRecorder.splice(0), [['selectPanel', null]], 'Chat IS the host Conversation')
  // a plugin panel app opened from the registry is selected, no route
  runtime.apps.pin('panel:dsh-market')
  const before = win.location.hash
  const Wrapper = runtime.makeWrapper(() => h('aside', null, 'host'))
  assert.match(renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: false })), /data-hm-rail-item="panel:dsh-market"/)
  assert.equal(win.location.hash, before)
})

test('the phone bar holds the six core apps only: a pinned non-core app is listed in the bar\'s More, an unpinned core app moves there too, nothing is lost', () => {
  const { runtime } = runtimeEnv({ width: 390 })
  runtime.apps.pin('analytics'); runtime.apps.unpin('team')
  const bar = runtime.more.modelFor(false, 'bar')
  assert.ok(['app:analytics', 'app:team', 'app:drive', 'app:sites', 'app:knowledge'].every(id => bar.rows.some(row => row.id === id)), bar.rows.map(row => row.id).join(','))
  assert.ok(!bar.rows.some(row => ['app:inbox', 'app:chat', 'app:projects', 'app:processes', 'app:apps'].includes(row.id)), 'the pinned core apps are on the bar, not in its More')
  const rail = runtime.more.modelFor(false)
  assert.ok(rail.rows.some(row => row.id === 'app:team') && !rail.rows.some(row => row.id === 'app:analytics'), 'on the desktop rail the pinned Analytics is on the rail itself')
  const Wrapper = runtime.makeWrapper(() => h('aside', null, 'host'))
  const phone = renderToStaticMarkup(h(Wrapper, { collapsed: false, width: 280, drawer: true }))
  assert.deepEqual([...phone.matchAll(/data-hm-bottom-item="([^"]+)"/g)].map(match => match[1]), ['inbox', 'chat', 'projects', 'processes', 'apps', 'more'], 'only the pinned core apps, then More: no extra app on the bar')
})

/* ── 4. destinations: titles, highlights and the three settings ─────────────────────────────────────────────────────────────────────────────────── */

test('routeNav: every mapped destination has its own title and highlight; Dashboard = "Dashboard" with the DSH Delivery highlight, a Project Overview = "Overview" with Projects highlighted', () => {
  const nav = path => routeNav(parsePath(path))
  assert.deepEqual(nav(at('app-page', { params: { appSlug: DSH_APP_SLUG, page: 'dashboard' } })), { title: 'Dashboard', rail: 'apps' })
  assert.deepEqual(DSH_APP_PAGES.map(entry => nav(at('app-page', { params: { appSlug: DSH_APP_SLUG, page: entry.page } })).title), ['Dashboard', 'Requirements', 'Test Cases', 'Releases', 'Insights'])
  assert.deepEqual(nav(at('project', { params: { projectId: 'proj-runtime' } })), { title: 'Overview', rail: 'projects' })
  assert.deepEqual(nav(at('project', { params: { projectId: 'proj-runtime' }, query: { view: 'overview' } })), { title: 'Overview', rail: 'projects' })
  const titles = Object.fromEntries(PROJECT_VIEWS.map(view => [view, nav(at('project', { params: { projectId: 'proj-runtime' }, query: { view } })).title]))
  assert.deepEqual(titles, { overview: 'Overview', board: 'Board', 'work-items': 'Work items', runs: 'Runs & Handoffs', artifacts: 'Artifacts', decisions: 'Decisions' })
  const frame = projectFrameModel(parsePath(at('project', { params: { projectId: 'proj-runtime' } })), { projects: [] })
  assert.deepEqual(frame.tabs.map(tab => tab.label), Object.values(titles), 'the Project header titles are the same words as the nav titles')
  assert.deepEqual(nav(at('projects')), { title: 'Projects', rail: 'projects' })
  assert.deepEqual(nav(at('drive')), { title: 'Drive', rail: 'drive' })
  assert.deepEqual(routeNav(null), { title: '', rail: '' }); assert.deepEqual(routeNav({ ok: false }), { title: '', rail: '' })
})

test('Studio Settings, Project settings and the host\'s Workspace Settings are THREE distinct destinations (route, title, nav state); Project settings is an action, not a seventh tab; Agents settings live under Settings', () => {
  const split = Object.fromEntries(Object.entries(SETTINGS_SPLIT).map(([key, entry]) => [key, { route: parsePath(entry.path), title: entry.title }]))
  for (const [key, entry] of Object.entries(split)) { assert.equal(entry.route.ok, true, `${key} parses`); assert.equal(routeNav(entry.route).title, entry.title, `${key} title`) }
  assert.deepEqual([split.studio, split.workspace, split.project].map(entry => entry.route.path).sort(), [...new Set([split.studio, split.workspace, split.project].map(entry => entry.route.path))].sort(), 'three different addresses')
  assert.deepEqual([split.studio, split.workspace, split.project].map(entry => routeNav(entry.route).title), ['Studio Settings', 'Workspace Settings', 'Project settings'])
  assert.equal(split.project.route.surfaceId, 'project'); assert.equal(split.project.route.query.view, 'settings', 'the Project settings view survives route parsing')
  assert.equal(PROJECT_VIEWS.includes('settings'), false, 'the six product tabs stay six: settings is not one of them')
  assert.equal(split.workspace.route.query.group, 'workspaces'); assert.equal(split.workspace.route.query.section, 'host')
  assert.equal(split.agents.route.query.section, 'agents', 'roles, Jobs, routing and capacity: Settings → Agents')
  for (const entry of [split.studio, split.workspace, split.agents]) assert.equal(legacyTabFor(entry.route), 'settings', 'the global ones render the Settings page, not a Project page')
  assert.equal(legacyTabFor(split.project.route), '', 'Project settings is not the global Settings page')
  // the host pane never claims to be project-scoped; the Studio page titles do not say "Project"
  assert.ok(!/project/i.test(split.studio.title) && !/project/i.test(split.workspace.title))
  // the account rows: the DSH Workspace Settings row is the host's workspaces pane, Studio Settings is the Studio page
  const workspaceRow = ACCOUNT_MENU.find(row => row.id === 'workspace-settings'); const studioRow = STUDIO_MENU.find(row => row.id === 'studio-settings')
  assert.deepEqual(workspaceRow.query, { section: 'host', group: 'workspaces' }); assert.equal(studioRow.query, undefined)
  assert.notEqual(routeNav(parsePath(buildPath({ ...SCOPE, surfaceId: workspaceRow.surface, query: workspaceRow.query }))).title, routeNav(parsePath(buildPath({ ...SCOPE, surfaceId: studioRow.surface }))).title)
  assert.equal(workspaceRow.label, 'Workspace Settings', 'the pre-existing row keeps its name')
})

test('the Drive destination exists, is labelled honestly (a stub: local records only, no external Drive connection or upload) and is reachable from More only (no permanent top-level rail item)', () => {
  const route = parsePath(at('drive'))
  assert.equal(route.ok, true); assert.equal(panelIdForSurface('drive'), 'studio')
  assert.ok(!CORE_RAIL.some(item => item.id === 'drive') && !NATIVE_PANELS.some(panel => panel.rail === 'drive'), 'not a permanent top-level rail item')
  assert.equal(navigablePaths(SCOPE).drive, at('drive'))
  assert.equal(SURFACES.filter(surface => surface.id === 'drive').length, 1)
  assert.match(route.surface.summary, /local records only/)
  assert.equal(createAppRegistry({ storage: memory() }).isPinned('drive'), false)
})

/* ── 5. the seven mappings: regression verification + the STUDIO keep-or-retire decision ───────────────────────────────────────────────────────── */

const mapControls = (over = {}) => {
  const account = railAccountModel({ published: null, hash: HASH })
  return {
    parsePath, legacyTabFor,
    appsPages: appsDirectoryModel(SCOPE).cards.flatMap(card => card.pages),
    accountPaths: account.rows.filter(row => row.kind === 'navigate').map(row => row.path),
    railItems: NATIVE_PANELS,
    projectTabs: projectFrameModel(parsePath(at('project', { params: { projectId: 'proj-runtime' } })), { projects: [] }).tabs,
    settingsNavIds: CAPABILITY_ENTRIES.filter(entry => entry.kind === 'section').map(entry => entry.key),
    ...over,
  }
}

test('MAPPING REGRESSION: each of the seven Studio destinations is reachable for real: the route parses, its page renders (dispatch), title + highlight are its own, and a real control opens it', () => {
  assert.deepEqual(STUDIO_MAPPINGS.map(mapping => mapping.id), ['dashboard', 'requirements', 'cases', 'releases', 'projects', 'analytics', 'settings'])
  const page = read('client.src.js')
  const apps = appsDirectoryModel(SCOPE).cards[0].pages
  const registry = createAppRegistry({ storage: memory() })
  const account = railAccountModel({ published: null, hash: HASH }).rows.filter(row => row.kind === 'navigate').map(row => parsePath(row.path.replace(/^#hm:/, '')))
  const result = {}
  for (const mapping of STUDIO_MAPPINGS) {
    const route = parsePath(mapping.path)
    assert.equal(route.ok, true, `${mapping.id}: path parses`)
    assert.equal(legacyTabFor(route), mapping.tab === 'projects' ? 'projects' : mapping.tab, `${mapping.id}: the original page renders it`)
    const nav = routeNav(route)
    assert.equal(nav.title, mapping.title, `${mapping.id}: title`); assert.equal(nav.rail, mapping.highlight, `${mapping.id}: highlight`)
    const same = other => other.ok === true && other.surfaceId === route.surfaceId && JSON.stringify(other.params) === JSON.stringify(route.params) && JSON.stringify(other.query) === JSON.stringify(route.query)
    for (const control of mapping.controls) {
      const found = {
        apps: apps.some(entry => same(parsePath(entry.path))),
        account: account.some(same),
        rail: NATIVE_PANELS.some(panel => same(parsePath(at(panel.surface)))),
        more: ids(registry.getSnapshot().more).some(id => registry.get(id).surface !== undefined && same(parsePath(appTarget(registry.get(id), SCOPE).path))),
      }[control]
      assert.equal(found, true, `${mapping.id}: control "${control}" opens it`)
    }
    result[mapping.id] = { title: nav.title, highlight: nav.rail, controls: mapping.controls.join('+'), scope: mapping.scope, projection: mapping.projection.state }
  }
  // the page dispatch behind each tab (same pins as the capability-preservation test)
  for (const [component, tab] of [['DashboardPage', 'dashboard'], ['RequirementsPage', 'requirements'], ['CasesPage', 'cases'], ['ReleasesPage', 'releases'], ['AnalyticsPage', 'analytics']]) assert.match(page, new RegExp(`tab === '${tab}'\\s*\\? h\\(${component},`), tab)
  assert.deepEqual(result, {
    dashboard: { title: 'Dashboard', highlight: 'apps', controls: 'apps+account', scope: 'global', projection: 'verified' },
    requirements: { title: 'Requirements', highlight: 'apps', controls: 'apps', scope: 'global', projection: 'verified' },
    cases: { title: 'Test Cases', highlight: 'apps', controls: 'apps', scope: 'global', projection: 'verified' },
    releases: { title: 'Releases', highlight: 'apps', controls: 'apps', scope: 'global', projection: 'verified' },
    projects: { title: 'Projects', highlight: 'projects', controls: 'rail', scope: 'global', projection: 'verified' },
    analytics: { title: 'Insights', highlight: 'apps', controls: 'apps+more', scope: 'global', projection: 'none' },
    settings: { title: 'Studio Settings', highlight: '', controls: 'account', scope: 'global', projection: 'verified' },
  })
})

test('scope honesty: the original global destinations take NO project filter (nothing is fabricated), Requirements add no `requirement` card type, and no universal Project tab appears for Dashboard / Settings / Releases / Test Cases / Requirements / Projects / Analytics', () => {
  for (const mapping of STUDIO_MAPPINGS.filter(entry => entry.scope === 'global')) {
    const route = parsePath(mapping.path)
    const filtered = parsePath(`${mapping.path}${mapping.path.includes('?') ? '&' : '?'}project=proj-runtime&view=board&projectId=proj-runtime`)
    if (route.surfaceId === 'app-page') assert.ok(!('project' in filtered.query) && !('projectId' in filtered.query), `${mapping.id}: a project filter is dropped by the route, never honoured as if the data were scoped`)
  }
  assert.equal(STUDIO_MAPPINGS.find(entry => entry.id === 'requirements').projection.cardType, false, 'Requirements map onto request / plan / Brief / traceability; no new canonical `requirement` card type')
  const card = read('src/host/card-contract.js')
  assert.ok(!/ITEM_KINDS[^\n]*'requirement'/.test(card) || /LEGACY/.test(card), 'the canonical kinds hold no `requirement` (legacy mapping only)')
  assert.equal(STUDIO_MAPPINGS.find(entry => entry.id === 'releases').projection.template, 'software_delivery', 'Releases are software-template behaviour only')
  assert.equal(STUDIO_MAPPINGS.find(entry => entry.id === 'analytics').projection.state, 'none', 'no project-filtered Analytics is offered: the data is global')
  const frame = projectFrameModel(parsePath(at('project', { params: { projectId: 'proj-runtime' } })), { projects: [] })
  const labels = frame.tabs.map(tab => tab.label.toLowerCase())
  for (const banned of ['dashboard', 'settings', 'requirements', 'test cases', 'releases', 'projects', 'analytics', 'insights']) assert.ok(!labels.includes(banned), `no universal "${banned}" Project tab`)
  assert.deepEqual(frame.tabs.map(tab => tab.label), ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions'])
  assert.equal(frame.tabs.length, 6)
})

test('STUDIO GROUP DECISION: KEEP. Every mapped projection is now implemented, but the group is still the ONLY door to Studio Settings (and its 20 sections) once Workspace Settings is the DSH host\'s pane; the decision is computed, and retirement would remove ONLY the STUDIO rows', () => {
  assert.equal(STUDIO_GROUP_RETIRED, false)
  // the counterfactual: the account menu WITHOUT the STUDIO group (the registry's More holds Analytics)
  const without = railAccountModel({ published: null, hash: HASH, studio: false })
  assert.deepEqual(without.sections.map(section => section.id), ['persona', 'settings', 'modules', 'help', 'footer'], 'retiring removes only the STUDIO section')
  assert.deepEqual(without.rows.filter(row => row.kind === 'navigate').map(row => row.key), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'sites', 'knowledge'], 'every pre-existing row and module is untouched')
  const reach = capabilityReachability(mapControls({ accountPaths: without.rows.filter(row => row.kind === 'navigate').map(row => row.path) }))
  const lost = reach.gaps.map(gap => gap.id).sort()
  assert.deepEqual(lost, ['section:access', 'section:agents', 'section:alerts', 'section:board', 'section:columns', 'section:costs', 'section:docs', 'section:domains', 'section:environments', 'section:experts', 'section:github', 'section:health', 'section:ldap', 'section:projects', 'section:regulated', 'section:skills', 'section:storage', 'section:teams', 'section:testing', 'section:v8registry', 'tab:dashboard', 'tab:settings'].sort(), 'without the STUDIO group the Settings page and its 20 sections have NO account door (and Dashboard loses its recorded account control)')
  assert.ok(reach.reachable.length === 28 - lost.length && !reach.gaps.some(gap => gap.reason === 'no-page-renders-it' || gap.reason === 'path-does-not-parse'), 'every page still renders and parses')
  const dashboardRoute = parsePath(STUDIO_MAPPINGS.find(entry => entry.id === 'dashboard').path)
  assert.ok(appsDirectoryModel(SCOPE).cards[0].pages.some(entry => parsePath(entry.path).query.view === dashboardRoute.query.view && parsePath(entry.path).params.page === 'dashboard'), 'Dashboard itself stays one click from Apps → DSH Delivery')
  const decision = studioGroupDecision({ reachability: reach })
  assert.equal(decision.retire, false)
  assert.deepEqual(decision.blockers.map(blocker => blocker.id), ['reachability'], 'projections no longer block; the orphaned Studio Settings door does')
  // the decision flips only when nothing is pending AND nothing is orphaned (mutation: the rule is real)
  const allDone = STUDIO_MAPPINGS.map(mapping => ({ ...mapping, projection: { ...mapping.projection, state: mapping.projection.state === 'pending' ? 'verified' : mapping.projection.state } }))
  assert.equal(studioGroupDecision({ mappings: allDone, reachability: { gaps: [] } }).retire, true)
  assert.equal(studioGroupDecision({ mappings: allDone, reachability: reach }).retire, false, 'a verified projection does not retire the group while Studio Settings would be orphaned')
  assert.equal(studioGroupDecision({ mappings: STUDIO_MAPPINGS, reachability: { gaps: [] } }).retire, true, 'with every projection verified, only an orphan-free menu could retire the group')
  const pending = STUDIO_MAPPINGS.map(mapping => (mapping.id === 'cases' ? { ...mapping, projection: { ...mapping.projection, state: 'pending' } } : mapping))
  assert.equal(studioGroupDecision({ mappings: pending, reachability: { gaps: [] } }).retire, false, 'one pending projection keeps the group (mutation: the rule is real)')
  // the rows themselves: both are plain navigate rows to the preserved pages (nothing was rebuilt)
  assert.deepEqual(STUDIO_MENU.map(row => [row.id, row.surface]), [['dashboard', 'app-page'], ['studio-settings', 'workspace-settings']])
  assert.equal(railAccountModel({ published: null, hash: HASH }).sections.some(section => section.id === 'studio'), true, 'kept')
})

test('B1 (phone): the phone account menu now carries the STUDIO rows (Dashboard, Studio Settings) after the four DSH rows; retiring removes only them; the DSH rows are intact at every width', () => {
  const phone = accountModel({})
  assert.deepEqual(phone.rows.map(row => row.id), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings'])
  assert.deepEqual(phone.rows.filter(row => row.group === 'studio').map(row => row.label), ['Dashboard', 'Studio Settings'])
  assert.deepEqual(accountModel({ studio: false }).rows.map(row => row.id), ACCOUNT_MENU.map(row => row.id), 'retired: exactly the pre-existing four')
  assert.deepEqual(phone.groups, ['persona', 'settings'], 'no new group id: the phone menu draws them in its settings group')
  assert.ok(phone.rows.every(row => row.result === 'navigate' && row.surface && row.hint))
  // the rail menu splits them into its own STUDIO section and does not repeat them in the DSH rows
  const rail = railAccountModel({ published: null, hash: HASH })
  assert.deepEqual(rail.sections.find(section => section.id === 'settings').rows.map(row => row.key), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings'])
  assert.deepEqual(rail.sections.find(section => section.id === 'studio').rows.map(row => row.key), ['dashboard', 'studio-settings'])
})

test('size and scope pins: the registry is the only new shipped module, the rail views name no host action, and no destination file was given a store', () => {
  const runtime = read('web/src/studio/hm/rail-runtime.js')
  assert.match(runtime, /createAppRegistry\(\{ storage \}\)/); assert.match(runtime, /registry\.syncPanels/)
  assert.ok(!/localStorage\.(set|get)Item/.test(runtime), 'the runtime reads and writes the preference only through the registry')
  const views = read('web/src/studio/hm/rail-views.js')
  assert.ok(!/registry|pluginNavigation|selectPanel/.test(views.replace(/\/\*[^]*?\*\//g, '')), 'the views draw a model; the container runs the action')
  for (const file of ['capability-map.js', 'routes.js']) assert.ok(!/localStorage|indexedDB|fetch\(/.test(read(`web/src/studio/hm/${file}`)))
})

test('phone More: the inline Plugins group opens ONLY from its chevron / ArrowRight, never on hover (a tap fires mouseenter first and the bottom-anchored menu would grow under the finger); the desktop popover still opens on hover', () => {
  const views = createRailViews({ hostReact: React })
  const available = { available: true, reason: '' }
  const model = railMoreModel({ plugins: available, automation: available, browse: available, create: available })
  const walk = (node, visit) => { if (node === null || typeof node !== 'object') return; visit(node); for (const child of [].concat(node.props?.children ?? [])) walk(child, visit) }
  const find = (tree, test) => { let found = null; walk(tree, node => { if (found === null && test(node)) found = node }); return found }
  const calls = []
  const bar = views.RailMoreMenu({ model, theme: 'light', placement: { kind: 'bar', right: 8, bottomOffset: 8 }, onPick: noop, onSubmenu: (...args) => calls.push(args), submenu: false })
  assert.equal(find(bar, node => node.props?.['data-hm-more-group'] === 'plugins').props.onMouseEnter, undefined, 'phone: no hover-open on the group')
  assert.equal(find(bar, node => node.props?.['data-hm-more-row'] === 'automation-tasks').props.onMouseEnter, undefined)
  find(bar, node => node.props?.['data-hm-more-chevron'] === 'plugins').props.onClick(); assert.deepEqual(calls.at(-1), [true, ''], 'the chevron still opens it')
  const rail = views.RailMoreMenu({ model, theme: 'light', onPick: noop, onSubmenu: (...args) => calls.push(args), submenu: false })
  assert.equal(typeof find(rail, node => node.props?.['data-hm-more-group'] === 'plugins').props.onMouseEnter, 'function', 'desktop: hover still opens the popover')
})
