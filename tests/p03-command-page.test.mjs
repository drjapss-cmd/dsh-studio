// P03 Command destination (the website's Inbox): the pure queue model (filters and counts, selection, the decision mechanics of decide.ts, persistence with an injected
// storage, ScopeRowPills), the synthetic fixture, and CommandPage rendered with react-dom/server plus a tiny hook driver for the clicks. Inline objects only: nothing
// depends on the server, the clock or the real localStorage. A structural pin: the page never calls the board / task APIs and never claims a release.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

import { railBadges } from '../web/src/studio/hm/fixtures.js'
import { inboxFixtureIds, inboxFixtureItems, inboxFixtureNote } from '../web/src/studio/hm/inbox-fixtures.js'
import {
  inboxAuditFor, inboxAuditLine, inboxDecide, inboxEmptyStore, inboxFormatAt, inboxKey, inboxLoadStore, inboxParseQuery, inboxParseStore, inboxQueryFor, inboxSaveStore,
  inboxScopeMode, inboxScopePills, inboxSerializeStore, inboxStatusChip, inboxStatusOf, inboxStorageKey, inboxViewModel,
} from '../web/src/studio/hm/panel-inbox-model.js'
import { buildPath, parsePath } from '../web/src/studio/hm/routes.js'
import { DEFAULT_SCOPE } from '../web/src/studio/hm/scope.js'

const require = createRequire(new URL('../web/package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const h = React.createElement
const S = { workspaceId: DEFAULT_SCOPE.workspaceId, locationId: DEFAULT_SCOPE.locationId }
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const NOW = Date.UTC(2026, 11, 13, 19, 21, 5)
const HUMAN = Object.freeze({ id: 'user-dj', type: 'human' })
const AGENT = Object.freeze({ id: 'chief@5', type: 'agent' })

const deepFreeze = value => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const key of Object.keys(value)) deepFreeze(value[key]) }
  return value
}
const items = () => inboxFixtureItems(S.workspaceId, S.locationId)
const route = (query = {}, scope = S) => { const parsed = parsePath(buildPath({ ...scope, surfaceId: 'inbox', query })); assert.equal(parsed.ok, true); return parsed }
const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return { data, getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => { data.set(key, String(value)) } }
}
const decideAll = (store, entries) => entries.reduce((current, [itemId, decision, at]) => { const out = inboxDecide({ store: current, items: items(), itemId, decision, actor: HUMAN, now: at ?? NOW }); assert.equal(out.ok, true, `${itemId} ${decision}`); return out.store }, store)

/* ── the fixture ─────────────────────────────────────────────────────────── */

test('fixture: the website sample shape, frozen, and the needs-you rows are the SAME ones the rail badge counts', () => {
  const list = items()
  assert.deepEqual(list.map(item => item.id), ['ai-req-7', 'ai-handoff-1042', 'w-3'])
  assert.deepEqual([...inboxFixtureIds], ['ai-req-7', 'ai-handoff-1042', 'w-3'])
  for (const item of list) {
    for (const key of ['id', 'workspaceId', 'locationId', 'type', 'title', 'source', 'status', 'summary', 'at', 'area']) assert.ok(typeof item[key] === 'string' && item[key] !== '', `${item.id}.${key}`)
    assert.ok(Object.isFrozen(item))
    assert.deepEqual([item.workspaceId, item.locationId], [S.workspaceId, S.locationId])
  }
  assert.ok(Object.isFrozen(list))
  assert.equal(list.filter(item => item.status === 'needs_you').length, railBadges().inbox, 'the page and the rail badge are one number by construction')
  assert.deepEqual(list.find(item => item.id === 'w-3'), { id: 'w-3', ...S, type: 'task', status: 'done', title: 'Update the front-desk checklist', source: 'Avery Quinn', summary: 'Added the new walk-in steps and sent the copy to the team.', at: 'Yesterday', area: 'Front Office' })
  assert.equal(list.find(item => item.id === 'ai-handoff-1042').executionId, 'run-1042', 'the handoff gates a run (the step this build skips)')
  assert.match(inboxFixtureNote, /synthetic fixture/)
  assert.ok(inboxFixtureItems('ws-factory', 'loc-factory-hq').every(item => item.workspaceId === 'ws-factory' && item.locationId === 'loc-factory-hq'), 'the same sample, keyed by its own scope')
})

/* ── the view model ──────────────────────────────────────────────────────── */

