// The DSH host panel as a contextual, collapsible panel next to the HeyMogul shell (host-panel.js). Pure rules + the control's markup.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { EXPANDED_FROM, HOST_DRAWER_BELOW, autoCollapseDone, hostPanelModel, hostPanelState, hostSidebarIsDrawer, markAutoCollapsed, shouldAutoCollapse } from '../web/src/studio/hm/host-panel.js'
import { entryById } from '../web/src/studio/hm/host-capabilities.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { provideClient } = await import('../web/src/studio/context.js')
provideClient({ h: React.createElement, React })
const { HostPanelControl } = await import('../web/src/studio/hm/host-panel.js')

test('state comes from where the shell\'s OWN box starts: 280 (host sidebar expanded) vs 56 (its rail); anything unmeasurable is "unknown", never guessed', () => {
  assert.equal(hostPanelState(280), 'expanded')
  assert.equal(hostPanelState(420), 'expanded')
  assert.equal(hostPanelState(56), 'collapsed')
  assert.equal(hostPanelState(0), 'collapsed', 'a shell with no host sidebar at all (the preview harness)')
  assert.equal(hostPanelState(EXPANDED_FROM), 'collapsed')
  assert.equal(hostPanelState(EXPANDED_FROM + 1), 'expanded')
  for (const bad of [null, undefined, NaN, 'x']) assert.equal(hostPanelState(bad), 'unknown', String(bad))
})

test('the automatic collapse happens at most once, only when expanded, and only if the host really offers the toggle', () => {
  assert.equal(shouldAutoCollapse({ state: 'expanded', available: true, done: false }), true)
  assert.equal(shouldAutoCollapse({ state: 'expanded', available: true, done: true }), false, 'already done this session: the person may have re-expanded it on purpose')
  assert.equal(shouldAutoCollapse({ state: 'collapsed', available: true, done: false }), false, 'already collapsed')
  assert.equal(shouldAutoCollapse({ state: 'unknown', available: true, done: false }), false, 'never act on a state it could not measure')
  assert.equal(shouldAutoCollapse({ state: 'expanded', available: false, done: false }), false, 'no toggle, no attempt')
  // owner report 2026-12-13: in host-native composition the host sidebar IS the navigation; collapsing it left a bare icon strip with no labels
  assert.equal(shouldAutoCollapse({ state: 'expanded', available: true, done: false, native: true }), false, 'never in native composition')
  assert.equal(shouldAutoCollapse({ state: 'expanded', available: true, done: false, native: false }), true, 'the reference shell still does')
})

test('the model: hidden on a phone (the host sidebar is a drawer there), disabled WITH the reason when the service is missing, otherwise names what the next click does', () => {
  assert.deepEqual(hostPanelModel({ state: 'expanded', availability: { available: true }, mobile: true }), { visible: false })
  const missing = hostPanelModel({ state: 'expanded', availability: { available: false, reason: 'The host service "layout" is not available in this runtime' } })
  assert.deepEqual([missing.visible, missing.available], [true, false])
  assert.match(missing.reason, /layout.*not available/)
  const open = hostPanelModel({ state: 'expanded', availability: { available: true } })
  assert.deepEqual([open.pressed, open.label], [true, 'Hide DSH host panel'])
  assert.match(open.hint, /only full navigation/)
  const closed = hostPanelModel({ state: 'collapsed', availability: { available: true } })
  assert.deepEqual([closed.pressed, closed.label], [false, 'Show DSH host panel'])
  assert.match(closed.hint, /host's own panel, not HeyMogul/)
})

test('the control: a real button with a stable hook, aria-pressed, a title that explains, and aria-disabled with the reason when unavailable (never a dead button)', () => {
  const html = model => renderToStaticMarkup(React.createElement(HostPanelControl, { model, onToggle: () => {} }))
  const expanded = html(hostPanelModel({ state: 'expanded', availability: { available: true } }))
  assert.match(expanded, /<button type="button" data-hm-host-panel="expanded" aria-label="Hide DSH host panel" aria-pressed="true"/)
  assert.match(expanded, />Hide host panel</)
  const collapsed = html(hostPanelModel({ state: 'collapsed', availability: { available: true } }))
  assert.match(collapsed, /data-hm-host-panel="collapsed" aria-label="Show DSH host panel" aria-pressed="false"/)
  const blocked = html(hostPanelModel({ state: 'expanded', availability: { available: false, reason: 'No host bridge is wired in this runtime.' } }))
  assert.match(blocked, /data-hm-host-panel="unavailable"/)
  assert.match(blocked, /aria-disabled="true"/)
  assert.match(blocked, /title="No host bridge is wired in this runtime\."/)
  assert.ok(!/aria-pressed/.test(blocked), 'a disabled control does not claim a pressed state')
  assert.equal(html({ visible: false }), '', 'hidden on a phone')
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(readFileSync(new URL('../web/src/studio/hm/host-panel.js', import.meta.url), 'utf8').replace(/&#\d+;/g, '')), 'no hex colours')
})

test('the session flag is storage-safe: absent or throwing storage never throws and never blocks', () => {
  assert.equal(autoCollapseDone(), false, 'no window in Node')
  assert.doesNotThrow(() => markAutoCollapsed())
  globalThis.window = { sessionStorage: { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } } }
  try {
    assert.equal(autoCollapseDone(), false)
    assert.doesNotThrow(() => markAutoCollapsed())
  } finally { delete globalThis.window }
  const store = new Map()
  globalThis.window = { sessionStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } } }
  try { assert.equal(autoCollapseDone(), false); markAutoCollapsed(); assert.equal(autoCollapseDone(), true) } finally { delete globalThis.window }
})

test('wiring: the inventory entry is the documented public ctx.layout.toggleSidebar, the shell uses the module (and still does no storage I/O itself), the page passes the bridge', () => {
  const entry = entryById('host-sidebar-toggle')
  assert.deepEqual(entry.bridge, { service: 'layout', method: 'toggleSidebar', args: [] })
  assert.equal(entry.status, 'bridged')
  const shell = readFileSync(new URL('../web/src/studio/hm/shell.js', import.meta.url), 'utf8')
  assert.match(shell, /h\(HostPanelControl, \{ model: hostModel/)
  assert.ok(!/sessionStorage|localStorage/.test(shell), 'storage lives in host-panel.js')
  const page = readFileSync(new URL('../client.src.js', import.meta.url), 'utf8')
  assert.match(page, /hostPanel: \{ availability: hostBridge\(\)\.availability\('host-sidebar-toggle'\), toggle: \(\) => \{ hostBridge\(\)\.run\('host-sidebar-toggle'\) \} \}/)
})

test('the host sidebar is a DRAWER below 768px of FRAME width (found in the real host at 640-767: the control was still shown and did nothing useful): the control is hidden there, never at 768 and above', () => {
  assert.equal(HOST_DRAWER_BELOW, 768)
  for (const width of [320, 390, 500, 639, 640, 700, 767]) assert.equal(hostSidebarIsDrawer(width), true, String(width))
  for (const width of [768, 900, 1440]) assert.equal(hostSidebarIsDrawer(width), false, String(width))
  for (const unknown of [null, undefined, NaN, 'x']) assert.equal(hostSidebarIsDrawer(unknown), false, `unmeasured ${String(unknown)} is not assumed to be a drawer`)
  assert.deepEqual(hostPanelModel({ state: 'collapsed', availability: { available: true }, mobile: hostSidebarIsDrawer(700) }), { visible: false })
})
