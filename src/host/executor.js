// -------------------------------------------------- 执行记录与接口测试执行器（P4）
// 代码事实核对、用例执行、缺陷回流、健康检查。宿主级依赖通过 configureExecutor() 注入。

import { COVERAGE_TARGET, coverageStrength, draftCasesFromCriteria, isExecutable, normalizeCaseTitle, stripExecutableMarker } from './case-strength.js'
import { resolveDomain } from './domains.js'
import { resolveRelationPatch } from './card-relations.js'
import { humanMoveBlockers } from './v8-events.js'
import { changeRequestOf, pipelineStatusOf } from './change-request.js'
import { sanitizeV8Card, syncLegacyFields } from './v8-card.js'
import { gapMessage, needsTierPlan, sanitizeTier, testPlanSummary } from './test-plan.js'
import { pointAcceptanceGap } from './acceptance.js'
import { BLOCK_UNTIL, blockUntilMet } from './block-until.js'
import { reviewGate } from './quality.js'
import { CASE_HTTP_METHODS, ROLE_IDS, STATUS_IDS, STATUSES, nextRequirementCode, normalizePatch, roleIdsOf, sanitizeBaseline, sanitizeCase, sanitizeReqDoc, sanitizeRequirement, sanitizeTestRun, sanitizeUrl, text,
  canonicalAuthor,
  sanitizeCoding,
} from './domain.js'
import { qualityTargetFor, sanitizeQuality } from './card-quality.js'
import { nextCodeForTask } from './task-code.js'
import { requirementGate, requirementMatrix, requirementProgress } from './requirement-gate.js'
export { requirementGate, requirementMatrix, requirementProgress }
import { casesOfTasks, impactSummary } from './impact.js'
import { artifactSyncBlocker, mergeArtifacts } from './artifacts.js'
import { designGate, designGateOffNote, designRedirect } from './design.js'
import { requirementFolderNameOf } from './drive-folders.js'
import { larkUploadArgs } from './lark-upload.js'
import { commandArgs } from './cmd-args.js'
import { runCommand } from './run-command.js'
import { ensureKindFolder, ensureRequirementFolder } from './drive-sync.js'
import { collectCodingFromWorktree } from './task-diff.js'
/* 工作台汇总搬到 dashboard.js（2000 行闸门）；override 汇总也跟着过去了。 */
import { dashboardOf } from './dashboard.js'
import { RUN_LOG, parseMentions } from './dispatcher.js'
import { appendTeamMemory } from './team-memory.js'
import { pickRunner, registerRunner } from './runners.js'
import { syncArtifact as syncArtifactImpl } from './doc-sync.js'
import { runDbCase, sanitizeDbCase } from './db-runner.js'
import { emitEvent } from './events.js'
import { runShellCase } from './shell-runner.js'
import { runQualityCommand } from './quality-runner.js'
import { sanitizeCaseBrowser, runBrowserCase } from './browser-runner.js'
import { hostAllowed, resolveAllowedUrl } from './url-guard.js'
import { parseFeishuDocFetch } from './lark-doc.js'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'

let host = {}

export function configureExecutor(services) {
  host = services ?? {}
}

// ------------------------------------------------------- 执行记录与代码事实核对

/**
 * 核对执行记录和代码事实：agent 自报的提交/文件，分支上到底有没有。
 * 没有 worktree（隔离没开）或还没写执行记录时返回 skipped，不拦流程。
 */
/** 自动核对：进「待评审」时跑一次，把结果写回 coding.verified 并在 history 留痕。 */
export async function autoVerifyCoding(store, taskId) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === taskId)
  if (task === undefined || task.coding === null || task.coding === undefined) return null
  const report = await verifyCodingRecord(state, task)
  await store.mutate(draft => {
    const target = draft.tasks.find(entry => entry.id === taskId)
    if (target === undefined || target.coding === null || target.coding === undefined) return
    const skipped = report.skipped !== undefined
    target.coding = sanitizeCoding({ ...target.coding, verified: skipped ? null : report })
    const missingCommits = (report.missingCommits ?? []).length
    const missingFiles = (report.missingFiles ?? []).length
    target.history = [...(target.history ?? []), {
      at: Date.now(),
      by: 'System',
      status: target.status,
      note: skipped
        ? 'Code facts cannot be verified: ' + report.skipped
        : report.ok === true
          ? 'Code facts verified'
          : 'Code fact check failed: ' + missingCommits + ' commits / ' + missingFiles + ' files not found in the repository',
    }]
  })
  if (report.ok !== true && report.skipped === undefined) {
    emitEvent('gate/blocked', { taskId, gate: 'coding', blockers: ['Code fact check failed'] })
  }
  return report
}
export async function verifyCodingRecord(state, task) {
  const coding = task?.coding ?? null
  if (coding === null || coding === undefined) return { ok: false, skipped: 'This card has no run record yet' }
  const info = task?.worktree ?? null
  if (info === null || String(info.path ?? '').trim() === '') {
    return { ok: false, skipped: 'This card has no worktree (isolation is off or not created yet), so code facts cannot be read' }
  }
  const dir = String(info.path)
  const git = async (...args) => runCommand('git', ['-C', dir, ...args], 30000)
  const head = await git('rev-parse', '--abbrev-ref', 'HEAD')
  if (head.ok !== true) {
    const reason = (head.stderr || '').trim().split('\n')[0] ?? ''
    return { ok: false, skipped: `Cannot read the git repository of this worktree${reason === '' ? '' : `: ${reason}`}`.slice(0, 300) }
  }
  const branch = String(head.stdout ?? '').trim()
  const log = await git('log', '--format=%H', '-n', '200')
  const actualCommits = String(log.stdout ?? '').trim().split('\n').filter(item => item !== '')
  /* 基线怎么取：worktree.base 常常是空的（卡从项目兜底目录切出来的），
     以前只试 `${base}...HEAD`、失败再退 `HEAD~20` —— 分支不足 20 个提交时两个都失败，
     actualFiles 变成 []，于是「4 个文件没实际改动」这种**误报**（真机 2026-11-26，
     REQ-001 因此被挂上「准出剩两件只能由人做的事」）。
     现在按 merge-base 逐个试候选基线，全都解析不到时明确说「读不到」而不是断言没改。 */
  const base = String(info.base ?? '').trim()
  const candidates = [...new Set([base, base === '' ? '' : `origin/${base}`, 'origin/main', 'main', 'master', 'origin/master'].filter(item => item !== ''))]
  let actualFiles = []
  let baseUsed = ''
  for (const candidate of candidates) {
    const mergeBase = await git('merge-base', 'HEAD', candidate)
    if (mergeBase.ok !== true) continue
    const sha = String(mergeBase.stdout ?? '').trim()
    if (sha === '') continue
    const diff = await git('diff', '--name-only', sha, 'HEAD')
    if (diff.ok !== true) continue
    actualFiles = String(diff.stdout ?? '').trim().split('\n').filter(item => item !== '')
    baseUsed = candidate
    break
  }
  if (baseUsed === '') {
    return {
      ok: false,
      skipped: `Cannot resolve the baseline branch (tried ${candidates.join(' / ')}): worktree.base may be empty, or this branch contains no known baseline -- cannot read "changes relative to baseline", so no judgement is made`.slice(0, 300),
    }
  }
  /* 基线已经包含 HEAD（研发把分支提交并进了 master）时，「相对基线」天然是 0 个文件 ——
     这时改用**记录里那些提交本身**改了哪些文件当证据：提交在仓库里、且确实动了这些文件，
     就说明「说的改动是真的」。真机 2026-11-26：REQ-001 的 master 已被合到 1f15987，
     按基线算 0 个文件，于是 4 个文件被误报「没有实际改动」。 */
  if (actualFiles.length === 0) {
    const declaredShas = (coding.commits ?? []).map(item => String(item.sha ?? '').trim()).filter(item => item !== '')
    const union = new Set()
    for (const sha of declaredShas) {
      const show = await git('show', '--name-only', '--format=', sha)
      if (show.ok !== true) continue
      for (const file of String(show.stdout ?? '').trim().split('\n')) {
        if (file.trim() !== '') union.add(file.trim())
      }
    }
    if (union.size > 0) {
      actualFiles = [...union]
      baseUsed = `commit:${declaredShas.join(',')}`
    }
  }
  const status = await git('status', '--porcelain')
  const dirty = String(status.stdout ?? '').trim().split('\n').filter(item => item !== '')
  const declaredBranch = String(coding.branch ?? '').trim()
  const declaredCommits = (coding.commits ?? []).map(item => String(item.sha ?? '').trim()).filter(item => item !== '')
  const declaredFiles = (coding.files ?? []).map(item => String(item.path ?? '').trim()).filter(item => item !== '')
  const commitHit = sha => actualCommits.some(full => full.startsWith(sha.toLowerCase()) || sha.toLowerCase().startsWith(full.slice(0, 8)))
  const fileHit = path => actualFiles.some(item => item === path || item.endsWith(`/${path}`) || path.endsWith(`/${item}`))
  const missingCommits = declaredCommits.filter(sha => commitHit(sha) !== true)
  const missingFiles = declaredFiles.filter(path => fileHit(path) !== true)
  const branchOk = declaredBranch === '' || declaredBranch === branch
  return {
    at: Date.now(),
    branch,
    declaredBranch,
    branchOk,
    baseUsed,
    commitCount: { declared: declaredCommits.length, actual: actualCommits.length },
    fileCount: { declared: declaredFiles.length, actual: actualFiles.length },
    missingCommits: missingCommits.slice(0, 10),
    missingFiles: missingFiles.slice(0, 20),
    dirty: dirty.slice(0, 10),
    ok: branchOk && missingCommits.length === 0 && missingFiles.length === 0,
  }
}

/**
 * 研发没登记执行记录时，从 worktree 的 git 事实补一条（平台采集，不做推断）。
 * 实现在 task-diff.js：那边同时管着「读什么算改动」的口径，避免两处各解析一遍 git 输出。
 */
export async function autoCollectCoding(store, taskId) {
  return collectCodingFromWorktree(store, taskId, {
    git: args => runCommand('git', args, 30_000),
    commentTask,
  })
}

/* 渲染实现搬到 task-diff.js（executor 有 2000 行闸门）；这里 re-export，调用方不用改。 */
import { codingVerifyLine } from './task-diff.js'
export { codingVerifyLine }

// ------------------------------------------------------- 接口测试执行器（P4）

/** 允许打的 host：精确匹配，或 `*.example.com` 这种子域通配。
 *  规则搬到了 url-guard.js —— 浏览器用例也要用同一套，两边各写一份迟早不一致。 */
export { hostAllowed }

/** 把用例里的相对 URL 拼成绝对地址；不允许的 host 直接抛。 */
export function resolveCaseUrl(http, env, config) {
  const raw = String(http?.url ?? '').trim()
  if (raw.length === 0) throw new Error('This test case has no request URL configured')
  return resolveAllowedUrl(raw, env.baseUrl, config.testing.allowHosts)
}

/**
 * 每一步实际发出的请求头 = 环境头 → 用例顶层 headers → 该步 headers（后者覆盖前者），
 * 三层都做变量替换。以前只认顶层 headers：多步用例里「登录步不该带业务 cookie」这类需求
 * 无解，写了 step.headers 也会被静默丢弃（sanitize 不收、执行器不读）。
 */
export function stepHeaders(envHeaders, caseHeaders, stepHeadersRaw, vars) {
  const out = {}
  for (const source of [envHeaders ?? {}, caseHeaders ?? {}, stepHeadersRaw ?? {}]) {
    for (const [key, value] of Object.entries(source)) {
      const name = String(key).trim()
      if (name === '') continue
      out[name] = substituteVars(value, vars)
    }
  }
  return out
}

/** 跑一条接口用例：发请求、比状态码、比响应体片段。 */
/** 把 {{变量}} 换成当前上下文里的值；没有的变量原样留着，方便一眼看出漏配。 */
export function substituteVars(text, vars) {
  return String(text ?? '').replace(/\{\{\s*([A-Za-z0-9_.-]{1,40})\s*\}\}/g, (whole, name) => (
    vars[name] === undefined || vars[name] === null ? whole : String(vars[name])
  ))
}

/** 从 JSON 响应里取一个值：`data.token`、`items.0.id`；`header:x-request-id` 取响应头。 */
export function pickJsonPath(payload, path) {
  const text = String(path ?? '').trim()
  if (text === '') return ''
  if (text.toLowerCase().startsWith('header:')) return ''
  let cursor = payload
  for (const part of text.split('.')) {
    if (part === '') continue
    if (cursor === null || cursor === undefined) return ''
    cursor = Array.isArray(cursor) ? cursor[Number(part)] : cursor[part]
  }
  return cursor === null || cursor === undefined ? '' : String(cursor)
}

/** 用哪个测试环境（纯函数）。
 *
 *  没配环境时不要直接判死：用宿主的自身地址跑一遍 —— 否则新装后测试专家一写用例，
 *  卡就永远过不了闸门（issue #5 第 7 条）。这条回退只对"从面板/接口触发"生效，
 *  因为只有那条路径知道请求落在哪个地址上（options.origin）。
 */
