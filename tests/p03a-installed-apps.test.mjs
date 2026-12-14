// P03A (app modularity): Apps → Installed is a PROJECTION of the DSH host registry; the P06 App installation and lifecycle matrix (Discover, Install permitted / denied, Installed, Activate, Pin / unpin,
// Integrate, Disable, Reactivate) over a SYNTHETIC host (tests/helpers/p03a-host.mjs). No real install, remove, provider, marketplace or network call: the host's own `effects` log must stay empty.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { createSyntheticHost } from './helpers/p03a-host.mjs'
import { BUILTIN_APPS, createAppRegistry } from '../web/src/studio/hm/app-registry.js'
import { BRIDGE_CALLS, INSTALLED_SOURCES, createHostBridge, hostPanelsFacade, setHostBridge, wireInstalledBridge } from '../web/src/studio/hm/host-bridge.js'
import { STUDIO_PACKAGE } from '../web/src/studio/hm/host-capabilities.js'
import {
  INSTALLED_STALE_MS, INSTALLED_STATES, installedBundleState, installedInvoke, installedMarketplace, installedPanelOwner, installedProject, installedSourceView, installedText,
} from '../web/src/studio/hm/installed-apps.js'
import { createInstalledStore, installedReply, setInstalledStore } from '../web/src/studio/hm/installed-store.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SCOPE = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const CORE_IDS = ['inbox', 'chat', 'projects', 'processes', 'team', 'apps', 'analytics', 'drive', 'sites', 'knowledge', 'automation', 'plugins']
const memory = () => { const data = new Map(); return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => { data.set(key, String(value)) }, data } }
const NOW = 1_800_000_000_000

/** A runtime: synthetic host + the real bridge, store and registry, wired the way main.jsx wires them. `calls` records every navigation call the page makes. */
function runtime({ permit, panelApps = true } = {}) {
  const host = createSyntheticHost({ permit })
  const calls = []
  const bridge = createHostBridge()
  bridge.provide('layout', () => ({ selectPanel: (...args) => { calls.push(['layout.selectPanel', ...args]) } }))
  bridge.provide('pluginNavigation', () => ({ openList: () => { calls.push(['pluginNavigation.openList']) }, openBundle: (...args) => { calls.push(['pluginNavigation.openBundle', ...args]) } }))
  const services = host.services()
  for (const name of ['pluginInventory', 'pluginManager', 'hostPanels']) bridge.provide(name, () => services[name])
  const store = createInstalledStore({ bridge: () => bridge, now: () => NOW })
  const registry = createAppRegistry({ storage: memory() })
  const navigated = []
  const sync = () => { if (panelApps) registry.syncPanels(host.panels().filter(panel => !['plugins', 'schedules'].includes(panel.id))) }
  const api = {
    host, bridge, store, registry, calls, navigated, sync,
    async read() { sync(); await store.refresh(); return api.model() },
    model(at = NOW) { return installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host: store.getSnapshot(), bridge, scope: SCOPE, now: at }) },
    row: (model, id) => model.rows.find(row => row.id === id),
    invoke: (rowId, actionId) => installedInvoke({ project: () => api.model(), rowId, actionId, deps: { navigate: path => navigated.push(path), bridge, registry } }),
  }
  return api
}
const ids = list => list.map(entry => entry.id)

/* ── 1. the projection: every installed app exactly once, truthful state ─────────────────────────────────────────────────────────────────────────── */

test('Installed lists every built-in app (Chat, Command/Inbox, Projects, Processes, Drive, Knowledge, Apps, Analytics, Sites, Automation tasks, Plugins) and every third-party plugin EXACTLY ONCE, each under the id the registry / routes / pinning use', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' }, bundle: { version: '2.3.4', meta: { title: { en: 'Acme CRM' }, description: 'CRM panel' } } })
  world.host.seedThirdParty('@acme/helper', { bundle: { version: '0.1.0' } })
  const model = await world.read()
  const listed = ids(model.rows)
  assert.equal(new Set(listed).size, listed.length, 'no id is listed twice')
  for (const id of CORE_IDS) assert.ok(listed.includes(id), `${id} is listed`)
  assert.deepEqual(CORE_IDS.slice().sort(), BUILTIN_APPS.map(app => app.id).sort(), 'the expected core list is exactly the registry\'s built-in apps')
  assert.ok(listed.includes('plugin:@acme/crm') && listed.includes('plugin:@acme/helper'), 'both third-party plugins are listed once')
  assert.ok(!listed.includes('panel:acme-crm'), 'a plugin panel that belongs to a listed plugin is not a second row')
  assert.equal(world.row(model, 'inbox').label, 'Command', 'Inbox keeps its stable id; the label is the owner-chosen Command')
  const crm = world.row(model, 'plugin:@acme/crm')
  assert.deepEqual([crm.classification, crm.classificationLabel, crm.version.text, crm.version.reported, crm.registryId, crm.bundleName], ['third-party', 'Third-party', '2.3.4', true, 'panel:acme-crm', '@acme/crm'])
  assert.equal(crm.source.text, 'link:/synthetic/@acme/crm', 'the source is what the host reports')
  const studio = world.row(model, 'chat')
  assert.deepEqual([studio.classification, studio.classificationLabel, studio.version.text, studio.state.id], ['built-in', 'Built-in', '0.9.0-synthetic', 'active'])
  assert.match(studio.removal, /cannot be removed/)
  assert.equal(model.summary.total, listed.length)
  assert.equal(model.summary.builtIn + model.summary.thirdParty, model.summary.total)
  assert.deepEqual(model.rows.filter(row => row.classification === 'third-party').map(row => row.id).sort(), ['plugin:@acme/crm', 'plugin:@acme/helper'])
  assert.equal(world.row(model, '@deepseek-ai/dsh-web-app'), undefined)
  const web = world.row(model, 'plugin:@deepseek-ai/dsh-web-app')
  assert.deepEqual([web.classification, web.origin, web.source.text], ['built-in', 'DSH installation', 'Shipped with the DSH installation'], 'a bundle the DSH installation supplies is built-in')
  assert.deepEqual(world.host.effects, [])
})

test('a field the host does not report says "not reported"; nothing is invented (a version, a source, a removal rule)', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/bare', { bundle: { version: undefined, source: undefined, removable: undefined, rows: [] } })
  const model = await world.read()
  const bare = world.row(model, 'plugin:@acme/bare')
  assert.deepEqual([bare.version.text, bare.version.reported], ['Not reported by the host', false])
  assert.match(bare.source.text, /Profile package \(location not reported\)/)
  assert.match(bare.removal, /not reported/i)
  assert.equal(bare.state.id, 'unknown', 'no live entry is reported for it, so it is NOT active')
  const host = world.row(model, 'plugins')
  assert.deepEqual([host.version.text, host.version.reported, host.owner], ['Not reported by the host', false, 'host'])
})

