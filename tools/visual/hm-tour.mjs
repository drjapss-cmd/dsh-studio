/* Guided screenshot tour of the HeyMogul parity build (P03) for a stakeholder. `node tools/visual/hm-shell-check.mjs --tour [--tour-out DIR]`.

   It drives the REAL built bundle in a REAL Chrome over the REAL Studio backend (temp store, synthetic demo fixture, nothing external). Every scene only READS
   (a Move to… menu is opened, never chosen), so one backend serves the whole tour and every screenshot shows the same data.
   Output: NN-slug-<theme>-<viewport>.png, README.md (the story) and index.html (the same story with the images inline). */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { assertClean, pick, sleep, until } from './hm-p03-helpers.mjs'
import { VISUAL_REVIEW } from './hm-tour-review.mjs'

export const DEFAULT_TOUR_DIR = '/Users/mogulos/dev/heymogul-parity-tour-20261213'
const BASE = 'projects/proj-runtime'

const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Things the harness found that a stakeholder should know before reading the screenshots as "finished". Updated from the last full run of C29..C34. */
export const KNOWN_ISSUES = [
  'The project frame shows a "Preview state (development only)" selector on every project tab, and the Overview adds an amber "Preview state" banner. It only changes local fixture state (the server is never touched) but it is visible in these screenshots.',
  'The desktop header has a "Host panel" button (hidden on a phone). In the real DSH host it collapses / expands DSH\'s own left sidebar so only one full navigation is on screen. Here the host is simulated: the button only calls a stand-in toggle, so it changes nothing you can see, and it reads "collapsed" because the shell starts at the left edge.',
  'Several facts come from a labelled synthetic fixture rather than from DSH (run-1042 narrative, the QA verdict, the Needs You items). They carry a "synthetic fixture" label on screen.',
  'Evidence rows for CI / E2E, TEST deployment, security and the Human Gate are "not recorded" on purpose: nothing was run, nothing is approved, merged, deployed or released.',
  'Some images are "long screenshots": the page height was extended (same width, same pixel density) so the whole thing a caption talks about is in frame. They are not what a 900px-high window shows without scrolling.',
]

/** Scene table: what is shown, in which viewports/themes, and the sentences Andrew reads. `run(page, name)` leaves the page in the state to photograph. */
const openBoard = async (env, name, route, theme) => {
  const page = await env.open(name, route(`${BASE}?view=board`), { theme })
  await until(page, () => document.querySelector('[data-hm-board="projection"]') !== null && document.querySelectorAll('[data-hm-card]').length > 0, [], 9000, 'the Board with cards')
  await sleep(600)
  return page
}
const openRoute = async (env, name, route, path, theme, marker) => {
  const page = await env.open(name, route(path), { theme })
  await until(page, sel => document.querySelector(sel) !== null, [marker], 9000, marker)
  await sleep(600)
  return page
}
const scrollTo = (page, selector, block = 'start') => page.evaluate((sel, where) => { document.querySelector(sel)?.scrollIntoView({ block: where }) }, selector, block).then(() => sleep(350))
const openCard = async (page, id, cancelled = false) => {
  await page.click(cancelled ? `[data-kanban-card="${id}"]` : `[data-hm-card="${id}"] [data-kanban-card]`)
  await until(page, cardId => document.querySelector(`[data-hm-card-detail="${cardId}"]`) !== null, [id], 8000, `card detail of ${id}`)
  await sleep(600)
}
const setSection = async (page, section, wantOpen) => {
  const isOpen = await page.evaluate(id => document.querySelector(`[data-hm-detail-section="${id}"]`)?.open === true, section)
  if (isOpen !== wantOpen) { await page.click(`[data-hm-detail-summary="${section}"]`); await sleep(250) }
}
const phoneTab = async (page, name, id) => { if (name === 'phone') { await page.tap(`[data-hm-column-tab="${id}"]`); await sleep(400) } }

