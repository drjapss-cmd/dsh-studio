// DSH host capabilities in the HeyMogul experience: the inventory, the bridge, and the proof that nothing was lost.
//   - inventory shape and routing (pure)
//   - the bridge against fake host services (right call, disabled with a reason when absent, host refusals reported not swallowed)
//   - the audit against the INSTALLED host sources (skipped, loudly, when no host install is present) incl. NEGATIVE controls
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  GROUPS, HOST_CAPABILITIES, HOST_PANELS, SCANNED, STATUSES, STUDIO_PACKAGE, bridgedEntries, entriesOf, entryById,
} from '../web/src/studio/hm/host-capabilities.js'
import { BRIDGE_SERVICES, createHostBridge, wireHostBridge } from '../web/src/studio/hm/host-bridge.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { findHostRoot, runAudit } from '../tools/audit-host-capabilities.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const catalog = JSON.parse(readFileSync(new URL('./fixtures/host-client-services.json', import.meta.url), 'utf8'))
const hostRoot = findHostRoot()
const hostTest = (name, fn) => test(name, { skip: hostRoot === undefined ? 'no installed DSH host found: the audit cannot run (this is NOT a pass)' : false }, fn)

/* ── the inventory ─────────────────────────────────────────────────────────── */

test('inventory: every capability the owner named has an entry, with a status, a host location and a HeyMogul home', () => {
  const ids = HOST_CAPABILITIES.map(entry => entry.id)
  assert.equal(new Set(ids).size, ids.length, 'unique ids')
  for (const required of ['plugins-installed', 'plugin-market', 'plugin-configuration', 'automation-tasks', 'conversation-view', 'new-session', 'workspace-session-list',
    'host-more-menu', 'settings-account', 'settings-general', 'settings-models', 'permission-presets', 'studio-access', 'studio-github', 'host-mcp']) {
    assert.ok(ids.includes(required), `missing: ${required}`)
  }
  assert.deepEqual(GROUPS.map(group => group.id), ['workspaces', 'plugins', 'automation', 'more', 'settings', 'permissions', 'integrations', 'studio'])
  for (const entry of HOST_CAPABILITIES) {
    assert.ok(STATUSES.includes(entry.status), `${entry.id} status`)
    assert.ok(GROUPS.some(group => group.id === entry.group), `${entry.id} group`)
    assert.ok(entry.label.length > 2 && entry.description.length > 10 && entry.host.length > 4, `${entry.id} is described`)
    assert.ok(entry.hm !== undefined && entry.hm.label.length > 3, `${entry.id} has a HeyMogul home`)
    if (entry.status === 'bridged') assert.ok(entry.bridge !== undefined && BRIDGE_SERVICES.includes(entry.bridge.service), `${entry.id} bridge`)
    else assert.equal(entry.bridge, undefined, `${entry.id} is not bridged, so it must not claim a bridge`)
    if (entry.status === 'host-only' || entry.status === 'config-only') assert.ok(String(entry.note ?? '').length > 20, `${entry.id} says where to find it / why it is not bridged`)
    if (entry.status === 'host-only' || entry.status === 'bridged') assert.ok(entry.probe !== undefined, `${entry.id} carries host evidence`)
  }
  assert.ok(Object.isFrozen(HOST_CAPABILITIES))
})

test('every HeyMogul home is a valid route (nothing points at a dead destination)', () => {
  for (const entry of HOST_CAPABILITIES) {
    const route = parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: entry.hm.surface, query: entry.hm.query ?? {} }))
    assert.equal(route.ok, true, `${entry.id} -> ${entry.hm.surface}`)
    for (const [key, value] of Object.entries(entry.hm.query ?? {})) assert.equal(route.query[key], value, `${entry.id}: query ${key}=${value} survives route cleaning`)
  }
})