test('view model: the two filters with counts taken from the items, Needs You is the default, ?filter=all and ?tab=all show everything', () => {
  const store = inboxEmptyStore()
  const base = inboxViewModel({ items: items(), store, query: {} })
  assert.equal(base.filter, 'needs_you')
  assert.deepEqual(base.filters.map(filter => filter.label), ['Needs You (2)', 'All Inbox (3)'])
  assert.deepEqual(base.filters.map(filter => filter.current), [true, false])
  assert.deepEqual(base.rows.map(row => row.item.id), ['ai-req-7', 'ai-handoff-1042'])
  assert.deepEqual(base.counts, { needsYou: 2, all: 3 })
  assert.equal(base.emptyState, null)
  const all = inboxViewModel({ items: items(), store, query: { filter: 'all' } })
  assert.deepEqual(all.rows.map(row => row.item.id), ['ai-req-7', 'ai-handoff-1042', 'w-3'])
  assert.deepEqual(all.filters.map(filter => filter.current), [false, true])
  assert.deepEqual(all.rows.map(row => row.statusLabel), ['needs you', 'needs you', 'done'])
  assert.equal(inboxViewModel({ items: items(), store, query: { tab: 'all' } }).filter, 'all')
  assert.equal(inboxViewModel({ items: items(), store, query: { filter: 'bogus' } }).filter, 'needs_you', 'anything else is Needs You')
  assert.equal(inboxViewModel({ items: items(), store, query: { tab: 'activity' } }).filter, 'needs_you', 'tabs that are not built do not invent a queue')
  assert.deepEqual(base.filters.map(filter => filter.query), [{}, { filter: 'all' }])
  assert.deepEqual(inboxQueryFor('all', 'w-3'), { filter: 'all', item: 'w-3' })
  assert.deepEqual(inboxQueryFor('needs_you', ''), {})
  assert.deepEqual(inboxParseQuery(undefined), { filter: 'needs_you', selectedId: '' })
})

test('view model: selection by ?item=, the audit is carried by the selected card only, a missing item is said, a hidden one is offered in All Inbox', () => {
  const store = decideAll(inboxEmptyStore(), [['ai-req-7', 'approved']])
  const selected = inboxViewModel({ items: items(), store, query: { filter: 'all', item: 'ai-req-7' } })
  assert.deepEqual(selected.rows.map(row => row.selected), [true, false, false])
  assert.equal(selected.rows[0].status, 'approved')
  assert.equal(selected.rows[0].decidable, false)
  assert.equal(selected.rows[0].auditLines.length, 1)
  assert.equal(selected.selectedMissing, false)
  assert.equal(selected.hiddenSelection, null)
  // the decided card left Needs You, but its address still names it: say so and offer the place it is visible
  const hidden = inboxViewModel({ items: items(), store, query: { item: 'ai-req-7' } })
  assert.deepEqual(hidden.rows.map(row => row.item.id), ['ai-handoff-1042'])
  assert.deepEqual(hidden.hiddenSelection, { id: 'ai-req-7', status: 'approved', title: 'Review request v7 before TEST evaluation', query: { filter: 'all', item: 'ai-req-7' } })
  assert.deepEqual(hidden.counts, { needsYou: 1, all: 3 }, 'counts follow the decision')
  const missing = inboxViewModel({ items: items(), store, query: { item: 'nope' } })
  assert.equal(missing.selectedMissing, true)
  assert.equal(missing.hiddenSelection, null)
})

test('view model: empty states are distinct and honest (no items / nothing waiting), and counts are never invented', () => {
  const none = inboxViewModel({ items: [], store: inboxEmptyStore(), query: {} })
  assert.equal(none.emptyState.kind, 'no_items')
  assert.match(none.emptyState.title, /synthetic fixture/)
  assert.deepEqual(none.counts, { needsYou: 0, all: 0 })
  assert.deepEqual(none.filters.map(filter => filter.label), ['Needs You (0)', 'All Inbox (0)'])
  const waitingNone = inboxViewModel({ items: items(), store: decideAll(inboxEmptyStore(), [['ai-req-7', 'rejected'], ['ai-handoff-1042', 'approved']]), query: {} })
  assert.equal(waitingNone.emptyState.kind, 'nothing_waiting')
  assert.equal(waitingNone.emptyState.title, 'Nothing waiting for you here.')
  assert.match(waitingNone.emptyState.body, /3 items are in All Inbox/)
  assert.deepEqual(waitingNone.counts, { needsYou: 0, all: 3 })
  assert.equal(inboxViewModel({ items: items(), store: inboxEmptyStore(), query: { filter: 'all' } }).emptyState, null)
  assert.equal(inboxViewModel({ items: undefined, store: undefined, query: undefined }).emptyState.kind, 'no_items', 'garbage in is an empty fixture, not a crash')
})

/* ── the decision ────────────────────────────────────────────────────────── */

