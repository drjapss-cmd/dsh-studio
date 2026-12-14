/* The Command queue model (the website's Inbox, WorkPillar.tsx + workStore.ts + decisions/decide.ts), PURE.

   No React, no window, no clock, no storage of its own and NO fixtures: the page hands in the items, the store, the query, the actor and `now`. Every function returns
   fresh data and never mutates its inputs (the tests freeze them).

   What is ported from the website:
   * the two filters with counts ("Needs You (n)", "All Inbox (n)"), `?filter=all`, selection by `?item=`;
   * the status of an item = its seeded status overridden by a decision; a decided card STAYS in the list under All Inbox with its audit (the page navigates to
     `?filter=all&item=<id>` after a decision);
   * the audit entry a decision writes: timestamp, action, actor, the field values the decision acted on;
   * decide.ts: only a HUMAN decides, an agent is refused; an item decides once; Dismiss records "rejected", Approve records "approved";
   * ScopeRowPills: nothing for a single location, a location pill for several locations, workspace + location pills for several workspaces.

   What is deliberately NOT ported: decide.ts moves a GenUI proposal through a capability gateway and releases/ends the run an approval gates. This build has no
   processes, so that step is NOT performed and every result says so with `processStep: 'skipped'` (never "released", never "halted"). */

import { findLocation, findWorkspace } from './scope.js'

export const inboxStorageKey = 'dsh-studio.hm.command-fixture.v1'
export const inboxFilterIds = Object.freeze(['needs_you', 'all'])
export const inboxFilterLabels = Object.freeze({ needs_you: 'Needs You', all: 'All Inbox' })
export const inboxScopeModes = Object.freeze(['single', 'allLocations', 'multiLocations', 'allWorkspaces', 'multiWorkspaces'])
export const inboxEmptyNeedsYou = 'Nothing waiting for you here.'

/** Lit/dark class pairs per status, the website's `statusChip` map with a dark: partner for each. */
export const inboxStatusChip = Object.freeze({
  needs_you: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200',
  approved: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200',
  rejected: 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200',
  done: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
})

const DECISIONS = Object.freeze(['approved', 'rejected'])
const text = value => (typeof value === 'string' ? value : '')

/* ── the store: what a person has decided in this browser ──────────────────── */

export const inboxEmptyStore = () => ({ version: 1, decided: {}, audit: [] })

/** The key a decision is stored under: the full scope, then the id (an id alone can repeat across scopes). */
export const inboxKey = item => `${text(item?.workspaceId)}:${text(item?.locationId)}:${text(item?.id)}`

/** The item's status including a decision recorded in the store. */
export function inboxStatusOf(item, store) {
  const override = store?.decided?.[inboxKey(item)]
  return DECISIONS.includes(override) ? override : typeof item?.status === 'string' && item.status !== '' ? item.status : 'done'
}

/** The audit entries of ONE item in its own scope, oldest first. */
export const inboxAuditFor = (store, item) => (Array.isArray(store?.audit) ? store.audit : []).filter(entry => entry.itemId === item.id && entry.workspaceId === item.workspaceId && entry.locationId === item.locationId)

/* ── persistence: JSON in, JSON out, an injected storage ───────────────────── */

const isoOrEmpty = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) ? value : '')
function cleanEntry(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const at = isoOrEmpty(raw.at)
  if (at === '' || !DECISIONS.includes(raw.action) || raw.actorType !== 'human' || text(raw.actorId) === '' || text(raw.itemId) === '') return null
  const fields = Array.isArray(raw.fields) ? raw.fields.filter(field => field !== null && typeof field === 'object').map(field => ({ label: text(field.label), value: text(field.value) })).filter(field => field.label !== '') : []
  return { at, actorId: raw.actorId, actorType: 'human', action: raw.action, itemId: raw.itemId, workspaceId: text(raw.workspaceId), locationId: text(raw.locationId), ...(fields.length > 0 ? { fields } : {}) }
}

/** Anything unreadable becomes an empty store (never a partial one that disagrees with itself): `decided` is rebuilt from the valid audit entries only. */
export function inboxParseStore(input) {
  let raw = input
  if (typeof input === 'string') { try { raw = JSON.parse(input) } catch { return inboxEmptyStore() } }
  if (raw === null || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.audit)) return inboxEmptyStore()
  const store = inboxEmptyStore()
  for (const candidate of raw.audit) {
    const entry = cleanEntry(candidate)
    if (entry === null) continue
    const key = inboxKey({ id: entry.itemId, workspaceId: entry.workspaceId, locationId: entry.locationId })
    if (store.decided[key] !== undefined) continue // an item decides once: a second entry for it is ignored
    store.decided[key] = entry.action
    store.audit.push(entry)
  }
  return store
}

export const inboxSerializeStore = store => JSON.stringify(inboxParseStore(store))

