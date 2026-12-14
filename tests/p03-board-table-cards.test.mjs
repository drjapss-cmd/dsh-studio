// P03 Board Table, NARROW presentation (spec §13: wide tables become cards at 390px). The pure card model + the server-rendered markup contract.
// Real width measurement (ResizeObserver), focus and touch behaviour need a browser; here forceNarrow stands in for the measurement.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement

const { provideClient } = await import('../web/src/studio/context.js')
provideClient({ h, React, api: async () => ({}), toast: () => {} })
const { cardModels, cardRowModel, sortOptions, sortAnnouncement, NARROW_WIDTH, UNASSIGNED } = await import('../web/src/studio/hm/board-table-cards.js')
const { TABLE_COLUMNS, createBoardTable, sortRows, tableRows } = await import('../web/src/studio/board-table.js')
const { defaultConfig } = await import('../src/host/domain.js')
const { publicV8, sanitizeV8Card } = await import('../src/host/v8-card.js')

const config = defaultConfig()
const statuses = [{ id: 'clarify', label: 'Pending Clarification' }, { id: 'dev_ready', label: 'Pending Development' }, { id: 'dev', label: 'In Development' }, { id: 'review', label: 'Pending Review' }, { id: 'done', label: 'Done' }]
const FULL_ID = 't-0123456789abcdef0123456789abcdef'
function card(id, overrides = {}) {
  const task = { id, code: id.toUpperCase(), title: `Card ${id}`, status: 'dev', domain: 'Software', type: 'dev', blocked: null, tags: [], ...overrides }
  task.v8 = sanitizeV8Card({ card_goal: 'g', acceptance_criteria: ['a'], boundaries: { never: 'x' }, ...(overrides.v8 ?? {}) }, task)
  if (overrides.cancelled) task.v8.cancelled = overrides.cancelled
  task.v8view = { ...publicV8(task, config.v8), ...(overrides.v8view ?? {}) }
  return task
}

const parent = card('p1', { code: 'CARD-100', title: 'Parent card', status: 'review', owner: 'Dana' })
const full = card(FULL_ID, { code: 'CARD-101', title: 'A very long title that must wrap inside the card instead of forcing the page sideways', status: 'dev', owner: 'Sam Lee', board: { column: 'in_progress' }, parent: 'p1',
  v8: { parent_card_id: 'p1', work_type: 'Requirement / Subtask', execution_lane: 'Fast Lane', revision_count: 2, retry_count: 1, evidence_ref: 'PR #418 | https://github.com/acme/app/pull/418' } })
const waiting = card('w1', { code: 'CARD-102', status: 'dev_ready', v8view: { blockers_open: ['p1', 'x9'] } })
const blocked = card('b1', { code: 'CARD-103', blocked: { reason: 'q-9' }, blockedReason: 'Blocked by question q-9' })
const done = card('d1', { code: 'CARD-104', status: 'done', board: { column: 'done' } })
const cancelled = card('c1', { code: 'CARD-105', status: 'dev', board: { column: 'cancelled' }, cancelled: { at: 1, by: 'Dr J', reason: 'Superseded' } })
const plain = card('n1', { code: 'CARD-106', status: 'clarify', title: 'zebra' })
const TASKS = [parent, full, waiting, blocked, done, cancelled, plain]
const state = { statuses, tasks: TASKS }

test('model: every field of a card, from the same rows the wide table shows', () => {
  const model = cardRowModel(full, TASKS, state)
  assert.equal(model.code, 'CARD-101')
  assert.equal(model.id, FULL_ID, 'the full id is preserved, never abbreviated in the model')
  assert.equal(model.title, full.title)
  assert.deepEqual(model.column, { id: 'in_progress', label: 'In progress' }, 'task.board.column wins and is labelled from the projection')
  assert.equal(model.workType, 'Requirement / Subtask')
  assert.equal(model.owner, 'Sam Lee')
  assert.equal(model.cancelled, false)
  assert.deepEqual(model.details.map(detail => detail.label), ['Execution lane', 'Current job', 'Revisions', 'Evidence ref', 'Configured model', 'Parent ID'])
  const by = Object.fromEntries(model.details.map(detail => [detail.label, detail]))
  assert.equal(by['Execution lane'].value, 'Fast Lane')
  assert.equal(by['Current job'].value, 'JOB-CODE-API')
  assert.equal(by.Revisions.value, '2')
  assert.equal(by['Evidence ref'].href, 'https://github.com/acme/app/pull/418')
  assert.match(by['Configured model'].value, /anthropic\/claude-sonnet-5\.5 \(fallback model in use\)/)
  assert.equal(by['Parent ID'].value, 'CARD-100', 'the parent shows its card code')
})