test('decide: a HUMAN approval writes the audit entry (timestamp, action, actor, field values), keeps the card, and SKIPS the run step explicitly', () => {
  const store = deepFreeze(inboxEmptyStore())
  const list = deepFreeze(items())
  const out = inboxDecide({ store, items: list, itemId: 'ai-handoff-1042', decision: 'approved', actor: HUMAN, now: NOW })
  assert.equal(out.ok, true)
  assert.equal(out.processStep, 'skipped', 'the run release/halt step is deliberately not performed')
  assert.equal(out.hadRun, true)
  assert.match(out.processNote, /the run step was skipped: no run moved/)
  assert.equal(out.effects, 'none')
  assert.deepEqual(out.entry, {
    at: '2026-12-13T19:21:05.000Z', actorId: 'user-dj', actorType: 'human', action: 'approved', itemId: 'ai-handoff-1042', ...S,
    fields: [{ label: 'Risk', value: 'R2' }, { label: 'Run', value: 'run-1042' }, { label: 'Card', value: 'task-14' }],
  })
  assert.deepEqual(out.store.audit, [out.entry])
  assert.equal(out.store.decided[inboxKey(list[1])], 'approved')
  assert.equal(inboxStatusOf(list[1], out.store), 'approved')
  assert.notEqual(out.store, store, 'a new store')
  assert.deepEqual(store, inboxEmptyStore(), 'the input store is untouched (it is frozen: a write would have thrown)')
  assert.match(out.message, /synthetic fixture/)
  assert.match(out.message, /Nothing in DSH changed/)
  assert.doesNotMatch(out.message, /\b(is|are|was|were) (live|connected|approved|deployed|released|executed)\b/i, 'no claim of a real effect')
  // the decided card is still in the list (All Inbox) with its audit
  const view = inboxViewModel({ items: list, store: out.store, query: { filter: 'all', item: 'ai-handoff-1042' } })
  assert.equal(view.rows.length, 3)
  assert.equal(view.rows[1].auditLines[0], '2026-12-13 19:21 UTC · approved by user-dj · Risk: R2, Run: run-1042, Card: task-14')
  assert.deepEqual(inboxAuditFor(out.store, list[1]), [out.entry])
  assert.deepEqual(inboxAuditFor(out.store, list[0]), [])
})

test('decide: Dismiss records "rejected" with no field values, and an item without a run says it had none', () => {
  const out = inboxDecide({ store: inboxEmptyStore(), items: items(), itemId: 'ai-req-7', decision: 'rejected', actor: HUMAN, now: NOW })
  assert.equal(out.ok, true)
  assert.equal(out.entry.action, 'rejected')
  assert.equal('fields' in out.entry, false)
  assert.equal(out.hadRun, false)
  assert.equal(out.processStep, 'skipped', 'still explicit, even when there was no run to skip')
  assert.match(out.message, /dismissed/)
  assert.equal(inboxAuditLine(out.entry), '2026-12-13 19:21 UTC · rejected by user-dj')
})

test('decide: an AGENT is refused (first, with a reason), the store is returned unchanged, even for an item that does not exist', () => {
  const store = inboxEmptyStore()
  for (const [itemId, decision] of [['ai-req-7', 'approved'], ['ai-req-7', 'rejected'], ['no-such-item', 'approved']]) {
    const out = inboxDecide({ store, items: items(), itemId, decision, actor: AGENT, now: NOW })
    assert.equal(out.ok, false)
    assert.equal(out.reason, 'agent-cannot-decide')
    assert.match(out.message, /Only a person can approve or dismiss/)
    assert.equal(out.store, store, 'nothing moved')
    assert.equal(out.processStep, 'skipped')
    assert.equal('entry' in out, false)
  }
  assert.equal(inboxDecide({ store, items: items(), itemId: 'ai-req-7', decision: 'approved', actor: { id: 'x', type: 'service' }, now: NOW }).reason, 'invalid-actor', 'anything that is not a human fails closed')
  assert.equal(inboxDecide({ store, items: items(), itemId: 'ai-req-7', decision: 'approved', actor: null, now: NOW }).reason, 'invalid-actor')
  assert.equal(inboxDecide({ store, items: items(), itemId: 'ai-req-7', decision: 'approved', actor: { id: '', type: 'human' }, now: NOW }).reason, 'invalid-actor')
})

test('decide: every other refusal has its own reason and leaves the store alone', () => {
  const store = decideAll(inboxEmptyStore(), [['ai-req-7', 'approved']])
  const refused = (over, reason) => { const out = inboxDecide({ store, items: items(), itemId: 'ai-handoff-1042', decision: 'approved', actor: HUMAN, now: NOW, ...over }); assert.equal(out.ok, false); assert.equal(out.reason, reason); assert.equal(out.store, store); assert.ok(out.message.length > 10); assert.equal(out.processStep, 'skipped') }
  refused({ itemId: 'ai-req-7' }, 'already-decided')
  refused({ itemId: 'ai-req-7', decision: 'rejected' }, 'already-decided')
  refused({ itemId: 'w-3' }, 'not-awaiting-decision')
  refused({ itemId: 'zzz' }, 'nothing-to-decide')
  refused({ decision: 'maybe' }, 'invalid-decision')
  refused({ now: 'now' }, 'invalid-time')
  refused({ now: Number.NaN }, 'invalid-time')
  refused({ now: undefined }, 'invalid-time')
  // an id repeated in another scope is another item: deciding here never decides there
  const other = inboxFixtureItems('ws-factory', 'loc-factory-hq')
  const there = inboxDecide({ store, items: other, itemId: 'ai-req-7', decision: 'approved', actor: HUMAN, now: NOW })
  assert.equal(there.ok, true, 'the same id in another scope is still waiting')
  assert.equal(inboxStatusOf(items()[0], there.store), 'approved' /* decided here earlier */)
  assert.equal(inboxStatusOf(other[0], store), 'needs_you')
})