/** Compose the shot so a caption's claim is IN FRAME: optionally align `first` at the top of its scroll area, then grow the page height (a "long screenshot", same width and pixel density) until the bottom of `last` is visible above the phone's bottom bar. */
async function frame(page, { first = null, last, cap = 2600, margin = 8 }) {
  const place = () => page.evaluate(({ firstSel, lastSel, gap }) => {
    const target = document.querySelector(lastSel)
    for (let node = target?.parentElement; node; node = node.parentElement) if (node.scrollTop > 0) node.scrollTop = 0
    if (firstSel) {
      const head = document.querySelector(firstSel)
      for (let node = head?.parentElement; node; node = node.parentElement) {
        const cs = getComputedStyle(node)
        if (/(auto|scroll)/.test(cs.overflowY) && node.scrollHeight > node.clientHeight) { node.scrollTop += head.getBoundingClientRect().top - node.getBoundingClientRect().top - gap; break }
      }
    }
    const nav = document.querySelector('[data-hm-mobile-nav]')
    const limit = Math.min(innerHeight, nav !== null && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().top : innerHeight)
    return Math.round(document.querySelector(lastSel).getBoundingClientRect().bottom + 16 - limit) || 0 // (-0 does not survive CDP serialisation)
  }, { firstSel: first, lastSel: last, gap: margin })
  for (let pass = 0; pass < 4; pass += 1) {
    const over = await place()
    if (over <= 0) break
    const height = Math.round(Math.min(cap, page.viewport.height + over))
    if (!Number.isFinite(height)) throw new Error(`frame: bad height ${height} (over=${over}, viewport=${JSON.stringify(page.viewport)})`)
    if (height <= page.viewport.height) break
    await page.setViewport({ ...page.viewport, height })
    await sleep(500)
  }
  await place()
  await sleep(350)
}
/** Show the whole tab strip's right end (the Cancelled tab) of the phone column tabs. */
const scrollTabsToEnd = page => page.evaluate(() => { const list = document.querySelector('[role="tablist"][aria-label="Board columns"]'); list.scrollLeft = list.scrollWidth }).then(() => sleep(300))
const closeSections = async (page, ids) => { for (const section of ids) await setSection(page, section, false) }