export function resolveTestingEnv(config, options = {}) {
  const envs = Array.isArray(config?.testing?.envs) ? config.testing.envs : []
  const envId = String(options.env ?? config?.testing?.defaultEnv ?? '')
  const configured = envs.find(item => item.id === envId) ?? envs[0]
  if (configured !== undefined) return { env: configured, fallback: false }
  const origin = String(options.origin ?? '').trim()
  if (origin !== '') return { env: { id: 'inline', name: 'Local fallback (no test environment configured)', baseUrl: origin, inline: true }, fallback: true }
  return { env: undefined, fallback: false }
}

/**
 * 开跑之前先探一下环境。环境没起的时候，一整套用例会被刷成"失败"，
 * 需求准出还会因此被卡住——那不是用例坏了，是环境没开。
 * 任何 HTTP 响应（含 404/500）都算"活着"，只有连不上/超时才算不可达。
 */
export async function probeEnv(env, config, timeoutMs = 5000) {
  const baseUrl = String(env?.baseUrl ?? '').trim()
  const id = String(env?.id ?? '')
  if (baseUrl === '') return { ok: false, env: id, baseUrl: '', error: 'The environment has no baseUrl' }
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    return { ok: false, env: id, baseUrl, error: 'baseUrl is not a valid URL' }
  }
  const allow = Array.isArray(config?.testing?.allowHosts) ? config.testing.allowHosts : []
  if (!hostAllowed(url.hostname, allow)) {
    return { ok: false, env: id, baseUrl, error: `Host ${url.hostname} is not on the allowlist (Settings → Test Execution → Allowed hosts)` }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(Number(timeoutMs) || 5000, 15000)))
  const started = Date.now()
  try {
    const response = await fetch(baseUrl, { method: 'GET', signal: controller.signal, redirect: 'manual' })
    return { ok: true, env: id, baseUrl, status: response.status, ms: Date.now() - started }
  } catch (error) {
    const code = error?.cause?.code ?? error?.code ?? error?.name
    const reason = String(code ?? error?.message ?? error).slice(0, 120)
    return { ok: false, env: id, baseUrl, error: reason, ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 跑一条用例：怎么跑由注册表决定（runners.js）。这里只负责挑 runner 和兜底报错，
 * 以后加 DB / 浏览器执行器不用再改这个函数。
 */
export async function runOneCase(item, env, config, seedVars) {
  const runner = pickRunner(item)
  if (runner === null) {
    return { ok: false, status: 0, ms: 0, error: 'This test case has no executable definition: http / shell are both empty (add one before running)', preview: '' }
  }
  return runner.run(item, env, config, seedVars)
}

// 内置两种执行器：http（打接口）与 shell（跑命令）。后面的类型用 registerRunner 往这里加。
registerRunner('http', { match: item => item.http != null, run: (item, env, config, seedVars) => runHttpCase(item, env, config, seedVars) })
// shell 后注册 = 匹配优先级更高：两条都填的时候按 shell 跑（它是显式选择）。
registerRunner('shell', { match: item => item.shell != null, run: (item, env, config) => runShellCase(item, config) })
registerRunner('db', { match: item => item.db != null, run: (item, env, config) => runDbCase(item, config) })
// 浏览器最后注册 = 优先级最高：同时填了接口和浏览器时，按「真开页面」跑（它更接近用户看到的）
registerRunner('browser', { match: item => item.browser != null, run: (item, env, config) => runBrowserCase(item, env, config) })

async function runHttpCase(item, env, config, seedVars) {
  const started = Date.now()
  if (item.http == null) {
    return { ok: false, status: 0, ms: 0, error: 'This test case has no executable request definition yet (method/url)', preview: '' }
  }
  const vars = { ...(env.vars ?? {}), ...(item.http.vars ?? {}), ...(seedVars ?? {}) }
  const steps = (item.http.steps ?? []).length > 0
    ? item.http.steps
    : [{
        method: item.http.method,
        url: item.http.url,
        body: item.http.body,
        expectStatus: item.http.expectStatus,
        expectContains: item.http.expectContains,
        extract: {},
      }]
  const timeout = item.http.timeoutMs > 0 ? item.http.timeoutMs : config.testing.timeoutMs
  const stepResults = []
  let preview = ''
  let response = ''
  let status = 0
  let failure = ''
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const stepStarted = Date.now()
    const renderedUrl = substituteVars(step.url, vars)
    const renderedBody = step.body === '' ? '' : substituteVars(step.body, vars)
    let url
    try {
      url = resolveCaseUrl({ url: renderedUrl }, env, config)
    } catch (error) {
      failure = `Step ${index + 1}: ${error.message}`
      stepResults.push({ i: index + 1, method: step.method, url: renderedUrl, ok: false, status: 0, ms: Date.now() - stepStarted, error: error.message, preview: '' })
      break
    }
    const headers = stepHeaders(env.headers, item.http.headers, step.headers, vars)
    /* redirect: 'manual' —— 302 到 169.254.169.254 这类内网地址时不要把请求跟过去，
       直接把 3xx 当结果返回（用例自己判断）。 */
    const init = { method: step.method, headers, signal: AbortSignal.timeout(timeout), redirect: 'manual' }
    if (renderedBody !== '' && step.method !== 'GET' && step.method !== 'HEAD') {
      init.body = renderedBody
      if (Object.keys(headers).every(key => key.toLowerCase() !== 'content-type')) headers['content-type'] = 'application/json'
    }
    let resp
    let text = ''
    try {
      resp = await fetch(url, init)
      text = await resp.text()
    } catch (error) {
      const message = error?.name === 'TimeoutError' ? `Timed out (>${timeout}ms)` : `${error?.cause?.code ?? error?.message ?? error}`
      failure = `Step ${index + 1}: ${message}`
      stepResults.push({ i: index + 1, method: step.method, url, ok: false, status: 0, ms: Date.now() - stepStarted, error: message, preview: '' })
      break
    }
    status = resp.status
    preview = text.slice(0, 600)
    response = text.slice(0, 2000)
    for (const [name, path] of Object.entries(step.extract ?? {})) {
      if (String(path).toLowerCase().startsWith('header:')) {
        vars[name] = resp.headers.get(String(path).slice(7)) ?? ''
        continue
      }
      let parsed = null
      try { parsed = JSON.parse(text) } catch { parsed = null }
      vars[name] = parsed === null ? '' : pickJsonPath(parsed, path)
    }
    const statusOk = step.expectStatus > 0 ? status === step.expectStatus : (status >= 200 && status < 400)
    const containsOk = step.expectContains === '' ? true : text.includes(step.expectContains)
    const reasons = []
    if (!statusOk) reasons.push(step.expectStatus > 0 ? `Expected ${step.expectStatus}, got ${status}` : `Expected 2xx/3xx, got ${status}`)
    if (!containsOk) reasons.push(`Response does not contain "${step.expectContains}"`)
    const stepOk = reasons.length === 0
    stepResults.push({
      i: index + 1,
      method: step.method,
      url,
      ok: stepOk,
      status,
      ms: Date.now() - stepStarted,
      error: reasons.join('；'),
      preview: text.slice(0, 300),
    })
    // 多步之间是有依赖的（下一步用这一步的 token/id），前一步废了就没有继续的意义。
    if (!stepOk) {
      failure = `Step ${index + 1}: ${reasons.join('; ')}`
      break
    }
  }
  const ok = failure === ''
  return {
    ok,
    status,
    ms: Date.now() - started,
    error: failure,
    preview,
    response,
    steps: stepResults,
  }
}

/**
 * 跑一张卡上的用例（不传 caseIds 就跑全部有请求定义的用例）：
 * 结果写回用例、追加一条执行记录、失败的用例自动开缺陷卡。
 */
export async function runTaskCases(store, taskId, options = {}) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === String(taskId ?? ''))
  if (task === undefined) throw new Error('Task does not exist')
  const config = state.config
  const { env } = resolveTestingEnv(config, options)
  const wanted = Array.isArray(options.caseIds) && options.caseIds.length > 0
    ? new Set(options.caseIds.map(id => String(id)))
    : null
  const targets = (Array.isArray(task.cases) ? task.cases : [])
    /* 「哪些用例能跑」只有一个判据：isExecutable。以前这里手写 http/shell 两个条件——
       db 和浏览器用例建得出来、抽屉里也有 ▶ 了，却永远进不了这一层（AGENTS.md 记过的坑）。 */
    .filter(item => (wanted === null ? isExecutable(item) : wanted.has(item.id)))
  if (targets.length === 0) throw new Error('No executable test cases: API cases need method + url, shell cases need command, database cases need file + sql, browser cases need url (relative URLs are joined with the test environment baseUrl)')

  // 需要测试环境的是「要打地址」的那两种；纯 shell / 数据库用例不该被「环境不可达」挡住。
  if (targets.some(item => item.http != null || (item.browser != null && /^https?:\/\//i.test(String(item.browser.url ?? '')) !== true))) {
    if (env === undefined) throw new Error('No test environment configured (Settings → Test Execution): add one, or run from the panel (falls back to the host\'s own address)')
    const probe = env.inline === true ? { ok: true } : await probeEnv(env, config)
    if (probe.ok !== true) {
      throw new Error(`Test environment "${env.name || env.id}" is unreachable (${probe.error}): no test case was run; bring ${probe.baseUrl || 'baseUrl'} up first`)
    }
  }

  const by = String(options.by ?? 'System').slice(0, 40)
  /* shell / db 用例不需要测试环境：env 可能是 undefined，落库时读 env.id 会直接 TypeError
     （整卡跑 shell 用例报 Cannot read properties of undefined (reading 'id')）。 */
  const envId = env === undefined ? '' : String(env.id ?? '')
  const results = []
  // 串行跑，环境不稳时并发只会让失败更难归因。
  for (const item of targets) {
    const outcome = await runOneCase(item, env, config)
    results.push({ id: item.id, title: item.title, ...outcome })
    if (outcome.ok !== true && item.flaky !== true) {
      emitEvent('case/failed', { taskId: task.id, code: task.code ?? '', caseId: item.id, title: item.title, error: String(outcome.error ?? '').slice(0, 200) })
    }
    await store.mutate(draft => {
      const card = draft.tasks.find(entry => entry.id === task.id)
      if (card === undefined) return
      card.cases = (Array.isArray(card.cases) ? card.cases : []).map(entry => {
        if (entry.id !== item.id) return entry
        const note = outcome.ok
          ? `${String(item.http?.method ?? 'GET')} ${String(item.http?.url ?? '')} → ${outcome.status}（${outcome.ms}ms）`
          : `${String(item.http?.method ?? 'GET')} ${String(item.http?.url ?? '')} → ${outcome.error}`
        return {
          ...entry,
          result: outcome.ok ? 'pass' : 'fail',
          note: note.slice(0, 400),
          by,
          at: Date.now(),
          lastRun: { at: Date.now(), ok: outcome.ok, status: outcome.status, ms: outcome.ms, error: outcome.error, preview: outcome.preview, response: outcome.response ?? '', env: envId, steps: outcome.steps ?? [] },
        }
      })
      card.updatedAt = Date.now()
    })
  }

  const run = sanitizeTestRun({
    id: `run-${randomBytes(3).toString('hex')}`,
    at: Date.now(),
    by,
    env: envId,
    results,
  })
  await store.mutate(draft => {
    const card = draft.tasks.find(entry => entry.id === task.id)
    if (card === undefined) return
    card.testRuns = [...(Array.isArray(card.testRuns) ? card.testRuns : []), run].slice(-10)
    card.updatedAt = Date.now()
  })

  // 失败即开缺陷：复用 P3 的去重逻辑（同一条用例重复失败只加评论）。
  const bugs = []
  for (const outcome of results) {
    if (outcome.ok) continue
    const latest = store.snapshot().tasks.find(entry => entry.id === task.id)
    const item = (latest?.cases ?? []).find(entry => entry.id === outcome.id)
    if (item === undefined) continue
    // 不稳定用例失败不自动建缺陷：环境抖动、脚本不稳、数据异常造成的红灯不该污染缺陷池。
    if (item.flaky === true) {
      bugs.push({ caseId: outcome.id, title: outcome.title, bug: '', created: false, skipped: 'flaky' })
      continue
    }
    try {
      const bug = await host.autoBugFromCase(store, latest, item, by)
      bugs.push({ caseId: outcome.id, title: outcome.title, bug: bug?.bug?.code || bug?.bug?.id || '', created: bug?.created === true, skipped: String(bug?.skipped ?? '') })
    } catch (error) {
      bugs.push({ caseId: outcome.id, title: outcome.title, bug: '', created: false, error: String(error?.message ?? error) })
    }
  }

  const passed = results.filter(item => item.ok).length
  await commentTask(
    store,
    task.id,
    `API tests finished in environment "${env === undefined ? '(no test environment configured)' : (env.name || env.id)}": ${results.length} cases, ${passed} passed, ${results.length - passed} failed.`
      + (results.length - passed > 0 ? `\n\nFailed:\n${results.filter(item => !item.ok).map(item => `- ${item.title}: ${item.error}`).join('\n')}` : ''),
    by,
    'agent',
  )
  const envSummary = env === undefined ? { id: '', name: '', baseUrl: '' } : { id: env.id, name: env.name, baseUrl: env.baseUrl }
  return { run, env: envSummary, bugs, state: host.publicState(store) }
}

/**
 * 批量跑一批卡上的用例：卡与卡之间并发（互不依赖），同一张卡内部串行。
 * 默认对象是「待测试」列——测试这一列本来就该是流水线里最自动的一段。
 */
export async function runSuite(store, options = {}) {
  const state = store.snapshot()
  const ids = Array.isArray(options.taskIds) && options.taskIds.length > 0
    ? options.taskIds.map(String)
    : state.tasks.filter(task => task.status === 'test').map(task => task.id)
  const targets = ids.filter(id => state.tasks.some(task => task.id === id)).slice(0, 20)
  if (targets.length === 0) throw new Error('No cards to run: pass taskIds, or move cards into the "Pending Testing" column first')
  const limit = Math.max(1, Math.min(Number(options.concurrency) || state.config.testing.concurrency || 4, 8))
  const results = []
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, targets.length) }, async () => {
    while (cursor < targets.length) {
      const mine = cursor
      cursor += 1
      const id = targets[mine]
      try {
        const outcome = await runTaskCases(store, id, { env: options.env, by: options.by })
        results.push({ taskId: id, ok: true, total: outcome.run.total, passed: outcome.run.passed, failed: outcome.run.failed, bugs: outcome.bugs.length })
      } catch (error) {
        results.push({ taskId: id, ok: false, error: String(error?.message ?? error).slice(0, 300) })
      }
    }
  })
  await Promise.all(workers)
  return { concurrency: limit, tasks: results, state: host.publicState(store) }
}

