// GitHub integration (replaces the self-hosted GitLab client).
//
//   • branches, draft/open pull requests, PR comments (/revise)
//   • GitHub Actions / check-run status for a commit  (CI green is an input to the Human Gate)
//   • head_commit_sha tracking: a new head commit voids any review pass bound to the old SHA
//
// SAFETY: this module can NEVER merge into a protected branch. There is no merge function; every request
// goes through one choke point (`guardRequest`) that refuses merge endpoints, branch-protection edits,
// force pushes and ref deletion on protected branches, no matter who calls. Use a fine-grained PAT with
// contents:write (branches), pull_requests:write, checks:read, statuses:write — and NO merge/admin scope —
// and keep branch protection on `main` so GitHub itself enforces the same rule.
//
// Pure of the store: fetch is injectable so every behaviour is unit-testable offline.

import { isSha40 } from './card-contract.js'
import { createHmac, timingSafeEqual } from 'node:crypto'

export class GithubError extends Error {
  constructor(code, message, status = 0) {
    super(message)
    this.name = 'GithubError'
    this.code = code
    this.status = status
  }
}

export const DEFAULT_API = 'https://api.github.com'
export const DEFAULT_PROTECTED = ['main', 'master']

export function defaultGithubConfig() {
  return { apiUrl: DEFAULT_API, token: '', webhookSecret: '', protectedBranches: [...DEFAULT_PROTECTED], projects: [], syncEnabled: false, lastSyncAt: 0, lastSyncError: '' }
}

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/

/** config.github and its repositories. Tokens stay in the secret store (store.js strips them on persist). */
export function sanitizeGithub(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const apiUrl = String(input.apiUrl ?? DEFAULT_API).trim().replace(/\/+$/, '')
  const protectedBranches = (Array.isArray(input.protectedBranches) ? input.protectedBranches : DEFAULT_PROTECTED).map(name => String(name).trim()).filter(Boolean).slice(0, 20)
  const projects = []
  const seen = new Set()
  for (const [index, item] of (Array.isArray(input.projects) ? input.projects : []).slice(0, 50).entries()) {
    const source = item !== null && typeof item === 'object' ? item : {}
    const repo = String(source.repo ?? '').trim()
    if (!REPO_RE.test(repo)) continue
    let id = String(source.id ?? '').trim().slice(0, 40) || `gh-${index + 1}`
    while (seen.has(id)) id = `${id}-x`
    seen.add(id)
    projects.push({
      id,
      name: String(source.name ?? '').trim().slice(0, 80) || repo,
      repo,
      baseBranch: String(source.baseBranch ?? 'main').trim().slice(0, 100) || 'main',
      token: String(source.token ?? '').trim().slice(0, 300),
      // 'draft' (default) opens draft PRs; 'open' opens ready-for-review PRs. Neither merges.
      prMode: source.prMode === 'open' ? 'open' : 'draft',
      e2eWorkflow: String(source.e2eWorkflow ?? '').trim().slice(0, 100),
      testDeploy: sanitizeTestDeploy(source.testDeploy),
    })
  }
  return {
    apiUrl: /^https?:\/\/[^\s]+$/i.test(apiUrl) ? apiUrl : DEFAULT_API,
    token: String(input.token ?? '').trim().slice(0, 300),
    webhookSecret: String(input.webhookSecret ?? '').trim().slice(0, 200),
    protectedBranches: protectedBranches.length > 0 ? protectedBranches : [...DEFAULT_PROTECTED],
    projects,
    syncEnabled: input.syncEnabled === true,
    lastSyncAt: Number(input.lastSyncAt) || 0,
    lastSyncError: String(input.lastSyncError ?? '').slice(0, 300),
  }
}

export const DEPLOY_MODES = ['off', 'workflow_dispatch', 'webhook']
/** Workflow names that look like production are refused no matter what is configured. */
const PROD_LIKE = /prod|production|live|release-to/i

/**
 * TEST deployment settings for one repository. Always TEST: `environment` is not configurable.
 *   workflow_dispatch – GitHub Actions workflow (inputs: environment=test, sha, card). The workflow reports the
 *                       URL back with a signed `test.deployed` event.
 *   webhook           – POST to a release runner (e.g. Ask Mogul); its JSON answer carries `test_deploy_url`.
 */
