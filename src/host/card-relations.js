// The one validator every card write goes through (create, update, spec import): domain, parent, blocking dependencies, links.
// It rewrites the (already normalised) patch in place so references are stored as internal card ids, and throws a RelationError / Error
// with a message a person can act on. Pure apart from mutating `patch`.

import { RelationError, checkDependencies, checkLinks, checkParent, itemType } from './card-graph.js'
import { resolveDomain } from './domains.js'

/**
 * @param {object} state   { config, tasks }
 * @param {object|null} task  the existing card (null when creating)
 * @param {object} patch   output of normalizePatch (+ v8Fields); mutated
 */
export function resolveRelationPatch(state, task, patch) {
  const tasks = state.tasks ?? []
  const id = task?.id ?? ''
  const type = patch.type ?? task?.type ?? 'requirement'
  if (itemType(type) === undefined) throw new RelationError('bad_type', `Unknown card type "${type}"`)

  if (patch.domain !== undefined) patch.domain = resolveDomain(state.config?.domains, patch.domain, task?.domain ?? '')

  // Parent: re-checked when it is set, and also when the type changes under an existing parent.
  const currentParent = String(task?.parent ?? '')
  const parentTouched = patch.parent !== undefined
  const typeChanged = task !== null && patch.type !== undefined && patch.type !== task.type
  let parentId = currentParent
  if (parentTouched || (typeChanged && currentParent !== '')) {
    const parent = checkParent(tasks, { id, type }, parentTouched ? patch.parent : currentParent)
    parentId = parent?.id ?? ''
    if (parentTouched) {
      patch.parent = parentId
      // v8.parent_card_id wins over `parent` when both are set (syncLegacyFields), so a cleared / changed parent must reach it too.
      patch.v8Fields = { ...(patch.v8Fields ?? {}), parent_card_id: parentId }
    }
  }
  const parentChanged = parentTouched && parentId !== currentParent

  // Blocking dependencies: validated when set, and re-validated when the parent changes (a new ancestor must not be a blocker).
  if (patch.dependsOn !== undefined || (parentChanged && (task?.dependsOn ?? []).length > 0)) {
    patch.dependsOn = checkDependencies(tasks, { id, parentId: parentTouched ? parentId : '' }, patch.dependsOn ?? task.dependsOn)
  }

  if (patch.links !== undefined) patch.links = checkLinks(tasks, { id }, patch.links)
  return patch
}
