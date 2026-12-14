/* P03 real-browser checks C31..C34 (second half; C29/C30 are in hm-p03-checks.mjs). Same rules: real backend, real input, honest FAILs. */
import {
  BUSINESS, HEX40, PROJECT, assertActiveTabFilled, assertClean, assertDocFits, assertFirstTabStopRing, assertNoRoutePill, clickWhere, clipboardFor, optionsOf, overflowOf, pick, positiveClaims, sameFingerprint, serverFingerprint, sleep, smallTargets, typeText, until,
} from './hm-p03-helpers.mjs'

const BASE = `projects/${PROJECT}`
const COLUMNS = ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done']
const COLUMN_LABELS = ['Backlog', 'Ready', 'In progress', 'In review', 'Blocked', 'Done']
const SECTION_IDS = ['summary', 'brief', 'relations', 'context', 'execution', 'evidence', 'advanced']
const SECTION_TITLES = ['Summary', 'Brief', 'Relations', 'Context', 'Execution', 'Evidence', 'Advanced']

/** The Board column of a card derived HERE from its DSH state and flags (independent of both the server's board.column and the client grouping). */
const columnFor = task => {
  if (task.v8?.cancelled) return 'cancelled'
  if (task.blocked !== null && task.blocked !== undefined && task.blocked !== false) return 'blocked'
  return { clarify: 'backlog', design: 'backlog', dev_ready: 'ready', dev: 'in_progress', review: 'in_review', test: 'in_review', accept: 'in_review', done: 'done' }[task.status] ?? 'backlog'
}

async function openBoard(env, name, route, { query = '' } = {}) {
  const page = await env.open(name, route(`${BASE}?view=board${query}`))
  await until(page, () => document.querySelector('[data-hm-board="projection"]') !== null && document.querySelectorAll('[data-hm-card]').length > 0, [], 9000, 'the projected Board with cards')
  await sleep(500)
  return page
}

const cardIds = (page, scope = '') => page.evaluate(sel => [...document.querySelectorAll(`${sel} [data-hm-card]`)].map(el => el.getAttribute('data-hm-card')), scope)

async function openMenu(page, id) {
  await page.click(`[data-hm-move="${id}"]`)
  await until(page, cardId => document.querySelectorAll(`[data-hm-move-menu="${cardId}"] [data-hm-move-option]`).length === 6, [id], 5000, `the Move-to menu of ${id}`)
  await sleep(200)
}
const menuOptions = (page, id) => page.evaluate(cardId => [...document.querySelectorAll(`[data-hm-move-menu="${cardId}"] [data-hm-move-option]`)].map(o => ({
  id: o.getAttribute('data-hm-move-option'), state: o.getAttribute('data-hm-move-state'), ariaDisabled: o.getAttribute('aria-disabled'), role: o.getAttribute('role'), text: window.__hm.norm(o.textContent), reason: window.__hm.norm(o.querySelector('[data-hm-move-reason]')?.textContent ?? ''), h: Math.round(o.getBoundingClientRect().height * 10) / 10,
})), id)
const focusInfo = page => page.evaluate(() => ({ option: document.activeElement?.getAttribute('data-hm-move-option') ?? null, move: document.activeElement?.getAttribute('data-hm-move') ?? null }))
const moveWrites = env => env.log.realWrites.filter(entry => entry === 'POST /studio-api/task/move').length
const liveText = page => page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-board-live]')?.textContent))

const REFUSED_STATUS = /status of (409|400)|Failed to load resource/i


/** Six columns, no horizontal clipping: the columns row does not scroll sideways, every column lies inside it and is at least 160px wide, headings are not truncated. */
async function assertSixColumnsFit(rec, page, label) {
  const fit = await page.evaluate(() => {
    const cols = [...document.querySelectorAll('[data-hm-board-column]')]
    const row = cols[0].parentElement
    const r = row.getBoundingClientRect()
    const outlet = document.querySelector('[data-hm-outlet]').getBoundingClientRect()
    return { n: cols.length, rowScroll: row.scrollWidth, rowClient: row.clientWidth, rowW: Math.round(r.width), outletW: Math.round(outlet.width), cols: cols.map(col => { const c = col.getBoundingClientRect(); const h3 = col.querySelector('h3'); return { id: col.getAttribute('data-hm-board-column'), left: Math.round(c.left), right: Math.round(c.right), w: Math.round(c.width * 10) / 10, inside: c.left >= r.left - 0.5 && c.right <= r.right + 0.5, headTruncated: h3.scrollWidth > h3.clientWidth + 1 } }) }
  })
  rec.eq(fit.n, 6, `${label}: six columns are drawn`)
  rec.ok(fit.rowScroll <= fit.rowClient + 1, `${label}: the column row does NOT scroll sideways (scrollWidth ${fit.rowScroll} <= clientWidth ${fit.rowClient}; Board ${fit.rowW}px inside a ${fit.outletW}px pane)`, JSON.stringify(fit))
  rec.ok(fit.cols.every(col => col.inside), `${label}: every one of the six columns lies fully inside the visible row (no clipping): ${fit.cols.map(col => `${col.id} ${col.left}-${col.right}`).join(', ')}`, JSON.stringify(fit.cols))
  rec.ok(fit.cols.every(col => col.w >= 159.5), `${label}: every column is at least 160px wide (${fit.cols.map(col => col.w).join(', ')})`, JSON.stringify(fit.cols.map(col => col.w)))
  rec.ok(fit.cols.every(col => !col.headTruncated), `${label}: no column heading is truncated`)
}

