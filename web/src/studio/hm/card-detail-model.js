/* Progressive card detail (HeyMogul parity P03): the PURE model behind CardDetail.

   Everything the screen has to DECIDE lives here, so Node tests cover it without React: which parents a card may be offered, which blockers are open (and why), the
   incoming side of typed links, whether a card owes the mandatory security review, what a cancelled card shows, what evidence is "not recorded", and, for every
   consequential action, whether it is enabled and the SPECIFIC reason when it is not.

   Ground rules (spec §8, §9, P03):
   - The card is a real DSH card. Relations are the P02 contract: `parent`, `dependsOn` (BLOCKING), `links` (typed, NEVER blocking). The server (card-relations.js) re-validates
     every write and is the authority; the offers made here only keep the dropdowns from showing choices it would refuse. The pure picking rules are the ones of card-fields.js
     (parentCandidates / dependencyCandidates / parentAllowed / requiresParent), reused, not copied.
   - Control-plane-owned fields (head commit, definition of done, review, security, CI, deploy, run ids, retry counters, approval, cancelled, card_sha256) are READ-ONLY:
     the UI explains them, it never edits them.
   - Facts DSH has no record of (assignment, pool candidates, claim note, expected artifacts, QA verdict, review requirement, return handoff, Needs You) come from
     workItemFixture(card.id) and are marked `fixture: true` so the screen labels them "synthetic fixture". A missing record is "not recorded", never a pass.
   - Board Done is not approval, merge, deployment or release. Cancelled is not Done.

   No React, no window, no BoardUI import. The few vocabularies mirrored from src/host (legacy type map, link kinds, mandatory-handling words) are drift-guarded by
   tests/p03-card-detail.test.mjs against the server modules. */

import { ancestorIds, cardLabel, dependencyCandidates, descendantIds, domainOptions, isTopLevelType, parentAllowed, parentCandidates, relationPayload, requiresParent, typeOptions } from '../card-fields.js'
import { INBOX_FIXTURE } from './fixtures.js'
import { buildPath, toHash } from './routes.js'
import { DEFAULT_SCOPE } from './scope.js'
import { workItemFixture } from './work-item-fixtures.js'

/* ── vocabulary (mirrors of src/host; drift-guarded by the tests) ─────────────────────────────────────────────────────────────────────────────────────────── */

export const NOT_RECORDED = 'not recorded'
export const READ_ONLY_REASON = 'Set by the control plane from events; cannot be edited'
export const DONE_DISCLAIMER = 'Done on the Board is not approval, merge, deployment or release.'
export const FAST_SLOW_SENTENCE = 'Fast/Slow is runner metadata: it is never a safety waiver'
export const LINKS_NEVER_BLOCK = 'Links never block: they only record how cards relate. Only a blocking dependency can hold a card.'
export const CANCELLED_BLOCKER_REASON = 'a cancelled blocker never completes: remove or replace the edge'
export const MEMORY_UNVERIFIED_NOTE = 'No provider receipt exists, so a real review would be refused (memory_unverified).'
export const RETRY_CAP = 3
export const MAX_DEPENDENCIES = 20
export const MAX_LINKS = 30
export const MAX_DEPTH = 8
export const SECTION_LEVEL = 3
export const SECTION_IDS = Object.freeze(['summary', 'brief', 'relations', 'context', 'execution', 'evidence', 'advanced'])
export const SECTION_TITLES = Object.freeze({ summary: 'Summary', brief: 'Brief', relations: 'Relations', context: 'Context', execution: 'Execution', evidence: 'Evidence', advanced: 'Advanced' })

/** card-contract.js LEGACY_TYPE_MAP: the canonical kind each legacy DSH type is stored as. */
export const LEGACY_TYPE_MAP = Object.freeze({ requirement: 'story', dev: 'story', design: 'spike', test: 'story', ops: 'story' })
const KIND_LABEL = Object.freeze({ process: 'Process', campaign: 'Campaign', idea: 'Idea', epic: 'Epic', feature: 'Feature', story: 'Story', bug: 'Bug', spike: 'Spike', task: 'Task', request: 'Request' })
const ROOT_KINDS = Object.freeze(['pm_project', 'process', 'campaign'])

/** card-contract.js LINK_KINDS (label / inverse) plus a plain-words hint for each kind. */
export const LINK_KINDS = Object.freeze([
  Object.freeze({ id: 'relates_to', label: 'Relates to', inverse: 'Related to', hint: 'Just a reference: the two cards are related, nothing more.' }),
  Object.freeze({ id: 'discovered_from', label: 'Discovered from', inverse: 'Led to discovery of', hint: 'This card was found while working on the other card.' }),
  Object.freeze({ id: 'follow_on_of', label: 'Follow-on of', inverse: 'Followed on by', hint: 'This card continues work that the other card started.' }),
  Object.freeze({ id: 'duplicates', label: 'Duplicates', inverse: 'Duplicated by', hint: 'This card repeats the other card; the other one is the one to keep.' }),
  Object.freeze({ id: 'supersedes', label: 'Supersedes', inverse: 'Superseded by', hint: 'This card replaces the other card.' }),
])
export const LINK_KIND_IDS = Object.freeze(LINK_KINDS.map(entry => entry.id))
/** kind id -> plain-words hint. */
export const linkKindHints = Object.freeze(Object.fromEntries(LINK_KINDS.map(entry => [entry.id, entry.hint])))

export const STATE_LABEL = Object.freeze({ clarify: 'Pending Clarification', design: 'Pending Design', dev_ready: 'Pending Development', dev: 'In Development', review: 'Pending Review', test: 'Pending Testing', accept: 'Pending Acceptance', done: 'Done' })
export const BOARD_COLUMN_LABEL = Object.freeze({ backlog: 'Backlog', ready: 'Ready', in_progress: 'In progress', in_review: 'In review', blocked: 'Blocked', done: 'Done', cancelled: 'Cancelled' })
const BOARD_OF_STATE = Object.freeze({ clarify: 'backlog', design: 'backlog', dev_ready: 'ready', dev: 'in_progress', review: 'in_review', test: 'in_review', accept: 'in_review', done: 'done' })
export const PRIORITIES = Object.freeze([{ id: 'urgent', label: 'Urgent' }, { id: 'normal', label: 'Normal' }, { id: 'relaxed', label: 'Relaxed' }])
const SURFACE_LABEL = Object.freeze({ pm_project: 'Projects (the card sits under a project)', process: 'Processes (the card sits under a process)', campaign: 'Campaigns (a projection of the same Board, never a project)' })