/** 新建或修改一条需求；编号只在新建时分配，之后不再变。 */
/** 功能点的指纹：只比能跟卡片对上号的几列，避免时间戳之类的噪音触发变更。 */
export function requirementPointsFingerprint(points) {
  return JSON.stringify((points ?? []).map(point => [point.id, point.text, point.priority, point.owner ?? '']))
}

/** 这张卡是不是已经产出过东西：到了测试/验收/完成、签过字、跑过用例、有提交。 */
export function requirementTaskTouched(task) {
  if (['test', 'accept', 'done'].includes(String(task.status))) return true
  if (task.signoff !== null && task.signoff !== undefined) return true
  if ((task.cases ?? []).some(item => item.result === 'pass')) return true
  if ((task.coding?.commits ?? []).length > 0) return true
  return false
}

export async function saveRequirement(store, input) {
  /* 链接写坏了不能静默变成空串：issue #9 第 1 条（prd 传相对路径 → 返回"已保存"，实际存成空串，
     要再读一遍库才发现）。只认 sanitizeUrl 允许的形态，其余直接报错并说明合法格式。 */
  const links = input?.links
  if (links !== null && links !== undefined && typeof links === 'object') {
    for (const [key, label] of [['prd', 'PRD'], ['proto', 'Prototype'], ['acceptance', 'Acceptance criteria']]) {
      const raw = String(links[key] ?? '').trim()
      if (raw !== '' && sanitizeUrl(raw) === '') {
        throw new Error(`${label} link "${raw}" is invalid: only http(s)://, mailto:, # anchors, or site paths starting with / are accepted`)
      }
    }
  }
  // 部分更新（只带 id + 改动的字段）时，先把库里那条垫在下面，免得被判成「标题为空」。
  if (input.id !== undefined && input.id !== null) {
    const known = store.snapshot().requirements.find(item => item.id === String(input.id))
    if (known !== undefined) input = { ...known, ...input }
  }
  const draft = sanitizeRequirement({ ...input, id: input.id ?? '' })
  if (draft === undefined) throw new Error('Requirement title cannot be empty')
  let saved
  await store.mutate(state => {
    const existing = state.requirements.find(item => item.id === draft.id)
    // The domain comes from Settings -> Domains (an existing requirement keeps a value that has since been archived).
    draft.domain = resolveDomain(state.config.domains, draft.domain, existing?.domain ?? '')
    if (existing === undefined) {
      const now = Date.now()
      /* 以前没有 PRD 的新需求会被自动置成 status=review + review.pending（by「系统」），
         但没有评审人、也没有自动流转 —— 需求永久卡在「评审中」，准出长期挂一条 blocker（issue #5 第 11 条）。
         现在落 draft：想进评审就显式点评审，评审人才会被记录。 */
      const created = {
        ...draft,
        status: draft.status === 'review' && String(draft.links?.prd ?? '').trim() === '' && (draft.docs ?? []).every(doc => String(doc.content ?? '').trim() === '') && draft.baseline === null
          ? 'draft'
          : draft.status,
        review: draft.review,
        code: draft.code.length > 0 ? draft.code : nextRequirementCode(state.requirements),
        createdAt: now,
        updatedAt: now,
      }
      state.requirements.unshift(created)
      saved = created
      return
    }
    // 变更影响面：先记下旧值，覆盖之后再比，才能说清楚「改了哪几处」。
    /* 留痕口径（issue #116）：以前只有路由盯 7 个标量字段，改功能点 / 文档链接 / 澄清三问 /
       依赖一个字都不记 —— 而这几项恰恰决定要不要让研发重做。这里在覆盖前后各拍一张快照。 */
    const snapshotOf = item => ({
      title: String(item.title ?? ''),
      description: String(item.description ?? ''),
      points: requirementPointsFingerprint(item.points),
      links: JSON.stringify(item.links ?? {}),
      discovery: JSON.stringify(item.discovery ?? {}),
      dependsOn: JSON.stringify(item.dependsOn ?? []),
      pool: JSON.stringify(item.pool ?? {}),
      questions: JSON.stringify((item.questions ?? []).map(question => [question.text, question.status, question.answer])),
    })
    const before = snapshotOf(existing)
    const beforeText = { title: before.title, description: before.description }
    // 更新时的字段白名单：漏一个就会「保存成功但字段没变」（discovery 就是这样丢过一次）
    for (const key of ['title', 'description', 'project', 'iteration', 'owner', 'domain', 'priority', 'status', 'links', 'discovery', 'requester', 'source']) {
      existing[key] = draft[key]
    }
    // 排序与依赖单独处理：显式给了才覆盖，避免详情页保存别的字段时把它们清空。
    for (const key of ['order', 'dependsOn']) {
      if (input[key] !== undefined) existing[key] = draft[key]
    }
    // 功能点是需求的骨架：显式给了才覆盖，避免别的保存动作把矩阵清空。
    if (input.points !== undefined) existing.points = draft.points
    /* RICE 需求池打分（issue #223）：以前 `pool` 既不在上面的白名单、也没有像 points 这样单独判一句，
       于是 `studio_requirement_save(id, pool=…)` 算完 draft.pool 却**从不赋值** —— 返回「已保存」，
       库里仍是全 0，需求闸门上那条「还没做需求池打分」永远消不掉。 */
    if (input.pool !== undefined) existing.pool = draft.pool
    if (existing.code.length === 0) existing.code = nextRequirementCode(state.requirements)
    /* 逐字段写 history：from → to，by 用调用方给的名字（工具现在也传 by 了）。 */
    const after = snapshotOf(existing)
    const clipped = value => (String(value ?? '').length > 300 ? `${String(value).slice(0, 300)}…` : String(value ?? ''))
    const fieldLabel = { points: 'Feature points', links: 'Document links', discovery: 'Clarification questions', dependsOn: 'Dependencies', pool: 'RICE score', title: 'Title', description: 'Requirement details' }
    const historyRows = []
    for (const key of ['title', 'description', 'points', 'links', 'discovery', 'dependsOn', 'pool']) {
      if (before[key] === after[key]) continue
      historyRows.push({ at: Date.now(), by: String(input.by ?? input.operator ?? '').trim().slice(0, 60) || 'User', field: fieldLabel[key] ?? key, from: clipped(before[key]), to: clipped(after[key]) })
    }
    if (historyRows.length > 0) existing.history = [...(existing.history ?? []), ...historyRows].slice(-100)
    const changedParts = []
    if (existing.title !== beforeText.title) changedParts.push('Title')
    if (existing.description !== beforeText.description) changedParts.push('Requirement details')
    if (requirementPointsFingerprint(existing.points) !== before.points) changedParts.push('Feature points')
    if (JSON.stringify(existing.links ?? {}) !== before.links) changedParts.push('Document links')
    if (changedParts.length > 0) {
      // 只有内容（标题/明细/功能点）变了才算影响交付；改个文档链接不动签字。
      const substantive = changedParts.some(part => part !== 'Document links')
      const touched = substantive
        ? state.tasks.filter(task => task.requirementId === existing.id && requirementTaskTouched(task))
        : []
      const hadSignoff = existing.signoff !== null && existing.signoff !== undefined
      existing.change = {
        at: Date.now(),
        by: String(input.by ?? input.operator ?? '').trim().slice(0, 60) || 'User',
        parts: changedParts,
        affected: touched.slice(0, 60).map(task => ({ id: task.id, code: task.code, title: task.title, status: task.status })),
        // 用例跟卡走：需求改了，这些卡上的用例都得按新版重跑一遍。
        affectedCases: casesOfTasks(touched, 40),
        impact: impactSummary(touched),
        invalidated: substantive && hadSignoff,
      }
      // 卡还指着旧需求，签字就不作数了，要人重新确认一遍。
      if (existing.change.invalidated) existing.signoff = null
    }
    existing.updatedAt = Date.now()
    saved = existing
  })
  // 新建的需求顺手在云盘里建一个同名文件夹；失败只记录，不影响保存。
  if (saved !== undefined && String(saved.folder?.token ?? '').trim() === '') {
    try {
      await ensureReqFolder(store, saved.id)
    } catch {
      /* 文件夹建不出来时，需求详情里会显示原因，人补一次即可 */
    }
  }
  return saved
}

/** 一个需求的体检：按列/按类型分布、用例通过率、交付物、MR。 */
export function requirementRollup(state, id) {
  const requirement = state.requirements.find(item => item.id === id)
  if (requirement === undefined) return undefined
  const tasks = state.tasks.filter(task => task.requirementId === id)
  const byStatus = {}
  for (const status of STATUS_IDS) byStatus[status] = 0
  const byType = {}
  for (const task of tasks) {
    byStatus[task.status] = (byStatus[task.status] ?? 0) + 1
    byType[task.type] = (byType[task.type] ?? 0) + 1
  }
  const cases = { total: 0, pass: 0, fail: 0, pending: 0, skip: 0 }
  let checklistTotal = 0
  let checklistDone = 0
  const artifacts = []
  const mrs = []
  for (const task of tasks) {
    for (const item of task.cases ?? []) {
      cases.total += 1
      cases[item.result] = (cases[item.result] ?? 0) + 1
    }
    for (const item of task.checklist ?? []) {
      checklistTotal += 1
      if (item.done) checklistDone += 1
    }
    for (const artifact of task.artifacts ?? []) artifacts.push({ ...artifact, taskId: task.id, taskCode: task.code })
    const changeRequest = changeRequestOf(task)
    if (changeRequest !== null && changeRequest.url.length > 0) {
      mrs.push({ iid: changeRequest.number, url: changeRequest.url, title: changeRequest.title, state: changeRequest.state, taskId: task.id, taskCode: task.code })
    }
  }
  return {
    requirement,
    tasks,
    artifacts,
    mrs,
    byStatus,
    byType,
    metrics: {
      total: tasks.length,
      blocked: tasks.filter(task => task.blocked !== undefined && task.blocked !== null).length,
      done: tasks.filter(task => task.status === 'done').length,
      bugs: tasks.filter(task => task.type === 'bug' && task.status !== 'done').length,
      checklist: { total: checklistTotal, done: checklistDone },
      cases,
      artifacts: artifacts.length,
      mrs: mrs.length,
    },
  }
}

// ------------------------------------------------------------ 项目检查（本地质量命令）

/**
 * 跑一次项目检查，把结果记到卡上（task.quality），并在 history 留一行。
 * 命令配在服务的 qualityCmd（项目级兜底）；没配就明确报错，不要假装跑过了。
 * cwd 优先卡的 worktree：检查的是这次要交的代码，不是主目录上的代码。
 */
export async function runTaskQuality(store, taskId, { by = 'agent' } = {}) {
  const state = store.snapshot()
  const task = state.tasks.find(entry => entry.id === taskId)
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const target = qualityTargetFor(state.config, task, state.requirements ?? [])
  if (target === null) {
    throw new Error('The project/service of this card has no project check command configured (Settings → Projects → Project check, e.g. `npm run check`)')
  }
  if (target.cwd === '') {
    throw new Error(`A project check command is configured (${target.cmd}) but there is no code directory: set a local git path on the service or project`)
  }
  const result = await runQualityCommand(target)
  const quality = sanitizeQuality({ ...result, cmd: target.cmd, cwd: target.cwd, by, at: Date.now() })
  await store.mutate(draft => {
    const card = draft.tasks.find(entry => entry.id === taskId)
    if (card === undefined) return
    card.quality = quality
    const detail = quality.ok
      ? `Project check passed: ${target.cmd} (${(quality.ms / 1000).toFixed(1)}s)`
      : `Project check failed: ${target.cmd} (${quality.timedOut ? 'timed out' : `exit code ${quality.exitCode}`}, ${(quality.ms / 1000).toFixed(1)}s)`
    card.history = [...(card.history ?? []), { at: Date.now(), by, status: card.status, note: detail }]
  })
  return { task: store.snapshot().tasks.find(entry => entry.id === taskId), target, quality }
}

