// Host-native composition: the destinations are HOST PANELS (sidebar.panellist + main), derived from the rail so the two cannot drift. Pure rules.
import assert from 'node:assert/strict'
import test from 'node:test'

import { CORE_RAIL } from '../web/src/studio/hm/nav.js'
import { SURFACES, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import {
  FALLBACK_PANEL_ID, NATIVE_PANELS, NAV_KEY, PANEL_ORDER_BASE, defaultPathFor, panelById, panelIdForRoute, panelIdForSurface, resolveNavMode, shouldClaimRoute, targetPanelForRoute,
} from '../web/src/studio/hm/native-panels.js'

test('one host panel per core rail destination, in rail order, ids prefixed so they never collide with a host or plugin panel, order right after the host rows', () => {
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.rail), CORE_RAIL.map(item => item.id))
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.id), ['hm-inbox', 'hm-chat', 'hm-projects', 'hm-processes', 'hm-team', 'hm-apps'])
  // The row's LABEL is the owner's Command rename; the id / rail / surface / iconKey stay 'inbox' and the route segment is still /inbox.
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.label), ['Command', 'Chat', 'Projects', 'Processes', 'Team', 'Apps'])
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.rail), ['inbox', 'chat', 'projects', 'processes', 'team', 'apps'])
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.iconKey), ['Inbox', 'MessageSquare', 'Folder', 'Workflow', 'Users', 'LayoutGrid'])
  assert.deepEqual(NATIVE_PANELS.map(panel => panel.order), NATIVE_PANELS.map((_, index) => PANEL_ORDER_BASE + index))
  assert.ok(NATIVE_PANELS.every(panel => panel.order > 10), 'after Plugins (0) and Automation tasks (10)')
  assert.equal(new Set(NATIVE_PANELS.map(panel => panel.id)).size, NATIVE_PANELS.length)
  for (const panel of NATIVE_PANELS) assert.ok(panel.label.length > 2 && panel.iconKey.length > 2 && panel.hint.length > 5, panel.id)
  assert.ok(!NATIVE_PANELS.some(panel => ['process_run', 'subtask', 'routines'].includes(panel.rail)), 'no frozen Slice-7 vocabulary and no Routines destination')
  assert.deepEqual(Object.isFrozen(NATIVE_PANELS), true)
})

test('every route surface belongs to exactly one panel: the core ones to their own, the rest to the fallback Studio panel', () => {
  const expected = { inbox: 'hm-inbox', chat: 'hm-chat', 'chat-group': 'hm-chat', projects: 'hm-projects', project: 'hm-projects', processes: 'hm-processes', team: 'hm-team', 'team-routing': 'hm-team', apps: 'hm-apps', app: 'hm-apps', 'app-page': 'hm-apps', automation: FALLBACK_PANEL_ID, sites: FALLBACK_PANEL_ID, knowledge: FALLBACK_PANEL_ID, 'workspace-settings': FALLBACK_PANEL_ID }
  for (const surface of SURFACES) assert.equal(panelIdForSurface(surface.id), expected[surface.id], surface.id)
  assert.deepEqual(SURFACES.map(surface => surface.id).sort(), Object.keys(expected).sort(), 'no surface was left out of the mapping')
  assert.equal(panelIdForSurface('nope'), FALLBACK_PANEL_ID, 'an unknown surface lands on the fallback, never on nothing')
  assert.equal(panelIdForRoute(parsePath('/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?view=board')), 'hm-projects', 'a project route belongs to the Projects panel')
  assert.equal(panelIdForRoute(undefined), FALLBACK_PANEL_ID)
})