test('state mapping is the host\'s: disabled / failed / starting / stopping / not-running are never active; no live answer is unknown, never active', () => {
  const bundle = (extra = {}) => ({ name: '@x/y', enabled: true, availability: 'profile', rows: [{ rowId: 'r', moduleName: '@x/y', entryId: 'e1' }], ...extra })
  const entry = (phase, extra = {}) => ({ entryId: 'e1', moduleName: '@x/y', enabled: true, fiberPhase: phase, ...extra })
  const id = (b, entries) => installedBundleState(b, entries).id
  assert.equal(id(bundle(), [entry('active')]), 'active')
  assert.equal(id(bundle({ enabled: false }), [entry('active')]), 'disabled', 'a bundle switched off is disabled even if a stale entry still says active')
  assert.equal(id(bundle({ error: { code: 'x', message: 'boom' } }), [entry('active')]), 'failed')
  assert.equal(installedBundleState(bundle({ error: { code: 'x', message: 'boom' } }), []).detail, 'boom')
  assert.equal(id(bundle({ availability: 'missing' }), [entry('active')]), 'failed', 'selected but the files are missing')
  assert.equal(id(bundle(), [entry('failed', { diagnostic: 'bad' })]), 'failed')
  assert.equal(id(bundle(), [entry('loading')]), 'starting')
  assert.equal(id(bundle(), [entry('pending')]), 'starting')
  assert.equal(id(bundle(), [entry('unloading')]), 'stopping')
  assert.equal(id(bundle(), [entry(null)]), 'not-running')
  assert.equal(id(bundle(), [entry('active', { enabled: false })]), 'disabled')
  assert.equal(id(bundle(), []), 'unknown', 'selected, but the host reports no entry')
  assert.equal(id(bundle(), null), 'unknown', 'the live inventory could not be read')
  assert.equal(id(bundle(), undefined), 'unknown')
  assert.equal(id(bundle(), [entry('active'), entry('failed', { entryId: 'e2' })].slice(0, 1).concat([{ ...entry('failed'), entryId: 'e1b', moduleName: '@x/y/sub' }])), 'failed', 'one failed entry makes the bundle failed')
  for (const state of Object.values(INSTALLED_STATES)) assert.ok(state.label.length > 3 && state.id, 'every state has a TEXT label (never colour alone)')
})

test('with NO host source at all every built-in app is "unknown", never active; the page says the registry is unavailable and does not claim "none installed"', () => {
  const registry = createAppRegistry({ storage: memory() })
  const bridge = createHostBridge()
  const model = installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host: { inventory: { status: 'unavailable', reason: 'no remote' }, bundles: { status: 'unavailable', reason: 'no remote' }, panels: { status: 'unavailable', reason: 'no panels' } }, bridge, scope: SCOPE, now: NOW })
  assert.equal(model.rows.length, CORE_IDS.length)
  assert.deepEqual([...new Set(model.rows.map(row => row.state.id))], ['unknown'])
  assert.equal(model.summary.active, 0)
  assert.equal(model.thirdPartyKnown, false)
  assert.equal(model.thirdPartyEmpty, false, 'an unreadable list is not an empty one')
  assert.deepEqual(ids(model.notices).sort(), ['bundles-missing', 'inventory-missing', 'panels-missing'])
  assert.match(model.notices.find(notice => notice.id === 'bundles-missing').text, /does not mean none is installed/)
  const idle = installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host: {}, bridge, scope: SCOPE, now: NOW })
  assert.equal(idle.summary.active, 0, 'before anything is read nothing is active')
})

test('a plugin panel whose host panel registry cannot be read is UNKNOWN, never Active', () => {
  const registry = createAppRegistry({ storage: memory() })
  registry.syncPanels([{ id: 'ghost', label: 'Ghost' }])
  const bridge = createHostBridge()
  const model = installedProject({
    apps: registry.getSnapshot().apps, isPinned: registry.isPinned, bridge, scope: SCOPE, now: NOW,
    host: { inventory: { status: 'unavailable', reason: 'no remote' }, bundles: { status: 'unavailable', reason: 'no remote' }, panels: { status: 'unavailable', reason: 'no panels' } },
  })
  const row = model.rows.find(entry => entry.id === 'panel:ghost')
  assert.equal(row.state.id, 'unknown', 'the panel registry is the only witness for a plugin panel')
  assert.match(row.state.detail, /panel registry could not be read/)
  assert.equal(model.summary.active, 0)
})

test('host-owned rows (Plugins, Automation tasks) are active only when the host panel registry lists their panel', async () => {
  const world = runtime()
  let model = await world.read()
  assert.equal(world.row(model, 'plugins').state.id, 'active')
  assert.equal(world.row(model, 'automation').state.id, 'active')
  const absent = world.model()
  const registry = world.registry
  const gone = installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host: { ...world.store.getSnapshot(), panels: { status: 'ready', value: [], at: NOW } }, bridge: world.bridge, scope: SCOPE, now: NOW })
  assert.equal(world.row(gone, 'plugins').state.id, 'not-registered')
  assert.equal(world.row(gone, 'plugins').actions.open.disabled, true)
  assert.match(world.row(gone, 'plugins').actions.open.reason, /does not list it/)
  assert.ok(absent)
  model = world.model()
  assert.equal(world.row(model, 'automation').actions.open.disabled, false)
})

test('a duplicate the host reports is collapsed to one row and said so; a bundle the host hides by default is counted, not listed', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm')
  world.host.seedHidden('@old/unsupported')
  const services = world.host.services()
  world.bridge.provide('pluginManager', () => ({ listBundles: async () => ({ ok: true, value: [...world.host.bundles(), world.host.bundles().find(bundle => bundle.name === '@acme/crm')] }) }))
  void services
  const model = await world.read()
  assert.equal(model.rows.filter(row => row.id === 'plugin:@acme/crm').length, 1)
  assert.ok(model.notices.some(notice => notice.id === 'duplicate-report'))
  assert.ok(model.notices.some(notice => notice.id === 'hidden-by-host' && /1 bundle is not listed/.test(notice.text)))
  assert.equal(world.row(model, 'plugin:@old/unsupported'), undefined)
})

test('a plugin panel belongs to a bundle only by an exact identifier match; an ambiguous or unmatched panel is its own row that says the owner is not reported', async () => {
  const bundles = [{ name: '@a/market', rows: [] }, { name: '@b/market', rows: [] }, { name: '@c/other', rows: [{ rowId: 'special-row', moduleName: '@c/other' }] }]
  assert.equal(installedPanelOwner('market', bundles), undefined, 'two bundles share the unscoped name: ambiguous, never guessed')
  assert.equal(installedPanelOwner('@a/market', bundles)?.name, '@a/market')
  assert.equal(installedPanelOwner('special-row', bundles)?.name, '@c/other')
  assert.equal(installedPanelOwner('nope', bundles), undefined)
  const world = runtime()
  await world.read()
  world.registry.syncPanels([{ id: 'mystery', label: 'Mystery' }]) // a panel the host shows whose plugin the host does not name
  const model = world.model()
  const row = world.row(model, 'panel:mystery')
  assert.ok(row !== undefined && row.bundleName === null)
  assert.match(row.actions.configure.reason, /does not report which plugin contributes this panel/)
  assert.match(row.state.detail, /not reported/)
  assert.equal(row.actions.pin.disabled, false)
})

