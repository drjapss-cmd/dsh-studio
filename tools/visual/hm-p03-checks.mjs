/* P03 real-browser checks C29..C34 over the REAL Studio backend (see tools/lib/hm-real-backend.mjs). Registered by hm-shell-check.mjs.

   Style as C01..C28: Recorder assertions with evidence, PASS/FAIL lines with assertion counts, desktop 1440x900 AND phone 390x844. Where the product is wrong the
   assertion stays and fails (screenshot captured); nothing is bent. Fake host shell: no real dsh router / theme / trust fence, host bridges simulated. */
import {
  BUSINESS, HEX40, MARKETING, PROJECT, assertActiveTabFilled, assertClean, assertDocFits, assertFirstTabStopRing, assertNoRoutePill, clickWhere, clipboardFor, expectedCounts, optionsOf, overflowOf, pick, positiveClaims, sameFingerprint, serverFingerprint, sleep,
  smallTargets, typeText, until,
} from './hm-p03-helpers.mjs'
import { registerP03More } from './hm-p03-checks-b.mjs'

const BASE = `projects/${PROJECT}`

export function registerP03(kit) {
  const { check, route } = kit
  const realCheck = (id, title, fn) => check(id, title, fn, { real: true })

  /* ───────────────────────────────────────────── C29 Projects list ───────────────────────────────────────────── */
  realCheck('C29', 'Projects list over the REAL backend: three demo projects with work counts identical to the cards (cancelled apart), filters + Clear, New Project dialog (Create disabled with its reason), no control claims a real effect', async (env, rec) => {
    const state = await env.serverState()
    const ids = [PROJECT, BUSINESS, MARKETING]
    const known = state.config.projects.map(project => project.id)
    rec.eq(ids.every(id => known.includes(id)), true, 'the real /state lists the three demo projects')
    for (const name of ['desktop', 'phone']) {
      const page = await env.open(name, route('projects'))
      await until(page, () => document.querySelector('[data-hm-projects-page="populated"]') !== null, [], 8000, 'populated projects page')
      await sleep(300)
      const dom = await page.evaluate(() => [...document.querySelectorAll('[data-hm-project-row]')].map(row => ({
        id: row.getAttribute('data-hm-project-row'), template: row.querySelector('[data-hm-row-template]')?.getAttribute('data-hm-row-template'), status: row.querySelector('[data-hm-row-status]')?.getAttribute('data-hm-row-status'),
        fixture: row.querySelector('[data-hm-synthetic-chip]') !== null, text: window.__hm.norm(row.textContent),
        counts: Object.fromEntries([...row.querySelectorAll('[data-hm-count]')].map(el => [el.getAttribute('data-hm-count'), Number(el.textContent)])),
        labels: [...row.querySelectorAll('[data-hm-count-box]')].map(el => window.__hm.norm(el.querySelector('dt')?.textContent)),
      })))
      rec.eq([...dom.map(row => row.id)].sort(), [...ids].sort(), `${name}: exactly the three demo projects are listed`)
      rec.ok(dom[0]?.id === PROJECT, `${name}: the pinned project is listed first`, dom.map(row => row.id).join(','))
      for (const row of dom) {
        const want = expectedCounts(state, row.id)
        rec.eq(row.counts, { active: want.active, done: want.done, blocked: want.blocked, cancelled: want.cancelled }, `${name}: ${row.id} work counts equal the cards (active/done/blocked/cancelled computed from the server's ${want.total} cards)`)
        rec.eq(row.labels, ['Active', 'Done', 'Blocked', 'Cancelled'], `${name}: ${row.id} shows four SEPARATE count boxes`)
        rec.ok(row.counts.active + row.counts.done + row.counts.cancelled === want.total, `${name}: ${row.id} active+done+cancelled = every card (a cancelled card is in no other count)`, JSON.stringify(row.counts))
        rec.ok(row.fixture, `${name}: ${row.id} is labelled "synthetic fixture"`)
        rec.ok(/never count as active or done/.test(row.text), `${name}: ${row.id} says cancelled work is kept apart`)
      }
      const runtime = dom.find(row => row.id === PROJECT)
      rec.ok(runtime !== undefined && runtime.counts.active === 13 && runtime.counts.cancelled === 1 && runtime.counts.done === 1 && runtime.counts.blocked === 1, `${name}: ${PROJECT} shows Active 13 / Done 1 / Blocked 1 / Cancelled 1 (the cancelled task-11 is NOT in the 13)`, JSON.stringify(runtime?.counts))
      rec.eq(dom.map(row => [row.id, row.template]).sort((a, b) => a[0].localeCompare(b[0])), [[MARKETING, 'marketing_campaign'], [BUSINESS, 'business_operations'], [PROJECT, 'software_delivery']], `${name}: project types are software / business / marketing`)
      await assertNoRoutePill(rec, page, `${name} Projects`)
      // ---- the DSH host panel control in the header ----
      const hostPanel = await page.evaluate(() => { const el = document.querySelector('[data-hm-host-panel]'); const r = el?.getBoundingClientRect(); return el === null || el === undefined ? null : { state: el.getAttribute('data-hm-host-panel'), pressed: el.getAttribute('aria-pressed'), label: el.getAttribute('aria-label'), text: window.__hm.norm(el.textContent), visible: window.__hm.visible(el), h: Math.round(r.height) } })
      if (name === 'desktop') {
        rec.ok(hostPanel !== null && hostPanel.visible && ['collapsed', 'expanded'].includes(hostPanel.state) && /DSH host panel/.test(hostPanel.label ?? ''), `${name}: the header offers the "Host panel" control (data-hm-host-panel=${hostPanel?.state}, aria-label "${hostPanel?.label}")`, JSON.stringify(hostPanel))
        rec.ok(hostPanel !== null && hostPanel.state === 'collapsed' && hostPanel.pressed === 'false' && hostPanel.label === 'Show DSH host panel', `${name}: in this fake host the shell starts at the left edge, so the panel reads "collapsed" (aria-pressed=false, "Show DSH host panel")`, JSON.stringify(hostPanel))
        const before = await page.evaluate(() => (window.__hostCalls ?? []).filter(call => call[0] === 'layout.toggleSidebar').length)
        await page.click('[data-hm-host-panel]')
        await sleep(300)
        const after = await page.evaluate(() => (window.__hostCalls ?? []).filter(call => call[0] === 'layout.toggleSidebar').length)
        rec.eq(after - before, 1, `${name}: pressing Host panel calls the (simulated) ctx.layout.toggleSidebar exactly once`)
      } else {
        rec.eq(hostPanel, null, `${name}: the Host panel control is absent at phone width (the host sidebar is a drawer there)`)
      }
      await env.shot(page, rec, 'C29', 'populated')

      // ---- filters narrow and Clear restores ----
      const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-hm-project-row]')].map(row => row.getAttribute('data-hm-project-row')))
      const countText = () => page.evaluate(() => ({ text: window.__hm.norm(document.querySelector('[data-hm-result-count]')?.textContent), shown: document.querySelector('[data-hm-result-count]')?.getAttribute('data-hm-result-count') }))
      const clearState = () => page.evaluate(() => { const el = document.querySelector('[data-hm-clear-filters]'); return el === null ? null : { disabled: el.getAttribute('aria-disabled') === 'true' } })
      rec.eq(await clearState(), { disabled: true }, `${name}: Clear filters is disabled while no filter is applied`)
      const typeOptions = await optionsOf(page, '#hm-filter-template')
      rec.ok(typeOptions.some(text => /^Marketing campaign \(1\)/.test(text)) && typeOptions.some(text => /^Software delivery \(1\)/.test(text)), `${name}: Project type filter offers each type with its count`, typeOptions.join(' | '))
      await pick(page, '#hm-filter-template', 'Marketing campaign')
      await sleep(250)
      rec.eq(await rows(), [MARKETING], `${name}: Project type = Marketing campaign narrows the list to the marketing project`)
      rec.eq((await countText()).text, 'Showing 1 of 3 projects', `${name}: the live result count says "Showing 1 of 3 projects"`)
      rec.eq(await clearState(), { disabled: false }, `${name}: Clear filters is enabled once a filter is applied`)
      await env.shot(page, rec, 'C29', 'filtered')
      await page.click('[data-hm-clear-filters]')
      await sleep(250)
      rec.eq((await rows()).length, 3, `${name}: Clear filters restores all three rows`)
      rec.eq((await countText()).text, 'Showing 3 of 3 projects', `${name}: the result count is back to 3 of 3`)
      await pick(page, '#hm-filter-owner', 'Credentialing lead')
      await sleep(250)
      rec.eq(await rows(), [BUSINESS], `${name}: Owner = Credentialing lead narrows to the credentialing project`)
      await page.click('[data-hm-clear-filters]')
      await sleep(200)
      await page.click('#hm-filter-search')
      await typeText(page, 'cred')
      await sleep(300)
      rec.eq(await rows(), [BUSINESS], `${name}: typing "cred" in Search (real keystrokes) narrows to one project`)
      await typeText(page, 'xx')
      await sleep(300)
      const empty = await page.evaluate(() => ({ state: document.querySelector('[data-hm-projects-state]')?.getAttribute('data-hm-projects-state'), rows: document.querySelectorAll('[data-hm-project-row]').length, text: window.__hm.norm(document.querySelector('[data-hm-projects-state="filtered-empty"]')?.textContent) }))
      rec.ok(empty.state === 'filtered-empty' && empty.rows === 0 && /3 projects exist/.test(empty.text), `${name}: a filter that hides everything says so ("3 projects exist"), it is not an empty list`, JSON.stringify(empty))
      await page.click('[data-hm-clear-filters-empty]')
      await sleep(250)
      rec.eq((await rows()).length, 3, `${name}: the filtered-empty state's Clear filters restores all three rows`)

      // ---- New Project dialog ----
      const writesBefore = env.log.realWrites.length
      const fingerprint = await serverFingerprint(env)
      await page.click('[data-hm-new-project]')
      await until(page, () => document.querySelector('[data-hm-newproject]') !== null, [], 3000, 'New project dialog')
      await sleep(250)
      const dialog = await page.evaluate(() => {
        const box = document.querySelector('[data-hm-newproject]')
        const create = document.querySelector('[data-hm-create-project]')
        const reason = document.getElementById(create?.getAttribute('aria-describedby') ?? '')
        const r = box.getBoundingClientRect()
        return { role: box.getAttribute('role'), modal: box.getAttribute('aria-modal'), labelled: document.getElementById(box.getAttribute('aria-labelledby') ?? '')?.textContent, createDisabled: create?.getAttribute('aria-disabled'), createDescribedBy: create?.getAttribute('aria-describedby'), reason: window.__hm.norm(reason?.textContent), reasonVisible: reason !== null && window.__hm.visible(reason), createText: window.__hm.norm(create?.textContent), box: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }, iw: innerWidth, ih: innerHeight, intro: window.__hm.norm(box.querySelector('p')?.textContent), settings: window.__hm.norm(document.querySelector('[data-hm-open-project-settings]')?.textContent) }
      })
      rec.ok(dialog.role === 'dialog' && dialog.modal === 'true' && /Template and Scope review/.test(dialog.labelled ?? ''), `${name}: New project opens a modal dialog "Template and Scope review"`, JSON.stringify(dialog))
      rec.ok(dialog.createDisabled === 'true' && dialog.createText === 'Create project', `${name}: the Create project button is DISABLED (aria-disabled=true)`, JSON.stringify([dialog.createDisabled, dialog.createText]))
      rec.ok(dialog.reasonVisible && /does not create records/.test(dialog.reason) && dialog.createDescribedBy !== null, `${name}: its reason is visible and wired by aria-describedby: "${dialog.reason.slice(0, 90)}…"`, dialog.reason)
      rec.ok(/creates nothing/.test(dialog.intro), `${name}: the dialog states the review is local and "creates nothing"`, dialog.intro)
      rec.ok(/Workspace Settings/.test(dialog.settings), `${name}: the way forward is a link to Workspace Settings, not a fake create`, dialog.settings)
      rec.ok(dialog.box.l >= 0 && dialog.box.r <= dialog.iw && dialog.box.b <= dialog.ih + 1 && dialog.box.t >= 0, `${name}: the dialog fits the ${dialog.iw}x${dialog.ih} viewport`, JSON.stringify(dialog.box))
      await page.click('[data-hm-create-project]')
      await sleep(400)
      rec.ok(await page.evaluate(() => document.querySelector('[data-hm-newproject]') !== null), `${name}: clicking the disabled Create does nothing (dialog still open, no navigation)`)
      const toastText = await page.evaluate(() => window.__hm.norm(document.body.innerText))
      rec.ok(!/(project|fixture) (was |has been )?(created|seeded)|successfully (created|saved|seeded)|saved successfully/i.test(toastText), `${name}: no text claims a project was created`)
      rec.eq(env.log.realWrites.slice(writesBefore).filter(entry => entry.startsWith('POST')), [], `${name}: opening the dialog and clicking Create sent NO POST to the backend`)
      sameFingerprint(rec, await serverFingerprint(env), fingerprint, `${name}: the server state is byte-identical after the dialog interaction`)
      await page.click('[data-hm-template-option="custom"]')
      await sleep(250)
      const custom = await page.evaluate(() => ({ declared: document.querySelector('[data-hm-newproject-declared]') !== null, type: window.__hm.norm(document.querySelector('[data-hm-newproject-type]')?.textContent) }))
      rec.ok(custom.declared && custom.type === 'Custom', `${name}: choosing Custom shows the declare-your-types fieldset (local review only)`, JSON.stringify(custom))
      await page.click('[data-hm-template-option="software_delivery"]')
      await sleep(200)
      rec.eq(await page.evaluate(() => window.__hm.norm(document.querySelector('[data-hm-newproject-hierarchy]')?.textContent)), 'Epic → Story → Task', `${name}: software delivery hierarchy reads Epic → Story → Task`)
      // focus trap: 25 Tab presses never leave the dialog
      let leaked = 0
      for (let i = 0; i < 25; i += 1) { await page.press('Tab'); if (!(await page.evaluate(() => document.querySelector('[data-hm-newproject]')?.contains(document.activeElement)))) leaked += 1 }
      rec.eq(leaked, 0, `${name}: keyboard focus stays trapped inside the open dialog (25 Tab presses)`)
      if (name === 'phone') rec.eq(await smallTargets(page, '[data-hm-create-project],[data-hm-open-project-settings],[data-hm-newproject-cancel],[data-hm-template-option]'), [], `${name}: dialog buttons and template options are >= 44px`)
      await env.shot(page, rec, 'C29', 'new-project-dialog')
      await page.press('Escape')
      await sleep(300)
      const closed = await page.evaluate(() => ({ open: document.querySelector('[data-hm-newproject]') !== null, onOpener: document.activeElement?.hasAttribute('data-hm-new-project') }))
      rec.ok(!closed.open && closed.onOpener === true, `${name}: Escape closes the dialog and returns focus to the New project button`, JSON.stringify(closed))

      // ---- open a project ----
      if (name === 'phone') {
        rec.eq(await smallTargets(page, '[data-hm-new-project],[data-hm-open-project],[data-hm-open-workitems],[data-hm-pin],[data-hm-clear-filters],#hm-filter-app,#hm-filter-template,#hm-filter-status,#hm-filter-owner,#hm-filter-location,#hm-filter-search'), [], `${name}: primary controls (New project, Open, Work items, Pin, Clear filters, filters) are >= 44px`)
        const o = await overflowOf(page)
        rec.ok(o.scrollWidth <= o.innerWidth, `${name}: no horizontal page overflow`, JSON.stringify(o))
      } else {
        const o = await overflowOf(page)
        rec.ok(o.scrollWidth <= o.innerWidth, `${name}: no horizontal page overflow`, JSON.stringify(o))
      }
      await assertFirstTabStopRing(rec, page, name)
      await page.click(`[data-hm-open-project="${PROJECT}"]`)
      await until(page, () => location.hash.includes('/projects/proj-runtime') && document.querySelector('[data-hm-project-frame]') !== null, [], 5000, 'project frame')
      rec.ok(await page.evaluate(() => /projects\/proj-runtime\?view=overview/.test(location.hash)), `${name}: Open project navigates to the project Overview`, await page.evaluate(() => location.hash))
      await assertDocFits(rec, page, `C29 ${name}`)
      assertClean(rec, page, `C29 ${name}`)
      await env.closePages()
    }

    // ---- an EMPTY real backend: Seed-demo is never a working control here ----
    await env.restartBackend({ seed: false })
    for (const name of ['desktop', 'phone']) {
      const page = await env.open(name, route('projects'))
      await until(page, () => document.querySelector('[data-hm-projects-page]') !== null, [], 8000, 'projects page')
      await sleep(400)
      const empty = await page.evaluate(() => ({
        page: document.querySelector('[data-hm-projects-page]')?.getAttribute('data-hm-projects-page'), rows: document.querySelectorAll('[data-hm-project-row]').length,
        seed: (() => { const el = document.querySelector('[data-hm-seed-fixture]'); return el === null ? null : { disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true', reason: window.__hm.norm(document.querySelector('[data-hm-seed-note]')?.textContent), what: window.__hm.norm(document.querySelector('[data-hm-doc-seed]')?.textContent) } })(),
        text: window.__hm.norm(document.querySelector('[data-hm-projects-state="empty"]')?.textContent),
      }))
      rec.ok(empty.page === 'empty' && empty.rows === 0, `${name}: an unseeded real backend shows the TRUE empty state (0 projects), not an error and not a fake list`, JSON.stringify([empty.page, empty.rows]))
      // P03A section 4: the action is REAL (one click = seed, register the documents, link them: the chained admin POSTs; exercised end to end by the document smoke job). Here it is only inspected, never clicked.
      rec.ok(empty.seed !== null && empty.seed.disabled === false && /admin action/i.test(empty.seed.reason) && /seed the synthetic fixture, register the canonical documents, link them/.test(empty.seed.what), `${name}: "Seed demo fixture" is an ENABLED admin action that says what its three steps are`, JSON.stringify(empty.seed))
      const after = await env.serverState()
      rec.eq([after.tasks.length, after.config.projects.length], [0, 0], `${name}: nothing is seeded until the action is used (0 cards, 0 projects)`)
      rec.ok(!/seeded|fixture (was )?created/i.test(await page.evaluate(() => document.querySelector('[data-hm-projects-page]')?.innerText ?? '').then(text => text.replace(/Seed(ing)? (the )?(synthetic )?demo fixture[^.]*\./gi, '').replace(/is seeded by an admin[^.]*\./gi, '').replace(/seed the synthetic fixture[^.]*\./gi, '').replace(/Seeding is an admin action[^]*$/i, ''))), `${name}: nothing on the page claims the fixture was seeded`)
      if (name === 'phone') rec.eq(await smallTargets(page, '[data-hm-seed-fixture],[data-hm-new-project]'), [], `${name}: Seed demo fixture / New project are >= 44px`)
      await env.shot(page, rec, 'C29', 'empty')
      assertClean(rec, page, `C29 empty ${name}`)
      await env.closePages()
    }
  })

  /* ───────────────────────────────────────────── C30 Project tabs ───────────────────────────────────────────── */
  realCheck('C30', 'Project tabs over the REAL backend: six tabs, accessible Work-items tree (cancelled hidden by default, rationale on reveal), business/marketing offer only two tabs, copyable ids and SHAs', async (env, rec) => {
    const state = await env.serverState()
    const task14 = state.tasks.find(task => task.id === 'task-14')
    const task11 = state.tasks.find(task => task.id === 'task-11')
    const sha = task14.v8.head_commit_sha
    rec.ok(HEX40.test(sha), 'the server records a 40-hex head commit for task-14', sha)
    const TAB_LABELS = ['Overview', 'Board', 'Work items', 'Runs & Handoffs', 'Artifacts', 'Decisions']
    const TAB_IDS = ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions']
    for (const name of ['desktop', 'phone']) {
      const page = await env.open(name, route(`${BASE}?view=overview`))
      await until(page, () => document.querySelector('[data-hm-tab="overview"]') !== null, [], 8000, 'overview')
      await sleep(300)
      const tabs = await page.evaluate(() => ({ list: document.querySelector('[role="tablist"][aria-label="Project views"]') !== null, items: [...document.querySelectorAll('[data-hm-project-tab]')].map(tab => ({ id: tab.getAttribute('data-hm-project-tab'), text: window.__hm.norm(tab.textContent), selected: tab.getAttribute('aria-selected'), tabindex: tab.tabIndex, role: tab.getAttribute('role') })) }))
      rec.ok(tabs.list, `${name}: the tabs sit in a role=tablist labelled "Project views"`)
      rec.eq(tabs.items.map(tab => tab.text), TAB_LABELS, `${name}: tab labels in order`)
      rec.eq(tabs.items.map(tab => tab.id), TAB_IDS, `${name}: tab ids in order`)
      rec.ok(tabs.items.every(tab => tab.role === 'tab') && tabs.items.filter(tab => tab.selected === 'true').map(tab => tab.id).join() === 'overview' && tabs.items.filter(tab => tab.tabindex === 0).length === 1, `${name}: role=tab, exactly one aria-selected (overview) and one tab stop (roving tabindex)`, JSON.stringify(tabs.items))
      if (name === 'phone') rec.eq(await smallTargets(page, '[data-hm-project-tab]'), [], `${name}: every project tab is >= 44px`)
      await assertNoRoutePill(rec, page, `${name} project Overview`)
      await assertActiveTabFilled(rec, page, '[role="tablist"][aria-label="Project views"]', name, 'project')
      await assertDocFits(rec, page, `C30 ${name} overview`)

      // ---- Overview ----
      const ov = await page.evaluate(() => ({
        counts: Object.fromEntries([...document.querySelectorAll('[data-hm-overview-counts] [data-hm-count]')].map(el => [el.getAttribute('data-hm-count'), Number(el.textContent)])),
        blocked: window.__hm.norm(document.querySelector('[data-hm-blocked-item="task-15"]')?.textContent), waiting: window.__hm.norm(document.querySelector('[data-hm-waiting-item="task-16"]')?.textContent),
        doneNote: window.__hm.norm(document.querySelector('[data-hm-board-done-note]')?.textContent), links: [...document.querySelectorAll('[data-hm-overview-links] [data-hm-link]')].map(el => el.getAttribute('data-hm-link')),
        synthetic: document.querySelectorAll('[data-hm-tab="overview"] [data-hm-synthetic-chip]').length,
      }))
      const want = expectedCounts(state, PROJECT)
      rec.eq(ov.counts, { active: want.active, done: want.done, blocked: want.blocked, cancelled: want.cancelled }, `${name}: Overview work counts equal the cards`)
      rec.ok(/q-9/.test(ov.blocked) && /Blocked/.test(ov.blocked), `${name}: Overview "Needs a person" lists task-15 blocked by q-9`, ov.blocked.slice(0, 160))
      rec.ok(/waits on/.test(ov.waiting), `${name}: Overview lists task-16 as waiting on a dependency`, ov.waiting)
      rec.ok(/Board Done is not release/.test(ov.doneNote), `${name}: Overview states "Board Done is not release"`, ov.doneNote.slice(0, 120))
      rec.ok(ov.links.includes('board') && ov.links.includes('work-items') && ov.links.includes('inbox'), `${name}: Overview links to Board, Work items and the Inbox`, ov.links.join())
      rec.ok(ov.synthetic > 0, `${name}: fixture-only facts on Overview carry the "synthetic fixture" label`, String(ov.synthetic))
      await env.shot(page, rec, 'C30', 'overview')

      // ---- every tab by a real click ----
      const markers = { overview: '[data-hm-tab="overview"]', board: '[data-hm-board="projection"]', 'work-items': '[data-hm-tree]', runs: '[data-hm-runs]', artifacts: '[data-hm-expected-artifacts]', decisions: '[data-hm-decisions],[data-hm-decisions-empty]' }
      for (const id of TAB_IDS) {
        await page.click(`[data-hm-project-tab="${id}"]`)
        await until(page, (view, marker) => location.hash.includes(`view=${view}`) && document.querySelector(marker) !== null, [id, markers[id]], 6000, `${id} tab content`)
        await sleep(250)
        const now = await page.evaluate(view => ({ selected: [...document.querySelectorAll('[data-hm-project-tab][aria-selected="true"]')].map(el => el.getAttribute('data-hm-project-tab')), panel: view === 'board' ? 'board' : document.querySelector('[role="tabpanel"]')?.getAttribute('data-hm-project-view') }), id)
        rec.ok(now.selected.join() === id && now.panel === id, `${name}: clicking "${id}" selects it, renders its panel and puts view=${id} in the address`, JSON.stringify(now))
        if (id !== 'board') await env.shot(page, rec, 'C30', id)
      }
      // keyboard: Arrow keys on the focused tab
      await page.click('[data-hm-project-tab="overview"]')
      await sleep(300)
      await page.focus('[data-hm-project-tab="overview"]')
      await page.press('ArrowRight')
      await sleep(400)
      rec.ok(await page.evaluate(() => /view=board/.test(location.hash)), `${name}: ArrowRight on the Overview tab moves to Board`)
      await page.focus('[data-hm-project-tab="board"]').catch(() => {})
      await page.press('ArrowLeft')
      await sleep(400)
      rec.ok(await page.evaluate(() => /view=overview/.test(location.hash)), `${name}: ArrowLeft returns to Overview`)

      // ---- Runs & Handoffs: copyable SHAs ----
      await page.click('[data-hm-project-tab="runs"]')
      await until(page, () => document.querySelector('[data-hm-recorded-card="task-14"]') !== null, [], 5000, 'runs recorded card')
      const clip = await clipboardFor(page, env.base)
      const runs = await page.evaluate(() => {
        const row = document.querySelector('[data-hm-recorded-card="task-14"]')
        const copies = [...row.querySelectorAll('[data-hm-copy-id]')].map(el => ({ full: el.getAttribute('data-hm-copy-id'), shown: window.__hm.norm(el.querySelector('code')?.textContent), title: el.querySelector('code')?.getAttribute('title'), aria: el.querySelector('[data-hm-copy]')?.getAttribute('aria-label'), w: el.querySelector('[data-hm-copy]')?.getBoundingClientRect().width, h: el.querySelector('[data-hm-copy]')?.getBoundingClientRect().height }))
        return { copies, runs: [...document.querySelectorAll('[data-hm-run]')].map(el => el.getAttribute('data-hm-run')), review: window.__hm.norm(document.querySelector('[data-hm-review]')?.textContent), synthetic: document.querySelectorAll('[data-hm-run] [data-hm-synthetic-chip]').length }
      })
      const headCopy = runs.copies.find(copy => copy.full === sha)
      rec.ok(headCopy !== undefined && HEX40.test(headCopy.full), `${name}: Runs & Handoffs shows task-14's head commit with the FULL 40-hex value on the copy control`, JSON.stringify(headCopy))
      rec.ok(headCopy !== undefined && headCopy.shown.length < 40 && headCopy.title === sha && (headCopy.aria ?? '').includes(sha), `${name}: the visible text is abbreviated ("${headCopy?.shown}") but the title and the Copy button's aria-label carry the full SHA`, JSON.stringify(headCopy))
      rec.ok(runs.copies.some(copy => copy.full === 'run-1042'), `${name}: run id run-1042 is copyable`, runs.copies.map(copy => copy.full).join())
      rec.ok(runs.runs.length > 0 && runs.synthetic >= runs.runs.length && /OUTSTANDING/.test(runs.review ?? ''), `${name}: run narratives are labelled synthetic and the review is shown as OUTSTANDING`, JSON.stringify([runs.runs, runs.synthetic, (runs.review ?? '').slice(0, 80)]))
      await clip.clear()
      const copySel = `[data-hm-recorded-card="task-14"] [data-hm-copy-id="${sha}"] [data-hm-copy]`
      await page.click(copySel)
      await sleep(400)
      const read = await clip.read()
      rec.ok(read.ok && read.text === sha, `${name}: pressing Copy puts the FULL 40-hex SHA on the real clipboard`, JSON.stringify(read))
      rec.ok(await page.evaluate(() => /Copied/.test(document.querySelector('[data-hm-recorded-card="task-14"] [data-hm-copy-id] [role="status"]')?.textContent ?? '') || [...document.querySelectorAll('[data-hm-recorded-card="task-14"] [data-hm-copy]')].some(btn => /Copied/.test(btn.textContent))), `${name}: Copy confirms with "Copied" (button label / status region)`)
      if (name === 'phone') rec.note(`phone: Copy buttons are ${Math.round(headCopy?.w ?? 0)}x${Math.round(headCopy?.h ?? 0)} px: a secondary control below the 44px primary-target rule (not asserted)`)
      await env.shot(page, rec, 'C30', 'runs-copy')

      // ---- Work items: accessible tree ----
      await page.click('[data-hm-project-tab="work-items"]')
      await until(page, () => document.querySelector('[role="tree"]') !== null, [], 5000, 'tree')
      await sleep(300)
      const tree = await page.evaluate(() => {
        const t = document.querySelector('[role="tree"]')
        const rows = [...t.querySelectorAll('[role="treeitem"]')]
        return { label: t.getAttribute('aria-label'), n: rows.length, ids: rows.map(r => r.getAttribute('data-hm-tree-row')), levels: Object.fromEntries(rows.map(r => [r.getAttribute('data-hm-tree-row'), Number(r.getAttribute('aria-level'))])), complete: rows.every(r => r.getAttribute('aria-level') !== null && r.getAttribute('aria-setsize') !== null && r.getAttribute('aria-posinset') !== null), tabstops: rows.filter(r => r.tabIndex === 0).length, expanded: Object.fromEntries(rows.filter(r => r.hasAttribute('aria-expanded')).map(r => [r.getAttribute('data-hm-tree-row'), r.getAttribute('aria-expanded')])), nonParentsHaveExpanded: rows.some(r => r.getAttribute('data-hm-tree-row') === 'task-14' && r.hasAttribute('aria-expanded')), cancelledHiddenNote: window.__hm.norm(document.querySelector('[data-hm-cancelled-hidden]')?.textContent), toggle: { text: window.__hm.norm(document.querySelector('[data-hm-toggle-cancelled]')?.textContent), pressed: document.querySelector('[data-hm-toggle-cancelled]')?.getAttribute('aria-pressed') }, hasCancelledRow: document.querySelector('[data-hm-tree-row="task-11"]') !== null, help: window.__hm.norm(document.querySelector('[data-hm-tree-help]')?.textContent) }
      })
      rec.ok(tree.label === 'Work items of HeyMogul Agent Runtime', `${name}: the tree is labelled "Work items of HeyMogul Agent Runtime"`, tree.label)
      rec.eq(tree.n, 14, `${name}: 14 treeitems by default (the 14 live cards; the cancelled one is hidden)`)
      rec.ok(tree.complete, `${name}: every treeitem has aria-level, aria-setsize and aria-posinset`)
      rec.ok(tree.levels['epic-slice-1'] === 1 && tree.levels['story-typed-handoffs'] === 2 && tree.levels['task-14'] === 3, `${name}: aria-level follows the hierarchy (epic 1, story 2, task 3)`, JSON.stringify([tree.levels['epic-slice-1'], tree.levels['story-typed-handoffs'], tree.levels['task-14']]))
      rec.ok(tree.expanded['epic-slice-1'] === 'true' && tree.expanded['story-typed-handoffs'] === 'true' && !tree.nonParentsHaveExpanded, `${name}: only parents carry aria-expanded (initially expanded)`, JSON.stringify(tree.expanded))
      rec.eq(tree.tabstops, 1, `${name}: roving tabindex: exactly one treeitem is a tab stop`)
      rec.ok(!tree.hasCancelledRow && tree.toggle.pressed === 'false' && /^Show cancelled \(1\)$/.test(tree.toggle.text) && /1 cancelled work item is hidden/.test(tree.cancelledHiddenNote), `${name}: cancelled work is HIDDEN by default and the page says so ("${tree.cancelledHiddenNote}")`, JSON.stringify(tree.toggle))
      await env.shot(page, rec, 'C30', 'work-items')
      // arrow-key behaviour
      const active = () => page.evaluate(() => ({ id: document.activeElement?.getAttribute('data-hm-tree-row'), rows: document.querySelectorAll('[role="treeitem"]').length, exp: document.querySelector('[data-hm-tree-row="epic-slice-1"]')?.getAttribute('aria-expanded'), tab: [...document.querySelectorAll('[role="treeitem"]')].filter(r => r.tabIndex === 0).map(r => r.getAttribute('data-hm-tree-row')) }))
      await page.focus('[data-hm-tree-row="epic-slice-1"]')
      await page.press('ArrowLeft'); await sleep(250)
      const collapsed = await active()
      rec.ok(collapsed.exp === 'false' && collapsed.rows === 9, `${name}: ArrowLeft on an open parent COLLAPSES it (aria-expanded=false, 14 → ${collapsed.rows} rows)`, JSON.stringify(collapsed))
      await page.press('ArrowRight'); await sleep(250)
      const expanded = await active()
      rec.ok(expanded.exp === 'true' && expanded.rows === 14, `${name}: ArrowRight on a collapsed parent EXPANDS it (back to 14 rows)`, JSON.stringify(expanded))
      await page.press('ArrowRight'); await sleep(250)
      rec.eq((await active()).id, 'story-typed-handoffs', `${name}: ArrowRight on an open parent moves focus to its first child`)
      await page.press('ArrowDown'); await sleep(200)
      rec.eq((await active()).id, 'task-12', `${name}: ArrowDown moves to the next visible row`)
      await page.press('ArrowLeft'); await sleep(200)
      rec.eq((await active()).id, 'story-typed-handoffs', `${name}: ArrowLeft on a leaf moves focus to its parent`)
      await page.press('End'); await sleep(200)
      const end = await active()
      rec.ok(end.id === 'epic-slice-9' && end.tab.join() === 'epic-slice-9', `${name}: End goes to the last row and the single tab stop follows it (roving)`, JSON.stringify(end))
      await page.press('Home'); await sleep(200)
      rec.eq((await active()).id, 'epic-slice-1', `${name}: Home goes to the first row`)
      // reveal cancelled
      const countsBefore = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-hm-workitems-header] [data-hm-count]')].map(el => [el.getAttribute('data-hm-count'), Number(el.textContent)])))
      await page.click('[data-hm-toggle-cancelled]')
      await sleep(400)
      const shown = await page.evaluate(() => { const r = document.querySelector('[data-hm-tree-row="task-11"]'); return { n: document.querySelectorAll('[role="treeitem"]').length, cancelled: r?.getAttribute('data-hm-cancelled'), chip: window.__hm.norm(r?.querySelector('[data-hm-column-chip]')?.textContent), rationale: window.__hm.norm(document.querySelector('[data-hm-rationale="task-11"]')?.textContent), pressed: document.querySelector('[data-hm-toggle-cancelled]')?.getAttribute('aria-pressed'), toggle: window.__hm.norm(document.querySelector('[data-hm-toggle-cancelled]')?.textContent), counts: Object.fromEntries([...document.querySelectorAll('[data-hm-workitems-header] [data-hm-count]')].map(el => [el.getAttribute('data-hm-count'), Number(el.textContent)])) } })
      rec.ok(shown.n === 15 && shown.cancelled === 'true' && shown.pressed === 'true' && shown.toggle === 'Hide cancelled (1)', `${name}: Show cancelled reveals task-11 (15 rows, aria-pressed=true, button now "Hide cancelled (1)")`, JSON.stringify([shown.n, shown.cancelled, shown.pressed, shown.toggle]))
      rec.ok(shown.chip === 'Cancelled (not Done)' && shown.rationale.includes(task11.v8.cancelled.reason.slice(0, 60)) && /Rationale/.test(shown.rationale), `${name}: the cancelled row says "Cancelled (not Done)" and shows its recorded RATIONALE`, shown.rationale)
      rec.eq(shown.counts, countsBefore, `${name}: revealing cancelled does not change the Active/Done/Blocked/Cancelled counts`)
      await env.shot(page, rec, 'C30', 'work-items-cancelled')
      await page.click('[data-hm-toggle-cancelled]')
      await sleep(300)
      rec.eq((await active()).rows, 14, `${name}: Hide cancelled returns to 14 rows`)
      const copyTree = await page.evaluate(() => { const el = document.querySelector('[data-hm-tree-row="task-14"] [data-hm-copy-id]'); return { full: el?.getAttribute('data-hm-copy-id'), aria: el?.querySelector('[data-hm-copy]')?.getAttribute('aria-label') } })
      rec.ok(copyTree.full === 'task-14' && /task-14/.test(copyTree.aria ?? ''), `${name}: card ids in the tree are copyable (aria-label "${copyTree.aria}")`)
      if (name === 'phone') rec.eq(await smallTargets(page, '[data-hm-tree-toggle],[data-hm-open-work-item],[data-hm-toggle-cancelled],[data-hm-expand-all],[data-hm-collapse-all]'), [], `${name}: tree toggles, open buttons and the cancelled toggle are >= 44px`)
      const o = await overflowOf(page)
      rec.ok(o.scrollWidth <= o.innerWidth, `${name}: no horizontal page overflow on the tabs`, JSON.stringify(o))
      await assertFirstTabStopRing(rec, page, name)
      await assertDocFits(rec, page, `C30 ${name} work items`)
      assertClean(rec, page, `C30 ${name}`)
      await env.closePages()

      // ---- business / marketing projects: two tabs only ----
      for (const [pid, label, rootKind] of [[BUSINESS, 'business operations', 'workstream'], [MARKETING, 'marketing campaign', 'phase']]) {
        const p2 = await env.open(name, route(`projects/${pid}?view=overview`))
        await until(p2, () => document.querySelector('[data-hm-tab="overview"]') !== null, [], 8000, 'overview')
        await sleep(300)
        const own = await p2.evaluate(() => ({ tabs: [...document.querySelectorAll('[data-hm-project-tab]')].map(t => t.getAttribute('data-hm-project-tab')), counts: Object.fromEntries([...document.querySelectorAll('[data-hm-overview-counts] [data-hm-count]')].map(el => [el.getAttribute('data-hm-count'), Number(el.textContent)])) }))
        rec.eq(own.tabs, ['overview', 'work-items'], `${name}: the ${label} project offers ONLY Overview and Work items`)
        const w2 = expectedCounts(state, pid)
        rec.eq(own.counts, { active: w2.active, done: w2.done, blocked: w2.blocked, cancelled: w2.cancelled }, `${name}: the ${label} Overview counts equal its cards`)
        for (const bad of ['board', 'runs', 'decisions']) {
          await env.go(p2, route(`projects/${pid}?view=${bad}`), { settleMs: 500 })
          const fall = await p2.evaluate(() => ({ selected: [...document.querySelectorAll('[data-hm-project-tab][aria-selected="true"]')].map(t => t.getAttribute('data-hm-project-tab')), notice: window.__hm.norm(document.querySelector('[data-hm-project-view-notice]')?.textContent), board: document.querySelector('[data-board]') !== null }))
          rec.ok(fall.selected.join() === 'overview' && /is not part of the/.test(fall.notice) && !fall.board, `${name}: a deep link to ${bad} on the ${label} project falls back to Overview and says why`, JSON.stringify(fall))
        }
        await p2.click('[data-hm-project-tab="work-items"]')
        await until(p2, () => document.querySelector('[role="tree"]') !== null, [], 5000, 'tree')
        const t2 = await p2.evaluate(() => ({ n: document.querySelectorAll('[role="treeitem"]').length, kinds: [...new Set([...document.querySelectorAll('[role="treeitem"]')].map(r => r.getAttribute('data-hm-kind-chip') ?? r.querySelector('[data-hm-kind-chip]')?.textContent))] }))
        rec.ok(t2.n === w2.total, `${name}: the ${label} tree lists all ${w2.total} cards as treeitems`, JSON.stringify(t2))
        if (pid === BUSINESS) await env.shot(p2, rec, 'C30', 'business-work-items')
        assertClean(rec, p2, `C30 ${label} ${name}`)
        await env.closePages()
      }
    }
  })

  registerP03More(kit, realCheck)
}
