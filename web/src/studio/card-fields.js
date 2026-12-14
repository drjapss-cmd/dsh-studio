/* Shared card-relation fields: Domain, Type, Parent card, Depends on, Related links, Advanced / Control Plane.

   Used by the New task dialog, the New Requirement form and the card drawer, so the same rules are offered everywhere.
   Two parts:
   - pure helpers (no React, no BoardUI): candidate filtering that mirrors src/host/card-graph.js. The server is the authority and
     re-validates every write; these helpers only keep the dropdowns from offering choices the server would refuse.
   - components built with the host's `h` / field components from client(). */

import { client } from './context.js'
import { Disclosure } from './disclosure.js'

export const LANE_OPTIONS = [
  { value: '', label: 'Auto (decided by the control plane)' },
  { value: 'Fast Lane', label: 'Fast Lane (small, low-risk work)' },
  { value: 'Slow Lane', label: 'Slow Lane (reasoning + E2E)' },
]

const text = value => String(value ?? '')

/** The item types offered when creating a card. Legacy types stay valid on old cards but are not offered. */
export function creatableTypes(itemTypes) {
  return (Array.isArray(itemTypes) ? itemTypes : []).filter(entry => entry.legacy !== true)
}

/** Types shown in a selector for an existing card: the creatable ones, plus the card's own type when it is a legacy one. */
export function typeOptions(itemTypes, current = '') {
  const list = creatableTypes(itemTypes)
  const own = (Array.isArray(itemTypes) ? itemTypes : []).find(entry => entry.id === current)
  return own !== undefined && !list.some(entry => entry.id === own.id) ? [...list, own] : list
}

/** Active domains for a dropdown. An existing value that is archived or unknown stays selectable so editing never silently drops it. */
export function domainOptions(domains, current = '') {
  const list = (Array.isArray(domains) ? domains : []).filter(entry => entry.status !== 'archived').map(entry => ({ value: entry.name, label: entry.name }))
  const own = text(current).trim()
  if (own !== '' && !list.some(entry => entry.value.toLowerCase() === own.toLowerCase())) {
    const archived = (Array.isArray(domains) ? domains : []).find(entry => entry.name.toLowerCase() === own.toLowerCase())
    list.push({ value: own, label: `${own}${archived !== undefined ? ' (archived)' : ' (not in Settings → Domains)'}` })
  }
  return list
}

export function cardLabel(task) {
  return `${task.code || task.id} · ${task.title}`
}

/** Ids of every descendant of `id` (children, grandchildren, ...). Stops at cycles in legacy data. */
export function descendantIds(tasks, id) {
  const out = new Set()
  const queue = [id]
  while (queue.length > 0) {
    const head = queue.shift()
    for (const task of tasks) {
      if (text(task.parent) === head && !out.has(task.id) && task.id !== id) { out.add(task.id); queue.push(task.id) }
    }
  }
  return out
}

/** Ids of every ancestor of `id`, nearest first. */
export function ancestorIds(tasks, id) {
  const out = []
  const seen = new Set([id])
  let current = tasks.find(task => task.id === id)
  while (current !== undefined && text(current.parent) !== '') {
    const next = tasks.find(task => task.id === current.parent)
    if (next === undefined || seen.has(next.id)) break
    out.push(next.id)
    seen.add(next.id)
    current = next
  }
  return out
}

/** May a card of `childType` sit under a card of `parentType`? `itemTypes` comes from the server (`state.itemTypes`). */
export function parentAllowed(itemTypes, childType, parentType) {
  const list = Array.isArray(itemTypes) ? itemTypes : []
  const rule = list.find(entry => entry.id === childType)?.parents
  // A legacy parent card (type "requirement" / "dev" ...) is judged by the canonical kind it maps to, exactly as the server does.
  const parentKind = list.find(entry => entry.id === parentType)?.canonical ?? parentType
  return rule === undefined || rule === 'any' || (Array.isArray(rule) && rule.includes(parentKind))
}

/** Kinds that MUST have a parent card (the server refuses them directly under the project): a task, for example. */
export function requiresParent(itemTypes, type) {
  const rule = (itemTypes ?? []).find(entry => entry.id === type)?.parents
  return Array.isArray(rule) && rule.length > 0 && !rule.includes('pm_project')
}