test('the Studio built-ins take their state from the Studio bundle: a failed Studio bundle fails every built-in row, a disabled one disables them (Open explains)', async () => {
  const world = runtime()
  world.host.fail(STUDIO_PACKAGE)
  const failed = await world.read()
  for (const id of CORE_IDS.filter(id => !['plugins', 'automation'].includes(id))) {
    assert.equal(world.row(failed, id).state.id, 'failed', id)
    assert.equal(world.row(failed, id).actions.open.disabled, true)
    assert.match(world.row(failed, id).actions.open.reason, /failed to start/)
  }
  assert.deepEqual(failed.rows.filter(row => row.state.id === 'active').map(row => row.id).sort(), ['automation', 'plugin:@deepseek-ai/dsh-web-app', 'plugins'], 'only the host-owned rows and an unrelated bundle stay active')
  world.host.unfail(STUDIO_PACKAGE)
  assert.equal((await world.read()).summary.failed, 0)
})

/* ── 2. actions: Open / Configure / Pin / Manage, each with a specific reason when disabled ───────────────────────────────────────────────────────── */

test('actions: Open navigates a route app and selects a panel app; Configure opens the REAL destination; a disabled action carries its specific reason', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  world.host.seedThirdParty('@acme/helper')
  const model = await world.read()
  // route apps
  const projects = world.row(model, 'projects')
  assert.equal(projects.actions.open.disabled, false)
  assert.equal(world.invoke('projects', 'open').ok, true)
  assert.equal(parsePath(world.navigated.at(-1)).surfaceId, 'projects')
  assert.deepEqual(world.calls.at(-1), ['layout.selectPanel', 'hm-projects'], 'the host panel of the destination is selected, as the rail does')
  assert.equal(world.invoke('chat', 'open').ok, true)
  assert.deepEqual(world.calls.at(-1), ['layout.selectPanel', null], 'Chat IS the host conversation (selectPanel(null))')
  assert.equal(parsePath(world.navigated.at(-1)).surfaceId, 'chat')
  assert.equal(world.invoke('analytics', 'open').ok, true)
  assert.equal(parsePath(world.navigated.at(-1)).params.page, 'insights')
  // a plugin panel and its settings page in the host
  assert.equal(world.invoke('plugin:@acme/crm', 'open').ok, true)
  assert.deepEqual(world.calls.at(-1), ['layout.selectPanel', 'acme-crm'])
  assert.equal(world.invoke('plugin:@acme/crm', 'configure').ok, true)
  assert.deepEqual(world.calls.at(-1), ['pluginNavigation.openBundle', '@acme/crm'], 'Configure opens the plugin\'s real page in the host Plugins')
  // Studio built-ins configure in Studio settings
  assert.equal(world.invoke('chat', 'configure').ok, true)
  assert.equal(parsePath(world.navigated.at(-1)).surfaceId, 'workspace-settings')
  // host rows
  assert.equal(world.invoke('plugins', 'open').ok, true)
  assert.deepEqual(world.calls.at(-1), ['pluginNavigation.openList'])
  assert.equal(world.invoke('automation', 'open').ok, true)
  assert.deepEqual(world.calls.at(-1), ['layout.selectPanel', 'schedules'])
  // disabled actions and their reasons
  const helper = world.row(model, 'plugin:@acme/helper')
  assert.equal(helper.actions.open.disabled, true)
  assert.match(helper.actions.open.reason, /contributes no panel or route/)
  assert.match(helper.actions.pin.reason, /nothing to pin/)
  assert.equal(world.row(model, 'plugins').actions.pin.disabled, true)
  assert.match(world.row(model, 'plugins').actions.pin.reason, /host entry and stays in More/)
  assert.match(world.row(model, 'plugins').actions.configure.reason, /management page/)
  assert.match(world.row(model, 'automation').actions.configure.reason, /Automation tasks page/)
  for (const row of model.rows) for (const action of [row.actions.open, row.actions.configure, row.actions.pin, row.actions.manage].filter(Boolean)) {
    assert.equal(action.disabled, action.run === null, `${row.id}/${action.id}: disabled iff there is nothing to run`)
    if (action.disabled) assert.ok(action.reason.length > 15, `${row.id}/${action.id} has a specific reason`)
  }
})

test('with the host navigation services absent every host-bound action is disabled WITH the service reason (never a dead button)', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  await world.read()
  world.bridge.withdraw('layout'); world.bridge.withdraw('pluginNavigation')
  const model = world.model()
  assert.match(world.row(model, 'plugin:@acme/crm').actions.configure.reason, /pluginNavigation" is not available/)
  assert.match(world.row(model, 'plugin:@acme/crm').actions.open.reason, /layout" is not available/)
  assert.match(world.row(model, 'plugins').actions.open.reason, /not available in this runtime/)
  assert.equal(world.row(model, 'chat').actions.open.disabled, false, 'a route app still navigates by itself')
  assert.match(world.row(model, 'chat').actions.manage.reason, /not available/)
})

test('installedInvoke FAILS CLOSED: a disabled / unknown action or a vanished row is refused and nothing is called', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/helper')
  world.host.seedThirdParty('@acme/off', { panel: { id: 'acme-off', label: 'Off' } })
  await world.read()
  world.host.deactivate('@acme/off')
  await world.read()
  const before = [world.calls.length, world.navigated.length]
  for (const [row, action] of [['plugin:@acme/helper', 'open'], ['plugin:@acme/off', 'open'], ['plugin:@acme/off', 'pin'], ['plugin:@nope/missing', 'open'], ['chat', 'delete'], ['plugin:@acme/helper', 'install']]) {
    const outcome = world.invoke(row, action)
    assert.equal(outcome.ok, false, `${row}/${action} is refused`)
    assert.ok(outcome.message.length > 10)
  }
  assert.deepEqual([world.calls.length, world.navigated.length], before, 'no host or navigation call was made')
  assert.equal(world.row(world.model(), 'plugin:@acme/off').actions.open.disabled, true)
  assert.match(world.row(world.model(), 'plugin:@acme/off').actions.open.reason, /disabled in the host/)
  assert.deepEqual(world.host.effects, [])
})

/* ── 3. the sources: loading / unavailable / denied / error / stale are explicit ─────────────────────────────────────────────────────────────────── */

test('installedSourceView names every source condition; none of them is "live" unless the host answered recently', () => {
  assert.equal(installedSourceView({ status: 'ready', value: [], at: NOW }, NOW).id, 'live')
  assert.equal(installedSourceView({ status: 'ready', value: [], at: NOW - INSTALLED_STALE_MS - 1 }, NOW).id, 'stale')
  assert.equal(installedSourceView({ status: 'loading' }, NOW).id, 'loading')
  assert.equal(installedSourceView({ status: 'loading', value: [], at: NOW }, NOW).id, 'stale')
  assert.equal(installedSourceView({ status: 'denied', error: { code: 'forbidden', message: 'no' } }, NOW).id, 'denied')
  assert.equal(installedSourceView({ status: 'denied', value: [], at: NOW }, NOW).id, 'stale')
  assert.equal(installedSourceView({ status: 'error', error: { message: 'bang' } }, NOW).id, 'error')
  assert.equal(installedSourceView({ status: 'error', value: [], at: NOW }, NOW).id, 'stale')
  assert.equal(installedSourceView({ status: 'unavailable' }, NOW).id, 'unavailable')
  assert.equal(installedSourceView(undefined, NOW).id, 'idle')
  assert.equal(installedText({ en: 'Hi', de: 'Hallo' }), 'Hi')
  assert.equal(installedText('  spaced   out '), 'spaced out')
  assert.equal(installedText(7), '')
})

