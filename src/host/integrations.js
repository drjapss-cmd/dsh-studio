// dsh-studio · integration layer: GitHub / webhook alerts / platform health.
//
// Replaces the self-hosted GitLab client and the Feishu group-bot hooks:
//   • GitHub  – branches, draft/open PRs, GitHub Actions CI status, head_commit_sha tracking. NEVER merges.
//   • Alerts  – generic / Slack-style webhooks for Waiting for Human, Blocked and circuit-breaker escalations.
//
// This module does not import index.js; host capabilities are injected via configureIntegrations().
import { childTypeFor } from './card-graph.js'
import { partialRefusalMessage } from './execution-policy.js'

import { STATUSES } from './domain.js'
import { MERGE_GATE_NAME, mergeGateFor, mergeGateLine, mergeGateNeedsRefresh, sanitizeMergeGate } from './merge-gate.js'
import { emitEvent } from './events.js'
import {
  GithubError, branchNameFor, commentOnPullRequest, createBranch, getCiStatus, getPullRequest, githubReady, githubRequest,
  listOpenPullRequests, matchPrToCard, normalizePr, openPullRequest, postCommitStatus, testDeployConfigured, triggerTestDeploy,
} from './github.js'
import { ALERT_KINDS, alertForTransition, sendAlert } from './alerts.js'
import { applyHeadUpdate } from './v8-events.js'
import { v8PositionOf } from './v8-contract.js'
import { changeRequestOf } from './change-request.js'

let host = { newTaskId: () => '', serviceOf: () => undefined, getStore: () => null, createTask: null, createTasks: null, submitEvent: null }

/** Injected by index.js at mount time (no reverse import, to avoid cycles). */
export function configureIntegrations(services) {
  host = { ...host, ...(services ?? {}) }
}

/** Last outcome of the GitHub / alert side calls, for the panel. */
export const INTEGRATION = { lastError: '', lastAt: 0, lastSyncError: '', lastPushError: '' }

/**
 * Health of every external channel: last success / failure and consecutive failures.
 * Failures used to be log-only; now the Settings panel shows them in red.
 */
const CHANNELS = {
  github: { label: 'GitHub', hint: 'Branches, pull requests, GitHub Actions status and head_commit_sha tracking' },
  alerts: { label: 'Human alerts', hint: 'Slack-style / generic webhook alerts: Waiting for Human, Blocked, circuit-breaker escalations' },
  drive: { label: 'Document archive', hint: 'Optional requirement folders and deliverable documents (disabled unless configured)' },
  weknora: { label: 'WeKnora knowledge base', hint: 'Deliverables pushed to the knowledge base (retrieval)' },
  worktree: { label: 'Code isolation', hint: 'Creation and cleanup of git worktrees' },
  webhook: { label: 'Outbound webhooks', hint: 'Card moves / failed cases / gates / regression results pushed to external systems' },
}
const HEALTH = new Map()
export function healthState(channel) {
  if (!HEALTH.has(channel)) {
    HEALTH.set(channel, {
      channel,
      label: CHANNELS[channel]?.label ?? channel,
      hint: CHANNELS[channel]?.hint ?? '',
      ok: null,
      at: 0,
      lastOkAt: 0,
      lastErrorAt: 0,
      lastError: '',
      failures: 0,
      attempts: 0,
      skipped: 0,
    })
  }
  return HEALTH.get(channel)
}

/**
 * Integration health is not board data: it lives in a meta side key, survives restarts, and never bumps the
 * revision or adds a snapshot (counters that change every few seconds would make clients think the board changed).
 */
const HEALTH_KEY = 'integration-health'
let flushTimer = null

function flushHealth() {
  const store = host.getStore?.()
  if (store === undefined || store === null || typeof store.writeSide !== 'function') return
  const saved = {}
  for (const [channel, entry] of HEALTH) saved[channel] = { ...entry }
  void store.writeSide(HEALTH_KEY, saved)
}