test('decide: a recorded decision cannot be replaced, and a store that is not a store is treated as empty (never mutated)', () => {
  const first = inboxDecide({ store: inboxEmptyStore(), items: items(), itemId: 'ai-req-7', decision: 'approved', actor: HUMAN, now: NOW })
  const second = inboxDecide({ store: first.store, items: items(), itemId: 'ai-req-7', decision: 'rejected', actor: HUMAN, now: NOW + 1000 })
  assert.equal(second.reason, 'already-decided')
  assert.equal(first.store.decided[inboxKey(items()[0])], 'approved')
  const garbage = inboxDecide({ store: 'nope', items: items(), itemId: 'ai-req-7', decision: 'approved', actor: HUMAN, now: NOW })
  assert.equal(garbage.ok, true)
  assert.equal(garbage.store.audit.length, 1)
})

/* ── persistence ─────────────────────────────────────────────────────────── */

test('persistence: a decision survives a "reload" through an injected storage, and the same decision stays final after it', () => {
  const storage = memoryStorage()
  const loaded = inboxLoadStore(storage)
  assert.deepEqual(loaded, { store: inboxEmptyStore(), persisted: true })
  const out = inboxDecide({ store: loaded.store, items: items(), itemId: 'ai-req-7', decision: 'approved', actor: HUMAN, now: NOW })
  assert.deepEqual(inboxSaveStore(storage, out.store), { ok: true })
  assert.ok(storage.data.has(inboxStorageKey))
  const reloaded = inboxLoadStore(storage)
  assert.deepEqual(reloaded.store, out.store)
  assert.equal(reloaded.persisted, true)
  assert.equal(inboxDecide({ store: reloaded.store, items: items(), itemId: 'ai-req-7', decision: 'rejected', actor: HUMAN, now: NOW }).reason, 'already-decided')
  assert.deepEqual(inboxParseStore(inboxSerializeStore(out.store)), out.store)
})

test('persistence: unreadable, tampered or unavailable storage degrades to an honest empty store, never a half-store', () => {
  assert.deepEqual(inboxLoadStore(memoryStorage({ [inboxStorageKey]: '{not json' })).store, inboxEmptyStore())
  assert.deepEqual(inboxLoadStore(memoryStorage({ [inboxStorageKey]: JSON.stringify({ version: 2, audit: [] }) })).store, inboxEmptyStore())
  assert.deepEqual(inboxLoadStore(memoryStorage({ [inboxStorageKey]: '[]' })).store, inboxEmptyStore())
  const throwing = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } }
  assert.deepEqual(inboxLoadStore(throwing), { store: inboxEmptyStore(), persisted: false })
  assert.deepEqual(inboxSaveStore(throwing, inboxEmptyStore()), { ok: false, reason: 'storage-unavailable' })
  const good = { at: '2026-12-13T19:21:05.000Z', actorId: 'user-dj', actorType: 'human', action: 'approved', itemId: 'ai-req-7', ...S }
  const tampered = JSON.stringify({
    version: 1,
    decided: { 'ws-heymogul:loc-qa-sandbox:w-3': 'approved' },
    audit: [good, { ...good, action: 'rejected', at: '2026-12-14T00:00:00.000Z' }, { ...good, actorType: 'agent', itemId: 'ai-handoff-1042' }, { ...good, at: 'yesterday', itemId: 'x' }, { ...good, action: 'executed', itemId: 'y' }, 5, null],
  })
  const parsed = inboxLoadStore(memoryStorage({ [inboxStorageKey]: tampered })).store
  assert.deepEqual(parsed.audit, [good], 'only the valid human entry survives; a second entry for the same item, an agent entry and malformed entries are dropped')
  assert.deepEqual(parsed.decided, { [inboxKey({ id: 'ai-req-7', ...S })]: 'approved' }, 'decided is rebuilt from the audit: a stored override without an audit entry is not believed')
})

/* ── ScopeRowPills ───────────────────────────────────────────────────────── */

test('scope pills: none for one location, a location pill for several locations, workspace + location pills for several workspaces', () => {
  const row = { workspaceId: 'ws-heymogul', locationId: 'loc-qa-sandbox' }
  assert.equal(inboxScopeMode(route()), 'single', 'the shell has no rollup address')
  assert.equal(inboxScopePills({ mode: 'single', ...row }), null)
  assert.equal(inboxScopePills({ mode: 'nonsense', ...row }), null)
  assert.deepEqual(inboxScopePills({ mode: 'multiLocations', ...row }), { workspace: null, location: { text: 'QA', title: 'QA Business type Sandbox' } })
  assert.deepEqual(inboxScopePills({ mode: 'allLocations', ...row }), { workspace: null, location: { text: 'QA', title: 'QA Business type Sandbox' } })
  assert.deepEqual(inboxScopePills({ mode: 'multiWorkspaces', ...row }), { workspace: 'HeyMogul Inc.', location: { text: 'QA', title: 'QA Business type Sandbox' } })
  assert.equal(inboxScopePills({ mode: 'allWorkspaces', ...row, workspaceName: 'Given', code: 'ZZ' }).workspace, 'Given')
  assert.equal(inboxScopePills({ mode: 'allWorkspaces', ...row, workspaceName: 'Given', code: 'ZZ' }).location.text, 'ZZ')
  assert.deepEqual(inboxScopePills({ mode: 'multiWorkspaces', workspaceId: 'ws-unknown-long', locationId: 'loc-unknown-long' }), { workspace: 'ws-unk', location: { text: 'loc-un', title: '' } }, 'unknown ids fall back to the website\'s 6-character slice')
})

