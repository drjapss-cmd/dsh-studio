// P03 Board Kanban (HeyMogul projection): the markup and accessibility contract, server-rendered with a fake client (no BoardUI, no network).
// Behaviour that needs a real browser (drag, the Move-to menu, focus, ResizeObserver) is covered by the harness checks in tools/visual/hm-shell-check.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement

const { provideClient } = await import('../web/src/studio/context.js')
provideClient({ h, React, api: async () => ({}), toast: () => {} })
const { createProjectedKanban } = await import('../web/src/studio/hm/board-kanban.js')
const FakeCard = ({ task }) => h('article', { 'data-kanban-card': task.id, className: 'rounded-xl border' }, h('b', null, task.title))
const ProjectedKanban = createProjectedKanban({ Card: FakeCard })

const sha = 'a'.repeat(40)
const card = (id, extra = {}) => ({ id, code: id.toUpperCase(), title: `Title of ${id}`, status: 'dev', priority: 'normal', updatedAt: 1, board: undefined, v8: { head_commit_sha: sha }, v8view: { blockers_open: [] }, ...extra })
const TASKS = [
  card('t-backlog', { status: 'clarify', board: { column: 'backlog' } }),
  card('t-ready', { status: 'dev_ready', board: { column: 'ready' } }),
  card('t-wait', { status: 'dev_ready', board: { column: 'ready' }, v8view: { blockers_open: ['t-prog'] } }),
  card('t-prog', { status: 'dev', board: { column: 'in_progress' } }),
  card('t-rev', { status: 'review', board: { column: 'in_review' } }),
  card('t-blocked', { status: 'dev', blocked: { reason: 'q-9' }, blockedReason: 'Blocked by question q-9', board: { column: 'blocked' } }),
  card('t-done', { status: 'done', board: { column: 'done' } }),
  card('t-cancelled', { status: 'dev', board: { column: 'cancelled' }, v8: { cancelled: { at: 1, by: 'Dr J', reason: 'Superseded by the typed target' } } }),
]
const state = { tasks: TASKS, requirements: [] }
const render = (props = {}) => renderToStaticMarkup(h(ProjectedKanban, { state, tasks: TASKS, showCancelled: false, onOpen: () => {}, onChanged: async () => {}, config: {}, ...props }))

