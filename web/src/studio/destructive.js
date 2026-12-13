/* Confirmation words for destructive routes (plain data + one assembly function).
 *
 * Since 0.9.6 the host requires a `confirm` field on routes that delete data, clear the audit log, change permissions or touch releases;
 * its value is the word listed here. These actions already show a confirmation dialog in the UI, so the frontend adds it centrally here --
 * so no call site has to remember the word, and a missed one cannot cause a 400.
 */

export const DESTRUCTIVE_CONFIRM = {
  '/audit/clear': 'CLEAR',
  '/team/memory/clear': 'CLEAR',
  '/task/delete': 'DELETE',
  '/requirement/delete': 'DELETE',
  '/release/delete': 'DELETE',
  '/projects/delete': 'DELETE',
  '/github/repo/delete': 'DELETE',
  '/alerts/endpoint/delete': 'DELETE',
  '/experts/delete': 'DELETE',
  '/teams/delete': 'DELETE',
  '/suite/delete': 'DELETE',
  '/skills/delete': 'DELETE',
  '/access/delete': 'DELETE',
  '/snapshot/restore': 'RESTORE',
  '/market/install': 'INSTALL',
  '/market/uninstall': 'UNINSTALL',
  '/release/publish': 'PUBLISH',
  '/task/merge': 'MERGE',
  '/release/rollback': 'ROLLBACK',
  '/reset': 'RESET',
  '/access/save': 'SAVE ACCESS',
}

/** Add confirm for destructive routes; other routes are returned unchanged. */
export function withDestructiveConfirm(path, body) {
  const word = DESTRUCTIVE_CONFIRM[path]
  if (word === undefined) return body
  const base = body !== null && typeof body === 'object' ? body : {}
  if (base.confirm !== undefined) return base
  return { ...base, confirm: word }
}
