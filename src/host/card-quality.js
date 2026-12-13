// Data shape and command resolution for project checks (local quality commands). Pure functions, no child processes - execution is in quality-runner.js.
//
// Why a separate module: domain.js is already right at the 2000-line limit (enforced by the repo contract test),
// and this is an independent responsibility - "check results on a card + which command the card should run" - so putting it here is easier to test and change.
//
// Three points of one chain:
//   Config: qualityCmd of a project/service (qualityFields sanitizes it)
//   Resolution: qualityTargetFor - service first, project as fallback, cwd prefers the card's worktree
//   Result: sanitizeQuality - exit code / duration / output tail; the truncation rule lives in only one place

import { projectContext } from './dispatch-cwd.js'

/** Keep only this many characters of the tail of check output: stuffing whole logs into state slows down polling and snapshots. */
export const QUALITY_OUTPUT_LIMIT = 4000

/** Check config on a project/service: after sanitizing keep only these two keys, so write and read shapes match. */
export function qualityFields(raw) {
  const input = raw !== null && raw !== undefined && typeof raw === 'object' ? raw : {}
  return {
    qualityCmd: String(input.qualityCmd ?? '').trim().slice(0, 500),
    qualityTimeoutMs: Math.max(10_000, Math.min(600_000, Number(input.qualityTimeoutMs) || 120_000)),
  }
}

/**
 * Result of one project check: who ran it, where, which command, exit code, duration, output tail.
 * Never run is null - "not configured" and "ran but not recorded" are two different things, do not conflate them.
 */
export function sanitizeQuality(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null
  const cmd = String(raw.cmd ?? '').trim().slice(0, 500)
  if (cmd === '') return null
  const exitCode = Number(raw.exitCode)
  return {
    at: Number(raw.at) || 0,
    by: String(raw.by ?? '').slice(0, 40),
    cmd,
    cwd: String(raw.cwd ?? '').slice(0, 400),
    exitCode: Number.isFinite(exitCode) ? exitCode : null,
    ms: Math.max(0, Number(raw.ms) || 0),
    ok: raw.ok === true,
    timedOut: raw.timedOut === true,
    output: String(raw.output ?? '').slice(-QUALITY_OUTPUT_LIMIT),
  }
}

/**
 * Which project check command this card should run: service first, project-level fallback.
 * Returns null if not configured (not a failure). `cwd` prefers the card's worktree - the check should cover the code about to be delivered,
 * not the code in the main directory.
 */
export function qualityTargetFor(config, task, requirements = []) {
  // Resolution of project/service and "which directory the dispatch session runs in" share one copy (dispatch-cwd.js):
  // writing it twice would sooner or later give "check runs in repo A, session runs in directory B".
  const { project, service, repoPath } = projectContext(config, task, requirements)
  const cmd = String(service?.qualityCmd ?? '').trim() || String(project?.qualityCmd ?? '').trim()
  if (cmd === '') return null
  const worktree = task?.worktree !== null && typeof task?.worktree === 'object' ? String(task.worktree.path ?? '').trim() : ''
  const timeoutMs = Math.max(10_000, Math.min(600_000, Number(service?.qualityTimeoutMs) || Number(project?.qualityTimeoutMs) || 120_000))
  return {
    cmd,
    repoPath,
    worktree,
    cwd: worktree !== '' ? worktree : repoPath,
    timeoutMs,
    service: String(service?.name ?? ''),
    source: String(service?.qualityCmd ?? '').trim() !== '' ? 'service' : 'project',
  }
}
