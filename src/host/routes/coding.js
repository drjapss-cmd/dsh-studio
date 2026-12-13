import { CODING_REVIEW_STATUS, cleanId, mergeCoding, sanitizeCoding } from '../domain.js'
import { changeRequestOf } from '../change-request.js'
import { CODING_REVIEW_VERDICT, isSelfReview, reviewDecision } from '../quality.js'
import { clearAgentFailure, noteAgentFailure } from '../dispatcher.js'
import { codingVerifyLine, qualitySummary, runCommand, runTaskQuality, taskExitGate, verifyCodingRecord } from '../executor.js'
import { compareCodingFacts } from '../gitlab-facts.js'
import { publishNoteMentions } from '../mention-note.js'
import { buildDiffView, parseStatusList } from '../task-diff.js'
import { parseMentions } from '../dispatcher.js'
import { mergeGateFor } from '../merge-gate.js'
import { rejectUnknownFields } from '../route-contract.js'
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
const INJECTED = ["applyConfig","commentTask","deleteProjectFolder","ensureWorktree","getDispatcher","mergePullRequest","publicState","publishMergeGate","readJsonBody","recordAudit","removeWorktree","sendJson","serviceOf","upsertById","workProjectOf"]
let host = {
  applyConfig: () => {},
  commentTask: undefined,
  getDispatcher: () => undefined,
  deleteProjectFolder: async () => ({}),
  ensureWorktree: () => {},
  mergePullRequest: async () => ({}),
  publicState: () => {},
  publishMergeGate: async () => ({}),
  readJsonBody: () => {},
  removeWorktree: () => {},
  sendJson: () => {},
  serviceOf: () => {},
  upsertById: () => {},
  workProjectOf: () => {},
}
/** Run-record verification, agent failure retry, worktree and project config. Host capabilities are injected by configureCodingRoutes(). */
export function configureCodingRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleCodingRoute({ method, route, req, res, store, url }) {
if (method === 'POST' && route === '/coding/github') {
  // Verify against GitHub: fetch the PR + files + commits + CI, compare with the file/commit counts the card self-reports, and record the result in coding.gitlab (legacy key name, now GitHub facts).
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const snapshot = store.snapshot()
  const task = snapshot.tasks.find(t => t.id === id)
  if (task === undefined) throw new Error(`no task ${id}`)
  const request = changeRequestOf(task)
  if (request === null || request.kind !== 'github' || request.number <= 0) throw new Error('This card is not linked to a GitHub pull request yet: open the PR from the card (or sync pull requests) first')
  const config = snapshot.config
  const project = (config.github?.projects ?? []).find(item => item.id === task.githubProject) ?? (config.github?.projects ?? [])[0]
  if (project === undefined) throw new Error('No GitHub repository configured (Settings → Integrations → GitHub)')
  const detail = await host.githubPullRequestDetail(config, project, request.number)
  const facts = compareCodingFacts(task.coding, { state: request.state, title: request.title }, detail)
  await store.mutate(state => {
    const target = state.tasks.find(t => t.id === id)
    if (target === undefined) return
    target.coding = { ...(target.coding ?? {}), gitlab: facts }
    target.updatedAt = Date.now()
  })
  host.sendJson(res, 200, { ok: true, facts, state: host.publicState(store) })
  return true
}
/* Re-verify code facts: runs automatically when a card enters "Pending Review", but it must be re-runnable after someone fixes the baseline / run record.
   Real-device case 2026-11-26: REQ-001's worktree.base was empty, causing a false report of "4 files not changed";
   previously the only way to re-trigger verification was to send the card back to "Pending Review" and push it again. */
if (method === 'POST' && route === '/task/verify-coding') {
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/task/verify-coding', body)
  const id = String(body.id ?? '')
  const task = store.snapshot().tasks.find(item => item.id === id)
  if (task === undefined) throw new Error(`no task ${id}`)
  const report = await host.autoVerifyCoding(store, id)
  const after = store.snapshot().tasks.find(item => item.id === id)
  host.sendJson(res, 200, { ok: true, report, verified: after?.coding?.verified ?? null, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/task/coding') {
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const action = String(body.action ?? 'update')
  const by = String(body.by ?? 'User').slice(0, 40)
  const snapshot = await store.mutate(state => {
    const task = state.tasks.find(t => t.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    if (action === 'clear') {
      task.coding = null
    } else if (action === 'review') {
      const base = sanitizeCoding(task.coding ?? {})
      /* Same rules as the studio_task_coding tool: no verdict given → pending; the author cannot approve their own work.
         Previously this defaulted to approved, so one click on "Approve review" in the panel finished it and the review was meaningless. */
      /* Accept both inputs: HTTP has always used status, the tool uses reviewStatus; passing the wrong one used to return 200 but still persist pending (issue #13). */
    const wanted = body.status ?? body.reviewStatus
    if (wanted === undefined || String(wanted).trim() === '') {
      throw new Error('A review needs a verdict: status or reviewStatus (approved / changes_requested / pending)')
    }
    if (!CODING_REVIEW_STATUS.includes(String(wanted).trim())) {
      throw new Error(`Unknown review verdict "${String(wanted)}": only ${CODING_REVIEW_STATUS.join(' / ')} are accepted`)
    }
    const status = reviewDecision(wanted, CODING_REVIEW_STATUS)
      const author = String(base.agent ?? '').trim()
      if (status === 'approved' && isSelfReview(author, by)) {
        throw new Error(`Self-review is not allowed: the author of this run record is "${author}" and the reviewer is also "${by}". Ask another expert to review`)
      }
      task.coding = sanitizeCoding({
        ...base,
        review: { status, by, at: Date.now(), note: String(body.note ?? '').slice(0, 600) },
      })
    } else if (action === 'merge') {
      // Same criterion as the tool: no self-reporting "merged" while the gate has not passed.
      const gate = mergeGateFor(state, task)
      if (gate.ready !== true) throw new Error(`Merge gate not passed: ${gate.blockers.join('; ')}`)
      const base = sanitizeCoding(task.coding ?? {})
      task.coding = sanitizeCoding({ ...base, mergedBy: by, mergedAt: Date.now() })
    } else {
      const patch = body.coding ?? body.patch ?? body
      task.coding = mergeCoding(task.coding ?? null, patch)
    }
    task.updatedAt = Date.now()
    return task
  })
  const task = snapshot.tasks.find(entry => entry.id === id)
  /* @mentions in review notes used to have no effect (only comments were parsed): when a review was rejected, writing "@Developer fix this"
     never reached the target. Now the note is turned into a comment and each mention is dispatched.
     forceComment: the review verdict must always land in the discussion — previously keyword guessing meant an approval ("LGTM, ready for test")
     left no comment, so people only saw what the developer said. */
  const verdict = action === 'review' ? (CODING_REVIEW_VERDICT[String(task?.coding?.review?.status ?? '')] ?? '') : ''
  const noteOut = action === 'review'
    ? await publishNoteMentions({ store, commentTask: host.commentTask, dispatcher: host.getDispatcher(), parseMentions }, { taskId: id, note: String(body.note ?? ''), by, label: 'Code review', verdict, forceComment: true })
    : { mentions: [], dispatched: [], commented: false }
  host.sendJson(res, 200, { ok: true, task, ...noteOut, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/task/coding/verify') {
  // Verify the run record against git facts in the worktree: the agent says which commits/files changed — are they really on the branch?
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const current = store.snapshot().tasks.find(entry => entry.id === id)
  if (current === undefined) throw new Error(`no task ${id}`)
  const report = await verifyCodingRecord(store.snapshot(), current)
  if (report.skipped === undefined) {
    await store.mutate(state => {
      const task = state.tasks.find(entry => entry.id === id)
      if (task !== undefined && task.coding !== null && task.coding !== undefined) {
        task.coding = sanitizeCoding({ ...task.coding, verified: report })
      }
      return task
    })
  }
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === id)
  host.sendJson(res, 200, {
    ok: true,
    report,
    line: codingVerifyLine(report),
    gate: taskExitGate(state, task),
    task,
    state: host.publicState(store),
  })
  return true
}
if (method === 'POST' && route === '/task/diff') {
  /* What code did this card actually change: read git facts straight from the repo (not the file names the agent self-reported).
     Read-only: no DB writes, no revision push — otherwise every click on "View code changes" would add a snapshot version.
     The directory prefers the card's worktree (the isolated copy is where the real edits happen), falling back to the project/service local code directory.
     The baseline likewise comes from the worktree record (base recorded when the tree was created), else the service/project baseBranch. */
  req.__studioReadOnly = true
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const snapshot = store.snapshot()
  const task = snapshot.tasks.find(entry => entry.id === id)
  if (task === undefined) throw new Error(`no task ${id}`)
  const config = snapshot.config
  const worktree = task.worktree ?? null
  const service = host.serviceOf(config, task)
  const project = host.workProjectOf(config, task)
  const dir = String(worktree?.path ?? '').trim()
    || String(service?.repoPath ?? '').trim()
    || String(project?.repoPath ?? '').trim()
  const firstLine = value => String(value ?? '').trim().split(/\r?\n/)[0] ?? ''
  if (dir === '') {
    host.sendJson(res, 200, { ok: true, skipped: 'This card has no code directory configured: fill in "Local code directory" on the project or service, or create a worktree first (Run records → Create worktree)' })
    return true
  }
  const git = (...args) => runCommand('git', ['-C', dir, ...args], 30_000)
  const inside = await git('rev-parse', '--is-inside-work-tree')
  if (inside.ok !== true) {
    host.sendJson(res, 200, { ok: true, skipped: `${dir} is not a usable git repository: ${firstLine(inside.stderr) || 'git unavailable'}` })
    return true
  }
  const head = await git('rev-parse', '--abbrev-ref', 'HEAD')
  const branch = String(worktree?.branch ?? '').trim() || String(head.stdout ?? '').trim()
  const wanted = String(body.base ?? worktree?.base ?? service?.baseBranch ?? project?.baseBranch ?? 'main').trim() || 'main'
  // The baseline branch may exist only on the remote (origin/main): verify each candidate in turn, and never diff against a name that does not exist.
  const candidates = [wanted, `origin/${wanted}`, 'main', 'master'].filter((item, index, all) => item !== '' && all.indexOf(item) === index)
  let base = ''
  for (const candidate of candidates) {
    if ((await git('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`)).ok === true) {
      base = candidate
      break
    }
  }
  if (base === '') {
    host.sendJson(res, 200, { ok: true, skipped: `Baseline branch not found (tried ${candidates.join(' / ')}): cannot diff this card's branch ${branch || '(unknown)'}` })
    return true
  }
  /* Optional commit: show only one commit's changes (the frontend "Commit" dropdown). Only hex short/long shas are accepted;
     first verify with rev-parse that it really exists in this repo, then diff <sha>^..<sha>. */
  const wantedCommit = String(body.commit ?? '').trim()
  let commitSha = ''
  let rangeRef = `${base}...HEAD`
  let rangeLabel = `${branch || '(no branch)'} ← ${base}`
  if (wantedCommit !== '') {
    if (/^[0-9a-f]{4,40}$/i.test(wantedCommit) !== true) {
      host.sendJson(res, 200, { ok: true, skipped: 'Invalid commit id: only 4–40 hex-digit shas are accepted' })
      return true
    }
    const verified = await git('rev-parse', '--verify', '--quiet', `${wantedCommit}^{commit}`)
    if (verified.ok !== true) {
      host.sendJson(res, 200, { ok: true, skipped: `Commit ${wantedCommit} not found (it may not be in this repository/branch)` })
      return true
    }
    commitSha = String(verified.stdout ?? '').trim()
    rangeRef = `${commitSha}^..${commitSha}`
    rangeLabel = `Commit ${commitSha.slice(0, 8)}`
  }
  // Optional commit list: lets the panel choose "All changes / a single commit".
  const log = await git('log', '--format=%h%x09%s', `${base}..HEAD`, '-n', '50')
  const commits = String(log.stdout ?? '').trim().split(/\r?\n/).filter(line => line.trim() !== '').map(line => {
    const [sha, ...rest] = line.split('\t')
    return { sha: String(sha ?? '').trim(), subject: rest.join('\t').trim() }
  }).filter(item => /^[0-9a-f]{4,40}$/i.test(item.sha))
  let numstat = await git('diff', '--numstat', rangeRef)
  if (numstat.ok !== true && commitSha !== '') {
    // The first commit of a repository has no parent: fall back to git show, still showing only this one commit's content.
    numstat = await git('show', '--format=', '--numstat', commitSha)
  }
  if (numstat.ok !== true) {
    host.sendJson(res, 200, { ok: true, skipped: `Cannot read changes for ${rangeRef}: ${firstLine(numstat.stderr)}` })
    return true
  }
  let patch = await git('diff', '--unified=3', rangeRef)
  if (patch.ok !== true && commitSha !== '') patch = await git('show', '--format=', '--unified=3', commitSha)
  // Change type (added / modified / deleted / renamed): the panel's tree view uses it to label each file.
  let nameStatus = patch.ok === true ? await git('diff', '--name-status', rangeRef) : { ok: false, stdout: '' }
  if (nameStatus.ok !== true && commitSha !== '') nameStatus = await git('show', '--format=', '--name-status', commitSha)
  const view = buildDiffView({ numstat: numstat.stdout, patch: patch.ok === true ? patch.stdout : '', nameStatus: nameStatus.stdout })
  // Report uncommitted changes separately: when the developer says "done" but forgot to commit, the code is not actually on the branch.
  const status = await git('status', '--porcelain')
  const dirty = parseStatusList(status.stdout)
  const dirtyNumstat = await git('diff', '--numstat', 'HEAD')
  const dirtyTotals = buildDiffView({ numstat: dirtyNumstat.stdout, patch: '' }).totals
  host.sendJson(res, 200, {
    ok: true,
    at: Date.now(),
    dir,
    branch,
    base,
    commit: commitSha,
    rangeLabel,
    commits,
    ...view,
    patchUnavailable: patch.ok !== true,
    uncommitted: {
      total: dirty.length,
      files: dirty.slice(0, 20),
      additions: dirtyTotals.additions,
      deletions: dirtyTotals.deletions,
    },
  })
  return true
}
if (method === 'POST' && route === '/task/file') {
  /* View the **full text** of a file (the full text in the panel's "Changes / Full file"): reads files in the repo only, anything out of bounds is rejected.
     Read-only route: no revision push, no audit. If the file cannot be read (deleted / new file not in the workspace), the reason is reported honestly. */
  req.__studioReadOnly = true
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const wanted = String(body.path ?? '').trim()
  const snapshot = store.snapshot()
  const task = snapshot.tasks.find(entry => entry.id === id)
  if (task === undefined) throw new Error(`no task ${id}`)
  if (wanted === '') {
    host.sendJson(res, 200, { ok: true, skipped: 'No file path given' })
    return true
  }
  const config = snapshot.config
  const worktree = task.worktree ?? null
  const service = host.serviceOf(config, task)
  const project = host.workProjectOf(config, task)
  const dir = String(worktree?.path ?? '').trim()
    || String(service?.repoPath ?? '').trim()
    || String(project?.repoPath ?? '').trim()
  if (dir === '') {
    host.sendJson(res, 200, { ok: true, skipped: 'This card has no code directory configured: fill in "Local code directory" on the project or service' })
    return true
  }
  const base = resolve(dir)
  const target = resolve(base, wanted)
  // Only files inside this repo/worktree may be read: `../` and absolute paths are rejected.
  if (target !== base && !target.startsWith(base + sep)) {
    host.sendJson(res, 200, { ok: true, skipped: 'Only files inside the repository directory can be viewed' })
    return true
  }
  try {
    const info = await stat(target)
    if (info.isFile() !== true) {
      host.sendJson(res, 200, { ok: true, skipped: 'This is not a file' })
      return true
    }
    /* Block symlinks too: a symlink in the repo pointing at /etc/passwd still has a literal path inside the repo. */
    const real = await realpath(target)
    const realBase = await realpath(base)
    if (real !== realBase && !real.startsWith(realBase + sep)) {
      host.sendJson(res, 200, { ok: true, skipped: 'Only files inside the repository directory can be viewed' })
      return true
    }
    const LIMIT = 200_000
    const buffer = await readFile(target)
    const capped = buffer.subarray(0, LIMIT)
    if (capped.includes(0)) {
      host.sendJson(res, 200, { ok: true, path: wanted, binary: true, bytes: info.size })
      return true
    }
    host.sendJson(res, 200, {
      ok: true,
      path: wanted,
      content: capped.toString('utf8'),
      bytes: info.size,
      truncated: info.size > capped.length,
      at: Date.now(),
    })
  } catch (error) {
    const reason = String(error?.message ?? error)
    host.sendJson(res, 200, { ok: true, skipped: /ENOENT/.test(reason) ? 'This file is not in the workspace (it may be a new file not written to disk, or deleted)' : `Cannot read this file: ${reason.slice(0, 120)}` })
  }
  return true
}
if (method === 'POST' && route === '/task/agent/fail') {
  // Record one AI failure (called by the dispatcher on a real failure; the agent may also report it itself).
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const plan = await noteAgentFailure(store, id, String(body.error ?? 'The AI did not finish this round'), String(body.by ?? 'System').slice(0, 60))
  if (plan === undefined) throw new Error(`no task ${id}`)
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === id)
  host.sendJson(res, 200, { ok: true, plan, task, gate: taskExitGate(state, task), state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/task/agent/retry') {
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const changed = await clearAgentFailure(store, id, String(body.by ?? 'User').slice(0, 60))
  if (!changed) throw new Error(`no task ${id}`)
  /* Clearing the failure count alone is not enough: tick() skips when dispatch.status === task.status,
     so "Re-dispatch" used to be a fake button — it said "the next round will pick it up automatically" but never re-dispatched.
     Clear the dispatch stamp too, so the next tick really dispatches again. */
  await store.mutate(state => {
    const task = state.tasks.find(entry => entry.id === id)
    if (task !== undefined) task.dispatch = null
  })
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === id)
  host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/task/worktree') {
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const action = String(body.action ?? 'create')
  const snapshotNow = store.snapshot()
  const task = snapshotNow.tasks.find(entry => entry.id === id)
  if (task === undefined) throw new Error(`no task ${id}`)
  if (action === 'remove') {
    const result = await host.removeWorktree(store, task, snapshotNow.config)
    host.sendJson(res, 200, { ok: result.ok, result, state: host.publicState(store) })
    return true
  }
  if (action === 'list') {
    // Pure read: listing worktrees does not change the DB and must not push a revision (issue #17)
    req.__studioReadOnly = true
    const service = host.serviceOf(snapshotNow.config, task)
    const project = host.workProjectOf(snapshotNow.config, task)
    const repo = String(service?.repoPath ?? project?.repoPath ?? '').trim()
    const listed = repo.length === 0
      ? { ok: false, stdout: '', stderr: 'The project has no local code directory configured' }
      : await runCommand('git', ['-C', repo, 'worktree', 'list', '--porcelain'], 20000)
    host.sendJson(res, 200, { ok: listed.ok, output: String(listed.stdout ?? ''), error: String(listed.stderr ?? ''), state: host.publicState(store) })
    return true
  }
  const info = await host.ensureWorktree(store, task, snapshotNow.config)
  host.sendJson(res, 200, {
    ok: info?.path !== undefined,
    worktree: info ?? null,
    skipped: info?.skipped ?? '',
    state: host.publicState(store),
  })
  return true
}
if (method === 'POST' && route === '/task/merge') {
  /* This route no longer merges: the control plane never merges a pull request (merging into the protected branch is a human step after TEST verification). It answers with the reason.
     GitLab CE has no "external status checks"; a commit status is only a visible record — for the gate to take effect, the merge must be performed by the platform. */
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/task/merge', body)
  try {
    const merged = await host.mergePullRequest(store, String(body.id ?? ''), { by: String(body.by ?? 'User').slice(0, 40) })
    host.sendJson(res, 200, { ok: true, merge: merged, state: host.publicState(store) })
  } catch (error) {
    host.sendJson(res, 400, { ok: false, error: String(error?.message ?? error).slice(0, 300) })
  }
  return true
}
if (method === 'POST' && route === '/task/merge-gate') {
  // Merge gate: compute "can it be merged" once and publish the verdict as a GitHub commit status (with "status checks must pass" enabled on the repo, this acts as the merge button).
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/task/merge-gate', body)
  const id = String(body.id ?? '')
  if (body.publish === false) {
    // Return the verdict only without publishing a status: machines without GitLab can still verify the gate itself (the self-check script takes this path).
    const snapshot = store.snapshot()
    const task = snapshot.tasks.find(entry => entry.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    host.sendJson(res, 200, { ok: true, gate: mergeGateFor(snapshot, task), mergeGate: task.mergeGate ?? null, published: false })
    return true
  }
  try {
    const result = await host.publishMergeGate(store, id, { by: String(body.by ?? 'User').slice(0, 40) })
    host.sendJson(res, 200, { ok: true, gate: result.gate, mergeGate: result.status, published: true, state: host.publicState(store) })
  } catch (error) {
    // GitLab not configured / no MR / cannot publish: all are "cannot do"; use 400 to state the reason so the panel does not just see a 500
    host.sendJson(res, 400, { ok: false, error: String(error?.message ?? error).slice(0, 300) })
  }
  return true
}
if (method === 'POST' && route === '/task/quality') {
  // Project check: run the quality command once in this project/service's code directory (the worktree if there is one),
  // write the result back to the card; the exit gate blocks on it. Triggered by "Run once" in the card drawer, or by an expert calling studio_task_quality.
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '')
  const by = String(body.by ?? 'User').slice(0, 40)
  /* The quality command defaults to a 120s timeout (compile-type gates were measured at 113s, right at the limit); running it synchronously ties up the request thread:
     the reverse proxy disconnects at 60s, the panel reports an error while the command keeps running, and the user cannot tell whether it ran.
     So it now "returns 202 on submit": the result is written back to the card once the background run finishes (runTaskQuality writes it anyway),
     and the frontend sees it through the existing /state polling. `wait:true` keeps the synchronous semantics for scripts/tools. */
  if (body.wait !== true) {
    host.sendJson(res, 202, { ok: true, queued: true, note: 'Submitted for background execution: the result will be written back to this card when done (visible after refresh), no need to wait here' })
    void runTaskQuality(store, id, { by }).catch(error => {
      /* recordAudit is injected by index.js; the optional chaining only supports old test stubs that do not inject it — it should never be missing in production. */
      host.recordAudit?.(store, { by, route: '/task/quality', level: 'write', status: 500, ok: false, summary: `Quality command failed to run: ${String(error?.message ?? error).slice(0, 120)}` })
    })
    return true
  }
  const result = await runTaskQuality(store, id, { by })
  const snapshot = store.snapshot()
  host.sendJson(res, 200, {
    ok: true,
    quality: result.quality,
    summary: qualitySummary(snapshot, result.task),
    gate: taskExitGate(snapshot, result.task),
    state: host.publicState(store),
  })
  return true
}
if (method === 'POST' && route === '/projects/save') {
  const body = await host.readJsonBody(req)
  const incoming = body.project ?? body
  if (String(incoming.name ?? '').trim() === '') throw new Error('Project name cannot be empty')
  const existing = store.snapshot().config.projects
  const wantedId = cleanId(incoming.id ?? incoming.name ?? incoming.key, 'proj')
  const saved = existing.find(item => item.id === wantedId)
  const merged = { ...incoming, id: wantedId, iterations: incoming.iterations ?? saved?.iterations ?? [] }
  await host.applyConfig(store, { projects: host.upsertById(existing, merged) })
  host.sendJson(res, 200, { ok: true, projects: store.snapshot().config.projects, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/projects/delete') {
  const body = await host.readJsonBody(req)
  const id = cleanId(body.id, 'proj')
  /* Error if it does not exist: previously deleting a non-existent project also returned 200 ok:true, so callers thought it was deleted (issue #16). */
  const existing = store.snapshot().config.projects
  if (!existing.some(entry => entry.id === id)) throw new Error(`no project ${id}`)
  /* With deleteFolder=true, also delete this project's Drive folder. Off by default: deleting the ledger entry and deleting files are two separate things. */
  if (body.deleteFolder === true) await host.deleteProjectFolder(store, id).catch(() => {})
  await host.applyConfig(store, { projects: existing.filter(entry => entry.id !== id) })
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/projects/iteration') {
  const body = await host.readJsonBody(req)
  const action = String(body.action ?? 'save')
  const projectId = cleanId(body.project, 'proj')
  const projects = store.snapshot().config.projects.map(project => {
    if (project.id !== projectId) return project
    if (action === 'remove') {
      return { ...project, iterations: project.iterations.filter(item => item.id !== cleanId(body.iteration, 'iter')) }
    }
    const wantedId = cleanId(body.iteration ?? body.name, 'iter')
    const saved = project.iterations.find(item => item.id === wantedId)
    const merged = {
      ...saved,
      id: wantedId,
      name: String(body.name ?? saved?.name ?? wantedId).slice(0, 60),
      start: Number(body.start ?? saved?.start) || 0,
      due: Number(body.due ?? saved?.due) || 0,
      status: ['planned', 'active', 'closed'].includes(String(body.status)) ? String(body.status) : (saved?.status ?? 'planned'),
    }
    return { ...project, iterations: host.upsertById(project.iterations, merged) }
  })
  await host.applyConfig(store, { projects })
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
  return false
}