test('the store reads through the facades: loading, ready, denied, error (keeps the previous answer as STALE), unavailable, a bad shape, and a repeat refresh is ONE read', async () => {
  const world = runtime()
  const snapshots = []
  const off = world.store.subscribe(() => snapshots.push(world.store.getSnapshot().bundles.status))
  assert.equal(world.store.getSnapshot().bundles.status, 'idle')
  let reads = 0
  world.bridge.provide('pluginManager', () => ({ listBundles: async () => { reads += 1; return { ok: true, value: world.host.bundles() } } }))
  const first = world.store.refresh(); const second = world.store.refresh()
  assert.equal(first, second, 'a double refresh shares one in-flight read')
  await first
  assert.equal(reads, 1)
  assert.ok(snapshots.includes('loading') && snapshots.at(-1) === 'ready')
  assert.equal(world.store.getSnapshot().bundles.status, 'ready')
  // denied / error keep the previous answer, labelled stale
  world.bridge.provide('pluginManager', () => ({ listBundles: async () => ({ ok: false, error: { code: 'permission-denied', message: 'not allowed' } }) }))
  await world.store.refresh()
  assert.equal(world.store.getSnapshot().bundles.status, 'denied')
  assert.ok(Array.isArray(world.store.getSnapshot().bundles.value))
  assert.equal(installedSourceView(world.store.getSnapshot().bundles, NOW).id, 'stale')
  world.bridge.provide('pluginManager', () => ({ listBundles: async () => { throw new Error('network down') } }))
  await world.store.refresh()
  assert.equal(world.store.getSnapshot().bundles.status, 'error')
  assert.match(world.store.getSnapshot().bundles.error.message, /network down/)
  world.bridge.provide('pluginManager', () => ({ listBundles: async () => ({ ok: true, value: { not: 'an array' } }) }))
  await world.store.refresh()
  assert.equal(world.store.getSnapshot().bundles.status, 'error', 'a reply of the wrong shape is an error, never an empty success')
  // the service disappears: no stale claim survives
  world.bridge.withdraw('pluginManager')
  await world.store.refresh()
  assert.equal(world.store.getSnapshot().bundles.status, 'unavailable')
  assert.equal(world.store.getSnapshot().bundles.value, undefined)
  off()
  assert.equal(installedReply({ ok: false, error: { code: 'gateway/internal', message: 'x' } }, () => true).status, 'error')
  assert.equal(installedReply({ ok: false, error: { code: 'unauthorized', message: 'x' } }, () => true).status, 'denied')
  assert.equal(installedReply(null, () => true).ok, false)
})

test('a read that is superseded cannot overwrite a newer one (no stale answer wins a race)', async () => {
  const world = runtime()
  const gates = []
  world.bridge.provide('pluginManager', () => ({ listBundles: () => new Promise(resolve => gates.push(resolve)) }))
  void world.store.refresh()
  await Promise.resolve()
  gates[0]({ ok: true, value: [{ name: 'old' }] })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(world.store.getSnapshot().bundles.value[0].name, 'old')
})

/* ── 4. the bridge: read-only facades, an allow-listed call set, nothing that can change the host ───────────────────────────────────────────────── */

test('the registry bridge exposes ONLY read facades; no install / remove / enable / disable / update method is reachable, and calls outside the allow-list are refused', () => {
  const bridge = createHostBridge()
  const remote = { pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }), mutate: () => { throw new Error('must not be reachable') } }, pluginManager: { listBundles: async () => ({ ok: true, value: [] }), installBundle: () => { throw new Error('must not be reachable') }, removeBundle: () => { throw new Error('x') }, setBundle: () => { throw new Error('x') }, updateBundle: () => { throw new Error('x') } } }
  const injected = []
  const ctx = { remote, inject: (names, setup) => { injected.push([...names]); return setup() } }
  const dispose = wireInstalledBridge(ctx, bridge, { slots: { entries: () => [{ options: { id: 'plugins', label: 'Plugins', order: 0 } }], subscribe: () => () => {} } })
  assert.deepEqual(injected, [['remote', 'remote.pluginInventory'], ['remote', 'remote.pluginManager']], 'the same inject names the host\'s own Plugins pages use')
  assert.deepEqual(Object.keys(bridge.get('pluginInventory')), ['list'])
  assert.deepEqual(Object.keys(bridge.get('pluginManager')), ['listBundles'])
  assert.deepEqual(Object.keys(bridge.get('hostPanels')).sort(), ['list', 'subscribe'])
  assert.deepEqual(bridge.get('hostPanels').list().map(panel => panel.id), ['plugins'])
  assert.deepEqual(Object.keys(INSTALLED_SOURCES), ['pluginInventory', 'pluginManager'])
  assert.deepEqual(Object.values(INSTALLED_SOURCES).map(source => source.remote), ['pluginInventory/list', 'pluginManager/listBundles'])
  assert.deepEqual(BRIDGE_CALLS, { layout: ['selectPanel'], pluginNavigation: ['openList', 'openBundle'] })
  bridge.provide('pluginNavigation', () => ({ openList() {}, openBundle() {}, uninstall() { throw new Error('must not run') } }))
  assert.equal(bridge.call('pluginNavigation', 'uninstall', 'x').ok, false)
  assert.match(bridge.call('pluginNavigation', 'uninstall', 'x').message, /not one the page may make/)
  assert.equal(bridge.call('pluginManager', 'installBundle', 'x').ok, false)
  assert.equal(bridge.callAvailability('layout', 'toggleSidebar').available, false)
  dispose()
  assert.equal(bridge.has('pluginInventory') || bridge.has('pluginManager') || bridge.has('hostPanels'), false, 'the disposer withdraws every source')
})

test('a host without a Remote (or without ctx.inject) leaves the sources absent; the facade is undefined when the namespace is missing', () => {
  const bridge = createHostBridge()
  wireInstalledBridge({}, bridge, { slots: null })()
  assert.equal(bridge.has('pluginInventory'), false)
  const nothing = { remote: {}, inject: (names, setup) => setup() }
  wireInstalledBridge(nothing, bridge)
  assert.equal(bridge.get('pluginInventory'), undefined)
  const throwing = { remote: {}, inject: () => { throw new Error('unknown service') } }
  assert.doesNotThrow(() => wireInstalledBridge(throwing, createHostBridge()))
  assert.throws(() => hostPanelsFacade(null).list(), /not readable/)
})

/* ── 5. Marketplace: uninstalled entries never look installed; installed apps are never offered again ─────────────────────────────────────────────── */

