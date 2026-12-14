// HeyMogul shell (P01): pure shell model + source-level hook checks + a server render of the real component.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

import {
  MOBILE_MAX_WIDTH, SYNTHETIC_FULL, SYNTHETIC_SHORT, WIDE_MIN_WIDTH, WIDE_WITH_EXTRAS_MIN_WIDTH, accountMenuModel, accountModel, appearanceModel, badgeText,
  closesMenu, closesOnFocusOut, colorSchemeFor, headerModel, identityModel, layoutFor, radioKeyTarget,
  accountRowPath, railActiveState, railPath, safeHref, sanitizeActions, scopeSwitchPath, shellSurfaceIds, syntheticBadgeText, viewportToggleVisible,
} from '../web/src/studio/hm/shell-model.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { ACCOUNT_MENU, OVERFLOW_IDS } from '../web/src/studio/hm/nav.js'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const routeFor = (surfaceId, scope = DEFAULT_SCOPE, extra = {}) => parsePath(buildPath({ ...scope, surfaceId, ...extra }))

/* ── pure model ── */

test('layoutFor: the shell width decides, the Phone preview forces mobile, an unmeasured width is desktop', () => {
  assert.equal(layoutFor(1280, 'desktop'), 'desktop')
  assert.equal(layoutFor(MOBILE_MAX_WIDTH, 'desktop'), 'desktop')
  assert.equal(layoutFor(MOBILE_MAX_WIDTH - 1, 'desktop'), 'mobile')
  assert.equal(layoutFor(390, 'desktop'), 'mobile')
  assert.equal(layoutFor(1280, 'phone'), 'mobile')
  assert.equal(layoutFor(undefined, 'desktop'), 'desktop')
  assert.equal(layoutFor(null, 'desktop'), 'desktop')
  assert.equal(layoutFor(Number.NaN, 'phone'), 'mobile')
  assert.equal(layoutFor(1280), 'desktop')
})

test('the Desktop | Phone toggle is hidden when the panel itself is already mobile (it would do nothing)', () => {
  assert.equal(viewportToggleVisible(1280), true)
  assert.equal(viewportToggleVisible(MOBILE_MAX_WIDTH), true)
  assert.equal(viewportToggleVisible(MOBILE_MAX_WIDTH - 1), false)
  assert.equal(viewportToggleVisible(undefined), true)
})

test('synthetic badge: full sentence only on a wide desktop shell; short text elsewhere; the sentence is always available for aria-label', () => {
  assert.equal(SYNTHETIC_FULL, 'Prototype — synthetic data — no real external effects')
  const wide = syntheticBadgeText(WIDE_MIN_WIDTH, 'desktop')
  assert.deepEqual([wide.text, wide.full, wide.sentence], [SYNTHETIC_FULL, true, SYNTHETIC_FULL])
  const medium = syntheticBadgeText(WIDE_MIN_WIDTH - 1, 'desktop')
  assert.deepEqual([medium.text, medium.full], [SYNTHETIC_SHORT, false])
  assert.equal(medium.sentence, SYNTHETIC_FULL)
  const mobile = syntheticBadgeText(1600, 'mobile') // a Phone preview inside a very wide panel
  assert.deepEqual([mobile.text, mobile.full], [SYNTHETIC_SHORT, false])
  assert.equal(SYNTHETIC_SHORT, 'Synthetic prototype')
})

test('headerModel: wordmark / tier chip only on wide desktop; nothing wide on mobile; no route pill at any width', () => {
  assert.deepEqual(headerModel(1300, 'desktop'), { wordmark: true, workspaceTier: true, paletteLabel: true, badgeFull: true })
  const medium = headerModel(950, 'desktop')
  assert.equal(medium.wordmark, false)
  assert.equal(medium.paletteLabel, true)
  assert.equal(headerModel(700, 'desktop').paletteLabel, false)
  const mobile = headerModel(2000, 'mobile')
  assert.deepEqual(Object.values(mobile), [false, false, false, false])
  for (const width of [390, 700, 950, 1300, 2000]) for (const layout of ['desktop', 'mobile']) assert.equal('routePath' in headerModel(width, layout), false, `${layout} ${width}`)
})

test('badge text: only positive counts, capped at 99+', () => {
  assert.equal(badgeText(0), '')
  assert.equal(badgeText(-3), '')
  assert.equal(badgeText(undefined), '')
  assert.equal(badgeText(2), '2')
  assert.equal(badgeText(250), '99+')
})

test('railPath keeps the scope; scopeSwitchPath keeps the surface, lands on a workspace\'s first location, and refuses invalid scopes', () => {
  const route = routeFor('processes', DEFAULT_SCOPE, { query: { tab: 'runs' } })
  assert.equal(railPath(route, 'team'), '/w/ws-heymogul/l/loc-qa-sandbox/team')
  assert.equal(scopeSwitchPath(route, 'ws-heymogul', 'loc-runtime-lab'), '/w/ws-heymogul/l/loc-runtime-lab/processes?tab=runs')
  assert.equal(scopeSwitchPath(route, 'ws-factory'), '/w/ws-factory/l/loc-factory-hq/processes?tab=runs')
  assert.equal(scopeSwitchPath(route, 'ws-heymogul'), '/w/ws-heymogul/l/loc-qa-sandbox/processes?tab=runs')
  assert.equal(scopeSwitchPath(route, 'ws-nope'), null)
  assert.equal(scopeSwitchPath(route, 'ws-factory', 'loc-qa-sandbox'), null, 'a workspace never takes another workspace\'s location')
  assert.equal(scopeSwitchPath(route, 'ws-heymogul', 'loc-factory-hq'), null)
  assert.ok(parsePath(scopeSwitchPath(route, 'ws-factory')).ok, 'every switch path parses')
})

test('railActiveState: core destinations light their own item, every More module lights More (no pin preference since D22), settings light nothing', () => {
  assert.deepEqual(railActiveState(routeFor('inbox')), { activeId: 'inbox', moreActive: false })
  assert.deepEqual(railActiveState(routeFor('projects')), { activeId: 'projects', moreActive: false })
  assert.deepEqual(railActiveState(routeFor('processes')), { activeId: 'processes', moreActive: false })
  assert.deepEqual(railActiveState(routeFor('sites')), { activeId: 'more', moreActive: true })
  assert.deepEqual(railActiveState(routeFor('sites'), ['sites']), { activeId: 'more', moreActive: true }, 'a stale pinned argument is ignored')
  assert.deepEqual(railActiveState(routeFor('workspace-settings')), { activeId: '', moreActive: false })
  assert.deepEqual(railActiveState(routeFor('app', DEFAULT_SCOPE, { params: { appSlug: 'dsh-delivery' } })), { activeId: 'apps', moreActive: false })
})

test('accountMenuModel: the declared rows, disabled ones carry their reason; Classic is not a user-facing row any more', () => {
  const rows = accountMenuModel()
  assert.deepEqual(rows.map(row => row.id), ACCOUNT_MENU.map(entry => entry.id))
  for (const row of rows) {
    if (row.result === 'disabled') assert.ok(row.reason.length > 10, `${row.id} explains why it is disabled`)
    if (row.result === 'navigate') assert.ok(row.surface, `${row.id} names its surface`)
  }
  assert.ok(rows.every(row => row.result === 'navigate' && row.surface && row.hint), 'every account row navigates and has a hint')
  assert.deepEqual(rows.find(row => row.id === 'platform-admin').query, { section: 'host', group: 'plugins' })
  assert.deepEqual(rows.find(row => row.id === 'workspace-settings').query, { section: 'host', group: 'workspaces' }, 'Workspace Settings is the DSH host\'s workspaces destination, not Studio Settings (P03A: three distinct settings destinations)')
  assert.ok(!rows.some(row => /classic/i.test(row.id + row.label)))
  assert.ok(!accountMenuModel({ onClassic() {} }).some(row => row.id === 'classic'), 'a stray onClassic is ignored')
})

