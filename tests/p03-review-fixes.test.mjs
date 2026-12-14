// Independent review of 2026-12-14 (findings B2-B4, M5-M12, m3-m5) and the Kimi closeout gaps (host entry points, phone width): one regression per fix.
// Pure models, real source pins and server renders; what a real browser showed is recorded in docs/DECISIONS.md D24 (and is NOT asserted here).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { CORE_RAIL, moreItems } from '../web/src/studio/hm/nav.js'
import { railBadges } from '../web/src/studio/hm/fixtures.js'
import { createRailViews } from '../web/src/studio/hm/rail-views.js'
import { railModelItems, railMoreAllRows, railMoreEntry, railMoreModel, railActiveId } from '../web/src/studio/hm/rail-model.js'
import { RAIL_HOST_ATTR, RAIL_HOST_FOOTER_CSS, RAIL_HOST_PAINT, RAIL_HOST_SIDEBAR_CSS, railHostFooterCss, railHostRowsDescribe, railHostRowsPlan, railHostSidebarCss } from '../web/src/studio/hm/rail-host-rows.js'
import {
  RAIL_HOST_ACCOUNT_SELECTOR, RAIL_HOST_DRIVING_ATTR, RAIL_HOST_DRIVING_CSS, railHostAccountDrive, railHostAccountFacts, railHostAccountRows,
} from '../web/src/studio/hm/rail-host-account.js'
import { railAccountModel } from '../web/src/studio/hm/rail-account.js'
import { accountMenuModel, pageScrollKey } from '../web/src/studio/hm/shell-model.js'
import { THREAD_TYPE_LABELS, workbenchFocusKind, workbenchPillTarget, workbenchThreadList } from '../web/src/studio/hm/workbench-views.js'
import { projectTabKeyTarget } from '../web/src/studio/hm/project-model.js'
import { PIN_STORAGE_KEY, groupPinned, humanizeTemplateIds, readPinOverrides, writePinOverrides } from '../web/src/studio/hm/projects-model.js'
import {
  CAPABILITY_ENTRIES, HOST_ENTRY_GROUPS, HOST_ENTRY_POINTS, capabilityReachability, hostEntryReachability,
} from '../web/src/studio/hm/capability-map.js'
import { NATIVE_PANELS } from '../web/src/studio/hm/native-panels.js'
import { projectFrameModel } from '../web/src/studio/hm/project-model.js'
import { SETTINGS_SECTIONS, buildPath, legacyTabFor, parsePath } from '../web/src/studio/hm/routes.js'
import { appsDirectoryModel } from '../web/src/studio/hm/scaffold-model.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const code = path => read(path).replace(/\/\*[^]*?\*\//g, '')
const noop = () => {}
const views = createRailViews({ hostReact: React })
const HASH = `#hm:${buildPath({ ...DEFAULT_SCOPE, surfaceId: 'inbox' })}`
const routeOf = surfaceId => parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId }))
const items = () => railModelItems({ badges: railBadges(), route: routeOf('inbox') })