/** Cards that can be the parent: right type, not itself, not one of its own descendants (that would be a cycle). Open cards first. */
export function parentCandidates(tasks, itemTypes, { type, selfId = '' } = {}) {
  const blocked = selfId === '' ? new Set() : new Set([selfId, ...descendantIds(tasks, selfId)])
  return (tasks ?? [])
    .filter(task => !blocked.has(task.id) && parentAllowed(itemTypes, type, task.type))
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || text(a.code || a.id).localeCompare(text(b.code || b.id), 'en', { numeric: true }))
}

/** Types that can have no parent at all (top level only): the Parent Card selector is disabled for them. */
export function isTopLevelType(itemTypes, type) {
  const rule = (itemTypes ?? []).find(entry => entry.id === type)?.parents
  return Array.isArray(rule) && rule.length === 0
}

/** Does following dependsOn from `from` reach `to`? */
function reaches(tasks, from, to) {
  const seen = new Set()
  const stack = [from]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === to) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const next of tasks.find(task => task.id === current)?.dependsOn ?? []) stack.push(next)
  }
  return false
}

/** Cards that can block this one: not itself, not its ancestors (deadlock), and nothing that already depends on it (cycle). */
export function dependencyCandidates(tasks, { selfId = '', parentId = '' } = {}) {
  const ancestors = new Set(parentId !== '' ? [parentId, ...ancestorIds(tasks, parentId)] : (selfId !== '' ? ancestorIds(tasks, selfId) : []))
  return (tasks ?? [])
    .filter(task => task.id !== selfId && !ancestors.has(task.id) && (selfId === '' || !reaches(tasks, task.id, selfId)))
    .sort((a, b) => text(a.code || a.id).localeCompare(text(b.code || b.id), 'en', { numeric: true }))
}

/** Cards a link can point at: anything except the card itself. */
export function linkCandidates(tasks, selfId = '') {
  return (tasks ?? []).filter(task => task.id !== selfId).sort((a, b) => text(a.code || a.id).localeCompare(text(b.code || b.id), 'en', { numeric: true }))
}

/** Blockers of a card that are not Done (for the "Blocked by" line); unknown ids count as open. */
export function openBlockers(tasks, task) {
  return (task.dependsOn ?? []).map(id => tasks.find(entry => entry.id === id) ?? { id, code: '', title: '(unknown card)', status: 'missing' }).filter(entry => entry.status !== 'done')
}

/** Links of other cards pointing at this one (read-only "incoming" side). */
export function incomingLinks(tasks, id, linkKinds) {
  const inverse = Object.fromEntries((linkKinds ?? []).map(kind => [kind.id, kind.inverse]))
  const out = []
  for (const task of tasks ?? []) {
    for (const link of task.links ?? []) if (link.target === id) out.push({ kind: link.kind, label: inverse[link.kind] ?? link.kind, from: task })
  }
  return out
}

/** Comma / newline list -> trimmed unique array (for the Allowed write set textarea). */
export function parseList(value) {
  return [...new Set(text(value).split(/[\n,]+/).map(item => item.trim()).filter(Boolean))]
}

/** What the create / update request carries for the relation + control-plane fields. Empty values are left out of a create. */
export function relationPayload(form) {
  const out = {}
  if (form.parent !== undefined) out.parent = form.parent
  if (form.dependsOn !== undefined) out.dependsOn = form.dependsOn
  if (form.links !== undefined) out.links = (form.links ?? []).filter(link => link.kind !== '' && link.target !== '')
  if (form.lane !== undefined) out.execution_lane = form.lane
  if (form.job !== undefined) out.current_job_id = form.job
  if (form.contextRef !== undefined) out.context_index_ref = form.contextRef
  if (form.writeSet !== undefined) out.write_set = parseList(form.writeSet)
  return out
}

/* ── components ─────────────────────────────────────────────────────────── */

const FIELD = 'flex min-w-0 flex-col gap-1'
const LABEL = 'text-caption-2-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'

export function Labeled({ label, hint, children, className = '' }) {
  const { h } = client()
  return h('div', { className: `${FIELD} ${className}`.trim() }, h('div', { className: LABEL }, label), children, hint ? h('div', { className: HINT }, hint) : null)
}