test('selecting a row opens that destination\'s front door in the CURRENT scope (the scope is never reset by switching panel)', () => {
  const scope = { workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' }
  assert.equal(defaultPathFor('hm-projects', scope), '/w/ws-heymogul/l/loc-qa-sandbox/projects')
  assert.equal(defaultPathFor('hm-inbox', { workspaceId: 'ws-other', locationId: 'loc-b' }), '/w/ws-other/l/loc-b/inbox')
  assert.equal(defaultPathFor(FALLBACK_PANEL_ID, scope), '', 'the fallback panel has no front door of its own')
  assert.equal(defaultPathFor('bogus', scope), '')
  for (const panel of NATIVE_PANELS) assert.equal(parsePath(defaultPathFor(panel.id, DEFAULT_SCOPE)).ok, true, `${panel.id} front door is a valid route`)
})

test('route and panel stay in step WITHOUT a fight: a deep link into this panel is never overwritten; only a foreign route is claimed; a page link to another destination switches the host panel', () => {
  const route = path => parsePath(path)
  const projects = route('/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?view=board')
  assert.equal(shouldClaimRoute('hm-projects', projects), false, 'a deep link into Projects stays')
  assert.equal(shouldClaimRoute('hm-projects', route('/w/ws-heymogul/l/loc-qa-sandbox/inbox')), true, 'the route was left over from another panel: claim the front door')
  assert.equal(targetPanelForRoute('hm-projects', projects), '', 'nothing to switch')
  assert.equal(targetPanelForRoute('hm-chat', route('/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime')), 'hm-projects', 'a link from Chat to a project switches the host to the Projects row')
  assert.equal(targetPanelForRoute('hm-projects', route('/w/ws-heymogul/l/loc-qa-sandbox/automation')), FALLBACK_PANEL_ID)
  // the two functions are consistent: after the host switches to the target, that panel does not claim (no ping-pong)
  for (const from of NATIVE_PANELS) for (const to of SURFACES) {
    const target = targetPanelForRoute(from.id, { surfaceId: to.id })
    if (target !== '') assert.equal(shouldClaimRoute(target, { surfaceId: to.id }), false, `${from.id} -> ${to.id}: the target panel keeps the route`)
  }
})

test('the mode is OPT-IN: ?hmNav=native (remembered) or a stored preference; anything else is the reference shell, and a bad value never switches anything', () => {
  const store = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value) }, map } }
  assert.equal(resolveNavMode({ search: '', storage: store() }), 'rail', 'the Rail composition is the default (owner decision 2026-12-13)')
  const kept = store()
  assert.equal(resolveNavMode({ search: '?hmNav=native', storage: kept }), 'native')
  assert.equal(kept.map.get(NAV_KEY), 'native', 'remembered for the next load')
  assert.equal(resolveNavMode({ search: '', storage: kept }), 'native')
  assert.equal(resolveNavMode({ search: '?hmNav=shell', storage: kept }), 'shell', 'and it can be switched back')
  assert.equal(resolveNavMode({ search: '', storage: kept }), 'shell')
  assert.equal(resolveNavMode({ search: '?hmNav=weird', storage: store() }), 'rail')
  assert.equal(resolveNavMode({ search: '?hmNav=native', storage: { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } } }), 'native', 'private mode: still honoured for this load')
  assert.equal(resolveNavMode({}), 'rail')
  assert.equal(panelById('hm-team').rail, 'team')
})

/* ── the registrations themselves (the host audit does not know the per-destination panels) ───────────────────────────────────────────────────────────── */
import { readFileSync } from 'node:fs'