/** Read the store from an injected `{ getItem }`. Never throws: the answer says whether the browser storage was readable. */
export function inboxLoadStore(storage) {
  try {
    const raw = storage.getItem(inboxStorageKey)
    return { store: raw === null || raw === undefined ? inboxEmptyStore() : inboxParseStore(raw), persisted: true }
  } catch {
    return { store: inboxEmptyStore(), persisted: false }
  }
}

/** Write the store to an injected `{ setItem }`. `ok:false` means the decision lives in memory only (the page says so). */
export function inboxSaveStore(storage, store) {
  try { storage.setItem(inboxStorageKey, inboxSerializeStore(store)); return { ok: true } } catch { return { ok: false, reason: 'storage-unavailable' } }
}

/* ── the query ─────────────────────────────────────────────────────────────── */

/** `?filter=all` shows everything, anything else is Needs You (the website's rule). `?tab=all` is the same as `filter=all`; the other tabs of the route registry are not built. */
export function inboxParseQuery(query) {
  const q = query !== null && typeof query === 'object' ? query : {}
  const filter = q.filter === 'all' || (q.filter === undefined && q.tab === 'all') ? 'all' : 'needs_you'
  return { filter, selectedId: text(q.item) }
}

/** The canonical query for a filter and an optional selected item. */
export function inboxQueryFor(filter, itemId = '') {
  return { ...(filter === 'all' ? { filter: 'all' } : {}), ...(text(itemId) !== '' ? { item: itemId } : {}) }
}

/* ── the view ──────────────────────────────────────────────────────────────── */

const pad = value => String(value).padStart(2, '0')
/** `2026-12-13T19:21:00.000Z` → `2026-12-13 19:21 UTC` (anything else is shown as it is). */
export function inboxFormatAt(value) {
  const date = new Date(value)
  if (typeof value !== 'string' || !/T/.test(value) || Number.isNaN(date.getTime())) return text(value)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
}

/** One audit line, as the website words it: `<at> · <action> by <actor>[ · Label: value, ...]`. */
export function inboxAuditLine(entry) {
  const fields = Array.isArray(entry.fields) && entry.fields.length > 0 ? ` · ${entry.fields.map(field => `${field.label}: ${field.value}`).join(', ')}` : ''
  return `${inboxFormatAt(entry.at)} · ${entry.action} by ${entry.actorId}${fields}`
}

/**
 * The whole page, as data. `items` are the rows for this scope (the page hands them in), `store` the decisions, `query` the route's query.
 * Counts come from the items themselves: the waiting count is the number of items whose status (with decisions applied) is needs_you, All is the number of items.
 */
export function inboxViewModel({ items, store, query, scopeMode = 'single' }) {
  const list = Array.isArray(items) ? items : []
  const { filter, selectedId } = inboxParseQuery(query)
  const rowOf = item => {
    const status = inboxStatusOf(item, store)
    const audit = inboxAuditFor(store, item)
    return { item, status, statusLabel: status.replace('_', ' '), chip: inboxStatusChip[status] ?? inboxStatusChip.done, selected: selectedId === item.id, audit, auditLines: audit.map(inboxAuditLine), decidable: status === 'needs_you' }
  }
  const all = list.map(rowOf)
  const waiting = all.filter(row => row.status === 'needs_you')
  const rows = filter === 'all' ? all : waiting
  const selected = all.find(row => row.selected)
  const filters = [
    { id: 'needs_you', label: `${inboxFilterLabels.needs_you} (${waiting.length})`, count: waiting.length, current: filter === 'needs_you', query: inboxQueryFor('needs_you') },
    { id: 'all', label: `${inboxFilterLabels.all} (${all.length})`, count: all.length, current: filter === 'all', query: inboxQueryFor('all') },
  ]
  let emptyState = null
  if (all.length === 0) emptyState = { kind: 'no_items', title: 'No inbox items in this synthetic fixture', body: 'This scope has no fixture items, so there is nothing to decide. This is an empty fixture, not an error and not a hidden list.' }
  else if (rows.length === 0) emptyState = { kind: 'nothing_waiting', title: inboxEmptyNeedsYou, body: `${all.length} item${all.length === 1 ? ' is' : 's are'} in All Inbox with ${all.length === 1 ? 'its' : 'their'} decision and audit.` }
  return {
    filter, filters, rows, selectedId,
    counts: { needsYou: waiting.length, all: all.length },
    /** the selected id names no item of this scope */
    selectedMissing: selectedId !== '' && selected === undefined,
    /** the selected item exists but the Needs You filter hides it (it is decided or done): the page offers All Inbox instead of pretending it is gone */
    hiddenSelection: selected !== undefined && !rows.includes(selected) ? { id: selected.item.id, status: selected.status, title: selected.item.title, query: inboxQueryFor('all', selected.item.id) } : null,
    emptyState, scopeMode: inboxScopeModes.includes(scopeMode) ? scopeMode : 'single',
  }
}