test('semantics are kept apart: Automation tasks are NOT Routines; the Plugin Market limit is stated, not hidden', () => {
  const automation = entryById('automation-tasks')
  assert.match(automation.description, /conversation/i)
  assert.match(automation.semantics, /not HeyMogul Routines/)
  assert.equal(automation.hm.surface, 'automation')
  assert.notEqual(automation.hm.surface, 'processes', 'never homed under Processes → Routines')
  assert.ok(!HOST_CAPABILITIES.some(entry => entry.hm.query?.tab === 'routines'))
  assert.match(entryById('plugin-market').limit, /no API to open Discover directly/)
  assert.equal(entryById('plugin-market').bridge.method, 'openList')
  assert.equal(HOST_PANELS.schedules, 'schedules')
  assert.equal(entryById('plugin-configuration').bridge.args[0], STUDIO_PACKAGE)
  // the settings opener has no public API: it is reported as host-only, never as bridged
  for (const id of ['settings-account', 'settings-general', 'settings-models', 'settings-agent-presets']) assert.equal(entryById(id).status, 'host-only', id)
  assert.match(entryById('settings-general').note, /no public API for plugins to open Settings/)
})

test('Plugins and the Plugin Market have separate Apps homes (Installed / Marketplace); Studio keeps its own host registrations', () => {
  assert.equal(entryById('plugins-installed').hm.query.tab, 'installed')
  assert.equal(entryById('plugin-market').hm.query.tab, 'marketplace')
  assert.deepEqual([...new Set(entriesOf('studio').flatMap(entry => entry.registration.map(part => part.slot)))].sort(), ['main', 'plugins.tab', 'sidebar.panellist'])
})

/* ── the bridge against fake host services ─────────────────────────────────── */

const fakeServices = () => {
  const calls = []
  return {
    calls,
    layout: { selectPanel: (...args) => { calls.push(['layout.selectPanel', ...args]) }, toggleSidebar: (...args) => { calls.push(['layout.toggleSidebar', ...args]) } },
    uiWorkspace: { startSession: (...args) => { calls.push(['uiWorkspace.startSession', ...args]) } },
    pluginNavigation: { openList: (...args) => { calls.push(['pluginNavigation.openList', ...args]) }, openBundle: (...args) => { calls.push(['pluginNavigation.openBundle', ...args]) } },
  }
}
const provideAll = (bridge, services) => { for (const name of BRIDGE_SERVICES) bridge.provide(name, () => services[name]) }

test('bridge: each bridged capability calls exactly the documented host method with the documented arguments', () => {
  const services = fakeServices()
  const bridge = createHostBridge()
  provideAll(bridge, services)
  for (const entry of bridgedEntries()) assert.deepEqual(bridge.run(entry.id), { ok: true }, entry.id)
  assert.deepEqual(services.calls, [
    ['layout.selectPanel', null],
    ['layout.toggleSidebar'],
    ['uiWorkspace.startSession'],
    ['pluginNavigation.openList'],
    ['pluginNavigation.openBundle', '@marsken/dsh-studio'],
    ['pluginNavigation.openList'],
    ['layout.selectPanel', 'schedules'],
  ])
  assert.deepEqual([...BRIDGE_SERVICES].sort(), ['layout', 'pluginNavigation', 'uiWorkspace'], 'the bridge touches only these three public services')
})

test('bridge: a missing service disables the control WITH a reason; nothing else is called; non-bridged ids never run', () => {
  const services = fakeServices()
  const bridge = createHostBridge()
  bridge.provide('layout', () => services.layout) // pluginNavigation and uiWorkspace absent
  assert.equal(bridge.availability('automation-tasks').available, true)
  const missing = bridge.availability('plugins-installed')
  assert.equal(missing.available, false)
  assert.match(missing.reason, /"pluginNavigation" is not available in this runtime.*host sidebar/)
  assert.deepEqual(bridge.run('plugins-installed'), { ok: false, reason: 'unavailable', message: 'The host service "pluginNavigation" is not available in this runtime' })
  assert.deepEqual(services.calls, [])
  assert.equal(bridge.availability('settings-general').available, false, 'host-only entries have no bridge')
  assert.equal(bridge.run('settings-general').reason, 'unknown_action')
  assert.equal(bridge.run('nope').reason, 'unknown_action')
  // a getter that throws, or returns nothing, is "unavailable", never an exception
  bridge.provide('uiWorkspace', () => { throw new Error('gone') })
  assert.equal(bridge.run('new-session').reason, 'unavailable')
  bridge.provide('uiWorkspace', () => undefined)
  assert.equal(bridge.availability('new-session').available, false)
})