/* ── tiny helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const text = value => String(value ?? '')
const list = value => (Array.isArray(value) ? value : [])
const isSha40 = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
const byId = (tasks, id) => list(tasks).find(entry => entry.id === id || (text(entry.code) !== '' && entry.code === id))
const codeOf = task => text(task?.code) || text(task?.id)
const isCancelled = task => task?.v8?.cancelled !== null && task?.v8?.cancelled !== undefined && task?.v8?.cancelled !== false
const isBlockedFlag = task => task?.blocked !== null && task?.blocked !== undefined && task?.blocked !== false
const stateLabelOf = (status, state) => list(state?.statuses).find(entry => entry.id === status)?.label ?? STATE_LABEL[status] ?? text(status)

/** `2026-12-13 19:21 UTC` for an epoch-millisecond value; '' when there is none. Deterministic (UTC), so tests and renders agree. */
export function formatAt(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return ''
  return `${new Date(value).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** Board column id of a card: the server's `board.column` when present, else derived from state and flags (the same mapping as workflow-engine.js projectionOf). */
export function boardColumnOf(task) {
  const given = text(task?.board?.column)
  if (given !== '') return given
  if (isCancelled(task)) return 'cancelled'
  if (isBlockedFlag(task)) return 'blocked'
  return BOARD_OF_STATE[text(task?.status)] ?? 'backlog'
}
export const boardColumnLabel = id => BOARD_COLUMN_LABEL[id] ?? text(id)

/** The canonical kind of a card, whether the card is stored with a legacy type, and the label shown for it ("Story (legacy requirement)"). */
export function kindInfo(type, itemTypes) {
  const raw = text(type)
  const entry = list(itemTypes).find(item => item.id === raw)
  const mapped = LEGACY_TYPE_MAP[raw] ?? entry?.canonical
  if (mapped !== undefined) {
    const canonical = list(itemTypes).find(item => item.id === mapped)?.label ?? KIND_LABEL[mapped] ?? mapped
    return { id: raw, canonical: mapped, legacy: true, label: `${canonical} (legacy ${raw})` }
  }
  return { id: raw, canonical: raw, legacy: false, label: entry?.label ?? KIND_LABEL[raw] ?? (raw === '' ? 'No kind' : raw) }
}

/** Root kind of a card (pm_project | process | campaign): the server's derived `rootType`, a root kind is its own root, anything else sits under a project. */
export function rootKindOf(task) {
  const own = kindInfo(task?.type, []).canonical
  if (own === 'process' || own === 'campaign') return own
  const explicit = text(task?.rootType ?? task?.v8?.root_type)
  return ROOT_KINDS.includes(explicit) ? explicit : 'pm_project'
}

function depthOf(tasks, task, guard = 0) {
  const kind = kindInfo(task?.type, []).canonical
  if (kind === 'process' || kind === 'campaign' || guard > MAX_DEPTH + 2) return 1
  const parent = text(task?.parent) === '' ? undefined : byId(tasks, task.parent)
  return (parent === undefined ? 1 : depthOf(tasks, parent, guard + 1)) + 1
}
function subtreeHeight(tasks, id, seen = new Set()) {
  if (seen.has(id) || seen.size > MAX_DEPTH + 2) return 1
  const next = new Set(seen).add(id)
  return 1 + Math.max(0, ...list(tasks).filter(task => text(task.parent) === id).map(child => subtreeHeight(tasks, child.id, next)))
}

/* ── cancelled ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** null for a card that is not cancelled; else the banner data. A cancelled card is NOT Done: its evidence and history are kept and nothing edits it. */
export function cancelledView(task) {
  if (!isCancelled(task)) return null
  const info = task.v8.cancelled === true ? {} : task.v8.cancelled
  return {
    title: 'Cancelled — not Done',
    by: text(info.by) || NOT_RECORDED,
    at: formatAt(info.at) || NOT_RECORDED,
    reason: text(info.reason) || NOT_RECORDED,
    kept: 'Evidence and history are kept. A cancelled card never moves again and is never counted as Done.',
    disabledReason: 'Cancelled — not Done: every edit control is disabled. Evidence and history are kept.',
  }
}

/* ── mandatory handling (security review) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/* Mirror of src/host/execution-policy.js FLAGS / HIGH_RISK. `always` triggers can never be switched off; the generic word "security" is the one optional trigger. */
const HANDLING_FLAGS = [
  { id: 'phi', re: /(^|[^a-z0-9])(phi|hipaa)([^a-z0-9]|$)/i, always: true },
  { id: 'security', re: /(^|[^a-z0-9])(security)([^a-z0-9]|$)/i, always: false },
  { id: 'migration', re: /(^|[^a-z0-9])((database|db|schema)[ _-]?migrations?)([^a-z0-9]|$)/i, always: true },
  { id: 'auth', re: /(^|[^a-z0-9])(auth|authn|authz|authentication|authorization|oauth|sso|login)([^a-z0-9]|$)/i, always: true },
  { id: 'harness', re: /(^|[^a-z0-9])(harness)([^a-z0-9]|$)/i, always: true },
]
const HIGH_RISK = /\b(schema|migration|auth|oauth|password|secret|credential|production|prod\b|billing|payment|phi|hipaa|delete data)/

/** Deterministic risk, as src/host/execution-policy.js riskOf: an explicit `low` never lowers a high-risk wording. */
export function riskOf(task) {
  const v8 = task?.v8 ?? {}
  if (['medium', 'high'].includes(v8.risk)) return v8.risk
  const hay = `${task?.title ?? ''} ${v8.card_goal ?? ''} ${list(v8.context_tags).join(' ')} ${list(task?.tags).join(' ')}`.toLowerCase()
  return HIGH_RISK.test(hay) ? 'high' : (v8.risk ?? 'low')
}

/**
 * Does the card owe the security review? { mandatory, required, reasons[] }. Mandatory = PHI / HIPAA, authentication / login, database migration, harness, high risk
 * (or a regulated project). `required` also covers the one optional trigger (the generic word "security") and the server's own `v8view.security_required`.
 */
export function isMandatoryHandling(task, state = {}) {
  const v8 = task?.v8 ?? {}
  const reasons = []
  const project = list(state?.config?.projects).find(entry => entry.id === text(task?.project))
  if (project?.project_regulated === true) reasons.push({ id: 'regulated', always: true, reason: 'the project is regulated' })
  const hay = [task?.title, v8.card_goal, ...list(task?.tags), ...list(v8.context_tags)].join(' ')
  for (const flag of HANDLING_FLAGS) {
    const hit = flag.re.exec(hay)
    if (hit !== null) reasons.push({ id: flag.id, always: flag.always, reason: `the card mentions "${text(hit[2] ?? hit[1] ?? flag.id).toLowerCase()}"` })
  }
  if (riskOf(task) === 'high') reasons.push({ id: 'high_risk', always: true, reason: 'the card is high risk' })
  const mandatory = reasons.some(entry => entry.always)
  return { mandatory, required: mandatory || reasons.length > 0 || task?.v8view?.security_required === true, reasons }
}

/* ── write set ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function globToRegExp(pattern) {
  let source = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]
    if (char === '*') { if (pattern[i + 1] === '*') { source += '.*'; i += 1 } else source += '[^/]*' } else if (char === '?') source += '[^/]'
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}
const normalizePath = file => text(file).trim().replace(/\\/g, '/').replace(/^\.\//, '')

/** Mirror of evidence-gates.js writeSetViolations: files outside the write set ([] when the set is empty = no restriction). */
export function writeSetViolations(writeSet, files) {
  const set = list(writeSet)
  if (set.length === 0) return []
  const inSet = file => {
    if (file.split('/').includes('..') || file.startsWith('/')) return false
    return set.some(pattern => (/[*?]/.test(pattern) ? globToRegExp(pattern).test(file) : (file === pattern || file.startsWith(`${pattern.replace(/\/$/, '')}/`))))
  }
  return list(files).map(normalizePath).filter(file => file !== '' && !inSet(file))
}

/* ── hierarchy offers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Parent offers for an EXISTING card. Valid parents only: the canonical matrix (card-fields parentCandidates / parentAllowed), never itself or a descendant, the same root
 * and project (a card cannot move between roots or projects), and within the depth ceiling. A process or campaign takes none; a kind that always needs a parent
 * (a task) must "Choose a parent card".
 */
export function validParents(task, tasks, itemTypes) {
  const type = text(task?.type)
  const topLevel = isTopLevelType(itemTypes, type)
  const required = !topLevel && requiresParent(itemTypes, type)
  const root = rootKindOf(task)
  const height = subtreeHeight(tasks, task?.id)
  const candidates = topLevel ? [] : parentCandidates(tasks, itemTypes, { type, selfId: text(task?.id) }).filter(parent => {
    const sameProject = text(task?.project) === '' || text(parent.project) === '' || text(task.project) === text(parent.project)
    return sameProject && rootKindOf(parent) === root && depthOf(tasks, parent) + height <= MAX_DEPTH
  })
  const entries = candidates.map(parent => ({ id: parent.id, code: codeOf(parent), title: text(parent.title), label: cardLabel(parent), kind: kindInfo(parent.type, itemTypes).label, status: text(parent.status), cancelled: isCancelled(parent) }))
  const own = text(task?.parent) === '' ? undefined : byId(tasks, task.parent)
  const currentValid = own === undefined || candidates.some(parent => parent.id === own.id)
  const hint = topLevel
    ? 'A process or campaign is a root: it takes no parent.'
    : (required
      ? (entries.length === 0 ? 'This kind always sits under another card (a feature, story, process, campaign or request), and none is available in this project and root.' : 'This kind always sits under another card: choose a parent card.')
      : (entries.length === 0 ? 'No card of an allowed kind to nest under in this project and root.' : 'Optional: this kind may also sit directly under its project.'))
  return {
    topLevel, required, hint, candidates: entries, root,
    placeholder: required ? 'Choose a parent card' : 'No parent',
    current: own === undefined ? null : { id: own.id, code: codeOf(own), label: cardLabel(own), kind: kindInfo(own.type, itemTypes).label, status: text(own.status) },
    currentValid,
    needsChoice: required && own === undefined,
    currentWarning: own !== undefined && !currentValid ? `${cardLabel(own)} is not an allowed parent for this kind any more (placement rules); pick a valid one.` : '',
  }
}

/** Kind choices for an existing card: creatable kinds (+ its own legacy kind). A kind is disabled, WITH the reason, when the current placement would be refused. */
export function typeChoices(task, tasks, itemTypes) {
  const own = text(task?.type)
  const parent = text(task?.parent) === '' ? undefined : byId(tasks, task.parent)
  const children = list(tasks).filter(child => text(child.parent) === text(task?.id))
  return typeOptions(itemTypes, own).filter(entry => entry.id !== 'request' || entry.id === own).map(entry => {
    let reason = ''
    if (entry.id !== own) {
      if (entry.isRoot === true || isTopLevelType(itemTypes, entry.id)) reason = parent === undefined ? '' : 'a root kind cannot sit under a parent card'
      else if (parent !== undefined && !parentAllowed(itemTypes, entry.id, parent.type)) reason = `not allowed under ${cardLabel(parent)}`
      else if (parent === undefined && requiresParent(itemTypes, entry.id)) reason = 'always needs a parent card first'
      else if (parent === undefined && !list(itemTypes).find(item => item.id === entry.id)?.parents?.includes(rootKindOf(task))) reason = `not allowed directly under its ${rootKindOf(task)} root`
      if (reason === '') {
        const stranded = children.filter(child => !parentAllowed(itemTypes, child.type, entry.id))
        if (stranded.length > 0) reason = `would strand ${stranded.length} child card(s)`
      }
    }
    return { id: entry.id, label: entry.label, disabled: reason !== '', reason }
  })
}

/** Domain select data: the renamable LABEL is shown, the stable KEY (registry id) is submitted (the server accepts either). A value not in the registry stays shown "(legacy)". */
export function domainChoices(task, domains) {
  const registry = list(domains)
  const find = ref => registry.find(entry => entry.id === ref) ?? registry.find(entry => text(entry.name).toLowerCase() === text(ref).toLowerCase())
  const options = domainOptions(registry, text(task?.domain)).map(option => {
    const found = find(option.value)
    return found === undefined
      ? { value: option.value, label: registry.length === 0 ? text(option.value) : `${text(option.value)} (legacy)`, legacy: registry.length > 0 }
      : { value: found.id, label: found.status === 'archived' ? `${found.name} (archived)` : found.name, legacy: false }
  })
  const current = find(text(task?.domainKey) || text(task?.domain))
  return { options, value: current?.id ?? text(task?.domain), key: text(task?.domainKey) || current?.id || '', label: current?.name ?? text(task?.domain), legacy: registry.length > 0 && text(task?.domain) !== '' && current === undefined }
}

/* ── blocking dependencies ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** One row per blocker: the board column as text and whether it is open. Missing and CANCELLED blockers are OPEN (fail-closed), with the reason. */
export function blockerRows(task, tasks, state = {}) {
  return list(task?.dependsOn).map(id => {
    const blocker = byId(tasks, id)
    if (blocker === undefined) return { id, code: '', label: `${id} (unknown card)`, columnLabel: 'unknown', stateLabel: 'unknown', open: true, reason: 'missing', explanation: 'This blocker does not exist: it stays open until the edge is removed or replaced.' }
    const cancelled = isCancelled(blocker)
    const done = blocker.status === 'done' && !cancelled
    return {
      id: blocker.id, code: codeOf(blocker), label: cardLabel(blocker), columnLabel: boardColumnLabel(boardColumnOf(blocker)), stateLabel: stateLabelOf(blocker.status, state),
      open: !done, reason: cancelled ? 'cancelled' : (done ? 'done' : 'not_done'),
      explanation: cancelled ? `Open: ${CANCELLED_BLOCKER_REASON}.` : (done ? 'Not holding this card: the blocker is Done.' : 'Open: this card cannot be claimed until the blocker is Done.'),
    }
  })
}

/**
 * Cards offered by the "add a blocking card" select: card-fields dependencyCandidates (no self, no ancestor, no card that already depends on this one = no cycle),
 * minus the ones already chosen and minus CANCELLED cards (a cancelled blocker never completes, so adding one would hold the card forever).
 */
export function dependencyOptions(task, tasks) {
  const chosen = new Set(list(task?.dependsOn))
  const all = dependencyCandidates(list(tasks), { selfId: text(task?.id), parentId: text(task?.parent) }).filter(entry => !chosen.has(entry.id))
  const cancelled = all.filter(isCancelled)
  return {
    options: all.filter(entry => !isCancelled(entry)).map(entry => ({ id: entry.id, code: codeOf(entry), label: cardLabel(entry), columnLabel: boardColumnLabel(boardColumnOf(entry)) })),
    excludedCancelled: cancelled.map(entry => entry.id),
    full: chosen.size >= MAX_DEPENDENCIES,
    note: chosen.size >= MAX_DEPENDENCIES ? `A card can depend on at most ${MAX_DEPENDENCIES} others.` : 'Not offered: this card, its parents, any card that already depends on it (a cycle) and cancelled cards.',
  }
}

/** Cards that THIS card blocks (the incoming side of dependsOn). */
export function blockedByThisCard(task, tasks) {
  return list(tasks).filter(entry => list(entry.dependsOn).includes(task?.id)).map(entry => ({ id: entry.id, code: codeOf(entry), label: cardLabel(entry), columnLabel: boardColumnLabel(boardColumnOf(entry)) }))
}

/* ── typed links ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Links of OTHER cards that point at this one, with the inverse label ("Followed on by"). */
export function incomingLinks(task, tasks, linkKinds = LINK_KINDS) {
  const kinds = list(linkKinds).length > 0 ? linkKinds : LINK_KINDS
  const inverse = Object.fromEntries(kinds.map(kind => [kind.id, kind.inverse]))
  const out = []
  for (const other of list(tasks)) {
    if (other.id === task?.id) continue
    for (const link of list(other.links)) if (link.target === task?.id || (text(task?.code) !== '' && link.target === task.code)) out.push({ kind: link.kind, label: inverse[link.kind] ?? link.kind, from: { id: other.id, code: codeOf(other), label: cardLabel(other) } })
  }
  return out
}

/** Targets a link may point at: any other card (cancelled ones included: a link never blocks, so it can record a cancelled card). */
export function linkTargets(task, tasks) {
  return list(tasks).filter(entry => entry.id !== task?.id).sort((a, b) => codeOf(a).localeCompare(codeOf(b), 'en', { numeric: true })).map(entry => ({ id: entry.id, code: codeOf(entry), label: cardLabel(entry) }))
}

/** May this {kind,target} be added? Mirrors checkLinks: known kind, an existing other card, no duplicate, at most MAX_LINKS. */
export function linkAddCheck(task, tasks, candidate) {
  const links = list(task?.links)
  if (!LINK_KIND_IDS.includes(text(candidate?.kind))) return { ok: false, reason: 'Pick a link type.' }
  if (text(candidate?.target) === '') return { ok: false, reason: 'Pick the card to link to.' }
  if (candidate.target === task?.id) return { ok: false, reason: 'A card cannot link to itself.' }
  if (byId(tasks, candidate.target) === undefined) return { ok: false, reason: 'That card does not exist.' }
  if (links.some(link => link.kind === candidate.kind && link.target === candidate.target)) return { ok: false, reason: 'This link already exists.' }
  if (links.length >= MAX_LINKS) return { ok: false, reason: `A card can have at most ${MAX_LINKS} links.` }
  return { ok: true, reason: '' }
}

/** The patches the relation controls send (same payload helper as the drawer / New card forms). */
export const dependsOnPatch = ids => relationPayload({ dependsOn: list(ids) })
export const linksPatch = links => relationPayload({ links: list(links).map(link => ({ kind: text(link.kind), target: text(link.target) })) })

/** "Related links" as the workbook has it: typed links + v8 related_links + the refs of the card's artifacts. Read-only aggregate. */
export function relatedLinksAggregate(task, tasks) {
  const out = []
  for (const link of list(task?.links)) {
    const target = byId(tasks, link.target)
    out.push({ source: 'link', kind: link.kind, label: LINK_KINDS.find(entry => entry.id === link.kind)?.label ?? text(link.kind), target: link.target, targetLabel: target === undefined ? `${link.target} (unknown card)` : cardLabel(target) })
  }
  for (const id of list(task?.v8?.related_links)) {
    if (list(task?.links).some(link => link.target === id)) continue
    const target = byId(tasks, id)
    out.push({ source: 'related_links', kind: '', label: 'Related card', target: id, targetLabel: target === undefined ? `${id} (unknown card)` : cardLabel(target) })
  }
  for (const artifact of list(task?.artifacts)) {
    const ref = typeof artifact === 'string' ? artifact : text(artifact?.ref)
    out.push({ source: 'artifact', kind: '', label: typeof artifact === 'string' ? 'Artifact' : (text(artifact?.title) || 'Artifact'), target: ref, targetLabel: ref === '' ? 'no link recorded' : ref })
  }
  return out
}

/* ── brief ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The brief can be edited only in Pending Clarification / Pending Design (the server refuses it later: the card is then locked by its SHA-256). */
export function briefEditable(task, { readOnly = false } = {}) {
  if (isCancelled(task)) return { editable: false, reason: cancelledView(task).disabledReason }
  if (readOnly) return { editable: false, reason: 'Read-only view: you cannot edit this card.' }
  if (['clarify', 'design'].includes(text(task?.status))) return { editable: true, reason: '' }
  return { editable: false, reason: `The brief is locked after Pending Design (the card is bound by its SHA-256): this card is in ${STATE_LABEL[task?.status] ?? text(task?.status)}.` }
}

const boundaryText = value => (Array.isArray(value) ? value.map(text).join('; ') : text(value))

/** The text drafts the brief form starts from (one criterion per line; boundaries are one text per key). */
export function briefDraft(task) {
  const v8 = task?.v8 ?? {}
  return {
    card_goal: text(v8.card_goal),
    acceptance: list(v8.acceptance_criteria).map(item => text(item?.text ?? item)).join('\n'),
    always: boundaryText(v8.boundaries?.always), ask: boundaryText(v8.boundaries?.ask), never: boundaryText(v8.boundaries?.never),
  }
}

/** The patch the brief save sends: FLAT v8 keys exactly as the drawer's saveV8Brief builds them (the server also accepts them nested under `v8`). */
export function briefPatch(draft) {
  const lines = value => text(value).split('\n').map(item => item.trim()).filter(Boolean)
  return {
    card_goal: text(draft?.card_goal).trim(),
    acceptance_criteria: lines(draft?.acceptance),
    boundaries: { always: text(draft?.always).trim(), ask: text(draft?.ask).trim(), never: text(draft?.never).trim() },
  }
}

/* ── evidence ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function reviewRow(v8, fixture) {
  const review = v8.review
  const head = text(v8.head_commit_sha)
  if (review !== null && review !== undefined) {
    if (review.voided === true) return { id: 'review', state: 'void', text: `Independent review ${text(review.verdict)} was voided: the head commit moved after it.`, detail: '', sha: text(review.head_commit_sha) }
    const current = isSha40(head) && review.head_commit_sha === head
    return { id: 'review', state: current ? 'recorded' : 'stale', text: `Independent review: ${text(review.verdict)} for ${current ? 'this exact head commit' : 'an older commit (not the current head)'}`, detail: [text(review.reviewer_agent) && `reviewer ${review.reviewer_agent}`, formatAt(review.at)].filter(Boolean).join(' · '), sha: text(review.head_commit_sha) }
  }
  if (fixture?.review !== undefined) {
    return { id: 'review', state: 'outstanding', text: `Independent review: ${fixture.review.state}. ${fixture.review.required}`, detail: `${MEMORY_UNVERIFIED_NOTE} Nothing here claims otherwise.`, fixture: true }
  }
  return { id: 'review', state: 'not_recorded', text: `Independent review: ${NOT_RECORDED}`, detail: 'A review is recorded only by the control plane, for the exact head commit, by a different agent and model family with provider memory proven off.' }
}

function verdictRow(id, label, evidence, head) {
  if (evidence === null || evidence === undefined) return { id, state: 'not_recorded', text: `${label}: ${NOT_RECORDED}`, detail: '' }
  if (evidence.voided === true) return { id, state: 'void', text: `${label} ${text(evidence.verdict)} was voided: the head commit moved after it.`, detail: '', sha: text(evidence.head_commit_sha) }
  const current = isSha40(head) && evidence.head_commit_sha === head
  return { id, state: current ? 'recorded' : 'stale', text: `${label}: ${text(evidence.verdict)} for ${current ? 'this exact head commit' : 'an older commit (not the current head)'}`, detail: formatAt(evidence.at), sha: text(evidence.head_commit_sha) }
}

/** Needs You decisions for a card: the Inbox fixture items that point at it, plus the card's own fixture question (synthetic fixture). */
export function needsYouFor(task, fixture) {
  const items = INBOX_FIXTURE.filter(item => item.kind === 'decision' && item.workItemId === task?.id).map(item => ({ id: item.id, inboxItem: item.id, title: item.title, state: item.state, fixture: true }))
  const own = fixture?.needsYou
  if (own !== undefined && !items.some(item => item.inboxItem === own.inboxItem && item.title === own.question)) items.push({ id: own.id, inboxItem: own.inboxItem, title: own.question, state: own.state, fixture: true })
  return items
}

/** Inbox route (Needs You tab, optionally one item) inside the card's scope. */
export function inboxPath(route, itemId = '') {
  return buildPath({ workspaceId: route?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: route?.locationId ?? DEFAULT_SCOPE.locationId, surfaceId: 'inbox', query: { tab: 'needs-you', ...(itemId === '' ? {} : { item: itemId }) } })
}
export const inboxHref = (route, itemId) => toHash(inboxPath(route, itemId))

function evidenceModel(task, tasks, fixture, state, route) {
  const v8 = task.v8 ?? {}
  const head = text(v8.head_commit_sha)
  const headValid = isSha40(head)
  const dod = text(v8.dod_gate?.status)
  const dodRecorded = dod !== '' && dod !== 'Not Checked'
  const ci = v8.ci ?? {}
  const ciRecorded = text(ci.status) !== '' || ci.e2e_passed === true
  const deploy = v8.deploy ?? null
  const testUrl = text(ci.test_deploy_url) || text(deploy?.url)
  const handling = isMandatoryHandling(task, state)
  const changed = list(task.coding?.files).map(file => text(file?.path ?? file)).filter(Boolean)
  const writeSet = list(v8.write_set)
  const violations = writeSetViolations(writeSet, changed)
  const rows = [
    { id: 'head', label: 'Head commit', state: headValid ? 'recorded' : 'not_recorded', sha: headValid ? head : '', text: headValid ? 'Exact head commit (40 hex, copyable in full)' : `Head commit: ${head === '' ? NOT_RECORDED : `${head} is not a full 40-character SHA`}`, detail: '' },
    { id: 'dod', label: 'Definition of done', state: dodRecorded ? 'recorded' : 'not_recorded', text: dodRecorded ? `Definition of done: ${dod}${text(v8.dod_gate?.ref) === '' ? '' : ` (${v8.dod_gate.ref})`}` : `Definition of done: ${NOT_RECORDED}`, detail: '' },
    fixture?.qa === undefined
      ? { id: 'qa', label: 'QA verdict', state: 'not_recorded', text: `QA verdict: ${NOT_RECORDED}`, detail: '' }
      : { id: 'qa', label: 'QA verdict', state: 'recorded', fixture: true, text: `QA verdict: ${fixture.qa.verdict}`, detail: `${fixture.qa.note}`, hash: text(fixture.qa.boundTo) },
    { label: 'Independent review', ...reviewRow(v8, fixture) },
    { label: 'Security verdict', ...verdictRow('security', 'Security verdict', v8.security, head) },
    { id: 'ci', label: 'CI / E2E', state: ciRecorded ? 'recorded' : 'not_recorded', text: ciRecorded ? `CI: ${text(ci.status) || NOT_RECORDED} · E2E: ${ci.e2e_passed === true ? 'passed' : 'not recorded as passed'}` : `CI / E2E: ${NOT_RECORDED}`, detail: ciRecorded && ci.head_commit_sha !== head ? 'Bound to a commit other than the current head: not current evidence.' : '', sha: text(ci.head_commit_sha) },
    { id: 'deploy', label: 'TEST deployment', state: deploy !== null || testUrl !== '' ? 'recorded' : 'not_recorded', text: deploy !== null ? `TEST deployment: ${text(deploy.state)}${testUrl === '' ? '' : ` · ${testUrl}`}` : (testUrl !== '' ? `TEST deployment URL: ${testUrl}` : `TEST deployment: ${NOT_RECORDED}`), detail: '' },
    { id: 'approval', label: 'Human Gate decision', state: v8.approval === null || v8.approval === undefined ? 'not_recorded' : 'recorded', text: v8.approval === null || v8.approval === undefined ? `Human Gate decision: ${NOT_RECORDED}` : `Human Gate decision by ${text(v8.approval.reviewed_by) || 'a person'}${text(v8.approval.note) === '' ? '' : `: ${v8.approval.note}`}`, detail: formatAt(v8.approval?.at) },
  ]
  const needsYou = needsYouFor(task, fixture).map(item => ({ ...item, href: inboxHref(route, item.inboxItem), path: inboxPath(route, item.inboxItem) }))
  return {
    rows, needsYou, writeSet, changedPaths: changed, violations,
    changedText: changed.length === 0 ? `Changed paths: ${NOT_RECORDED} on this card (the control plane reads them from git when a build is submitted).` : `${changed.length} changed path(s) · ${violations.length === 0 ? (writeSet.length === 0 ? 'no write set is set, so no restriction' : 'all inside the write set') : `${violations.length} outside the write set`}`,
    writeSetText: writeSet.length === 0 ? 'Allowed write set: none set (no restriction)' : `Allowed write set: ${writeSet.length} pattern(s)`,
    securityOwed: handling.required && !(rowsHaveCurrentSecurity(v8, head)),
    notRecorded: rows.filter(row => row.state === 'not_recorded' || row.state === 'void' || row.state === 'stale').map(row => row.id),
    disclaimer: DONE_DISCLAIMER,
    retryNote: 'A new head commit voids every review, security verdict, CI result and TEST deployment recorded for the old one.',
  }
}
const rowsHaveCurrentSecurity = (v8, head) => v8.security !== null && v8.security !== undefined && v8.security.verdict === 'PASS' && v8.security.voided !== true && isSha40(head) && v8.security.head_commit_sha === head

/* ── execution ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function executionModel(task, fixture, state) {
  const v8 = task.v8 ?? {}
  const view = task.v8view ?? {}
  const lane = text(view.execution_lane) || text(v8.execution_lane)
  const handling = isMandatoryHandling(task, state)
  const assignment = fixture?.assignment
  const candidates = list(assignment?.candidates).map(entry => ({ id: entry.id, state: entry.state, detail: entry.detail, selected: entry.id === assignment.selected }))
  const runId = text(fixture?.claim?.runId) || text(v8.run_id)
  const retryLeft = Number.isFinite(Number(view.retry_budget_left)) ? Number(view.retry_budget_left) : Math.max(0, RETRY_CAP - (Number(v8.retry_count) || 0))
  return {
    assignment: assignment === undefined
      ? { fixture: false, mode: 'not_recorded', text: `Assignment: ${NOT_RECORDED}. DSH routes by role and domain${text(task.owner) === '' ? '' : `; owner on the card: ${task.owner}`}.`, candidates: [] }
      : { fixture: true, mode: assignment.mode, text: assignment.mode === 'pool' ? `Pool assignment: ${assignment.pool}${assignment.selected ? ` · selected ${assignment.selected}` : ' · no builder selected yet'}` : `Direct assignment: ${assignment.agent}`, candidates, pool: text(assignment.pool) },
    claim: { runId, fixture: fixture?.claim !== undefined, note: text(fixture?.claim?.note) || (runId === '' ? `No active claim or run: ${NOT_RECORDED}.` : ''), fenced: fixture?.claim?.fenced === true },
    lane: lane === '' ? 'not set (decided by the control plane)' : lane, laneSentence: FAST_SLOW_SENTENCE,
    securityReview: handling.mandatory ? { line: 'Required security review: yes (mandatory)', mandatory: true, reasons: handling.reasons.map(entry => entry.reason) }
      : (handling.required ? { line: 'Required security review: yes (optional trigger: the generic "security" wording)', mandatory: false, reasons: handling.reasons.map(entry => entry.reason) } : { line: 'Required security review: no trigger found in the card text', mandatory: false, reasons: [] }),
    job: text(view.current_job_id) || text(v8.current_job_id) || NOT_RECORDED,
    runState: text(v8.run_state) || 'Idle',
    retryBudgetLeft: retryLeft, retryCount: Number(v8.retry_count) || 0, retryCap: RETRY_CAP,
    failureReasons: list(v8.failure_reasons).map(text),
    returnHandoff: fixture?.returnHandoff === undefined ? null : { ...fixture.returnHandoff, fixture: true },
    flag: fixture?.flag === undefined ? '' : text(fixture.flag),
    waiting: fixture?.waiting === undefined ? '' : text(fixture.waiting),
  }
}

/* ── actions ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Every consequential action with its enabled flag and, when disabled, the SPECIFIC reason. Evidence and blockers always come before these in the screen. */
export function actionsFor(task, tasks, state, fixture, { readOnly = false } = {}) {
  const v8 = task.v8 ?? {}
  const status = text(task.status)
  const cancelled = cancelledView(task)
  const head = text(v8.head_commit_sha)
  const gate = (reason) => ({ enabled: false, reason })
  const open = blockerRows(task, tasks, state).filter(row => row.open)
  const evidence = evidenceModel(task, tasks, fixture, state, null)
  const common = cancelled !== null ? cancelled.disabledReason : (readOnly ? 'Read-only view: you cannot act on this card.' : '')
  const make = (id, label, consequence, outcome) => ({ id, label, consequence, ...(common !== '' ? gate(common) : outcome) })
  const actions = []

  actions.push(make('open_needs_you', 'Open the Needs You item', 'Opens the decision in Command; nothing is decided from here.',
    evidence.needsYou.length > 0 ? { enabled: true, reason: '' } : gate('No Needs You item is recorded for this card.')))

  let review
  if (status !== 'review') review = gate(`A review is requested only in Pending Review; this card is in ${STATE_LABEL[status] ?? status}.`)
  else if (open.length > 0) review = gate(`Blocked by ${open.length} open blocking card(s): ${open.map(row => row.code || row.id).join(', ')}.`)
  else if (!isSha40(head)) review = gate('No exact 40-character head commit is recorded, so a review has nothing to bind to.')
  else if (text(v8.dod_gate?.status) !== 'Passed') review = gate('The definition of done is not recorded as Passed.')
  else if (rowsHaveReview(v8, head)) review = gate('An independent review is already recorded for this exact head commit.')
  else if (fixture?.review !== undefined) review = gate(MEMORY_UNVERIFIED_NOTE)
  else review = { enabled: true, reason: '' }
  actions.push(make('request_review', 'Request independent review', 'Asks the control plane to run a review on the exact head commit (a different agent and model family, provider memory proven off).', review))

  let gateOutcome
  const missing = evidence.rows.filter(row => ['head', 'dod', 'ci', 'deploy'].includes(row.id) && row.state !== 'recorded').map(row => row.label)
  if (status !== 'accept') gateOutcome = gate(`The Human Gate opens only in Pending Acceptance, after CI and the Test-Env E2E pass on the exact head commit and TEST has a recorded deployment. This card is in ${STATE_LABEL[status] ?? status}.`)
  else if (missing.length > 0) gateOutcome = gate(`Evidence not recorded: ${missing.join(', ')}.`)
  else gateOutcome = { enabled: true, reason: '' }
  actions.push(make('open_human_gate', 'Open the Human Gate', 'Shows the gate where a person decides; Board Done still is not approval, merge, deployment or release.', gateOutcome))

  if (isBlockedFlag(task)) {
    actions.push(make('unblock', 'Clear the Blocked flag', 'The card stays where it is; the blocker itself is not resolved by this.', { enabled: true, reason: '' }))
  } else {
    actions.push(make('block', 'Mark Blocked', 'Holds the card in its state until a person says how to continue.',
      status === 'done' ? gate('A Done card cannot be marked Blocked; reopen it first.') : { enabled: true, reason: '' }))
  }

  actions.push(make('cancel', 'Cancel this card (not Done)', 'Keeps the card with its evidence and history; a cancelled card never moves again.',
    status === 'done' ? gate('A Done card cannot be cancelled.') : { enabled: true, reason: '' }))
  return actions
}
const rowsHaveReview = (v8, head) => v8.review !== null && v8.review !== undefined && v8.review.voided !== true && isSha40(head) && v8.review.head_commit_sha === head

/* ── header line ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The one-line "what is blocking / what is next". tone: cancelled | blocked | waiting | next | done. */
export function blockerLine(task, tasks, state, fixture) {
  const cancelled = cancelledView(task)
  if (cancelled !== null) return { tone: 'cancelled', text: `Cancelled — not Done. ${cancelled.reason === NOT_RECORDED ? '' : `${cancelled.reason} `}Evidence and history are kept.`.replace(/\s+/g, ' ').trim() }
  const status = text(task.status)
  const rows = blockerRows(task, tasks, state).filter(row => row.open)
  const reason = text(task.blocked?.reason) || text(task.blockedReason)
  if (isBlockedFlag(task)) {
    const needs = needsYouFor(task, fixture)
    return { tone: 'blocked', text: `Blocked${reason === '' ? '' : `: ${reason}`}${needs.length > 0 ? ' Next: a person answers in Command (Needs You).' : ''}`.replace(/\s+/g, ' ').trim() }
  }
  if (rows.length > 0) return { tone: 'waiting', text: `Waiting for ${rows.length} blocking card(s): ${rows.map(row => `${row.code || row.id} (${row.columnLabel}${row.reason === 'cancelled' ? ', cancelled' : ''})`).join(', ')}. Next: finish the blocker, or remove or replace the edge.` }
  const next = {
    clarify: 'Next: write the brief (goal and acceptance criteria).',
    design: 'Next: design review before development.',
    dev_ready: 'Next: an agent claims the card.',
    dev: 'Next: the builder submits the exact head commit with its evidence.',
    review: fixture?.review !== undefined ? `Next: independent review is outstanding. ${MEMORY_UNVERIFIED_NOTE}` : 'Next: independent review on the exact head commit.',
    test: 'Next: CI and the Test-Env E2E on the exact head commit.',
    accept: 'Next: a person decides at the Human Gate.',
    done: DONE_DISCLAIMER,
  }[status] ?? `Next: ${NOT_RECORDED}.`
  return { tone: status === 'done' ? 'done' : 'next', text: next }
}

/* ── the model ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The whole screen as one plain object.
 * @param {object} task        the DSH card (GET /studio-api/state tasks[])
 * @param {object[]} tasks     every card (relations are resolved against it)
 * @param {object} state       { itemTypes, linkKinds, statuses, config: { domains, projects, v8 }, releases }
 * @param {object|null} fixture  workItemFixture(task.id): synthetic facts DSH has no record of (null when there is none)
 * @param {{ readOnly?: boolean, route?: object }} options
 */
export function cardDetailModel(task, tasks, state = {}, fixture = null, { readOnly = false, route = null } = {}) {
  const itemTypes = list(state?.itemTypes)
  const domains = list(state?.config?.domains ?? state?.domains)
  const v8 = task.v8 ?? {}
  const kind = kindInfo(task.type, itemTypes)
  const cancelled = cancelledView(task)
  const column = boardColumnOf(task)
  const rows = blockerRows(task, tasks, state)
  const openRows = rows.filter(row => row.open)
  const inReview = ['review', 'test', 'accept'].includes(text(task.status))
  const blocked = isBlockedFlag(task) || openRows.length > 0
  const editReason = cancelled !== null ? cancelled.disabledReason : (readOnly ? 'Read-only view: you cannot edit this card.' : '')
  const needsYou = needsYouFor(task, fixture)
  const handling = isMandatoryHandling(task, state)
  const parents = validParents(task, tasks, itemTypes)
  const children = list(tasks).filter(entry => text(entry.parent) === task.id).map(entry => ({ id: entry.id, code: codeOf(entry), label: cardLabel(entry), kind: kindInfo(entry.type, itemTypes).label, columnLabel: boardColumnLabel(boardColumnOf(entry)), cancelled: isCancelled(entry) }))
  const ancestors = ancestorIds(list(tasks), task.id).map(id => byId(tasks, id)).filter(Boolean)
  const levelOf = entry => depthOf(tasks, entry)
  const depth = depthOf(tasks, task)
  const descendants = descendantIds(list(tasks), task.id)
  const incoming = incomingLinks(task, tasks, state?.linkKinds)
  const related = relatedLinksAggregate(task, tasks)
  const evidence = evidenceModel(task, tasks, fixture, state, route)
  const execution = executionModel(task, fixture, state)
  const domain = domainChoices(task, domains)
  const brief = briefEditable(task, { readOnly })
  const criteria = list(v8.acceptance_criteria).map((item, index) => ({ id: text(item?.id) || `ac-${index + 1}`, text: text(item?.text ?? item) }))
  const epicAncestor = ancestors.find(entry => kindInfo(entry.type, itemTypes).canonical === 'epic')
  const laneName = execution.lane
  const release = text(task.releaseId) === '' ? null : (list(state?.releases).find(entry => entry.id === task.releaseId) ?? { id: task.releaseId })
  const line = blockerLine(task, tasks, state, fixture)
  const incomplete = evidence.rows.filter(row => row.state !== 'recorded').length

  const summaries = {
    summary: `${kind.label} · ${boardColumnLabel(column)} · ${text(task.priority) || 'normal'} priority`,
    brief: `${text(v8.card_goal) === '' ? 'no goal' : '1 goal'} · ${criteria.length} acceptance criteri${criteria.length === 1 ? 'on' : 'a'}${brief.editable ? '' : ' · locked'}`,
    relations: `${text(task.parent) === '' ? 'no parent' : '1 parent'} · ${children.length} child${children.length === 1 ? '' : 'ren'} · ${rows.length} blocking (${openRows.length} open) · ${list(task.links).length + incoming.length} link${list(task.links).length + incoming.length === 1 ? '' : 's'}`,
    context: `domain ${domain.label === '' ? 'none' : domain.label} · ${list(v8.context_tags).length} tag${list(v8.context_tags).length === 1 ? '' : 's'}`,
    execution: `${laneName.startsWith('not set') ? 'lane not set' : laneName} · ${execution.assignment.mode === 'not_recorded' ? 'assignment not recorded' : execution.assignment.mode} · ${execution.claim.runId === '' ? 'no active run' : `run ${execution.claim.runId}`}`,
    evidence: `${evidence.rows.length - incomplete} of ${evidence.rows.length} recorded · ${incomplete} not recorded or outstanding${needsYou.length > 0 ? ` · ${needsYou.length} Needs You` : ''}`,
    advanced: 'control-plane fields · read-only',
  }
  const open = {
    summary: true,
    brief: false,
    relations: blocked || inReview || cancelled !== null,
    context: false,
    execution: false,
    evidence: blocked || inReview || cancelled !== null,
    advanced: false,
  }

  const markers = []
  if (cancelled !== null) markers.push({ id: 'cancelled', label: 'Cancelled — not Done', tone: 'cancelled' })
  if (isBlockedFlag(task)) markers.push({ id: 'blocked', label: 'Blocked', tone: 'blocked' })
  if (openRows.length > 0) markers.push({ id: 'dependency', label: `Dependency blocked (${openRows.length} open)`, tone: 'waiting' })
  if (needsYou.length > 0) markers.push({ id: 'needs_you', label: 'Needs You', tone: 'attention', fixture: true })
  if (handling.mandatory) markers.push({ id: 'security', label: 'Mandatory security review', tone: 'attention' })

  return {
    id: task.id, code: codeOf(task), title: text(task.title), readOnly, editReason, cancelled,
    header: { code: codeOf(task), id: task.id, title: text(task.title), kind, kindText: kind.label, column: { id: column, label: boardColumnLabel(column) }, state: { id: text(task.status), label: stateLabelOf(task.status, state) }, markers, line },
    sections: SECTION_IDS.map(id => ({ id, title: SECTION_TITLES[id], level: SECTION_LEVEL, summary: summaries[id], defaultOpen: open[id] })),
    summary: {
      title: text(task.title), kind, project: text(task.project) || NOT_RECORDED, priority: text(task.priority) || 'normal', owner: text(task.owner),
      release: release === null ? 'not in a release' : text(release.version) || text(release.name) || release.id,
      parent: parents.current, parents, typeChoices: typeChoices(task, tasks, itemTypes),
      typeEditable: cancelled === null && !readOnly && !kind.legacy && kind.canonical !== 'request' && itemTypes.length > 0,
      typeReason: kind.legacy ? `Legacy type: it is shown as ${kind.label} and is not edited here.` : (kind.canonical === 'request' ? 'A request becomes another kind only through the intake function.' : ''),
      domain, priorities: PRIORITIES, doneNote: text(task.status) === 'done' ? DONE_DISCLAIMER : '',
    },
    brief: {
      ...brief, goal: text(v8.card_goal), criteria, boundaries: { always: boundaryText(v8.boundaries?.always), ask: boundaryText(v8.boundaries?.ask), never: boundaryText(v8.boundaries?.never) },
      deliverables: list(v8.deliverables).map(item => text(item?.title ?? item?.name ?? item)).concat(list(task.artifacts).map(item => (typeof item === 'string' ? item : text(item?.title)))).filter(Boolean),
      expectedArtifacts: list(fixture?.expectedArtifacts).map(item => ({ ...item, fixture: true })), draft: briefDraft(task),
      deliverablesNote: 'Deliverables are registered as artifacts on the card; they are not edited in the brief.',
    },
    relations: {
      parent: parents.current, parentTrail: ancestors.map(entry => ({ id: entry.id, code: codeOf(entry), label: cardLabel(entry), level: levelOf(entry), kind: kindInfo(entry.type, itemTypes).label })),
      level: depth, levelText: `Level ${depth} (the root counts as level 1; at most ${MAX_DEPTH})`, root: parents.root, rootLabel: SURFACE_LABEL[parents.root], children, descendantCount: descendants.length,
      dependencies: { rows, open: openRows.length, options: dependencyOptions(task, tasks), blocks: blockedByThisCard(task, tasks), editable: editReason === '', statement: 'Blocking dependencies hold this card: it cannot be claimed until every blocker is Done.' },
      links: { outgoing: list(task.links).map(link => ({ kind: link.kind, label: LINK_KINDS.find(entry => entry.id === link.kind)?.label ?? text(link.kind), hint: linkKindHints[link.kind] ?? '', target: link.target, targetLabel: byId(tasks, link.target) === undefined ? `${link.target} (unknown card)` : cardLabel(byId(tasks, link.target)) })), incoming, kinds: LINK_KINDS, targets: linkTargets(task, tasks), statement: LINKS_NEVER_BLOCK },
      related, relatedNote: 'Read-only aggregate: typed links, related cards and the references of this card\'s artifacts.',
      reviewOwner: { value: text(v8.review_owner), builder: text(v8.builder_agent), reviewedBy: text(v8.reviewed_by), reason: 'Review Owner is assigned by the control plane when a review is requested (a different agent and model family than the builder); it cannot be edited here.' },
    },
    context: {
      domain, contextRef: text(v8.context_index_ref), tags: list(v8.context_tags).map(text),
      surface: { root: parents.root, text: SURFACE_LABEL[parents.root], routing: 'The domain decides which same-domain expert the card is dispatched to; the root decides which surface lists it.' },
      budget: laneName.startsWith('Fast') ? 'Up to 25% of the context window (Fast Lane)' : (laneName.startsWith('Slow') ? 'Up to 50% of the context window (the Job ceiling, Slow Lane)' : 'Up to 50% of the context window (the Job ceiling; the lane is not set yet)'),
      refs: { epic: text(v8.epic_id) || (epicAncestor === undefined ? '' : epicAncestor.id), epicLabel: epicAncestor === undefined ? '' : cardLabel(epicAncestor), initiative: text(v8.initiative_id), wave: text(v8.wave_id) },
    },
    execution, evidence,
    advanced: advancedRows(task, v8),
    actions: actionsFor(task, tasks, state, fixture, { readOnly }),
    flags: { blocked, inReview, hasFixture: fixture !== null && fixture !== undefined },
  }
}

/** Control-plane-owned values as read-only rows (copyable ids). */
function advancedRows(task, v8) {
  const row = (id, label, value, { copy = false } = {}) => ({ id, label, value: text(value) === '' ? NOT_RECORDED : text(value), copy: copy && text(value) !== '' })
  const history = Array.isArray(task.history) ? task.history.length : null
  return [
    row('card_id', 'Card id', task.id, { copy: true }), row('code', 'Code', task.code, { copy: true }),
    row('version', 'Version', task.version), row('created', 'Created', formatAt(task.createdAt)), row('updated', 'Updated', formatAt(task.updatedAt)),
    row('revision_count', 'Revision count', v8.revision_count ?? 0), row('retry_count', `Retry history (budget ${RETRY_CAP})`, `${Number(v8.retry_count) || 0} of ${RETRY_CAP} used`),
    row('failure_reasons', 'Failure reasons', list(v8.failure_reasons).join(' | ')), row('run_id', 'Run id', v8.run_id, { copy: true }),
    row('prior_run_ids', 'Prior run ids', list(v8.prior_run_ids).join(', '), { copy: true }), row('origin_run', 'Origin process run id', task.originProcessRunId, { copy: true }),
    row('card_sha256', 'Card SHA-256', v8.card_sha256, { copy: true }), row('builder', 'Builder agent', v8.builder_agent), row('reviewed_by', 'Reviewed by', v8.reviewed_by),
    row('history', 'History entries', history === null ? '' : `${history} (kept; the full history lives in the control plane)`),
  ]
}