test('model: the column falls back to the status label when the card has no board.column; a cancelled card is marked and muted', () => {
  assert.deepEqual(cardRowModel(waiting, TASKS, state).column, { id: 'dev_ready', label: 'Pending Development' })
  assert.deepEqual(cardRowModel(cancelled, TASKS, state).column, { id: 'cancelled', label: 'Cancelled' })
  const model = cardRowModel(cancelled, TASKS, state)
  assert.equal(model.cancelled, true)
  assert.equal(model.statusText, 'Cancelled — not Done')
})

test('model: the one-line status text rules', () => {
  assert.equal(cardRowModel(waiting, TASKS, state).statusText, 'Waiting for CARD-100, x9', 'open blockers by code, falling back to the id')
  assert.equal(cardRowModel(blocked, TASKS, state).statusText, 'Blocked: Blocked by question q-9')
  assert.equal(cardRowModel(done, TASKS, state).statusText, 'Done (not released)')
  assert.equal(cardRowModel(plain, TASKS, state).statusText, '', 'an ordinary card has no status line')
  assert.equal(cardRowModel(card('many', { v8view: { blockers_open: ['a', 'b', 'c'] } }), TASKS, state).statusText, 'Waiting for a, b +1')
})

test('model: an empty owner is "Unassigned", an owner object uses its label, empty details say "Not set"', () => {
  assert.equal(UNASSIGNED, 'Unassigned')
  assert.equal(cardRowModel(plain, TASKS, state).owner, 'Unassigned')
  assert.equal(cardRowModel(card('o1', { owner: { label: 'Alex' } }), TASKS, state).owner, 'Alex')
  assert.equal(cardRowModel(card('o2', { owner: '   ' }), TASKS, state).owner, 'Unassigned')
  const legacy = cardRowModel({ id: 'old', title: 'Legacy', status: 'done' }, [], { statuses })
  assert.deepEqual([legacy.code, legacy.id, legacy.workType, legacy.owner, legacy.column.label], ['old', 'old', '', 'Unassigned', 'Done'])
  assert.ok(legacy.details.every(detail => detail.label === 'Revisions' || detail.value === 'Not set'))
})

test('sorting: the same options and the same order as the wide table', () => {
  assert.deepEqual(sortOptions().map(option => option.value), TABLE_COLUMNS.map(column => column.id))
  assert.deepEqual(sortOptions().map(option => option.label), TABLE_COLUMNS.map(column => column.label))
  for (const column of TABLE_COLUMNS.map(entry => entry.id)) {
    for (const direction of ['asc', 'desc']) {
      const wide = sortRows(tableRows(TASKS, state), column, direction).map(row => row.id)
      assert.deepEqual(cardModels(TASKS, state, { column, direction }).map(model => model.id), wide, `${column} ${direction}`)
    }
  }
  assert.equal(sortAnnouncement({ column: 'title', direction: 'desc' }), 'Sorted by Title, descending.')
  assert.equal(NARROW_WIDTH, 640)
})

const Table = createBoardTable({ h, React })
const render = (props = {}) => renderToStaticMarkup(h(Table, { tasks: TASKS, state, onOpen: () => {}, ...props }))
const narrowHtml = render({ forceNarrow: true })
const wideHtml = render({ forceNarrow: false })