test('bridge: a host that REFUSES (unregistered panel) is reported as failed with its message, not swallowed', () => {
  const bridge = createHostBridge()
  bridge.provide('layout', () => ({ selectPanel: id => { throw new Error(`layout.selectPanel: main panel "${id}" is not registered`) } }))
  const outcome = bridge.run('automation-tasks')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.reason, 'failed')
  assert.match(outcome.message, /main panel "schedules" is not registered/)
})

test('bridge: services can come and go (host disposes a service) and subscribers hear about it', () => {
  const bridge = createHostBridge()
  const seen = []
  const off = bridge.subscribe(() => seen.push(bridge.has('layout')))
  bridge.provide('layout', () => ({ selectPanel() {} }))
  bridge.withdraw('layout')
  bridge.withdraw('layout') // idempotent
  off()
  bridge.provide('layout', () => ({}))
  assert.deepEqual(seen, [true, false])
})

test('wireHostBridge mirrors the host\'s own More menu: ctx.inject([name], …) per service, ctx.get(name) at call time, tolerant of a bare context', () => {
  const services = fakeServices()
  const injected = []
  let disposed = 0
  const ctx = {
    inject(names, setup) { injected.push(names); const dispose = setup({}); return () => { dispose(); disposed += 1 } },
    get: name => services[name],
  }
  const bridge = createHostBridge()
  const dispose = wireHostBridge(ctx, bridge)
  assert.deepEqual(injected.map(names => names[0]).sort(), ['layout', 'pluginNavigation', 'uiWorkspace'])
  assert.deepEqual(bridge.run('automation-tasks'), { ok: true })
  dispose()
  assert.equal(disposed, 3)
  assert.equal(bridge.has('layout'), false, 'the bridge forgets the services when the plugin is disposed')
  // a context without inject (or null) leaves the bridge empty instead of throwing
  assert.doesNotThrow(() => wireHostBridge({}, createHostBridge())())
  assert.doesNotThrow(() => wireHostBridge(null, createHostBridge())())
  // an inject that throws for an unknown service name does not break the others
  const picky = { inject(names, setup) { if (names[0] === 'uiWorkspace') throw new Error('unknown service'); setup({}); return () => {} }, get: name => services[name] }
  const b2 = createHostBridge()
  wireHostBridge(picky, b2)
  assert.equal(b2.has('layout'), true)
  assert.equal(b2.has('uiWorkspace'), false)
})

test('the bridged methods exist in the LIVE host client Service catalog snapshot (layout, uiWorkspace); pluginNavigation is verified in source by the audit', () => {
  for (const entry of bridgedEntries().filter(item => item.bridge.service !== 'pluginNavigation')) {
    const signatures = catalog[entry.bridge.service] ?? []
    assert.ok(signatures.some(signature => signature.startsWith(`${entry.bridge.method}(`)), `${entry.bridge.service}.${entry.bridge.method} is in the live catalog`)
  }
  assert.equal(catalog.pluginNavigation, undefined)
})

test('the REAL bundle entry (web/src/main.jsx) registers the three host entry points and wires the bridge', () => {
  // Regression: the bridge was first wired in the generated legacy.js, whose apply() the bundle never calls, so every bridge would have been
  // permanently disabled in a real host while a text test still passed. The entry the bundle exports is main.jsx.
  const entry = readFileSync(join(repo, 'web/src/main.jsx'), 'utf8')
  for (const needle of ["ctx.slots.inject('main'", "ctx.slots.inject('sidebar.panellist'", 'studio.installFeatured(ctx)']) assert.ok(entry.includes(needle), needle)
  assert.match(entry, /import \{[^}]*wireHostBridge[^}]*\} from '\.\/studio\/hm\/host-bridge\.js'/)
  assert.ok(entry.includes('wireHostBridge(ctx, hostBridge())'))
  // ...and before the cleanup closure, so the bridge is disposed with the plugin
  assert.ok(entry.indexOf('wireHostBridge(ctx, hostBridge())') < entry.indexOf('const cleanup ='))
  // the generated legacy.js apply() is not an entry: it must not carry a second, dead wiring
  assert.ok(!readFileSync(join(repo, 'web/src/legacy.js'), 'utf8').includes('wireHostBridge('))
  assert.ok(readFileSync(join(repo, 'client.src.js'), 'utf8').includes("ctx.slots.inject('plugins.tab'"), 'the featured-plugins tab implementation')
})