function scheduleHealthFlush() {
  if (flushTimer !== null) return
  flushTimer = setTimeout(() => { flushTimer = null; flushHealth() }, 2000)
  flushTimer.unref?.()
}

/** Read the previous health table back on boot so a restart does not reset every channel to "never used". */
export function restoreHealth() {
  const store = host.getStore?.()
  if (store === undefined || store === null || typeof store.readSide !== 'function') return
  void Promise.resolve(store.readSide(HEALTH_KEY)).then(saved => {
    if (saved === null || typeof saved !== 'object') return
    for (const [channel, entry] of Object.entries(saved)) {
      if (entry === null || typeof entry !== 'object') continue
      HEALTH.set(channel, { ...healthState(channel), ...entry, channel })
    }
  }).catch(() => { /* start fresh */ })
}

/** Record one integration attempt. Never throws: health tracking must not break the caller. */
export function markHealth(channel, outcome, detail = '') {
  try {
    const entry = healthState(channel)
    const at = Date.now()
    entry.at = at
    if (outcome === 'skip') {
      entry.skipped += 1
      return
    }
    entry.attempts += 1
    if (outcome === 'ok') {
      entry.ok = true
      entry.lastOkAt = at
      entry.failures = 0
      entry.lastError = ''
    } else {
      entry.ok = false
      entry.failures += 1
      entry.lastErrorAt = at
      entry.lastError = String(detail ?? '').slice(0, 300)
      escalateHealth(channel, entry)
    }
    scheduleHealthFlush()
  } catch {
    /* ignore */
  }
}

/**
 * A channel that keeps failing escalates to the alert endpoints once, when it crosses the threshold
 * (config.alerts.escalateAfter, default 3), so bad news does not drown in the status stream.
 * The `alerts` channel itself never escalates through itself.
 */
export function escalateHealth(channel, entry) {
  try {
    if (channel === 'alerts') return
    const state = host.getStore()?.snapshot()
    if (state === undefined) return
    const after = Math.max(1, Number(state.config.alerts?.escalateAfter) || 3)
    if (entry.failures !== after) return
    const label = CHANNELS[channel]?.label ?? channel
    void sendAlert(state.config, {
      kind: 'escalation',
      level: 'critical',
      card: { id: '', code: '', title: `${label} integration` },
      detail: `${label} has failed ${entry.failures} times in a row. Latest error: ${entry.lastError}. Check Settings → Integration health.`,
    }, { markHealth })
  } catch {
    /* an escalation failure must not pollute the health table */
  }
}

/** Snapshot for the panel: every known channel, with state idle | ok | error. */
export function healthReport() {
  const channels = []
  for (const [channel, meta] of Object.entries(CHANNELS)) {
    const entry = HEALTH.get(channel) ?? { channel, label: meta.label, hint: meta.hint, ok: null, at: 0, lastOkAt: 0, lastErrorAt: 0, lastError: '', failures: 0, attempts: 0, skipped: 0 }
    channels.push({
      channel,
      label: entry.label,
      hint: entry.hint,
      ok: entry.ok,
      at: entry.at,
      lastOkAt: entry.lastOkAt,
      lastErrorAt: entry.lastErrorAt,
      lastError: entry.lastError,
      failures: entry.failures,
      attempts: entry.attempts,
      skipped: entry.skipped,
      state: entry.ok === null ? 'idle' : entry.ok ? 'ok' : 'error',
    })
  }
  const broken = channels.filter(item => item.state === 'error')
  return { channels, broken: broken.length, checkedAt: Date.now() }
}

/* ── GitHub ───────────────────────────────────────────────────────────────── */

/** A repository entry is usable when it has a repo slug and a token (its own or the global one). */
export function projectReady(config, project) {
  return githubReady(config, project)
}

export function githubConfigured(config) {
  return (config.github?.projects ?? []).some(project => githubReady(config, project))
}

const deps = () => ({ markHealth })

/** One REST call (health-tracked). Exposed for the panel's "test connection" button. */
export function githubCall(config, project, path, init) {
  return githubRequest(config, project, path, init, deps())
}

