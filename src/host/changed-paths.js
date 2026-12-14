// The paths a commit REALLY changed, read from local git in the card's worktree (HeyMogul parity P02).
//
// Why this exists: the allowed write set is checked against the files a build says it changed. A builder's own list proves nothing, so the
// gateway also asks git. This is the impure half (it runs `git`); the judgement (evidence-gates.writeSetViolations) stays pure.
//
// Returns { ok: true, files: string[], base } or { ok: false, reason }. It never throws, never touches the network and never writes.
import { runCommand } from './run-command.js'
import { isSha40 } from './card-contract.js'

const GIT_TIMEOUT_MS = 30_000

/**
 * @param {object} task    the card (uses task.worktree = { path, base })
 * @param {string} sha     the commit being submitted: a full 40-hex SHA
 * @param {Function} [run] command runner, injectable for tests
 */
export async function actualChangedPaths(task, sha, run = runCommand) {
  if (!isSha40(sha)) return { ok: false, reason: 'the head commit is not a full 40-hex SHA' }
  const info = task?.worktree ?? null
  const dir = String(info?.path ?? '').trim()
  if (dir === '') return { ok: false, reason: 'this card has no worktree, so the commit cannot be inspected' }
  const git = (...args) => run('git', ['-C', dir, ...args], GIT_TIMEOUT_MS)

  const exists = await git('cat-file', '-e', `${sha}^{commit}`)
  if (exists.ok !== true) return { ok: false, reason: `commit ${sha.slice(0, 10)} is not in the card's worktree` }

  const base = String(info.base ?? '').trim()
  const candidates = [...new Set([base, base === '' ? '' : `origin/${base}`, 'origin/main', 'main', 'master', 'origin/master'].filter(Boolean))]
  for (const candidate of candidates) {
    const mergeBase = await git('merge-base', sha, candidate)
    const from = String(mergeBase.stdout ?? '').trim()
    if (mergeBase.ok !== true || from === '') continue
    // --no-renames lists BOTH the old and the new path of a rename, so a rename cannot hide a path outside the write set.
    const diff = await git('diff', '--name-only', '--no-renames', from, sha)
    if (diff.ok !== true) continue
    return { ok: true, files: String(diff.stdout ?? '').split('\n').map(line => line.trim()).filter(Boolean), base: candidate }
  }
  return { ok: false, reason: `no baseline branch could be resolved (tried ${candidates.join(' / ')})` }
}