export function sanitizeTestDeploy(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const workflow = String(input.workflow ?? '').trim().slice(0, 100)
  const webhookUrl = String(input.webhookUrl ?? '').trim().slice(0, 500)
  let mode = DEPLOY_MODES.includes(input.mode) ? input.mode : 'off'
  if (mode === 'workflow_dispatch' && (workflow === '' || PROD_LIKE.test(workflow))) mode = 'off'
  if (mode === 'webhook' && !/^https?:\/\/\S+$/i.test(webhookUrl)) mode = 'off'
  return {
    mode,
    workflow,
    ref: String(input.ref ?? '').trim().slice(0, 100),
    webhookUrl,
    webhookSecret: String(input.webhookSecret ?? '').trim().slice(0, 200),
    environment: 'test',
  }
}

export function testDeployConfigured(project) {
  return project?.testDeploy !== undefined && project.testDeploy.mode !== 'off'
}

export function githubReady(config, project) {
  const cfg = config?.github
  if (cfg === undefined || project === undefined) return false
  return (project.token || cfg.token) !== '' && REPO_RE.test(String(project.repo ?? ''))
}

/* ── The choke point ──────────────────────────────────────────────────────── */

/**
 * Throw if a request would merge, rewrite protected history, or edit branch protection.
 * `path` is the repo-relative path ("/pulls/12/merge"), `method` upper-case.
 */
export function guardRequest(method, path, protectedBranches = DEFAULT_PROTECTED, body = null) {
  const verb = String(method ?? 'GET').toUpperCase()
  if (verb === 'GET' || verb === 'HEAD') return
  // Normalise first: fetch collapses dot-segments and ignores a trailing slash, so the checks below must see the same path.
  const raw = String(path ?? '').split('?')[0]
  // (An encoded slash inside a branch name such as release%2F1 is fine; an encoded slash NEXT TO a dot-segment is not.)
  if (/(^|\/|%2f)(\.|\.\.|%2e|%2e%2e|%2e\.|\.%2e)(\/|%2f|$)/i.test(raw) || /%5c|\\/i.test(raw)) {
    throw new GithubError('bad_path', 'Request paths may not contain dot-segments or backslashes.', 403)
  }
  const clean = raw.replace(/\/+$/, '').replace(/\/{2,}/g, '/')
  if (/^\/pulls\/\d+\/merge$/.test(clean) || clean === '/merges' || /\/merge$/.test(clean)) {
    throw new GithubError('merge_forbidden', 'Merging is a human step: this integration never merges a pull request (protected branch + Human Gate).', 403)
  }
  if (/^\/branches\/.+\/protection/.test(clean) || /^\/rulesets/.test(clean)) {
    throw new GithubError('protection_forbidden', 'Branch protection and rulesets are never edited by the control plane.', 403)
  }
  // repository_dispatch and the Deployments API can start deployments to any environment: only the guarded TEST workflow dispatch is allowed.
  if (/^\/dispatches$/.test(clean) || /^\/deployments(\/|$)/.test(clean) || /^\/environments\//.test(clean)) {
    throw new GithubError('deploy_forbidden', 'Only a TEST workflow_dispatch may start a deployment. Production is a manual human step.', 403)
  }
  if (verb === 'POST' && /^\/actions\/workflows\/[^/]+\/dispatches$/.test(clean)) {
    const workflow = decodeURIComponent(clean.split('/')[3])
    // workflow_dispatch is allowed for TEST only: a production-looking workflow or any other environment is refused.
    if (PROD_LIKE.test(workflow) || String(body?.inputs?.environment ?? '') !== 'test') {
      throw new GithubError('deploy_forbidden', 'Only TEST deployments may be dispatched (inputs.environment must be "test"). Production is a manual human step.', 403)
    }
    return
  }
  // Direct commits through the contents API would bypass pull requests: only a non-protected, explicitly named branch is allowed.
  if (/^\/contents\//.test(clean) && (verb === 'PUT' || verb === 'DELETE')) {
    const branch = String(body?.branch ?? '')
    if (branch === '' || protectedBranches.includes(branch)) {
      throw new GithubError('protected_ref', 'Direct commits to a protected (or default) branch are refused: work on a task branch and open a pull request.', 403)
    }
  }
  const ref = /^\/git\/refs\/heads\/(.+)$/.exec(clean) ?? /^\/git\/refs\/(?:heads\/)?(.+)$/.exec(clean)
  if (ref !== null && (verb === 'PATCH' || verb === 'DELETE' || verb === 'PUT')) {
    const name = decodeURIComponent(ref[1])
    if (protectedBranches.includes(name)) throw new GithubError('protected_ref', `Refusing to ${verb} protected branch "${name}".`, 403)
    if (verb === 'PATCH' && body?.force === true) throw new GithubError('force_forbidden', 'Force-updating refs is not allowed.', 403)
  }
  if (verb === 'POST' && clean === '/git/refs' && body !== null && protectedBranches.includes(String(body.ref ?? '').replace(/^refs\/heads\//, ''))) {
    throw new GithubError('protected_ref', `Refusing to create protected branch "${body.ref}".`, 403)
  }
}

/** One REST call against one configured repository. */
export async function githubRequest(config, project, path, init = {}, deps = {}) {
  const cfg = config.github
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const health = deps.markHealth ?? (() => {})
  const method = String(init.method ?? 'GET').toUpperCase()
  const parsedBody = typeof init.body === 'string' ? (() => { try { return JSON.parse(init.body) } catch { return null } })() : (init.body ?? null)
  guardRequest(method, path, cfg.protectedBranches, parsedBody)
  const token = project.token || cfg.token
  if (token === '') throw new GithubError('no_token', 'No GitHub token configured for this repository', 401)
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'dsh-studio',
  }
  let body
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json'
    body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body)
  }
  let response
  try {
    response = await fetchImpl(`${cfg.apiUrl}/repos/${project.repo}${path}`, { method, headers, body, signal: AbortSignal.timeout(init.timeoutMs ?? 15_000) })
  } catch (error) {
    if (init.quiet !== true) health('github', 'fail', `Cannot reach GitHub: ${error?.message ?? error}`)
    throw error
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300)
    if (init.quiet !== true) health('github', 'fail', `HTTP ${response.status} ${detail}`)
    throw new GithubError('http_error', `GitHub ${response.status}: ${detail}`, response.status)
  }
  if (init.quiet !== true) health('github', 'ok')
  if (response.status === 204) return null
  return await response.json()
}