/** Which configured repository a card belongs to: explicit githubProject → service repo → project's first repo → the only repo. */
export function projectOf(config, task) {
  const list = config.github?.projects ?? []
  const explicit = String(task.githubProject ?? '')
  if (explicit !== '') {
    const found = list.find(project => project.id === explicit)
    if (found !== undefined) return found
  }
  const service = host.serviceOf(config, task)
  if (service !== undefined && service !== null && String(service.repoId ?? '') !== '') {
    const found = list.find(project => project.id === service.repoId)
    if (found !== undefined) return found
  }
  const work = (config.projects ?? []).find(entry => entry.id === task.project)
  for (const repoId of work?.repos ?? []) {
    const found = list.find(project => project.id === repoId)
    if (found !== undefined) return found
  }
  return list.length === 1 ? list[0] : undefined
}

/** PR facts for reconciliation with the card's self-reported coding record: pipeline, changed files, commits, CI. */
export async function githubPullRequestDetail(config, project, number) {
  const detail = { pipeline: null, changes: null, commits: [], ci: null }
  let pr = null
  try { pr = await getPullRequest(config, project, number, deps()) } catch { return detail }
  try {
    const status = await getCiStatus(config, project, pr.head_commit_sha, deps())
    detail.pipeline = { id: 0, status: status.state === 'green' ? 'success' : status.state === 'red' ? 'failed' : 'running', ref: pr.head_ref, url: status.url, at: Date.now() }
    const total = status.total
    if (total > 0) {
      const passed = status.signals.filter(signal => signal.state === 'success').length
      detail.ci = { total, passed, failed: status.signals.filter(signal => signal.state === 'failure').length, skipped: 0, source: 'check-runs' }
    }
  } catch { /* no CI configured: not an error */ }
  try {
    const files = await githubRequest(config, project, `/pulls/${number}/files?per_page=100`, { quiet: true }, deps())
    detail.changes = {
      files: (Array.isArray(files) ? files : []).slice(0, 300).map((file, index) => ({
        id: `f${index + 1}`,
        path: String(file.filename ?? '').slice(0, 300),
        change: file.status === 'added' ? 'added' : file.status === 'removed' ? 'deleted' : 'modified',
        additions: Number(file.additions) || 0,
        deletions: Number(file.deletions) || 0,
      })),
      commits: 0,
    }
  } catch { /* optional */ }
  try {
    const commits = await githubRequest(config, project, `/pulls/${number}/commits?per_page=100`, { quiet: true }, deps())
    if (Array.isArray(commits)) {
      detail.commits = commits.slice(0, 100).map((entry, index) => ({
        id: String(entry?.sha ?? `c${index + 1}`).slice(0, 60),
        sha: String(entry?.sha ?? '').slice(0, 40),
        title: String(entry?.commit?.message ?? '').split('\n')[0].slice(0, 160),
        author: String(entry?.commit?.author?.name ?? '').slice(0, 60),
      }))
      if (detail.changes !== null) detail.changes.commits = detail.commits.length
    }
  } catch { /* optional */ }
  return detail
}

/** Record the PR on the card (and track its head commit). Runs inside store.mutate. */
export function recordPullRequest(task, pr, project, ci = null, now = Date.now()) {
  task.githubProject = project.id
  task.githubPr = {
    number: pr.number,
    url: pr.url,
    title: pr.title.slice(0, 200),
    state: pr.state,
    draft: pr.draft,
    head_ref: pr.head_ref,
    head_commit_sha: pr.head_commit_sha,
    merged: pr.merged,
    merge_commit_sha: pr.merge_commit_sha,
    repo: project.repo,
    ci: ci === null ? (task.githubPr?.ci ?? null) : { state: ci.state, url: ci.url, at: now },
    at: now,
  }
  if (pr.head_commit_sha !== '') applyHeadUpdate(task, pr.head_commit_sha, now, 'GitHub')
}