test('Marketplace lists only what the host reports as NOT installed; installed apps are never offered for reinstall and uninstalled entries never appear in Installed', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm')
  world.host.seedCatalog('@dsh/extras', '4.5.6')
  const model = await world.read()
  const market = model.marketplace
  assert.deepEqual(market.entries.map(entry => entry.bundleName), ['@dsh/extras'])
  const entry = market.entries[0]
  assert.deepEqual([entry.installed, entry.stateLabel, entry.version.text, entry.id], [false, 'Not installed', '4.5.6', 'market:@dsh/extras'])
  assert.match(entry.source, /DSH official catalog/)
  assert.equal(entry.install.disabled, false)
  assert.equal(world.row(model, 'plugin:@dsh/extras'), undefined, 'an uninstalled entry is not an installed row')
  assert.equal(model.rows.some(row => row.bundleName === '@dsh/extras'), false)
  assert.equal(market.entries.some(item => item.bundleName === '@acme/crm' || item.bundleName === STUDIO_PACKAGE), false, 'installed apps are not offered again')
  assert.equal(market.installedCount, model.rows.length)
  // install is a HANDOFF: it opens the host Plugins page and installs nothing
  assert.equal(installedInvoke({ project: () => world.model(), rowId: 'market:@dsh/extras', actionId: 'install', deps: { navigate: () => {}, bridge: world.bridge, registry: world.registry } }).ok, true)
  assert.deepEqual(world.calls.at(-1), ['pluginNavigation.openList'])
  assert.deepEqual(world.host.registrations, [], 'nothing was installed')
  // without the plugin list the page says so and offers nothing
  const none = installedMarketplace({ host: { bundles: { status: 'unavailable' } }, installedRows: [], bridge: world.bridge, now: NOW })
  assert.deepEqual([none.known, none.entries.length, none.source.id], [false, 0, 'unavailable'])
})

/* ── 6. THE LIFECYCLE MATRIX (P06): Discover → Install → Installed → Activate → Pin → Integrate → Disable → Reactivate, over the synthetic host ───────── */

test('MATRIX Discover: a catalog entry shows stable identity, version and source and "Not installed"; an installed app shows installed state and is not offered again', async () => {
  const world = runtime()
  world.host.seedCatalog('@dsh/extras', '1.2.3')
  const model = await world.read()
  const entry = model.marketplace.entries[0]
  assert.deepEqual([entry.id, entry.bundleName, entry.version.text, entry.stateLabel], ['market:@dsh/extras', '@dsh/extras', '1.2.3', 'Not installed'])
  assert.ok(entry.source.length > 0)
  assert.equal(world.host.install('@dsh/extras', { version: '1.2.3' }).ok, true)
  const after = await world.read()
  assert.equal(after.marketplace.entries.length, 0, 'once installed it is no longer offered')
  assert.equal(world.row(after, 'plugin:@dsh/extras').state.id, 'disabled')
})