test('accountModel: groups in the specified order; absent props render nothing', () => {
  assert.deepEqual(accountModel({}).groups, ['persona', 'settings'])
  assert.deepEqual(accountModel().groups, ['persona', 'settings'])
  const full = accountModel({
    identity: { label: 'admin@dsh', title: 'Signed in', tone: 'admin' },
    authActions: [{ id: 'sign-out', label: 'Sign out', hint: 'End the session', onSelect() {} }],
    workspaceActions: [{ id: 'refresh', label: 'Refresh' }],
    appearance: { value: 'system', options: [{ id: 'system', label: 'System' }], onChange() {} },
  })
  assert.deepEqual(full.groups, ['persona', 'identity', 'auth', 'settings', 'workspace', 'appearance'])
  assert.equal(accountModel({ identity: { label: '  ' } }).identity, null)
  assert.equal(accountModel({ appearance: { value: 'dark', options: [{ id: 'dark', label: 'Dark' }] } }).appearance, null, 'no handler: nothing to render')
})

test('identityModel: tone is admin or user, with a text label', () => {
  assert.deepEqual(identityModel({ label: 'Pat', title: 'pat@x', tone: 'admin' }), { label: 'Pat', title: 'pat@x', tone: 'admin', toneLabel: 'Admin' })
  assert.deepEqual(identityModel({ label: 'Sam', tone: 'weird' }), { label: 'Sam', title: '', tone: 'user', toneLabel: 'User' })
  assert.equal(identityModel(undefined), null)
})

test('sanitizeActions / safeHref: ids and labels required, duplicates dropped, only safe links become <a>', () => {
  const list = sanitizeActions([
    { id: 'refresh', label: 'Refresh', onSelect() {} },
    { id: 'export-tasks', label: 'Export tasks', href: '/export/tasks.csv', download: true },
    { id: 'export-requirements', label: 'Export', href: 'javascript:alert(1)' },
    { id: 'refresh', label: 'dup' }, { id: '', label: 'no id' }, { id: 'x' }, null,
  ])
  assert.deepEqual(list.map(entry => entry.id), ['refresh', 'export-tasks', 'export-requirements'])
  assert.equal(list[1].href, '/export/tasks.csv')
  assert.equal(list[1].download, '')
  assert.equal(list[2].href, undefined, 'javascript: is never a link')
  assert.equal(typeof list[0].onSelect, 'function')
  assert.deepEqual(sanitizeActions(undefined), [])
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.test/x', ' /a b', 'ftp://x', '']) assert.equal(safeHref(bad), '', bad)
  for (const good of ['/export/a.csv', './a.csv', '#top', 'https://x.test/a', 'blob:https://x.test/1']) assert.equal(safeHref(good), good, good)
})

test('appearanceModel: roving tabindex (checked, else first); radioKeyTarget moves and wraps with the arrow keys', () => {
  const options = [{ id: 'system', label: 'System' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]
  const onChange = () => {}
  const model = appearanceModel({ value: 'light', options, onChange })
  assert.deepEqual(model.options.map(option => [option.id, option.checked, option.tabbable]), [['system', false, false], ['light', true, true], ['dark', false, false]])
  assert.deepEqual(appearanceModel({ value: 'nope', options, onChange }).options.map(option => option.tabbable), [true, false, false])
  assert.equal(appearanceModel({ value: 'light', options: [], onChange }), null)
  assert.equal(appearanceModel({ value: 'light', options, onChange: 'x' }), null)
  assert.equal(radioKeyTarget(3, 0, 'ArrowRight'), 1)
  assert.equal(radioKeyTarget(3, 2, 'ArrowRight'), 0)
  assert.equal(radioKeyTarget(3, 2, 'ArrowDown'), 0)
  assert.equal(radioKeyTarget(3, 0, 'ArrowLeft'), 2)
  assert.equal(radioKeyTarget(3, 1, 'ArrowUp'), 0)
  assert.equal(radioKeyTarget(3, 1, 'Home'), 0)
  assert.equal(radioKeyTarget(3, 1, 'End'), 2)
  assert.equal(radioKeyTarget(3, 1, 'Enter'), null)
  assert.equal(radioKeyTarget(0, 0, 'ArrowRight'), null)
})

test('theme and header extras helpers', () => {
  assert.equal(colorSchemeFor('dark'), 'dark')
  assert.equal(colorSchemeFor('light'), 'light')
  assert.equal(colorSchemeFor(undefined), 'light')
  assert.equal(syntheticBadgeText(1200, 'desktop').full, true)
  assert.equal(syntheticBadgeText(1200, 'desktop', { hasExtras: true }).full, false, 'extras need room: the short text keeps the Create button on screen')
  assert.equal(syntheticBadgeText(WIDE_WITH_EXTRAS_MIN_WIDTH, 'desktop', { hasExtras: true }).full, true)
  assert.equal(headerModel(1200, 'desktop', { hasExtras: true }).badgeFull, false)
  // owner decision 2026-12-13: no long route pill in the header; the route and scope ids stay internal (routing, data isolation, authorization)
  assert.equal('routePath' in headerModel(1200, 'desktop', { hasExtras: true }), false, 'the header model no longer offers a route pill')
})

test('the shell model no longer carries the in-page navigation helpers (D22): no pin toggle, no bottom-nav scroll rule, no menu-height cap, no badge label, no DSH host group', async () => {
  const model = await import('../web/src/studio/hm/shell-model.js')
  for (const gone of ['pinToggleModel', 'mobileNavNeedsScroll', 'menuMaxHeight', 'badgeLabel', 'sanitizeHostActions', 'HOST_GROUP_TITLE', 'HOST_GROUP_NOTE']) assert.equal(model[gone], undefined, `${gone} is gone`)
  assert.deepEqual(accountModel({ hostActions: [{ id: 'plugins', label: 'Plugins' }] }).groups, ['persona', 'settings'], 'a stray hostActions list creates no group')
  assert.equal('hostActions' in accountModel({}), false)
})

test('escape / focus-out helpers', () => {
  assert.equal(closesMenu('Escape'), true)
  assert.equal(closesMenu('Enter'), false)
  assert.equal(closesOnFocusOut({ hasRelatedTarget: true, relatedTargetInside: false }), true)
  assert.equal(closesOnFocusOut({ hasRelatedTarget: true, relatedTargetInside: true }), false)
  assert.equal(closesOnFocusOut({ hasRelatedTarget: false, relatedTargetInside: false }), false)
})

test('every surface a shell control opens is a real, buildable surface', () => {
  for (const id of shellSurfaceIds()) assert.ok(parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: id })).ok, id)
  assert.ok(shellSurfaceIds().includes('workspace-settings'))
  for (const id of OVERFLOW_IDS) assert.ok(shellSurfaceIds().includes(id))
})

/* ── source-level checks on shell.js ── */

const shellSource = read('web/src/studio/hm/shell.js')