test('narrow: a list of cards and NO table; the wide table is untouched', () => {
  assert.match(narrowHtml, /<ul[^>]*aria-label="Cards"/)
  assert.equal((narrowHtml.match(/<li /g) ?? []).length, TASKS.length, 'one card per row')
  assert.ok(!/<table|<thead|<th[ >]|<tr[ >]/.test(narrowHtml), 'no table markup in narrow mode')
  assert.match(narrowHtml, /data-board-table-mode="narrow"/)
  assert.match(wideHtml, /<table class="w-full min-w-\[1100px\]/)
  assert.equal((wideHtml.match(/aria-sort=/g) ?? []).length, 10, 'wide keeps ten sortable headers')
  assert.ok(!/<ul|<li |data-board-table-card|data-board-table-sort/.test(wideHtml), 'wide mode has no card markup and no Sort-by select')
  assert.equal(render(), wideHtml, 'without a measurement (server render) the wide table is the default')
})

test('narrow: Sort by select + direction button exist only in narrow mode and mirror the wide sort state', () => {
  assert.match(narrowHtml, /<label[^>]*for="board-table-sort-by"[^>]*>Sort by<select id="board-table-sort-by"/)
  const options = [...narrowHtml.matchAll(/<option value="([A-Za-z]+)"/g)].map(match => match[1])
  assert.deepEqual(options, TABLE_COLUMNS.map(column => column.id))
  assert.match(narrowHtml, /<option value="status" selected="">Stage \/ Status<\/option>/, 'the default sort is the wide table\'s (Stage / Status)')
  assert.match(narrowHtml, /<button[^>]*aria-pressed="false"[^>]*data-board-table-direction=""[^>]*>Ascending ▲<\/button>/)
  assert.match(narrowHtml, /role="status" aria-live="polite">Sorted by Stage \/ Status, ascending\./)
  // narrow order == wide order for the default sort
  const wideOrder = [...wideHtml.matchAll(/data-board-table-row="([^"]+)"/g)].map(match => match[1])
  const narrowOrder = [...narrowHtml.matchAll(/data-board-table-card="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(narrowOrder, wideOrder)
})

test('narrow: card content, in order — code + full id, title button, column, type, owner, status, then More', () => {
  const li = narrowHtml.split('<li ').find(part => part.includes(`data-board-table-card="${FULL_ID}"`))
  assert.ok(li !== undefined)
  const at = needle => { const index = li.indexOf(needle); assert.ok(index >= 0, `${needle} present`); return index }
  const order = [at('data-board-table-card-code'), at('data-hm-copy-id'), at('data-open-card'), at('Column: In progress'), at('Work type: Requirement / Subtask'), at('Owner: Sam Lee'), at('<details'), at('>More</summary>')]
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'fields appear in the specified order')
  assert.match(li, />CARD-101<\/span>/)
  assert.match(li, new RegExp(`data-hm-copy-id="${FULL_ID}"`), 'CopyId carries the FULL id')
  assert.match(li, new RegExp(`title="${FULL_ID}"`), 'the full id is the tooltip of the abbreviated text')
  assert.match(li, new RegExp(`aria-label="Copy full card id: ${FULL_ID}"`))
  assert.match(li, new RegExp(`<button[^>]*data-open-card="${FULL_ID}"[^>]*>A very long title`), 'the title is the button that opens the card')
  for (const label of ['Execution lane', 'Current job', 'Revisions', 'Evidence ref', 'Configured model', 'Parent ID']) assert.ok(li.slice(at('<details')).includes(`>${label}</dt>`), `${label} is inside More`)
  assert.ok(!li.slice(0, at('<details')).includes('JOB-CODE-API') && !li.slice(0, at('<details')).includes('Fast Lane'), 'lane / job are only inside More')
  assert.match(li, /href="https:\/\/github\.com\/acme\/app\/pull\/418"/)
  assert.ok(!/ open[ >]/.test(li.split('<details')[1].split('>')[0]), 'More is collapsed by default')
})

test('narrow: status lines, cancelled marking, Unassigned', () => {
  assert.match(narrowHtml, /data-board-table-card-status="">Waiting for CARD-100, x9</)
  assert.match(narrowHtml, /data-board-table-card-status="">Blocked: Blocked by question q-9</)
  assert.match(narrowHtml, /data-board-table-card-status="">Done \(not released\)</)
  const cancelledLi = narrowHtml.split('<li ').find(part => part.includes('data-board-table-card="c1"'))
  assert.match(cancelledLi, /data-cancelled="1"/)
  assert.match(cancelledLi, /border-dashed/)
  assert.match(cancelledLi, />Cancelled — not Done</)
  assert.match(cancelledLi, /Column: Cancelled/)
  assert.ok(!/>Done</.test(cancelledLi.replace('Cancelled — not Done', '')), 'a cancelled card is never labelled Done')
  const plainLi = narrowHtml.split('<li ').find(part => part.includes('data-board-table-card="n1"'))
  assert.match(plainLi, /Owner: Unassigned/)
  assert.ok(!plainLi.includes('data-board-table-card-status'))
})

test('narrow: accessible controls — rounded, 44px, dark partners, no hex colours, no overflow-forcing widths', () => {
  const buttons = [...narrowHtml.matchAll(/<button[^>]*>/g)].map(match => match[0])
  assert.ok(buttons.length >= TASKS.length * 2 + 1)
  for (const button of buttons) assert.match(button, /class="[^"]*rounded-(lg|md|xl)/, `rounded: ${button.slice(0, 120)}`)
  // the controls we own are 44px; the CopyId button (h-6) is lifted to 44px by the list's [&_button] rule
  assert.match(narrowHtml, /<select[^>]*class="min-h-11 /)
  assert.match(narrowHtml, /data-board-table-direction=""/)
  assert.match(narrowHtml, /<button[^>]*class="[^"]*min-h-11[^"]*"[^>]*data-board-table-direction/)
  assert.match(narrowHtml, /class="[^"]*\[&amp;_button\]:min-h-11 \[&amp;_button\]:min-w-11 \[&amp;_select\]:min-h-11 \[&amp;_summary\]:min-h-11/)
  assert.match(narrowHtml, /<summary class="[^"]*min-h-11|<summary class="[^"]*rounded-lg/)
  assert.match(narrowHtml, /dark:bg-slate-900/)
  const styling = [...narrowHtml.matchAll(/\s(?:class|style)="([^"]*)"/g)].map(match => match[1]).join(' ')
  assert.ok(styling.length > 500 && !/#[0-9a-fA-F]{3,8}\b|\brgb\(|\bhsl\(/.test(styling), 'no hex / rgb colours in any class or style (card text such as "PR #418" is content, not a colour)')
  assert.ok(!/min-w-\[\d+px\]|w-\[\d+px\]/.test(narrowHtml), 'no fixed pixel widths that could force horizontal overflow')
  assert.match(narrowHtml, /overflow-x-hidden/)
})