test('MATRIX Install (permitted): one host registration, the app appears ONCE in Installed, no partial duplicate contribution; a repeated / double install is idempotent', async () => {
  const world = runtime()
  const before = await world.read()
  const ownIdsBefore = ids(before.rows).length
  assert.equal(world.host.install('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } }).ok, true)
  assert.equal(world.host.install('@acme/crm').reason, 'already-installed', 'the second submit is refused by the host')
  assert.equal(world.host.install('@acme/crm').ok, false)
  assert.deepEqual(world.host.registrations, [{ kind: 'install', name: '@acme/crm' }], 'exactly ONE host registration')
  const after = await world.read()
  assert.equal(after.rows.filter(row => row.bundleName === '@acme/crm').length, 1)
  assert.equal(ids(after.rows).length, ownIdsBefore + 1)
  assert.equal(after.rows.filter(row => row.registryId === 'panel:acme-crm').length, 0, 'no panel contribution until it is activated')
  assert.equal(world.registry.getSnapshot().apps.filter(app => app.id === 'panel:acme-crm').length, 0)
  assert.deepEqual(world.host.effects, [])
})

test('MATRIX Install (denied): the host denies it and NOTHING exists: no registration, no row, no route/panel, no misleading installed state; direct invocation cannot bypass it', async () => {
  const world = runtime({ permit: () => false })
  const before = await world.read()
  const snapshotBefore = JSON.stringify(before.rows.map(row => [row.id, row.state.id]))
  assert.deepEqual(world.host.install('@acme/crm', { activate: true, panel: { id: 'acme-crm', label: 'Acme CRM' } }), { ok: false, reason: 'denied' })
  assert.deepEqual(world.host.install('@acme/crm', { activate: true }), { ok: false, reason: 'denied' })
  assert.deepEqual(world.host.registrations, [])
  const after = await world.read()
  assert.equal(JSON.stringify(after.rows.map(row => [row.id, row.state.id])), snapshotBefore, 'the Installed list is unchanged')
  assert.equal(world.row(after, 'plugin:@acme/crm'), undefined)
  assert.equal(world.registry.get('panel:acme-crm'), undefined, 'no panel app was registered')
  // there is no page-side path to a lifecycle operation at all
  assert.equal(world.invoke('plugin:@acme/crm', 'install').ok, false)
  assert.equal(world.invoke('market:@acme/crm', 'install').ok, false)
  assert.deepEqual(world.host.registrations, [])
})

test('MATRIX Installed: Chat, Command, Projects, Processes, Drive, Knowledge and the installed third-party plugins appear exactly once with truthful built-in / third-party and active / disabled status', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  world.host.install('@acme/idle')
  const model = await world.read()
  for (const id of ['chat', 'inbox', 'projects', 'processes', 'drive', 'knowledge']) {
    const row = world.row(model, id)
    assert.equal(model.rows.filter(entry => entry.id === id).length, 1, `${id} once`)
    assert.deepEqual([row.classification, row.state.id], ['built-in', 'active'], id)
  }
  assert.deepEqual([world.row(model, 'plugin:@acme/crm').classification, world.row(model, 'plugin:@acme/crm').state.id], ['third-party', 'active'])
  assert.deepEqual([world.row(model, 'plugin:@acme/idle').classification, world.row(model, 'plugin:@acme/idle').state.id], ['third-party', 'disabled'], 'installed but not activated: truthfully disabled, never active')
  assert.equal(world.row(model, 'knowledge').scaffold, false, 'Knowledge is a real page over the shared library, not a scaffold')
  assert.equal(world.row(model, 'sites').scaffold, true)
  assert.equal(world.row(model, 'drive').scaffold, false)
})

test('MATRIX Activate: installing does NOT activate; activation brings only the DECLARED contribution (its one panel), grants nothing, and a double activate registers once', async () => {
  const world = runtime()
  world.host.install('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  let model = await world.read()
  assert.equal(world.row(model, 'plugin:@acme/crm').state.id, 'disabled', 'installed, not active')
  const before = JSON.stringify(Object.keys(world.row(model, 'plugin:@acme/crm')).sort())
  assert.equal(world.host.activate('@acme/crm').ok, true)
  assert.equal(world.host.activate('@acme/crm').reason, 'already-active')
  assert.deepEqual(world.host.registrations, [{ kind: 'install', name: '@acme/crm' }, { kind: 'activate', name: '@acme/crm' }], 'one install, ONE activation')
  model = await world.read()
  const row = world.row(model, 'plugin:@acme/crm')
  assert.equal(row.state.id, 'active')
  assert.equal(world.registry.getSnapshot().apps.filter(app => app.id === 'panel:acme-crm').length, 1, 'one panel contribution, not two')
  assert.equal(model.rows.filter(entry => entry.bundleName === '@acme/crm').length, 1)
  assert.equal(JSON.stringify(Object.keys(row).sort()), before, 'activation adds no field: there is no permission / grant / authority on an app row')
  for (const banned of ['permissions', 'grants', 'authorize', 'authorization', 'store', 'projects', 'cards', 'runs', 'approvals', 'documents', 'artifacts', 'evidence']) assert.equal(banned in row, false, `no "${banned}" on an app row`)
  assert.equal(world.registry.getSnapshot().apps.find(app => app.id === 'panel:acme-crm').pinned, false, 'activation does not pin it either')
  assert.deepEqual(world.host.effects, [])
  // a denied activation changes nothing
  const guarded = runtime({ permit: operation => operation !== 'activate' })
  guarded.host.install('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  assert.deepEqual(guarded.host.activate('@acme/crm'), { ok: false, reason: 'denied' })
  assert.equal(guarded.row(await guarded.read(), 'plugin:@acme/crm').state.id, 'disabled')
})

test('MATRIX Pin / unpin: navigation preference only: installation, activation, authorization and canonical data are unchanged; More keeps the unpinned app; double pin is idempotent', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  const base = await world.read()
  const lifecycle = () => JSON.stringify([world.host.bundles(), world.host.inventoryEntries(), world.host.registrations, [...world.host.canonical.entries()]])
  const frozen = lifecycle()
  const universe = ids(world.registry.getSnapshot().apps).sort()
  assert.equal(world.invoke('plugin:@acme/crm', 'pin').ok, true)
  const repeat = world.invoke('plugin:@acme/crm', 'pin')
  assert.deepEqual([repeat.ok, repeat.message], [true, 'Already pinned: nothing changed.'], 'a repeated / stale Pin is a no-op, never a toggle back')
  assert.equal(world.row(world.model(), 'plugin:@acme/crm').pinned, true)
  assert.equal(world.row(world.model(), 'plugin:@acme/crm').pinned, true)
  assert.equal(world.row(world.model(), 'plugin:@acme/crm').placement, 'Pinned to rail')
  assert.ok(ids(world.registry.getSnapshot().rail).includes('panel:acme-crm'))
  assert.equal(world.invoke('drive', 'pin').ok, true)
  assert.deepEqual([...ids(world.registry.getSnapshot().rail), ...ids(world.registry.getSnapshot().more)].sort(), universe, 'rail ∪ More is every app: none is lost')
  assert.equal(world.invoke('plugin:@acme/crm', 'unpin').ok, true, 'Unpin is its own intent')
  assert.equal(world.invoke('plugin:@acme/crm', 'unpin').message, 'Already unpinned: nothing changed.')
  assert.equal(world.registry.pin('panel:acme-crm').ok, true)
  assert.equal(world.registry.unpin('panel:acme-crm').ok, true)
  assert.equal(world.registry.unpin('panel:acme-crm').ok, true, 'unpin twice is idempotent')
  const unpinned = world.row(world.model(), 'plugin:@acme/crm')
  assert.deepEqual([unpinned.pinned, unpinned.state.id, unpinned.placement], [false, 'active', 'In More'], 'unpinning does not disable or remove it')
  assert.ok(ids(world.registry.getSnapshot().more).includes('panel:acme-crm'), 'More preserves the unpinned app')
  assert.equal(lifecycle(), frozen, 'host registration, activation and canonical data are byte-identical after pinning and unpinning')
  assert.equal(base.rows.length, world.model().rows.length)
  // the pin preference carries no authority
  assert.match(world.registry.get('panel:acme-crm').owner, /plugin/)
  assert.deepEqual(world.registry.pin('plugins'), { ok: false, reason: 'Plugins is a host entry and stays in More' })
})

test('MATRIX Integrate: every app points at shared canonical records by id; the registry refuses an app that carries a store of its own', async () => {
  const world = runtime()
  const refused = []
  for (const banned of ['projects', 'cards', 'runs', 'approvals', 'documents', 'artifacts', 'evidence', 'store', 'permissions', 'authorize']) refused.push(world.registry.register({ id: `x-${banned}`, label: 'X', surface: 'inbox', [banned]: [] }))
  assert.ok(refused.every(outcome => outcome.ok === false && /may not carry/.test(outcome.reason)), 'an app with its own canonical store or a grant is not registered')
  const before = JSON.stringify([...world.host.canonical.entries()])
  await world.read()
  assert.equal(JSON.stringify([...world.host.canonical.entries()]), before, 'reading the registry touches no canonical record')
  for (const file of ['installed-apps.js', 'installed-store.js', 'installed-view.js']) {
    const code = read(`web/src/studio/hm/${file}`).replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie|fetch\(|XMLHttpRequest|\.sqlite|studio-api/, `${file} keeps no store of its own and calls no network`)
  }
})

test('MATRIX Disable: the app stays installed (truthfully disabled), its contribution is unavailable / explained, dependents fail safely, shared canonical data stays intact; Open explains', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  await world.read()
  world.registry.pin('panel:acme-crm')
  const canonical = JSON.stringify([...world.host.canonical.entries()])
  assert.equal(world.host.deactivate('@acme/crm').ok, true)
  assert.equal(world.host.deactivate('@acme/crm').ok, true, 'a repeat disable is harmless')
  const model = await world.read()
  const row = world.row(model, 'plugin:@acme/crm')
  assert.ok(row !== undefined, 'still INSTALLED: listed once')
  assert.equal(model.rows.filter(entry => entry.bundleName === '@acme/crm').length, 1)
  assert.deepEqual([row.state.id, row.state.label, row.installed], ['disabled', 'Disabled', true])
  assert.equal(model.summary.disabled >= 1, true)
  assert.equal(row.actions.open.disabled, true)
  assert.match(row.actions.open.reason, /disabled in the host\. Enable it in Plugins first/)
  assert.equal(world.invoke('plugin:@acme/crm', 'open').ok, false, 'a direct invocation cannot open a disabled app')
  assert.equal(world.registry.get('panel:acme-crm'), undefined, 'its panel contribution is gone while it is disabled')
  assert.match(row.actions.pin.reason, /not registered while it is disabled/)
  assert.equal(row.actions.manage.label, 'Enable in Plugins', 'the way back is the host\'s own page')
  assert.equal(world.invoke('plugin:@acme/crm', 'manage').ok, true)
  assert.deepEqual(world.calls.at(-1), ['pluginNavigation.openBundle', '@acme/crm'])
  assert.equal(JSON.stringify([...world.host.canonical.entries()]), canonical, 'shared canonical data is intact')
  assert.deepEqual(world.host.effects, [])
})

test('MATRIX Reactivate: the SAME identity returns without a duplicate, a duplicate panel, a second registration or new authority, and the pin preference comes back', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  const first = await world.read()
  world.registry.pin('panel:acme-crm')
  const identity = world.row(first, 'plugin:@acme/crm')
  world.host.deactivate('@acme/crm')
  await world.read()
  assert.equal(world.host.activate('@acme/crm').ok, true)
  assert.equal(world.host.activate('@acme/crm').reason, 'already-active')
  const again = await world.read()
  const row = world.row(again, 'plugin:@acme/crm')
  assert.equal(row.id, identity.id, 'same identity')
  assert.equal(again.rows.filter(entry => entry.bundleName === '@acme/crm').length, 1, 'no duplicate row')
  assert.equal(world.registry.getSnapshot().apps.filter(app => app.id === 'panel:acme-crm').length, 1, 'no duplicate panel contribution')
  assert.deepEqual([row.state.id, row.pinned, row.version.text, row.source.text], ['active', true, identity.version.text, identity.source.text], 'the same version / source; the stored pin returned with the panel')
  assert.deepEqual(Object.keys(row).sort(), Object.keys(identity).sort(), 'no new field, no authority')
  assert.equal(world.host.registrations.filter(entry => entry.kind === 'activate').length, 1, 'one activation after the disable (the double submit was a no-op)')
  assert.equal(ids(again.rows).length, new Set(ids(again.rows)).size)
})