test('formatting: timestamps are UTC and anything that is not a timestamp is shown as given', () => {
  assert.equal(inboxFormatAt('2026-12-13T19:21:05.000Z'), '2026-12-13 19:21 UTC')
  assert.equal(inboxFormatAt('18m ago'), '18m ago')
  assert.equal(inboxFormatAt(undefined), '')
  assert.ok(inboxStatusChip.needs_you.includes('dark:'))
  for (const chip of Object.values(inboxStatusChip)) assert.match(chip, /dark:bg-/)
})

/* ── server render ───────────────────────────────────────────────────────── */

async function load(client = { h, React, toast: () => {} }) {
  const { provideClient } = await import('../web/src/studio/context.js')
  provideClient(client)
  return import('../web/src/studio/hm/panel-inbox.js')
}
const html = element => renderToStaticMarkup(element)
const noop = () => {}
const plain = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const buttons = markup => [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(match => ({ attrs: match[1], text: match[2].replace(/<[^>]+>/g, '').trim() }))
const cardOf = (markup, id) => new RegExp(`<li\\b[^>]*data-hm-command-card="${id}"[\\s\\S]*?</li>`).exec(markup)?.[0] ?? ''
const page = (props = {}) => html(h(props.component, { route: route(props.query ?? {}), navigate: noop, storage: memoryStorage(), now: () => NOW, ...props.extra }))

test('CommandPage: title, the synthetic label, filters with counts, the cards as the website lays them out, honest note, no claims', async () => {
  const { CommandPage } = await load()
  const markup = page({ component: CommandPage })
  assert.match(markup, /<h1[^>]*>Command<\/h1>/)
  assert.match(markup, /data-hm-synthetic-chip/)
  assert.ok(markup.includes('synthetic fixture'))
  assert.match(markup, /data-hm-command-page="needs_you"/)
  assert.match(markup, /data-hm-command-counts="2\/3"/)
  assert.ok(plain(markup).includes('Human-in-the-loop approvals, handoffs, and standalone tasks.'))
  assert.ok(plain(markup).includes('HeyMogul Inc. · QA Business type Sandbox'))
  assert.ok(plain(markup).includes('Needs You (2)'))
  assert.ok(plain(markup).includes('All Inbox (3)'))
  assert.match(markup, /data-hm-command-filter="needs_you"[^>]*aria-current="page"|aria-current="page"[^>]*data-hm-command-filter="needs_you"/)
  assert.equal((markup.match(/data-hm-command-card="/g) ?? []).length, 2)
  const card = cardOf(markup, 'ai-req-7')
  const text = plain(card)
  for (const part of ['Review request v7 before TEST evaluation', 'Request review', 'Chief of Staff', '18m ago', 'Dismiss', 'Approve']) assert.ok(text.includes(part), `card shows ${part}`)
  assert.match(card, /data-hm-command-area/)
  assert.match(card, /data-hm-command-source/)
  assert.match(card, /data-hm-command-summary/)
  assert.match(card, /data-hm-command-title="ai-req-7"/)
  assert.match(card, /href="#hm:\/w\/ws-heymogul\/l\/loc-qa-sandbox\/inbox\?item=ai-req-7"/)
  assert.match(markup, /href="#hm:\/w\/ws-heymogul\/l\/loc-qa-sandbox\/inbox\?filter=all"/)
  assert.doesNotMatch(markup, /data-hm-command-detail/, 'no audit until a card is selected')
  assert.doesNotMatch(markup, /data-hm-row-scope-pills/, 'a single location shows no scope pills')
  assert.ok(plain(markup).includes('kept in this browser only'))
  assert.doesNotMatch(plain(markup), /\b(is|are|was|were) (live|connected|approved|deployed|released|executed)\b/i)
  assert.doesNotMatch(markup, /#[0-9a-fA-F]{6}\b/)
})

test('CommandPage: ?filter=all lists the done task with its status chip; ?item= expands the inline audit trail of that card only', async () => {
  const { CommandPage } = await load()
  const all = page({ component: CommandPage, query: { filter: 'all' } })
  assert.equal((all.match(/data-hm-command-card="/g) ?? []).length, 3)
  const done = cardOf(all, 'w-3')
  assert.match(done, /data-status="done"/)
  assert.match(done, /data-hm-command-status="done"/)
  assert.doesNotMatch(done, /<button/, 'a done item has no decision buttons')
  assert.ok(plain(done).includes('Update the front-desk checklist') && plain(done).includes('Front Office') && plain(done).includes('Avery Quinn') && plain(done).includes('Yesterday'))
  const selected = page({ component: CommandPage, query: { filter: 'all', item: 'ai-req-7' } })
  assert.equal((selected.match(/data-hm-command-detail/g) ?? []).length, 1)
  assert.match(cardOf(selected, 'ai-req-7'), /data-hm-selected="true"/)
  assert.match(cardOf(selected, 'ai-req-7'), /border-indigo-300/)
  assert.ok(plain(cardOf(selected, 'ai-req-7')).includes('No decision on this item yet.'))
  assert.doesNotMatch(cardOf(selected, 'ai-handoff-1042'), /data-hm-command-detail/)
})

test('CommandPage: a decision kept in storage shows as a status chip with its audit, Needs You counts down, and the fixture is never presented as DSH', async () => {
  const { CommandPage } = await load()
  const store = decideAll(inboxEmptyStore(), [['ai-handoff-1042', 'approved', NOW]])
  const storage = memoryStorage({ [inboxStorageKey]: inboxSerializeStore(store) })
  const markup = page({ component: CommandPage, query: { filter: 'all', item: 'ai-handoff-1042' }, extra: { storage } })
  const card = cardOf(markup, 'ai-handoff-1042')
  assert.match(card, /data-status="approved"/)
  assert.match(card, /data-hm-command-status="approved"/)
  assert.doesNotMatch(card, /<button/)
  assert.ok(plain(card).includes('2026-12-13 19:21 UTC · approved by user-dj · Risk: R2, Run: run-1042, Card: task-14'))
  assert.ok(plain(markup).includes('Needs You (1)'))
  assert.match(markup, /data-hm-command-counts="1\/3"/)
  const hidden = page({ component: CommandPage, query: { item: 'ai-handoff-1042' }, extra: { storage } })
  assert.match(hidden, /data-hm-command-hidden-selection="ai-handoff-1042"/)
  assert.ok(plain(hidden).includes('is approved, so Needs You does not list it.'))
  assert.match(hidden, /data-hm-command-show-all/)
})

test('CommandPage: empty states are separate and honest', async () => {
  const { CommandPage } = await load()
  const none = page({ component: CommandPage, extra: { items: [] } })
  assert.match(none, /data-hm-command-empty="no_items"/)
  assert.ok(plain(none).includes('No inbox items in this synthetic fixture'))
  assert.ok(plain(none).includes('Needs You (0)'))
  const store = decideAll(inboxEmptyStore(), [['ai-req-7', 'rejected'], ['ai-handoff-1042', 'rejected']])
  const waitingNone = page({ component: CommandPage, extra: { storage: memoryStorage({ [inboxStorageKey]: inboxSerializeStore(store) }) } })
  assert.match(waitingNone, /data-hm-command-empty="nothing_waiting"/)
  assert.ok(plain(waitingNone).includes('Nothing waiting for you here.'))
  assert.ok(plain(waitingNone).includes('Needs You (0)') && plain(waitingNone).includes('All Inbox (3)'))
  const missing = page({ component: CommandPage, query: { filter: 'all', item: 'ghost-1' } })
  assert.match(missing, /data-hm-command-missing="ghost-1"/)
  assert.ok(plain(missing).includes('The item "ghost-1" is not in this synthetic fixture for this location.'))
  assert.equal((missing.match(/data-hm-command-card="/g) ?? []).length, 3, 'a missing selection hides nothing')
})

test('CommandPage: scope row pills appear in a rollup scope exactly as the website shows them, never for one location', async () => {
  const { CommandPage } = await load()
  const multi = page({ component: CommandPage, extra: { scopeMode: 'multiWorkspaces' } })
  assert.equal((multi.match(/data-hm-row-scope-pills/g) ?? []).length, 2)
  assert.ok(plain(multi).includes('HeyMogul Inc.'))
  assert.match(multi, /data-hm-row-location-pill[^>]*>QA</)
  assert.match(multi, /bg-violet-50 dark:bg-violet-950/)
  const locations = page({ component: CommandPage, extra: { scopeMode: 'multiLocations' } })
  assert.doesNotMatch(locations, /data-hm-row-workspace-pill/)
  assert.match(locations, /data-hm-row-location-pill/)
  assert.doesNotMatch(page({ component: CommandPage }), /data-hm-row-scope-pills/)
})

test('CommandPage: an AGENT actor sees why the buttons will refuse', async () => {
  const { CommandPage } = await load()
  const markup = page({ component: CommandPage, extra: { actor: AGENT } })
  assert.match(markup, /data-hm-command-agent-note/)
  assert.ok(plain(markup).includes('You are acting as an agent. Only a person can approve or dismiss'))
  for (const button of buttons(markup)) { assert.match(button.attrs, /aria-disabled="true"/); assert.match(button.attrs, /aria-describedby="hm-command-agent-reason"/) }
  assert.doesNotMatch(page({ component: CommandPage }), /data-hm-command-agent-note/)
})

test('CommandPage: every control has a hook, an accessible name, 44px on phones, rounded-* (the Studio button reset) and a visible focus ring', async () => {
  const { CommandPage } = await load()
  const markups = [page({ component: CommandPage }), page({ component: CommandPage, query: { filter: 'all', item: 'ai-req-7' } }), page({ component: CommandPage, extra: { actor: AGENT } }), page({ component: CommandPage, extra: { items: [] } })]
  let seen = 0
  for (const markup of markups) {
    for (const button of buttons(markup)) {
      seen += 1
      assert.ok(/aria-label="([^"]+)"/.test(button.attrs) || button.text.length > 0, 'accessible name')
      assert.match(button.attrs, /data-hm-command-(approve|reject)=/)
      assert.match(button.attrs, /\brounded-/)
      assert.match(button.attrs, /\bmin-h-11\b/)
      assert.match(button.attrs, /focus-visible:ring-2/)
    }
    for (const link of markup.matchAll(/<a\b([^>]*)>/g)) { assert.match(link[1], /\bmin-h-11\b/, 'links are 44px on a phone'); assert.match(link[1], /focus-visible:ring-2/); assert.match(link[1], /href="#hm:/) }
  }
  assert.ok(seen >= 4, `exercised ${seen} buttons`)
})

/* ── the clicks: a tiny hook driver around the same component ──────────────── */

function driver(Component, props) {
  const slots = []
  let index = 0
  const hooks = {
    ...React,
    useState: init => { const at = index; index += 1; if (!(at in slots)) slots[at] = typeof init === 'function' ? init() : init; return [slots[at], value => { slots[at] = typeof value === 'function' ? value(slots[at]) : value }] },
    useRef: () => ({ current: null }), useEffect() {}, useMemo: factory => factory(), useCallback: fn => fn,
  }
  const expand = element => (typeof element?.type === 'function' ? expand(element.type(element.props)) : element)
  const resolve = node => {
    if (node === null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(resolve)
    const done = typeof node.type === 'function' ? expand(node) : node
    if (done === null || typeof done !== 'object') return done
    return { ...done, props: { ...done.props, children: resolve(done.props?.children) } }
  }
  return {
    hooks,
    render(nextProps = props) { index = 0; return resolve(Component(nextProps)) },
  }
}
const find = (node, test, out = []) => {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach(child => find(child, test, out)); return out }
  if (test(node)) out.push(node)
  find(node.props?.children, test, out)
  return out
}
const textOf = node => (node === null || node === undefined || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'object' ? textOf(node.props?.children) : String(node))

test('CommandPage clicks: Approve decides on the FIXTURE store, writes the audit, persists, navigates to All Inbox at that item and says it changed nothing in DSH', async () => {
  const { provideClient } = await import('../web/src/studio/context.js')
  const storage = memoryStorage()
  const calls = []
  const { CommandPage } = await import('../web/src/studio/hm/panel-inbox.js')
  const props = { route: route({}), navigate: path => calls.push(path), storage, now: () => NOW }
  const view = driver(CommandPage, props)
  provideClient({ h, React: view.hooks, toast: () => {} })
  let tree = view.render()
  const approve = find(tree, node => node.type === 'button' && node.props['data-hm-command-approve'] === 'ai-handoff-1042')[0]
  assert.ok(approve)
  approve.props.onClick()
  assert.deepEqual(calls.map(path => parsePath(path).query), [{ filter: 'all', item: 'ai-handoff-1042' }], 'the decided card is kept in view under All Inbox')
  assert.ok(calls.every(path => parsePath(path).ok))
  const saved = JSON.parse(storage.data.get(inboxStorageKey))
  assert.equal(saved.audit.length, 1)
  assert.deepEqual([saved.audit[0].action, saved.audit[0].actorId, saved.audit[0].at, saved.audit[0].itemId], ['approved', 'user-dj', '2026-12-13T19:21:05.000Z', 'ai-handoff-1042'])
  // re-render at the new address (the same mounted component): chip, outcome note with the skipped run step, no buttons for that card
  tree = view.render({ ...props, route: route({ filter: 'all', item: 'ai-handoff-1042' }) })
  const card = find(tree, node => node.type === 'li' && node.props['data-hm-command-card'] === 'ai-handoff-1042')[0]
  assert.equal(find(card, node => node.type === 'button').length, 0)
  const note = textOf(find(card, node => node.props?.['data-hm-command-outcome'] !== undefined)[0])
  assert.match(note, /synthetic fixture/)
  assert.match(note, /Nothing in DSH changed/)
  assert.match(note, /the run step was skipped: no run moved/)
  assert.doesNotMatch(note, /\b(is|are|was|were) (live|connected|approved|deployed|released|executed)\b/i)
  assert.match(textOf(card), /approved by user-dj/)
  // a reload keeps it: a fresh mount reading the same storage
  const again = driver(CommandPage, props)
  provideClient({ h, React: again.hooks, toast: () => {} })
  const reloaded = again.render({ ...props, route: route({ filter: 'all' }) })
  assert.equal(find(reloaded, node => node.type === 'li' && node.props['data-status'] === 'approved').length, 1)
  assert.equal(find(reloaded, node => node.type === 'button').length, 2, 'only the card that still needs you keeps its buttons')
  provideClient({ h, React, toast: () => {} })
})

test('CommandPage clicks: Dismiss records rejected; an agent actor is REFUSED with the reason and nothing is stored or navigated', async () => {
  const { provideClient } = await import('../web/src/studio/context.js')
  const { CommandPage } = await import('../web/src/studio/hm/panel-inbox.js')
  const run = async (actor, buttonKey) => {
    const storage = memoryStorage()
    const calls = []
    const props = { route: route({}), navigate: path => calls.push(path), storage, now: () => NOW, actor }
    const view = driver(CommandPage, props)
    provideClient({ h, React: view.hooks, toast: () => {} })
    find(view.render(), node => node.type === 'button' && node.props[buttonKey] === 'ai-req-7')[0].props.onClick()
    return { storage, calls, tree: view.render() }
  }
  const dismissed = await run(HUMAN, 'data-hm-command-reject')
  assert.equal(JSON.parse(dismissed.storage.data.get(inboxStorageKey)).audit[0].action, 'rejected')
  assert.equal(dismissed.calls.length, 1)
  for (const key of ['data-hm-command-approve', 'data-hm-command-reject']) {
    const refused = await run(AGENT, key)
    assert.equal(refused.storage.data.size, 0, 'nothing written')
    assert.deepEqual(refused.calls, [], 'no navigation')
    const alert = find(refused.tree, node => node.props?.['data-hm-command-outcome'] !== undefined)[0]
    assert.equal(alert.props['data-hm-command-outcome'], 'agent-cannot-decide')
    assert.equal(alert.props.role, 'alert')
    assert.match(textOf(alert), /Only a person can approve or dismiss an item/)
    assert.equal(find(refused.tree, node => node.type === 'button').length, 4, 'both cards keep their buttons')
  }
  // a storage that refuses writes: the decision is kept in memory and the page SAYS so
  const failing = { getItem: () => null, setItem() { throw new Error('quota') } }
  const props = { route: route({}), navigate: noop, storage: failing, now: () => NOW }
  const view = driver(CommandPage, props)
  provideClient({ h, React: view.hooks, toast: () => {} })
  find(view.render(), node => node.type === 'button' && node.props['data-hm-command-approve'] === 'ai-req-7')[0].props.onClick()
  const note = textOf(find(view.render({ ...props, route: route({ filter: 'all' }) }), node => node.props?.['data-hm-command-outcome'] !== undefined)[0])
  assert.match(note, /Browser storage is unavailable, so this decision is kept in memory for this tab only\./)
  provideClient({ h, React, toast: () => {} })
})

/* ── structural pins ─────────────────────────────────────────────────────── */

test('structure: the page never calls the board / task APIs, never claims a release, imports no router or BoardUI, and every file stays inside its lane', () => {
  const files = ['panel-inbox.js', 'panel-inbox-model.js', 'inbox-fixtures.js'].map(file => [file, read(`web/src/studio/hm/${file}`)])
  for (const [file, source] of files) {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|\bapi\s*\(|\/studio-api|\bclient\(\)\.api\b|studio_task|studio_emit_event|emit_event|\/task\/|\/state\b/, `${file}: no board / task API call`)
    assert.doesNotMatch(code, /^import[^\n]*(BoardUI|\/board\.js|react-router|@radix|lucide)/m, `${file}: no BoardUI, router, Radix or icon library`)
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b(?![\w-])(?<!&#)/, `${file}: no hex colour`)
    assert.doesNotMatch(code, /\b(releaseId|publishRelease|deploy\()/, `${file}: no release or deploy`)
    for (const match of code.matchAll(/^export (?:const|function) (\w+)/gm)) assert.match(match[1], /^(inbox|command)|^CommandPage$/, `${file}: export ${match[1]} must be prefixed inbox* / command* (sibling-import scanner)`)
  }
  const model = files[1][1].replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(model, /\bimport[^\n]*(react|context\.js)|\bwindow\b|\bDate\.now\b|localStorage|Math\.random/, 'the model is pure: no React, no window, no clock, no storage of its own')
  const page = files[0][1].replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok((page.match(/dark:/g) ?? []).length > 40, 'dark: partners')
  assert.doesNotMatch(page, /\banimate-(pulse|spin|bounce|ping)\b/)
  for (const [, source] of files) assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, ''), /["'`][^"'`\n]*\b(release published|deployed to|has been approved|approved in DSH|is live|are live|released to)\b/i, 'no claim of a real effect in any string')
  // every lit colour class has a dark: partner on the same element string (the status chips and pills are pairs)
  for (const [file, source] of [files[0], files[1]]) {
    for (const literal of source.matchAll(/(['`])([^'`\n]*\b(?:bg|text|border)-(?:slate|indigo|emerald|rose|amber|violet)-(?:50|100|200|300|600|700|800|900)\b[^'`\n]*)\1/g)) {
      const value = literal[2]
      if (!/\b(?:bg|text|border)-(?:slate|indigo|emerald|rose|amber|violet)-/.test(value)) continue
      assert.match(value, /dark:/, `${file}: a lit colour without a dark: partner: ${value.slice(0, 90)}`)
    }
  }
  const pkg = JSON.parse(read('package.json'))
  assert.equal((pkg.scripts.test.match(/tests\/p03-command-page\.test\.mjs/g) ?? []).length, 1, 'registered exactly once')
  assert.match(read('client.src.js'), /if \(surfaceId === 'inbox'\) return h\(CommandPage, \{ route: hmRoute, navigate: hmNavigate \}\)/, 'the dispatch the page plugs into')
})