export const SCENES = [
  {
    slug: 'projects-list', title: 'Projects: three demo projects, counted from the real cards', dark: true,
    story: 'Andrew lands on Projects. Three synthetic projects (software, credentialing, marketing), each with Active / Done / Blocked / Cancelled counts computed from the same cards the Board shows. Notice that Cancelled is its own box: the runtime project has 13 active items and 1 cancelled one, never 14.',
    notes: { phone: 'The long-screenshot is scrolled past the six filters so the three projects and their counts are in frame.' },
    run: async (env, name, route, theme) => {
      const page = await openRoute(env, name, route, 'projects', theme, '[data-hm-projects-page="populated"]')
      await frame(page, { first: name === 'phone' ? '[data-hm-project-row]' : null, last: '[data-hm-project-row="proj-community-education"] [data-hm-work-counts]', cap: 2800 })
      return page
    },
  },
  {
    slug: 'project-overview', title: 'One project: Overview', dark: false,
    story: 'Open HeyMogul Agent Runtime. The tabs are Overview, Board, Work items, Runs & Handoffs, Artifacts and Decisions. Overview shows who needs to act: task-15 is blocked by question q-9, task-16 is waiting on task-14. Board Done is explicitly "not release".',
    notes: { phone: 'Scrolled to the "Needs a person" part of the Overview; the project header, tabs and work counts are above it (the desktop shot shows the whole page).' },
    run: async (env, name, route, theme) => {
      const page = await openRoute(env, name, route, `${BASE}?view=overview`, theme, '[data-hm-tab="overview"]')
      await frame(page, { first: name === 'phone' ? '[data-hm-needs-person]' : null, last: '[data-hm-overview-links]', cap: 2800 })
      return page
    },
  },
  {
    slug: 'work-items-tree', title: 'Work items: an accessible tree, cancelled revealed', dark: false,
    story: 'The Work items tab is a keyboard-navigable tree (Epic, Story, Task). Cancelled work is hidden by default; here "Show cancelled" has been pressed (the button now reads "Hide cancelled (1)"), so task-11 appears greyed, marked "Cancelled (not Done)", with the reason it was cancelled. The counts at the top did not change.',
    run: async (env, name, route, theme) => {
      const page = await openRoute(env, name, route, `${BASE}?view=work-items`, theme, '[role="tree"]')
      await page.click('[data-hm-toggle-cancelled]')
      await until(page, () => document.querySelector('[data-hm-tree-row="task-11"]') !== null, [], 4000, 'the cancelled row')
      await frame(page, { first: '[data-hm-workitems-header]', last: '[data-hm-tree-row="task-12"]', cap: 2400 })
      return page
    },
  },
  {
    slug: 'runs-and-handoffs', title: 'Runs & Handoffs: exact commits, copyable', dark: false,
    story: 'Runs & Handoffs separates the labelled synthetic narrative (run-1042, "independent review: OUTSTANDING") from what DSH really recorded on the cards. The 40-character head commit of task-14 is shortened on screen but the Copy button copies the whole value.',
    notes: { phone: 'The long-screenshot starts at run-1042 and runs down to the commit recorded on task-14.' },
    run: async (env, name, route, theme) => {
      const page = await openRoute(env, name, route, `${BASE}?view=runs`, theme, '[data-hm-recorded-card="task-14"]')
      await frame(page, { first: name === 'phone' ? '[data-hm-run="run-1042"]' : '[data-hm-runs-header]', last: '[data-hm-recorded-card="task-14"]', cap: 3400 })
      return page
    },
  },
  {
    slug: 'board-six-columns', title: 'The unified Board: six columns', dark: true,
    story: 'Backlog, Ready, In progress, In review, Blocked, Done. task-14 is In review, task-15 is Blocked, task-16 is Ready, task-12 is Done ("Done is not release"). The cancelled task-11 is in no column. Cards say what they wait on in words ("Waiting for task-14", "Done (not released)"), not just colour.',
    notes: { phone: 'On a phone one column is shown at a time; this is the Ready column with task-16 and its text status "Waiting for task-14".' },
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      if (name === 'phone') { await phoneTab(page, name, 'ready'); await frame(page, { first: '[role="tablist"][aria-label="Board columns"]', last: '[data-hm-move="task-16"]' }) }
      return page
    },
  },
  {
    slug: 'move-menu-refusal', title: 'Move to…: the menu says no before you click', dark: true,
    story: 'task-16 cannot start: its "In progress" row says "Not available: Blocked by 1 card(s) that are not Done: task-14". "Done" is refused with the release explanation. Refused rows are shown, explained, and do nothing when pressed; the row you can use says what it will do ("Moves it to Pending Clarification.") and Blocked asks for a reason first.',
    notes: { desktop: 'Long screenshot: the whole Ready column (heading, task-16 and its status) and the menu are in frame.', phone: 'Long screenshot from the column tabs down to the end of the menu, so the card, the refusals and the Done explanation are in frame.' },
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'ready')
      await page.click('[data-hm-move="task-16"]')
      await until(page, () => document.querySelectorAll('[data-hm-move-menu="task-16"] [data-hm-move-option]').length === 6, [], 6000, 'the menu')
      await sleep(300)
      await frame(page, { first: name === 'phone' ? '[role="tablist"][aria-label="Board columns"]' : null, last: '[data-hm-move-menu="task-16"]', cap: 2400 })
      return page
    },
  },
  {
    slug: 'board-cancelled-lane', title: 'Show cancelled: its own lane, not Done', dark: false,
    story: 'Pressing "Show cancelled" lists task-11 in a separate lane: "Cancelled - not Done", the reason it was cancelled, and a note that its evidence and history are kept. It has no Move to… control, and the toolbar and the Active / Done counts did not change ("14 cards + 1 cancelled (shown, not counted)").',
    notes: { desktop: 'Long screenshot so the toolbar, the counts, the columns and the lane are all in frame.' },
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      if (name === 'phone') { await page.tap('[data-hm-column-tab="cancelled"]'); await sleep(300) }
      await page.click('[data-board-show-cancelled]')
      await until(page, () => document.querySelector('[data-hm-cancelled-card="task-11"]') !== null, [], 5000, 'the lane')
      await frame(page, { last: '[data-hm-cancelled-card="task-11"]', cap: 1900 })
      return page
    },
  },
  {
    slug: 'board-phone-column-tabs', title: 'The Board on a phone: one column at a time', dark: false, only: ['phone'],
    story: 'Below 640px the Board becomes a row of column tabs with the count in each, including a Cancelled tab at the end of the row (the strip scrolls sideways: the shot shows its right end). Only the chosen column\'s cards exist on the page, each with its status text and a full-size Move to… button. The filters are folded behind one "Filters" button so the tabs and the first card are on the first screen.',
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'done')
      await scrollTabsToEnd(page)
      await frame(page, { first: '[role="tablist"][aria-label="Board columns"]', last: '[data-hm-move="task-12"]' })
      return page
    },
  },
  {
    slug: 'card-task-14-header', title: 'Card detail: task-14, what is next', dark: false,
    story: 'Clicking a card opens "Card detail" (the drawer\'s first pane) as a compact header plus seven collapsible sections: Summary, Brief, Relations, Context, Execution, Evidence, Advanced. The header says in one line what happens next for task-14: independent review is outstanding and, with no provider receipt, a real review would be refused (memory_unverified).',
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'in_review')
      await openCard(page, 'task-14')
      await closeSections(page, ['summary', 'relations', 'evidence'])
      await frame(page, { last: '[data-hm-detail-section="advanced"]', cap: 1800 })
      return page
    },
  },
  {
    slug: 'card-task-14-evidence', title: 'Card detail: task-14 and its evidence', dark: true,
    story: 'The Evidence section lists the exact 40-hex head commit (shown in full, with a Copy button), the passed definition of done and the QA verdict bound to its hash. Independent review is "outstanding"; security, CI / E2E, TEST deployment and the Human Gate are "not recorded". Nothing on this card claims approved, merged, deployed or released.',
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'in_review')
      await openCard(page, 'task-14')
      await closeSections(page, ['summary', 'relations'])
      await setSection(page, 'evidence', true)
      await frame(page, { first: '[data-hm-detail-section="evidence"]', last: '[data-hm-needs-you]', cap: 3200, margin: 56 })
      return page
    },
  },
  {
    slug: 'card-task-15-blocked', title: 'Card detail: task-15, blocked by q-9', dark: true,
    story: 'task-15 is blocked by question q-9 and waits for a human decision, not for a model. The card says so in its header (the blocker line under the title) and, in Evidence, carries a "Needs You" item with a link straight to that decision in the Inbox.',
    notes: { phone: 'Header and blocker line only; the Needs You link is in the next image.' },
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'blocked')
      await openCard(page, 'task-15')
      await closeSections(page, ['summary', 'relations'])
      await setSection(page, 'evidence', name !== 'phone')
      await frame(page, { last: name === 'phone' ? '[data-hm-detail-section="advanced"]' : '[data-hm-needs-you]', cap: 3000 })
      return page
    },
  },
  {
    slug: 'card-task-15-needs-you', title: 'Card detail: task-15, the Needs You link', dark: false, only: ['phone'],
    story: 'The same card further down: the Evidence rows are all "not recorded" (nothing has run for this card) and the "Needs You" item q-9 links to the Inbox.',
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await phoneTab(page, name, 'blocked')
      await openCard(page, 'task-15')
      await closeSections(page, ['summary', 'relations'])
      await setSection(page, 'evidence', true)
      await frame(page, { first: '[data-hm-detail-section="evidence"]', last: '[data-hm-needs-you]', cap: 3200, margin: 56 })
      return page
    },
  },
  {
    slug: 'card-task-11-cancelled', title: 'Card detail: task-11, cancelled', dark: true,
    story: 'A cancelled card keeps its record but cannot be edited: the banner says who cancelled it, when and why ("Cancelled, not done"), and every edit control and action is disabled with an explanation (the Save buttons are greyed).',
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      if (name === 'phone') { await page.tap('[data-hm-column-tab="cancelled"]'); await sleep(300) }
      await page.click('[data-board-show-cancelled]')
      await until(page, () => document.querySelector('[data-hm-cancelled-card="task-11"]') !== null, [], 5000, 'the lane')
      await openCard(page, 'task-11', true)
      await setSection(page, 'summary', true)
      await frame(page, { last: '[data-hm-save="owner"]', cap: 2600 })
      return page
    },
  },
  {
    slug: 'new-project-dialog', title: 'New project: the Create button says why it is disabled', dark: false,
    story: 'The New project dialog is a review of project types and their hierarchy. "Create project" is disabled and the reason is written right under it: this prototype does not create records here. Nothing on this screen pretends to create anything.',
    notes: { phone: 'Long screenshot so the whole dialog, heading included, is in frame.' },
    run: async (env, name, route, theme) => {
      const page = await openRoute(env, name, route, 'projects', theme, '[data-hm-projects-page="populated"]')
      await page.click('[data-hm-new-project]')
      await until(page, () => document.querySelector('[data-hm-newproject]') !== null, [], 4000, 'the dialog')
      await sleep(400)
      const need = await page.evaluate(() => document.querySelector('[data-hm-newproject]').scrollHeight + 48)
      if (need > page.viewport.height) { await page.setViewport({ ...page.viewport, height: Math.min(1700, need) }); await sleep(500) }
      return page
    },
  },
  {
    slug: 'board-table-view', title: 'The Table view: the same cards, one row each', dark: false,
    story: 'Kanban and Table are two views of the same filtered cards: on a desktop every card of the runtime project is a row (code, parent, work type, title, lane, stage, job, configured model, revisions, evidence); on a phone the table becomes a list of cards, one per row, with the rest folded under "More". Clicking a card in either presentation opens its Card detail.',
    notes: { phone: 'Long screenshot: the first three cards of the list.' },
    run: async (env, name, route, theme) => {
      const page = await openBoard(env, name, route, theme)
      await page.click('[data-board-view="table"]')
      await until(page, () => document.querySelector('[data-board-table]') !== null, [], 5000, 'the table')
      await sleep(500)
      if (name === 'phone') await frame(page, { last: '[data-board-table-card="epic-slice-7"]', cap: 2600 })
      return page
    },
  },
]