test('shell.js carries every data hook the tests and the browser checks depend on', () => {
  const hooks = [
    'data-hm-shell', 'data-hm-layout', 'data-hm-surface', 'data-hm-scope', 'data-hm-header', 'data-hm-brand', 'data-hm-workspace-trigger', 'data-hm-workspace-option',
    'data-hm-location-trigger', 'data-hm-location-option', 'data-hm-synthetic-badge', 'data-hm-viewport-toggle', 'data-hm-viewport', 'data-hm-create', 'data-hm-create-item',
    'data-hm-more-open',
    'data-hm-account-trigger', 'data-hm-account-menu', 'data-hm-account-item', 'data-hm-header-extras', 'data-hm-identity', 'data-hm-auth-action',
    'data-hm-workspace-action', 'data-hm-appearance', 'data-hm-appearance-option',
    'data-hm-mobile-sheet', 'data-hm-outlet',
  ]
  // the two pickers' hooks moved with the standalone view (rail-scope.js, drawn by the shell AND the host Conversation header); the shell draws that view
  const rendered = shellSource + read('web/src/studio/hm/rail-scope.js')
  assert.match(shellSource, /railScopePickers\(h, /)
  for (const hook of hooks) assert.ok(rendered.includes(`'${hook}'`), `${hook} is rendered`)
})

test('shell.js draws NO navigation of its own (D22): no in-page rail, bottom bar, More menu / sheet, pin toggle, Help button or DSH-host group, and no composition / pinned props', () => {
  for (const gone of ['data-hm-rail', 'data-hm-rail-item', 'data-hm-rail-list', 'data-hm-rail-footer', 'data-hm-badge', 'data-hm-more-trigger', 'data-hm-more-menu', 'data-hm-pin', 'data-hm-help',
    'data-hm-mobile-nav', 'data-hm-mobile-item', 'data-hm-mobile-more', 'data-hm-nav-active-bar', 'data-hm-host-menu-item', 'data-hm-host-note', 'sheet-more', 'togglePinned', 'onPinnedChange', 'hostActions']) {
    assert.ok(!shellSource.includes(gone), `shell.js no longer mentions ${gone}`)
  }
  assert.ok(!/composition\s*===/.test(shellSource), 'no composition prop: the shell is always the rail / fallback-rows shell')
  assert.ok(!shellSource.includes("'aria-label': 'Primary'"), 'the only "Primary" navigation is the rail in the host sidebar (rail-views.js)')
})

test('Classic is gone from the shell: no prop, no row, no hook', () => {
  assert.ok(!/classic/i.test(shellSource), 'shell.js does not mention Classic at all')
  assert.ok(!/onClassic/.test(read('web/src/studio/hm/shell-model.js')) || /ignored/.test(read('tests/hm-shell.test.mjs')))
  assert.ok(!shellSource.includes('data-hm-classic-toggle'))
})

test('shell.js only imports allowed modules (no BoardUI, no window.location, no network)', () => {
  const imports = [...shellSource.matchAll(/from '([^']+)'/g)].map(match => match[1])
  for (const name of imports) assert.ok(['../context.js', './nav.js', './scope.js', './shell-model.js', './host-panel.js', './workbench-views.js', './workbench-route.js', './rail-brand.js', './rail-header.js', './rail-scope.js', './rail-account.js', 'lucide-react'].includes(name), `unexpected import ${name}`)
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|window\.location|location\.hash|localStorage|sessionStorage/.test(shellSource), 'the shell does no I/O of its own')
})

test('shell.js: accessibility and motion contracts', () => {
  assert.ok(shellSource.includes("'aria-expanded'") && shellSource.includes("'aria-controls'"))
  assert.ok(shellSource.includes('focus-visible:ring-2') && shellSource.includes('ring-indigo-500'))
  assert.ok(shellSource.includes('motion-reduce:') || shellSource.includes('motion-safe:'))
  assert.ok(shellSource.includes('Skip to content'))
  assert.ok(shellSource.includes("'aria-haspopup'") === false, 'menus use the disclosure pattern, not aria-haspopup')
  assert.ok(shellSource.includes('ResizeObserver'), 'layout follows the shell\'s own width')
  assert.ok(!shellSource.includes("'data-theme'"), 'the shell no longer forces a theme: it follows the real one')
  assert.ok(shellSource.includes('colorSchemeFor(theme)'))
  assert.ok(shellSource.includes('role: \'radiogroup\'') && shellSource.includes('role: \'radio\''))
  assert.ok(!/(?:color|background(?:Color)?|borderColor)\s*:\s*'#[0-9a-f]{3,8}'/i.test(shellSource), 'no inline hard-coded hex colours (ui guard)')
})

/* ── server render of the real component ── */

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

let shellModule
/** Loads a copy of shell.js with lucide-react stubbed. Once per run; the temp dir is removed as soon as the module is in memory. */
async function loadShell() {
  if (shellModule === undefined) shellModule = loadShellOnce()
  return shellModule
}
async function loadShellOnce() {
  const root = new URL('../web/src/studio/hm/', import.meta.url)
  let src = shellSource
  const icons = src.match(/import \{([^}]*)\} from 'lucide-react'/)[1].split(',').map(name => name.trim()).filter(Boolean)
  const dir = mkdtempSync(join(tmpdir(), 'hm-shell-'))
  const stub = icons.map(name => `export const ${name} = props => globalThis.__testH('svg', { 'data-icon': '${name}', className: props.className, 'aria-hidden': props['aria-hidden'] })`).join('\n')
  writeFileSync(join(dir, 'icons.mjs'), stub)
  src = src.replace("from 'lucide-react'", `from '${pathToFileURL(join(dir, 'icons.mjs')).href}'`)
  src = src.replace(/from '\.\.\/context\.js'/, `from '${new URL('../context.js', root).href}'`)
  src = src.replace(/from '\.\/([\w-]+\.js)'/g, (_, file) => `from '${new URL(file, root).href}'`)
  const file = join(dir, 'shell.mjs')
  writeFileSync(file, src)
  try { return await import(pathToFileURL(file).href) } finally { rmSync(dir, { recursive: true, force: true }) }
}

const noop = () => {}
async function render(props) {
  const { provideClient } = await import('../web/src/studio/context.js')
  globalThis.__testH = React.createElement
  provideClient({ h: React.createElement, React })
  const { HeyMogulShell } = await loadShell()
  return renderToStaticMarkup(React.createElement(HeyMogulShell, {
    navigate: noop, badges: { inbox: 2, chat: 3 }, createActions: [], ...props,
  }, React.createElement('div', { 'data-probe': 'child' }, 'child content')))
}

const tagWith = (html, attr) => [...html.matchAll(new RegExp(`<(button|a|div|nav|header|main|span)\\b[^>]*${attr}[^>]*>`, 'g'))].map(match => match[0])
const attrOf = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]