/* ── Branches and pull requests ──────────────────────────────────────────── */

export function branchNameFor(task) {
  const code = String(task.code || task.id).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
  const slug = String(task.title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `task/${code}${slug === '' ? '' : `-${slug}`}`
}

export async function createBranch(config, project, name, deps = {}) {
  const base = await githubRequest(config, project, `/git/ref/heads/${encodeURIComponent(project.baseBranch)}`, {}, deps)
  const sha = String(base?.object?.sha ?? '')
  if (sha === '') throw new GithubError('no_base', `Base branch ${project.baseBranch} has no head commit`)
  try {
    await githubRequest(config, project, '/git/refs', { method: 'POST', body: { ref: `refs/heads/${name}`, sha } }, deps)
  } catch (error) {
    if (error?.status === 422) return { name, sha, existed: true }
    throw error
  }
  return { name, sha, existed: false }
}

/** Opens a PR. Draft by default; the PR links back to the card with a marker so webhooks can find it. */
export async function openPullRequest(config, project, task, { head, title, body = '' }, deps = {}) {
  const draft = project.prMode !== 'open'
  const marker = `<!-- studio-card: ${task.id} -->`
  const created = await githubRequest(config, project, '/pulls', {
    method: 'POST',
    body: { title: title || task.title, head, base: project.baseBranch, draft, body: `${body}\n\n${marker}`.trim() },
  }, deps)
  return normalizePr(created)
}

export function normalizePr(raw) {
  return {
    number: Number(raw?.number) || 0,
    url: String(raw?.html_url ?? ''),
    title: String(raw?.title ?? ''),
    state: raw?.merged_at ? 'merged' : String(raw?.state ?? ''),
    draft: raw?.draft === true,
    head_ref: String(raw?.head?.ref ?? ''),
    head_commit_sha: String(raw?.head?.sha ?? ''),
    base_ref: String(raw?.base?.ref ?? ''),
    merged: raw?.merged === true || Boolean(raw?.merged_at),
    merge_commit_sha: String(raw?.merge_commit_sha ?? ''),
    body: String(raw?.body ?? ''),
  }
}

export async function getPullRequest(config, project, number, deps = {}) {
  return normalizePr(await githubRequest(config, project, `/pulls/${Number(number)}`, {}, deps))
}

export async function listOpenPullRequests(config, project, deps = {}) {
  const list = await githubRequest(config, project, '/pulls?state=open&per_page=50&sort=updated&direction=desc', {}, deps)
  return (Array.isArray(list) ? list : []).map(normalizePr)
}

/** Post `/revise` (or any note) on the PR, bound to the commit it was judged against. */
export async function commentOnPullRequest(config, project, number, body, deps = {}) {
  return await githubRequest(config, project, `/issues/${Number(number)}/comments`, { method: 'POST', body: { body: String(body).slice(0, 60_000) } }, deps)
}

/** Commit status used to publish the studio gates (review / e2e) next to GitHub's own checks. */
export async function postCommitStatus(config, project, sha, { state, context, description, targetUrl = '' }, deps = {}) {
  if (!['pending', 'success', 'failure', 'error'].includes(state)) throw new GithubError('bad_state', `bad status state ${state}`)
  return await githubRequest(config, project, `/statuses/${encodeURIComponent(sha)}`, {
    method: 'POST',
    body: { state, context: String(context).slice(0, 80), description: String(description ?? '').slice(0, 140), ...(targetUrl ? { target_url: targetUrl } : {}) },
  }, deps)
}

/**
 * Start a TEST deployment of one exact verified commit. TEST only (see guardRequest / sanitizeTestDeploy).
 * Returns { mode, requested, url? }: `webhook` mode may answer with the URL immediately; `workflow_dispatch`
 * returns no URL here (the workflow reports it back with a signed test.deployed event).
 */
export async function triggerTestDeploy(config, project, task, sha, deps = {}) {
  const cfg = project.testDeploy ?? sanitizeTestDeploy(null)
  if (cfg.mode === 'off') throw new GithubError('deploy_off', 'TEST deployment is not configured for this repository', 409)
  if (!isSha40(sha)) throw new GithubError('bad_sha', 'A verified, full 40-character lowercase commit SHA is required to deploy')
  if (cfg.mode === 'workflow_dispatch') {
    await githubRequest(config, project, `/actions/workflows/${encodeURIComponent(cfg.workflow)}/dispatches`, {
      method: 'POST',
      body: { ref: cfg.ref || project.baseBranch, inputs: { environment: 'test', sha, card: String(task.code || task.id) } },
    }, deps)
    return { mode: 'workflow_dispatch', requested: true, url: '' }
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const body = JSON.stringify({ environment: 'test', card_id: task.id, card_code: task.code ?? '', commit_sha: sha, repo: project.repo })
  const headers = { 'content-type': 'application/json' }
  if (cfg.webhookSecret !== '') headers['x-studio-signature-256'] = `sha256=${createHmac('sha256', cfg.webhookSecret).update(body).digest('hex')}`
  const response = await fetchImpl(cfg.webhookUrl, { method: 'POST', headers, body, signal: AbortSignal.timeout(deps.timeoutMs ?? 30_000) })
  const text = await response.text()
  if (!response.ok) throw new GithubError('deploy_failed', `TEST deploy webhook answered HTTP ${response.status}: ${text.slice(0, 200)}`, response.status)
  let answer = {}
  try { answer = JSON.parse(text) } catch { /* plain-text answers carry no URL */ }
  return { mode: 'webhook', requested: true, url: String(answer.test_deploy_url ?? answer.url ?? '').trim() }
}

/* ── CI status ────────────────────────────────────────────────────────────── */

/**
 * Fold check-runs (GitHub Actions) and legacy commit statuses into one verdict for a commit:
 *   green   – at least one signal and every signal succeeded (neutral/skipped count as OK)
 *   red     – any failure / timed out / cancelled / action_required
 *   pending – anything still queued or running, or no signal yet
 * Studio's own `studio/*` statuses are ignored so the gate cannot vouch for itself.
 */
export function foldCiStatus(checkRuns = [], statuses = []) {
  const signals = []
  for (const run of checkRuns) {
    const done = run.status === 'completed'
    signals.push({ name: String(run.name ?? ''), state: !done ? 'pending' : ['success', 'neutral', 'skipped'].includes(run.conclusion) ? 'success' : 'failure', url: String(run.html_url ?? '') })
  }
  for (const status of statuses) {
    if (String(status.context ?? '').startsWith('studio/')) continue
    signals.push({ name: String(status.context ?? ''), state: status.state === 'success' ? 'success' : status.state === 'pending' ? 'pending' : 'failure', url: String(status.target_url ?? '') })
  }
  const state = signals.length === 0 ? 'pending' : signals.some(item => item.state === 'failure') ? 'red' : signals.some(item => item.state === 'pending') ? 'pending' : 'green'
  const failing = signals.find(item => item.state === 'failure')
  return { state, total: signals.length, url: failing?.url || signals[0]?.url || '', signals }
}

export async function getCiStatus(config, project, sha, deps = {}) {
  const [runs, combined] = await Promise.all([
    githubRequest(config, project, `/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`, { quiet: true }, deps).catch(() => ({ check_runs: [] })),
    githubRequest(config, project, `/commits/${encodeURIComponent(sha)}/status`, { quiet: true }, deps).catch(() => ({ statuses: [] })),
  ])
  return foldCiStatus(runs?.check_runs ?? [], combined?.statuses ?? [])
}

/* ── Webhooks (inbound) ───────────────────────────────────────────────────── */

/** Constant-time check of `X-Hub-Signature-256` (GitHub) or `X-Studio-Signature-256` (our CI step). */
export function verifySignature(secret, rawBody, header) {
  if (String(secret ?? '') === '' || typeof header !== 'string' || !header.startsWith('sha256=')) return false
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
  const given = header.slice('sha256='.length)
  if (given.length !== expected.length) return false
  try { return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex')) } catch { return false }
}

/** Card id from a `<!-- studio-card: t-xxxx -->` PR marker. */
export function cardIdFromPr(pr) {
  const match = /<!--\s*studio-card:\s*([A-Za-z0-9_-]+)\s*-->/.exec(String(pr?.body ?? ''))
  return match === null ? '' : match[1]
}

/** Find the card a PR belongs to: marker first, then a branch name that contains the card code. */
export function matchPrToCard(tasks, pr) {
  const marked = cardIdFromPr(pr)
  if (marked !== '') {
    const hit = tasks.find(task => task.id === marked)
    if (hit !== undefined) return hit
  }
  const branch = String(pr.head_ref ?? '').toLowerCase()
  return tasks.find(task => String(task.code ?? '') !== '' && branch.includes(String(task.code).toLowerCase())) ?? null
}

/**
 * Normalise a GitHub webhook delivery into the few things the board cares about.
 * Returns null for events we ignore.
 */
export function parseWebhook(eventName, payload) {
  const repo = String(payload?.repository?.full_name ?? '')
  if (eventName === 'pull_request') {
    const pr = normalizePr(payload.pull_request)
    if (['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited'].includes(payload.action)) return { type: 'head_updated', repo, pr }
    if (payload.action === 'closed') return { type: pr.merged ? 'merged' : 'closed', repo, pr }
    return null
  }
  if (eventName === 'check_run' || eventName === 'check_suite' || eventName === 'workflow_run') {
    const node = payload.check_run ?? payload.check_suite ?? payload.workflow_run ?? {}
    const sha = String(node.head_sha ?? '')
    if (sha === '') return null
    const completed = node.status === 'completed'
    return { type: 'ci', repo, sha, completed, conclusion: String(node.conclusion ?? ''), name: String(node.name ?? ''), url: String(node.html_url ?? '') }
  }
  if (eventName === 'ping') return { type: 'ping', repo }
  return null
}
