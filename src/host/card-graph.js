// Card relations (HeyMogul parity P02): placement in the hierarchy, blocking dependencies and typed non-blocking links.
//
// PURE functions over an array of tasks: no SQLite, HTTP, provider sessions, clock or random ids. Every write path (create, update,
// split, import) calls the validators here through card-relations.js, so the rules exist exactly once.
//
//   placement   the canonical parent matrix (card-contract.js), unknown / self / cycle / disallowed parents, cross-root and cross-project
//               moves, the depth ceiling (root = depth 1, at most 8), request-kind immutability, and children that must stay allowed
//   dependsOn   BLOCKING edges. `task` is the blocked card, each entry a blocker. Refused: self-edge, unknown blocker, cycle, and an edge to an
//               ancestor (an ancestor cannot finish before its descendants, so that edge would deadlock). A missing or CANCELLED blocker stays
//               open until the edge is removed or replaced, and claim and scheduling use the same `openBlockers` calculation.
//   links       typed NON-blocking references: relates_to, discovered_from, follow_on_of, duplicates, supersedes
//
// Stored names stay `type` / `parent` / `dependsOn` / `links`; the HeyMogul names (item_type_key, parent_id, blocked_item_id,
// blocker_item_id) are aliases exposed by `heymogulView`.

import {
  FROZEN_KINDS, ITEM_TYPES as CANONICAL_TYPES, ITEM_TYPE_IDS as CANONICAL_ITEM_TYPE_IDS, LEGACY_TYPE_MAP, LINK_KINDS, LINK_KIND_IDS, MAX_DEPENDENCIES, MAX_DEPTH, MAX_LINKS,
  ROOT_KINDS, canonicalType, childKindsAllowedUnder, isRunRef, parentKindAllowed, parentKindOf,
} from './card-contract.js'

export { CANONICAL_ITEM_TYPE_IDS, LINK_KINDS, LINK_KIND_IDS, MAX_DEPENDENCIES, MAX_LINKS, ROOT_KINDS, canonicalType }
export const MAX_PARENT_DEPTH = MAX_DEPTH

const DISPLAY = { requirement: 'Requirement', dev: 'Development', design: 'Design', test: 'Testing', ops: 'Ops' }

/** What the create/edit forms read (`state.itemTypes`): the canonical kinds, then the legacy kinds flagged so an existing card still shows its value. */
export const ITEM_TYPES = Object.freeze([
  ...CANONICAL_TYPES.map(entry => Object.freeze({ id: entry.id, label: entry.label, hint: entry.hint, parents: entry.parents, isRoot: entry.isRoot === true, intake: entry.intake === true, provenance: entry.provenance })),
  ...Object.keys(LEGACY_TYPE_MAP).map(id => Object.freeze({
    id, label: `${DISPLAY[id]} (legacy)`, hint: `Legacy type. New cards of this type are stored as ${LEGACY_TYPE_MAP[id]}.`,
    parents: CANONICAL_TYPES.find(entry => entry.id === LEGACY_TYPE_MAP[id]).parents, legacy: true, canonical: LEGACY_TYPE_MAP[id],
  })),
])

/** Every type value the API accepts: the canonical kinds first, then the legacy DSH kinds that are mapped onto them (card-contract LEGACY_TYPE_MAP). */
export const ITEM_TYPE_IDS = Object.freeze(ITEM_TYPES.map(entry => entry.id))

/** One entry of ITEM_TYPES (canonical or legacy) by id. */
export function itemType(id) {
  return ITEM_TYPES.find(entry => entry.id === id)
}

/**
 * The ROOT kind a card lives under, derived from ancestry (nothing extra is stored): a process/campaign card is its own root, a card with a
 * parent inherits its parent's root, and a card with no parent card sits directly under a project (`pm_project`). Bounded, so a cycle in
 * legacy data cannot loop.
 */
export function rootKindFor(tasks, card) {
  const own = canonicalType(card?.type).type
  if (own === 'process' || own === 'campaign') return own
  let current = card
  const seen = new Set()
  for (let step = 0; step <= MAX_DEPTH + 1; step += 1) {
    const kind = canonicalType(current?.type).type
    if (kind === 'process' || kind === 'campaign') return kind
    const parentId = String(current?.parent ?? '')
    if (parentId === '' || seen.has(parentId)) return 'pm_project'
    seen.add(parentId)
    current = (tasks ?? []).find(task => task.id === parentId)
    if (current === undefined) return 'pm_project'
  }
  return 'pm_project'
}