/**
 * Sync open pull requests onto cards for one repository: match by the `studio-card` marker or the branch name,
 * record the PR, its CI state and head_commit_sha. A moved head commit voids earlier review passes
 * (see applyHeadUpdate). Syncing NEVER moves a card between columns: only control-plane events do.
 */
export async function githubSyncPullRequests(store, config, project) {
  const state = store.snapshot()
  const list = await listOpenPullRequests(config, project, deps())
  let matched = 0
  const updates = []
  for (const pr of list) {
    const card = matchPrToCard(state.tasks.filter(task => task.githubProject === undefined || task.githubProject === '' || task.githubProject === project.id), pr)
    if (card === null) continue
    let ci = null
    try { ci = await getCiStatus(config, project, pr.head_commit_sha, deps()) } catch { /* optional */ }
    updates.push({ id: card.id, pr, ci })
    matched += 1
  }
  if (updates.length > 0) {
    await store.mutate(draft => {
      for (const update of updates) {
        const task = draft.tasks.find(entry => entry.id === update.id)
        if (task !== undefined) recordPullRequest(task, update.pr, project, update.ci)
      }
    })
    /* Keep studio/merge-gate on the CURRENT head commit: a new commit starts with no status, so a repository that requires the
       check would stay blocked. Publish when the gate applies and mergeGateNeedsRefresh says so (first time, new commit,
       changed verdict, or a previous failed publish). Best effort. */
    for (const update of updates) {
      const fresh = store.snapshot()
      const task = fresh.tasks.find(entry => entry.id === update.id)
      if (task === undefined) continue
      const gate = mergeGateFor(fresh, task)
      if (gate.applicable === false || !mergeGateNeedsRefresh(task, { sha: update.pr.head_commit_sha, ready: gate.ready })) continue
      await publishMergeGate(store, update.id, { by: 'System' }).catch(error => { INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300) })
    }
  }
  return { listed: list.length, matched }
}

/** Sync one repository (or all with `syncEnabled`). Returns a summary; failures are recorded, not thrown. */
export async function githubSync(store, projectId, options = {}) {
  const config = store.snapshot().config
  const projects = (config.github?.projects ?? []).filter(project => (projectId === undefined || project.id === projectId))
  const summary = { repos: 0, listed: 0, matched: 0, errors: [] }
  for (const project of projects) {
    if (!githubReady(config, project)) { summary.errors.push(`${project.name}: not configured`); continue }
    summary.repos += 1
    try {
      const result = await githubSyncPullRequests(store, config, project)
      summary.listed += result.listed
      summary.matched += result.matched
      await store.mutate(draft => {
        const row = draft.config.github.projects.find(entry => entry.id === project.id)
        if (row !== undefined) { row.lastSyncAt = Date.now(); row.lastSyncError = '' }
        draft.config.github.lastSyncAt = Date.now()
        draft.config.github.lastSyncError = ''
      })
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 300)
      summary.errors.push(`${project.name}: ${message}`)
      INTEGRATION.lastSyncError = message
      await store.mutate(draft => { draft.config.github.lastSyncError = message }).catch(() => {})
    }
  }
  void options
  return summary
}

/** Create the card's branch and open its (draft by default) PR. Never merges. */
export async function openCardPullRequest(store, taskId, { head = '', title = '', body = '' } = {}) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === taskId)
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const project = projectOf(state.config, task)
  if (project === undefined || !githubReady(state.config, project)) throw new Error('No GitHub repository is configured for this card (Settings → Integrations → GitHub).')
  const branch = head || branchNameFor(task)
  const made = await createBranch(state.config, project, branch, deps())
  const pr = await openPullRequest(state.config, project, task, { head: made.name, title: title || task.title, body: body || `Card ${task.code || task.id}: ${task.v8?.card_goal ?? task.title}` }, deps())
  await store.mutate(draft => {
    const target = draft.tasks.find(entry => entry.id === taskId)
    if (target !== undefined) recordPullRequest(target, pr, project)
  })
  return { branch: made, pr }
}

