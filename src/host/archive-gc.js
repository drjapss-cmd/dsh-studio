/* Cleanup rules for the session archive directory (pure functions).
 *
 * Why it is needed: when a dispatch session is taken over by model drift, a card is aborted, or the process restarts, the dispatcher moves the old session directory
 * to `~/.dsh/sessions-archive` (deliberately not under sessions/, so the host does not scan it as a workspace).
 * But it only grows there - dozens of dispatches a day means tens of thousands of directories and several GB within months.
 *
 * Rules (keep too many rather than delete by mistake):
 *   · only handle names like `*.stale-<timestamp>` that **we moved in ourselves**;
 *   · any other name (put there by a person or another tool) is always kept;
 *   · anything within the last `keepDays` days is kept (debugging often needs last week's sessions);
 *   · also a count fallback: sorted newest first, the first `keepCount` are kept.
 */

/** Archive directory name -> timestamp (ms); returns null if not named by us. */
export function archiveStamp(name) {
  const match = /\.stale-(\d{10,16})$/.exec(String(name ?? ''))
  if (match === null) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Decide which to delete.
 *
 * @param {Array<{name:string, mtime?:number}>} entries entries under the archive directory
 * @param {{now?:number, keepDays?:number, keepCount?:number}} options
 * @returns {{remove:Array<{name:string, ageDays:number}>, keep:Array<{name:string, reason:string}>}}
 */
export function archivePlan(entries, options = {}) {
  const now = Number(options.now ?? Date.now())
  const keepDays = Number.isFinite(Number(options.keepDays)) ? Number(options.keepDays) : 30
  const keepCount = Number.isFinite(Number(options.keepCount)) ? Number(options.keepCount) : 200
  const list = Array.isArray(entries) ? entries : []
  const ours = []
  const keep = []
  for (const entry of list) {
    const name = String(entry?.name ?? '')
    const stamp = archiveStamp(name)
    if (stamp === null) {
      keep.push({ name, reason: 'Not a dispatch-archive name; kept' })
      continue
    }
    ours.push({ name, stamp, mtime: Number(entry?.mtime ?? stamp) })
  }
  ours.sort((a, b) => b.mtime - a.mtime)
  const remove = []
  ours.forEach((entry, index) => {
    const ageDays = Math.max(0, (now - entry.mtime) / 86_400_000)
    if (index < keepCount && ageDays <= keepDays) {
      keep.push({ name: entry.name, reason: `Within the last ${Math.round(ageDays)} days / first ${index + 1}; kept` })
      return
    }
    remove.push({ name: entry.name, ageDays: Math.round(ageDays * 10) / 10 })
  })
  return { remove, keep }
}