/** Kinds that may stand alone without being linked to a DSH requirement (the requirement link is a DSH concept, separate from the hierarchy). */
export const REQUIREMENT_OPTIONAL_TYPES = Object.freeze(['bug', 'epic', 'spike', 'idea', 'request', 'process', 'campaign'])

export class RelationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'RelationError'
    this.code = code
  }
}

const label = task => String(task?.code || task?.id || '')

/** A card by internal id or by code (DEV-001). */
export function resolveCard(tasks, ref) {
  const wanted = String(ref ?? '').trim()
  if (wanted === '') return undefined
  return (tasks ?? []).find(task => task.id === wanted) ?? (tasks ?? []).find(task => String(task.code ?? '') === wanted)
}

/** Kept for callers that only ask "may this kind sit under that parent kind?" (a card kind or a root kind). */
export function parentAllowed(childType, parentKind) {
  return parentKindAllowed(canonicalType(childType).type, canonicalType(parentKind).type || parentKind)
}

/**
 * The kind to give a card generated under `parentType` (split, create_children, import): the first kind the matrix allows there.
 * Returns '' when the parent kind allows no children at all (idea, bug, spike, task): the caller must then REFUSE, never invent a type.
 */
export function childTypeFor(parentType) {
  const parentKind = canonicalType(parentType).type || String(parentType ?? '')
  const preferred = { epic: 'feature', feature: 'story', story: 'task', process: 'task', campaign: 'feature', request: 'task', pm_project: 'story' }[parentKind]
  const allowed = childKindsAllowedUnder(parentKind)
  return preferred !== undefined && allowed.includes(preferred) ? preferred : ''
}

/** Ids of every ancestor of `id` (nearest first), following `parent`. Stops at a cycle in legacy data instead of looping. */
export function ancestorsOf(tasks, id) {
  const out = []
  const seen = new Set([id])
  let current = (tasks ?? []).find(task => task.id === id)
  while (current !== undefined && String(current.parent ?? '') !== '') {
    const next = (tasks ?? []).find(task => task.id === current.parent)
    if (next === undefined || seen.has(next.id)) break
    out.push(next.id)
    seen.add(next.id)
    current = next
  }
  return out
}

/** Ids of every descendant of `id`. */
export function descendantsOf(tasks, id) {
  const out = []
  const seen = new Set([id])
  const queue = [id]
  while (queue.length > 0) {
    const head = queue.shift()
    for (const task of tasks ?? []) {
      if (String(task.parent ?? '') === head && !seen.has(task.id)) {
        seen.add(task.id)
        out.push(task.id)
        queue.push(task.id)
      }
    }
  }
  return out
}

/** Depth of a card with the ROOT as depth 1: a root kind (process, campaign) is 1; a card under a project root with no parent card is 2. */
export function depthOf(tasks, task) {
  const kind = canonicalType(task?.type).type
  if (kind === 'process' || kind === 'campaign') return 1
  const parent = String(task?.parent ?? '') === '' ? undefined : (tasks ?? []).find(entry => entry.id === task.parent)
  return (parent === undefined ? 1 : depthOf(tasks, parent)) + 1
}

/** Height of the subtree rooted at `id`, counting the card itself as 1. Bounded so a legacy cycle cannot recurse forever. */
export function subtreeHeight(tasks, id) {
  const children = new Map()
  for (const task of tasks ?? []) {
    const parent = String(task.parent ?? '')
    if (parent !== '') children.set(parent, [...(children.get(parent) ?? []), task.id])
  }
  const walk = (current, seen) => {
    if (seen.has(current) || seen.size > MAX_DEPTH + 2) return 1
    const next = new Set(seen).add(current)
    return 1 + Math.max(0, ...(children.get(current) ?? []).map(child => walk(child, next)))
  }
  return walk(id, new Set())
}

