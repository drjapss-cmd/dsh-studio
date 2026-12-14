/* Root Type: the filter that turns ONE unified Board into the Projects projection, the Processes projection or the Campaigns projection.

   There is no second board backend. The root of a card is DERIVED on the server from its parent chain (src/host/card-graph.js rootKindFor) and arrives on every
   card as `rootType`: a process or campaign card is its own root and everything under it inherits it; everything else lives under a project (`pm_project`).
   Campaigns are a distinct projection of the SAME Board (no sidebar destination of their own, no separate board or backend): they are reached through this
   filter, and are never presented as project cards.

   `subtask` and `process_run` are Slice-7 vocabulary and are deliberately NOT offered here (spec §1, §9.1). */

export const ROOT_TYPES = Object.freeze([
  Object.freeze({ id: 'pm_project', label: 'Projects', surface: 'projects', hint: 'Cards under a project (pm_project)' }),
  Object.freeze({ id: 'process', label: 'Processes', surface: 'processes', hint: 'Cards under a process (process)' }),
  Object.freeze({ id: 'campaign', label: 'Campaigns', surface: '', hint: 'Cards under a campaign (campaign): a projection of this same Board' }),
])

export const ROOT_TYPE_IDS = Object.freeze(ROOT_TYPES.map(entry => entry.id))
export const FROZEN_SLICE7_TYPES = Object.freeze(['process_run', 'subtask'])

/** The root type of a card: the server-derived `rootType` (or `v8.root_type`) when it is a known kind, else `pm_project`. */
export function rootTypeOf(task) {
  const explicit = String(task?.rootType ?? task?.v8?.root_type ?? '').trim()
  return ROOT_TYPE_IDS.includes(explicit) ? explicit : 'pm_project'
}

/** Cards of one root type, or all of them when `rootType` is '' / 'all'. Order is preserved. */
export function filterByRootType(tasks, rootType) {
  const wanted = String(rootType ?? '')
  if (wanted === '' || wanted === 'all') return tasks
  if (!ROOT_TYPE_IDS.includes(wanted)) return []
  return (tasks ?? []).filter(task => rootTypeOf(task) === wanted)
}

/** Per-root-type counts for the select labels: { all, pm_project, process, campaign }. */
export function rootTypeCounts(tasks) {
  const counts = { all: (tasks ?? []).length, pm_project: 0, process: 0, campaign: 0 }
  for (const task of tasks ?? []) counts[rootTypeOf(task)] += 1
  return counts
}

/** The Root Type a destination opens the Board with. Unknown surfaces open it unfiltered. */
export function rootTypeForSurface(surface) {
  if (String(surface ?? '') === '') return ''
  return ROOT_TYPES.find(entry => entry.surface === surface)?.id ?? ''
}