test('desktop render: layout, scope hooks, NO in-page navigation, the account menu in the header', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1280 })
  const shell = tagWith(html, 'data-hm-shell=')[0]
  assert.equal(attrOf(shell, 'data-hm-layout'), 'desktop')
  assert.equal(attrOf(shell, 'data-hm-surface'), 'inbox')
  assert.equal(attrOf(shell, 'data-hm-scope'), 'ws-heymogul/loc-qa-sandbox')
  assert.equal(attrOf(shell, 'data-theme'), undefined, 'the shell does not force a theme')
  for (const hook of ['data-hm-rail', 'data-hm-rail-item', 'data-hm-mobile-nav', 'data-hm-more-trigger', 'data-hm-badge', 'data-hm-help=']) assert.ok(!html.includes(hook), `no ${hook}: the rail lives in the host sidebar`)
  assert.ok(!/<nav[^>]*aria-label="Primary"/.test(html))

  assert.ok(html.includes('data-hm-brand') && html.includes('HeyMogul!'))
  assert.match(html, /<span[^>]*text-sm font-bold[^>]*>HeyMogul!<\/span>/, 'wordmark visible on a wide shell')
  const headerHtml = html.slice(html.indexOf('data-hm-header'), html.indexOf('data-hm-outlet'))
  assert.ok(!html.includes('data-hm-route-path'), 'no route pill in the header')
  assert.ok(!/\/w\/ws-heymogul|loc-qa-sandbox|ws-heymogul/.test(headerHtml.replace(/data-hm-[a-z-]+="[^"]*"/g, '')), 'no raw workspace / location id or route text is rendered in the header (the dropdowns show names)')
  const badge = tagWith(html, 'data-hm-synthetic-badge')[0]
  assert.equal(attrOf(badge, 'aria-label'), SYNTHETIC_FULL)
  assert.ok(html.includes(`>${SYNTHETIC_FULL}</span>`), 'full sentence at >= 1100px')
  assert.ok(html.includes('data-hm-workspace-trigger') && html.includes('data-hm-location-trigger'))
  assert.ok(html.includes('data-hm-account-trigger'))
  assert.match(html, /<main[^>]*id="hm-outlet"[^>]*data-hm-outlet=[^>]*><div data-probe="child">child content<\/div><\/main>/)
  assert.ok(html.indexOf('Skip to content') < html.indexOf('data-hm-header'), 'the skip link is the first focusable element')
  assert.match(html, /<a[^>]*href="#hm-outlet"/)
  const toggle = tagWith(html, 'data-hm-viewport=').map(tag => [attrOf(tag, 'data-hm-viewport'), attrOf(tag, 'aria-pressed')])
  assert.deepEqual(toggle, [['desktop', 'true'], ['phone', 'false']])
  assert.ok(!html.includes('data-hm-palette'), 'no palette button without a handler')
})

test('medium desktop width: short badge text, still the full sentence in aria-label; wordmark and path pill drop out', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 900, onOpenPalette: noop })
  assert.equal(attrOf(tagWith(html, 'data-hm-shell=')[0], 'data-hm-layout'), 'desktop')
  assert.ok(html.includes(`>${SYNTHETIC_SHORT}</span>`))
  assert.equal(attrOf(tagWith(html, 'data-hm-synthetic-badge')[0], 'aria-label'), SYNTHETIC_FULL)
  assert.ok(!html.includes('data-hm-route-path'))
  assert.match(html, /<span class="sr-only">HeyMogul!<\/span>/)
  assert.ok(html.includes('data-hm-palette'))
})

test('mobile render (narrow shell): no bottom nav (the rail draws its own phone bar), one scope button, visible short badge with the full sentence as its name', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 480 })
  assert.equal(attrOf(tagWith(html, 'data-hm-shell=')[0], 'data-hm-layout'), 'mobile')
  for (const hook of ['data-hm-mobile-nav', 'data-hm-mobile-item', 'data-hm-mobile-more', 'data-hm-rail']) assert.ok(!html.includes(hook), `no ${hook}`)
  assert.ok(html.includes(`>${SYNTHETIC_SHORT}</span>`))
  assert.equal(attrOf(tagWith(html, 'data-hm-synthetic-badge')[0], 'aria-label'), SYNTHETIC_FULL)
  assert.ok(!html.includes('data-hm-viewport-toggle'), 'a narrow panel is already mobile: no toggle that does nothing')
  assert.ok(html.includes('data-hm-scope-trigger'))
  assert.ok(!html.includes('data-hm-workspace-trigger'))
  assert.match(tagWith(html, 'data-hm-create')[0], /min-h-\[44px\]/)
})

test('Phone preview in a wide panel: 390px mobile frame, toggle shows Phone pressed', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1400, initialViewport: 'phone' })
  assert.equal(attrOf(tagWith(html, 'data-hm-shell=')[0], 'data-hm-layout'), 'mobile')
  const frame = tagWith(html, 'data-hm-frame=')[0]
  assert.equal(attrOf(frame, 'data-hm-frame'), 'phone')
  assert.match(attrOf(frame, 'style'), /width:390px/)
  assert.deepEqual(tagWith(html, 'data-hm-viewport=').map(tag => [attrOf(tag, 'data-hm-viewport'), attrOf(tag, 'aria-pressed')]), [['desktop', 'false'], ['phone', 'true']])
  assert.ok(!html.includes('data-hm-mobile-nav'))
  assert.ok(html.includes(`>${SYNTHETIC_SHORT}</span>`))
})

test('a stale `pinned` prop changes nothing and the shell has no More button: the render is identical with or without it (D22)', async () => {
  const plain = await render({ route: routeFor('inbox'), initialWidth: 1280 })
  assert.equal(await render({ route: routeFor('inbox'), initialWidth: 1280, pinned: ['knowledge'], onPinnedChange: noop }), plain)
  assert.ok(!plain.includes('data-hm-more-trigger') && !plain.includes('data-hm-pin='))
})

test('More modules live in the account menu: Sites, Knowledge, Automation (Clock icon) with their descriptions, no pin control, for the desktop and the mobile layout', async () => {
  for (const width of [1280, 480]) {
    const html = await render({ route: routeFor('inbox'), initialWidth: width, initialOpen: 'account' })
    assert.deepEqual(tagWith(html, 'data-hm-more-open=').map(tag => attrOf(tag, 'data-hm-more-open')), ['sites', 'knowledge', 'automation'], String(width))
    assert.ok(html.includes('DSH Automation tasks: scheduled messages to conversations'))
    assert.match(html, /data-hm-more-open="automation"[\s\S]*?data-icon="Clock"/)
    assert.ok(!html.includes('data-hm-pin=') && !html.includes('Pin to Rail'), 'nothing can be pinned any more')
    assert.ok(html.includes('Help · this demonstration'), 'Help lives in the account menu')
  }
  assert.match(shellSource, /Clock,/)
})

test('account menu: disabled rows are aria-disabled with their reason as visible text; navigate row is enabled; no Classic row', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'account', onClassic: noop }) // a stray onClassic must be ignored
  assert.equal(attrOf(tagWith(html, 'data-hm-account-trigger')[0], 'aria-expanded'), 'true')
  const rows = tagWith(html, 'data-hm-account-item=')
  assert.deepEqual(rows.map(tag => attrOf(tag, 'data-hm-account-item')), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings'])
  for (const entry of ACCOUNT_MENU) {
    const tag = rows.find(row => attrOf(row, 'data-hm-account-item') === entry.id)
    if (entry.result === 'disabled') {
      assert.equal(attrOf(tag, 'aria-disabled'), 'true', entry.id)
      assert.ok(html.includes(entry.reason), `${entry.id} reason is visible text`)
    } else assert.equal(attrOf(tag, 'aria-disabled'), undefined, entry.id)
  }
  assert.ok(!html.includes('data-hm-classic-toggle'))
  assert.ok(!html.includes('Classic DSH layout'))
  assert.ok(html.includes('drj@example.test') && html.includes('Internal (No Billing)'))

})

test('scope pickers list the demo workspaces / locations; the current one is aria-current', async () => {
  const workspaces = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'workspace' })
  const options = tagWith(workspaces, 'data-hm-workspace-option=')
  assert.deepEqual(options.map(tag => attrOf(tag, 'data-hm-workspace-option')), ['ws-heymogul', 'ws-factory'])
  assert.equal(attrOf(options[0], 'aria-current'), 'true')
  assert.equal(attrOf(options[1], 'aria-current'), undefined)
  assert.ok(workspaces.includes('Multi-workspace rollup is not part of this demonstration'))

  const locations = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'location' })
  assert.deepEqual(tagWith(locations, 'data-hm-location-option=').map(tag => attrOf(tag, 'data-hm-location-option')), ['loc-qa-sandbox', 'loc-runtime-lab'])
})