/**
 * Validate where a card sits. `card` = { id, type, rootType?, project? } (`id` is '' for a card being created); `parentRef` is a card id or
 * code, or '' for a card that sits directly under its root. Returns { parent, parentKind, rootKind, depth }; throws RelationError.
 *
 * Rules (canonical registry + spec §8.1): known kind; no parent for a root kind; the parent exists, is not the card itself or one of its
 * descendants, is not a run record; the card's kind is allowed under the parent's kind (or under the root kind when there is no parent card);
 * the root cannot change (no cross-root or cross-project move); the depth ceiling holds for the card and everything below it; a kind change
 * must leave existing children allowed; nothing becomes or stops being a `request` except through the intake function.
 *
 * options.previous = { type } the card's stored type when it is being edited; options.viaIntakeFunction allows the request-kind change.
 */
export function checkPlacement(tasks, card, parentRef, options = {}) {
  const requested = String(card.type ?? '').trim()
  const kind = canonicalType(requested)
  if (kind.type === '') {
    const frozen = FROZEN_KINDS.includes(requested)
    throw new RelationError(frozen ? 'frozen_kind' : 'unknown_type', frozen
      ? `"${requested}" is not a card kind in this build (a process run is an execution record, and subtask is reserved vocabulary)`
      : `Unknown card type "${requested}" (use ${CANONICAL_ITEM_TYPE_IDS.join(' / ')})`)
  }
  const type = kind.type
  const ref = String(parentRef ?? '').trim()
  const previous = options.previous === undefined ? undefined : canonicalType(options.previous.type).type

  if (options.viaIntakeFunction !== true && previous !== undefined && previous !== type && (previous === 'request' || type === 'request')) {
    throw new RelationError('request_kind_function_only', 'A request becomes another kind only through the intake function, and nothing becomes a request by editing its type')
  }
  const selfRoot = type === 'process' || type === 'campaign'
  if (selfRoot) {
    if (ref !== '') throw new RelationError('root_has_no_parent', `A ${type} is a root and cannot have a parent card`)
    return { parent: null, parentKind: '', rootKind: type, depth: 1 }
  }

  let parent = null
  if (ref !== '') {
    parent = resolveCard(tasks, ref)
    if (parent === undefined) {
      const runLike = /^(?:process[_-]?run|run)[-_:]/i.test(ref)
      throw new RelationError(runLike ? 'process_run_parent' : 'unknown_parent', runLike
        ? `"${ref}" looks like a process run. A run is a runtime execution record, not a card: parent the card to its process, and keep the run in origin_process_run_id`
        : `Parent card "${ref}" does not exist`)
    }
    if (FROZEN_KINDS.includes(String(parent.type ?? ''))) throw new RelationError('process_run_parent', `${label(parent)} is a ${parent.type} record, not a card, and cannot be a parent`)
    if (card.id !== '' && parent.id === card.id) throw new RelationError('self_parent', 'A card cannot be its own parent')
    if (card.id !== '' && ancestorsOf(tasks, parent.id).includes(card.id)) {
      throw new RelationError('parent_cycle', `${label(parent)} is a descendant of this card: making it the parent would create a cycle`)
    }
  }

  const declaredRoot = String(card.rootType ?? '').trim()
  if (parent === null && declaredRoot !== '' && declaredRoot !== 'pm_project') {
    throw new RelationError('root_requires_parent', `A card under a ${declaredRoot} must name that ${declaredRoot} card as its parent (a card with no parent sits directly under a project)`)
  }
  const parentKind = parent === null ? 'pm_project' : parentKindOf(parent)
  if (parent !== null && parentKind === '') throw new RelationError('unknown_parent_kind', `${label(parent)} has a card type this build does not understand ("${parent.type}")`)
  if (!parentKindAllowed(type, parentKind)) {
    const allowed = CANONICAL_TYPES.find(entry => entry.id === type).parents
    throw new RelationError('parent_type_not_allowed', `A ${type} can only sit under ${allowed.join(' / ')}; ${parent === null ? `this one would sit directly under a ${parentKind}` : `${label(parent)} is a ${parentKind}`}`)
  }

  const rootKind = parent === null ? 'pm_project' : rootKindFor(tasks, parent)
  if (parent !== null) {
    const declared = declaredRoot
    if (declared !== '' && ROOT_KINDS.includes(declared) && declared !== rootKind) throw new RelationError('cross_root_move', `The card belongs to a ${declared} root but ${label(parent)} is under a ${rootKind} root: a card cannot move between roots`)
    const own = String(card.project ?? '').trim()
    const there = String(parent.project ?? '').trim()
    if (own !== '' && there !== '' && own !== there) throw new RelationError('cross_project_move', `${label(parent)} belongs to project ${there}, not ${own}: a card cannot move between projects`)
  }

  // Existing children must stay allowed when the kind changes.
  if (card.id !== '' && previous !== undefined && previous !== type) {
    const stranded = (tasks ?? []).filter(child => String(child.parent ?? '') === card.id && !parentKindAllowed(parentKindOf(child), type))
    if (stranded.length > 0) throw new RelationError('children_type_not_allowed', `Changing this card to a ${type} would strand ${stranded.length} child card(s) (${stranded.slice(0, 3).map(label).join(', ')}) that are not allowed under a ${type}`)
  }

  const parentDepth = parent === null ? 1 : depthOf(tasks, parent)
  const height = card.id === '' ? 1 : subtreeHeight(tasks, card.id)
  if (parentDepth + height > MAX_DEPTH) throw new RelationError('depth_ceiling_exceeded', `Cards can nest at most ${MAX_DEPTH} levels deep (the root counts as level 1)`)
  return { parent, parentKind, rootKind, depth: parentDepth + 1 }
}