/**
 * 卡上的项目检查结果（给面板用）：配了什么、跑过没有、通过没有。
 * 只读，方便抽屉和守卫共用同一份判断。
 */
export function qualitySummary(state, task) {
  const target = qualityTargetFor(state?.config ?? {}, task, state?.requirements ?? [])
  const quality = task?.quality ?? null
  return {
    configured: target !== null,
    cmd: target?.cmd ?? '',
    cwd: target?.cwd ?? '',
    service: target?.service ?? '',
    ran: quality !== null,
    ok: quality?.ok === true,
    at: quality?.at ?? 0,
    exitCode: quality?.exitCode ?? null,
    timedOut: quality?.timedOut === true,
    ms: quality?.ms ?? 0,
    stale: quality !== null && task?.coding !== null && task?.coding !== undefined && quality.at < (task.coding.updatedAt ?? 0),
  }
}

/**
 * 卡能不能进「已完成」：验收清单全勾、用例全过、不处在阻塞中、子卡收口、项目检查通过、代码评审有结论。
 *
 * **不再要求人签字**（2026-12-02 用户决定）：所有可验项都有标准时，卡可以自动收口
 * （`src/host/auto-accept.js` 由派单 tick 判），人仍可以手动推、打回或 override。
 * 需求级验收签字保留（整条需求交付的责任锚点，见 requirement-gate.js）。
 * 没过就抛错，除非显式带 override 理由（会记进状态历史）。
 */
/** structuredClone 抛「Cannot clone object of unsupported type」时的兜底：
 *  展示用的那份快照不该把整次状态流转作废（issue #14）。 */
const safeClone = value => {
  try { return structuredClone(value) } catch { /* 落到 JSON 兜底 */ }
  try { return JSON.parse(JSON.stringify(value)) } catch { return null }
}

/**
 * 子卡闸门：一张卡只要有子卡（缺陷卡、拆出来的卡），就必须**所有子卡都完成**，才允许主卡收口。
 *
 * 真机场景（2026-11-23）：主卡 REQ-2026-007-4 被要求签字时，它的子卡 BUG-038 还在待验收、
 * 用例刚复跑通过、字也没签——用户签了主卡，等于在 bug 还开着的时候就验收了。
 * 规则改成：主卡要等子卡全部收口。（2026-12-02 起卡级不再要求人签字，这里只判「子卡完成」。）
 */
export function childTaskBlockers(state, task) {
  const parentId = String(task?.id ?? '')
  if (parentId === '') return []
  const children = (state?.tasks ?? []).filter(item => String(item.parent ?? '') === parentId)
  if (children.length === 0) return []
  const name = item => item.code || item.id
  const blockers = []
  const pending = children.filter(item => item.status !== 'done')
  if (pending.length > 0) {
    blockers.push(`${pending.length} child cards are not finished (${pending.slice(0, 3).map(name).join(', ')}): the parent card cannot be closed until its child cards are done`)
  }
  return blockers
}

export function taskExitGate(state, task) {
  const blockers = []
  const warnings = []
  const checklist = task.checklist ?? []
  const unchecked = checklist.filter(item => item.done !== true)
  if (unchecked.length > 0) {
    blockers.push(`${unchecked.length} acceptance checklist items are unchecked: ${unchecked.slice(0, 3).map(item => item.text).join(', ')}`)
  }
  const cases = task.cases ?? []
  /* 「用例全绿」曾经是假的：全库 101 条用例里 0 条带可执行定义（http/shell/db），
     而门禁只把「没有用例」和「没跑」当 warning —— 于是 0/0 也能通过。
     现在：有用例但一条都跑不了、或跑得了但一条都没通过，都算阻断。 */
  const executable = cases.filter(item => isExecutable(item))
  const executablePassed = executable.filter(item => item.result === 'pass')
  if (cases.length > 0 && executable.length === 0) {
    blockers.push(`All ${cases.length} test cases have only a title and none has an executable definition (http / shell / db) -- cannot tell whether anything was verified`)
  } else if (executable.length > 0 && executablePassed.length === 0) {
    blockers.push(`None of the ${executable.length} executable test cases has passed (0 passed so far)`)
  }
  const failed = cases.filter(item => item.result === 'fail')
  if (failed.length > 0) blockers.push(`${failed.length} test cases failed: ${failed.slice(0, 3).map(item => item.title).join(', ')}`)
  // CI gate: a pipeline that really ran and failed blocks completion (cards without GitHub CI have no status, so nothing is flagged).
  if (pipelineStatusOf(task) === 'failed') blockers.push('CI did not pass: the latest GitHub Actions run on the head commit failed')
  if (task.blocked !== undefined && task.blocked !== null && !blockUntilMet(task, state?.tasks ?? [])) blockers.push('This card still has a Blocked flag')
  /* 子卡没完成时主卡不许收口。 */
  blockers.push(...childTaskBlockers(state, task))
  /* 卡级不再要求人签字（2026-12-02）：所有可验项都过就可以收口，自动验收记录由 tick 写
     （见 auto-accept.js）。历史签字留作追溯，不再参与判定。 */
  if (cases.length === 0) {
    /* 用例闸门（config.caseGate，默认开）：代码/测试类的卡一条用例都没有，就不许收口。
       以前这里只是 warning —— 真机 20 张到过验收的卡里有 6 张零用例，门禁没拦，
       于是「门禁一次通过率」91%（产品定义里 >90% 说明这道门太松）。
       产品/设计/需求卡不适用：它们本来就不该被用例卡住。 */
    const codeLike = ['dev', 'test', 'bug'].includes(String(task.type ?? ''))
    if (codeLike && state?.config?.caseGate?.enabled !== false) {
      blockers.push('This is a code/test card but has no test case at all: add at least one (any executable definition: http / shell / db / browser) and get it passing')
    } else {
      warnings.push('This card has no test cases; add at least one main-flow case')
    }
  }
  else {
    const pending = cases.filter(item => item.result === 'pending' || item.result === 'skip').length
    if (pending > 0) warnings.push(`${pending} test cases have not been run`)
  }
  /* 三层测试（单元 / 集成 / 端到端）：代码类卡上，每条线要么有可执行用例，要么由测试专家
     在测试计划里写明「不适用 + 理由」。以前一条打接口的用例就能让卡收口，
     代码分支与页面上的真实操作没人验，「测过了」只覆盖了集成这一层。 */
  if (needsTierPlan(task) && state?.config?.caseGate?.enabled !== false && state?.config?.caseGate?.tiers !== false && cases.length > 0) {
    const plan = testPlanSummary(cases, task.testPlan)
    if (plan.gaps.length > 0) blockers.push(gapMessage(plan.gaps))
  }
  const artifacts = task.artifacts ?? []
  // 核对过但没通过：给一句提醒（不拦准出：拦不拦是产品决定）。
  const coding = task.coding ?? null
  /* 代码评审进准出：有执行记录就必须有评审结论，且不能被评审为「要改」。
     以前 coding.review 完全不参与准出 —— pending 或 changes_requested 的卡照样能推到完成。 */
  if (coding !== null) {
    const reviewStatus = String(coding.review?.status ?? '')
    if (reviewStatus === '' || reviewStatus === 'pending') blockers.push('Code review has no verdict yet: have the reviewer write approved / changes_requested with studio_task_coding action=review')
    else if (reviewStatus === 'changes_requested') blockers.push(`Code review requires changes: ${String(coding.review?.note ?? '').slice(0, 80) || 'the reviewer requested changes'}`)
  }
  /* 研发写完了却没登记单测：代码卡最容易被「跑起来了」糊过去。
     要么补单测，要么在测试计划里写明单元测试为什么不适用（纯配置/文案类可以这么写）。 */
  if (coding !== null && (coding.commits ?? []).length > 0) {
    const unitTotal = Number(coding.unitTests?.total) || 0
    const declared = (task.testPlan?.tiers ?? []).some(item => String(item?.tier ?? '') === 'unit' && item?.applicable === false)
    if (unitTotal === 0 && !declared) blockers.push('The developer has not registered unit tests (unitTests in studio_task_coding): add them, or state in the test plan why unit tests do not apply')
  }
  /* 项目检查（本地质量命令，如 `npm run check`）：配了就必须跑过。
     只对「有代码改动」的卡要求（coding !== null）—— 产品卡、设计卡不该被代码命令拦住。
     跑过但不通过一律拦：这是唯一一处「机器跑出来的证据」参与准出。 */
  const quality = qualitySummary(state, task)
  if (quality.configured === true) {
    if (quality.ran !== true) {
      if (coding !== null) blockers.push(`The project has a check command (${quality.cmd}) that has not been run on this card: run it once with studio_task_quality`)
    } else if (quality.ok !== true) {
      blockers.push(`Project check failed: ${quality.cmd} (${quality.timedOut ? 'timed out' : `exit code ${quality.exitCode}`})`)
    }
  }
  if (coding?.verified !== null && coding?.verified !== undefined && coding.verified.ok !== true) {
    warnings.push('Code fact check failed: ' + String((coding.verified.missingCommits ?? []).length) + ' commits / ' + String((coding.verified.missingFiles ?? []).length) + ' files not found in the repository')
  }
  if (artifacts.length === 0) warnings.push('No deliverables registered')
  else {
    /* 只有标题、又没有链接（ref）= 谁也读不到内容：这种「交付物」不能算交付过。
       有 ref 的（外链 / 文件路径）读到的是别人家的文档，不算缺正文 —— 只在提示里说一句。 */
    const hollow = artifacts.filter(item => String(item.content ?? '').trim() === '' && String(item.ref ?? '').trim() === '')
    if (hollow.length > 0) blockers.push(`${hollow.length} deliverables have only a title and no link: add content under the card's Deliverables, or re-register with studio_task_artifact including content`)
    const noBody = artifacts.filter(item => String(item.content ?? '').trim() === '').length
    if (noBody > hollow.length) warnings.push(`${noBody - hollow.length} deliverables have no body (they have links; the content is behind the link)`)
  }
  // 服务依赖：上游服务还有没做完的卡时，这张卡先别收口（接口契约/联调顺序）。
  const deps = host.serviceDependencies(state, task)
  if (deps !== undefined && deps.pending > 0) {
    const waiting = deps.rows.filter(row => row.open > 0)
    blockers.push(`Dependent services are not finished: ${waiting.map(row => `${row.name} (${row.open} cards: ${row.titles.join(', ')})`).join('; ')}`)
  }
  // 执行记录 vs 代码事实：agent 自报的提交/文件跟分支上的真实情况对不上，就不许收口。
  const verified = task.coding?.verified ?? null
  if (verified !== null && verified.ok !== true) {
    const bits = []
    if (verified.branchOk !== true) bits.push(`branch mismatch (record says ${verified.declaredBranch}, actual is ${verified.branch})`)
    if ((verified.missingCommits ?? []).length > 0) bits.push(`${verified.missingCommits.length} recorded commits not found on the branch`)
    if ((verified.missingFiles ?? []).length > 0) bits.push(`${verified.missingFiles.length} recorded files have no actual changes`)
    if (bits.length > 0) blockers.push(`Run record does not match the code: ${bits.join('; ')}`)
  } else if (verified === null && task.coding !== null && task.coding !== undefined && task.worktree !== null && task.worktree !== undefined) {
    warnings.push('The run record has not been checked against code facts yet (use "Verify code facts" on the run record page)')
  }
  // 同服务并行：几张卡同时改一个服务，合并时要人盯着。
  const parallel = host.serviceConflicts(state, task)
  if (parallel !== undefined) {
    warnings.push(`Service "${parallel.name}" has ${parallel.count} other cards in progress (${parallel.tasks.slice(0, 3).map(item => item.code).join(', ')}); align before merging to avoid overwriting each other`)
  }
  /* 卡挂了功能点、但需求里那个功能点没有验收条件：协作链会标黄、需求级准出也会拦。
     这是 warning 不是 blocker —— 卡的清单/用例/签字都齐了就该能收口，但不能装作没看见。 */
  const pointGap = pointAcceptanceGap(state, task)
  if (pointGap !== '') warnings.push(pointGap)
  return { ready: blockers.length === 0, blockers, warnings }
}

/**
 * 工作台：一眼看清「哪里着火了」。
 *
 * 实现在 dashboard.js（executor 有 2000 行闸门）；这里只把宿主能力注入进去，
 * 调用方签名不变。停摆的上下文用「活会话表」判，拿不到就退回超时兜底。
 */