test('Create menu: items with hints; a disabled action is aria-disabled and states its reason', async () => {
  const createActions = [
    { id: 'task', label: 'New task', hint: 'Create a card', onSelect: noop },
    { id: 'process', label: 'New process', hint: 'Start from a template', disabledReason: 'Processes arrive in a later phase.', onSelect: noop },
  ]
  const html = await render({ route: routeFor('inbox'), initialWidth: 1280, createActions, initialOpen: 'create' })
  const items = tagWith(html, 'data-hm-create-item=')
  assert.deepEqual(items.map(tag => attrOf(tag, 'data-hm-create-item')), ['task', 'process'])
  assert.equal(attrOf(items[0], 'aria-disabled'), undefined)
  assert.equal(attrOf(items[1], 'aria-disabled'), 'true')
  assert.ok(html.includes('Processes arrive in a later phase.'))
  const empty = await render({ route: routeFor('inbox'), initialWidth: 1280, createActions: [], initialOpen: 'create' })
  assert.ok(empty.includes('Nothing can be created from this screen'))
})

test('mobile account menu (the header avatar): persona, account rows with their hints, More modules, Help and the scope notice; there is no More sheet', async () => {
  const html = await render({ route: routeFor('sites'), initialWidth: 480, initialOpen: 'account' })
  assert.ok(!html.includes('data-hm-mobile-sheet="more"') && !html.includes('data-hm-pin='))
  assert.equal(attrOf(tagWith(html, 'data-hm-account-trigger')[0], 'aria-expanded'), 'true')
  assert.match(html, /<div[^>]*data-hm-account-menu/)
  assert.deepEqual(tagWith(html, 'data-hm-account-item=').map(tag => attrOf(tag, 'data-hm-account-item')), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings'])
  for (const entry of ACCOUNT_MENU) assert.ok(html.includes(entry.hint), `${entry.id} hint is visible in the menu`)
  assert.deepEqual(tagWith(html, 'data-hm-more-open=').map(tag => attrOf(tag, 'data-hm-more-open')), ['sites', 'knowledge', 'automation'])
  assert.ok(html.includes('Help · this demonstration'))
  assert.ok(!html.includes('Classic DSH layout'))
  assert.ok(html.includes('Internal (No Billing)'))
})

test('mobile scope sheet lists every location, one tap each, current marked', async () => {
  const html = await render({ route: routeFor('chat', { workspaceId: 'ws-factory', locationId: 'loc-factory-hq' }), initialWidth: 480, initialOpen: 'sheet-scope' })
  assert.match(html, /<div[^>]*data-hm-mobile-sheet="scope"/)
  const options = tagWith(html, 'data-hm-location-option=')
  assert.deepEqual(options.map(tag => attrOf(tag, 'data-hm-location-option')), ['loc-qa-sandbox', 'loc-runtime-lab', 'loc-factory-hq'])
  assert.deepEqual(options.map(tag => attrOf(tag, 'aria-current')), [undefined, undefined, 'true'])
  for (const tag of options) assert.match(attrOf(tag, 'class') ?? '', /min-h-\[44px\]/)
})

/* ── P01.1 closeout: dark partners, no hex ── */

test('every literal slate / indigo / amber / rose surface class has a dark: partner; no hard-coded hex colours', () => {
  const strings = [...shellSource.matchAll(/'([^'\n]*)'/g)].map(match => match[1])
  const surfaces = ['bg-white', 'bg-slate-100', 'bg-amber-50', 'border-slate-200', 'text-slate-900', 'text-slate-700', 'text-slate-500', 'text-amber-900', 'text-amber-800', 'bg-indigo-50']
  for (const cls of surfaces) {
    const uses = strings.filter(value => value.split(/\s+/).includes(cls))
    assert.ok(uses.length > 0, `${cls} is used`)
    for (const value of uses) {
      const group = value.split(/\s+/)
      const prefix = cls.replace(/-(white|slate-\d+|amber-\d+|indigo-\d+|rose-\d+)$/, '')
      assert.ok(group.some(token => token.startsWith(`dark:${prefix}-`)) || group.some(token => token.startsWith('dark:')), `${cls} has a dark: partner in "${value.slice(0, 90)}"`)
    }
  }
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(shellSource.replace(/href: '#hm-outlet'/g, '')), 'no hex colour literals')
})

/* ── P01.1 closeout: rendering ── */

const sampleExtras = React.createElement('span', { 'data-probe': 'extras' }, 'extras')
const optional = {
  theme: 'dark', headerExtras: sampleExtras,
  identity: { label: 'admin@dsh', title: 'Signed in as the DSH administrator', tone: 'admin' },
  authActions: [{ id: 'sign-out', label: 'Sign out', hint: 'End the DSH session', onSelect: noop }],
  workspaceActions: [
    { id: 'refresh', label: 'Refresh', hint: 'Reload the board', onSelect: noop },
    { id: 'export-tasks', label: 'Export tasks', hint: 'Download CSV', href: '/export/tasks.csv' },
    { id: 'export-requirements', label: 'Export requirements', hint: 'Download CSV', href: '/export/requirements.csv' },
  ],
  appearance: { value: 'light', options: [{ id: 'system', label: 'System' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }], onChange: noop },
}

test('with NO optional props nothing new renders and the account menu is the persona + the declared rows', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'account' })
  for (const hook of ['data-hm-header-extras', 'data-hm-identity', 'data-hm-auth-action', 'data-hm-workspace-action', 'data-hm-appearance', 'data-hm-classic']) assert.ok(!html.includes(hook), hook)
  assert.ok(html.includes('Demo persona (fixture)'))
  assert.ok(!html.includes('DSH session'))
  assert.deepEqual(tagWith(html, 'data-hm-account-item=').map(tag => attrOf(tag, 'data-hm-account-item')), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings'])
  assert.match(attrOf(tagWith(html, 'data-hm-shell=')[0], 'style'), /color-scheme:light/)
  assert.ok(!/data-theme=/.test(tagWith(html, 'data-hm-shell=')[0]))
  const mobile = await render({ route: routeFor('inbox'), initialWidth: 480 })
  assert.ok(!mobile.includes('data-hm-header-extras'))
})

test('theme prop: color-scheme follows it and nothing else on the root changes', async () => {
  const dark = await render({ route: routeFor('inbox'), initialWidth: 1280, theme: 'dark' })
  const light = await render({ route: routeFor('inbox'), initialWidth: 1280, theme: 'light' })
  assert.match(attrOf(tagWith(dark, 'data-hm-shell=')[0], 'style'), /color-scheme:dark/)
  assert.match(attrOf(tagWith(light, 'data-hm-shell=')[0], 'style'), /color-scheme:light/)
  assert.equal(dark.replace('color-scheme:dark', 'color-scheme:light'), light)
})