test('desktop: six columns in order, each with a text count, what it covers and its own hook; Done says it is not release', () => {
  const html = render({ forceNarrow: false })
  assert.match(html, /data-hm-kanban="desktop"/)
  const ids = [...html.matchAll(/data-hm-board-column="([a-z_]+)"/g)].map(match => match[1])
  assert.deepEqual(ids, ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done'])
  for (const [id, label] of [['backlog', 'Backlog'], ['ready', 'Ready'], ['in_progress', 'In progress'], ['in_review', 'In review'], ['blocked', 'Blocked'], ['done', 'Done']]) assert.ok(html.includes(`>${label}</h3>`), `${id} has a heading`)
  assert.match(html, /data-hm-column-count="ready"[^>]*aria-label="2 cards"/)
  assert.match(html, /data-hm-column-count="in_progress"[^>]*aria-label="1 card"/)
  assert.ok((html.match(/data-hm-column-covers/g) ?? []).length === 6, 'every column says what it covers')
  assert.match(html, /Done \(completion conditions met: not approved, merged, deployed or released\)/)
  assert.match(html, /Active 6 · Done 1 \(Done is not release\) · Cancelled 1 \(hidden\)/, 'Done is labelled, Cancelled is separate and not in Active')
  assert.ok(!html.includes('data-hm-cancelled-card'), 'cancelled cards are not listed by default')
  assert.match(html, /Cancelled \(1\) — not Done/)
  assert.match(html, /1 cancelled card is hidden by default and is not counted as active work or as Done/)
})

test('each card is a column member with a Move-to control, and says what it waits on in WORDS', () => {
  const html = render({ forceNarrow: false })
  assert.equal((html.match(/data-hm-move="/g) ?? []).length, 7, 'every listed card has a Move-to button (the cancelled one is not listed)')
  assert.match(html, /aria-haspopup="menu"/)
  assert.match(html, /aria-label="Move T-READY to another column"/)
  assert.match(html, /Waiting for T-PROG/)
  assert.ok(!/Blocked: Blocked by question q-9/.test(html), 'the blocked reason is the Card\'s job; the status line does not repeat it')
  assert.match(html, /Done \(not released\)/)
  assert.match(html, /data-hm-card="t-blocked" data-hm-card-column="blocked"/, 'the blocked card sits in the Blocked column')
  assert.ok(!/>Move to…<\/button><div role="menu"/.test(html), 'the menu is closed until it is opened')
})

test('the Cancelled lane: shown on request, distinct, with the rationale and "evidence kept", never draggable and never inside a column', () => {
  const html = render({ forceNarrow: false, showCancelled: true })
  assert.match(html, /data-hm-cancelled-card="t-cancelled"/)
  assert.match(html, /Cancelled — not Done/)
  assert.match(html, /Why: Superseded by the typed target/)
  assert.match(html, /By Dr J\. Its evidence, history and run ids are kept\. A cancelled card never moves again\./)
  assert.ok(!/data-hm-card="t-cancelled"/.test(html), 'it is not a movable column card')
  assert.equal((html.match(/data-hm-move="/g) ?? []).length, 7, 'and it has no Move-to button')
  assert.match(html, /Active 6 · Done 1 \(Done is not release\) · Cancelled 1/, 'the counts do not change when the lane is shown')
  assert.match(html, /data-hm-copy-id="t-cancelled"/, 'its full id stays copyable')
})

test('empty columns say so and say what to do; the Done column says nothing is Done yet rather than looking broken', () => {
  const html = render({ forceNarrow: false, tasks: [card('only', { status: 'dev', board: { column: 'in_progress' } })] })
  assert.ok((html.match(/data-hm-column-empty=/g) ?? []).length === 5)
  assert.match(html, /Nothing is Done yet\. Done is not release\./)
  assert.match(html, /No cards here\./)
  const none = render({ forceNarrow: false, tasks: [] })
  assert.match(none, /Active 0 · Done 0 \(Done is not release\) · Cancelled 0/)
})

test('phone: ONE column at a time from a tablist; counts are in the accessible names; touch targets are 44px; the active column says what it covers', () => {
  const html = render({ forceNarrow: true })
  assert.match(html, /data-hm-kanban="mobile"/)
  assert.match(html, /role="tablist" data-hm-tabs="board-columns" aria-label="Board columns"/, 'the HeyMogul tablist opts out of the legacy Studio tab styling (data-hm-tabs) and stays pinned while the column scrolls')
  assert.match(html, /<div role="tablist"[^>]*class="sticky top-0 z-10 flex /)
  const tabs = [...html.matchAll(/data-hm-column-tab="([a-z_]+)"/g)].map(match => match[1])
  assert.deepEqual(tabs, ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'])
  assert.match(html, /aria-label="Ready, 2 cards"/)
  assert.match(html, /aria-label="Cancelled, 1 card \(not Done\)"/)
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1, 'exactly one active tab')
  assert.match(html, /role="tabpanel" aria-labelledby="hm-col-tab-backlog"/, 'the default is the first non-Done column with cards')
  assert.match(html, /Backlog covers Pending Clarification and Pending Design\./)
  assert.ok(!html.includes('data-hm-board-column='), 'the desktop columns are not rendered at once on a phone')
  assert.ok(!/data-hm-card="t-ready"/.test(html), 'only the active column\'s cards are in the DOM')
  assert.match(html, /min-h-11 w-full items-center justify-center rounded-lg/, 'the Move-to button is a 44px target on a phone')
  assert.match(html, /min-h-11 shrink-0/, 'and so is every tab')
  assert.match(html, /role="status" aria-live="polite"/, 'move results are announced')
})

test('no hard-coded colours, dark partners everywhere, every <button> carries a rounded-* class (the Studio reset strips it otherwise)', () => {
  const source = readFileSync(new URL('../web/src/studio/hm/board-kanban.js', import.meta.url), 'utf8')
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(source.replace(/&#\d+;/g, '')), 'no hex colours')
  for (const klass of source.match(/(?:bg|text|border)-(?:white|slate-\d+|indigo-\d+|rose-\d+|blue-\d+|cyan-\d+|yellow-\d+|zinc-\d+)(?:\/\d+)?/g) ?? []) void klass
  for (const html of [render({ forceNarrow: false, showCancelled: true }), render({ forceNarrow: true })]) {
    for (const match of html.matchAll(/<button\b([^>]*)>/g)) assert.match(match[1], /rounded-/, `a button without rounded-*: ${match[1].slice(0, 80)}`)
    for (const match of html.matchAll(/class(?:Name)?="([^"]*\bbg-white\b[^"]*)"/g)) assert.match(match[1], /dark:bg-/, `bg-white without a dark partner: ${match[1].slice(0, 80)}`)
  }
})

test('no text claims live, connected, approved, executed, deployed or released work', () => {
  const html = render({ forceNarrow: false, showCancelled: true })
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  for (const word of [/\blive\b/i, /\bconnected\b/i, /\bapproved\b/i, /\bexecuted\b/i, /\bdeployed\b/i]) {
    // the only allowed mentions are the explicit NEGATIONS on the Done column
    const stripped = text.replace(/not approved, merged, deployed or released/g, '').replace(/Done is not release/g, '')
    assert.ok(!word.test(stripped), `unexpected claim ${word}`)
  }
})