export function buildDashboard(state, stalledCtx = {}) {
  /* 停摆必须拿**活会话表**判，不能只按「派单超过 10 分钟」兜底：
     长跑（>10 分钟）但会话还活着的卡会被误判成停摆，刚挂掉的又要等 10 分钟才出现。
     派单器在跑就把 hasLiveSession 注入进去；没有派单器（单测 / 只读部署）时保持原来的超时兜底。 */
  const dispatcher = host.activeDispatcher
  const ctx = typeof stalledCtx.isLive === 'function' || dispatcher === null || dispatcher === undefined
    ? stalledCtx
    : { ...stalledCtx, isLive: sessionId => {
      try { return dispatcher.hasLiveSession(sessionId) === true } catch { return false }
    } }
  return dashboardOf(state, {
    taskExitGate,
    bugSla: host.bugSla,
    releaseGate: host.releaseGate,
    healthReport: host.healthReport,
    activeRunCount: host.activeDispatcher === null || host.activeDispatcher === undefined ? 0 : host.activeDispatcher.running.size,
    runLog: typeof RUN_LOG !== 'undefined' && Array.isArray(RUN_LOG) ? RUN_LOG : [],
    stalledCtx: ctx,
  })
}

/* 实现搬到 run-command.js（executor 有 2000 行闸门）；这里 re-export，调用方不用改。 */
export { runCommand }

/** 从飞书文档拉正文；没有 lark-cli 就如实说明，让人改成粘贴。 */
export async function pullFeishuDoc(url) {
  const target = String(url ?? '').trim()
  if (target === '') return { ok: false, tool: false, text: '', error: 'Enter a Feishu document link first' }
  if (!/feishu\.cn|larksuite\.com/i.test(target)) return { ok: false, tool: false, text: '', error: 'This is not a Feishu document link' }
  const probe = await runCommand('lark-cli', ['--version'], 8000)
  if (!probe.ok) {
    const hint = String(probe.stderr || probe.stdout || 'command not found').split('\n')[0].slice(0, 140)
    return {
      ok: false,
      tool: false,
      text: '',
      error: `No usable lark-cli on the server (${hint}). You can open the document yourself, paste the content into "Document body" and save.`,
    }
  }
  const pulled = await runCommand('lark-cli', ['docs', '+fetch', '--doc', target, '--doc-format', 'markdown'], 45000)
  if (!pulled.ok) {
    return { ok: false, tool: true, text: '', error: `Fetch failed: ${(pulled.stderr || pulled.stdout).slice(0, 300)}` }
  }
  // 解析（JSON / 裸 markdown / 报错）是纯函数，放在 lark-doc.js，坏输入不会抛。
  return { tool: true, ...parseFeishuDocFetch(pulled.stdout) }
}

/** lark-cli 探活：60 秒内复用结果，别每次调用都起进程。 */
export let larkProbeCache = { at: 0, ok: false, hint: '' }

/** Drops the cached probe so the next larkCliReady() shells out again. */
export function invalidateLarkProbe() {
  larkProbeCache = { at: 0, ok: false, hint: '' }
}

export async function larkCliReady() {
  const now = Date.now()
  if (now - larkProbeCache.at < 60000) return larkProbeCache
  const probe = await runCommand('lark-cli', ['--version'], 8000)
  larkProbeCache = {
    at: now,
    ok: probe.ok,
    hint: probe.ok ? '' : String(probe.stderr || probe.stdout || 'command not found').split('\n')[0].slice(0, 140),
  }
  return larkProbeCache
}

/** 以「用户身份」跑一条 lark-cli，返回解析后的 data；失败给一句人话。 */
export async function larkJson(args, timeoutMs = 45000, options = {}) {
  const probe = await larkCliReady()
  if (!probe.ok) {
    host.markHealth('drive', 'fail', `No usable lark-cli on the server (${probe.hint})`)
    return { ok: false, error: `No usable lark-cli on the server (${probe.hint})` }
  }
  const result = await runCommand('lark-cli', [...args, '--as', 'user', '--json'], timeoutMs, options)
  const raw = String(result.stdout || '').trim()
  if (raw === '') {
    const message = (result.stderr || 'lark-cli produced no output').slice(0, 300)
    host.markHealth('drive', 'fail', message)
    return { ok: false, error: message }
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    host.markHealth('drive', 'fail', `lark-cli output is not JSON: ${raw.slice(0, 160)}`)
    return { ok: false, error: raw.slice(0, 300) }
  }
  if (parsed.ok === false) {
    const message = `lark-cli error: ${String(parsed.error?.message ?? 'unknown error').slice(0, 260)}`
    host.markHealth('drive', 'fail', message)
    return { ok: false, error: message }
  }
  host.markHealth('drive', 'ok')
  return { ok: true, data: parsed.data ?? {} }
}

export const ARTIFACT_FILE_LABEL = {
  requirement: 'Requirement', design: 'Design', prototype: 'Prototype', mr: 'Merge request', cases: 'Test cases', report: 'Report',
  release: 'Release', doc: 'Document', screenshot: 'Screenshot', other: 'Deliverable',
}