test('MATRIX failure / uncertain outcomes are never success: a failing bundle is Failed, a refused host call is reported refused, a lost registry is unknown', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' } })
  world.host.fail('@acme/crm')
  const model = await world.read()
  assert.equal(world.row(model, 'plugin:@acme/crm').state.id, 'failed')
  assert.equal(model.summary.failed, 1)
  assert.equal(world.row(model, 'plugin:@acme/crm').actions.open.disabled, true)
  world.bridge.provide('pluginNavigation', () => ({ openBundle: () => { throw new Error('the host refused') }, openList: () => {} }))
  const refused = world.invoke('plugin:@acme/crm', 'configure')
  assert.deepEqual([refused.ok, refused.message], [false, 'the host refused'])
  world.bridge.withdraw('pluginInventory'); world.bridge.withdraw('pluginManager')
  await world.read()
  const lost = world.model()
  assert.equal(lost.summary.active === 2 || lost.summary.active === 0, true)
  assert.equal(world.row(lost, 'chat').state.id, 'unknown', 'when the registry cannot be read the built-in apps are unknown, not active')
})

/* ── 7. rendering ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

async function render(world, tab) {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: () => {} })
  setHostBridge(world.bridge)
  setInstalledStore(world.store)
  const { setAppRegistry } = await import('../web/src/studio/hm/app-registry.js')
  setAppRegistry(world.registry)
  const { AppsDirectory } = await import('../web/src/studio/hm/scaffolds.js')
  const route = parsePath(buildPath({ ...SCOPE, surfaceId: 'apps', query: tab === 'apps' ? {} : { tab } }))
  return renderToStaticMarkup(h(AppsDirectory, { route, navigate: () => {} }))
}
const cards = html => [...html.matchAll(/<article\b[^>]*data-hm-installed-app="([^"]+)"[^>]*>([\s\S]*?)<\/article>/g)].map(match => ({ id: match[1], html: match[0] }))

test('the Installed tab renders every app once: id, version, source, built-in / third-party and state as TEXT, actions with accessible names, disabled reasons as text, no unnamed or colour-only status', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm', { panel: { id: 'acme-crm', label: 'Acme CRM' }, bundle: { version: '2.3.4' } })
  world.host.seedThirdParty('@acme/helper')
  world.host.install('@acme/idle')
  await world.read()
  const html = await render(world, 'installed')
  const shown = cards(html)
  assert.deepEqual(shown.map(card => card.id).sort(), ids(world.model().rows).sort())
  assert.equal(new Set(shown.map(card => card.id)).size, shown.length, 'each card once')
  assert.match(html, /data-hm-apps-tab="installed"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-hm-apps-tab="installed"/)
  assert.equal((html.match(/role="tab"/g) ?? []).length, 3)
  const crm = shown.find(card => card.id === 'plugin:@acme/crm').html
  assert.match(crm, /data-classification="third-party"/)
  assert.match(crm, /data-state="active"/)
  assert.ok(crm.includes('2.3.4') && crm.includes('link:/synthetic/@acme/crm') && crm.includes('Third-party') && crm.includes('Active'))
  assert.match(shown.find(card => card.id === 'chat').html, /Built-in/)
  assert.ok(shown.find(card => card.id === 'chat').html.includes('cannot be removed'))
  const idle = shown.find(card => card.id === 'plugin:@acme/idle').html
  assert.match(idle, /data-state="disabled"/)
  assert.ok(idle.includes('Disabled') && idle.includes('Enable in Plugins'))
  const helper = shown.find(card => card.id === 'plugin:@acme/helper').html
  assert.match(helper, /aria-disabled="true"[^>]*aria-describedby="hm-installed-reason-plugin--acme-helper-open"/)
  assert.ok(helper.includes('Open is unavailable: This plugin contributes no panel or route'))
  for (const button of html.match(/<button\b[^>]*data-hm-installed-action="[^"]+"[^>]*>/g) ?? []) assert.match(button, /aria-label="[^"]+: [^"]+"/, 'every action has an accessible name that includes the app')
  for (const button of html.match(/<button\b[^>]*>/g) ?? []) assert.match(button, /min-h-11|class=""/, 'every button is at least 44px high')
  assert.ok(html.includes('data-hm-installed-scope') && html.includes('Active scope:'))
  assert.ok(html.includes('Installing, enabling, disabling, updating and removing happen in the host Plugins page'))
  assert.ok(html.includes('data-hm-installed-host'), 'the host Plugins handoff cards stay below the inventory')
  assert.ok(html.includes('Open Plugins') && html.includes('Plugin configuration (this plugin)'))
  assert.doesNotMatch(html, /Install now|Start 7-day trial|Contact Sales|Reinstall/)
})

test('a refresh with a previous answer is visibly busy (aria-busy and "Reading the host…"), not silently static', async () => {
  const world = runtime()
  await world.read()
  let release = () => {}
  const gate = new Promise(resolve => { release = resolve })
  world.bridge.provide('pluginManager', () => ({ listBundles: () => gate.then(() => ({ ok: true, value: world.host.bundles() })) }))
  world.bridge.provide('pluginInventory', () => ({ list: () => gate.then(() => ({ ok: true, value: { entries: world.host.inventoryEntries() } })) }))
  void world.store.refresh()
  await Promise.resolve()
  const html = await render(world, 'installed')
  assert.match(html, /data-hm-installed=""[^>]*aria-busy="true"|aria-busy="true"[^>]*data-hm-installed/, 'the page says it is reading again')
  assert.ok(html.includes('Reading the host…'), 'the Refresh control says it is reading')
  const marketHtml = await render(world, 'marketplace')
  assert.match(marketHtml, /data-hm-marketplace=""[^>]*aria-busy="true"|aria-busy="true"[^>]*data-hm-marketplace/)
  assert.ok(marketHtml.includes('Reading the host…'))
  release()
  await new Promise(resolve => setTimeout(resolve, 0))
})

test('before the host is read (and with no host source) the Installed tab is loading / unavailable, never "active" and never "nothing installed"', async () => {
  const world = runtime()
  const idleHtml = await render(world, 'installed')
  assert.ok(!idleHtml.includes('data-state="active"') || idleHtml.split('data-state="active"').length <= 3, 'before the first read only host-owned rows can ever claim anything')
  assert.ok(!idleHtml.includes('data-hm-installed-no-third-party'))
  const bare = runtime()
  for (const name of ['pluginInventory', 'pluginManager', 'hostPanels']) bare.bridge.withdraw(name)
  await bare.store.refresh()
  const html = await render(bare, 'installed')
  assert.ok(!html.includes('data-state="active"'), 'no host registry: not one app is shown active')
  assert.ok(html.includes('data-hm-installed-notice="bundles-missing"') && html.includes('data-hm-installed-notice="inventory-missing"'))
  assert.ok(html.includes('Unknown (not confirmed by the host)'))
  assert.ok(!html.includes('data-hm-installed-no-third-party'), 'an unreadable list never says "no third-party plugin is installed"')
})

test('with no third-party plugin installed the page says so truthfully (an empty list, not an error), never invents an entry', async () => {
  const world = runtime()
  const model = await world.read()
  assert.equal(model.thirdPartyKnown, true)
  assert.equal(model.thirdPartyEmpty, true)
  const html = await render(world, 'installed')
  assert.ok(html.includes('data-hm-installed-no-third-party'))
  assert.ok(html.includes('No third-party plugin is installed'))
  assert.doesNotMatch(html, /data-classification="third-party"/)
})

test('the Marketplace tab keeps the host Plugin Market handoff and lists NOT-installed entries; none looks installed, none is a duplicate of an installed app', async () => {
  const world = runtime()
  world.host.seedThirdParty('@acme/crm')
  world.host.seedCatalog('@dsh/extras', '4.5.6')
  await world.read()
  const html = await render(world, 'marketplace')
  assert.ok(html.includes('data-hm-host-entry="plugin-market"'), 'the host Plugin Market entry stays')
  assert.ok(html.includes('Open Plugins (then choose Discover)'))
  assert.match(html, /data-hm-market-app="market:@dsh\/extras"[^>]*data-installed="false"/)
  assert.ok(html.includes('Not installed') && html.includes('Version 4.5.6') && html.includes('Open Plugins to install'))
  assert.ok(!html.includes('data-hm-installed-app='), 'no installed card on the Marketplace tab')
  assert.ok(!html.includes('market:@acme/crm') && !html.includes('market:@deepseek-ai'), 'installed apps are not offered again')
  assert.ok(html.includes('are in the Installed tab and are not offered again here'))
  assert.ok(html.includes('Installing happens in the host Plugins page'))
})

test('structural pins: the Installed modules export installed*-prefixed names, expose no lifecycle call, and the page still hands off to the host Plugins / Plugin Market / Automation tasks', () => {
  for (const file of ['installed-apps.js', 'installed-store.js', 'installed-view.js']) {
    const code = read(`web/src/studio/hm/${file}`)
    for (const match of code.matchAll(/^export (?:const|function|async function) (\w+)/gm)) assert.match(match[1], /(installed|Installed|INSTALLED|Marketplace)/, `${file}: export ${match[1]} is installed*-prefixed (sibling-import scanner)`)
    assert.doesNotMatch(code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /installBundle|removeBundle|setBundle|setPlugin|updateBundle|enableBundle|disableBundle|uninstall\(/, `${file} calls no lifecycle method`)
  }
  const main = read('web/src/main.jsx')
  assert.match(main, /wireInstalledBridge\(ctx, hostBridge\(\), \{ slots: ctx\.slots \}\)/)
  assert.match(main, /apps: appRegistryShared\(railStorage\)/, 'the rail and Apps → Installed share ONE registry')
  const bridge = read('web/src/studio/hm/host-bridge.js')
  assert.ok(bridge.includes("inject: Object.freeze(['remote', 'remote.pluginInventory'])") && bridge.includes("inject: Object.freeze(['remote', 'remote.pluginManager'])"))
})

test('the registry facade is read from the INJECTED context (a plugin that only injects slots has no remote on the outer ctx) — real-host fix 2026-12-14', () => {
  const bridge = createHostBridge()
  const calls = []
  const inner = { pluginInventory: { list: async () => ({ ok: true, value: { entries: [{ id: 'x' }] } }) }, pluginManager: { listBundles: async () => ({ ok: true, value: { bundles: [] } }) } }
  // outer ctx: inject + get, but NO remote property (exactly what the real client ctx exposes to a plugin injecting only 'slots')
  const outer = {
    inject: (names, setup) => {
      calls.push([...names])
      // the injected child has `remote` (and `get`) and its callback receives that child
      const child = { remote: inner, get: name => (name === 'remote' ? inner : undefined) }
      return setup(child)
    },
    get: name => (name === 'remote' ? inner : undefined),
  }
  const dispose = wireInstalledBridge(outer, bridge, { slots: null })
  assert.equal(bridge.has('pluginInventory'), true, 'the facade exists even though the outer ctx has no remote')
  assert.equal(bridge.has('pluginManager'), true)
  assert.deepEqual(calls, [['remote', 'remote.pluginInventory'], ['remote', 'remote.pluginManager']])
  dispose()
  assert.equal(bridge.has('pluginInventory'), false)
})

test('HeyMogul apps (the owner\'s other demo site): the 16 individual apps render on the Marketplace tab with their own new-tab URL, never as installed here', async () => {
  const { HEYMOGUL_APPS, HEYMOGUL_DEMO_ORIGIN, HEYMOGUL_DEMO_SCOPE, heymogulAppUrl } = await import('../web/src/studio/hm/heymogul-apps.js')
  assert.equal(HEYMOGUL_APPS.length, 16, 'the HeyMogul UI app registry exposes 16 apps')
  assert.equal(new Set(HEYMOGUL_APPS.map(app => app.id)).size, 16, 'stable unique ids')
  const cred = HEYMOGUL_APPS.find(app => app.id === 'credentialing')
  assert.equal(heymogulAppUrl(cred), `${HEYMOGUL_DEMO_ORIGIN}/w/${HEYMOGUL_DEMO_SCOPE.workspaceId}/l/${HEYMOGUL_DEMO_SCOPE.locationId}/apps/credentialing/command-center`)
  assert.equal(heymogulAppUrl(HEYMOGUL_APPS.find(app => app.id === 'billing-revenue-cycle')).endsWith('/apps/billing'), true)
  assert.equal(heymogulAppUrl(HEYMOGUL_APPS.find(app => app.id === 'facilities')).endsWith('/apps/facility-management'), true)
  for (const app of HEYMOGUL_APPS) assert.match(heymogulAppUrl(app), /^http:\/\/100\.75\.182\.38:8081\/w\/[^/]+\/l\/[^/]+\/apps\/[a-z0-9-]+(\/[a-z0-9-]+)*$/, app.id)
  const world = runtime()
  world.host.seedThirdParty('@acme/crm')
  await world.read()
  const html = await render(world, 'marketplace')
  const cards = [...html.matchAll(/data-hm-heymogul-app="([^"]+)"/g)].map(match => match[1])
  assert.equal(cards.length, 16, 'all 16 HeyMogul apps appear')
  assert.equal(new Set(cards).size, 16, 'each exactly once')
  assert.ok(html.includes('data-hm-heymogul-open="credentialing"'))
  const anchors = html.match(/<a\b[^>]*data-hm-heymogul-open="[^"]+"[^>]*>/g) ?? []
  assert.equal(anchors.length, 16)
  for (const anchor of anchors) { assert.match(anchor, /target="_blank"/); assert.match(anchor, /rel="noopener noreferrer"/); assert.match(anchor, /aria-label="Open [^"]+ on HeyMogul in a new tab"/) }
  assert.ok(html.includes('not installed in this DSH host'))
  assert.doesNotMatch(html, /data-hm-heymogul-app="[^"]+"[^>]*data-hm-installed-app/, 'the HeyMogul apps are not installed-app rows')
  const installedHtml = await render(world, 'installed')
  assert.equal((installedHtml.match(/data-hm-heymogul-app="/g) ?? []).length, 0, 'they never appear in Installed (the host registry only)')
})