/** Back-compat name: placement for a card that HAS a parent reference ('' = directly under its root). */
export const checkParent = checkPlacement

/** Has this card got the immutable run correlation of the process run that spawned it? (set once; a run is referenced, never parented) */
export function checkOriginRun(previous, next) {
  const value = String(next ?? '').trim()
  if (value !== '' && !isRunRef(value)) throw new RelationError('bad_origin_run', `origin_process_run_id "${value.slice(0, 40)}" is not a valid run reference`)
  const before = String(previous ?? '').trim()
  if (before !== '' && value !== before) throw new RelationError('origin_run_immutable', 'origin_process_run_id is set once and cannot change')
  return value
}

/** Is there a blocking path `from` -> ... -> `to` following dependsOn (a card's blockers)? `override` replaces one card's edge list. */
function reaches(tasks, from, to, override) {
  const seen = new Set()
  const stack = [from]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === to) return true
    if (seen.has(current)) continue
    seen.add(current)
    const edges = override !== undefined && override.id === current
      ? override.deps
      : ((tasks ?? []).find(task => task.id === current)?.dependsOn ?? [])
    for (const next of edges) stack.push(next)
  }
  return false
}

/**
 * Validate the blocking dependencies of a card (`card.id` is '' for a new card). Returns the resolved, de-duplicated blocker ids.
 * Refuses unknown blockers, self-edges, cycles and edges to the card's own ancestors. Replacing the list replaces the edges.
 */
export function checkDependencies(tasks, card, refs) {
  const list = Array.isArray(refs) ? refs : []
  if (list.length > MAX_DEPENDENCIES) throw new RelationError('too_many_dependencies', `A card can depend on at most ${MAX_DEPENDENCIES} others`)
  const ids = []
  // The ancestors that count are those in the hierarchy the card WILL have: when a parent is given (a new card, or a re-parent) use that chain.
  const ancestors = card.parentId ? new Set([card.parentId, ...ancestorsOf(tasks, card.parentId)]) : (card.id === '' ? new Set() : new Set(ancestorsOf(tasks, card.id)))
  for (const raw of list) {
    const ref = String(raw ?? '').trim()
    if (ref === '') continue
    const blocker = resolveCard(tasks, ref)
    if (blocker === undefined) throw new RelationError('unknown_dependency', `Blocking card "${ref}" does not exist`)
    if (card.id !== '' && blocker.id === card.id) throw new RelationError('self_dependency', 'A card cannot depend on itself')
    if (ancestors.has(blocker.id)) {
      throw new RelationError('ancestor_dependency', `${label(blocker)} is a parent of this card: a parent cannot finish before its children, so depending on it would deadlock`)
    }
    if (!ids.includes(blocker.id)) ids.push(blocker.id)
  }
  if (card.id !== '') {
    for (const blockerId of ids) {
      if (reaches(tasks, blockerId, card.id, { id: card.id, deps: ids })) {
        const blocker = (tasks ?? []).find(task => task.id === blockerId)
        throw new RelationError('dependency_cycle', `Depending on ${label(blocker)} would create a cycle (it already depends, directly or indirectly, on this card)`)
      }
    }
  }
  return ids
}