/* ── the audit against the installed host + negative controls ─────────────── */

hostTest('AUDIT: every inventory probe holds and every host registration of the scanned slots is accounted for', async () => {
  const report = await runAudit({ root: hostRoot })
  const failed = report.checks.filter(check => !check.ok)
  assert.deepEqual(failed.map(check => `${check.id}: ${check.detail}`), [])
  assert.ok(report.distinct >= 25, `the scan really found host registrations (${report.distinct})`)
  assert.ok(report.checks.length >= 80)
  for (const slot of ['sidebar.panellist', 'settings.section', 'plugins.tab', 'sidebar.panellist.actions', 'sidebar.workspaces']) {
    assert.ok(report.checks.some(check => check.id.startsWith(`scan/${slot}#`)), `${slot} was scanned`)
  }
})

/** A copy of the repo's inventory with one edit, so the audit can be run against a mutant. */
function mutant(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'hm-audit-mutant-'))
  const target = join(dir, 'web/src/studio/hm')
  cpSync(join(repo, 'web/src/studio/hm'), target, { recursive: true })
  cpSync(join(repo, 'web/src/main.jsx'), join(dir, 'web/src/main.jsx'))
  cpSync(join(repo, 'client.src.js'), join(dir, 'client.src.js'))
  const file = join(target, 'host-capabilities.js')
  writeFileSync(file, edit(readFileSync(file, 'utf8')))
  return dir
}

