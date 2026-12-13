// dsh-studio · aggregation of cross-card cases and regression summary (pure functions, no ledger access)
// Split out of domain.js: that one has a hard 2000-line limit (tests/repo.test.mjs enforces it).

/** Summary record after a batch of regression runs (for "latest regression"; takes no state, does not bump revision). */
export function summarizeRun(results, by, at = Date.now()) {
  const rows = Array.isArray(results) ? results : []
  const sum = key => rows.reduce((n, item) => n + (Number(item[key]) || 0), 0)
  return {
    at,
    by: String(by ?? '').slice(0, 40),
    cards: rows.length,
    failedCards: rows.filter(item => item.ok === false).length,
    total: sum('total'),
    passed: sum('passed'),
    failed: sum('failed'),
    bugs: sum('bugs'),
  }
}

/** Group "taskId:caseId" keys by card (this is how cross-card regression is split into rounds); bad keys are dropped. */
export function groupCaseKeys(keys) {
  const byTask = new Map()
  for (const key of Array.isArray(keys) ? keys : []) {
    const raw = String(key ?? '')
    const at = raw.indexOf(':')
    if (at <= 0 || at === raw.length - 1) continue
    const taskId = raw.slice(0, at)
    const caseId = raw.slice(at + 1)
    if (!byTask.has(taskId)) byTask.set(taskId, [])
    byTask.get(taskId).push(caseId)
  }
  return byTask
}

/** Cross-card case overview: lay out the cases of every card as one table, with card and requirement context. Pure function, easy to unit test. */
export function collectCases(state) {
  const requirementById = new Map((state?.requirements ?? []).map(item => [item.id, item]))
  const out = []
  for (const task of state?.tasks ?? []) {
    const requirement = requirementById.get(task.requirementId)
    for (const item of task.cases ?? []) {
      out.push({
        key: `${task.id}:${item.id}`,
        id: item.id,
        title: item.title ?? '',
        expected: item.expected ?? '',
        result: item.result ?? 'pending',
        type: item.type ?? 'functional',
        priority: item.priority ?? 'p2',
        pointId: item.pointId ?? '',
        http: item.http !== null && item.http !== undefined,
    shell: item.shell !== null && item.shell !== undefined,
    db: item.db !== null && item.db !== undefined,
    /* Browser cases must also ship their type: the panel's type column used to recognize only http/shell/db,
       so browser cases were shown as "no assertion" (cannot run, not counted in coverage) yet were picked by "select all runnable" and really run. */
    browser: item.browser !== null && item.browser !== undefined,
    // The four runnable kinds: API / shell / database / browser. Previously the UI recognized only http; the others could be created but never run.
    runnable: item.http != null || item.shell != null || item.db != null || item.browser != null,
    // Draft = a case left by the generator with no executable assertion. Old data has no such marker, so the frontend falls back to showing "no assertion".
    draft: item.draft === true,
        lastRunAt: item.lastRun?.at ?? 0,
        // The three things most wanted on failure: where it went wrong, what came back, the previous conclusion text.
        lastError: String(item.lastRun?.error ?? '').slice(0, 300),
        lastStatus: Number(item.lastRun?.status) || 0,
        lastPreview: String(item.lastRun?.preview ?? '').slice(0, 400),
        note: String(item.note ?? '').slice(0, 300),
        taskId: task.id,
        taskTitle: task.title ?? '',
        taskCode: task.code ?? '',
        taskStatus: task.status ?? '',
        requirementId: task.requirementId ?? '',
        requirementTitle: requirement?.title ?? '',
        requirementCode: requirement?.code ?? '',
      })
    }
  }
  return out
}


// ---------------------------------------------------------------- Regression suites
// Suite = a set of rules (requirement / priority / whether API case) + hand-picked case keys.
// Rules are resolved into concrete cases only at run time, so newly added cases enter the suite automatically with no need to come back and edit.

const SUITES_KEY = 'suites'

/** Default rules when creating a suite: the old behavior was API-only (httpOnly=true); new suites pass false explicitly from the UI.
 *  false means "all runnable cases" - API / shell / database / browser; drafts are still excluded. */
export const SUITE_DEFAULTS = { rules: { requirementIds: [], priorities: [], httpOnly: false }, keys: [] }

/** Suite sanitizing: name is required, rules are allowlisted, hand-picked keys keep only the "taskId:caseId" shape. */
export function sanitizeSuite(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const rules = source.rules !== null && typeof source.rules === 'object' ? source.rules : {}
  const id = String(source.id ?? '').trim() || `suite-${Math.random().toString(36).slice(2, 8)}`
  return {
    id,
    name: String(source.name ?? '').trim().slice(0, 40) || 'Untitled suite',
    note: String(source.note ?? '').slice(0, 200),
    rules: {
      requirementIds: (Array.isArray(rules.requirementIds) ? rules.requirementIds : []).map(String).filter(Boolean).slice(0, 20),
      priorities: (Array.isArray(rules.priorities) ? rules.priorities : [])
        .map(item => String(item).toLowerCase())
        .filter(item => ['p0', 'p1', 'p2', 'p3'].includes(item))
        .slice(0, 4),
      httpOnly: rules.httpOnly !== false,
    },
    keys: (Array.isArray(source.keys) ? source.keys : []).map(String).filter(key => key.includes(':')).slice(0, 200),
    isDefault: source.isDefault === true,
    at: Number(source.at) || Date.now(),
    by: String(source.by ?? '').slice(0, 40),
  }
}

/** Resolve a suite into concrete case keys (deduplicated).
 *  httpOnly=true is the historical behavior (API cases only); false = all **runnable** cases
 *  (API / shell / database / browser); drafts (no executable assertion) are still excluded:
 *  a draft yields no conclusion, and mixing it into regression only creates false failures. */
export function resolveSuiteKeys(suite, cases) {
  const rules = suite?.rules ?? {}
  const requirementIds = Array.isArray(rules.requirementIds) ? rules.requirementIds.map(String) : []
  const priorities = Array.isArray(rules.priorities) ? rules.priorities.map(String) : []
  const httpOnly = rules.httpOnly !== false
  const picked = new Set((Array.isArray(suite?.keys) ? suite.keys : []).map(String))
  const out = new Set()
  for (const row of Array.isArray(cases) ? cases : []) {
    if (picked.has(row.key)) { out.add(row.key); continue }
    if (httpOnly) {
      if (row.http !== true) continue
    } else if (row.runnable !== true) continue
    if (requirementIds.length > 0 && !requirementIds.includes(row.requirementId)) continue
    if (priorities.length > 0 && !priorities.includes(row.priority)) continue
    out.add(row.key)
  }
  return [...out]
}

export async function loadSuites(store) {
  const saved = await store.readSide(SUITES_KEY).catch(() => null)
  return Array.isArray(saved) ? saved.map(sanitizeSuite) : []
}

/** Save the whole set: only one default suite is allowed at a time (the nightly run is that one). */
export async function saveSuites(store, list) {
  const suites = (Array.isArray(list) ? list : []).map(sanitizeSuite)
  const firstDefault = suites.findIndex(item => item.isDefault === true)
  if (firstDefault >= 0) suites.forEach((item, index) => { item.isDefault = index === firstDefault })
  await store.writeSide(SUITES_KEY, suites).catch(() => {})
  return suites
}
