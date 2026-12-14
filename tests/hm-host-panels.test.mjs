// DSH host capability panels inside the HeyMogul experience: HostEntryCard, AutomationPage, HostCapabilitiesPane, ChatBridgeCard, the Apps tabs,
// and runHostEntry against a fake bridge. Rendered with react-dom/server; the host services are fakes injected through setHostBridge().
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { GROUPS, HOST_CAPABILITIES, bridgedEntries, entryById } from '../web/src/studio/hm/host-capabilities.js'
import { BRIDGE_SERVICES, createHostBridge, hostBridge, setHostBridge } from '../web/src/studio/hm/host-bridge.js'
import { STATUS_LABEL, entryModel } from '../web/src/studio/hm/host-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const fakeServices = () => {
  const calls = []
  return {
    calls,
    layout: { selectPanel: (...args) => { calls.push(['layout.selectPanel', ...args]) }, toggleSidebar: (...args) => { calls.push(['layout.toggleSidebar', ...args]) } },
    uiWorkspace: { startSession: (...args) => { calls.push(['uiWorkspace.startSession', ...args]) } },
    pluginNavigation: { openList: (...args) => { calls.push(['pluginNavigation.openList', ...args]) }, openBundle: (...args) => { calls.push(['pluginNavigation.openBundle', ...args]) } },
  }
}
const bridgeUp = (services = fakeServices()) => {
  const bridge = createHostBridge()
  for (const name of BRIDGE_SERVICES) bridge.provide(name, () => services[name])
  return bridge
}
const bridgeDown = () => createHostBridge()

const toasts = []
async function mount(bridge) {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h, React, toast: (message, kind) => { toasts.push([message, kind]) } })
  setHostBridge(bridge)
  return import('../web/src/studio/hm/host-panels.js')
}
const scaffolds = () => import('../web/src/studio/hm/scaffolds.js')
const route = (surfaceId, params = {}, query = {}) => {
  const parsed = parsePath(buildPath({ ...S, surfaceId, params, query }))
  assert.equal(parsed.ok, true)
  return parsed
}
const render = element => renderToStaticMarkup(element)
const articles = html => [...html.matchAll(/<article\b[^>]*data-hm-host-entry="([^"]+)"[^>]*>[\s\S]*?<\/article>/g)].map(match => ({ id: match[1], html: match[0] }))
const buttonsOf = html => [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0])
const noop = () => {}

/* ── HostEntryCard ── */