hostTest('AUDIT negative control: forgetting a host panel in the inventory FAILS as an unmapped registration', async () => {
  const dir = mutant(text => text.replace("  'sidebar.panellist': { plugins: 'plugins-installed', schedules: 'automation-tasks' },", "  'sidebar.panellist': { plugins: 'plugins-installed' },"))
  try {
    const report = await runAudit({ root: hostRoot, studio: dir })
    assert.equal(report.ok, false)
    assert.ok(report.checks.some(check => !check.ok && check.id === 'scan/sidebar.panellist#schedules' && /UNMAPPED/.test(check.detail)), 'the Automation tasks panel is flagged')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

hostTest('AUDIT negative control: a stale probe (the host no longer says what the inventory claims) FAILS', async () => {
  const dir = mutant(text => text.replace("\"PANEL_ID = 'schedules'\"", '"PANEL_ID = \'automation\'"').replace("P('dsh-client-ui-schedule/src/client/index.ts', \"'schedules' as MainPanelId\")", "P('dsh-client-ui-schedule/src/client/index.ts', \"'automation' as MainPanelId\")"))
  try {
    const report = await runAudit({ root: hostRoot, studio: dir })
    assert.equal(report.ok, false)
    assert.ok(report.checks.some(check => !check.ok && check.id === 'probe/automation-tasks'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

hostTest('AUDIT negative control: an inventory entry mapped to nothing FAILS', async () => {
  const dir = mutant(text => text.replace("'settings.action': { 'open-document': 'settings-open-document' },", "'settings.action': { 'open-document': 'no-such-entry' },"))
  try {
    const report = await runAudit({ root: hostRoot, studio: dir })
    assert.equal(report.ok, false)
    assert.ok(report.checks.some(check => !check.ok && check.id === 'scan/settings.action#open-document'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

hostTest('AUDIT negative control: the Studio plugin dropping a host registration FAILS', async () => {
  const dir = mutant(text => text)
  try {
    const entry = join(dir, 'web/src/main.jsx')
    // main.jsx registers the row in BOTH composition modes (reference + host-native), so the control removes EVERY occurrence: dropping only one is not a dropped registration
    writeFileSync(entry, readFileSync(entry, 'utf8').replaceAll("ctx.slots.inject('sidebar.panellist'", "ctx.slots.inject('sidebar.panellist.removed'"))
    const report = await runAudit({ root: hostRoot, studio: dir })
    assert.equal(report.ok, false)
    assert.ok(report.checks.some(check => !check.ok && check.id === 'studio-registers/studio-sidebar-entry'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the SCANNED table only names inventory entries that exist', () => {
  const ids = new Set(HOST_CAPABILITIES.map(entry => entry.id))
  for (const [slot, mapping] of Object.entries(SCANNED)) for (const [id, target] of Object.entries(mapping)) assert.ok(ids.has(target), `${slot}#${id} -> ${target}`)
})

/* ── view models ───────────────────────────────────────────────────────────── */

import { APPS_TAB_DEFS, HOST_MENU_IDS, appsTabsModel, automationModel, chatBridgeModel, entryModel, hostMenuModel, hostPaneModel } from '../web/src/studio/hm/host-model.js'
const SCOPE = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const allUp = () => { const bridge = createHostBridge(); provideAll(bridge, fakeServices()); return bridge }
const noneUp = () => createHostBridge()

test('host pane: every inventory entry appears exactly once, grouped, with its status words and where it lives', () => {
  const pane = hostPaneModel(allUp(), SCOPE)
  const shown = pane.groups.flatMap(group => group.entries.map(entry => entry.id))
  assert.deepEqual(shown.sort(), HOST_CAPABILITIES.map(entry => entry.id).sort(), 'nothing missing, nothing duplicated')
  assert.equal(pane.total, HOST_CAPABILITIES.length)
  for (const entry of pane.groups.flatMap(group => group.entries)) {
    assert.ok(entry.statusLabel.length > 5 && entry.host.length > 3, entry.id)
    if (entry.status === 'host-only' || entry.status === 'config-only') assert.equal(entry.action.kind, 'none', `${entry.id}: no fake button; the text says where it is`)
  }
  const narrowed = hostPaneModel(allUp(), SCOPE, { group: 'plugins' })
  assert.deepEqual(narrowed.groups.map(group => group.id), ['plugins'])
})

test('actions: bridged entries are enabled only when the host service exists, and say why not; Studio-native settings navigate', () => {
  const up = entryModel(entryById('automation-tasks'), allUp(), SCOPE)
  assert.deepEqual([up.action.kind, up.action.disabled, up.action.label], ['bridge', false, 'Open Automation tasks'])
  const down = entryModel(entryById('automation-tasks'), noneUp(), SCOPE)
  assert.equal(down.action.disabled, true)
  assert.match(down.action.reason, /not available in this runtime/)
  const github = entryModel(entryById('studio-github'), allUp(), SCOPE)
  assert.equal(github.action.kind, 'navigate')
  assert.equal(parsePath(github.action.path).query.section, 'github')
  assert.equal(entryModel(entryById('settings-general'), allUp(), SCOPE).action.kind, 'none')
})

test('Apps tabs: Apps | Installed | Marketplace; Installed lists plugin capabilities, Marketplace states the Discover limit', () => {
  assert.deepEqual(APPS_TAB_DEFS.map(tab => tab.id), ['apps', 'installed', 'marketplace'])
  const route = tab => parsePath(buildPath({ ...SCOPE, surfaceId: 'apps', query: tab === 'apps' ? {} : { tab } }))
  assert.equal(appsTabsModel(route('apps'), allUp(), SCOPE).active, 'apps')
  const installed = appsTabsModel(route('installed'), allUp(), SCOPE)
  assert.deepEqual(installed.entries.map(entry => entry.id), ['plugins-installed', 'plugin-configuration', 'plugin-inventory-settings', 'host-mcp', 'studio-featured-plugins'])
  assert.ok(installed.tabs.every(tab => parsePath(tab.path).ok))
  const market = appsTabsModel(route('marketplace'), allUp(), SCOPE)
  assert.deepEqual(market.entries.map(entry => entry.id), ['plugin-market'])
  assert.match(market.entries[0].limit, /no API to open Discover directly/)
  assert.equal(appsTabsModel(parsePath(buildPath({ ...SCOPE, surfaceId: 'apps' })), noneUp(), SCOPE).active, 'apps')
})

test('Automation page: the host capability plus an explicit contrast with Routines; it never links to Routines as if they were the same', () => {
  const model = automationModel(allUp(), SCOPE)
  assert.equal(model.entry.id, 'automation-tasks')
  assert.ok(model.contrast.length >= 4)
  assert.match(model.contrast.find(row => row.aspect === 'What a run does').automation, /message to a conversation/)
  assert.match(model.contrast.find(row => row.aspect === 'What a run does').routine, /process_run/)
  assert.equal(parsePath(model.routinesPath).query.tab, 'routines')
  assert.match(model.note, /different things/)
})

test('DSH host menu + Chat bridge card: Chat is one destination, the DSH conversation and Plugins stay one click away', () => {
  assert.deepEqual(HOST_MENU_IDS, ['conversation-view', 'new-session', 'plugins-installed', 'plugin-market', 'automation-tasks'])
  const menu = hostMenuModel(allUp(), SCOPE)
  assert.deepEqual(menu.map(row => row.id), HOST_MENU_IDS)
  assert.ok(menu.every(row => row.label.length > 3 && row.disabledReason === ''))
  const off = hostMenuModel(noneUp(), SCOPE)
  assert.ok(off.every(row => row.disabledReason.length > 20), 'every unavailable row explains itself')
  assert.deepEqual(chatBridgeModel(allUp(), SCOPE).map(entry => entry.id), ['conversation-view', 'new-session', 'workspace-session-list'])
})

hostTest('AUDIT negative control: an entry that no longer wires the host bridge FAILS (the regression that made every bridge dead)', async () => {
  const dir = mutant(text => text)
  try {
    const entry = join(dir, 'web/src/main.jsx')
    writeFileSync(entry, readFileSync(entry, 'utf8').replace('disposers.push(wireHostBridge(ctx, hostBridge()))', '// not wired'))
    const report = await runAudit({ root: hostRoot, studio: dir })
    assert.equal(report.ok, false)
    assert.ok(report.checks.some(check => !check.ok && check.id === 'studio-entry/wires-host-bridge'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/* ── regression: leaked template values ("undefined", "null", "[object Object]") in anything a person reads ───────────────────────────── */

const LEAK = /\bundefined\b|\bnull\b|\[object Object\]|\bNaN\b/

test('no human-readable string built from the inventory leaks "undefined" / "null" / "[object Object]" (it printed "…area. undefined" in the host menu)', () => {
  const bad = []
  const check = (where, text) => { if (LEAK.test(String(text))) bad.push(`${where}: ${text}`) }
  for (const entry of HOST_CAPABILITIES) {
    for (const key of ['label', 'description', 'host', 'note', 'limit', 'semantics', 'permission']) if (entry[key] !== undefined) check(`${entry.id}.${key}`, entry[key])
    check(`${entry.id}.hm.label`, entry.hm.label)
  }
  for (const bridge of [allUp(), noneUp()]) {
    for (const row of hostMenuModel(bridge, SCOPE)) for (const key of ['label', 'hint', 'disabledReason']) check(`menu ${row.id}.${key}`, row[key])
    for (const group of hostPaneModel(bridge, SCOPE).groups) for (const entry of group.entries) {
      for (const key of ['label', 'description', 'host', 'statusLabel', 'note', 'limit', 'semantics', 'permission', 'home']) check(`pane ${entry.id}.${key}`, entry[key])
      check(`pane ${entry.id}.action`, `${entry.action.label} ${entry.action.reason}`)
    }
    for (const entry of chatBridgeModel(bridge, SCOPE)) check(`chat ${entry.id}`, `${entry.label} ${entry.description} ${entry.action.reason}`)
    const automation = automationModel(bridge, SCOPE)
    for (const row of automation.contrast) check(`automation ${row.aspect}`, `${row.automation} ${row.routine}`)
    check('automation.note', automation.note)
  }
  assert.deepEqual(bad, [])
  // the menu hint is exactly the host location when there is no limit, and host + limit when there is one
  const menu = Object.fromEntries(hostMenuModel(allUp(), SCOPE).map(row => [row.id, row.hint]))
  assert.equal(menu['conversation-view'], 'Host: main conversation area')
  assert.match(menu['plugin-market'], /^Host sidebar: Plugins → Discover .*\. The host API opens the Plugins page on the Installed tab/)
})