test('account menu with every optional prop: order, DSH identity, auth action, Workspace links, Appearance radiogroup', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'account', ...optional })
  const order = ['Demo persona (fixture)', 'data-hm-identity', 'data-hm-auth-action="sign-out"', 'data-hm-account-item="personal-settings"', 'data-hm-account-item="workspace-settings"', 'data-hm-workspace-action="refresh"', 'data-hm-appearance=']
  const positions = order.map(token => html.indexOf(token))
  assert.ok(positions.every(position => position > 0), JSON.stringify(positions))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'persona, identity, auth, ACCOUNT_MENU rows, Workspace, Appearance')
  const identityTag = tagWith(html, 'data-hm-identity')[0]
  assert.equal(attrOf(identityTag, 'data-hm-identity-tone'), 'admin')
  assert.ok(html.includes('DSH session') && html.includes('admin@dsh') && html.includes('>Admin<'))
  for (const entry of ACCOUNT_MENU) assert.ok(html.includes(entry.hint), `${entry.id}: hint is visible secondary text`)
  assert.ok(!html.includes('not part of this demonstration.'), 'the four settings rows are no longer disabled placeholders')
  assert.match(html, /<button[^>]*data-hm-auth-action="sign-out"[^>]*>/)

  const links = tagWith(html, 'data-hm-workspace-action=')
  assert.deepEqual(links.map(tag => [tag.slice(1, tag.indexOf(' ')), attrOf(tag, 'data-hm-workspace-action'), attrOf(tag, 'href')]), [
    ['button', 'refresh', undefined], ['a', 'export-tasks', '/export/tasks.csv'], ['a', 'export-requirements', '/export/requirements.csv'],
  ])
  for (const tag of links.filter(tag => tag.startsWith('<a'))) assert.equal(attrOf(tag, 'target'), undefined, 'a download link never changes the target')

  const group = tagWith(html, 'data-hm-appearance=')[0]
  assert.equal(attrOf(group, 'role'), 'radiogroup')
  assert.equal(attrOf(group, 'aria-label'), 'Appearance')
  const radios = tagWith(html, 'data-hm-appearance-option=')
  assert.deepEqual(radios.map(tag => [attrOf(tag, 'data-hm-appearance-option'), attrOf(tag, 'role'), attrOf(tag, 'aria-checked'), attrOf(tag, 'tabindex')]), [
    ['system', 'radio', 'false', '-1'], ['light', 'radio', 'true', '0'], ['dark', 'radio', 'false', '-1'],
  ])
  assert.match(tagWith(html, 'data-hm-account-menu')[0], /overflow-y-auto/, 'the menu scrolls on a short panel')
  assert.match(tagWith(html, 'data-hm-account-menu')[0], /max-h-\[calc\(100vh-96px\)\]/)
})

test('each optional group renders on its own (and only that one)', async () => {
  const only = async key => render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'account', [key]: optional[key] })
  const identityOnly = await only('identity')
  assert.ok(identityOnly.includes('data-hm-identity') && !identityOnly.includes('data-hm-auth-action') && !identityOnly.includes('data-hm-appearance'))
  const authOnly = await only('authActions')
  assert.ok(authOnly.includes('data-hm-auth-action="sign-out"') && !authOnly.includes('data-hm-identity'))
  const workspaceOnly = await only('workspaceActions')
  assert.ok(workspaceOnly.includes('data-hm-workspace-action="refresh"') && !workspaceOnly.includes('data-hm-appearance'))
  const appearanceOnly = await only('appearance')
  assert.ok(appearanceOnly.includes('data-hm-appearance=') && !appearanceOnly.includes('data-hm-workspace-action'))
  const signIn = await render({ route: routeFor('inbox'), initialWidth: 1280, initialOpen: 'account', authActions: [{ id: 'sign-in', label: 'Sign in', onSelect: noop }] })
  assert.ok(signIn.includes('data-hm-auth-action="sign-in"') && signIn.includes('Sign in'))
})

test('headerExtras on desktop sit after the scope dropdowns and before the synthetic badge, inside the header, without hiding Create', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 1400, headerExtras: sampleExtras })
  const header = html.slice(html.indexOf('data-hm-header'), html.indexOf('data-hm-outlet'))
  const at = token => header.indexOf(token)
  assert.ok(at('data-hm-location-trigger') > 0 && at('data-hm-header-extras') > at('data-hm-location-trigger'), 'after the workspace / location dropdowns')
  assert.ok(at('data-hm-synthetic-badge') > at('data-hm-header-extras'), 'before the badge')
  assert.ok(at('data-hm-create') > at('data-hm-synthetic-badge'))
  assert.match(html, /<div[^>]*data-hm-header-extras[^>]*><span data-probe="extras">extras<\/span><\/div>/)
  assert.ok(html.includes(`>${SYNTHETIC_FULL}</span>`), 'wide enough for the full sentence even with extras')
  const crowded = await render({ route: routeFor('inbox'), initialWidth: 1200, headerExtras: sampleExtras })
  assert.ok(crowded.includes(`>${SYNTHETIC_SHORT}</span>`), 'with extras the sentence waits for more room; the aria-label keeps the full sentence')
  assert.equal(attrOf(tagWith(crowded, 'data-hm-synthetic-badge')[0], 'aria-label'), SYNTHETIC_FULL)
  assert.ok(!crowded.includes('data-hm-route-path'))
  assert.match(tagWith(crowded, 'data-hm-header')[0] + crowded.slice(crowded.indexOf('data-hm-header'), crowded.indexOf('data-hm-header') + 400), /flex-wrap/, 'the header row wraps rather than pushing Create off-screen')
})

test('headerExtras on mobile live in the synthetic strip under the header (badge left, extras right, 44px targets)', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 480, headerExtras: sampleExtras })
  const headerHtml = html.slice(html.indexOf('data-hm-header'), html.indexOf('data-hm-outlet'))
  const strip = headerHtml.match(/<div class="[^"]*bg-amber-50[^"]*"[^>]*>[\s\S]*?<\/div><\/div>/)?.[0] ?? ''
  assert.ok(strip.includes('data-hm-synthetic-badge'), 'badge is in the strip')
  assert.ok(strip.indexOf('data-hm-synthetic-badge') < strip.indexOf('data-hm-header-extras'), 'badge left, extras right')
  assert.match(strip, /justify-between/)
  assert.match(tagWith(html, 'data-hm-header-extras')[0], /\[&amp;_button\]:min-h-\[44px\]/)
  assert.ok(headerHtml.indexOf('data-hm-header-extras') > headerHtml.indexOf('data-hm-create'), 'not in the top row')
})

test('mobile account menu with every optional prop: identity, auth, Workspace, Appearance, existing sections kept', async () => {
  const html = await render({ route: routeFor('inbox'), initialWidth: 480, initialOpen: 'account', ...optional })
  assert.ok(html.includes('Demo persona (fixture)') && html.includes('DSH session'))
  assert.ok(html.indexOf('Demo persona (fixture)') < html.indexOf('data-hm-identity') && html.indexOf('data-hm-identity') < html.indexOf('data-hm-auth-action'))
  assert.ok(html.indexOf('data-hm-more-open') > html.indexOf('data-hm-auth-action'))
  assert.ok(html.indexOf('data-hm-workspace-action') > html.indexOf('data-hm-account-item'))
  assert.ok(html.indexOf('data-hm-appearance=') > html.indexOf('data-hm-workspace-action'))
  assert.equal(tagWith(html, 'data-hm-workspace-action=').filter(tag => tag.startsWith('<a')).length, 2)
  assert.deepEqual(tagWith(html, 'data-hm-account-item=').map(tag => attrOf(tag, 'data-hm-account-item')), ['personal-settings', 'platform-admin', 'account-settings', 'workspace-settings', 'dashboard', 'studio-settings'])
  assert.ok(html.includes('Plugins, Plugin Market, models (DSH host)'))
  assert.ok(!html.includes('data-hm-classic'))
})

/* ── host capabilities in the shell ── */

