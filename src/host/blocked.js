// "Blocked" has only one definition: **not done and carrying a blocked marker**.
//
// Why a separate module: this count once had 3 definitions within one snapshot -
//   the Dashboard counted only not-done (0), the Board counted everything (1, including Done cards),
//   the release gate counted everything (1) -> a release that could never ship, "3/3 cards done, 0 not done, 1 blocked".
// "Blocked" means "this work is stuck"; a Done card no longer blocks anyone; a leftover marker on a Done card should prompt cleanup, not block the way.

/** Is this card "not done and blocked"? A task that is done does not count. */
export function isOpenBlocked(task) {
  if (task === null || task === undefined) return false
  if (task.blocked === null || task.blocked === undefined) return false
  return String(task.status ?? '') !== 'done'
}

/** The card still carries a blocked marker but the task is already done - does not block, worth prompting cleanup. */
export function isStaleBlocked(task) {
  if (task === null || task === undefined) return false
  if (task.blocked === null || task.blocked === undefined) return false
  return String(task.status ?? '') === 'done'
}

/** Returns cards that are "not done and blocked"; doneStatuses supports custom done columns. */
export function openBlockedOf(tasks, doneStatuses = ['done']) {
  const done = new Set(doneStatuses.map(String))
  return (Array.isArray(tasks) ? tasks : []).filter(task =>
    task !== null && task !== undefined
    && task.blocked !== null && task.blocked !== undefined
    && !done.has(String(task.status ?? '')))
}

/** Cards that are done but still carry a blocked marker. */
export function staleBlockedOf(tasks, doneStatuses = ['done']) {
  const done = new Set(doneStatuses.map(String))
  return (Array.isArray(tasks) ? tasks : []).filter(task =>
    task !== null && task !== undefined
    && task.blocked !== null && task.blocked !== undefined
    && done.has(String(task.status ?? '')))
}

export const STALE_BLOCKED_NOTE = 'A Done card still carries a blocked marker; it does not block, consider clearing it'