const VIEWPORT_LABEL = { desktop: 'desktop, 1440 wide', phone: 'phone, 390 wide' }

/** The tour job: shoot every scene, then write README.md and index.html. */
export async function tourJob(env, rec, kit, { out } = {}) {
  const dir = resolve(out ?? DEFAULT_TOUR_DIR)
  await mkdir(dir, { recursive: true })
  // only this tour's own files are replaced
  for (const entry of await readdir(dir)) if (/^\d\d-.*\.png$|^(README\.md|index\.html|tour-manifest\.json)$/.test(entry)) await rm(join(dir, entry), { force: true })
  const manifest = []
  let number = 0
  for (const scene of SCENES) {
    number += 1
    const prefix = String(number).padStart(2, '0')
    const files = []
    const combos = [['light', 'desktop'], ['light', 'phone'], ...(scene.dark ? [['dark', 'desktop']] : [])].filter(([, viewport]) => scene.only === undefined || scene.only.includes(viewport))
    for (const [theme, viewport] of combos) {
      const page = await scene.run(env, viewport, kit.route, theme)
      await page.evaluate(() => document.activeElement?.blur?.())
      await sleep(250)
      const file = join(dir, `${prefix}-${scene.slug}-${theme}-${viewport}.png`)
      await page.screenshot(file)
      files.push({ file: file.split('/').pop(), theme, viewport })
      const state = await page.evaluate(() => ({ theme: document.querySelector('[data-dsh-studio]')?.getAttribute('data-theme') ?? null, overflow: document.documentElement.scrollWidth > innerWidth }))
      rec.ok(existsSync(file) && statSync(file).size > 8000, `${prefix} ${scene.slug} ${theme}/${viewport}: screenshot written (${existsSync(file) ? statSync(file).size : 0} bytes)`)
      rec.ok(theme === 'light' ? state.theme !== 'dark' : state.theme === 'dark', `${prefix} ${scene.slug} ${viewport}: the ${theme} theme is really applied (data-theme=${state.theme})`)
      rec.ok(!state.overflow, `${prefix} ${scene.slug} ${theme}/${viewport}: no horizontal page overflow`)
      assertClean(rec, page, `tour ${prefix} ${scene.slug} ${theme}/${viewport}`)
      await env.closePages()
    }
    manifest.push({ number, prefix, ...scene, run: undefined, files })
  }
  const bundle = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'client.js'))
  const fullSha = createHash('sha256').update(bundle).digest('hex')
  const now = new Date()
  const meta = { generated: now.toISOString(), generatedLocal: now.toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'long' }), chrome: env.browser.version, bundleBytes: bundle.length, bundleSha256: fullSha.slice(0, 16), bundleSha256Full: fullSha, cards: (await env.serverState()).tasks.length }
  await writeFile(join(dir, 'tour-manifest.json'), JSON.stringify({ meta, scenes: manifest.map(({ run, ...rest }) => rest) }, null, 2))
  await writeFile(join(dir, 'README.md'), readme(manifest, meta))
  await writeFile(join(dir, 'index.html'), html(manifest, meta))
  rec.note(`tour written to ${dir}: ${readdirSync(dir).filter(name => name.endsWith('.png')).length} screenshots + README.md + index.html + tour-manifest.json`)
  rec.ok(existsSync(join(dir, 'README.md')) && existsSync(join(dir, 'index.html')), 'README.md and index.html written')
}