/* ── B2 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('B2: every rail root (rail, phone bar, More, account) wears the exemption from the 100vh rule, so the bar\'s body portal is not a second screen below #root', () => {
  const css = read('web/src/index.css')
  const rule = css.match(/html body \[data-dsh-studio\]\[data-hm-host-scope\]:not\(\[data-dsh-studio-portal\]\) \{[^}]*\}/)
  assert.ok(rule && rule[0].includes('display: contents !important') && rule[0].includes('height: auto !important'), 'the exemption exists and wins over the 100vh rule')
  const bar = renderToStaticMarkup(h(views.RailBottomBar, { items: items(), theme: 'light', onItemClick: noop }))
  assert.match(bar, /^<div data-dsh-studio="" data-hm-host-scope="rail" data-theme="light" data-hm-rail-root="bar" style="display:contents">/)
  for (const kind of ['rail', 'more', 'account']) assert.match(renderToStaticMarkup(views.railRoot('light', kind)), new RegExp(`^<div data-dsh-studio="" data-hm-host-scope="rail" data-theme="light" data-hm-rail-root="${kind}"`), kind)
  assert.equal(code('web/src/studio/hm/rail-views.js').match(/'data-hm-rail-root': kind/g).length, 1, 'ONE root builder: no root can forget the marker')
  // the document is one viewport tall only if nothing at the end of <body> is a 100vh box: the bar's portal root is the only such node
  assert.ok(read('web/src/studio/hm/rail-runtime.js').includes('ReactDOM.createPortal(h(views.RailBottomBar'), 'the bar is portalled into <body>')
})

/* ── B3 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const luminance = hex => { const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const rgbLuminance = (r, g, b) => luminance(`#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`)
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
test('B3: the host sidebar paint has a DARK partner; the host\'s own light text on it is legible (measured: body text rgb(249,250,251) and secondary rgb(173,178,184) in the dark preview)', () => {
  assert.equal(RAIL_HOST_SIDEBAR_CSS, railHostSidebarCss('light'))
  assert.equal(RAIL_HOST_FOOTER_CSS, railHostFooterCss('light'))
  assert.equal(RAIL_HOST_PAINT.light, '#ede9fe')
  assert.notEqual(RAIL_HOST_PAINT.dark, RAIL_HOST_PAINT.light)
  assert.match(railHostSidebarCss('dark'), new RegExp(`--dsw-specific-sidebar-fill: ${RAIL_HOST_PAINT.dark}; background-color: ${RAIL_HOST_PAINT.dark};`))
  assert.match(railHostFooterCss('dark'), new RegExp(`background-color: ${RAIL_HOST_PAINT.dark}`))
  assert.ok(!railHostSidebarCss('dark').includes('#ede9fe') && !railHostFooterCss('dark').includes('#ede9fe'), 'the pale lavender is never painted in the dark regime')
  assert.ok(ratio(rgbLuminance(249, 250, 251), luminance(RAIL_HOST_PAINT.dark)) >= 7, 'body text >= AAA on the dark paint')
  assert.ok(ratio(rgbLuminance(173, 178, 184), luminance(RAIL_HOST_PAINT.dark)) >= 4.5, 'secondary text >= AA on the dark paint')
  assert.ok(ratio(rgbLuminance(15, 17, 21), luminance(RAIL_HOST_PAINT.light)) >= 7, 'the light regime is unchanged and legible')
  for (const scheme of ['dark', 'light']) assert.ok(railHostSidebarCss(scheme).startsWith(`[${RAIL_HOST_ATTR}] `) && railHostFooterCss(scheme).startsWith(`[${RAIL_HOST_ATTR}] `), 'scoped under the host column')
  const runtime = read('web/src/studio/hm/rail-runtime.js')
  assert.match(runtime, /function useHostScheme\(theme\)[^]*railHostScheme\(win\) \?\? theme/, 'the paint follows the HOST\'s colours, not the person\'s Studio theme choice (which can differ)')
  assert.match(runtime, /railHostSidebarCss\(hostScheme\)/)
})

/* ── B4 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('B4: the phone bar labels are never truncated: no truncate, no ellipsis class, no horizontal padding stealing width, seven equal columns', () => {
  const bar = renderToStaticMarkup(h(views.RailBottomBar, { items: items(), theme: 'light', onItemClick: noop, more: { entry: railMoreEntry({ open: false }), onToggle: noop } }))
  assert.ok(!/truncate|text-ellipsis|overflow-hidden/.test(bar), 'nothing clips a label')
  assert.equal((bar.match(/w-full whitespace-nowrap text-center/g) ?? []).length, 7, 'six labels and More')
  assert.match(bar, /flex h-14 items-center justify-around px-0/)
  assert.equal((bar.match(/min-w-0 flex-1 flex-col[^"]* px-0 py-1 text-\[10px\] tracking-tight/g) ?? []).length, 7, 'seven equal columns without side padding')
  // arithmetic: 390 / 7 = 55.7 px per column; the widest label, "Processes" / "Command" in 10px semibold, measured 48 px in a real 390 px browser (docs D24)
  assert.ok(390 / 7 > 48 + 4)
})

/* ── M5 / M7 : the host's account launcher ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
function launcherDom({ menu = ['Settings⌥⌘,', 'Feedback', 'Sign in'], signedOut = 'true', hasLauncher = true, section = true } = {}) {
  const log = []
  const attrs = new Map()
  const rowNodes = []
  const menuItem = text => ({ textContent: text, closest: () => null, click: () => { log.push(`item:${text}`) } })
  let launcherNode = null
  const doc = {
    defaultView: { KeyboardEvent: class { constructor(type, init) { this.type = type; this.init = init } } },
    documentElement: { setAttribute: (name, value) => { attrs.set(name, value); log.push(`attr+${name}`) }, removeAttribute: name => { attrs.delete(name); log.push(`attr-${name}`) } },
    dispatchEvent: event => { log.push(`event:${event.type}:${event.init.key}`) },
    querySelector: selector => (selector === RAIL_HOST_ACCOUNT_SELECTOR ? launcherNode : null),
    querySelectorAll: selector => {
      if (selector === '[role="menuitem"]') return rowNodes
      if (selector === RAIL_HOST_ACCOUNT_SELECTOR) return launcherNode === null ? [] : [launcherNode]
      if (selector === '[role="dialog"]') return section ? [{ querySelectorAll: () => [{ textContent: 'General', click: () => log.push('section:General') }, { textContent: 'Account', click: () => log.push('section:Account') }] }] : []
      return []
    },
  }
  launcherNode = hasLauncher ? { parentElement: {}, getAttribute: name => (name === 'data-signed-out' ? signedOut : null), click: () => { log.push('launcher'); rowNodes.splice(0, rowNodes.length, ...menu.map(menuItem)) } } : null
  return { doc, log, attrs, appear: () => { launcherNode = { parentElement: {}, getAttribute: () => 'true', click: () => { log.push('launcher'); rowNodes.splice(0, rowNodes.length, ...menu.map(menuItem)) } } } }
}
const instant = () => Promise.resolve()

test('M5: the host\'s footer launcher is hidden ONLY while the account menu can drive it (found once, :has() exists, no failed drive), and visually (visibility), never removed', () => {
  const column = { querySelectorAll: selector => (selector === RAIL_HOST_ACCOUNT_SELECTOR ? [{ getAttribute: () => 'true', parentElement: {} }] : []) }
  const navs = railHostRowsDescribe(column)
  assert.deepEqual(navs.account, { found: 1, signedOut: true, depth: 1 })
  const hidden = railHostRowsPlan({ navs, can: { plugins: true, automation: true, more: true, account: true }, hasSupport: true })
  assert.equal(hidden.hide.account, true)
  assert.match(hidden.css, /^\[data-hm-host-sidebar\] \[data-slot="settings\.launcher"\] :has\(> button\[aria-haspopup="menu"\]\) \{ visibility: hidden !important;/)
  assert.ok(!/display: none/.test(hidden.css.split('\n')[0]), 'the launcher keeps its layout: it is still the thing we click')
  assert.ok(!hidden.css.includes('Account menu'), 'matched by the launcher slot and the menu button, never by a label or a hashed class')
  const kept = [
    [{ navs, can: { account: false }, hasSupport: true }, /cannot drive/],
    [{ navs, can: { account: true }, hasSupport: false }, /no :has\(\)/],
    [{ navs: Object.assign([], { account: { found: 0, signedOut: null, depth: -1 } }), can: { account: true }, hasSupport: true }, /no host account launcher/],
    [{ navs: Object.assign([], { account: { found: 2, signedOut: null, depth: 1 } }), can: { account: true }, hasSupport: true }, /more than one/],
  ]
  for (const [input, why] of kept) { const plan = railHostRowsPlan(input); assert.equal(plan.hide.account, false); assert.match(plan.reasons.account, why); assert.ok(!plan.css.includes('visibility: hidden')) }
  assert.deepEqual(railHostAccountFacts({ querySelectorAll: () => { throw new Error('x') } }), { found: 0, signedOut: null, depth: -1 }, 'never throws')
})

test('M5/M7: the launcher\'s three actions stay reachable from the account menu (Settings, Feedback, Sign in / Sign out), and the three Settings rows open the REAL destination', () => {
  const plain = railAccountModel({ published: null, hash: HASH })
  assert.deepEqual(plain.rows.filter(row => row.id.startsWith('settings:')).map(row => row.kind), ['navigate', 'navigate', 'navigate', 'navigate'], 'without a drivable host the rows are exactly what they were (Studio pane)')
  assert.ok(!plain.sections.some(section => section.id === 'host'))
  const driven = railAccountModel({ published: null, hash: HASH, hostAccount: { drive: true, facts: { found: 1, signedOut: true, depth: 1 }, plugins: { available: true } } })
  const byId = id => driven.rows.find(row => row.id === id)
  assert.deepEqual([byId('settings:personal-settings').kind, byId('settings:personal-settings').hostAction], ['host', { type: 'drive', action: 'settings', section: '', hint: byId('settings:personal-settings').hostAction.hint }])
  assert.equal(byId('settings:account-settings').hostAction.section, 'Account')
  assert.deepEqual(byId('settings:platform-admin').hostAction, { type: 'bridge', entry: 'plugins-installed' })
  assert.equal(byId('settings:workspace-settings').kind, 'navigate', 'Workspace Settings stays Studio\'s own page')
  for (const id of ['settings:personal-settings', 'settings:account-settings', 'settings:platform-admin']) assert.ok(byId(id).path.startsWith('#hm:'), `${id} keeps its Studio path as the honest fallback`)
  assert.deepEqual(driven.sections.find(section => section.id === 'host').rows.map(row => row.id), ['host:feedback', 'host:sign-in'])
  assert.deepEqual(railHostAccountRows({ signedOut: false }).map(row => row.action), ['feedback', 'sign-out'])
  assert.deepEqual(railHostAccountRows({ signedOut: null }).map(row => row.action), ['feedback', 'sign-in-or-out'], 'unknown state: one row that does whichever the host offers')
  const noPlugins = railAccountModel({ published: null, hash: HASH, hostAccount: { drive: true, facts: { signedOut: true }, plugins: { available: false } } })
  assert.equal(noPlugins.rows.find(row => row.id === 'settings:platform-admin').kind, 'navigate', 'no pluginNavigation: the row falls back to the Studio pane, never dead')
  const failed = railAccountModel({ published: null, hash: HASH, error: 'The host refused.' })
  assert.deepEqual(failed.sections.find(section => section.id === 'error'), { id: 'error', kind: 'error', text: 'The host refused.' })
  const html = renderToStaticMarkup(h(views.RailAccountMenu, { model: failed, theme: 'light', onPick: noop }))
  assert.match(html, /role="alert" data-hm-account-error/)
})

test('M7: the driver clicks the host\'s own launcher and menu row (and the dialog\'s section), and says in words when it cannot', async () => {
  const ok = launcherDom()
  const done = await railHostAccountDrive({ doc: ok.doc, action: 'settings', section: 'Account', sleep: instant })
  assert.deepEqual(done, { ok: true, message: '', sectionMissing: false })
  assert.deepEqual(ok.log, ['attr+data-hm-host-driving', 'launcher', 'item:Settings⌥⌘,', 'section:Account', 'attr-data-hm-host-driving'], 'launcher, row, section: nothing else touched; the flag is set and always cleared')
  const feedback = launcherDom(); assert.equal((await railHostAccountDrive({ doc: feedback.doc, action: 'feedback', sleep: instant })).ok, true); assert.ok(feedback.log.includes('item:Feedback'))
  const either = launcherDom({ menu: ['Settings', 'Feedback', 'Sign out'] }); assert.equal((await railHostAccountDrive({ doc: either.doc, action: 'sign-in-or-out', sleep: instant })).ok, true); assert.ok(either.log.includes('item:Sign out'))
  const missingSection = launcherDom({ section: false })
  const noSection = await railHostAccountDrive({ doc: missingSection.doc, action: 'settings', section: 'Account', sleep: instant, limit: 5 })
  assert.equal(noSection.ok, true); assert.equal(noSection.sectionMissing, true); assert.match(noSection.message, /no "Account" section/)
  const noRow = launcherDom({ menu: ['Settings'] })
  const failed = await railHostAccountDrive({ doc: noRow.doc, action: 'feedback', sleep: instant, limit: 5 })
  assert.equal(failed.ok, false); assert.match(failed.message, /no "Feedback" row/)
  assert.ok(noRow.log.includes('event:keydown:Escape'), 'the host menu is closed again'); assert.ok(!noRow.attrs.has(RAIL_HOST_DRIVING_ATTR), 'the flag is cleared on failure')
  const none = launcherDom({ hasLauncher: false })
  assert.match((await railHostAccountDrive({ doc: none.doc, action: 'settings', sleep: instant, limit: 5 })).message, /sidebar is closed/)
  const reopened = launcherDom({ hasLauncher: false })
  let opened = 0
  const expanded = await railHostAccountDrive({ doc: reopened.doc, action: 'settings', ensureOpen: () => { opened += 1; reopened.appear() }, sleep: instant })
  assert.equal(expanded.ok, true); assert.equal(opened, 1, 'a COLLAPSED host column is expanded once, then driven')
  assert.deepEqual(await railHostAccountDrive({ doc: ok.doc, action: 'nope', sleep: instant }), { ok: false, message: 'This row has no host action.', sectionMissing: false })
  assert.ok(RAIL_HOST_DRIVING_CSS.includes(`html[${RAIL_HOST_DRIVING_ATTR}]`) && RAIL_HOST_DRIVING_CSS.includes('opacity: 0'), 'the host menu is invisible while it is driven')
  const source = code('web/src/studio/hm/rail-host-account.js')
  assert.ok(!/\.register\(|\.inject\(|slots\./.test(source), 'nothing is registered in a host seat')
  const runtime = read('web/src/studio/hm/rail-runtime.js')
  assert.match(runtime, /driveBroken\.set\(true\)/, 'a failed drive shows the host launcher again')
  assert.match(runtime, /account: accountDriveBroken !== true/)
})

/* ── M6 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('M6: clicking Chat puts the chat route in the address (after the host panel is selected), a reload selects the host Conversation, the rail follows the route, and the host Conversation header says the scope is synthetic', () => {
  const runtime = read('web/src/studio/hm/rail-runtime.js')
  const activate = runtime.slice(runtime.indexOf('function activate('), runtime.indexOf('/* ── the More menu'))
  assert.ok(activate.indexOf('selectPanel(plan.select)') < activate.indexOf("else if (item.rail === 'chat') goHash(defaultPathFor(item.id, scope))"), 'the page being left never sees the new route before its panel is gone')
  const main = read('web/src/main.jsx')
  assert.match(main, /deepRoute\.surfaceId === 'chat' \? null : panelIdForRoute\(deepRoute\)/, 'a reload on #hm:/chat selects the Conversation (null), not a Studio scaffold')
  assert.equal(railActiveId({ route: routeOf('chat') }), 'hm-chat', 'the rail highlights Chat from the route alone (also at 390 px: the bar reads the same model)')
  const seat = read('web/src/studio/hm/rail-scope-seat.js')
  assert.match(seat, /'data-hm-seat-synthetic': ''[^]*'Synthetic scope'/)
  assert.match(seat, /RAIL_SCOPE_SEAT_NOTICE = '[^']*fixture, not DSH records\. The conversation below is the DSH host\\'s own\.'/, 'it never claims the host conversation is synthetic or real data of ours')
})

/* ── M8 / M9 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('M8: the Ask MOGUL number is the unread count of the chat it opens, the Side chat list is made of the same fixture, and Escape closes the panel', () => {
  const target = workbenchPillTarget()
  assert.equal(target.count, railBadges().chat, 'the pill number is the rail Chat badge\'s number')
  assert.deepEqual(target.target, { threadId: 'chief', participantId: 'chief', participantKind: 'agent', title: 'Chief of Staff' })
  const list = workbenchThreadList()
  assert.equal(list.reduce((sum, thread) => sum + thread.unread, 0), target.count, 'the list adds up to the pill')
  assert.deepEqual(workbenchPillTarget([]), { count: 0, target: null })
  assert.deepEqual(workbenchPillTarget([{ id: 'x', kind: 'group', name: 'G', unread: 4 }]), { count: 0, target: null }, 'group unreads are not direct-message unreads (the rail does not count them either)')
  const doc = active => ({ activeElement: active, body: 'BODY', documentElement: 'HTML' })
  assert.equal(workbenchFocusKind(doc('BODY')), 'none')
  assert.equal(workbenchFocusKind({ activeElement: null }), 'none')
  assert.equal(workbenchFocusKind(doc({ closest: selector => (selector.includes('#hm-workbench') ? {} : null) })), 'inside')
  assert.equal(workbenchFocusKind(doc({ closest: () => null })), 'page')
  const shell = read('web/src/studio/hm/shell.js')
  assert.match(shell, /if \(!wbOpen\) return undefined[^]*workbenchFocusKind\(document\)[^]*\[data-hm-workbench-toggle\]/, 'Escape works in both presentations and focus returns to the header toggle')
})

test('M9: at a phone width the Ask MOGUL pill is DOCKED in its own row (covers no control); on a desktop it floats', () => {
  const shell = read('web/src/studio/hm/shell.js')
  assert.match(shell, /wbOn && !mobile \? h\(WorkbenchPill/)
  assert.match(shell, /wbOn && mobile && !wbOpen \? h\('div', \{ 'data-hm-ask-dock': ''[^]*h\(WorkbenchPill, \{ route, navigate, count: badges\.chat, dock: true \}\)/)
  const views = read('web/src/studio/hm/workbench-views.js')
  assert.match(views, /dock \? 'flex' : 'absolute bottom-4 right-5 z-30 flex'/, 'docked = in the flow, floating = absolute')
})

/* ── M10 / M11 / M12 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('M10: the project tab row moves FOCUS with the arrow (wrapping, Home / End), so the second Right goes on to the next tab', () => {
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'Home', 'End', 'x'].map(key => projectTabKeyTarget(key, 0, 6)), [1, 5, 0, 5, null])
  assert.equal(projectTabKeyTarget('ArrowRight', 5, 6), 0)
  // simulate two presses the way the frame does: focus follows the target, the next press starts from where focus is
  let focused = 0
  for (let press = 0; press < 2; press += 1) focused = projectTabKeyTarget('ArrowRight', focused, 6)
  assert.equal(focused, 2, 'two presses = two tabs')
  assert.equal(projectTabKeyTarget('ArrowRight', 0, 0), null)
  const frame = code('web/src/studio/hm/project-frame.js')
  assert.match(frame, /buttons\[target\]\.focus\(\)[^]*navigate\(model\.tabs\[target\]\.path\)/, 'focus is moved as well as the tab opened')
  assert.equal(projectFrameModel(parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: 'project', params: { projectId: 'proj-runtime' } })), { projects: [] }).tabs.length, 6, 'the header is still exactly six tabs')
})

test('M11: a new PAGE starts at the top (the outlet scroller is reset); opening a card, the workbench or a filter is not a new page', () => {
  const at = (surface, query = {}, params = {}) => parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: surface, params, query }))
  const list = pageScrollKey(at('projects'))
  const project = pageScrollKey(at('project', { view: 'overview' }, { projectId: 'proj-runtime' }))
  assert.notEqual(list, project, 'Open project is a new page')
  assert.notEqual(project, pageScrollKey(at('project', { view: 'work-items' }, { projectId: 'proj-runtime' })), 'a project tab is a new page')
  assert.notEqual(project, pageScrollKey(at('project', { view: 'overview' }, { projectId: 'proj-other' })))
  assert.equal(project, pageScrollKey(at('project', { view: 'overview', workItem: 'task-14' }, { projectId: 'proj-runtime' })), 'opening a card keeps the scroll')
  assert.equal(project, pageScrollKey(at('project', { view: 'overview', wb: 'open', wbTab: 'inspector' }, { projectId: 'proj-runtime' })), 'opening the workbench keeps the scroll')
  assert.equal(pageScrollKey({ ok: false }), '')
  assert.match(code('web/src/studio/hm/shell.js'), /pageScrollKey\(route\)[^]*node\.scrollTo\(0, 0\)/)
})

test('M12: a pin visibly moves the project under a "Pinned" heading, survives navigation (this browser\'s storage), and says it is local', () => {
  const rows = [{ id: 'a', pinnedDefault: false }, { id: 'b', pinnedDefault: true }, { id: 'c', pinnedDefault: false }]
  assert.deepEqual(groupPinned(rows).pinned.map(row => row.id), ['b'])
  const pinnedC = groupPinned(rows, { c: true, b: false })
  assert.deepEqual([pinnedC.pinned.map(row => row.id), pinnedC.others.map(row => row.id)], [['c'], ['a', 'b']], 'an override beats the project\'s default; order inside a group is kept')
  const store = new Map()
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } }
  assert.equal(writePinOverrides(storage, { c: true }), true)
  assert.equal(store.get(PIN_STORAGE_KEY), '{"c":true}')
  assert.deepEqual(readPinOverrides(storage), { c: true })
  assert.deepEqual(readPinOverrides({ getItem: () => '[1]' }), {}); assert.deepEqual(readPinOverrides({ getItem: () => 'nope' }), {}); assert.deepEqual(readPinOverrides(null), {})
  assert.deepEqual(readPinOverrides({ getItem: () => '{"a":true,"b":"yes","":true}' }), { a: true })
  assert.equal(writePinOverrides({ setItem: () => { throw new Error('quota') } }, { a: true }), false, 'a storage that refuses is not an error')
  const page = read('web/src/studio/hm/projects-page.js')
  assert.match(page, /data-hm-pinned-section[^]*`Pinned \(\$\{groups\.pinned\.length\}\)`[^]*`All projects \(\$\{groups\.others\.length\}\)`/)
  assert.match(page, /writePinOverrides\(storage, next\)/)
})

/* ── m3 / m4 / m5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('m3: raw ids are written for people (project types in a description, thread types, workbench tab names)', () => {
  assert.equal(humanizeTemplateIds('marketing_campaign · synthetic fixture · non-PHI content'), 'Marketing campaign · synthetic fixture · non-PHI content')
  assert.equal(humanizeTemplateIds('software_delivery and business_operations'), 'Software delivery and Business operations')
  assert.equal(humanizeTemplateIds(undefined), '')
  assert.deepEqual(THREAD_TYPE_LABELS, { dm_human: 'Direct message', dm_agent: 'Agent chat', chief: 'Chief of Staff', group_hybrid: 'Group chat' })
  assert.match(read('web/src/studio/hm/projects-model.js'), /description: humanizeTemplateIds\(project\?\.description \?\? ''\)/)
})

test('m4: "Skip to content" is the FIRST focusable element of the rail (before the toggle and every item); the shell\'s own copy is dropped where it would be a duplicate', () => {
  const html = renderToStaticMarkup(h(views.RailNav, { items: items(), theme: 'light', flyoutOpen: false, toggle: { visible: true, expanded: false, label: 'Open the sidebar', disabled: false }, onToggle: noop, onItemClick: noop, onItemEnter: noop, onItemLeave: noop, onItemFocus: noop, onEscape: noop }))
  const focusables = [...html.matchAll(/<(a|button)\b[^>]*>/g)].map(match => match[0])
  assert.match(focusables[0], /data-hm-skip-global/)
  assert.match(focusables[0], /sr-only focus:not-sr-only focus:fixed/, 'visually hidden until focused')
  assert.ok(html.includes('>Skip to content<'))
  assert.match(code('web/src/studio/hm/shell.js'), /railComp && !mobile \? null : h\('a', \{\s*href: '#hm-outlet', 'data-hm-skip'/, 'phone and fallback keep the shell\'s link')
})

test('m5: on a phone a Settings category pick (also on the section already open) scrolls the pane into view and focuses its heading', () => {
  const page = read('client.src.js')
  assert.match(page, /window\.matchMedia\('\(min-width: 1024px\)'\)\.matches[^]*paneRef\.current\.scrollIntoView\(\{ block: 'start' \}\)[^]*heading\.focus\(\{ preventScroll: true \}\)/)
  assert.match(page, /if \(next === section\) \{ setRevealed\(count => count \+ 1\); return \}/)
  assert.match(page, /ref: paneRef,/)
  assert.match(page, /'data-settings-pane-title': ''/)
})

/* ── Kimi closeout: host entry points and phone width ─────────────────────────────────────────────────────────────────────────────────────────── */
function realControls() {
  const desktopAccount = railAccountModel({ published: { identity: { label: 'dj', tone: 'admin' } }, hash: HASH, hostAccount: { drive: true, facts: { found: 1, signedOut: true, depth: 1 }, plugins: { available: true } } })
  const available = { available: true, reason: '' }
  const more = railMoreAllRows(railMoreModel({ plugins: available, automation: available, browse: available, create: available }))
  const desktop = new Set([
    ...desktopAccount.rows.map(row => `account:${row.id}`), ...(desktopAccount.sections.some(section => section.id === 'identity') ? ['account:identity'] : []),
    ...more.map(row => `more:${row.id}`), 'header:pickers',
  ])
  const phone = new Set([
    ...railModelItems({ badges: railBadges(), route: routeOf('inbox') }).map(item => `bar:${item.rail}`),
    ...more.map(row => `more:${row.id}`),
    ...accountMenuModel().map(row => `phone-account:${row.id}`), ...moreItems().filter(entry => entry.id !== 'automation').map(entry => `phone-account:module:${entry.id}`),
    ...(read('web/src/studio/hm/shell.js').includes('data-hm-identity') ? ['phone-account:identity'] : []),
    ...(read('web/src/studio/hm/shell.js').includes("'sheet-scope'") ? ['header:scope-sheet'] : []),
  ])
  const page = read('client.src.js')
  const projectRoute = parsePath(buildPath({ ...DEFAULT_SCOPE, surfaceId: 'project', params: { projectId: 'proj-runtime' } }))
  const studio = capabilityReachability({
    parsePath, legacyTabFor, appsPages: appsDirectoryModel(DEFAULT_SCOPE).cards.flatMap(card => card.pages),
    accountPaths: desktopAccount.rows.filter(row => row.kind === 'navigate').map(row => row.path), railItems: NATIVE_PANELS,
    projectTabs: projectFrameModel(projectRoute, { projects: [] }).tabs,
    settingsNavIds: [...page.matchAll(/\{ id: '([a-z0-9]+)', label: '[^']+'(?:, count:[^\n]*)? \},?\n/g)].map(match => match[1]).filter(id => SETTINGS_SECTIONS.includes(id)),
  })
  for (const id of studio.reachable.map(entry => entry.id)) { desktop.add(`studio:${id}`); phone.add(`studio:${id}`) }
  return { desktop, phone }
}

test('host entry points: every DSH account / workspace / platform / integration / plugin / permission / delivery entry point and every More overflow module is reachable at DESKTOP and at PHONE width, or says where it lives on a phone', () => {
  const result = hostEntryReachability({ controls: realControls() })
  assert.deepEqual(result.gaps, [])
  assert.equal(result.ok, true)
  assert.equal(result.covered, HOST_ENTRY_POINTS.length)
  assert.deepEqual([...new Set(HOST_ENTRY_POINTS.map(entry => entry.group))].sort(), [...HOST_ENTRY_GROUPS].sort(), 'every group of the closeout list has an entry')
  // honest about the phone: the host's own launcher rows have NO phone control of ours and say so
  assert.deepEqual(result.phoneOnlyNotes.map(note => note.id).sort(), ['host-feedback', 'host-sign-in'])
  for (const entry of HOST_ENTRY_POINTS.filter(entry => entry.group === 'overflow')) assert.match(entry.phoneNote, /pin-to-rail: not restored|same|host's Automation tasks/, `${entry.id} says where pin-to-rail went`)
})

test('host entry points: the check names a gap when a control goes missing at a width — including the PHONE width the 28-destination check never looked at', () => {
  const full = realControls()
  const without = (width, id) => ({ ...full, [width]: new Set([...full[width]].filter(control => control !== id)) })
  const gap = (controls, expected) => assert.deepEqual(hostEntryReachability({ controls }).gaps.map(entry => `${entry.id}@${entry.width}`), expected)
  gap(without('phone', 'phone-account:personal-settings'), ['host-settings@phone'])
  gap(without('phone', 'more:plugins'), ['plugins@phone'])
  gap(without('desktop', 'account:host:feedback'), ['host-feedback@desktop'])
  gap(without('phone', 'phone-account:module:sites'), ['overflow-sites@phone'])
  gap(without('desktop', 'account:module:knowledge'), ['overflow-knowledge@desktop'])
  const silent = HOST_ENTRY_POINTS.map(entry => (entry.id === 'host-sign-in' ? { ...entry, phoneNote: '' } : entry))
  assert.deepEqual(hostEntryReachability({ entries: silent, controls: full }).gaps, [{ id: 'host-sign-in', width: 'phone', control: 'no-phone-home' }], 'an entry with no phone control must say where it lives instead')
  assert.equal(CAPABILITY_ENTRIES.length, 28, 'the 28-destination map is unchanged')
})

test('pin-to-rail disposition: Sites and Knowledge (and Automation) are listed in the account menu / More at both widths; no pin preference exists (D22) and none is restored (D24)', () => {
  const nav = code('web/src/studio/hm/nav.js')
  assert.ok(!/pinned|togglePinned|hm\.demo\.pinnedOverflow/i.test(nav), 'no pin preference in the navigation model')
  const controls = realControls()
  for (const id of ['sites', 'knowledge']) { assert.ok(controls.desktop.has(`account:module:${id}`)); assert.ok(controls.phone.has(`phone-account:module:${id}`)) }
  assert.ok(controls.desktop.has('more:automation-tasks') && controls.phone.has('more:automation-tasks'))
  assert.equal(CORE_RAIL.length, 6, 'the rail stays six destinations')
})

test('touch target: the Copy button of a full id / sha is a 44px target on a phone (it was 35.8x24 at 390px; independent smoke, worker 1)', () => {
  const source = readFileSync(new URL('../web/src/studio/hm/copy-id.js', import.meta.url), 'utf8')
  const btn = source.slice(source.indexOf('const BTN ='), source.indexOf('\n', source.indexOf('const BTN =')))
  assert.match(btn, /max-sm:min-h-11/, 'min-height 44px at small widths')
  assert.match(btn, /max-sm:min-w-11/, 'min-width 44px at small widths')
  assert.match(btn, /rounded-md/, 'keeps its rounded-* class (Studio strips padding/background otherwise)')
})