/** Validate and normalise typed non-blocking links: [{ kind, target }] with known kinds, existing targets, no self-links, no duplicates. */
export function checkLinks(tasks, card, links) {
  const list = Array.isArray(links) ? links : []
  if (list.length > MAX_LINKS) throw new RelationError('too_many_links', `A card can have at most ${MAX_LINKS} related links`)
  const out = []
  for (const raw of list) {
    const kind = String(raw?.kind ?? '').trim()
    const ref = String(raw?.target ?? raw?.card ?? '').trim()
    if (kind === '' && ref === '') continue
    if (!LINK_KIND_IDS.includes(kind)) throw new RelationError('bad_link_kind', `Unknown link type "${kind}" (use ${LINK_KIND_IDS.join(' / ')})`)
    const target = resolveCard(tasks, ref)
    if (target === undefined) throw new RelationError('unknown_link_target', `Linked card "${ref}" does not exist`)
    if (card.id !== '' && target.id === card.id) throw new RelationError('self_link', 'A card cannot link to itself')
    if (!out.some(entry => entry.kind === kind && entry.target === target.id)) out.push({ kind, target: target.id })
  }
  return out
}

/**
 * Blockers that stop `task` from being claimed or scheduled. FAIL-CLOSED: an entry is open when its card is missing, CANCELLED (a cancelled
 * card never completes, whatever column it was left in) or not Done. It stays open until the edge is removed or replaced.
 * This is the one calculation: the claim path (v8-events) and the scheduler (dispatch-order) both call it.
 */
export function openBlockers(tasks, task) {
  const out = []
  for (const id of Array.isArray(task?.dependsOn) ? task.dependsOn : []) {
    const blocker = (tasks ?? []).find(entry => entry.id === id || (String(entry.code ?? '') !== '' && entry.code === id))
    if (blocker === undefined) out.push({ id, code: '', reason: 'missing' })
    else if (blocker.v8?.cancelled) out.push({ id: blocker.id, code: blocker.code ?? '', reason: 'cancelled' })
    else if (blocker.status !== 'done') out.push({ id: blocker.id, code: blocker.code ?? '', reason: 'not_done' })
  }
  return out
}

/** Human-readable reason a card is held by its blockers ('' when nothing blocks it). */
export function blockerMessage(tasks, task) {
  const open = openBlockers(tasks, task)
  if (open.length === 0) return ''
  const names = open.slice(0, 4).map(entry => `${entry.code || entry.id}${entry.reason === 'missing' ? ' (unknown card)' : entry.reason === 'cancelled' ? ' (cancelled)' : ''}`)
  return `Blocked by ${open.length} card(s) that are not Done: ${names.join(', ')}${open.length > 4 ? ', …' : ''}`
}

/** Remove every reference to a deleted/removed card (parent, blockers, links). Mutates the tasks it is given. */
export function dropReferences(tasks, deletedId) {
  for (const task of tasks ?? []) {
    if (String(task.parent ?? '') === deletedId) {
      task.parent = ''
      if (task.v8 !== undefined && task.v8 !== null) task.v8.parent_card_id = ''
    }
    if (Array.isArray(task.dependsOn)) task.dependsOn = task.dependsOn.filter(id => id !== deletedId)
    if (Array.isArray(task.links)) task.links = task.links.filter(link => link.target !== deletedId)
  }
}

/** The same relations under the HeyMogul names, for API consumers. */
export function heymogulView(tasks, task) {
  return {
    item_type_key: String(task?.type ?? ''),
    parent_id: String(task?.parent ?? ''),
    edges: (Array.isArray(task?.dependsOn) ? task.dependsOn : []).map(blocker => ({ blocked_item_id: task.id, blocker_item_id: blocker })),
    links: (Array.isArray(task?.links) ? task.links : []).map(link => ({ kind: link.kind, source_item_id: task.id, target_item_id: link.target })),
    blockers_open: openBlockers(tasks, task).map(entry => entry.id),
    origin_process_run_id: String(task?.originProcessRunId ?? ''),
  }
}