/**
 * Publish the merge gate as a commit status on the PR's head commit (`studio/merge-gate`).
 * It is a visible record next to GitHub's own checks; GitHub branch protection can require it.
 */
export async function publishMergeGate(store, taskId, { by = 'agent' } = {}) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === taskId)
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const pr = changeRequestOf(task)
  if (pr === null || pr.kind !== 'github') throw new Error('This card is not linked to a GitHub pull request yet: open the PR from the card (or sync pull requests) first')
  const config = state.config
  const project = projectOf(config, task)
  if (project === undefined) throw new Error('No GitHub repository configured (Settings → Integrations → GitHub)')
  const gate = mergeGateFor(state, task)
  const description = mergeGateLine(gate).slice(0, 140)
  const sha = String(task.githubPr?.head_commit_sha || task.v8?.head_commit_sha || '')
  const base = {
    at: Date.now(),
    applicable: gate.applicable !== false,
    by: String(by ?? 'agent').slice(0, 40),
    state: gate.ready ? 'success' : 'failed',
    name: MERGE_GATE_NAME,
    sha,
    iid: pr.number,
    description,
    blockers: gate.blockers,
    error: '',
  }
  const write = async record => {
    await store.mutate(draft => {
      const target = draft.tasks.find(entry => entry.id === taskId)
      if (target !== undefined) target.mergeGate = record
    })
  }
  if (sha === '') {
    await write(sanitizeMergeGate({ ...base, state: 'failed', error: 'Cannot determine the head commit of the pull request' }))
    throw new Error('Cannot determine the head commit of the pull request: sync pull requests or push a commit to the branch first')
  }
  try {
    await postCommitStatus(config, project, sha, { state: gate.ready ? 'success' : 'failure', context: MERGE_GATE_NAME, description }, deps())
  } catch (error) {
    await write(sanitizeMergeGate({ ...base, state: 'failed', error: String(error?.message ?? error) }))
    throw error
  }
  const record = sanitizeMergeGate(base)
  await write(record)
  return { gate, status: record }
}

/**
 * Merging is a HUMAN action on GitHub (protected `main` + the single Human Gate after TEST E2E).
 * This function exists so old callers fail loudly and explain why, instead of silently doing nothing.
 */
export async function mergePullRequest() {
  throw new GithubError('merge_forbidden', 'The control plane never merges pull requests. After CI and TEST E2E pass, a human verifies on TEST and merges on GitHub (branch protection enforces the checks).', 403)
}

/* ── Alerts and effects ───────────────────────────────────────────────────── */

/**
 * Plain-text notice to humans (new bug, release published, an AI run that did not advance...). Replaces the Feishu
 * group broadcast. `kind` may be one of the alert kinds; anything else is sent as an opt-in `notice`.
 */
export async function notifyHumans(config, text, kind = 'notice') {
  const alertKind = ALERT_KINDS.includes(kind) ? kind : (kind === 'agent_failed' ? 'escalation' : 'notice')
  return await sendAlert(config, { kind: alertKind, level: alertKind === 'notice' ? 'info' : 'critical', card: { id: '', code: '', title: '' }, detail: String(text).slice(0, 1500) }, { markHealth })
}

/**
 * Fan one board change out to the outside world. Alerts only fire for situations that need a person
 * (Blocked / Waiting for Human); ordinary moves are written back to the linked PR as a comment (best effort).
 */