export function safeFileName(text) {
  return String(text ?? '').replace(/[\\/:*?"<>|\n\r\t]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120)
}

/** 交付物在云盘里的文件名：前缀 + 类型 + 标题，**截断后再补 .md**。
 *  以前是先拼 `.md` 再 slice(0,120)，长标题会把后缀截掉，lark-cli 报
 *  「--file must end with .md」——这类交付物永远归档失败（2026-11-23 真机 13 件）。 */
export function artifactFileName(task, artifact) {
  const prefix = String(task?.code ?? '').length > 0 ? `${task.code}-` : `${task?.id ?? ''}-`
  const label = ARTIFACT_FILE_LABEL[artifact?.kind] ?? 'Deliverable'
  return `${safeFileName(`${prefix}${label}-${artifact?.title ?? ''}`)}.md`
}

/** 需求在云盘里的文件夹名：`REQ-2026-001 会员积分抵扣`。 */
export function requirementFolderName(requirement) {
  return requirementFolderNameOf(requirement)
}

/** 给需求建一个云盘文件夹；已经建过就直接返回。 */
export async function ensureReqFolder(store, requirementId) {
  return ensureRequirementFolder(store, requirementId, larkJson)
}

/** 把一条交付物渲染成 Markdown：谁、在哪个需求下、哪张卡、什么内容。 */
export function artifactMarkdown(task, artifact, requirement) {
  const lines = []
  lines.push(`# ${artifact.title}`)
  lines.push('')
  if (requirement !== undefined) lines.push(`- Requirement: ${requirement.code || requirement.id} · ${requirement.title}`)
  lines.push(`- Card: ${task.code || task.id} · ${task.title}`)
  lines.push(`- Type: ${ARTIFACT_FILE_LABEL[artifact.kind] ?? artifact.kind}  Status: ${artifact.status}`)
  if (String(artifact.by ?? '').length > 0) lines.push(`- Registered by: ${artifact.by}`)
  if (Number(artifact.at) > 0) lines.push(`- Registered at: ${new Date(Number(artifact.at)).toISOString().slice(0, 16).replace('T', ' ')}`)
  if (String(artifact.ref ?? '').length > 0) lines.push(`- Reference: ${artifact.ref}`)
  lines.push('')
  const body = String(artifact.content ?? '').trim()
  lines.push(body.length > 0 ? body : '_This deliverable has no body yet. Add content and click "Sync to Drive"; this document will be overwritten with the update._')
  lines.push('')
  return lines.join('\n')
}

/** 交付物正文：优先用登记的 content；没有就从 ref 指向的本地文件里读回来。 */
export async function artifactBody(task, artifact, config) {
  const inline = String(artifact.content ?? '').trim()
  if (inline.length > 0) return inline
  const raw = String(artifact.ref ?? '').trim()
  if (raw.length === 0) return ''
  const root = String(config?.agents?.workspaceDir ?? '').trim() || join(homedir(), 'dsh-workspace')
  const target = raw.startsWith('/') ? raw : resolve(root, raw)
  try {
    const info = await stat(target)
    if (!info.isFile() || info.size > 2_000_000) return ''
    const text = await readFile(target, 'utf8')
    return String(text).slice(0, 60000)
  } catch {
    return ''
  }
}

/** 没有挂需求的卡也要能归档：统一放进根目录下的「未挂需求的产物」。 */
export async function ensureArtifactFolder(store, task) {
  const state = store.snapshot()
  const requirement = state.requirements.find(item => item.id === task.requirementId)
  if (requirement !== undefined) {
    return { folder: await ensureReqFolder(store, requirement.id), requirement }
  }
  const cached = state.fallbackFolder ?? {}
  if (String(cached.token ?? '').trim().length > 0) return { folder: cached, requirement: undefined }
  const parent = String(state.config.feishu.driveFolder ?? '').trim()
  if (parent === '') throw new Error('No Feishu Drive root folder configured (Settings → Feishu · Drive root folder)')
  const name = 'Deliverables without a requirement'
  const created = await larkJson(['drive', '+create-folder', '--folder-token', parent, '--name', name], 45000)
  if (!created.ok) throw new Error(created.error)
  const folder = {
    token: String(created.data.folder_token ?? ''),
    url: String(created.data.url ?? ''),
    name: String(created.data.name ?? name),
    at: Date.now(),
    error: '',
  }
  await store.mutate(draft => { draft.fallbackFolder = folder })
  return { folder, requirement: undefined }
}

/** 把一条交付物写进需求的云盘文件夹（首次创建、之后覆盖）。 */
async function syncArtifactToFeishu(store, taskId, artifactId) {
  const state = store.snapshot()
  const task = state.tasks.find(item => item.id === taskId)
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const artifact = (task.artifacts ?? []).find(item => item.id === artifactId)
  if (artifact === undefined) throw new Error(`no artifact ${artifactId}`)
  /* 建文件夹失败必须落库（issue #113）：ensureArtifactFolder 自己会 throw
     （没配根文件夹 / lark 缺 scope 都走这条路），以前那条 throw 直接绕过下面的判空，
     artifact.doc.error 一直是空串，看板上跟「已归档」没区别。这里把两种失败都兜住。 */
  const markDocError = async reason => {
    const textReason = String(reason ?? 'Failed to create the Drive folder').slice(0, 300)
    await store.mutate(draft => {
      const row = (draft.tasks.find(item => item.id === task.id)?.artifacts ?? []).find(item => item.id === artifact.id)
      if (row !== undefined) row.doc = { ...(row.doc ?? {}), token: '', url: '', name: '', at: Date.now(), error: textReason }
    })
    return textReason
  }
  let folder = null
  let requirement
  try {
    const ensured = await ensureArtifactFolder(store, task)
    folder = ensured.folder
    requirement = ensured.requirement
  } catch (error) {
    throw new Error(await markDocError(error?.message ?? error))
  }
  /* 建文件夹失败必须落库（issue #113）：以前只 throw，artifact.doc.error 留在空串，
     看板上这件交付物长得跟「已归档」一样，事后完全看不出它没进云盘。 */
  if (String(folder.token ?? '').trim() === '') {
    throw new Error(await markDocError(folder.error ?? 'Failed to create the Drive folder'))
  }
  // 按产物类型落到子文件夹（01 需求文档 / 02 设计文档 …）；子文件夹没建好就退回需求根目录
  let target = folder
  let kindError = ''
  if (requirement !== undefined && String(artifact.kind ?? '') !== '') {
    try {
      const kindFolder = await ensureKindFolder(store, requirement.id, artifact.kind, larkJson)
      if (String(kindFolder.token ?? '').trim() !== '') target = { ...folder, ...kindFolder }
    } catch (error) {
      // 建子目录失败不该让整条交付物同步失败（退回需求根目录），但**原因必须留下**：
      // 以前这里是个空 catch，真机上「产物没进 01 需求文档」查了半天没头绪。
      kindError = String(error?.message ?? error).slice(0, 200)
    }
  }
  const name = artifactFileName(task, artifact)
  const filled = { ...artifact, content: await artifactBody(task, artifact, state.config) }
  /* 没有正文就别往云盘里造一份空文档（真机：4 份已归档的交付物，云盘里只有标题 + 一句「还没有正文」）。
     报错留痕，人去补正文；补完点同步就会被覆盖更新。 */
  const blocked = artifactSyncBlocker(filled.content)
  if (blocked !== '') {
    const reason = blocked
    await store.mutate(draft => {
      const row = (draft.tasks.find(item => item.id === task.id)?.artifacts ?? []).find(item => item.id === artifact.id)
      if (row !== undefined) row.doc = { ...(row.doc ?? {}), error: reason, at: Date.now() }
    })
    throw new Error(reason)
  }
  const body = artifactMarkdown(task, filled, requirement)
  const tmpDir = join(host.dshHomePath('tmp'), `artifact-${artifact.id}`)
  await mkdir(tmpDir, { recursive: true })
  // lark-cli 用本地文件名当远端文件名（--name 在 --file 模式下会被忽略），
  // 所以这里把临时文件直接命名成最终文档名。
  const tmpFile = join(tmpDir, name)
  await writeFile(tmpFile, body, 'utf8')
  // lark-cli 只允许读写「当前工作目录子树」里的文件；传入绝对路径会被判成 unsafe file path。
  // 参数形状由 lark-upload.js 统一生成（cwd = 临时目录，--file 只给文件名）。
  const uploadFor = existing => larkUploadArgs({ dir: tmpDir, name, existing, folderToken: target.token })
  try {
    const existing = String(artifact.doc?.token ?? '').trim()
    const upload = uploadFor(existing)
    let result = await larkJson(upload.args, 45000, { cwd: upload.cwd })
    /* 缓存的文件夹 token 从不校验（ensureRequirementFolder 只看 token 非空就复用），
       文件夹在飞书那边被删掉之后，这里会一直撞 "parent node not exist"，归档永远失败。
       自愈：遇到这类「父节点不存在」就**作废缓存并重试一次**（重建文件夹再传）。 */
    if (!result.ok && /parent node not exist|1061044|not_found/i.test(String(result.error ?? ''))) {
      await store.mutate(draft => {
        const target = draft.requirements.find(item => item.id === task.requirementId)
        if (target !== undefined) target.folder = { token: '', url: '', name: '', at: 0, error: 'The folder no longer exists; cache invalidated, will be rebuilt' }
        draft.fallbackFolder = null
      })
      const rebuilt = await ensureArtifactFolder(store, task)
      const retryTarget = rebuilt.folder
      if (String(retryTarget.token ?? '').trim() !== '') {
        target = retryTarget
        const retry = uploadFor(existing)
        result = await larkJson(retry.args, 45000, { cwd: retry.cwd })
      }
    }
    /* 覆盖失败也自愈：doc.token 指向的文件可能随文件夹一起被删了，
       这时 +overwrite 会一直报 unknown error。降级成「新建一份」并刷新 token。 */
    if (!result.ok && existing !== '') {
      const fresh = uploadFor('')
      const created = await larkJson(fresh.args, 45000, { cwd: fresh.cwd })
      if (created.ok) result = created
    }
    if (!result.ok) {
      await store.mutate(draft => {
        const target = draft.tasks.find(item => item.id === taskId)?.artifacts?.find(item => item.id === artifactId)
        if (target !== undefined) target.doc = { ...(target.doc ?? {}), error: result.error.slice(0, 300) }
      })
      throw new Error(result.error)
    }
    const doc = {
      token: String(result.data.file_token ?? existing),
      url: String(result.data.url ?? artifact.doc?.url ?? ''),
      name: String(result.data.file_name ?? artifact.doc?.name ?? name),
      at: Date.now(),
      error: kindError,
    }
    await store.mutate(draft => {
      const target = draft.tasks.find(item => item.id === taskId)?.artifacts?.find(item => item.id === artifactId)
      if (target !== undefined) {
        target.doc = doc
        // 正文是从 ref 文件读回来的话，落回交付物本身：
        // 看板上要能看到「正文 N 字」，下次同步也不必再读一次磁盘。
        if (String(target.content ?? '').trim() === '' && filled.content.trim() !== '') {
          target.content = filled.content.slice(0, 60000)
        }
      }
    })
    return doc
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
}
/** 按出口配置投递一条交付物：分发在 doc-sync.js，这里只注入本地能力（默认 feishu，返回值与老版本一致）。 */
export function syncArtifact(store, taskId, artifactId) {
  const buildMarkdown = async (t, a, c, r) => artifactMarkdown(t, { ...a, content: await artifactBody(t, a, c) }, r)
  return syncArtifactImpl(store, taskId, artifactId, { writeFeishu: syncArtifactToFeishu, buildMarkdown })
}
/** 一条需求下所有没归档（或归档失败的）交付物，批量写进云盘。 */
export async function syncRequirementArtifacts(store, requirementId) {
  const state = store.snapshot()
  const tasks = state.tasks.filter(task => task.requirementId === requirementId)
  const report = { total: 0, written: 0, failed: 0, errors: [] }
  for (const task of tasks) {
    for (const artifact of task.artifacts ?? []) {
      report.total += 1
      try {
        await syncArtifact(store, task.id, artifact.id)
        report.written += 1
      } catch (error) {
        report.failed += 1
        if (report.errors.length < 5) report.errors.push(`${task.code || task.id} / ${artifact.title}：${String(error?.message ?? error).slice(0, 160)}`)
      }
    }
  }
  return report
}

/** 回滚时给文档版本号 +1：v1.0 → v1.1；已经是 -rN 的就继续 +1。 */
function bumpDocVersion(version) {
  const text = String(version ?? '').trim()
  const plain = /^v(\d+)\.(\d+)$/.exec(text)
  if (plain !== null) return 'v' + plain[1] + '.' + (Number(plain[2]) + 1)
  const rolled = /-r(\d+)$/.exec(text)
  if (rolled !== null) return text.replace(/-r\d+$/, '-r' + (Number(rolled[1]) + 1))
  return (text === '' ? 'v1.0' : text) + '-r1'
}

/** 需求文档的增删改与「评审通过、冻结为基线」。 */
export async function mutateReqDoc(store, body) {
  const requirementId = String(body.id ?? '')
  const action = String(body.action ?? 'add')
  const docId = String(body.docId ?? '')
  let saved
  await store.mutate(state => {
    const requirement = state.requirements.find(item => item.id === requirementId)
    if (requirement === undefined) throw new Error(`no requirement ${requirementId}`)
    if (!Array.isArray(requirement.docs)) requirement.docs = []
    if (action === 'add') {
      const doc = sanitizeReqDoc(body.doc ?? {}, requirement.docs.length)
      if (doc === undefined) throw new Error('A document needs a title')
      requirement.docs.push(doc)
    } else if (action === 'update') {
      const target = requirement.docs.find(item => item.id === docId)
      if (target === undefined) throw new Error(`no doc ${docId}`)
      if (target.artifact !== undefined) throw new Error(`doc ${docId} is a canonical artifact version and is immutable: register a new version instead (src/host/artifact-meta.js)`)
      Object.assign(target, sanitizeReqDoc({ ...target, ...(body.doc ?? {}), id: target.id }))
    } else if (action === 'remove') {
      if (requirement.docs.some(item => item.id === docId && item.artifact !== undefined)) throw new Error(`doc ${docId} is a canonical artifact version and cannot be removed (invalidate it instead)`)
      requirement.docs = requirement.docs.filter(item => item.id !== docId)
      if (requirement.baseline !== null && requirement.baseline !== undefined && requirement.baseline.docId === docId) {
        requirement.baseline = null
      }
    } else if (action === 'baseline') {
      const target = requirement.docs.find(item => item.id === docId)
      if (target === undefined) throw new Error(`no doc ${docId}`)
      for (const doc of requirement.docs) doc.status = doc.id === docId ? 'baseline' : (doc.status === 'baseline' ? 'draft' : doc.status)
      requirement.baseline = sanitizeBaseline({
        docId: target.id,
        title: target.title,
        version: target.version,
        content: target.content,
        at: Date.now(),
        by: String(body.by ?? 'User').slice(0, 40),
      })
      if (requirement.status === 'draft') requirement.status = 'active'
    } else if (action === 'rollback') {
      // 回到基线正文：版本号 +1、签字作废、留一条历史——回滚是实质变更，不能悄悄改。
      const baseline = requirement.baseline
      if (baseline === null || baseline === undefined) throw new Error('This requirement has no baseline yet; pick a document and "Set as baseline" before rolling back')
      const target = requirement.docs.find(item => item.id === baseline.docId) ?? requirement.docs[0]
      if (target === undefined) throw new Error('The document for the baseline has been deleted; cannot roll back')
      if (target.artifact !== undefined) throw new Error(`doc ${target.id} is a canonical artifact version and is immutable; it cannot be rolled back over`)
      const by = String(body.by ?? 'User').trim().slice(0, 40) || 'User'
      const previousVersion = String(target.version ?? '')
      target.content = baseline.content
      target.version = bumpDocVersion(target.version)
      target.status = 'baseline'
      target.at = Date.now()
      for (const doc of requirement.docs) if (doc.id !== target.id && doc.status === 'baseline') doc.status = 'draft'
      requirement.baseline = sanitizeBaseline({ ...baseline, version: target.version, content: target.content, at: Date.now(), by })
      const hadSignoff = requirement.signoff !== null && requirement.signoff !== undefined
      requirement.signoff = null
      requirement.history = [...(requirement.history ?? []), {
        at: Date.now(),
        by,
        field: 'PRD rollback',
        from: previousVersion,
        to: baseline.version,
        note: hadSignoff ? 'Rolled back to baseline; the previous acceptance sign-off is void' : 'Rolled back to baseline',
      }]
    } else if (action === 'clear-baseline') {
      requirement.baseline = null
      for (const doc of requirement.docs) if (doc.status === 'baseline') doc.status = 'review'
    } else {
      throw new Error(`unknown action ${action}`)
    }
    requirement.updatedAt = Date.now()
    saved = safeClone(requirement)
  })
  return saved
}

/** 编辑版本冲突：调用方基于的版本已经不是最新的了。
 *
 *  为什么要有：以前两人同时改一张卡，后写的**静默覆盖**前一个——
 *  谁改的、改掉了什么，事后一点痕迹都没有（产品定义第 6 条验收标准）。 */
export class VersionConflictError extends Error {
  constructor(message, current) {
    super(message)
    this.name = 'VersionConflictError'
    this.code = 'version_conflict'
    this.current = current
  }
}

/** Update one task. */
export async function updateTask(store, id, patch) {
  // 角色位白名单跟配置走（自定义岗位）：传了 config 之外的角色会直接报错，不静默清空。
  const normalized = normalizePatch(patch, roleIdsOf(store.snapshot().config))
  // 乐观锁：调用方给 ifVersion 就按「卡片的编辑版本」比对，不给就保持老行为（兼容面板与 agent）。
  const ifVersion = Number.isInteger(Number(patch?.ifVersion)) ? Number(patch.ifVersion) : null
  const blockFlag = normalized.blocked
  delete normalized.blocked
  const override = normalized.override ?? ''
  delete normalized.override
  const blockReason = text(patch.blockedReason, 500)
  /* 目标列 = 当前列时什么都不该触发：门禁只回答「能不能进这一列」，
     同列拖放/同列提交不是一次推进。以前拖回原列会重跑设计/评审/准出门禁
     （弹出「确实要强推就写原因」），还会顺手清掉阻塞标记。 */
  const statusNow = normalized.status !== undefined ? store.snapshot().tasks.find(entry => entry.id === id) : undefined
  const sameStatus = statusNow !== undefined && normalized.status === statusNow.status
  // v8 Human Gate: only the control plane opens Pending Acceptance; Done only from there after E2E.
  if (normalized.status !== undefined && !sameStatus) {
    const current = store.snapshot().tasks.find(entry => entry.id === id)
    if (current !== undefined) {
      const refused = humanMoveBlockers(store.snapshot().config, current, normalized.status)
      if (refused !== '') {
        emitEvent('gate/blocked', { taskId: id, gate: 'human', blockers: [refused] })
        throw new Error(`Human Gate: ${refused}`)
      }
    }
  }
  /* `override` survives ONLY for the Design Gate below (a process gate: design approval before build). It can never open Pending Acceptance, complete a card,
     or bypass the exit gate, CI, TEST or the human release approval: those refuse above with no override path. */
  if (normalized.status !== undefined && override === '' && !sameStatus) {
    // 设计闸门：开了开关的项目，进开发列之前设计必须评审通过。
    const current = store.snapshot().tasks.find(entry => entry.id === id)
    if (current !== undefined) {
      /* 方案「要求修改」时往开发推：改成退回设计列（否则研发开工的前提是错的）。 */
      const redirect = designRedirect(store.snapshot().config, current, normalized.status)
      if (redirect !== null) {
        current.history = [...(current.history ?? []), { at: Date.now(), by: text(patch.by, 60) ?? 'agent', status: redirect.status, note: redirect.note }]
        normalized.status = redirect.status
      }
      const gate = designGate(store.snapshot().config, current, normalized.status)
      if (gate.needed === true && gate.ready !== true) {
        emitEvent('gate/blocked', { taskId: id, gate: 'design', blockers: gate.blockers.slice(0, 3) })
        throw new Error(`Blocked from entering development: ${gate.blockers.join('; ')}`)
      }
      // 闸门关着也要留痕（判定在 design.js 里，executor 这边只落一行历史）
      const offNote = designGateOffNote(store.snapshot().config, normalized.status, current.status)
      if (offNote !== '') current.history = [...(current.history ?? []), { at: Date.now(), by: text(patch.by, 60) ?? 'agent', status: normalized.status, note: offNote }]
      /* 评审闸门（默认开）：进「待测试」之前代码评审必须有结论。
         以前只有「已完成」的准出看 review，于是待评审→待测试直接放行（issue #9 第 3 条）。 */
      const review = reviewGate(store.snapshot().config, current, normalized.status)
      if (review.needed === true && review.ready !== true) {
        emitEvent('gate/blocked', { taskId: id, gate: 'review', blockers: review.blockers.slice(0, 3) })
        throw new Error(`Blocked from entering test: ${review.blockers.join('; ')}`)
      }
    }
  }
  let result
  let moved = null
  let blocking = null
  const by = text(patch.by, 60) ?? 'agent'
  await store.mutate(state => {
    const task = state.tasks.find(t => t.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    if (ifVersion !== null && (Number(task.version) || 0) !== ifVersion) {
      throw new VersionConflictError(
        `This card has been changed since (current version ${Number(task.version) || 0}, yours is based on ${ifVersion}): refresh and redo this change`,
        JSON.parse(JSON.stringify(task)),
      )
    }
    const previous = task.status
    const previousRequirement = task.requirementId ?? ''
    const previousType = task.type
    // Domain / parent / dependencies / links: one validator for every write path. Throws (and the mutation rolls back) on a bad edge.
    resolveRelationPatch(state, task, normalized)
    // v8 brief fields merge into task.v8 (control-plane-owned fields are not patchable); the PR link merges too.
    if (normalized.v8Fields !== undefined) {
      task.v8 = sanitizeV8Card({ ...(task.v8 ?? {}), ...normalized.v8Fields }, task)
      delete normalized.v8Fields
    }
    if (normalized.githubPr !== undefined && normalized.githubPr !== null) {
      normalized.githubPr = { ...(task.githubPr ?? {}), ...Object.fromEntries(Object.entries(normalized.githubPr).filter(([, value]) => value !== '' && value !== 0 && value !== null)) }
    }
    /* 交付物按「合并」而不是「替换」落地：推卡时传一串标题，不再把带正文的交付物冲成空壳。 */
    if (Array.isArray(normalized.artifacts)) normalized.artifacts = mergeArtifacts(task.artifacts, normalized.artifacts)
    Object.assign(task, normalized)
    // 编辑版本：任何一次成功的 update 都 +1，供调用方下次带 ifVersion 做乐观锁。
    task.version = (Number(task.version) || 0) + 1
    task.updatedAt = Date.now()
    syncLegacyFields(task)
    // 服务必须属于它挂的项目：换项目或服务被删掉时，把失效的服务 id 清掉。
    if (String(task.service ?? '') !== '') {
      const owner = (state.config.projects ?? []).find(entry => entry.id === task.project)
      if (owner === undefined || !(owner.services ?? []).some(entry => entry.id === task.service)) task.service = ''
    }
    /* 换需求就要换编号：同一需求下 DEV-001 只出现一次；
       需求卡走「需求编号-NN」（REQ-2026-003-01），换到哪条需求就带上哪条的编号。
       改类型同理：DEV-001 变成缺陷卡还叫 DEV-001，界面上「BUG-001」的预期会对不上。 */
    const typeChanged = normalized.type !== undefined && normalized.type !== previousType
    if ((normalized.requirementId !== undefined && normalized.requirementId !== previousRequirement) || typeChanged) {
      const others = state.tasks.filter(entry => entry.id !== task.id)
      const requirementCode = String(state.requirements.find(entry => entry.id === task.requirementId)?.code ?? '')
      task.code = nextCodeForTask(others, { requirementId: task.requirementId ?? '', requirementCode, type: task.type })
    }
    /* 「已完成」的卡不用标阻塞：它会一直挂在需求准出里（「N 张卡还卡在阻塞」），
       而实际上什么也拦不住（真机 2026-11-26：REQ-2026-001-5 已完成后被 agent 标了阻塞，
       REQ-2026-001 因此卡在「1 张卡还卡在阻塞」）。 */
    if (blockFlag === true && task.status === 'done') {
      throw new Error('This card is already Done: no need to mark it Blocked; to reopen it, move it back to the previous column first')
    }
    if (blockFlag === true && (task.blocked === null || task.blocked === undefined)) {
      const until = String(patch.blockedUntil ?? '')
      task.blocked = {
        at: task.updatedAt,
        by,
        reason: blockReason ?? text(task.blockedReason, 500) ?? '',
        ...(BLOCK_UNTIL.includes(until) ? { until } : {}),
      }
      task.blockedReason = task.blocked.reason
      task.history.push({ at: task.updatedAt, by, status: task.status, note: 'blocked' })
      blocking = 'blocked'
    } else if (blockFlag === false && task.blocked !== null && task.blocked !== undefined) {
      task.blocked = null
      task.blockedReason = ''
      task.history.push({ at: task.updatedAt, by, status: task.status, note: 'unblocked' })
      blocking = 'unblocked'
      /* 解除阻塞 = 「接着走」：把催派次数清掉，否则被系统因「连续几轮没推进」挂起的卡
         一解除就立刻又到上限、再被挂上（人会觉得按钮失效）。 */
      if (task.dispatch !== null && typeof task.dispatch === 'object') {
        task.dispatch = { ...task.dispatch, attempts: 0 }
      }
    }
    // 换列时负责人会被这一列的默认负责人覆盖，团队记忆要用「换列前」的那个人去认团。
    const expertBefore = task.expert
    /* 只有**真的换列**才更新列相关状态：同列提交（拖回原列、只改标题时带上 status）
       不该清阻塞、不该重置派单印记、也不该写一条假的「推进」历史。 */
    if (normalized.status !== undefined && previous !== task.status) {
      /* 换列 = 新的一棒：把上一列的派单印记清成「本列还没派过」。
         不清的话，卡被打回原来那一列时 dispatch.status 又等于当前列，
         tick 会当成「这一列已经派过一轮」——永远不动（2026-11-25 反馈的「卡停着」之一）。
         保留 sessionId / expert 只是为了抽屉里还能看到上一次是谁跑的。 */
      if (previous !== task.status && task.dispatch !== null && typeof task.dispatch === 'object') {
        task.dispatch = {
          status: '',
          state: 'queued',
          at: task.updatedAt,
          attempts: 0,
          sessionId: String(task.dispatch.sessionId ?? ''),
          expert: String(task.dispatch.expert ?? ''),
          team: String(task.dispatch.team ?? ''),
        }
      }
      if (override !== '') task.override = { by, at: Date.now(), reason: String(override).slice(0, 300) }
      // A move to Done is refused above, so no board move can reach this point as a release approval: only human.release_approved records one.
    task.history.push({ at: task.updatedAt, by, status: normalized.status, ...(override !== '' ? { note: `override：${override}` } : {}) })
      // 缺陷从「已完成」被打回去 = 重开，重开次数是质量信号（谁的老毛病又犯了）。
      if (task.type === 'bug' && previous === 'done' && normalized.status !== 'done') {
        task.reopenCount = (Number(task.reopenCount) || 0) + 1
      }
      // 人把卡推进到别的列，就意味着「解除阻塞、继续走」。
      if (task.blocked !== null && task.blocked !== undefined) {
        task.blocked = null
        task.blockedReason = ''
        task.history.push({ at: task.updatedAt, by, status: normalized.status, note: 'unblocked' })
        blocking = 'unblocked'
      }
      // The role and the owning expert follow the column unless named explicitly.
      const column = STATUSES.find(entry => entry.id === normalized.status)
      if (column !== undefined) {
        if (normalized.role === undefined) task.role = column.role
        if (normalized.expert === undefined) {
          const owner = state.config.columns?.[column.id]
          // 列负责人是「候选池且没指定 id」时（现有八列全是这种），不要用空串覆盖卡上的人——
          // 否则每次换列都会把负责人清空，质量度量的「卡数」也跟着失真。
          if (owner !== undefined) {
            if (typeof owner.id === 'string' && owner.id !== '') task.expert = owner.id
            else if (owner.kind === 'none') task.expert = ''
          }
        }
      }
      if (previous !== task.status) {
        moved = { from: previous, to: task.status, task: safeClone(task), by, expertBefore }
        emitEvent('task/moved', { taskId: task.id, code: task.code ?? '', title: task.title, from: previous, to: task.status, by, expert: task.expert ?? '' })
      }
    }
    result = task
  })
  if (moved !== null) {
    // 卡进「完成」：把这条经验记进它所属专家团的团队记忆（下次派活会带进提示词）。
    if (moved.to === 'done') {
      try {
        const snapshot = store.snapshot()
        const owner = snapshot.config?.columns?.[moved.to] ?? {}
        const teams = snapshot.config?.teams ?? []
        const ownerId = owner.kind === 'team' ? String(owner.id ?? '') : ''
        const expertId = String(moved.expertBefore ?? result.expert ?? '')
        const hit = ownerId !== ''
          ? teams.find(team => team.id === ownerId)
          : teams.find(team => (team.members ?? []).includes(expertId) || team.lead === expertId)
        if (hit !== undefined) {
          await appendTeamMemory(store, hit.id, {
            taskId: result.id,
            title: result.title,
            outcome: result.type === 'bug' ? 'Fixed bug' : 'Completed card',
            note: String(result.signoff?.note ?? '').slice(0, 200),
          })
        }
      } catch {
        /* 记不下团队记忆不能影响卡推进 */
      }
    }
    try { host.broadcastChange(store, moved.task, moved.from, moved.to, moved.by) } catch (error) {
      host.INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300)
    }
    // 缺陷卡修好进「待测试」＝触发回归：把来源用例重置成待执行。
    if (moved.to === 'test' && result.bugSource != null) {
      try { await host.resetOriginCase(store, result) } catch (error) {
        host.INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300)
      }
    }
  }
  if (blocking !== null) {
    try { host.broadcastChange(store, result, result.status, result.status, by, blocking) } catch (error) {
      host.INTEGRATION.lastPushError = String(error?.message ?? error).slice(0, 300)
    }
  }
  // 卡进「待评审」时自动核对一次代码事实：AI 说改了什么，仓库里得真有。
  if (moved !== null && moved.to === 'review') {
    // 没登记执行记录就先从 git 补一条（否则「看不到改动的代码」永远修不好），再做事实核对。
    await autoCollectCoding(store, id).catch(() => {})
    await autoVerifyCoding(store, id).catch(() => {})
  }
  // 版本号在上面那次 mutate 里已经 +1（不再额外写一次盘）。
  return store.snapshot().tasks.find(t => t.id === id) ?? result
}

/** Append a comment and report who it @mentioned. */
/** 把「架构」「🏛️ 架构师」「研发」这类历史写法收敛成专家本名，老数据与新写入都受益。 */

export async function commentTask(store, id, body, author, kind) {
  const content = text(body, 20000)
  if (content === undefined) throw new Error('body is required')
  const explicit = kind === 'human' || kind === 'agent' ? kind : undefined
  let result
  let mentions = []
  await store.mutate(state => {
    const task = state.tasks.find(t => t.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    const who = canonicalAuthor(text(author, 60) ?? 'agent', state.config)
    // 没显式声明来源时，按作者判断：命中专家名册或像角色名的是 AI，其余算人。
    const origin = explicit ?? ((state.config?.experts ?? []).some(entry => {
      const name = String(entry.name ?? '')
      return name !== '' && (name === who || who.includes(name) || name.includes(who))
    }) || /产品|架构|研发|开发|测试|运维|专家|product|architect|developer|\bdev\b|\bqa\b|\btest|ops|expert/i.test(who) ? 'agent' : 'human')
    task.comments.push({
      id: `c-${randomBytes(3).toString('hex')}`,
      at: Date.now(),
      author: who,
      kind: origin,
      body: content,
    })
    task.updatedAt = Date.now()
    mentions = parseMentions(content, state.config)
    result = task
  })
  return { task: result, mentions }
}


// ------------------------------------------------- 用例生成：草稿 vs 可执行断言

/** 按需求的「功能点 + 验收条件」推导用例草稿。
 *  注意：这里只能推标题（没有断言），所以产出的都是 draft —— 真正的断言要模型在会话里写，
 *  通过 addAssertedCases 落库。见 docs/product.md §5.1。 */
function draftCases(state, task) {
  const requirement = state.requirements.find(item => item.id === task.requirementId)
  if (requirement === undefined) return { cases: [], reason: 'This card is not linked to a requirement, so there are no acceptance criteria to derive test cases from' }
  const points = (requirement.points ?? []).filter(point => task.pointId === '' || point.id === task.pointId)
  if (points.length === 0) return { cases: [], reason: 'This requirement has no feature points yet: add feature points and acceptance criteria on the requirement page first' }
  const cases = []
  for (const point of points) {
    const lines = (point.acceptance ?? []).filter(item => String(item.text ?? '').trim() !== '')
    if (lines.length === 0) {
      cases.push({ title: `${point.title} main flow`.slice(0, 200), expected: String(point.description || point.title).slice(0, 300), pointId: point.id })
      continue
    }
    for (const line of lines) {
      cases.push({ title: `${point.title}：${line.text}`.slice(0, 200), expected: String(line.text).slice(0, 300), pointId: point.id })
    }
  }
  return { cases, reason: '' }
}

/** 模板生成：一条验收条件 = 一条用例。断言靠规则推断，推不出来就标 draft。 */
export async function addDraftCases(store, taskId, by = 'User') {
  const before = store.snapshot()
  const task = before.tasks.find(item => item.id === taskId)
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const draft = draftCases(before, task)
  if (draft.cases.length === 0) return { added: 0, total: (task.cases ?? []).length, reason: draft.reason }
  const existing = new Set((task.cases ?? []).map(item => item.title))
  let added = 0
  await store.mutate(state => {
    const entry = state.tasks.find(item => item.id === taskId)
    for (const item of draft.cases) {
      if (existing.has(item.title)) continue
      existing.add(item.title)
      /* 以前这里写死 http: null —— 生成的用例**永远不可执行**（全库 101 条 0 可执行就是这么来的）。
         现在从验收条件里推断：有 URL 就生成接口用例，允许 shell 且有命令行就生成 shell 用例，
         推不出来的明确标 draft（不计入覆盖率），而不是假装它是一条"用例"。 */
      const inferred = draftCasesFromCriteria([item.expected || item.title], { allowShell: state.config?.testing?.allowShell === true })[0] ?? {}
      entry.cases.push({
        id: `c-${randomBytes(3).toString('hex')}`,
        title: item.title,
        expected: item.expected,
        result: 'pending',
        note: '',
        pointId: item.pointId,
        by,
        at: Date.now(),
        http: inferred.http ?? null,
        shell: inferred.shell ?? null,
        draft: inferred.draft === true,
        lastRun: null,
      })
      added += 1
    }
    entry.updatedAt = Date.now()
  })
  const after = store.snapshot().tasks.find(item => item.id === taskId)
  return { added, total: (after?.cases ?? []).length, reason: '' }
}

/** 把专家写好的**可执行**用例落库，并当场试跑第一条。
 *
 * 为什么要在生成这一刻跑：「用例全绿」曾经什么都不代表 —— 全库 101 条用例 0 条带断言，
 * 谁也不知道哪一条真的验过。让写坏的用例当场失败，比攒成一百条草稿有用得多。
 *
 * 全有或全无：只要有一条不合法就整体拒绝并列出原因，不把能跑的和跑不了的混在一起存进去。
 * 地址支持相对路径（用测试环境 baseUrl 解析），存回去时保持原样，环境换了不用改用例。
 */
export async function addAssertedCases(store, taskId, rawCases, options = {}) {
  const by = text(options.by, 40) ?? 'QA Expert'
  const list = Array.isArray(rawCases) ? rawCases : []
  if (list.length === 0) throw new Error('cases is empty: provide at least one case with assertions')
  const before = store.snapshot()
  const task = before.tasks.find(item => item.id === String(taskId ?? ''))
  if (task === undefined) throw new Error(`no task ${taskId}`)
  const testing = before.config?.testing ?? {}
  const envs = Array.isArray(testing.envs) ? testing.envs : []
  const wanted = String(options.env ?? testing.defaultEnv ?? '')
  const env = envs.find(item => item.id === wanted) ?? envs[0]
  const allowShell = testing.allowShell === true

  const prepared = []
  const rejected = []
  for (const [index, raw] of list.entries()) {
    const item = raw !== null && typeof raw === 'object' ? raw : {}
    const title = text(item.title, 200)
    if (title === undefined) {
      rejected.push(`Case ${index + 1} has no title`)
      continue
    }
    const expected = text(item.expected, 300) ?? title
    const expectContains = String(item.expectContains ?? '').trim().slice(0, 300)
    /* 测试层级：写就按写的（unit / integration / e2e / other），不写留空由 test-plan.js 按断言推断。 */
    const tier = sanitizeTier(item.tier)
    const path = String(item.path ?? item.url ?? '').trim()
    if (path !== '') {
      const method = String(item.method ?? '').trim().toUpperCase()
      if (!CASE_HTTP_METHODS.includes(method)) {
        rejected.push(`"${title}": method "${String(item.method ?? '')}" is not recognized: only ${CASE_HTTP_METHODS.join('/')} are accepted`)
        continue
      }
      const absolute = /^https?:\/\//i.test(path)
      if (!absolute && String(env?.baseUrl ?? '').trim() === '') {
        rejected.push(`"${title}" only has a relative URL ${path}, but no test environment baseUrl is configured: add an environment, or write the full URL`)
        continue
      }
      if (!absolute) {
        try {
          const probe = new URL(path, String(env.baseUrl).trim())
          if (probe.protocol !== 'http:' && probe.protocol !== 'https:') throw new Error(probe.protocol)
        } catch {
          rejected.push(`"${title}": URL ${path} joined with the environment baseUrl is still not a valid http(s) URL`)
          continue
        }
      }
      const expectStatus = Number(item.expectStatus)
      if (!Number.isInteger(expectStatus) || expectStatus < 100 || expectStatus > 599) {
        rejected.push(`"${title}" must specify the expected status code expectStatus (100-599): otherwise a run cannot tell pass from fail`)
        continue
      }
      prepared.push({
        title,
        expected,
        tier,
        pointId: String(item.pointId ?? '').slice(0, 24),
        acceptanceId: String(item.acceptanceId ?? '').slice(0, 24),
        http: { method, url: path.slice(0, 500), body: String(item.body ?? '').slice(0, 8000), expectStatus, expectContains, headers: item.headers },
      })
      continue
    }
    const browserSpec = sanitizeCaseBrowser(item.browser)
    if (browserSpec !== null) {
      if (testing.allowBrowser !== true) {
        rejected.push(`"${title}" is a browser case, but allowBrowser is not enabled in settings (Settings → Test Execution)`)
        continue
      }
      const target = String(browserSpec.url ?? '').trim()
      if (target === '') {
        rejected.push(`"${title}" is a browser case but has no URL (url / path)`)
        continue
      }
      if (!/^https?:\/\//i.test(target) && String(env?.baseUrl ?? '').trim() === '') {
        rejected.push(`"${title}" only has a relative URL ${target}, but no test environment baseUrl is configured: add an environment, or write the full URL`)
        continue
      }
      prepared.push({ title, expected, tier, pointId: String(item.pointId ?? '').slice(0, 24), acceptanceId: String(item.acceptanceId ?? '').slice(0, 24), browser: browserSpec })
      continue
    }
    const dbSpec = sanitizeDbCase(item.db)
    if (dbSpec !== null) {
      if (testing.allowDb !== true) {
        rejected.push(`"${title}" is a database case, but allowDb is not enabled in settings (Settings → Test Execution)`)
        continue
      }
      prepared.push({ title, expected, tier, pointId: String(item.pointId ?? '').slice(0, 24), acceptanceId: String(item.acceptanceId ?? '').slice(0, 24), db: dbSpec })
      continue
    }
    const command = String(item.command ?? '').trim()
    if (command !== '') {
      if (!allowShell) {
        rejected.push(`"${title}" is a shell case, but allowShell is not enabled in settings (Settings → Test Execution)`)
        continue
      }
      // 字段名以 shell-case.js 为准：expectExit。老调用方写 expectExitCode 也认，避免再踩一次同名不同字的坑。
      const rawExit = item.expectExit ?? item.expectExitCode
      const expectExit = Number.isInteger(Number(rawExit)) ? Number(rawExit) : 0
      prepared.push({
        title,
        expected,
        tier,
        pointId: String(item.pointId ?? '').slice(0, 24),
        acceptanceId: String(item.acceptanceId ?? '').slice(0, 24),
        shell: {
          command: command.slice(0, 2000),
          cwd: String(item.cwd ?? '').slice(0, 300),
          expectExit,
          expectContains: String(item.expectContains ?? '').slice(0, 500),
          expectNotContains: String(item.expectNotContains ?? '').slice(0, 500),
        },
      })
      continue
    }
    rejected.push(`"${title}" has none of path (API), command (shell), db (database) or browser: it cannot run, which makes it just another draft`)
  }
  if (rejected.length > 0) {
    const shown = rejected.slice(0, 5).join('；')
    const more = rejected.length > 5 ? `; ${rejected.length - 5} more are invalid too` : ''
    throw new Error(`${rejected.length}/${list.length} cases are invalid and none were saved: ${shown}${more}`)
  }

  const existingTitles = new Set((task.cases ?? []).map(item => String(item.title ?? '')))
  /* 没写 pointId 就继承卡的功能点：一个功能点通常多条用例，让调用方每条都重复写一遍纯属噪音。
     想看「这条用例到底覆盖哪个功能点」的人，读到的就是卡上的那个（issue #11）。 */
  for (const item of prepared) {
    if (String(item.pointId ?? '') === '') item.pointId = String(task.pointId ?? '')
  }
  /* 同名空壳**原地升级**，不再追加一条重复用例：以前只按标题完全相等去重，于是
     「a1 正常除法」和「a1 正常除法（可执行）」会并存 —— 真机四棒接力就这样在 15 条里塞了 7 条
     永远跑不了的草稿，把需求级「可执行覆盖率 ≥60%」拖到 53%。保留原 id / 功能点 / 验收条件。 */
  const draftByKey = new Map((task.cases ?? [])
    .filter(item => !isExecutable(item))
    .map(item => [normalizeCaseTitle(item.title), item]))
  const upgrades = []
  const fresh = []
  for (const item of prepared) {
    if (existingTitles.has(item.title)) continue
    const key = normalizeCaseTitle(item.title)
    const target = key === '' ? undefined : draftByKey.get(key)
    if (target !== undefined) {
      upgrades.push({ target, item })
      continue
    }
    fresh.push(item)
  }
  if (fresh.length === 0 && upgrades.length === 0) {
    return { added: 0, upgraded: 0, skipped: prepared.length, total: (task.cases ?? []).length, verified: null, env: null }
  }
  const ids = []
  const upgradedIds = []
  await store.mutate(state => {
    const entry = state.tasks.find(item => item.id === task.id)
    for (const { target, item } of upgrades) {
      upgradedIds.push(target.id)
      entry.cases = entry.cases.map(existing => {
        if (existing.id !== target.id) return existing
        return sanitizeCase({
          ...existing,
          title: stripExecutableMarker(item.title) || existing.title,
          expected: item.expected !== '' ? item.expected : existing.expected,
          result: 'pending',
          tier: item.tier !== '' ? item.tier : existing.tier,
          pointId: item.pointId !== '' ? item.pointId : existing.pointId,
          acceptanceId: item.acceptanceId !== '' ? item.acceptanceId : existing.acceptanceId,
          note: `Upgraded from draft to executable (previous result ${existing.result} voided)`,
          draft: false,
          by,
          at: Date.now(),
          http: item.http ?? null,
          shell: item.shell ?? null,
          db: item.db ?? null,
          browser: item.browser ?? null,
          lastRun: null,
        }, 0)
      })
    }
    for (const [index, item] of fresh.entries()) {
      const id = `c-${randomBytes(3).toString('hex')}`
      ids.push(id)
      // 过一遍 sanitizeCase：写进内存的形状必须和重启后从磁盘读出来的形状一样，
      // 否则「跑一次对、重启后字段名变了」这类问题查起来极难（shell 的 expectExit 就是这么撞出来的）。
      const saved = sanitizeCase({
        id,
        title: item.title,
        expected: item.expected,
        result: 'pending',
        tier: item.tier ?? '',
        pointId: item.pointId,
        acceptanceId: item.acceptanceId ?? '',
        by,
        at: Date.now(),
        http: item.http ?? null,
        shell: item.shell ?? null,
        db: item.db ?? null,
        browser: item.browser ?? null,
      }, index)
      entry.cases.push(saved)
    }
    entry.updatedAt = Date.now()
  })

  // 当场试跑第一条：新用例优先，没有新的就试跑刚升级的那条。跑不通就在这里暴露，而不是等谁来点「▶ 跑」。
  const created = (store.snapshot().tasks.find(item => item.id === task.id)?.cases ?? []).filter(item => [...ids, ...upgradedIds].includes(item.id))
  const first = created[0]
  let verified = null
  if (first !== undefined) {
    const needsEnv = first.http != null || (first.browser != null && /^https?:\/\//i.test(String(first.browser.url ?? '')) !== true)
    if (needsEnv && env === undefined) {
      verified = { id: first.id, title: first.title, ok: false, status: 0, ms: 0, error: 'No test environment configured (Settings → Test Execution)' }
    } else {
      try {
        const outcome = await runOneCase(first, env, before.config)
        verified = {
          id: first.id,
          title: first.title,
          ok: outcome.ok === true,
          status: Number(outcome.status) || 0,
          ms: Number(outcome.ms) || 0,
          error: String(outcome.error ?? '').slice(0, 300),
        }
      } catch (error) {
        verified = { id: first.id, title: first.title, ok: false, status: 0, ms: 0, error: String(error?.message ?? error).slice(0, 300) }
      }
      const note = verified.ok
        ? `Trial run at generation: ${String(first.http?.method ?? 'shell')} ${String(first.http?.url ?? first.shell?.command ?? '')} → ${verified.status} (${verified.ms}ms)`
        : `Trial run at generation failed: ${verified.error}`
      await store.mutate(state => {
        const entry = state.tasks.find(item => item.id === task.id)
        if (entry === undefined) return
        entry.cases = entry.cases.map(c => (c.id === verified.id
          ? { ...c, result: verified.ok ? 'pass' : 'fail', note: note.slice(0, 400), by, at: Date.now(), lastRun: { at: Date.now(), ok: verified.ok, status: verified.status, ms: verified.ms, error: verified.error, preview: '', response: '', env: String(env?.id ?? ''), steps: [] } }
          : c))
        entry.updatedAt = Date.now()
      })
    }
  }

  const after = store.snapshot().tasks.find(item => item.id === task.id)
  const total = (after?.cases ?? []).length
  return {
    added: fresh.length,
    upgraded: upgrades.length,
    skipped: prepared.length - fresh.length - upgrades.length,
    total,
    verified,
    env: env === undefined ? null : { id: env.id, name: env.name, baseUrl: env.baseUrl },
    strength: coverageStrength(after?.cases ?? []),
    /* 三层测试的当前进度与缺口：工具回报里直接给，专家不用再猜「还差哪一层」。 */
    plan: testPlanSummary(after?.cases ?? [], after?.testPlan),
  }
}