test('narrow: no claim of live / approved / connected / deployed / released status', () => {
  const visible = narrowHtml.replace(/<[^>]*>/g, ' ').replace(/Done \(not released\)/g, '')
  assert.ok(!/\b(live|approved|connected|deployed|released)\b/i.test(visible), 'the card text never claims more than the board knows')
})

test('narrow: an empty table says so, in both modes, with the same hint', () => {
  for (const forceNarrow of [true, false]) {
    const html = render({ tasks: [], forceNarrow, emptyHint: 'No cards yet.' })
    assert.match(html, /data-board-table-empty="">No cards yet\.</)
    assert.ok(!/<table|<ul/.test(html))
  }
})

/* ── opening a card from the Table (a bug the original tree has too: it passed the whole task, the page wants the id) ─────────────────────────────────────── */
test('the Table opens a card by its ID (the page stores an id; passing the task object opened nothing), wide and narrow', async () => {
  const { provideClient } = await import('../web/src/studio/context.js')
  const source = (await import('node:fs')).readFileSync(new URL('../web/src/studio/board-table.js', import.meta.url), 'utf8')
  assert.match(source, /onOpen\(row\.task\.id\)/, 'the open helper passes the card id')
  assert.ok(!/onOpen\(row\.task\)/.test(source), 'and no longer the task object')
  void provideClient
})