test('main.jsx registers EVERY destination as a host panel through the two documented seats with the SAME id (row + main), plus the row-less fallback; the reference registration is intact', () => {
  const source = readFileSync(new URL('../web/src/main.jsx', import.meta.url), 'utf8')
  assert.match(source, /if \(navMode === 'native'\) \{/)
  assert.match(source, /for \(const panel of NATIVE_PANELS\) \{/, 'one registration per destination, from the single list')
  assert.match(source, /ctx\.slots\.register\(\{ name: 'main', key: panel\.id \}, Panel\)/, 'the main panel is keyed by the panel id')
  assert.match(source, /ctx\.slots\.register\(\{ name: 'sidebar\.panellist', id: panel\.id, order: panel\.order, label: \(\) => panel\.label \}, Icon\)/, 'the row has the SAME id, the declared order and the label')
  assert.match(source, /ctx\.slots\.register\(\{ name: 'main', key: 'studio' \}, nativeBridge\(FALLBACK_PANEL_ID\)\)/, 'the fallback panel is registered WITHOUT a row')
  assert.ok(!/name: 'sidebar\.panellist', id: 'studio'[^]*?nativeBridge/.test(source), 'and the fallback never gets a row of its own')
  // the reference branch is still exactly one `studio` row + one `studio` main
  assert.match(source, /\} else \{\s*disposers\.push\(ctx\.slots\.inject\('main', \(\) => ctx\.slots\.register\(\s*\{ name: 'main', key: 'studio' \}, StudioBridge,/)
  assert.match(source, /\{ name: 'sidebar\.panellist', id: 'studio', order: 12, label: \(\) => 'Studio' \}, studio\.StudioIcon/)
  // no destination may collide with a host or reference id
  for (const panel of NATIVE_PANELS) assert.ok(!['studio', 'plugins', 'schedule', 'scheduleTask'].includes(panel.id), panel.id)
})

test('the page is told which panel it is (props.nativePanel) and only then switches panels: the reference shell never touches ctx.layout.selectPanel on its own', () => {
  const page = readFileSync(new URL('../client.src.js', import.meta.url), 'utf8')
  assert.match(page, /const nativePanel = String\(props\?\.nativePanel \?\? ''\)/)
  assert.match(page, /if \(nativePanel === '' \|\| !hmActive\) return/, 'no native panel -> the effect does nothing')
  assert.match(page, /composition: nativePanel !== '' \? 'native' : undefined/)
  const main = readFileSync(new URL('../web/src/main.jsx', import.meta.url), 'utf8')
  assert.match(main, /setInterval\([^]*?attempts >= 25\) clearInterval\(timer\)/, 'the deep-link selection retries a bounded number of times, never an open loop')
})

import { createRouteMemory } from '../web/src/studio/hm/native-panels.js'

test('route memory: selecting a row again returns to where that destination was LAST left (same scope), never to another panel\'s route or another scope', () => {
  const memory = createRouteMemory()
  const scope = { workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' }
  const board = parsePath('/w/ws-heymogul/l/loc-qa-sandbox/projects/proj-runtime?view=board')
  assert.equal(memory.restore('hm-projects', scope), '/w/ws-heymogul/l/loc-qa-sandbox/projects', 'nothing remembered: the front door')
  assert.equal(memory.remember('hm-projects', board), true)
  assert.equal(memory.restore('hm-projects', scope), board.path, 'the project Board, not the list')
  assert.equal(memory.remember('hm-projects', parsePath('/w/ws-heymogul/l/loc-qa-sandbox/inbox')), false, 'a route that belongs to another panel is never filed under this one')
  assert.equal(memory.restore('hm-projects', scope), board.path, 'and did not overwrite it')
  assert.equal(memory.restore('hm-inbox', scope), '/w/ws-heymogul/l/loc-qa-sandbox/inbox', 'other panels are independent')
  // scope: after switching location the old route would be the WRONG scope
  assert.equal(memory.restore('hm-projects', { workspaceId: 'ws-heymogul', locationId: 'loc-other' }), '/w/ws-heymogul/l/loc-other/projects')
  assert.equal(memory.restore('hm-projects', { workspaceId: 'ws-other', locationId: 'loc-qa-sandbox' }), '/w/ws-other/l/loc-qa-sandbox/projects')
  for (const bad of [undefined, null, { ok: false }, { ok: true, path: '' }]) assert.equal(memory.remember('hm-projects', bad), false, JSON.stringify(bad))
  memory.forget('hm-projects')
  assert.equal(memory.restore('hm-projects', scope), '/w/ws-heymogul/l/loc-qa-sandbox/projects')
  assert.equal(memory.size(), 0)
  assert.equal(createRouteMemory().size(), 0, 'each memory is its own')
})

test('the page restores from the memory and records only while a native panel is active; the help text matches the composition', async () => {
  const page = readFileSync(new URL('../client.src.js', import.meta.url), 'utf8')
  assert.match(page, /const front = hmRouteMemory\.restore\(nativePanel, hmScope\)/)
  assert.match(page, /hmRouteMemory\.remember\(nativePanel, hmRoute\)/)
  assert.match(page, /const hmNativeMemory = createRouteMemory\(\)\n    function StudioPage/, 'one memory per bundle load, outside the component, so it survives the remount')
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.match(shell, /composition === 'native'\s*\? h\('p', \{ key: 'b' \}, 'Use the DSH sidebar rows/)
})