/** Domain dropdown fed by Settings → Domains. */
export function DomainSelect({ domains, value, onChange, label = 'Domain', 'data-field': dataField = 'domain' }) {
  const { h, SelectField } = client()
  const options = domainOptions(domains, value)
  return h(Labeled, { label, hint: options.length === 0 ? 'No domains yet: an admin can add them in Settings → Domains.' : null },
    h(SelectField, { 'aria-label': label, 'data-field': dataField, value: value ?? '', onChange: event => onChange(event.target.value) },
      h('option', { value: '' }, 'No domain'),
      options.map(option => h('option', { key: option.value, value: option.value }, option.label))))
}

export function TypeSelect({ itemTypes, value, onChange, label = 'Type' }) {
  const { h, SelectField } = client()
  const options = typeOptions(itemTypes, value)
  const hint = options.find(entry => entry.id === value)?.hint
  return h(Labeled, { label, hint },
    h(SelectField, { 'aria-label': label, 'data-field': 'type', value, onChange: event => onChange(event.target.value) },
      options.map(entry => h('option', { key: entry.id, value: entry.id }, entry.label))))
}

export function ParentSelect({ tasks, itemTypes, type, selfId = '', value, onChange, label = 'Parent card' }) {
  const { h, SelectField } = client()
  const topLevel = isTopLevelType(itemTypes, type)
  const candidates = parentCandidates(tasks, itemTypes, { type, selfId })
  const known = candidates.some(task => task.id === value)
  const current = value !== '' && !known ? (tasks ?? []).find(task => task.id === value) : undefined
  const needsParent = requiresParent(itemTypes, type)
  const hint = topLevel
    ? 'A process or campaign is a root: it has no parent.'
    : (needsParent ? (candidates.length === 0 ? 'This kind always sits under another card (a feature, story, process, campaign or request), and none exists yet.' : 'This kind always sits under another card: pick its parent.')
      : (candidates.length === 0 ? 'No card of an allowed type to nest under yet.' : null))
  return h(Labeled, { label, hint },
    h(SelectField, { 'aria-label': label, 'data-field': 'parent', 'data-parent-required': needsParent ? '1' : undefined, value: value ?? '', disabled: topLevel, onChange: event => onChange(event.target.value) },
      h('option', { value: '', disabled: needsParent }, needsParent ? 'Choose a parent card' : 'No parent'),
      current !== undefined ? h('option', { key: current.id, value: current.id }, `${cardLabel(current)} (not allowed for this type)`) : null,
      candidates.map(task => h('option', { key: task.id, value: task.id }, cardLabel(task)))))
}

/** Multi-select of blocking cards: chips for the chosen ones plus an "add" dropdown. */
export function DependsOnField({ tasks, selfId = '', parentId = '', value, onChange, label = 'Depends on (blocking)' }) {
  const { h, SelectField } = client()
  const chosen = value ?? []
  const options = dependencyCandidates(tasks, { selfId, parentId }).filter(task => !chosen.includes(task.id))
  const byId = id => (tasks ?? []).find(task => task.id === id)
  return h(Labeled, { label, hint: 'This card cannot be claimed until every card listed here is Done.' },
    chosen.length === 0 ? null : h('div', { className: 'flex flex-wrap gap-1', 'data-depends-on-list': '' }, chosen.map(id => {
      const task = byId(id)
      const done = task?.status === 'done'
      return h('span', { key: id, className: 'inline-flex items-center gap-1 rounded-full border border-separator-border bg-background-secondary-default px-2 py-0.5 text-caption-1-regular', 'data-dependency': id, 'data-done': done ? '1' : '0' },
        task === undefined ? `${id} (unknown card)` : cardLabel(task), done ? ' ✓' : '',
        h('button', { type: 'button', className: 'text-text-tertiary hover:text-text-primary', 'aria-label': `Remove dependency ${task?.code ?? id}`, onClick: () => onChange(chosen.filter(item => item !== id)) }, '×'))
    })),
    h(SelectField, { 'aria-label': `${label}: add a blocking card`, 'data-field': 'depends-on-add', value: '', onChange: event => { if (event.target.value !== '') onChange([...chosen, event.target.value]) } },
      h('option', { value: '' }, options.length === 0 ? 'No other card can block this one' : 'Add a blocking card…'),
      options.map(task => h('option', { key: task.id, value: task.id }, cardLabel(task)))))
}