export function broadcastChange(store, task, from, to, by, kind) {
  const config = store.snapshot().config
  INTEGRATION.lastAt = Date.now()
  const fromLabel = STATUSES.find(entry => entry.id === from)?.label ?? from
  const toLabel = STATUSES.find(entry => entry.id === to)?.label ?? to
  const before = v8PositionOf({ ...task, status: from, blocked: kind === 'unblocked' ? task.blocked : null })
  const after = v8PositionOf(task)
  const alert = kind === 'blocked'
    ? { kind: 'blocked', level: 'critical', card: { id: task.id, code: task.code, title: task.title }, stage: after.stage, status: 'Blocked', detail: `Stopped at "${toLabel}". Reason: ${task.blocked?.reason || 'not provided'} (by ${by})` }
    : kind === 'unblocked' ? null : alertForTransition(task, { status: before.status }, after)
  if (alert !== null) {
    sendAlert(config, alert, { markHealth }).catch(error => { INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300) })
  }
  const project = projectOf(config, task)
  const pr = changeRequestOf(task)
  if (project !== undefined && githubReady(config, project) && pr?.kind === 'github') {
    const note = kind === 'blocked'
      ? `Board: this card is Blocked at "${toLabel}". Reason: ${task.blocked?.reason || 'not provided'} (${by})`
      : kind === 'unblocked'
        ? `Board: block cleared, continuing at "${toLabel}" (${by})`
        : `Board: ${fromLabel} → ${toLabel} (${by})`
    commentOnPullRequest(config, project, pr.number, note, deps()).catch(error => { INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300) })
  }
}

/**
 * Deploy the verified commit to TEST (never production). The request is made by the control plane, not by an
 * agent. `webhook` mode may answer with the URL right away, which is fed back as a `test.deployed` event;
 * `workflow_dispatch` mode waits for the workflow to report its URL with a signed `test.deployed` event.
 * A failed request is reported through the same event (deploy_ok=false), which Blocks the card and alerts a human.
 */
export async function runTestDeploy(store, task, sha) {
  const config = store.snapshot().config
  const project = projectOf(config, task)
  const report = payload => host.submitEvent?.(store, { name: 'test.deployed', source: 'control-plane', actor: 'System', payload: { card_id: task.id, head_commit_sha: sha, environment: 'test', ...payload } })
  if (project === undefined || !testDeployConfigured(project) || !githubReady(config, project)) {
    await report({ deploy_ok: false, error: 'No TEST deployment is configured for this repository' })
    return
  }
  try {
    const result = await triggerTestDeploy(config, project, task, sha, deps())
    markHealth('github', 'ok')
    if (result.url !== '') await report({ deploy_ok: true, test_deploy_url: result.url })
    else if (result.mode === 'webhook') await report({ deploy_ok: false, error: 'The TEST deploy webhook answered without a test_deploy_url' })
    // workflow_dispatch: the workflow posts test.deployed itself when TEST is live.
  } catch (error) {
    markHealth('github', 'fail', String(error?.message ?? error))
    await report({ deploy_ok: false, error: String(error?.message ?? error).slice(0, 250) })
  }
}

/**
 * Perform the side effects a committed control-plane event asked for. Always AFTER the board commit,
 * always best effort: a dead Slack endpoint must never undo a board transition.
 */