const CAVEAT = [
  '**This is a fake DSH host shell with a REAL Studio backend and the REAL built bundle.**',
  'The data is **synthetic** (the demo fixture, created as ordinary cards in a throw-away store). Nothing here touches a provider, GitHub, Feishu or any external service; host bridges (layout, workspace, plugin navigation) are **simulated**.',
  '**It does not prove behaviour inside the real DSH host** (its theme, router, trust fence, window chrome, real data).',
]

function readme(manifest, meta) {
  const lines = ['# HeyMogul parity build: a guided tour (P03: Projects, Board, card detail)', '', `**Build shown: \`client.js\` sha256 \`${meta.bundleSha256Full ?? meta.bundleSha256}\` (prefix \`${meta.bundleSha256}\`), ${meta.bundleBytes} bytes.**`, `**Produced: ${meta.generatedLocal ?? meta.generated} (${meta.generated} UTC).**`, '', '**Produced by a FAKE DSH host shell + the REAL Studio backend + SYNTHETIC data.**', '', ...CAVEAT.map(line => `> ${line}`), '',
    `Generated ${meta.generated} by \`node tools/visual/hm-shell-check.mjs --tour\` · Chrome ${meta.chrome} · bundle \`client.js\` ${meta.bundleBytes} bytes (sha256 ${meta.bundleSha256}…) · ${meta.cards} synthetic cards.`, '',
    'Open [index.html](index.html) to read this story with the screenshots inline (it works from file://). Each scene is shown in light on a desktop (1440x900) and on a phone (390x844); the most important ones also in dark.', '', '## The story', '']
  for (const scene of manifest) {
    lines.push(`### ${scene.prefix}. ${scene.title}`, '', scene.story, '')
    for (const item of scene.files) lines.push(`- ${item.theme} / ${VIEWPORT_LABEL[item.viewport]}: [${item.file}](${item.file})${scene.notes?.[item.viewport] ? ` — ${scene.notes[item.viewport]}` : ''}`)
    lines.push('')
  }
  lines.push('## Things to know before you judge it', '', ...KNOWN_ISSUES.map(issue => `- ${issue}`), '', ...reviewMarkdown(manifest), '## What was and was not verified', '',
    '- Verified in a real Chrome, with real mouse, touch and keyboard input, against the real Studio backend: the checks C29 to C34 of `tools/visual/hm-shell-check.mjs` (see its output for the exact pass/fail counts).',
    '- Not verified: anything inside the real DSH host, screen readers, real providers, GitHub, deployment. Every "evidence" row that mentions CI, TEST deployment or approval is "not recorded" on purpose: nothing was run.', '')
  return lines.join('\n')
}