/* ── ScopeRowPills ─────────────────────────────────────────────────────────── */

/** The shell's routes (routes.js) name ONE workspace and ONE location: there is no rollup address yet, so a route is always `single`. */
export const inboxScopeMode = () => 'single'

/** The pills a row carries (null when none), exactly ScopeRowPills.tsx: workspace pill for several workspaces, a location pill (code first) from any rollup. */
export function inboxScopePills({ mode = 'single', workspaceId = '', locationId = '', workspaceName, locationName, code }) {
  if (mode === 'single' || !inboxScopeModes.includes(mode)) return null
  const showWorkspace = mode === 'multiWorkspaces' || mode === 'allWorkspaces'
  const workspace = text(workspaceName) !== '' ? workspaceName : findWorkspace(workspaceId)?.name ?? workspaceId.slice(0, 6)
  const location = findLocation(workspaceId, locationId)
  const name = text(locationName) !== '' ? locationName : location?.name ?? ''
  return {
    workspace: showWorkspace ? workspace : null,
    location: { text: text(code) !== '' ? code : location?.code ?? (name !== '' ? name : locationId.slice(0, 6)), title: name },
  }
}

/* ── the decision ──────────────────────────────────────────────────────────── */

export const inboxProcessNote = 'This build has no processes, so the run step was skipped: no run moved.'
export const inboxDecisionMessages = Object.freeze({
  'agent-cannot-decide': 'Only a person can approve or dismiss an item. An agent cannot decide, so nothing was recorded.',
  'invalid-actor': 'The decision has no identified person, so nothing was recorded.',
  'invalid-decision': 'The decision must be approve or dismiss, so nothing was recorded.',
  'invalid-time': 'The decision has no valid time, so nothing was recorded.',
  'nothing-to-decide': 'That item is not in this scope, so there is nothing to decide.',
  'not-awaiting-decision': 'This item is not waiting for a decision.',
  'already-decided': 'This item was already decided here. A decision is final.',
})
const doneMessage = decision => `Recorded as ${decision === 'approved' ? 'approved' : 'dismissed'} in this synthetic fixture, in this browser only. Nothing in DSH changed: no card, run, release or deploy.`

/**
 * Decide one item. PURE: returns the next store, never changes `store`, `items` or `actor`.
 *   { ok, reason?, message, store, entry?, processStep: 'skipped', processNote, hadRun, effects: 'none' }
 * Order (decide.ts): an agent is refused before anything else; then the item must exist and still be waiting; Dismiss records "rejected" and no field values, Approve
 * records "approved" with the field values the item carries. `processStep` is ALWAYS 'skipped': this build never releases or ends a run, whatever the outcome.
 */
export function inboxDecide({ store, items, itemId, decision, actor, now }) {
  const current = store !== null && typeof store === 'object' && Array.isArray(store.audit) && store.decided !== null && typeof store.decided === 'object' ? store : inboxEmptyStore()
  const item = (Array.isArray(items) ? items : []).find(candidate => candidate.id === itemId)
  const base = { processStep: 'skipped', processNote: inboxProcessNote, hadRun: item !== undefined && text(item.executionId) !== '', effects: 'none' }
  const refuse = reason => ({ ok: false, reason, message: inboxDecisionMessages[reason], store: current, ...base })
  if (actor !== null && typeof actor === 'object' && actor.type === 'agent') return refuse('agent-cannot-decide')
  if (actor === null || typeof actor !== 'object' || actor.type !== 'human' || text(actor.id) === '') return refuse('invalid-actor')
  if (!DECISIONS.includes(decision)) return refuse('invalid-decision')
  if (typeof now !== 'number' || !Number.isFinite(now) || Number.isNaN(new Date(now).getTime())) return refuse('invalid-time')
  if (item === undefined) return refuse('nothing-to-decide')
  if (current.decided[inboxKey(item)] !== undefined) return refuse('already-decided')
  if (inboxStatusOf(item, current) !== 'needs_you') return refuse('not-awaiting-decision')
  const fields = decision === 'approved' && Array.isArray(item.fields) ? item.fields.map(field => ({ label: field.label, value: field.value })) : []
  const entry = { at: new Date(now).toISOString(), actorId: actor.id, actorType: 'human', action: decision, itemId: item.id, workspaceId: item.workspaceId, locationId: item.locationId, ...(fields.length > 0 ? { fields } : {}) }
  const next = { version: 1, decided: { ...current.decided, [inboxKey(item)]: decision }, audit: [...current.audit, entry] }
  return { ok: true, message: doneMessage(decision), store: next, entry, ...base }
}