test('account rows all navigate: paths carry the row query inside the current scope; a generic disabled row is still supported', () => {
  const route = routeFor('inbox')
  const rows = accountMenuModel()
  assert.equal(accountRowPath(route, rows.find(row => row.id === 'platform-admin')), '/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings?section=host&group=plugins')
  assert.equal(accountRowPath(route, rows.find(row => row.id === 'personal-settings')), '/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings?section=host&group=settings')
  assert.equal(accountRowPath(route, rows.find(row => row.id === 'workspace-settings')), '/w/ws-heymogul/l/loc-qa-sandbox/workspace-settings?section=host&group=workspaces')
  for (const row of rows) assert.ok(parsePath(accountRowPath(route, row)).ok, row.id)
  assert.equal(accountRowPath(route, { id: 'x', result: 'disabled', reason: 'because' }), '')
})

test('shell.js still renders a generic disabled account row with its visible reason (code path kept)', () => {
  assert.match(shellSource, /disabled && row\.reason/)
  assert.ok(shellSource.includes("row.result === 'disabled'"))
})

const hostActions = [
  { id: 'conversations', label: 'Conversations', hint: 'Open the DSH conversation view', onSelect: noop },
  { id: 'plugins', label: 'Plugins', hint: 'Installed plugins and configuration', onSelect: noop },
  { id: 'plugin-market', label: 'Plugin Market', hint: 'Discover and install plugins', disabledReason: 'The DSH host did not expose the market in this session.', onSelect: noop },
]

test('the DSH host group is gone from the shell (D22): a hostActions prop renders no group in the account menu, on either layout', async () => {
  for (const props of [{ initialWidth: 1280, initialOpen: 'account' }, { initialWidth: 480, initialOpen: 'account' }, { initialWidth: 1280, initialOpen: 'account', hostActions: [] }]) {
    for (const extra of [{}, { hostActions }]) {
      const html = await render({ route: routeFor('inbox'), ...props, ...extra })
      assert.ok(!html.includes('data-hm-host-menu-item') && !html.includes('data-hm-host-note') && !html.includes('>DSH host<'), JSON.stringify([props, Object.keys(extra)]))
    }
  }
})

/* ── host-native composition (owner architecture correction 2026-12-13) ────────────────────────────────────────────────────────────────────────────────── */

test('the host sidebar rows (fallback) or the rail (default) are the navigation, so the shell draws NO rail, bottom bar, More menu or DSH-host group; scope dropdowns, Create, the badge and the account menu stay', async () => {
  for (const [width, viewport] of [[1280, 'desktop'], [480, 'desktop'], [1280, 'phone']]) {
    const html = await render({ route: routeFor('projects'), initialWidth: width, initialViewport: viewport, hostActions: [{ id: 'plugins', label: 'Plugins', hint: 'x' }] })
    const label = `${width}/${viewport}`
    for (const hook of ['data-hm-rail', 'data-hm-rail-item', 'data-hm-mobile-nav', 'data-hm-more-trigger', 'data-hm-help=']) assert.ok(!html.includes(hook), `${label}: no ${hook}`)
    const phoneLayout = width < 768 || viewport === 'phone'
    assert.ok(phoneLayout ? html.includes('data-hm-scope-trigger') : (html.includes('data-hm-workspace-trigger') && html.includes('data-hm-location-trigger')), `${label}: the scoped dropdowns stay (on a phone as the one scope button)`)
    assert.ok(html.includes('data-hm-synthetic-badge'), `${label}: the synthetic label stays`)
    assert.ok(html.includes('data-hm-create'), `${label}: Create stays`)
    assert.ok(html.includes('data-hm-account-trigger'), `${label}: the account menu moved into the header, it did not vanish`)
    assert.match(html, /<main[^>]*id="hm-outlet"/, `${label}: the content outlet stays`)
  }
})

test('the account menu carries Settings, the HeyMogul-only modules (Sites, Knowledge, Automation) and Help, and NOT a repeat of the host\'s own Plugins / Market group', async () => {
  const html = await render({ route: routeFor('projects'), initialWidth: 1280, initialOpen: 'account', hostActions: [{ id: 'plugins', label: 'Plugins', hint: 'Open the host Plugins page' }] })
  const menu = html.slice(html.indexOf('data-hm-account-menu'))
  for (const id of ['sites', 'knowledge', 'automation']) assert.ok(menu.includes(`data-hm-more-open="${id}"`), `${id} reachable`)
  assert.ok(menu.includes('Help · this demonstration'), 'Help moved into the menu')
  assert.ok(!menu.includes('data-hm-host-menu-item') && !menu.includes('>DSH host<'), 'the host\'s own Plugins / Market / sessions are the host sidebar, not repeated here')
  assert.ok(menu.includes('data-hm-account-item="workspace-settings"'), 'workspace settings stay reachable')
  assert.ok(menu.indexOf('absolute right-0 top-full') !== -1 || /absolute right-0 top-full/.test(html), 'the menu opens downward from the header')
})

/* ── rail composition header (railMode; without it = the fallback rows, which keep the older header) ──────────────────────────────────────────────────────────────────────────── */
import { railBrandStore } from '../web/src/studio/hm/rail-brand.js'

const railProps = (over = {}) => ({ route: routeFor('projects'), railMode: true, ...over })

test('rail composition: NO "Host panel" header control; the fallback (host sidebar rows, no railMode) keeps it', async () => {
  const rail = await render(railProps({ initialWidth: 1280 }))
  assert.ok(!rail.includes('data-hm-host-panel'), 'the host\'s own toggle by its logo (and the rail\'s while collapsed) already does this')
  assert.ok(!/Host panel/.test(rail))
  const fallback = await render({ route: routeFor('projects'), initialWidth: 1280 })
  assert.ok(fallback.includes('data-hm-host-panel') && /Host panel/.test(fallback), 'the fallback keeps the control')
})

test('rail composition header: wordmark only from 1500px, the tier chip from 1300px, NO synthetic badge / search button / avatar on a desktop layout (the sentence lives in the account menu); the fallback keeps all of them', async () => {
  const brandless = widthOf => render(railProps({ initialWidth: widthOf }))
  railBrandStore.set(false) // the HeyMogul brand is NOT in the host row: the header keeps its logo, so the wordmark rule is observable
  const wordmark = html => /<span class="mr-1 whitespace-nowrap text-sm font-bold[^"]*">HeyMogul!<\/span>/.test(html)
  assert.equal(wordmark(await brandless(1499)), false); assert.equal(wordmark(await brandless(1500)), true)
  const tier = html => html.includes('>Internal<')
  assert.equal(tier(await brandless(1299)), false); assert.equal(tier(await brandless(1300)), true)
  // (c) the badge is gone from the desktop header at every width, with or without the workbench
  for (const width of [900, 1280, 1500, 1900]) {
    const html = await brandless(width)
    assert.ok(!html.includes('data-hm-synthetic-badge'), `${width}px: no header badge`)
    assert.ok(!html.includes('Synthetic prototype') && !html.includes('Prototype — synthetic data'), `${width}px: no badge text in the header`)
  }
  assert.ok(!(await render(railProps({ initialWidth: 1900, workbench: true, route: { ...routeFor('projects'), query: { wb: 'open' } } }))).includes('data-hm-synthetic-badge'))
  // (b) no search / command-palette button; (a) no account avatar in the header (it is at the bottom of the rail)
  const withPalette = await render(railProps({ initialWidth: 1280, onOpenPalette: noop }))
  assert.ok(!withPalette.includes('data-hm-palette'), 'no ⌘K button in the rail composition header (the shortcut is the page\'s and stays)')
  assert.ok(!withPalette.includes('data-hm-account-trigger'), 'no account avatar in the rail composition header')
  // the fallback (no railMode): all three stay
  {
    const html = await render({ route: routeFor('projects'), initialWidth: 1280, onOpenPalette: noop })
    assert.ok(html.includes('data-hm-synthetic-badge') && html.includes('data-hm-palette') && html.includes('data-hm-account-trigger'))
  }
  // the MOBILE layout keeps all three (no rail avatar there, a phone has no bottom-of-rail): header avatar, palette, the badge strip with the SHORT badge
  const phone = await render(railProps({ initialWidth: 480, onOpenPalette: noop }))
  assert.ok(phone.includes('data-hm-synthetic-badge') && phone.includes('data-hm-palette') && phone.includes('data-hm-account-trigger'))
  assert.match(/data-hm-synthetic-badge=""[^>]*>([^<]+)</.exec(phone)[1], /^Synthetic prototype$/)
  // the fallback: its own (older) thresholds for the wordmark
  assert.ok(wordmark(await render({ route: routeFor('projects'), initialWidth: 1200 })))
})