function html(manifest, meta) {
  const parts = ['<!doctype html>', '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">', '<title>HeyMogul parity build: guided tour</title>',
    '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:1100px;margin:0 auto;padding:24px;color:#0f172a;background:#fff}h1{font-size:28px}h2{margin-top:40px;font-size:22px;border-top:1px solid #e2e8f0;padding-top:24px}.caveat{background:#fef3c7;border:1px solid #f59e0b;border-radius:12px;padding:12px 16px}.caveat p{margin:6px 0}.shots{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;margin-top:12px}figure{margin:0}figure.desktop img{width:640px;max-width:100%}figure.phone img{width:240px;max-width:100%}img{border:1px solid #cbd5e1;border-radius:8px;display:block}figcaption{font-size:13px;color:#475569;margin-top:4px}code{background:#f1f5f9;padding:1px 4px;border-radius:4px}.meta{color:#475569;font-size:14px}</style></head><body>',
    '<h1>HeyMogul parity build: a guided tour</h1>', '<p class="meta">P03: Projects, the unified Board and card detail.</p>', `<p><strong>Build shown: client.js sha256 <code>${esc(meta.bundleSha256Full ?? meta.bundleSha256)}</code> (prefix <code>${esc(meta.bundleSha256)}</code>), ${meta.bundleBytes} bytes.<br>Produced: ${esc(meta.generatedLocal ?? meta.generated)} (${esc(meta.generated)} UTC).<br>Produced by a FAKE DSH host shell + the REAL Studio backend + SYNTHETIC data.</strong></p>`, `<div class="caveat">${CAVEAT.map(line => `<p>${esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`).join('')}</div>`,
    `<p class="meta">Generated ${esc(meta.generated)} · Chrome ${esc(meta.chrome)} · client.js ${meta.bundleBytes} bytes (sha256 ${esc(meta.bundleSha256)}…) · ${meta.cards} synthetic cards. Click an image to open it full size.</p>`]
  for (const scene of manifest) {
    parts.push(`<h2>${esc(scene.prefix)}. ${esc(scene.title)}</h2>`, `<p>${esc(scene.story)}</p>`, '<div class="shots">')
    for (const item of scene.files) parts.push(`<figure class="${item.viewport}"><a href="${esc(item.file)}"><img src="${esc(item.file)}" alt="${esc(`${scene.title} (${item.theme}, ${item.viewport})`)}" loading="lazy"></a><figcaption>${esc(item.theme)} · ${esc(VIEWPORT_LABEL[item.viewport])}${scene.notes?.[item.viewport] ? `<br>${esc(scene.notes[item.viewport])}` : ''}</figcaption></figure>`)
    parts.push('</div>')
  }
  parts.push('<h2>Things to know before you judge it</h2>', `<ul>${KNOWN_ISSUES.map(issue => `<li>${esc(issue)}</li>`).join('')}</ul>`, reviewHtml(manifest),
    '<h2>What was and was not verified</h2>', '<ul><li>Verified in a real Chrome with real mouse, touch and keyboard input against the real Studio backend: checks C29 to C34 of <code>tools/visual/hm-shell-check.mjs</code>.</li><li>Not verified: anything inside the real DSH host, screen readers, real providers, GitHub, deployment. Evidence rows about CI, TEST deployment or approval read "not recorded" on purpose: nothing was run.</li></ul>', '</body></html>')
  return parts.join('\n')
}

const allFiles = manifest => manifest.flatMap(scene => scene.files.map(item => item.file))

/** 'Known visual issues in this tour': one row per screenshot that was looked at; images without a recorded defect say so; images nobody reviewed are listed as NOT reviewed. */
function reviewRows(manifest) {
  const files = allFiles(manifest)
  const by = new Map((VISUAL_REVIEW.entries ?? []).map(entry => [entry.file, entry]))
  return files.map(file => { const entry = by.get(file); return { file, reviewed: entry !== undefined, defects: entry?.defects ?? [] } })
}
function reviewMarkdown(manifest) {
  const rows = reviewRows(manifest)
  const reviewed = rows.filter(row => row.reviewed).length
  const lines = ['## Known visual issues in this tour', '', `Reviewed by looking at the image: ${reviewed} of ${rows.length} screenshots${VISUAL_REVIEW.sha === undefined ? '' : ` (bundle ${VISUAL_REVIEW.sha})`}. ${VISUAL_REVIEW.note ?? ''}`, '', '| Image | Visible defects |', '|---|---|']
  for (const row of rows) lines.push(`| ${row.file} | ${!row.reviewed ? 'NOT REVIEWED' : row.defects.length === 0 ? 'none seen' : row.defects.join('; ')} |`)
  return [...lines, '']
}
function reviewHtml(manifest) {
  const rows = reviewRows(manifest)
  const reviewed = rows.filter(row => row.reviewed).length
  return `<h2>Known visual issues in this tour</h2><p>Reviewed by looking at the image: ${reviewed} of ${rows.length} screenshots${VISUAL_REVIEW.sha === undefined ? '' : ` (bundle ${esc(VISUAL_REVIEW.sha)})`}. ${esc(VISUAL_REVIEW.note ?? '')}</p><table style="border-collapse:collapse;font-size:14px"><tr><th style="text-align:left;border:1px solid #cbd5e1;padding:4px 8px">Image</th><th style="text-align:left;border:1px solid #cbd5e1;padding:4px 8px">Visible defects</th></tr>${rows.map(row => `<tr><td style="border:1px solid #cbd5e1;padding:4px 8px"><a href="${esc(row.file)}">${esc(row.file)}</a></td><td style="border:1px solid #cbd5e1;padding:4px 8px">${!row.reviewed ? '<strong>NOT REVIEWED</strong>' : row.defects.length === 0 ? 'none seen' : esc(row.defects.join('; '))}</td></tr>`).join('')}</table>`
}

/** Rewrite README.md and index.html from the tour-manifest.json already in `dir` (no browser, no new screenshots): used after the per-image review is edited. */
export async function tourDocsOnly(dir = DEFAULT_TOUR_DIR) {
  const folder = resolve(dir)
  const saved = JSON.parse(readFileSync(join(folder, 'tour-manifest.json'), 'utf8'))
  const scenes = saved.scenes.map(scene => ({ ...scene, run: undefined }))
  await writeFile(join(folder, 'README.md'), readme(scenes, saved.meta))
  await writeFile(join(folder, 'index.html'), html(scenes, saved.meta))
  return { scenes: scenes.length, images: scenes.reduce((sum, scene) => sum + scene.files.length, 0) }
}