export async function runEffects(store, effects, { byName = 'System' } = {}) {
  const config = store.snapshot().config
  const results = [] // outcomes a caller may report (today: the generated split's created / refused result)
  for (const effect of effects ?? []) {
    try {
      const task = effect.card === undefined ? undefined : store.snapshot().tasks.find(entry => entry.id === effect.card || entry.code === effect.card)
      if (effect.type === 'alert') {
        const position = task === undefined ? { stage: '', status: '' } : v8PositionOf(task)
        await sendAlert(config, { kind: effect.kind, level: effect.level, detail: effect.detail, pr_url: effect.pr_url, head_commit_sha: effect.head_commit_sha, test_deploy_url: effect.test_deploy_url, stage: position.stage, status: position.status, card: task === undefined ? { id: '', code: '', title: '' } : { id: task.id, code: task.code, title: task.title } }, { markHealth })
      } else if (effect.type === 'github_status' && task !== undefined) {
        const project = projectOf(config, task)
        if (project !== undefined && githubReady(config, project)) await postCommitStatus(config, project, effect.sha, { state: effect.state, context: effect.context, description: effect.description }, deps())
      } else if (effect.type === 'github_comment' && task !== undefined) {
        const project = projectOf(config, task)
        const pr = changeRequestOf(task)
        if (project !== undefined && githubReady(config, project) && pr?.kind === 'github') await commentOnPullRequest(config, project, pr.number, effect.body, deps())
      } else if (effect.type === 'test_deploy' && task !== undefined) {
        await runTestDeploy(store, task, effect.sha)
      } else if (effect.type === 'create_children' && typeof host.createTask === 'function') {
        const parent = store.snapshot().tasks.find(entry => entry.id === effect.parent)
        if (parent !== undefined) {
          /* A generated split is proposed AS A WHOLE and created ALL OR NONE (owner decision 2026-12-13). The children are UNTRUSTED content, exactly like a
             person's intake: each one goes through the same validators (placement, relations, and - for a regulated project - the full-payload PHI screen).
             If ANY child is refused, NONE of the sibling cards is created, the refusal is explicit (a partial-content refusal naming every refused child),
             and the parent is left Blocked with the rationale preserved (a human decides). */
          const childType = childTypeFor(parent.type)
          const proposals = effect.children.map(child => ({
            title: child.title, type: childType, requirementId: parent.requirementId, project: parent.project, iteration: parent.iteration, service: parent.service,
            domain: parent.domain, parent: parent.id, v8: child.v8, by: byName,
          }))
          let outcome
          if (childType === '') {
            outcome = { ok: false, created: [], proposed: proposals.length, refused: proposals.map((proposal, index) => ({ index, title: String(proposal.title ?? '').slice(0, 120), code: 'no_children_allowed', message: `a ${parent.type} card cannot have children` })) }
          } else if (typeof host.createTasks === 'function') {
            outcome = await host.createTasks(store, proposals)
          } else {
            // A host without the atomic creator cannot honour all-or-none, so it must not create anything: fail closed rather than fall back to one by one.
            outcome = { ok: false, created: [], proposed: proposals.length, refused: [{ index: -1, title: '(whole proposal)', code: 'no_atomic_creator', message: 'this host cannot create a generated split all-or-none' }] }
          }
          if (outcome.ok === true) {
            results.push({ type: 'create_children', status: 'created', parent: parent.id, created: outcome.created.length, proposed: outcome.proposed })
          } else {
            const at = Date.now()
            const reason = partialRefusalMessage(outcome.refused, outcome.proposed).slice(0, 500)
            await store.mutate(state => {
              const target = state.tasks.find(entry => entry.id === parent.id)
              if (target === undefined) return
              target.blocked = { at, by: 'System', reason, until: 'human-decision' }
              target.blockedReason = reason
              // The rationale is PRESERVED on the card itself (not only in a transient log): what was proposed, what was refused and why, and that nothing was created.
              target.v8 = { ...(target.v8 ?? {}), split_refusal: { at, kind: 'partial_content_refusal', proposed: outcome.proposed, created: 0, refused: outcome.refused.slice(0, 10).map(item => ({ title: String(item.title ?? '').slice(0, 120), code: String(item.code ?? ''), message: String(item.message ?? '').slice(0, 300) })) } }
              target.history = [...(target.history ?? []), { at, by: 'System', status: target.status, note: `create_children refused as a whole: ${reason}`.slice(0, 400) }]
              target.comments = [...(target.comments ?? []), { id: `c-${at.toString(36)}-split`, author: 'System', body: `The proposed split was refused as a whole and NO sub-card was created.\n${outcome.refused.map(item => `- ${item.title || `card ${item.index + 1}`}: ${item.message}`).join('\n')}`.slice(0, 4000), at }]
            })
            results.push({ type: 'create_children', status: 'refused', code: 'partial_content_refusal', parent: parent.id, created: 0, proposed: outcome.proposed, refused: outcome.refused })
          }
        }
      }
    } catch (error) {
      INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300)
    }
  }
  if ((effects ?? []).length > 0) emitEvent('v8/effects', { count: effects.length })
  return results
}

export { changeRequestOf, normalizePr, sendAlert }