test('rail composition header: the two pickers share the space (floor 150px, cap 340px) and keep their scoped accessible names; no raw ids; the fallback keeps the old box', async () => {
  const rail = await render(railProps({ initialWidth: 1280 }))
  const trigger = attr => tagWith(rail, attr)[0]
  assert.equal(attrOf(trigger('data-hm-workspace-trigger'), 'aria-label'), 'Workspace: HeyMogul Inc.. Change workspace')
  assert.equal(attrOf(trigger('data-hm-location-trigger'), 'aria-label'), 'Location: QA Business type Sandbox. Change location')
  assert.equal((rail.match(/relative min-w-\[150px\] max-w-\[340px\] flex-\[1_1_0%\]/g) ?? []).length, 2)
  assert.ok(!rail.includes('flex-[0_1_auto]'))
  assert.match(rail, /flex flex-1 items-center gap-2 min-w-\[360px\]/)
  assert.ok(!/ws-heymogul|loc-qa-sandbox/.test(rail.replace(/data-hm-scope="[^"]*"/, '').replace(/data-hm-(workspace|location)-option="[^"]*"/g, '')), 'no raw id in anything a person reads')
  const fallback = await render({ route: routeFor('projects'), initialWidth: 1280 })
  assert.equal((fallback.match(/relative min-w-\[120px\] max-w-\[260px\] flex-\[0_1_auto\]/g) ?? []).length, 2)
  assert.match(fallback, /flex flex-1 items-center gap-2 min-w-\[480px\]/)
})

test('rail composition brand: once the HeyMogul brand sits in the host\'s brand row the header draws NO logo and NO wordmark (desktop); the mobile layout, an uninstalled brand and the fallback keep it', async () => {
  try {
    railBrandStore.set(true)
    const rail = await render(railProps({ initialWidth: 1600 }))
    assert.ok(!rail.includes('data-hm-brand'), 'no HM logo')
    assert.ok(!rail.includes('>HM<') && !rail.includes('>HeyMogul!<'), 'no wordmark, not even the screen-reader copy')
    assert.ok(rail.includes('data-hm-workspace-trigger') && rail.includes('data-hm-location-trigger'), 'the pickers are still there')
    const phone = await render(railProps({ initialWidth: 480 }))
    assert.ok(phone.includes('data-hm-brand'), 'phone: no rail, no open host sidebar: the brand must not disappear')
    const fallback = await render({ route: routeFor('projects'), initialWidth: 1600 })
    assert.ok(fallback.includes('data-hm-brand') && fallback.includes('>HeyMogul!<'), 'the fallback (no railMode) keeps the brand whatever the store says')
    railBrandStore.set(false)
    const refused = await render(railProps({ initialWidth: 1600 }))
    assert.ok(refused.includes('data-hm-brand'), 'brand registration refused / not live: the header keeps the logo, so the brand never disappears')
  } finally { railBrandStore.set(false) }
})

test('rail composition brand POSITION: brand live + host column open -> no header brand; brand live + host column COLLAPSED -> the HM square AND "HeyMogul!" at the header\'s left; not live / phone layout / the fallback keep the usual brand()', async () => {
  const brandOf = html => ({ mark: />HM</.test(html), name: html.includes('>HeyMogul!<'), nameVisible: /<span class="mr-1 whitespace-nowrap text-sm font-bold[^"]*">HeyMogul!<\/span>/.test(html), tag: tagWith(html, 'data-hm-brand=')[0] })
  try {
    railBrandStore.set(true)
    const open = brandOf(await render(railProps({ initialWidth: 1280, initialHostLeft: 280 })))
    assert.deepEqual([open.mark, open.name], [false, false], 'open host column: its own brand row carries the brand')
    const unknown = brandOf(await render(railProps({ initialWidth: 1280 })))
    assert.deepEqual([unknown.mark, unknown.name], [false, false], 'not measured yet: treated as open (no second brand)')
    const collapsedHtml = await render(railProps({ initialWidth: 1280, initialHostLeft: 56 }))
    const collapsed = brandOf(collapsedHtml)
    assert.deepEqual([collapsed.mark, collapsed.nameVisible], [true, true], 'collapsed: mark + a VISIBLE name, even below the 1500px wordmark width')
    assert.equal(attrOf(collapsed.tag, 'data-hm-brand'), 'host-collapsed')
    assert.ok(collapsedHtml.indexOf('data-hm-brand=') < collapsedHtml.indexOf('data-hm-workspace-trigger'), 'at the left of the header, before the pickers')
    assert.ok(collapsedHtml.indexOf('data-hm-brand=') < collapsedHtml.indexOf('data-hm-outlet'), 'in the header, outside the page region')
    assert.match(collapsedHtml, /class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-black text-white shadow-sm">HM</, 'the header\'s own brand() look')
    assert.ok(!collapsedHtml.includes('data-hm-host-panel'), 'still no Host panel control')
    // phone layout: brand() as before whatever the host state
    const phone = brandOf(await render(railProps({ initialWidth: 480, initialHostLeft: 280 })))
    assert.equal(phone.mark, true)
    // not live (refused / unsupported): the header keeps brand() as in native, collapsed or not
    railBrandStore.set(false)
    for (const left of [280, 56]) assert.equal(brandOf(await render(railProps({ initialWidth: 1280, initialHostLeft: left }))).mark, true, `not live, host left ${left}`)
    // the fallback (no railMode): unchanged, with or without the store
    railBrandStore.set(true)
    for (const left of [280, 56]) {
      const html = await render({ route: routeFor('projects'), initialWidth: 1280, initialHostLeft: left })
      assert.deepEqual([brandOf(html).mark, attrOf(brandOf(html).tag, 'data-hm-brand')], [true, ''], String(left))
    }
  } finally { railBrandStore.set(false) }
})

test('Help text: the fallback (no rail) sends the person to the DSH sidebar rows, the rail layout to the rail on the left; neither names a bar that is not there', async () => {
  const fallback = await render({ route: routeFor('projects'), initialWidth: 1280, initialOpen: 'account' })
  const help = fallback.slice(fallback.indexOf('Help · this demonstration'))
  assert.match(help, /Use the DSH sidebar rows to move between Command, Chat, Projects, Processes, Team and Apps/)
  assert.ok(!/Use the rail/.test(help))
  const rail = await render({ route: routeFor('projects'), initialWidth: 480, initialOpen: 'account', railMode: true }) // a phone layout: the rail layout keeps the account menu in the header there
  assert.match(rail, /Use the rail on the left to move between Command, Chat, Projects, Processes, Team and Apps/)
  assert.ok(!/Use the DSH sidebar rows/.test(rail))
})