test('HostEntryCard: a bridged entry is an enabled button when its service is up and aria-disabled WITH a visible reason when it is absent', async () => {
  const up = await mount(bridgeUp())
  for (const entry of bridgedEntries()) {
    const html = render(h(up.HostEntryCard, { entry: entryModel(entry, hostBridge(), S), navigate: noop }))
    assert.match(html, new RegExp(`data-hm-host-entry="${entry.id}"`))
    assert.match(html, new RegExp(`data-status="${entry.status}"`))
    assert.match(html, new RegExp(`data-hm-host-action="${entry.id}"`), `${entry.id} has its action`)
    assert.doesNotMatch(html, /aria-disabled/, `${entry.id} is enabled when the service is up`)
    assert.doesNotMatch(html, /data-hm-disabled-reason/)
    assert.ok(html.includes(STATUS_LABEL.bridged))
  }
  const down = await mount(bridgeDown())
  for (const entry of bridgedEntries()) {
    const model = entryModel(entry, hostBridge(), S)
    const html = render(h(down.HostEntryCard, { entry: model, navigate: noop }))
    const [button] = buttonsOf(html)
    assert.match(button, /aria-disabled="true"/, `${entry.id} is aria-disabled when the service is absent`)
    assert.match(button, /aria-describedby="hm-host-reason-/)
    assert.match(html, new RegExp(`data-hm-disabled-reason="${entry.id}"`))
    assert.ok(html.includes(model.action.reason.replace(/"/g, '&quot;')), `${entry.id} shows the reason as text`)
    assert.ok(model.action.reason.length >= 20)
    assert.doesNotMatch(button, /\sdisabled(=|\s|>)/, 'stays focusable and explained')
  }
})

test('HostEntryCard: host-only and config-only entries have NO button and say where they live', async () => {
  const { HostEntryCard } = await mount(bridgeUp())
  const entries = HOST_CAPABILITIES.filter(entry => entry.status === 'host-only' || entry.status === 'config-only')
  assert.ok(entries.length >= 10)
  for (const entry of entries) {
    const html = render(h(HostEntryCard, { entry: entryModel(entry, hostBridge(), S), navigate: noop }))
    assert.equal(buttonsOf(html).length, 0, `${entry.id} has no button`)
    assert.ok(html.includes('Where it lives:'), entry.id)
    assert.match(html, new RegExp(`data-hm-host-where="${entry.id}"`))
    assert.ok(html.includes(STATUS_LABEL[entry.status]))
    assert.ok(html.includes(entry.note.slice(0, 40).replace(/'/g, '&#x27;')), `${entry.id} shows its note`)
  }
})

test('HostEntryCard: studio-native Workspace Settings entries navigate; other studio-native entries have no button; limit / semantics / permission are visible', async () => {
  const { HostEntryCard } = await mount(bridgeUp())
  const calls = []
  const settings = entryById('studio-github')
  const model = entryModel(settings, hostBridge(), S)
  const html = render(h(HostEntryCard, { entry: model, navigate: path => calls.push(path) }))
  assert.equal(buttonsOf(html).length, 1)
  assert.match(html, /data-hm-host-action="studio-github"/)
  assert.equal(model.action.kind, 'navigate')
  assert.equal(parsePath(model.action.path).ok, true)
  assert.equal(buttonsOf(render(h(HostEntryCard, { entry: entryModel(entryById('studio-main-panel'), hostBridge(), S), navigate: noop }))).length, 0)
  const market = render(h(HostEntryCard, { entry: entryModel(entryById('plugin-market'), hostBridge(), S), navigate: noop }))
  assert.ok(market.includes('Limit: The host API opens the Plugins page on the Installed tab'))
  assert.ok(market.includes('Permissions: Indexes are third-party content'))
  const automation = render(h(HostEntryCard, { entry: entryModel(entryById('automation-tasks'), hostBridge(), S), navigate: noop }))
  assert.ok(automation.includes('They are not HeyMogul Routines'), 'the semantics sentence is visible')
})

/* ── Host pane ── */

test('HostCapabilitiesPane: lists every inventory id exactly once, grouped, with h3 group headings (bridges up and down)', async () => {
  for (const bridge of [bridgeUp(), bridgeDown()]) {
    const { HostCapabilitiesPane } = await mount(bridge)
    const html = render(h(HostCapabilitiesPane, { scope: S, group: '', navigate: noop }))
    const found = articles(html).map(entry => entry.id)
    assert.equal(found.length, HOST_CAPABILITIES.length)
    assert.deepEqual([...found].sort(), HOST_CAPABILITIES.map(entry => entry.id).sort(), 'every inventory id, once')
    assert.equal(new Set(found).size, found.length)
    for (const group of GROUPS) assert.match(html, new RegExp(`data-hm-host-group="${group.id}"`))
    assert.equal((html.match(/<h3\b/g) ?? []).length, GROUPS.length, 'one h3 per group')
    assert.ok(html.includes(`Showing ${HOST_CAPABILITIES.length} of ${HOST_CAPABILITIES.length}`))
    assert.doesNotMatch(html, /data-hm-host-show-all/, 'nothing to widen')
    const disabled = (html.match(/aria-disabled="true"/g) ?? []).length
    const reasons = (html.match(/data-hm-disabled-reason=/g) ?? []).length
    if (bridge.has('layout')) assert.equal(disabled, 0, 'all up: nothing is disabled')
    else {
      assert.equal(disabled, bridgedEntries().length, 'all down: every bridged control is aria-disabled')
      assert.equal(reasons, disabled, 'each disabled control shows its reason')
      for (const entry of articles(html).filter(item => /data-status="bridged"/.test(item.html))) {
        assert.doesNotMatch(buttonsOf(entry.html)[0], /^<button(?![^>]*aria-disabled)/, `${entry.id}: no enabled bridge button while its service is absent`)
      }
    }
  }
})

test('HostCapabilitiesPane: narrowing to one group shows only that group and offers Show all groups (which navigates to the unfiltered pane)', async () => {
  const { HostCapabilitiesPane } = await mount(bridgeUp())
  const html = render(h(HostCapabilitiesPane, { scope: S, group: 'plugins', navigate: noop }))
  const ids = articles(html).map(entry => entry.id)
  assert.deepEqual(ids.sort(), HOST_CAPABILITIES.filter(entry => entry.group === 'plugins').map(entry => entry.id).sort())
  assert.equal((html.match(/data-hm-host-group="/g) ?? []).length, 1)
  assert.match(html, /data-hm-host-show-all/)
  assert.ok(html.includes('Show all groups'))
  assert.match(html, /data-hm-host-pane="plugins"/)
  assert.ok(html.includes(`Showing ${ids.length} of ${HOST_CAPABILITIES.length}`))
})

/* ── Apps tabs ── */

test('AppsDirectory tabs: aria-selected follows ?tab, Marketplace shows the Discover limit, Installed lists the host plugin entries', async () => {
  await mount(bridgeUp())
  const { AppsDirectory } = await scaffolds()
  const expected = { apps: [], installed: ['plugins-installed', 'plugin-configuration', 'plugin-inventory-settings', 'host-mcp', 'studio-featured-plugins'], marketplace: ['plugin-market'] }
  for (const [tab, ids] of Object.entries(expected)) {
    const html = render(h(AppsDirectory, { route: route('apps', {}, tab === 'apps' ? {} : { tab }), navigate: noop }))
    assert.match(html, /role="tablist"/)
    assert.equal((html.match(/role="tab"/g) ?? []).length, 3)
    assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1)
    for (const id of ['apps', 'installed', 'marketplace']) {
      const button = html.match(new RegExp(`<button\\b[^>]*data-hm-apps-tab="${id}"[^>]*>`))?.[0]
      assert.ok(button, `${id} tab exists`)
      assert.equal(/aria-selected="true"/.test(button), id === tab, `${id} selected state for ?tab=${tab}`)
    }
    assert.deepEqual(articles(html).map(entry => entry.id), ids, `${tab} lists its host entries`)
    assert.equal(/data-hm-app="dsh-delivery"/.test(html), tab === 'apps', 'the DSH Delivery card is only on the Apps tab')
    assert.equal(html.includes('Other apps are not part of this demonstration.'), tab === 'apps')
  }
  const marketplace = render(h(AppsDirectory, { route: route('apps', {}, { tab: 'marketplace' }), navigate: noop }))
  assert.ok(marketplace.includes('there is no API to open Discover directly'), 'the Discover limit is stated')
  assert.ok(marketplace.includes('Open Plugins (then choose Discover)'))
  const bogus = render(h(AppsDirectory, { route: route('apps', {}, { tab: 'bogus' }), navigate: noop }))
  assert.match(bogus, /data-hm-app="dsh-delivery"/, 'an invalid tab falls back to Apps')
})

test('AppsDirectory tabs: with the host services absent the plugin buttons are disabled with reasons, never dead', async () => {
  await mount(bridgeDown())
  const { AppsDirectory } = await scaffolds()
  const html = render(h(AppsDirectory, { route: route('apps', {}, { tab: 'installed' }), navigate: noop }))
  const bridged = articles(html).filter(entry => /data-status="bridged"/.test(entry.html))
  assert.equal(bridged.length, 2)
  for (const entry of bridged) {
    assert.match(entry.html, /aria-disabled="true"/)
    assert.match(entry.html, /data-hm-disabled-reason=/)
  }
  const hostOnly = articles(html).find(entry => entry.id === 'plugin-inventory-settings')
  assert.equal(buttonsOf(hostOnly.html).length, 0)
})

/* ── Automation (DSH) ── */

test('AutomationPage: heading, capability card, labelled contrast table, note, and a link to Processes → Routines', async () => {
  for (const bridge of [bridgeUp(), bridgeDown()]) {
    const { AutomationPage } = await mount(bridge)
    const calls = []
    const html = render(h(AutomationPage, { route: route('automation'), navigate: path => calls.push(path) }))
    assert.match(html, /data-hm-automation=""/)
    assert.match(html, /<h1[^>]*>Automation \(DSH\)<\/h1>/)
    const [card] = articles(html)
    assert.equal(card.id, 'automation-tasks')
    assert.equal(articles(html).length, 1)
    const heading = card.html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)[1]
    assert.equal(heading, 'Automation tasks')
    assert.doesNotMatch(heading, /Routine/i, 'Automation tasks is never called Routines')
    assert.doesNotMatch(card.html.match(/<span[^>]*data-status[^>]*>[\s\S]*?<\/span>/)[0], /Routine/i)
    assert.match(html, /data-hm-automation-contrast=""/)
    assert.match(html, /role="table"[^>]*aria-labelledby="hm-automation-contrast-title"/)
    assert.ok(html.includes('Automation tasks vs Routines'))
    assert.equal((html.match(/role="row"/g) ?? []).length, 5, 'one header row and four contrast rows')
    assert.equal((html.match(/role="columnheader"/g) ?? []).length, 3)
    assert.equal((html.match(/data-hm-contrast-row=/g) ?? []).length, 4)
    for (const aspect of ['What it is', 'What a run does', 'References', 'Where it lives']) assert.ok(html.includes(aspect), aspect)
    assert.match(html, /grid-cols-1[^"]*sm:grid-cols-3/, 'rows stack on narrow widths and become columns from sm')
    assert.match(html, /sm:hidden/, 'cells carry their own labels on narrow widths')
    assert.doesNotMatch(html, /overflow-x-(auto|scroll)/, 'no horizontal scroll container')
    assert.ok(html.includes('They are different things with different owners.'))
    assert.match(html, /data-hm-automation-routines/)
    assert.ok(html.includes('Go to Processes → Routines (a different feature, not these tasks)'))
    assert.match(html, /min-h-11/)
    if (bridge.has('layout')) assert.doesNotMatch(card.html, /aria-disabled/)
    else {
      assert.match(card.html, /aria-disabled="true"/)
      assert.match(card.html, /data-hm-disabled-reason="automation-tasks"/)
    }
  }
})

/* ── Chat bridge ── */

test('ChatBridgeCard: titled "DSH conversations stay in the host" with three entries; the Chat scaffold still carries its P04 label', async () => {
  const { ChatBridgeCard } = await mount(bridgeUp())
  const html = render(h(ChatBridgeCard, { scope: S, navigate: noop }))
  assert.match(html, /data-hm-chat-bridge=""/)
  assert.ok(html.includes('DSH conversations stay in the host'))
  assert.deepEqual(articles(html).map(entry => entry.id), ['conversation-view', 'new-session', 'workspace-session-list'])
  assert.equal(buttonsOf(html).length, 2, 'two bridged buttons; the session list is host-only and has none')
  const { SurfaceScaffold } = await scaffolds()
  const chat = render(h(SurfaceScaffold, { route: route('chat'), navigate: noop }))
  assert.match(chat, /data-hm-scaffold="chat"/)
  assert.match(chat, /data-hm-phase="P04"/)
  assert.ok(chat.includes('Planned for P04 — Chat and Inbox. Not implemented in this build.'))
  assert.match(chat, /data-hm-chat-bridge=""/)
  assert.equal(articles(chat).length, 3)
  const inbox = render(h(SurfaceScaffold, { route: route('inbox'), navigate: noop }))
  assert.doesNotMatch(inbox, /data-hm-chat-bridge/, 'only Chat carries the bridge card')
})

/* ── runHostEntry and the hook ── */

test('runHostEntry: calls the documented host method silently on success; a refusal or absent service is toasted with the entry label', async () => {
  const services = fakeServices()
  const { runHostEntry } = await mount(bridgeUp(services))
  toasts.length = 0
  assert.deepEqual(runHostEntry('plugins-installed'), { ok: true })
  assert.deepEqual(runHostEntry('plugin-configuration'), { ok: true })
  assert.deepEqual(runHostEntry('automation-tasks'), { ok: true })
  assert.deepEqual(services.calls, [['pluginNavigation.openList'], ['pluginNavigation.openBundle', '@marsken/dsh-studio'], ['layout.selectPanel', 'schedules']])
  assert.equal(toasts.length, 0, 'success is silent: the host navigates')

  const refusing = createHostBridge()
  refusing.provide('layout', () => ({ selectPanel: id => { throw new Error(`main panel "${id}" is not registered`) } }))
  await mount(refusing)
  const failed = runHostEntry('automation-tasks')
  assert.equal(failed.ok, false)
  assert.equal(failed.reason, 'failed')
  assert.deepEqual(toasts.at(-1), ['Automation tasks: main panel "schedules" is not registered', 'error'])

  await mount(bridgeDown())
  const absent = runHostEntry('new-session')
  assert.equal(absent.ok, false)
  assert.equal(absent.reason, 'unavailable')
  assert.equal(toasts.at(-1)[1], 'error')
  assert.ok(toasts.at(-1)[0].startsWith('Start a new session: '))
  const unknown = runHostEntry('not-an-entry')
  assert.equal(unknown.ok, false)
  assert.ok(toasts.at(-1)[0].startsWith('not-an-entry: '))
})

test('useHostBridgeVersion: renders the bridge version, which changes when a host service appears or disappears', async () => {
  const bridge = createHostBridge()
  const { useHostBridgeVersion } = await mount(bridge)
  const Probe = () => h('span', {}, `v${useHostBridgeVersion()}`)
  const before = render(h(Probe))
  bridge.provide('layout', () => ({ selectPanel() {} }))
  const added = render(h(Probe))
  bridge.withdraw('layout')
  const removed = render(h(Probe))
  assert.equal(before, '<span>v0</span>')
  assert.notEqual(added, before)
  assert.notEqual(removed, added)
  let notified = 0
  const stop = bridge.subscribe(() => { notified += 1 })
  bridge.provide('uiWorkspace', () => ({}))
  stop()
  bridge.provide('uiWorkspace', () => ({ startSession() {} }))
  assert.equal(notified, 1, 'the hook subscribes through bridge.subscribe, which is unsubscribable')
})

/* ── source conventions ── */

test('host-panels.js: no BoardUI import, 44px targets, focus rings, dark partners; scaffolds.js reuses the same cards', () => {
  const panels = read('web/src/studio/hm/host-panels.js')
  assert.doesNotMatch(panels, /^import .*boardui/im, 'plain Node can render it')
  assert.match(panels, /min-h-11/)
  assert.match(panels, /focus-visible:ring-2/)
  assert.match(panels, /dark:bg-slate-900/)
  assert.match(panels, /React\.useSyncExternalStore/)
  assert.doesNotMatch(panels, /process_run|subtask/)
  const scaffolds = read('web/src/studio/hm/scaffolds.js')
  assert.match(scaffolds, /from '\.\/host-panels\.js'/)
  assert.match(scaffolds, /'data-hm-apps-tab'/)
  assert.match(scaffolds, /ChatBridgeCard/)
})

/* ── CopyId: abbreviated on screen, FULL when copied (P03) ──────────────────────────────────────────────────────────── */
test('CopyId: the visible id may be abbreviated; the title, the data attribute and the Copy button always carry the FULL value', async () => {
  const { abbreviateHash, abbreviateId, CopyId } = await import('../web/src/studio/hm/copy-id.js')
  const sha = 'a'.repeat(40)
  const hash = '4db8a324c318e5fa8b69e46275b46b540b9efd05e6a8cc3c87814716994ec21e'
  assert.equal(abbreviateId(sha, { head: 10 }), `${'a'.repeat(10)}…`)
  assert.equal(abbreviateId('task-14'), 'task-14', 'a value that already fits is not shortened')
  assert.equal(abbreviateHash(hash), 'sha256:4db8…c21e', 'the spec\'s own display form')
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient({ h: React.createElement, React })
  const html = renderToStaticMarkup(React.createElement(CopyId, { value: hash, hash: true, label: 'QA verdict hash' }))
  assert.match(html, /sha256:4db8…c21e/)
  assert.ok(html.includes(`data-hm-copy-id="${hash}"`), 'the full value is on the element')
  assert.ok(html.includes(`title="${hash}"`), 'and in the title')
  assert.ok(html.includes(`aria-label="Copy full QA verdict hash: ${hash}"`), 'and in the accessible name of the Copy button')
  assert.match(renderToStaticMarkup(React.createElement(CopyId, { value: '' })), /not recorded/, 'an empty value is said to be not recorded, not shown as a blank id')
})
