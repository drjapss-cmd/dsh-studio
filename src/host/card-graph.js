// Card relations: item types, the parent hierarchy, blocking dependencies and non-blocking links.
//
// Pure functions over an array of tasks. Every write path (create, update, import) goes through the validators here, so the
// rules exist exactly once:
//
//   parent      a card nests under at most one parent, never itself, never in a cycle, and only under a type its own type may nest under
//   dependsOn   BLOCKING edges (this card = blocked_item, each entry = blocker_item). Refused: self-edge, cycle, and an edge from a
//               card to one of its own ancestors (an ancestor cannot finish before its descendants, so that edge would deadlock).
//               A card cannot be claimed while any blocker is not Done (see openBlockers).
//   links       NON-BLOCKING typed references between cards (relates_to, discovered_from, follow_on_of, duplicates, supersedes).
//
// Stored names stay `type` / `parent` / `dependsOn` / `links`; the HeyMogul names (item_type_key, parent_id, blocked_item_id,
// blocker_item_id) are aliases exposed by `heymogulView`.

export const MAX_PARENT_DEPTH = 8
export const MAX_DEPENDENCIES = 20
export const MAX_LINKS = 30

/**
 * Item types. `parents` is the list of types a card of this type may nest under ('any' = no restriction, [] = top level only).
 * The four legacy types (design / dev / test / ops) stay valid so existing boards keep working; they are hidden from the create menu.
 */
export const ITEM_TYPES = [
  { id: 'epic', label: 'Epic', hint: 'A large outcome. Top level: contains features and stories.', parents: [] },
  { id: 'feature', label: 'Feature', hint: 'A deliverable capability. Nests under an epic.', parents: ['epic'] },
  { id: 'story', label: 'Story', hint: 'A user-visible slice. Nests under a feature or an epic.', parents: ['epic', 'feature'] },
  { id: 'task', label: 'Task', hint: 'A unit of work. Nests under a story, feature, epic, requirement or another task (sub-task).', parents: ['epic', 'feature', 'story', 'requirement', 'task'] },
  { id: 'bug', label: 'Bug', hint: 'A defect. Can nest under any card.', parents: 'any' },
  { id: 'spike', label: 'Spike', hint: 'Time-boxed research. Can nest under any card.', parents: 'any' },
  { id: 'requirement', label: 'Requirement', hint: 'A requirement card (from splitting a requirement). Nests under an epic, a feature or another requirement card.', parents: ['epic', 'feature', 'requirement'] },
  { id: 'design', label: 'Design', hint: 'Legacy type.', parents: 'any', legacy: true },
  { id: 'dev', label: 'Development', hint: 'Legacy type.', parents: 'any', legacy: true },
  { id: 'test', label: 'Testing', hint: 'Legacy type.', parents: 'any', legacy: true },
  { id: 'ops', label: 'Ops', hint: 'Legacy type.', parents: 'any', legacy: true },
]
export const ITEM_TYPE_IDS = ITEM_TYPES.map(entry => entry.id)

/** Types that need no linked requirement when created (they are containers or exploratory). */
export const REQUIREMENT_OPTIONAL_TYPES = ['bug', 'epic', 'spike']

export const LINK_KINDS = [
  { id: 'relates_to', label: 'Relates to', inverse: 'Related to' },
  { id: 'discovered_from', label: 'Discovered from', inverse: 'Led to discovery of' },
  { id: 'follow_on_of', label: 'Follow-on of', inverse: 'Followed on by' },
  { id: 'duplicates', label: 'Duplicates', inverse: 'Duplicated by' },
  { id: 'supersedes', label: 'Supersedes', inverse: 'Superseded by' },
]
export const LINK_KIND_IDS = LINK_KINDS.map(entry => entry.id)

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

export function itemType(id) {
  return ITEM_TYPES.find(entry => entry.id === id)
}

/** The type a child card gets when a card is split or imported under `parentType` and no explicit type fits. */
export function childTypeFor(parentType) {
  return { epic: 'feature', feature: 'story', story: 'task', task: 'task', requirement: 'requirement', bug: 'task', spike: 'task' }[parentType] ?? parentType
}

/** May a card of `childType` nest under a card of `parentType`? */
export function parentAllowed(childType, parentType) {
  const rule = itemType(childType)?.parents
  if (rule === undefined || rule === 'any') return true
  return rule.includes(parentType)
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

/**
 * Validate a (new) parent for a card. `card` = { id, type } of the card being created or edited (id may be '' for a new card).
 * Returns the resolved parent task or null (no parent). Throws RelationError with a message a person can act on.
 */
export function checkParent(tasks, card, parentRef) {
  const ref = String(parentRef ?? '').trim()
  if (ref === '') return null
  const parent = resolveCard(tasks, ref)
  if (parent === undefined) throw new RelationError('unknown_parent', `Parent card "${ref}" does not exist`)
  if (card.id !== '' && parent.id === card.id) throw new RelationError('self_parent', 'A card cannot be its own parent')
  if (card.id !== '' && ancestorsOf(tasks, parent.id).includes(card.id)) {
    throw new RelationError('parent_cycle', `${label(parent)} is a descendant of this card: making it the parent would create a cycle`)
  }
  if (!parentAllowed(card.type, parent.type)) {
    const rule = itemType(card.type)?.parents
    const allowed = rule === undefined || rule === 'any' ? 'any card' : rule.length === 0 ? 'nothing (it is a top-level type)' : rule.join(' / ')
    throw new RelationError('parent_type', `A ${itemType(card.type)?.label ?? card.type} can only nest under ${allowed}; ${label(parent)} is a ${itemType(parent.type)?.label ?? parent.type}`)
  }
  if (ancestorsOf(tasks, parent.id).length + 1 >= MAX_PARENT_DEPTH) throw new RelationError('too_deep', `Cards can nest at most ${MAX_PARENT_DEPTH} levels deep`)
  return parent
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
 * Validate the blocking dependencies of a card (`card.id` may be '' for a new card). Returns the resolved, de-duplicated blocker ids.
 * Refuses unknown cards, self-edges, cycles and edges to the card's own ancestors.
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

/** Validate and normalise non-blocking links: [{ kind, target }] with known kinds, existing targets, no self-links, no duplicates. */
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
 * Blockers that stop `task` from being claimed: every dependsOn entry that is not Done, or does not exist (an unknown blocker is
 * treated as open rather than silently ignored). A Cancelled blocker never becomes Done, so it keeps blocking until the edge is removed.
 */
export function openBlockers(tasks, task) {
  const out = []
  for (const id of Array.isArray(task?.dependsOn) ? task.dependsOn : []) {
    const blocker = (tasks ?? []).find(entry => entry.id === id || (String(entry.code ?? '') !== '' && entry.code === id))
    if (blocker === undefined) out.push({ id, code: '', reason: 'missing' })
    else if (blocker.status !== 'done') out.push({ id: blocker.id, code: blocker.code ?? '', reason: blocker.v8?.cancelled ? 'cancelled' : 'not_done' })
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

/** Remove every reference to a deleted card (parent, blockers, links). Mutates the tasks it is given. */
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
  }
}
