// The one validator every card write goes through (create, update, spec import): domain, parent, blocking dependencies, links.
// It rewrites the (already normalised) patch in place so references are stored as internal card ids, and throws a RelationError / Error
// with a message a person can act on. Pure apart from mutating `patch`.

import { RelationError, checkDependencies, checkLinks, checkOriginRun, checkPlacement } from './card-graph.js'
import { findDomain, resolveDomain } from './domains.js'

/**
 * @param {object} state   { config, tasks }
 * @param {object|null} task  the existing card (null when creating)
 * @param {object} patch   output of normalizePatch (+ v8Fields); mutated
 */
export function resolveRelationPatch(state, task, patch) {
  const tasks = state.tasks ?? []
  const id = task?.id ?? ''
  const type = patch.type ?? task?.type ?? 'requirement'

  /* Domain identity is a STABLE KEY (the registry id) with a renamable LABEL (the registry name the card shows). The card keeps both: renaming a domain in
     Settings -> Domains updates the label on every card that carries the key, and nothing is matched by free text again. */
  if (patch.domain !== undefined) {
    patch.domain = resolveDomain(state.config?.domains, patch.domain, task?.domain ?? '')
    patch.domainKey = findDomain(state.config?.domains, patch.domain)?.id ?? ''
  }

  /* Placement (canonical parent matrix, cycles, depth, roots, request-kind immutability) runs on EVERY create, and on an update whenever
     something it depends on changes: the parent, the type, the project, or a declared root. A card that merely changes its title is not
     re-judged (older boards may hold relations the matrix now refuses; they stay readable and editable, they just cannot be re-parented
     into a refused shape). */
  const currentParent = String(task?.parent ?? '')
  const parentTouched = patch.parent !== undefined
  const typeChanged = task !== null && patch.type !== undefined && patch.type !== task.type
  const projectChanged = task !== null && patch.project !== undefined && String(patch.project) !== String(task.project ?? '') && currentParent !== ''
  const rootDeclared = patch.rootType !== undefined && String(patch.rootType).trim() !== ''
  let parentId = currentParent
  if (task === null || parentTouched || typeChanged || projectChanged || rootDeclared) {
    const placement = checkPlacement(
      tasks,
      { id, type, rootType: patch.rootType, project: patch.project ?? task?.project ?? '' },
      parentTouched ? patch.parent : currentParent,
      { previous: task === null ? undefined : { type: task.type } },
    )
    parentId = placement.parent?.id ?? ''
    if (parentTouched || task === null) {
      patch.parent = parentId
      // v8.parent_card_id wins over `parent` when both are set (syncLegacyFields), so a cleared / changed parent must reach it too.
      patch.v8Fields = { ...(patch.v8Fields ?? {}), parent_card_id: parentId }
    }
  }
  // The root is DERIVED from the parent chain and never stored on its own: a declared one was only validated above.
  delete patch.rootType
  const parentChanged = (parentTouched || task === null) && parentId !== currentParent

  // The run that spawned this card is referenced, never a parent: set once, immutable afterwards.
  if (patch.originProcessRunId !== undefined) patch.originProcessRunId = checkOriginRun(task?.originProcessRunId, patch.originProcessRunId)

  // Blocking dependencies: validated when set, and re-validated when the parent changes (a new ancestor must not be a blocker).
  if (patch.dependsOn !== undefined || (parentChanged && (task?.dependsOn ?? []).length > 0)) {
    patch.dependsOn = checkDependencies(tasks, { id, parentId: parentChanged || task === null ? parentId : '' }, patch.dependsOn ?? task.dependsOn)
  }

  if (patch.links !== undefined) patch.links = checkLinks(tasks, { id }, patch.links)
  return patch
}