export function registerP03More(kit, realCheck) {
  const { route } = kit

  /* ───────────────────────────────────────────── C31 Unified Board (desktop) ───────────────────────────────────────────── */
  realCheck('C31', 'Unified Board (desktop, REAL backend): exactly six columns in order with the right cards, cancelled in no column, Done is not release, Show cancelled lane, Kanban<->Table same cards, Root Type options', async (env, rec) => {
    const state = await env.serverState()
    const project = state.tasks.filter(task => task.project === PROJECT)
    const expected = Object.fromEntries(COLUMNS.map(id => [id, project.filter(task => columnFor(task) === id).map(task => task.id).sort()]))
    const name = 'desktop'
    const page = await openBoard(env, name, route)
    const columns = await page.evaluate(() => [...document.querySelectorAll('[data-hm-board-column]')].map(col => ({
      id: col.getAttribute('data-hm-board-column'), label: window.__hm.norm(col.querySelector('h3')?.textContent), count: Number(col.querySelector('[data-hm-column-count]')?.textContent), aria: col.querySelector('[data-hm-column-count]')?.getAttribute('aria-label'),
      covers: window.__hm.norm(col.querySelector('[data-hm-column-covers]')?.textContent), cards: [...col.querySelectorAll('[data-hm-card]')].map(el => ({ id: el.getAttribute('data-hm-card'), col: el.getAttribute('data-hm-card-column') })), text: window.__hm.norm(col.textContent),
    })))
    rec.eq(columns.map(col => col.id), COLUMNS, `${name}: EXACTLY six columns, in order Backlog, Ready, In progress, In review, Blocked, Done`)
    rec.eq(columns.map(col => col.label), COLUMN_LABELS, `${name}: column headings`)
    for (const col of columns) {
      rec.eq([...col.cards.map(card => card.id)].sort(), expected[col.id], `${name}: ${col.label} holds exactly ${JSON.stringify(expected[col.id].length)} card(s): ${expected[col.id].join(', ')}`)
      rec.ok(col.count === col.cards.length && /^\d+ cards?$/.test(col.aria ?? ''), `${name}: ${col.label} count badge ${col.count} = cards in the column; aria-label "${col.aria}"`, JSON.stringify([col.count, col.cards.length]))
      rec.ok(col.cards.every(card => card.col === col.id), `${name}: every tile in ${col.label} carries data-hm-card-column=${col.id}`)
      rec.ok(col.covers.length > 10, `${name}: ${col.label} says in words what it covers: "${col.covers}"`)
    }
    const placed = id => columns.find(col => col.cards.some(card => card.id === id))?.id ?? 'NONE'
    rec.eq([placed('task-14'), placed('task-15'), placed('task-16'), placed('task-12')], ['in_review', 'blocked', 'ready', 'done'], `${name}: task-14 In review, task-15 Blocked, task-16 Ready, task-12 Done`)
    rec.eq(placed('task-11'), 'NONE', `${name}: the CANCELLED task-11 is in NO column`)
    rec.ok(!columns.some(col => /task-11|Free-text handoff target/.test(col.text)), `${name}: no column text mentions the cancelled card`)
    const done = columns.find(col => col.id === 'done')
    rec.ok(/not approved, merged, deployed or released/.test(done.covers), `${name}: the Done column says it is not approved, merged, deployed or released`, done.covers)
    const status = await page.evaluate(() => ({ summary: window.__hm.norm(document.querySelector('[data-hm-board-summary]')?.textContent), t16: window.__hm.norm(document.querySelector('[data-hm-card="task-16"] [data-hm-card-status]')?.textContent), t15: window.__hm.norm(document.querySelector('[data-hm-card="task-15"] [data-hm-card-status]')?.textContent), t12: window.__hm.norm(document.querySelector('[data-hm-card="task-12"] [data-hm-card-status]')?.textContent), stat: window.__hm.norm(document.querySelector('[data-board-toolbar]')?.textContent) }))
    rec.ok(/Done is not release/.test(status.summary), `${name}: the Board summary reads "Done is not release"`, status.summary)
    rec.ok(/Done \(not released\)/.test(status.t12), `${name}: task-12's tile says "Done (not released)"`, status.t12)
    const tile15 = await page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-card="task-15"]')?.textContent))
    rec.ok(/Waiting for task-14/.test(status.t16), `${name}: task-16's tile carries its status as TEXT: "${status.t16}"`)
    rec.ok(status.t15 === '' && (tile15.match(/Blocked by question q-9/g) ?? []).length === 1, `${name}: task-15's tile says "Blocked by question q-9…" exactly ONCE (no repeated status line under it)`, JSON.stringify({ statusLine: status.t15, occurrences: (tile15.match(/Blocked by question q-9/g) ?? []).length }))
    const want = { active: expected.backlog.length + expected.ready.length + expected.in_progress.length + expected.in_review.length + expected.blocked.length, done: expected.done.length }
    rec.ok(status.summary.startsWith(`Active ${want.active} · Done ${want.done}`), `${name}: summary counts Active ${want.active} · Done ${want.done} equal the cards`, status.summary)
    const colsText = (status.stat.match(/(\d+) columns/) ?? [])[1]
    rec.eq(colsText, '6', `${name}: the toolbar stat says "6 columns" (it is a count of the six drawn columns)`)
    rec.ok(new RegExp(`${project.length - 1} cards`).test(status.stat), `${name}: the toolbar says "${project.length - 1} cards" (the live cards of this project)`, status.stat.slice(0, 120))
    await assertNoRoutePill(rec, page, `${name} Board`)
    await assertSixColumnsFit(rec, page, `${name} 1440x900`)
    const legacy = await page.evaluate(() => ({ text: window.__hm.norm(document.querySelector('[data-board]')?.innerText ?? ''), gate: document.querySelector('[data-gate-off]') !== null, labels: [...document.querySelectorAll('[data-board] label,[data-board] button')].map(el => window.__hm.norm(el.textContent)).filter(text => /^(Hide empty columns|Fit width)$/.test(text)) }))
    rec.ok(legacy.labels.length === 0 && !/Hide empty columns|Fit width/.test(legacy.text), `${name}: the legacy "Hide empty columns" / "Fit width" controls are not shown in the HeyMogul Board`, JSON.stringify(legacy.labels))
    rec.ok(!legacy.gate && !/Design gate off/i.test(legacy.text), `${name}: the DSH "Design gate off" banner is not shown in the HeyMogul Board`)
    await assertDocFits(rec, page, `C31 ${name}`)
    await env.shot(page, rec, 'C31', 'board')

    // ---- Show cancelled ----
    const before = await page.evaluate(() => ({ btn: window.__hm.norm(document.querySelector('[data-board-show-cancelled]')?.textContent), pressed: document.querySelector('[data-board-show-cancelled]')?.getAttribute('aria-pressed'), laneText: window.__hm.norm(document.querySelector('[data-hm-cancelled-lane]')?.textContent), tiles: document.querySelectorAll('[data-hm-cancelled-card]').length, counts: [...document.querySelectorAll('[data-hm-column-count]')].map(el => el.textContent), summary: window.__hm.norm(document.querySelector('[data-hm-board-summary]')?.textContent) }))
    const hiddenStat = await page.evaluate(() => window.__hm.norm(document.querySelector('[data-board-stat]')?.textContent ?? ''))
    rec.ok(/^14 cards/.test(hiddenStat) && !/cancelled/.test(hiddenStat), `${name}: with cancelled hidden the toolbar says "${hiddenStat}" (no cancelled mention, 14 live cards)`, hiddenStat)
    rec.ok(before.btn === 'Show cancelled (1)' && before.pressed === 'false' && before.tiles === 0 && /hidden by default/.test(before.laneText), `${name}: cancelled is hidden by default: button "Show cancelled (1)", lane says "hidden by default"`, JSON.stringify(before))
    await page.click('[data-board-show-cancelled]')
    await until(page, () => document.querySelector('[data-hm-cancelled-card="task-11"]') !== null, [], 4000, 'the cancelled lane card')
    await sleep(300)
    const after = await page.evaluate(() => { const tile = document.querySelector('[data-hm-cancelled-card="task-11"]'); return { btn: window.__hm.norm(document.querySelector('[data-board-show-cancelled]')?.textContent), pressed: document.querySelector('[data-board-show-cancelled]')?.getAttribute('aria-pressed'), tile: window.__hm.norm(tile?.textContent), hasMove: document.querySelector('[data-hm-move="task-11"]') !== null, counts: [...document.querySelectorAll('[data-hm-column-count]')].map(el => el.textContent), summary: window.__hm.norm(document.querySelector('[data-hm-board-summary]')?.textContent), inColumn: document.querySelector('[data-hm-board-column] [data-hm-card="task-11"]') !== null, lane: window.__hm.norm(document.querySelector('[data-hm-cancelled-lane]')?.textContent) } })
    const reason = state.tasks.find(task => task.id === 'task-11').v8.cancelled.reason
    rec.ok(after.pressed === 'true' && after.btn === 'Hide cancelled (1)', `${name}: Show cancelled is pressed and now reads "Hide cancelled (1)"`, JSON.stringify([after.pressed, after.btn]))
    rec.ok(/Cancelled — not Done/.test(after.tile) && after.tile.includes(`Why: ${reason.slice(0, 60)}`), `${name}: the lane tile says "Cancelled — not Done" with its recorded rationale ("Why: ${reason.slice(0, 50)}…")`, after.tile)
    rec.ok(/evidence, history and run ids are kept/.test(after.tile) && /never moves again/.test(after.tile), `${name}: the tile says its evidence is kept and it never moves again`)
    rec.ok(!after.hasMove && !after.inColumn, `${name}: the cancelled card has NO Move-to menu and is in no column`)
    rec.eq(after.counts, before.counts, `${name}: column counts are unchanged by showing the lane`)
    rec.ok(after.summary.startsWith(`Active ${want.active} · Done ${want.done}`) && /Cancelled 1$/.test(after.summary), `${name}: Active/Done counts are unchanged; the summary reads "${after.summary}"`, after.summary)
    const shownStat = await page.evaluate(() => window.__hm.norm(document.querySelector('[data-board-stat]')?.parentElement?.textContent ?? ''))
    rec.ok(/14 cards \+ 1 cancelled \(shown, not counted\)/.test(shownStat), `${name}: with cancelled shown the toolbar reads "14 cards + 1 cancelled (shown, not counted)"`, shownStat.slice(0, 200))
    await env.shot(page, rec, 'C31', 'cancelled-lane')

    // ---- Kanban <-> Table keep the same cards ----
    const kanbanIds = (await cardIds(page, '[data-hm-board-column]')).sort()
    await page.click('[data-board-view="table"]')
    await until(page, () => document.querySelector('[data-board-table]') !== null, [], 4000, 'the table')
    await sleep(300)
    const table = await page.evaluate(() => ({ rows: [...document.querySelectorAll('[data-board-table-row]')].map(el => el.getAttribute('data-board-table-row')).sort(), stat: window.__hm.norm(document.querySelector('[data-board-table-stat]')?.textContent), pressed: document.querySelector('[data-board-view="table"]')?.getAttribute('aria-pressed'), kanbanGone: document.querySelector('[data-hm-board-column]') === null, summary: window.__hm.norm(document.querySelector('[data-hm-board-summary]')?.textContent) }))
    rec.ok(table.pressed === 'true' && table.kanbanGone, `${name}: Table is pressed and the columns are replaced by the table`)
    rec.eq(table.rows, [...kanbanIds, 'task-11'].sort(), `${name}: the Table lists the same ${kanbanIds.length} cards as the Kanban PLUS the revealed cancelled task-11`)
    await env.shot(page, rec, 'C31', 'table')
    await page.click('[data-open-card="task-14"]')
    const tableOpened = await until(page, () => document.querySelector('[data-hm-card-detail="task-14"]') !== null, [], 4000, 'drawer from the Table').then(() => true, () => false)
    rec.ok(tableOpened, `${name}: clicking a card code in the Table view opens its Card detail`, tableOpened ? '' : 'no drawer opened after the click')
    if (tableOpened) { await clickWhere(page, () => [...document.querySelectorAll('[data-drawer] button')].find(el => el.textContent.trim() === 'Close')); await sleep(300) }
    await page.click('[data-board-show-cancelled]')
    await sleep(400)
    const tableHidden = await page.evaluate(() => [...document.querySelectorAll('[data-board-table-row]')].map(el => el.getAttribute('data-board-table-row')).sort())
    rec.eq(tableHidden, kanbanIds, `${name}: with cancelled hidden the Table lists exactly the Kanban's cards (${kanbanIds.length})`)
    await page.click('[data-board-view="kanban"]')
    await until(page, () => document.querySelectorAll('[data-hm-board-column]').length === 6, [], 4000, 'six columns again')
    await sleep(300)
    rec.eq((await cardIds(page, '[data-hm-board-column]')).sort(), kanbanIds, `${name}: back on Kanban the same cards are in the columns`)

    // ---- Root Type ----
    await page.evaluate(() => { const btn = [...document.querySelectorAll('[data-board-toolbar] button[aria-haspopup="listbox"]')].find(el => /^(All root types|Projects|Processes|Campaigns) \(\d+ items?\)/.test(el.textContent.trim())); btn?.setAttribute('data-hm-root-trigger', '1') })
    const roots = await optionsOf(page, '[data-hm-root-trigger="1"]')
    const liveTasks = state.tasks.filter(task => !task.v8?.cancelled)
    const count = kind => liveTasks.filter(task => (task.rootType ?? 'pm_project') === kind).length
    const items = n => `${n} item${n === 1 ? '' : 's'}`
    rec.eq(roots, [`All root types (${items(liveTasks.length)})`, `Projects (${items(count('pm_project'))})`, `Processes (${items(count('process'))})`, `Campaigns (${items(count('campaign'))})`], `${name}: Root Type offers All / Projects / Processes / Campaigns; the counts EXCLUDE the cancelled card (${liveTasks.length} of ${state.tasks.length}) and no Slice-7 vocabulary is offered`)
    await pick(page, '[data-hm-root-trigger="1"]', 'Campaigns')
    await sleep(500)
    const camp = await page.evaluate(() => ({ cards: document.querySelectorAll('[data-hm-card]').length, empty: document.querySelector('[data-board-root-empty]')?.getAttribute('data-board-root-empty'), btn: window.__hm.norm(document.querySelector('[data-hm-root-trigger="1"]')?.textContent) }))
    rec.ok(camp.cards === 0 && camp.empty === 'campaign', `${name}: choosing Campaigns shows the honest empty Campaigns projection (0 cards, data-board-root-empty=campaign)`, JSON.stringify(camp))
    await env.shot(page, rec, 'C31', 'root-campaigns')
    await pick(page, '[data-hm-root-trigger="1"]', 'Projects')
    await sleep(500)
    rec.eq((await cardIds(page, '[data-hm-board-column]')).sort(), kanbanIds, `${name}: choosing Projects brings the same cards back`)

    const o = await overflowOf(page)
    rec.ok(o.scrollWidth <= o.innerWidth, `${name}: no horizontal page overflow (scrollWidth ${o.scrollWidth} <= ${o.innerWidth})`, JSON.stringify(o))
    await assertFirstTabStopRing(rec, page, name)
    assertClean(rec, page, `C31 ${name}`)
    await env.closePages()

    // ---- the content pane of the real host review: 1088px ----
    const narrow = await openBoard(env, 'pane-1088', route)
    const pane = await narrow.evaluate(() => Math.round(document.querySelector('[data-hm-outlet]').getBoundingClientRect().width))
    rec.eq(pane, 1088, 'pane-1088: the content pane (outlet) is exactly 1088px wide in this viewport')
    await assertSixColumnsFit(rec, narrow, 'pane-1088 (1160x900)')
    rec.eq((await cardIds(narrow, '[data-hm-board-column]')).length, 14, 'pane-1088: all 14 live cards are in the six columns')
    await assertDocFits(rec, narrow, 'C31 pane-1088')
    await env.shot(narrow, rec, 'C31', 'board-pane-1088')
    assertClean(rec, narrow, 'C31 pane-1088')
    await env.closePages()
  })

  /* ───────────────────────────────────────────── C32 Move rules ───────────────────────────────────────────── */
  realCheck('C32', 'Move rules in the real browser: refusals are explained before the click and change nothing, Blocked needs a reason, a legal move changes the column and is announced, keyboard works (REAL backend)', async (env, rec) => {
    const state0 = await env.serverState()
    for (const name of ['desktop', 'phone']) {
      const mk = async title => (await env.api('/task/create', { title, type: 'bug', project: PROJECT })).body.task
      const legal = await mk(`Harness legal move ${name}`)
      const stuck = await mk(`Harness blocked reason ${name}`)
      const race = await mk(`Harness refusal race ${name}`)
      const page = await openBoard(env, name, route)
      if (name === 'phone') await page.tap('[data-hm-column-tab="ready"]')
      await sleep(400)

      // ---- task-16: the menu says why BEFORE you click ----
      const fp0 = await serverFingerprint(env)
      const writes0 = moveWrites(env)
      if (name === 'phone') rec.eq(await smallTargets(page, '[data-hm-move]'), [], `${name}: every visible Move to… trigger is >= 44px`)
      if (name === 'phone') await page.tap('[data-hm-move="task-16"]'); else await openMenuReal(page, 'task-16')
      if (name === 'phone') await until(page, () => document.querySelectorAll('[data-hm-move-menu="task-16"] [data-hm-move-option]').length === 6, [], 5000, 'menu')
      await sleep(250)
      const opts = await menuOptions(page, 'task-16')
      const by = Object.fromEntries(opts.map(option => [option.id, option]))
      const menu = await page.evaluate(() => { const m = document.querySelector('[data-hm-move-menu="task-16"]'); const r = m.getBoundingClientRect(); return { role: m.getAttribute('role'), label: m.getAttribute('aria-label'), expanded: document.querySelector('[data-hm-move="task-16"]').getAttribute('aria-expanded'), haspopup: document.querySelector('[data-hm-move="task-16"]').getAttribute('aria-haspopup'), l: Math.round(r.left), r: Math.round(r.right), iw: innerWidth } })
      rec.ok(menu.role === 'menu' && menu.expanded === 'true' && menu.haspopup === 'menu' && /Move task-16 to/.test(menu.label), `${name}: task-16's Move to… opens a role=menu (aria-haspopup=menu, aria-expanded=true)`, JSON.stringify(menu))
      rec.eq(opts.map(option => option.id), COLUMNS, `${name}: the menu lists the six columns in order`)
      rec.ok(opts.every(option => option.role === 'menuitem'), `${name}: every row is role=menuitem`)
      rec.eq([by.ready.state, by.in_progress.state, by.in_review.state, by.done.state, by.backlog.state, by.blocked.state], ['current', 'refused', 'refused', 'refused', 'allowed', 'allowed'], `${name}: Ready is current; In progress, In review and Done are refused; Backlog and Blocked are allowed`)
      rec.ok(by.in_progress.ariaDisabled === 'true' && /^In progressNot available: Blocked by 1 card\(s\) that are not Done: task-14$/.test(by.in_progress.text), `${name}: "In progress" shows "Not available" and names the blocker: "${by.in_progress.text}"`, by.in_progress.text)
      rec.ok(by.done.ariaDisabled === 'true' && /Board Done is not a drag target/.test(by.done.reason) && /explicit human release approval/.test(by.done.reason) && /cannot be forced with an override/.test(by.done.reason), `${name}: "Done" is refused with the release explanation`, by.done.reason)
      rec.ok(/Only a built card goes to In review/.test(by.in_review.reason), `${name}: "In review" explains nobody can skip the build`, by.in_review.reason)
      rec.ok(by.blocked.state === 'allowed' && /needs a reason/.test(by.blocked.text), `${name}: "Blocked" is offered as needing a reason`, by.blocked.text)
      rec.ok(opts.every(option => option.reason.length > 0) && opts.filter(option => option.state === 'allowed').every(option => !/^Not available/.test(option.reason)), `${name}: EVERY option explains itself, the enabled ones too: ${opts.filter(option => option.state === 'allowed').map(option => `${option.id}: "${option.reason.slice(0, 60)}"`).join(' | ')}`, JSON.stringify(opts.map(option => [option.id, option.state, option.reason.slice(0, 50)])))
      if (name === 'phone') {
        rec.eq(await smallTargets(page, '[data-hm-move-menu="task-16"] [role="menuitem"]'), [], `${name}: every menu row is >= 44px high (touch)`)
        rec.ok(menu.l >= 0 && menu.r <= menu.iw, `${name}: the menu stays inside the 390px viewport (${menu.l}..${menu.r})`, JSON.stringify(menu))
      }
      await env.shot(page, rec, 'C32', 'task-16-menu')
      // a refused option never changes the server
      for (const refused of ['in_progress', 'in_review', 'done']) {
        await page.click(`[data-hm-move-menu="task-16"] [data-hm-move-option="${refused}"]`)
        await sleep(350)
        sameFingerprint(rec, await serverFingerprint(env), fp0, `${name}: clicking the refused "${refused}" row leaves the server state byte-identical`)
      }
      rec.eq(moveWrites(env) - writes0, 1, `${name}: the only /task/move request so far is the read-only preview made when the menu opened`)
      rec.ok(await page.evaluate(() => document.querySelector('[data-hm-move-menu="task-16"]') !== null), `${name}: a refused row does not close the menu or move the card`)
      // keyboard
      await page.press('Escape')
      await sleep(300)
      const esc = await page.evaluate(() => ({ menu: document.querySelector('[data-hm-move-menu]') !== null, focus: document.activeElement?.getAttribute('data-hm-move'), expanded: document.querySelector('[data-hm-move="task-16"]')?.getAttribute('aria-expanded') }))
      rec.ok(!esc.menu && esc.focus === 'task-16' && esc.expanded === 'false', `${name}: Escape closes the menu and returns focus to its Move to… trigger`, JSON.stringify(esc))
      await page.focus('[data-hm-move="task-16"]')
      await page.press('Enter')
      await until(page, () => document.querySelectorAll('[data-hm-move-menu="task-16"] [data-hm-move-option]').length === 6, [], 5000, 'menu via Enter')
      await sleep(300)
      const first = await focusInfo(page)
      rec.eq(first.option, 'backlog', `${name}: opening with Enter focuses the first AVAILABLE row (Backlog)`)
      await page.press('ArrowDown'); await sleep(120)
      const second = await focusInfo(page)
      await page.press('ArrowDown'); await sleep(120)
      const third = await focusInfo(page)
      await page.press('ArrowUp'); await sleep(120)
      const back = await focusInfo(page)
      rec.eq([second.option, third.option, back.option], ['ready', 'in_progress', 'ready'], `${name}: ArrowDown / ArrowUp move between rows (Backlog → Ready → In progress → Ready)`)
      await page.press('ArrowUp'); await page.press('ArrowUp'); await sleep(150)
      rec.eq((await focusInfo(page)).option, 'done', `${name}: ArrowUp from the first row wraps to the last (Done)`)
      await page.press('Escape'); await sleep(250)

      // ---- Done is refused everywhere ----
      const api = []
      for (const task of (await env.serverState()).tasks) {
        if (task.v8?.cancelled) continue
        const preview = await env.api('/task/move', { id: task.id, preview: true })
        api.push([task.id, preview.status, preview.body.plans?.done?.kind, preview.body.plans?.done?.code, preview.body.plans?.done?.reason ?? ''])
      }
      rec.ok(api.length >= 20 && api.every(([, status, kind, code, why]) => status === 200 && ((kind === 'refused' && code === 'release_gate' && /release approval/.test(why)) || (kind === 'noop'))), `${name}: the server refuses Done for ALL ${api.length} live cards (release_gate) or reports "already Done": ${api.filter(row => row[2] === 'noop').map(row => row[0]).join(',')}`, JSON.stringify(api.filter(row => row[2] !== 'refused')))
      if (name === 'desktop') {
        for (const id of ['task-14', 'task-15', 'task-12', 'epic-slice-2']) {
          await openMenu(page, id)
          const o2 = Object.fromEntries((await menuOptions(page, id)).map(option => [option.id, option]))
          const ok = (o2.done.state === 'refused' && /explicit human release approval/.test(o2.done.reason)) || (id === 'task-12' && o2.done.state === 'current')
          rec.ok(ok && !['allowed'].includes(o2.done.state), `${name}: ${id}'s menu: Done is ${o2.done.state}${o2.done.state === 'refused' ? ' with the release explanation' : ''}`, o2.done.text.slice(0, 160))
          if (id === 'task-14') rec.ok(o2.in_review.state === 'current' && o2.in_progress.state === 'allowed', `${name}: task-14 (built, In review) — In review is current and In progress is allowed`, JSON.stringify([o2.in_review.state, o2.in_progress.state]))
          if (id === 'task-15') rec.ok(['backlog', 'ready', 'in_review'].every(c => o2[c].state === 'refused' && /q-9/.test(o2[c].reason)) && o2.in_progress.state === 'allowed' && /clears Blocked/.test(o2.in_progress.text), `${name}: task-15 (blocked by q-9) cannot be dragged to Backlog / Ready / In review (each refusal names q-9); the only way forward is "In progress (clears Blocked)", which unblocks it in place`, JSON.stringify([o2.ready.reason.slice(0, 120), o2.in_progress.text.slice(0, 80)]))
          await page.press('Escape'); await sleep(200)
        }
      }

      // ---- the cancelled card has no Move-to ----
      if (name === 'desktop') {
        const t11 = await env.api('/task/move', { id: 'task-11', column: 'ready' })
        rec.ok(t11.status === 409 && t11.body.error === 'cancelled' && /Cancelled is not Done/.test(t11.body.message), `${name}: the server refuses to move cancelled task-11 (409 cancelled): "${String(t11.body.message).slice(0, 70)}"`, JSON.stringify(t11.body).slice(0, 200))
        await page.click('[data-board-show-cancelled]')
        await until(page, () => document.querySelector('[data-hm-cancelled-card="task-11"]') !== null, [], 4000, 'cancelled tile')
        rec.ok(await page.evaluate(() => document.querySelector('[data-hm-move="task-11"]') === null && document.querySelector('[data-hm-cancelled-card="task-11"] [role="menu"]') === null), `${name}: the cancelled tile has no Move to… control at all`)
        await page.click('[data-board-show-cancelled]')
        await sleep(300)
      }

      // ---- Blocked asks for a reason and refuses an empty one ----
      if (name === 'desktop') {
        const fpStuck = JSON.stringify((await env.serverTask(stuck.id)).blocked ?? null)
        await openMenu(page, stuck.id)
        await page.click(`[data-hm-move-menu="${stuck.id}"] [data-hm-move-option="blocked"]`)
        await until(page, () => document.querySelector('[data-hm-block-reason]') !== null, [], 3000, 'the reason field')
        await sleep(250)
        const form = await page.evaluate(() => { const input = document.querySelector('[data-hm-block-reason]'); const btn = document.querySelector('[data-hm-block-confirm]'); const label = document.querySelector(`label[for="${input.id}"]`); return { label: window.__hm.norm(label?.textContent), focused: document.activeElement === input, disabled: btn.disabled, text: window.__hm.norm(btn.textContent) } })
        rec.ok(form.label === 'Where is it stuck?' && form.focused, `${name}: choosing Blocked asks "Where is it stuck?" and focuses the field`, JSON.stringify(form))
        rec.ok(form.disabled && /Say where it is stuck to continue/.test(form.text), `${name}: with an empty reason the confirm button is DISABLED and says "${form.text}"`, JSON.stringify(form))
        await page.click('[data-hm-block-confirm]').catch(() => {})
        await sleep(300)
        rec.eq(JSON.stringify((await env.serverTask(stuck.id)).blocked ?? null), fpStuck, `${name}: pressing the disabled confirm changes nothing on the server`)
        const empty = await env.api('/task/move', { id: stuck.id, column: 'blocked', reason: '   ' })
        rec.ok(empty.status === 400 && empty.body.error === 'reason_required', `${name}: and the SERVER refuses a blank reason as well (400 reason_required)`, JSON.stringify(empty.body).slice(0, 160))
        rec.eq(JSON.stringify((await env.serverTask(stuck.id)).blocked ?? null), fpStuck, `${name}: the refused blank reason changed nothing`)
        await page.click('[data-hm-block-reason]')
        await typeText(page, 'Waiting for the contract owner')
        await sleep(200)
        rec.ok(await page.evaluate(() => { const b = document.querySelector('[data-hm-block-confirm]'); return !b.disabled && /Mark Blocked/.test(b.textContent) }), `${name}: once a reason is typed (real keystrokes) the button becomes "Mark Blocked"`)
        await env.shot(page, rec, 'C32', 'blocked-reason')
        await page.click('[data-hm-block-confirm]')
        await until(page, cardId => document.querySelector(`[data-hm-card="${cardId}"]`)?.getAttribute('data-hm-card-column') === 'blocked', [stuck.id], 6000, 'the card in the Blocked column').catch(async error => {
          const dump = await page.evaluate(id => ({ col: document.querySelector(`[data-hm-card="${id}"]`)?.getAttribute('data-hm-card-column'), err: document.querySelector('[data-hm-move-error]')?.textContent, live: document.querySelector('[data-hm-board-live]')?.textContent, menu: document.querySelector('[data-hm-move-menu]') !== null, val: document.querySelector('[data-hm-block-reason]')?.value }), stuck.id)
          rec.ok(false, `${name}: after Mark Blocked the card is in the Blocked column`, `${JSON.stringify(dump)} server=${JSON.stringify(await env.serverTask(stuck.id).then(task => ({ status: task.status, blocked: task.blocked, col: task.board?.column })))}`)
        })
        const stuckNow = await env.serverTask(stuck.id)
        rec.ok(/Waiting for the contract owner/.test(JSON.stringify(stuckNow.blocked) + String(stuckNow.blockedReason ?? '')) && stuckNow.board.column === 'blocked', `${name}: the server now has the card Blocked with the typed reason (board.column=${stuckNow.board.column})`, JSON.stringify(stuckNow.blocked))
        rec.ok(/→ Blocked/.test(await liveText(page)), `${name}: the live region announces the move: "${await liveText(page)}"`)
      }

      // ---- a legal move changes the column and is announced ----
      const colOf = id => page.evaluate(cardId => document.querySelector(`[data-hm-card="${cardId}"]`)?.getAttribute('data-hm-card-column') ?? null, id)
      rec.eq(await colOf(legal.id), 'ready', `${name}: the scratch bug starts in Ready`)
      if (name === 'phone') { await page.tap(`[data-hm-move="${legal.id}"]`) } else await openMenu(page, legal.id)
      await until(page, id => document.querySelectorAll(`[data-hm-move-menu="${id}"] [data-hm-move-option]`).length === 6, [legal.id], 5000, 'menu')
      await sleep(250)
      const lo = Object.fromEntries((await menuOptions(page, legal.id)).map(option => [option.id, option]))
      rec.ok(lo.in_progress.state === 'allowed' && lo.done.state === 'refused', `${name}: the scratch bug's menu: In progress allowed, Done refused`, JSON.stringify([lo.in_progress.state, lo.done.state]))
      rec.ok(/^Moves it to Pending Development|^Moves it to In Development|Moves it to/.test(lo.in_progress.reason), `${name}: the enabled "In progress" row says what it will do: "${lo.in_progress.reason}"`, lo.in_progress.reason)
      if (name === 'phone') await page.tap(`[data-hm-move-menu="${legal.id}"] [data-hm-move-option="in_progress"]`); else await page.click(`[data-hm-move-menu="${legal.id}"] [data-hm-move-option="in_progress"]`)
      await sleep(900)
      const moved = await env.serverTask(legal.id)
      rec.ok(moved.status === 'dev' && moved.board.column === 'in_progress', `${name}: the server moved it: status=${moved.status}, board.column=${moved.board.column}`)
      if (name === 'desktop') rec.eq(await colOf(legal.id), 'in_progress', `${name}: the Board shows the card in In progress`)
      else rec.ok(await page.evaluate(id => document.querySelector(`[data-hm-card="${id}"]`) === null, legal.id), `${name}: the card left the Ready panel on the phone Board`)
      const live = await liveText(page)
      rec.ok(/→ In progress/.test(live), `${name}: the live region (role=status, aria-live=polite) announces "${live}"`, live)
      rec.ok(await page.evaluate(() => { const el = document.querySelector('[data-hm-board-live]'); return el.getAttribute('role') === 'status' && el.getAttribute('aria-live') === 'polite' }), `${name}: the announcement lives in role=status aria-live=polite`)
      await env.shot(page, rec, 'C32', 'after-legal-move')

      // ---- the server refuses a move the menu offered (state changed under the page) ----
      if (name === 'desktop') {
        await openMenu(page, race.id)
        const cancel = await env.api('/v8/events', { event: 'card.cancelled', payload: { card_id: race.id, reason: 'harness: cancelled while the menu was open' } })
        rec.eq(cancel.status, 200, `${name}: (setup) the scratch card is cancelled on the server while its menu is open`)
        const fpRace = await serverFingerprint(env)
        await page.click(`[data-hm-move-menu="${race.id}"] [data-hm-move-option="in_progress"]`)
        await until(page, () => document.querySelector('[data-hm-move-error]') !== null, [], 5000, 'the inline refusal')
        const err = await page.evaluate(() => ({ role: document.querySelector('[data-hm-move-error]').getAttribute('role'), text: window.__hm.norm(document.querySelector('[data-hm-move-error]').textContent), live: window.__hm.norm(document.querySelector('[data-hm-board-live]').textContent) }))
        rec.ok(err.role === 'alert' && /Cancelled is not Done/.test(err.text), `${name}: the server's 409 is shown INLINE in the menu as role=alert: "${err.text.slice(0, 90)}"`, JSON.stringify(err))
        rec.ok(/^Not moved\./.test(err.live), `${name}: and announced as "Not moved. …" in the live region`, err.live)
        sameFingerprint(rec, await serverFingerprint(env), fpRace, `${name}: the refused request changed NOTHING on the server`)
        await env.shot(page, rec, 'C32', 'server-refusal')
        await page.press('Escape'); await sleep(200)
      }
      await assertDocFits(rec, page, `C32 ${name}`)
      const unexpected = assertClean(rec, page, `C32 ${name}`, [REFUSED_STATUS])
      void unexpected
      if (name === 'desktop') rec.ok(page.consoleErrors.some(line => /status of 409/.test(line)), `${name}: the browser logged the expected 409 for the refused move (proves it reached the server)`, page.consoleErrors.join(' | ').slice(0, 200))
      await assertFirstTabStopRing(rec, page, name)
      await env.closePages()
    }
    void state0
  })

  /* ───────────────────────────────────────────── C33 Phone Board ───────────────────────────────────────────── */
  realCheck('C33', 'Phone Board (390px, REAL backend): column tablist (>=44px, counts in aria-labels, roving tabindex + arrows), only the active column in the DOM, Move-to by touch, Cancelled tab, no horizontal overflow, text status lines', async (env, rec) => {
    const state = await env.serverState()
    const project = state.tasks.filter(task => task.project === PROJECT)
    const live = project.filter(task => !task.v8?.cancelled)
    const expected = Object.fromEntries(COLUMNS.map(id => [id, live.filter(task => columnFor(task) === id).map(task => task.id).sort()]))
    const name = 'phone'
    const page = await openBoard(env, name, route)
    const tabs = () => page.evaluate(() => [...document.querySelectorAll('[data-hm-column-tab]')].map(tab => { const r = tab.getBoundingClientRect(); return { id: tab.getAttribute('data-hm-column-tab'), aria: tab.getAttribute('aria-label'), selected: tab.getAttribute('aria-selected'), tabindex: tab.tabIndex, role: tab.getAttribute('role'), w: Math.round(r.width), h: Math.round(r.height) } }))
    const initial = await tabs()
    const mode = await page.evaluate(() => ({ kanban: document.querySelector('[data-hm-kanban]')?.getAttribute('data-hm-kanban'), columns: document.querySelectorAll('[data-hm-board-column]').length, list: document.querySelector('[role="tablist"][aria-label="Board columns"]') !== null }))
    rec.ok(mode.kanban === 'mobile' && mode.columns === 0 && mode.list, `${name}: below 640px the Kanban is ONE column at a time from a role=tablist "Board columns" (no side-by-side columns)`, JSON.stringify(mode))
    rec.eq(initial.map(tab => tab.id), [...COLUMNS, 'cancelled'], `${name}: tabs in order: six columns plus Cancelled`)
    rec.eq(initial.map(tab => tab.aria), [...COLUMNS.map((id, index) => `${COLUMN_LABELS[index]}, ${expected[id].length} card${expected[id].length === 1 ? '' : 's'}`), 'Cancelled, 1 card (not Done)'], `${name}: every tab's aria-label carries its card count (Cancelled says "not Done")`)
    rec.ok(initial.every(tab => tab.role === 'tab' && tab.h >= 44 && tab.w >= 44), `${name}: every tab is role=tab and >= 44x44 (${initial.map(tab => `${tab.w}x${tab.h}`).join(' ')})`, JSON.stringify(initial.map(tab => [tab.id, tab.w, tab.h])))
    rec.ok(initial.filter(tab => tab.selected === 'true').length === 1 && initial.filter(tab => tab.tabindex === 0).length === 1 && initial.find(tab => tab.tabindex === 0).selected === 'true', `${name}: exactly one tab selected and it is the one tab stop (roving tabindex)`, JSON.stringify(initial.map(tab => [tab.id, tab.selected, tab.tabindex])))
    const panel = () => page.evaluate(() => ({ active: document.querySelector('[data-hm-column-panel]')?.getAttribute('data-hm-column-panel'), labelled: document.querySelector('[data-hm-column-panel]')?.getAttribute('aria-labelledby'), cards: [...document.querySelectorAll('[data-hm-card]')].map(el => el.getAttribute('data-hm-card')).sort(), total: document.querySelectorAll('[data-hm-card]').length, text: window.__hm.norm(document.querySelector('[data-hm-column-panel]')?.textContent).slice(0, 200) }))
    await assertNoRoutePill(rec, page, `${name} Board`)
    await assertActiveTabFilled(rec, page, '[role="tablist"][aria-label="Board columns"]', name, 'board-columns')
    // ---- the filters collapse behind one Filters button ----
    const filters = () => page.evaluate(() => {
      const t = document.querySelector('[data-board-filters-toggle]')
      const f = document.querySelector('[data-board-filters]')
      const r = t?.getBoundingClientRect()
      const inner = f === null ? [] : [...f.querySelectorAll('input,button')].filter(el => window.__hm.visible(el))
      return { toggle: t === null ? null : { text: window.__hm.norm(t.textContent), expanded: t.getAttribute('aria-expanded'), controls: t.getAttribute('aria-controls'), state: t.getAttribute('data-board-filters-toggle'), w: Math.round(r.width), h: Math.round(r.height) }, container: f === null ? null : { state: f.getAttribute('data-board-filters'), id: f.id, visible: window.__hm.visible(f) }, visibleInner: inner.length }
    })
    const f0 = await filters()
    rec.ok(f0.toggle !== null && f0.toggle.text === 'Filters' && f0.toggle.expanded === 'false' && f0.toggle.controls === 'hm-board-filters' && f0.toggle.state === 'closed', `${name}: a "Filters" button (aria-expanded=false, aria-controls=hm-board-filters) is shown instead of the filter toolbar`, JSON.stringify(f0.toggle))
    rec.ok(f0.container !== null && f0.container.state === 'collapsed' && f0.container.id === 'hm-board-filters' && !f0.container.visible && f0.visibleInner === 0, `${name}: the filters are COLLAPSED: container data-board-filters=collapsed, not visible, no visible search / select inside`, JSON.stringify(f0))
    rec.ok(f0.toggle !== null && f0.toggle.h >= 44 && f0.toggle.w >= 44, `${name}: the Filters button is >= 44px (${f0.toggle?.w}x${f0.toggle?.h})`)
    await page.tap('[data-board-filters-toggle]')
    await sleep(400)
    const f1 = await filters()
    rec.ok(f1.toggle.expanded === 'true' && f1.toggle.text === 'Hide filters' && f1.container.state === 'open' && f1.container.visible && f1.visibleInner > 0, `${name}: tapping Filters opens them (aria-expanded=true, "Hide filters", ${f1.visibleInner} visible controls)`, JSON.stringify(f1))
    rec.eq(await smallTargets(page, '[data-board-filters] input,[data-board-filters] button,[data-board-filters-toggle]'), [], `${name}: every opened filter control (search input, project / type / expert selects, Import Spec, Clear filters, Filters toggle) is >= 44px`)
    const ov = await overflowOf(page)
    rec.ok(ov.scrollWidth <= ov.innerWidth, `${name}: no horizontal overflow with the filters open`, JSON.stringify(ov))
    await env.shot(page, rec, 'C33', 'filters-open')
    await page.tap('[data-board-filters-toggle]')
    await sleep(300)
    rec.eq((await filters()).container.state, 'collapsed', `${name}: tapping again collapses them`)
    await page.tap('[data-board-filters-toggle]')
    await sleep(300)
    await page.focus('[data-board-filters] input')
    await page.press('Escape')
    await sleep(350)
    const esc = await page.evaluate(() => ({ state: document.querySelector('[data-board-filters]')?.getAttribute('data-board-filters'), onToggle: document.activeElement?.hasAttribute('data-board-filters-toggle'), expanded: document.querySelector('[data-board-filters-toggle]')?.getAttribute('aria-expanded') }))
    rec.ok(esc.state === 'collapsed' && esc.onToggle === true && esc.expanded === 'false', `${name}: Escape inside the open Filters panel closes it and returns focus to the Filters toggle`, JSON.stringify(esc))
    const p0 = await panel()
    rec.ok(p0.active === 'backlog' && JSON.stringify(p0.cards) === JSON.stringify(expected.backlog) && p0.labelled === 'hm-col-tab-backlog', `${name}: only the active column (Backlog) is in the DOM: ${p0.total} cards = the server's ${expected.backlog.length} backlog cards`, JSON.stringify(p0.cards))
    await env.shot(page, rec, 'C33', 'backlog')

    // keyboard: arrows on the tablist
    await page.focus('[data-hm-column-tab="backlog"]')
    await page.press('ArrowRight')
    await sleep(350)
    const afterRight = await page.evaluate(() => ({ selected: document.querySelector('[data-hm-column-tab][aria-selected="true"]')?.getAttribute('data-hm-column-tab'), focus: document.activeElement?.getAttribute('data-hm-column-tab'), tabstop: document.querySelector('[data-hm-column-tab][tabindex="0"]')?.getAttribute('data-hm-column-tab') }))
    rec.ok(afterRight.selected === 'ready' && afterRight.tabstop === 'ready', `${name}: ArrowRight selects the next tab (Ready) and moves the tab stop to it`, JSON.stringify(afterRight))
    rec.eq(afterRight.focus, 'ready', `${name}: keyboard focus FOLLOWS the selection to the Ready tab (roving-tabindex pattern); focus is on "${afterRight.focus}"`)
    rec.eq((await panel()).cards, expected.ready, `${name}: Ready's panel holds only task-16`)
    await page.press('ArrowLeft'); await page.press('ArrowLeft')
    await sleep(350)
    const wrap = await page.evaluate(() => document.querySelector('[data-hm-column-tab][aria-selected="true"]')?.getAttribute('data-hm-column-tab'))
    rec.eq(wrap, 'cancelled', `${name}: ArrowLeft past the first tab wraps to Cancelled`)
    rec.eq(await page.evaluate(() => document.activeElement?.getAttribute('data-hm-column-tab')), 'cancelled', `${name}: and ArrowLeft moves keyboard focus to the Cancelled tab too (document.activeElement)`)

    // every tab by touch
    for (const [index, id] of COLUMNS.entries()) {
      await page.tap(`[data-hm-column-tab="${id}"]`)
      await sleep(350)
      const cur = await panel()
      rec.ok(cur.active === id && JSON.stringify(cur.cards) === JSON.stringify(expected[id]) && cur.total === expected[id].length, `${name}: tapping ${COLUMN_LABELS[index]} shows exactly its ${expected[id].length} card(s) and nothing else is in the DOM`, JSON.stringify([cur.active, cur.cards]))
      const o = await overflowOf(page)
      rec.ok(o.scrollWidth <= o.innerWidth, `${name}: ${COLUMN_LABELS[index]}: no horizontal page overflow`, JSON.stringify(o))
      if (id === 'ready' || id === 'blocked' || id === 'done') {
        const lines = await page.evaluate(() => [...document.querySelectorAll('[data-hm-card-status]')].map(el => ({ id: el.closest('[data-hm-card]').getAttribute('data-hm-card'), text: window.__hm.norm(el.textContent), visible: window.__hm.visible(el), fs: parseFloat(getComputedStyle(el).fontSize) })))
        const want = { ready: [['task-16', /Waiting for task-14/]], blocked: [], done: [['task-12', /^Done \(not released\)$/]] }[id]
        for (const [cardId, re] of want) { const line = lines.find(entry => entry.id === cardId); rec.ok(line !== undefined && line.visible && re.test(line.text) && line.fs >= 11, `${name}: ${cardId} shows its status as visible TEXT: "${line?.text.slice(0, 60)}" (${line?.fs}px)`, JSON.stringify(line)) }
        if (id === 'blocked') {
          const tile = await page.evaluate(() => { const el = document.querySelector('[data-hm-card="task-15"]'); return { text: window.__hm.norm(el?.textContent), visible: window.__hm.visible(el), statusLines: el?.querySelectorAll('[data-hm-card-status]').length } })
          rec.ok(tile.visible && (tile.text.match(/Blocked by question q-9/g) ?? []).length === 1 && tile.statusLines === 0, `${name}: task-15's tile shows "Blocked by question q-9: …" once, as visible text, with no duplicate status line`, JSON.stringify(tile).slice(0, 300))
        }
      }
      if (id === 'done') rec.ok(/Done \(completion conditions met: not approved, merged, deployed or released\)/.test(cur.text) || /not approved, merged, deployed or released/.test(cur.text), `${name}: the Done panel says it is not approved, merged, deployed or released`, cur.text)
      if (id === 'ready') await env.shot(page, rec, 'C33', 'ready')
    }

    // Cancelled tab
    await page.tap('[data-hm-column-tab="cancelled"]')
    await sleep(350)
    const hidden = await page.evaluate(() => ({ text: window.__hm.norm(document.querySelector('[data-hm-column-panel]')?.textContent), tiles: document.querySelectorAll('[data-hm-cancelled-card]').length }))
    rec.ok(hidden.tiles === 0 && /Cancelled cards are hidden\. Use "Show cancelled" above to list them\./.test(hidden.text), `${name}: the Cancelled tab says the cards are hidden and how to list them (0 tiles)`, hidden.text)
    await page.tap('[data-board-show-cancelled]')
    await sleep(500)
    const shown = await page.evaluate(() => ({ tile: window.__hm.norm(document.querySelector('[data-hm-cancelled-card="task-11"]')?.textContent), move: document.querySelector('[data-hm-move="task-11"]') !== null, summary: window.__hm.norm(document.querySelector('[data-hm-board-summary]')?.textContent) }))
    rec.ok(/Cancelled — not Done/.test(shown.tile) && /Why: Superseded/.test(shown.tile) && !shown.move, `${name}: Show cancelled lists task-11 with "Cancelled — not Done", its rationale and no Move to…`, shown.tile)
    rec.ok(/Cancelled 1$/.test(shown.summary) && shown.summary.startsWith(`Active ${live.length - expected.done.length} · Done ${expected.done.length}`), `${name}: the counts still read ${shown.summary}`)
    await env.shot(page, rec, 'C33', 'cancelled')

    // Move-to by touch
    await page.tap('[data-hm-column-tab="ready"]')
    await sleep(350)
    rec.eq(await smallTargets(page, '[data-hm-move]'), [], `${name}: Move to… triggers are >= 44px`)
    await page.tap('[data-hm-move="task-16"]')
    await until(page, () => document.querySelectorAll('[data-hm-move-menu="task-16"] [data-hm-move-option]').length === 6, [], 5000, 'menu by touch')
    await sleep(250)
    const opts = await menuOptions(page, 'task-16')
    rec.ok(opts.every(option => option.h >= 43.9) && opts.length === 6, `${name}: all six menu rows are >= 44px high (${opts.map(option => option.h).join(', ')})`, JSON.stringify(opts.map(option => option.h)))
    rec.ok(opts.find(option => option.id === 'in_progress').state === 'refused' && /task-14/.test(opts.find(option => option.id === 'in_progress').reason), `${name}: by touch the menu still says In progress is not available and names task-14`)
    const o2 = await overflowOf(page)
    rec.ok(o2.scrollWidth <= o2.innerWidth, `${name}: no horizontal page overflow with the menu open`, JSON.stringify(o2))
    await env.shot(page, rec, 'C33', 'move-menu')
    await page.press('Escape'); await sleep(250)

    // ---- Table on a phone is a card list, not a <table> ----
    await page.tap('[data-hm-column-tab="backlog"]')
    await page.tap('[data-board-view="table"]')
    await until(page, () => document.querySelector('[data-board-table]') !== null, [], 5000, 'the narrow table')
    await sleep(500)
    const tbl = await page.evaluate(() => {
      const root = document.querySelector('[data-board-table]')
      const cards = [...root.querySelectorAll('[data-board-table-card]')]
      return { mode: root.getAttribute('data-board-table-mode'), tables: root.querySelectorAll('table').length + document.querySelectorAll('[data-board] table').length, ids: cards.map(el => el.getAttribute('data-board-table-card')).sort(), withCode: cards.filter(el => el.querySelector('[data-board-table-card-code]') !== null || el.querySelector('[data-open-card]') !== null).length, sort: root.querySelector('[data-board-table-sort]') !== null, direction: root.querySelector('[data-board-table-direction]')?.getAttribute('aria-pressed'), stat: window.__hm.norm(root.querySelector('[data-board-table-stat]')?.textContent), status15: window.__hm.norm(root.querySelector('[data-board-table-card="task-15"] [data-board-table-card-status]')?.textContent), status16: window.__hm.norm(root.querySelector('[data-board-table-card="task-16"] [data-board-table-card-status]')?.textContent), scrollW: document.documentElement.scrollWidth, iw: innerWidth, more: cards.every(el => el.querySelector('details') !== null) }
    })
    rec.ok(tbl.mode === 'narrow' && tbl.tables === 0, `${name}: below 640px the Table is a CARD LIST: data-board-table-mode=narrow and no <table> element at all (${tbl.tables} found)`, JSON.stringify(tbl))
    rec.eq(tbl.ids, [...live.map(task => task.id), 'task-11'].sort(), `${name}: the card list holds the same ${live.length} cards as the Kanban plus the cancelled task-11 (Show cancelled is on, as in the desktop Table)`)
    rec.ok(tbl.sort && tbl.direction !== null && /^15 card/.test(tbl.stat) && tbl.more, `${name}: it has a Sort by control, a direction toggle, a count ("${tbl.stat}") and a details section per card`, JSON.stringify([tbl.sort, tbl.direction, tbl.stat, tbl.more]))
    rec.ok(/q-9/.test(tbl.status15) && /task-14/.test(tbl.status16), `${name}: each card says its status in words (task-15 "${tbl.status15.slice(0, 50)}…", task-16 "${tbl.status16}")`)
    rec.ok(tbl.scrollW <= tbl.iw, `${name}: the card list has no horizontal overflow`, JSON.stringify([tbl.scrollW, tbl.iw]))
    rec.eq(await smallTargets(page, '[data-board-table] [data-open-card],[data-board-table] [data-board-table-sort],[data-board-table] [data-board-table-direction],[data-board-table] summary'), [], `${name}: card-list buttons, Sort by and details toggles are >= 44px`)
    await env.shot(page, rec, 'C33', 'table-cards')
    await page.tap('[data-board-table-card="task-14"] [data-open-card]')
    const opened = await until(page, () => document.querySelector('[data-hm-card-detail="task-14"]') !== null, [], 4000, 'drawer from the card list').then(() => true, () => false)
    rec.ok(opened, `${name}: tapping a card's title in the Table card list opens its Card detail`, opened ? '' : 'no drawer opened; page errors: ' + page.exceptions.join(' | ').slice(0, 200))
    if (opened) { await clickWhere(page, () => [...document.querySelectorAll('[data-drawer] button')].find(el => el.textContent.trim() === 'Close')); await sleep(300) }
    await page.tap('[data-board-view="kanban"]')
    await until(page, () => document.querySelector('[role="tablist"][aria-label="Board columns"]') !== null, [], 5000, 'the column tabs again')
    await sleep(300)

    // chrome above the cards
    await page.tap('[data-hm-column-tab="backlog"]')
    await page.evaluate(() => { document.querySelector('[data-hm-outlet]')?.scrollTo(0, 0); window.scrollTo(0, 0) })
    await sleep(300)
    const fold = await page.evaluate(() => {
      const outlet = document.querySelector('[data-hm-outlet]').getBoundingClientRect()
      const nav = document.querySelector('[data-hm-mobile-nav]')?.getBoundingClientRect()
      const limit = Math.min(outlet.bottom, nav?.top ?? innerHeight)
      const tablist = document.querySelector('[role="tablist"][aria-label="Board columns"]').getBoundingClientRect()
      const card = document.querySelector('[data-hm-card]')?.getBoundingClientRect()
      return { limit: Math.round(limit), tablistTop: Math.round(tablist.top), tablistBottom: Math.round(tablist.bottom), cardTop: Math.round(card?.top ?? -1), cardBottom: Math.round(card?.bottom ?? -1), ih: innerHeight }
    })
    rec.ok(fold.tablistBottom <= fold.limit + 1, `${name}: [UX] the column tablist is fully visible on first paint, not hidden under the bottom navigation (tablist bottom ${fold.tablistBottom}px, visible limit ${fold.limit}px)`, JSON.stringify(fold))
    rec.ok(fold.cardTop >= 0 && fold.cardTop < fold.limit - 40, `${name}: [UX] the first card of the active column is visible without scrolling (card top ${fold.cardTop}px, visible limit ${fold.limit}px): the project header, preview bar, tabs, gate notice and toolbar must not push the cards off the first screen`, JSON.stringify(fold))
    const reach = await page.evaluate(() => { const card = document.querySelector('[data-hm-card]'); card.scrollIntoView({ block: 'center' }); const r = card.getBoundingClientRect(); return { top: Math.round(r.top), visible: r.top >= 0 && r.bottom <= innerHeight } })
    rec.ok(reach.visible, `${name}: the first card is reachable by scrolling the outlet`, JSON.stringify(reach))
    // primary Board controls (Studio toolbar) by touch size
    const toolbarSmall = await smallTargets(page, '[data-board-view],[data-board-show-cancelled]')
    rec.eq(toolbarSmall, [], `${name}: the Board toolbar's Kanban / Table / Show cancelled buttons are >= 44px`)
    const o3 = await overflowOf(page)
    rec.ok(o3.scrollWidth <= o3.innerWidth, `${name}: no horizontal page overflow on the phone Board`, JSON.stringify(o3))
    await assertDocFits(rec, page, `C33 ${name}`)
    await assertFirstTabStopRing(rec, page, name)
    assertClean(rec, page, `C33 ${name}`)
    await env.closePages()
  })

  /* ───────────────────────────────────────────── C34 Card detail ───────────────────────────────────────────── */
  realCheck('C34', 'Card detail (REAL backend): the drawer opens on "Card detail" with seven sections; task-14 / task-15 / task-16 / task-11 each show their facts and no false claims; typed links and dependencies are edited through the UI; refused edits explain themselves', async (env, rec) => {
    const state = await env.serverState()
    const t14 = state.tasks.find(task => task.id === 'task-14')
    const t11 = state.tasks.find(task => task.id === 'task-11')
    const sha = t14.v8.head_commit_sha
    const scratchS = (await env.api('/task/create', { title: 'Harness relations S', type: 'bug', project: PROJECT })).body.task
    const scratchA = (await env.api('/task/create', { title: 'Harness relations A', type: 'bug', project: PROJECT })).body.task
    const open = async (page, id, { cancelled = false } = {}) => {
      await page.click(cancelled ? `[data-kanban-card="${id}"]` : `[data-hm-card="${id}"] [data-kanban-card]`)
      await until(page, cardId => document.querySelector(`[data-hm-card-detail="${cardId}"]`) !== null, [id], 6000, `card detail of ${id}`)
      await sleep(500)
    }
    const close = async page => {
      await clickWhere(page, () => [...document.querySelectorAll('[data-drawer] button')].find(el => el.textContent.trim() === 'Close'))
      await until(page, () => document.querySelector('[data-drawer]') === null, [], 4000, 'drawer closed')
      await sleep(200)
    }
    const ensureOpen = async (page, section) => {
      const isOpen = await page.evaluate(id => document.querySelector(`[data-hm-detail-section="${id}"]`)?.open === true, section)
      if (!isOpen) { await page.click(`[data-hm-detail-summary="${section}"]`); await until(page, id => document.querySelector(`[data-hm-detail-section="${id}"]`)?.open === true, [section], 3000, `${section} open`) }
      await sleep(150)
    }
    const text = page => page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-card-detail]')?.innerText ?? ''))

    for (const name of ['desktop', 'phone']) {
      const page = await openBoard(env, name, route)
      if (name === 'phone') { await page.tap('[data-hm-column-tab="in_review"]'); await sleep(300) }
      // ---- task-14 ----
      await open(page, 'task-14')
      const shell = await page.evaluate(() => {
        const drawer = document.querySelector('[data-drawer]')
        const tabs = [...drawer.querySelectorAll('[role="tab"]')]
        const selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true')
        const sections = [...document.querySelectorAll('[data-hm-card-detail] > [data-hm-detail-section]')]
        return { role: drawer.getAttribute('role'), modal: drawer.getAttribute('aria-modal'), selected: window.__hm.norm(selected?.textContent), first: window.__hm.norm(tabs[0]?.textContent), sections: sections.map(el => el.getAttribute('data-hm-detail-section')), tags: sections.map(el => el.tagName), titles: sections.map(el => window.__hm.norm(el.querySelector('summary h3')?.textContent)), grouped: sections.every(el => el.getAttribute('role') === 'group' && el.getAttribute('aria-labelledby') !== null), headerCopy: document.querySelector('[data-hm-detail-header] [data-hm-copy-id]')?.getAttribute('data-hm-copy-id') }
      })
      rec.ok(shell.role === 'dialog' && shell.modal === 'true', `${name}: the drawer is a modal role=dialog`)
      rec.ok(shell.selected === 'Card detail' && shell.first === 'Card detail', `${name}: the drawer opens on the "Card detail" pane (selected tab: "${shell.selected}")`, JSON.stringify(shell))
      rec.eq(shell.sections, SECTION_IDS, `${name}: seven sections in order Summary, Brief, Relations, Context, Execution, Evidence, Advanced`)
      rec.eq(shell.titles, SECTION_TITLES, `${name}: section headings`)
      rec.ok(shell.tags.every(tag => tag === 'DETAILS') && shell.grouped, `${name}: every section is a native <details role=group> with a labelling heading`)
      rec.eq(shell.headerCopy, 'task-14', `${name}: the header id is copyable`)
      const idCount = await page.evaluate(() => { const header = document.querySelector('[data-hm-detail-header]'); return { n: (header.innerText.match(/task-14/g) ?? []).length, copies: header.querySelectorAll('[data-hm-copy-id="task-14"]').length, text: window.__hm.norm(header.innerText).slice(0, 80) } })
      rec.ok(idCount.n === 1 && idCount.copies === 1, `${name}: the card detail header shows the id ONCE (${idCount.n} occurrence(s), ${idCount.copies} copy control): "${idCount.text}"`, JSON.stringify(idCount))
      await ensureOpen(page, 'evidence')
      const ev = await page.evaluate(() => {
        const row = id => document.querySelector(`[data-hm-evidence="${id}"]`)
        const headCopy = row('head')?.querySelector('[data-hm-copy-id]')
        return {
          head: { full: headCopy?.getAttribute('data-hm-copy-id'), shown: window.__hm.norm(headCopy?.querySelector('code')?.textContent), aria: headCopy?.querySelector('[data-hm-copy]')?.getAttribute('aria-label'), state: row('head')?.getAttribute('data-state') },
          states: Object.fromEntries([...document.querySelectorAll('[data-hm-evidence]')].map(el => [el.getAttribute('data-hm-evidence'), el.getAttribute('data-state')])),
          review: window.__hm.norm(row('review')?.textContent), line: window.__hm.norm(document.querySelector('[data-hm-blocker-line]')?.textContent), tone: document.querySelector('[data-hm-blocker-line]')?.getAttribute('data-hm-blocker-line'),
          disclaimer: window.__hm.norm(document.querySelector('[data-hm-done-disclaimer]')?.textContent), runCopy: [...document.querySelectorAll('[data-hm-copy-id]')].map(el => el.getAttribute('data-hm-copy-id')),
        }
      })
      rec.ok(HEX40.test(ev.head.full ?? '') && ev.head.full === sha && ev.head.shown === sha, `${name}: the exact 40-hex head commit is shown IN FULL and is the server's value: ${ev.head.shown}`, JSON.stringify(ev.head))
      rec.ok((ev.head.aria ?? '').includes(sha), `${name}: the head SHA's Copy button names the full value in its aria-label`, ev.head.aria)
      const clip = await clipboardFor(page, env.base)
      await clip.clear()
      await page.click('[data-hm-evidence="head"] [data-hm-copy]')
      await sleep(400)
      const read = await clip.read()
      rec.ok(read.ok && read.text === sha, `${name}: Copy puts the full head SHA on the real clipboard`, JSON.stringify(read))
      rec.ok(ev.runCopy.includes('run-1042'), `${name}: run-1042 is shown (copyable)`, ev.runCopy.join())
      rec.eq(ev.states.review, 'outstanding', `${name}: Independent review is OUTSTANDING (data-state)`)
      rec.ok(/Outstanding/.test(ev.review) && /Independent review: outstanding/.test(ev.review), `${name}: its row says "Independent review: outstanding": ${ev.review.slice(0, 120)}`, ev.review)
      rec.ok(/memory_unverified/.test(ev.line) && /No provider receipt exists/.test(ev.line), `${name}: the header line carries the memory_unverified note: "${ev.line}"`, ev.line)
      rec.ok(['security', 'ci', 'deploy', 'approval'].every(id => ev.states[id] === 'not_recorded'), `${name}: security, CI/E2E, TEST deployment and the Human Gate are all "not recorded" (nothing is shown as passed or approved)`, JSON.stringify(ev.states))
      rec.ok(/Done on the Board is not approval, merge, deployment or release/.test(ev.disclaimer), `${name}: the section carries "${ev.disclaimer}"`)
      const body = await text(page)
      const claims = positiveClaims(body)
      rec.eq(claims, [], `${name}: no sentence on the whole card claims approved / merged / deployed / released (each mention is negated or "not recorded")`)
      rec.ok(!/\b(approved by|merged into|deployed to|released to|has been (approved|merged|deployed|released))\b/i.test(body), `${name}: and no phrase like "approved by / merged into / deployed to / released to"`)
      // actions after the evidence digest
      const order = await page.evaluate(() => {
        const digest = document.querySelector('[data-hm-before-actions]')
        const actions = document.querySelector('[data-hm-actions]')
        const evidence = document.querySelector('[data-hm-detail-section="evidence"]')
        return { digestBeforeActions: Boolean(digest.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING), parts: [...digest.querySelectorAll('[data-hm-digest]')].map(el => el.getAttribute('data-hm-digest')), summaryOwnsBoth: document.querySelector('[data-hm-detail-section="summary"]').contains(actions) && document.querySelector('[data-hm-detail-section="summary"]').contains(digest), evidenceBeforeActionsInDoc: Boolean(evidence.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING), actions: [...document.querySelectorAll('[data-hm-action]')].map(el => ({ id: el.getAttribute('data-hm-action'), enabled: el.getAttribute('data-enabled'), reason: window.__hm.norm(el.querySelector('[data-hm-disabled-reason]')?.textContent), aria: el.querySelector('button').getAttribute('aria-disabled') })) }
      })
      rec.ok(order.digestBeforeActions && order.parts.join() === 'blockers,relations,evidence', `${name}: the "Before you act" digest (blockers, relations, evidence) comes BEFORE the Actions`, JSON.stringify(order.parts))
      rec.ok(order.actions.filter(action => action.enabled === 'false').every(action => action.aria === 'true' && /^Disabled: .{10,}/.test(action.reason)), `${name}: every disabled action says why: ${order.actions.map(action => `${action.id}=${action.enabled === 'true' ? 'enabled' : action.reason.slice(0, 50)}`).join(' | ')}`, JSON.stringify(order.actions))
      rec.note(`${name}: the full Evidence SECTION sits ${order.evidenceBeforeActionsInDoc ? 'before' : 'AFTER'} the Actions in document order; the before-actions evidence is the digest inside Summary`)
      await env.shot(page, rec, 'C34', 'task-14')
      await page.evaluate(() => document.querySelector('[data-hm-detail-section="evidence"]').scrollIntoView({ block: 'start' }))
      await env.shot(page, rec, 'C34', 'task-14-evidence')
      if (name === 'phone') {
        rec.eq(await smallTargets(page, '[data-hm-detail-summary],[data-hm-action] button,[data-hm-save],[data-hm-add],[data-hm-remove],[data-hm-inbox-link]'), [], `${name}: section headers, action buttons, Save / Add / Remove and the Inbox link are >= 44px`)
        const selectSmall = await smallTargets(page, '[data-hm-card-detail] button[aria-haspopup="listbox"]')
        rec.eq(selectSmall, [], `${name}: the edit selects (Priority, Kind, Parent, Domain, link / blocker pickers) are >= 44px`)
        rec.eq(await smallTargets(page, '[data-hm-card-detail] input[type="text"],[data-hm-card-detail] textarea'), [], `${name}: the card editor's text inputs (Title, Owner) are >= 44px`)
        const dr = await page.evaluate(() => { const d = document.querySelector('[data-drawer]'); const r = d.getBoundingClientRect(); return { sw: d.scrollWidth, cw: d.clientWidth, l: Math.round(r.left), r: Math.round(r.right), iw: innerWidth, bodyScroll: document.documentElement.scrollWidth } })
        rec.ok(dr.r <= dr.iw && dr.bodyScroll <= dr.iw && dr.sw <= dr.cw + 1, `${name}: the phone drawer does not overflow (drawer scrollWidth ${dr.sw} <= clientWidth ${dr.cw}; drawer right ${dr.r} <= ${dr.iw}; page ${dr.bodyScroll} <= ${dr.iw})`, JSON.stringify(dr))
        const long = await page.evaluate(() => {
          const drawer = document.querySelector('[data-drawer]').getBoundingClientRect()
          return [...document.querySelectorAll('[data-hm-card-detail] *')].filter(el => window.__hm.visible(el) && el.closest('[aria-hidden="true"],[data-a11y-ignore]') === null && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().right > drawer.right + 1).slice(0, 4).map(el => `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}] right=${Math.round(el.getBoundingClientRect().right)} (drawer right ${Math.round(drawer.right)}) "${window.__hm.norm(el.textContent).slice(0, 24)}"`)
        })
        rec.eq(long, [], `${name}: no VISIBLE element of the card detail is cut off by the drawer's right edge (hidden react-aria selects excluded; drawer scrollWidth ${dr.sw} vs ${dr.cw} noted)`)
        const wide = await page.evaluate(() => { const drawer = document.querySelector('[data-drawer]').getBoundingClientRect(); return [...document.querySelectorAll('[data-drawer] *')].filter(el => el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().right > drawer.right + 1).slice(0, 3).map(el => `${el.tagName.toLowerCase()}${el.closest('[aria-hidden="true"],[data-a11y-ignore]') ? '(aria-hidden/hidden-select)' : ''}[${window.__hm.attrs(el)}] right=${Math.round(el.getBoundingClientRect().right)}`) })
        rec.note(`${name}: [data-drawer] scrollWidth ${dr.sw} vs clientWidth ${dr.cw}; first elements past its right edge: ${wide.join(' ; ') || 'none'}`)
      }
      await close(page)

      // ---- task-16 ----
      if (name === 'phone') { await page.tap('[data-hm-column-tab="ready"]'); await sleep(300) }
      await open(page, 'task-16')
      await ensureOpen(page, 'relations')
      const d16 = await page.evaluate(() => ({ line: window.__hm.norm(document.querySelector('[data-hm-blocker-line]')?.textContent), tone: document.querySelector('[data-hm-blocker-line]')?.getAttribute('data-hm-blocker-line'), dep: (() => { const el = document.querySelector('[data-dependency="task-14"]'); return { open: el?.getAttribute('data-open'), text: window.__hm.norm(el?.textContent) } })(), digest: window.__hm.norm(document.querySelector('[data-hm-digest-blocker="task-14"]')?.textContent), column: document.querySelector('[data-hm-detail-header] [data-hm-board-column]')?.getAttribute('data-hm-board-column'), actions: [...document.querySelectorAll('[data-hm-action]')].map(el => [el.getAttribute('data-hm-action'), el.getAttribute('data-enabled')]) }))
      rec.ok(d16.tone === 'waiting' && /task-14/.test(d16.line), `${name}: task-16's header line names its open blocker: "${d16.line}"`, d16.line)
      rec.ok(d16.dep.open === '1' && /Open/.test(d16.dep.text) && /In review/.test(d16.dep.text), `${name}: Relations lists the blocking dependency task-14 as Open (Board: In review)`, d16.dep.text)
      rec.ok(/task-14/.test(d16.digest) && /Open/.test(d16.digest), `${name}: the "Before you act" digest repeats the open blocker: "${d16.digest}"`)
      rec.eq(d16.column, 'ready', `${name}: its Board column is Ready`)
      await env.shot(page, rec, 'C34', 'task-16')
      await close(page)

      // ---- task-15 ----
      if (name === 'phone') { await page.tap('[data-hm-column-tab="blocked"]'); await sleep(300) }
      await open(page, 'task-15')
      await ensureOpen(page, 'evidence')
      const d15 = await page.evaluate(() => ({ line: window.__hm.norm(document.querySelector('[data-hm-blocker-line]')?.textContent), tone: document.querySelector('[data-hm-blocker-line]')?.getAttribute('data-hm-blocker-line'), marker: window.__hm.norm(document.querySelector('[data-hm-marker="blocked"]')?.textContent), digest: window.__hm.norm(document.querySelector('[data-hm-digest="blockers"]')?.textContent), link: (() => { const a = document.querySelector('[data-hm-inbox-link]'); return a === null ? null : { href: a.getAttribute('href'), text: window.__hm.norm(a.textContent), item: a.getAttribute('data-hm-inbox-link'), h: Math.round(a.getBoundingClientRect().height) } })(), needs: window.__hm.norm(document.querySelector('[data-hm-needs-you]')?.textContent), action: document.querySelector('[data-hm-action="open_needs_you"]')?.getAttribute('data-enabled') }))
      rec.ok(d15.tone === 'blocked' && /q-9/.test(d15.line), `${name}: task-15's header line says it is blocked by q-9: "${d15.line.slice(0, 120)}"`, d15.line)
      rec.ok(/Blocked/.test(d15.marker) && /q-9/.test(d15.digest), `${name}: the Blocked marker and the digest's "Blocked flag" name q-9`, d15.digest.slice(0, 160))
      rec.ok(d15.link !== null && /\/inbox\?(.*&)?item=/.test(d15.link.href ?? '') && /Needs You/.test(d15.needs), `${name}: the Needs You item links to the Inbox (href ${d15.link?.href})`, JSON.stringify(d15.link))
      await env.shot(page, rec, 'C34', 'task-15')
      if (name === 'desktop') {
        await page.click('[data-hm-inbox-link]')
        await until(page, () => location.hash.includes('/inbox') && document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface') === 'inbox', [], 5000, 'navigation to the Inbox').catch(() => {})
        const nav = await page.evaluate(() => ({ hash: location.hash, surface: document.querySelector('[data-hm-shell]')?.getAttribute('data-hm-surface') }))
        rec.ok(nav.surface === 'inbox' && /item=/.test(nav.hash), `${name}: following the link opens the Inbox with that item (${nav.hash.split('?').pop()})`, JSON.stringify(nav))
        await env.go(page, route(`${BASE}?view=board`), { settleMs: 900 })
        await until(page, () => document.querySelectorAll('[data-hm-card]').length > 0, [], 6000, 'board again')
        await sleep(400)
      } else await close(page)
      if (name === 'desktop' && await page.evaluate(() => document.querySelector('[data-drawer]') !== null)) await close(page)

      // ---- task-11 (cancelled) ----
      if (name === 'phone') { await page.tap('[data-hm-column-tab="cancelled"]'); await sleep(300) }
      await page.click('[data-board-show-cancelled]').catch(() => {})
      await until(page, () => document.querySelector('[data-hm-cancelled-card="task-11"]') !== null, [], 5000, 'cancelled tile')
      await open(page, 'task-11', { cancelled: true })
      await ensureOpen(page, 'relations')
      const d11 = await page.evaluate(() => {
        const disabled = el => el.disabled === true || el.getAttribute('aria-disabled') === 'true'
        const root = document.querySelector('[data-hm-card-detail="task-11"]')
        const controls = [...root.querySelectorAll('[data-hm-edit] input,[data-hm-edit] textarea,[data-hm-edit] button,[data-hm-relations] button[aria-haspopup="listbox"],[data-hm-add],[data-hm-remove],[data-hm-save],[data-hm-brief-edit] textarea')]
        return { banner: window.__hm.norm(root.querySelector('[data-hm-cancelled-banner]')?.textContent), attr: root.getAttribute('data-hm-cancelled'), editNote: window.__hm.norm(root.querySelector('[data-hm-edit-disabled]')?.textContent), total: controls.length, enabled: controls.filter(el => !disabled(el)).map(el => `${el.tagName.toLowerCase()}[${window.__hm.attrs(el)}] "${window.__hm.norm(el.textContent).slice(0, 20)}"`), actions: [...root.querySelectorAll('[data-hm-action]')].map(el => [el.getAttribute('data-hm-action'), el.getAttribute('data-enabled'), window.__hm.norm(el.querySelector('[data-hm-disabled-reason]')?.textContent)]), line: window.__hm.norm(root.querySelector('[data-hm-blocker-line]')?.textContent), column: root.querySelector('[data-hm-detail-header] [data-hm-board-column]')?.getAttribute('data-hm-board-column') }
      })
      rec.ok(d11.attr === 'true' && /Cancelled/.test(d11.banner) && d11.banner.includes(t11.v8.cancelled.reason.slice(0, 50)) && /Cancelled by /.test(d11.banner), `${name}: task-11 shows the cancelled banner with who, when and the recorded reason`, d11.banner)
      rec.ok(d11.total >= 8 && d11.enabled.length === 0, `${name}: every edit control is DISABLED (${d11.total} controls checked${d11.enabled.length > 0 ? `; ENABLED: ${d11.enabled.join(' ; ')}` : ''})`, JSON.stringify(d11.enabled))
      rec.ok(/Cancelled — not Done: every edit control is disabled/.test(d11.editNote), `${name}: the edit block says why: "${d11.editNote}"`)
      rec.ok(d11.actions.length > 0 && d11.actions.every(([, enabled]) => enabled === 'false'), `${name}: every action (block / cancel / review ...) is disabled for a cancelled card`, JSON.stringify(d11.actions))
      rec.eq(d11.column, 'cancelled', `${name}: its Board chip says Cancelled`)
      await env.shot(page, rec, 'C34', 'task-11')
      await close(page)
      await page.click('[data-board-show-cancelled]').catch(() => {})

      // ---- relations edited through the UI (desktop) ----
      if (name === 'desktop') {
        await open(page, scratchS.id)
        await ensureOpen(page, 'relations')
        const sid = scratchS.id
        const links = () => env.serverTask(sid).then(task => task.links ?? [])
        const deps = () => env.serverTask(sid).then(task => task.dependsOn ?? [])
        rec.eq(await links(), [], `${name}: (setup) the scratch card has no links`)
        await pick(page, `#hm-detail-${sid}-link-kind`, 'Relates to')
        await pick(page, `#hm-detail-${sid}-link-target`, 'task-14')
        await page.click('[data-hm-add="link"]')
        await until(page, id => document.querySelector(`[data-hm-remove="relates_to:task-14"]`) !== null, [sid], 6000, 'the new link row')
        rec.eq(await links(), [{ kind: 'relates_to', target: 'task-14' }], `${name}: Add link (typed "Relates to" → task-14) wrote exactly that link on the SERVER`)
        rec.ok(/Links never block/.test(await page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-links-never-block]')?.textContent))), `${name}: the UI says "Links never block"`)
        await env.shot(page, rec, 'C34', 'link-added')
        await page.click('[data-hm-remove="relates_to:task-14"]')
        await until(page, () => document.querySelector('[data-hm-remove="relates_to:task-14"]') === null, [], 6000, 'link removed')
        rec.eq(await links(), [], `${name}: Remove deleted the link on the server`)
        await pick(page, `#hm-detail-${sid}-dep-add`, new RegExp(scratchA.id.replace(/[-]/g, '\\-')))
        await page.click('[data-hm-add="dependency"]')
        await until(page, id => document.querySelector(`[data-dependency="${id}"]`) !== null, [scratchA.id], 6000, 'the new dependency row')
        rec.eq(await deps(), [scratchA.id], `${name}: Add blocker wrote the dependency on the server`)
        const depRow = await page.evaluate(id => ({ open: document.querySelector(`[data-dependency="${id}"]`)?.getAttribute('data-open'), line: window.__hm.norm(document.querySelector('[data-hm-blocker-line]')?.textContent) }), scratchA.id)
        rec.ok(depRow.open === '1', `${name}: the new blocker shows as Open (header line: "${depRow.line}")`, JSON.stringify(depRow))
        await env.shot(page, rec, 'C34', 'dependency-added')
        await page.click(`[data-hm-remove="${scratchA.id}"]`)
        await until(page, id => document.querySelector(`[data-dependency="${id}"]`) === null, [scratchA.id], 6000, 'dependency removed')
        rec.eq(await deps(), [], `${name}: Remove deleted the dependency on the server`)
        await close(page)

        // ---- a refused edit explains itself and changes nothing: a dependency CYCLE ----
        await open(page, scratchA.id)
        await ensureOpen(page, 'relations')
        const make = await env.api('/task/update', { id: sid, dependsOn: [scratchA.id] })
        rec.eq(make.status, 200, `${name}: (setup) while A's drawer is open, S is made to depend on A on the server`)
        const fpCycle = await serverFingerprint(env)
        await pick(page, `#hm-detail-${scratchA.id}-dep-add`, new RegExp(sid.replace(/[-]/g, '\\-')))
        await page.click('[data-hm-add="dependency"]')
        await until(page, () => document.querySelector('[data-hm-refusal]') !== null, [], 6000, 'the inline refusal')
        const refusal = await page.evaluate(() => { const el = document.querySelector('[data-hm-refusal]'); return { role: el.getAttribute('role'), text: window.__hm.norm(el.textContent), visible: window.__hm.visible(el), id: el.id, describedBy: document.querySelector(`[aria-describedby="${el.id}"]`) !== null } })
        rec.ok(refusal.role === 'alert' && refusal.visible && /cycle|circular|already depends|loop/i.test(refusal.text), `${name}: the refused dependency (A→S→A is a cycle) shows an INLINE role=alert: "${refusal.text}"`, JSON.stringify(refusal))
        sameFingerprint(rec, await serverFingerprint(env), fpCycle, `${name}: and the server changed NOTHING`)
        await env.shot(page, rec, 'C34', 'refused-cycle')
        await close(page)
        await env.api('/task/update', { id: sid, dependsOn: [] })
      }
      await assertDocFits(rec, page, `C34 ${name}`)
      assertClean(rec, page, `C34 ${name}`, [REFUSED_STATUS])
      await assertFirstTabStopRing(rec, page, name)
      await env.closePages()
    }
    void BUSINESS
  })
}

/** Open a Move to… menu with a REAL mouse click (desktop). */
async function openMenuReal(page, id) { await openMenu(page, id) }