/** Non-blocking typed links: rows of [kind select][card select][remove] plus an add button. */
export function LinksField({ tasks, linkKinds, selfId = '', value, onChange, label = 'Related links' }) {
  const { h, SelectField } = client()
  const rows = value ?? []
  const targets = linkCandidates(tasks, selfId)
  const set = (index, patch) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  return h(Labeled, { label, hint: 'Links never block work; they only record how cards relate.' },
    rows.map((row, index) => h('div', { key: index, className: 'flex items-center gap-2', 'data-link-row': String(index) },
      h(SelectField, { 'aria-label': 'Link type', value: row.kind, onChange: event => set(index, { kind: event.target.value }) },
        h('option', { value: '' }, 'Type…'), (linkKinds ?? []).map(kind => h('option', { key: kind.id, value: kind.id }, kind.label))),
      h(SelectField, { 'aria-label': 'Linked card', value: row.target, onChange: event => set(index, { target: event.target.value }) },
        h('option', { value: '' }, 'Card…'), targets.map(task => h('option', { key: task.id, value: task.id }, cardLabel(task)))),
      h('button', { type: 'button', className: 'text-text-tertiary hover:text-text-primary', 'aria-label': 'Remove link', onClick: () => onChange(rows.filter((_, i) => i !== index)) }, '×'))),
    h('div', {}, h('button', { type: 'button', className: 'text-caption-1-regular text-accent-600 hover:underline', 'data-action': 'add-link', onClick: () => onChange([...rows, { kind: 'relates_to', target: '' }]) }, '+ Add link')))
}

/**
 * Collapsible "Advanced / Control Plane" section. Collapsed by default so the top of the form stays short; it opens by itself when
 * `forceOpen` is true (for example when a field inside it holds a value on an existing card).
 */
export function AdvancedSection({ form, setForm, jobs, tasks, linkKinds, selfId = '', forceOpen = false }) {
  const { h, SelectField, TextField, TextAreaField } = client()
  const set = patch => setForm({ ...form, ...patch })
  return h(Disclosure, { id: 'card-form-advanced', summary: 'Advanced / Control Plane', defaultOpen: forceOpen, 'data-advanced': '' },
    h('div', { className: 'flex flex-col gap-3 pt-2' },
      h(Labeled, { label: 'Execution lane', hint: 'Auto lets the control plane decide: small, low-risk work goes to the Fast Lane.' },
        h(SelectField, { 'aria-label': 'Execution lane', 'data-field': 'lane', value: form.lane ?? '', onChange: event => set({ lane: event.target.value }) },
          LANE_OPTIONS.map(option => h('option', { key: option.value, value: option.value }, option.label)))),
      h(Labeled, { label: 'Current job', hint: 'Leave on Automatic unless this card must start with a specific job.' },
        h(SelectField, { 'aria-label': 'Current job', 'data-field': 'job', value: form.job ?? '', onChange: event => set({ job: event.target.value }) },
          h('option', { value: '' }, 'Automatic'),
          (jobs ?? []).filter(job => job.enabled !== false).map(job => h('option', { key: job.id, value: job.id }, `${job.id} · ${job.name}`)))),
      h(Labeled, { label: 'Context index ref (#§)', hint: 'Which spec slice the agent may read, for example docs/SPEC.md#§3.' },
        h(TextField, { 'aria-label': 'Context index ref', 'data-field': 'context-ref', placeholder: 'docs/SPEC.md#§3', value: form.contextRef ?? '', onChange: event => set({ contextRef: event.target.value }) })),
      h(Labeled, { label: 'Allowed write set', hint: 'Paths the build may change, one per line (globs allowed). Empty = no restriction. A build that touches other files is refused.' },
        h(TextAreaField ?? TextField, { 'aria-label': 'Allowed write set', 'data-field': 'write-set', rows: 3, placeholder: 'src/api/**\ndocs/*.md', value: form.writeSet ?? '', onChange: event => set({ writeSet: event.target.value }) })),
      h(DependsOnField, { tasks, selfId, parentId: form.parent ?? '', value: form.dependsOn ?? [], onChange: dependsOn => set({ dependsOn }) }),
      h(LinksField, { tasks, linkKinds, selfId, value: form.links ?? [], onChange: links => set({ links }) })))
}
