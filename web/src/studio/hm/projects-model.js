/* Pure models for the HeyMogul PROJECTS destination (P03): the Projects list, the New Project review and the six tabs of one project.

   No React, no window, no BoardUI: Node tests import this file directly and the components in projects-page.js / project-tabs.js only render what is
   computed here.

   Where the facts come from (nothing here is a second store of work):
     - projects, cards, hierarchy (card.parent), blocks, dependencies, cancellation, artifacts, head commit  -> REAL DSH state (state.config.projects, state.tasks)
     - template, linked apps, owner label, plan artifact, runs, decisions, assignment                        -> labelled SYNTHETIC FIXTURES (work-item-fixtures.js)
   Honesty rules: a cancelled card is NEVER inside active/done/total; loading, empty, error and denied are four different states and none of them is "zero";
   Board Done is not release approval; nothing is claimed live, connected, approved, executed, deployed or released. */

import { IDS } from './fixtures.js'
import { buildPath, isId } from './routes.js'
import { DEFAULT_SCOPE, findLocation, findWorkspace } from './scope.js'
import { DECISION_FIXTURES, PLAN_FIXTURE, PREVIEW_STATES, PROJECT_META, RUN_FIXTURES, TEMPLATE_VOCABULARY, vocabularyFor, workItemFixture } from './work-item-fixtures.js'

export const SYNTHETIC_LABEL = 'synthetic fixture'
export const BOARD_DONE_NOTE = 'Board Done is not release: it means the completion conditions are met, not that anything was approved, merged, deployed or released.'

const clip = (value, max = 160) => String(value ?? '').slice(0, max)
const cap = value => { const text = String(value ?? ''); return text === '' ? '' : text[0].toUpperCase() + text.slice(1).replace(/_/g, ' ') }

/* ── templates and vocabulary ───────────────────────────────────────────────── */

export const TEMPLATE_IDS = Object.freeze(['software_delivery', 'marketing_campaign', 'business_operations', 'custom'])
/** Canonical kinds a Custom template may declare, in hierarchy order. The kind never changes; only its label does. */
export const CUSTOM_KINDS = Object.freeze(['epic', 'feature', 'story', 'task', 'bug', 'spike'])

export const templateLabel = id => (id === 'custom' ? 'Custom' : TEMPLATE_VOCABULARY[id]?.label ?? 'Custom')

/** A sentence with any project-type id in it written for people: "marketing_campaign · synthetic fixture" -> "Marketing campaign · synthetic fixture" (review m3: raw ids were drawn). The seeded fixture's own description carries the id. */
export const humanizeTemplateIds = text => String(text ?? '').replace(/\b(software_delivery|marketing_campaign|business_operations)\b/g, id => TEMPLATE_VOCABULARY[id].label)

/** The template of a DSH project: declared only by the synthetic fixture metadata; a project DSH knows nothing more about is `custom`. */
export const templateOf = projectId => PROJECT_META[String(projectId ?? '')]?.template ?? 'custom'

/** The label a template gives a canonical kind. A custom project (no declared vocabulary) shows the canonical kind names. */
export function kindLabel(template, kind) {
  if (template === 'custom' || TEMPLATE_VOCABULARY[template] === undefined) return cap(kind)
  return vocabularyFor(template)[kind] ?? cap(kind)
}

/** Legacy DSH card types and the canonical kind each is stored as (src/host/card-contract.js LEGACY_TYPE_MAP, mirrored: the web layer cannot import src/). */
const LEGACY_KIND = Object.freeze({ requirement: 'story', dev: 'story', design: 'spike', test: 'story', ops: 'story' })
export const kindOf = task => { const type = String(task?.type ?? ''); return LEGACY_KIND[type] ?? type }

/** Which project tabs a template offers. Business operations and marketing campaigns have no Run / Epic-only surfaces: Overview and Work items only. */
export function projectViewsFor(template) {
  if (template === 'business_operations' || template === 'marketing_campaign') return ['overview', 'work-items']
  if (template === 'custom') return ['overview', 'board', 'work-items', 'artifacts']
  return ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions']
}

/* ── cards: the ONE place that decides what counts as what ─────────────────── */

export const isCancelled = task => Boolean(task?.v8?.cancelled) || task?.board?.column === 'cancelled'
export const isBlocked = task => task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false
const isDone = task => String(task?.status ?? '') === 'done'

export const COLUMN_LABELS = Object.freeze({ backlog: 'Backlog', ready: 'Ready', in_progress: 'In progress', in_review: 'In review', blocked: 'Blocked', done: 'Done', cancelled: 'Cancelled' })
const COLUMN_OF_STATE = Object.freeze({ clarify: 'backlog', design: 'backlog', dev_ready: 'ready', dev: 'in_progress', review: 'in_review', test: 'in_review', accept: 'in_review', done: 'done' })

/** The Board column of a card, as text. The server value wins; the derivation is only a fallback for a card that does not carry it. */
export function columnOf(task) {
  if (isCancelled(task)) return 'cancelled'
  const given = String(task?.board?.column ?? '')
  if (COLUMN_LABELS[given] !== undefined) return given
  if (isBlocked(task)) return 'blocked'
  return COLUMN_OF_STATE[String(task?.status ?? '')] ?? 'backlog'
}

export const tasksOfProject = (tasks, projectId) => (Array.isArray(tasks) ? tasks : []).filter(task => task !== null && typeof task === 'object' && task.project === projectId)

/**
 * The work summary of one project, computed over the SAME cards everywhere (same rules as the server's workCounts): cancelled cards are counted ONLY as
 * `cancelled` and are never inside total / active / done; `active` = not done and not cancelled; `blocked` is the part of `active` that is flagged blocked.
 */
export function projectWorkSummary(tasks, projectId) {
  const counts = { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 }
  for (const task of tasksOfProject(tasks, projectId)) {
    if (isCancelled(task)) { counts.cancelled += 1; continue }
    counts.total += 1
    if (isDone(task)) { counts.done += 1; continue }
    counts.active += 1
    if (isBlocked(task)) counts.blocked += 1
  }
  return counts
}

export function formatUtc(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  return `${new Date(n).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/* ── the state of the data ──────────────────────────────────────────────────── */

/**
 * loading | error | denied | ready. Never inferred from a count: a missing task list is loading, an explicit error / denial is its own state, and only a
 * loaded (possibly empty) list is `ready`. Accepted shapes: state.status / state.loading / state.error / state.denied.
 */
export function dataStatus(state) {
  if (state === null || state === undefined || typeof state !== 'object') return { kind: 'loading', message: 'Loading projects. Nothing is claimed yet.' }
  if (state.denied === true || state.status === 'denied') return { kind: 'denied', message: 'You do not have access to this. The details stay hidden; this is not zero.' }
  if (state.error || state.status === 'error') return { kind: 'error', message: 'This could not be loaded. Nothing is shown as zero. Try again.' }
  if (state.loading === true || state.status === 'loading' || !Array.isArray(state.tasks)) return { kind: 'loading', message: 'Loading projects. Nothing is claimed yet.' }
  return { kind: 'ready', message: '' }
}

/* ── the Projects list ──────────────────────────────────────────────────────── */

export const FILTER_KEYS = Object.freeze(['app', 'template', 'status', 'owner', 'location', 'search'])
const FILTER_LABELS = Object.freeze({ app: 'App', template: 'Project type', status: 'Status', owner: 'Owner', location: 'Location', search: 'Search' })
export const STATUS_LABELS = Object.freeze({ active: 'Active', archived: 'Archived' })

export function normalizeFilters(filters) {
  const out = {}
  for (const key of FILTER_KEYS) out[key] = clip(filters?.[key] ?? '', 120).trim()
  return out
}

export function locationLabel(locationId) {
  const id = String(locationId ?? '')
  if (id === '') return 'No location recorded'
  return findLocation(DEFAULT_SCOPE.workspaceId, id)?.name ?? id
}

/** One project as a list row. Every number comes from projectWorkSummary over state.tasks, so the list and the project view cannot disagree. */
export function projectRow(project, tasks) {
  const id = String(project?.id ?? '')
  const meta = PROJECT_META[id]
  const template = templateOf(id)
  const own = tasksOfProject(tasks, id)
  const stamps = own.map(task => Number(task.updatedAt) || 0).filter(value => value > 0)
  const apps = meta?.apps ? [...meta.apps] : []
  const status = String(meta?.status ?? project?.status ?? 'active')
  return {
    id,
    key: String(project?.key ?? ''),
    name: String(project?.name ?? id),
    description: humanizeTemplateIds(project?.description ?? ''),
    template,
    templateLabel: templateLabel(template),
    hierarchy: template === 'custom' ? 'Declared in the project settings' : vocabularyFor(template).hierarchy,
    primaryApp: apps[0] ?? '',
    linkedApps: apps.slice(1),
    apps,
    owner: String(meta?.owner ?? project?.lead ?? ''),
    status,
    statusLabel: STATUS_LABELS[status] ?? cap(status),
    location: String(meta?.location ?? ''),
    locationLabel: locationLabel(meta?.location ?? ''),
    pinnedDefault: meta?.pinned === true,
    isFixture: meta !== undefined,
    summary: projectWorkSummary(tasks, id),
    lastUpdated: stamps.length > 0 ? Math.max(...stamps) : 0,
    lastUpdatedLabel: stamps.length > 0 ? formatUtc(Math.max(...stamps)) : '',
    cardCount: own.length,
    openable: isId(id),
  }
}

const distinct = (rows, pick, labelOf = value => value) => {
  const map = new Map()
  for (const row of rows) for (const value of [].concat(pick(row))) if (value !== '' && value !== undefined) map.set(value, (map.get(value) ?? 0) + 1)
  return [...map.entries()].map(([value, count]) => ({ value, label: labelOf(value), count })).sort((a, b) => a.label.localeCompare(b.label, 'en'))
}

function matches(row, f) {
  if (f.app !== '' && !row.apps.includes(f.app)) return false
  if (f.template !== '' && row.template !== f.template) return false
  if (f.status !== '' && row.status !== f.status) return false
  if (f.owner !== '' && row.owner !== f.owner) return false
  if (f.location !== '' && row.location !== f.location) return false
  if (f.search !== '') {
    const hay = [row.name, row.key, row.id, row.description, row.templateLabel, row.owner, ...row.apps].join(' ').toLowerCase()
    if (!hay.includes(f.search.toLowerCase())) return false
  }
  return true
}

/**
 * The Projects list: rows, the filters that narrow them, the options each filter offers (from ALL projects, so a filter never offers only what is left) and
 * the page state: loading | error | denied | empty (no projects at all) | filtered_empty | populated.
 */
export function projectsModel(state, filters = {}) {
  const status = dataStatus(state)
  const f = normalizeFilters(filters)
  const applied = FILTER_KEYS.filter(key => f[key] !== '').map(key => ({ key, label: FILTER_LABELS[key], value: f[key] }))
  const hidden = { status: status.kind, pageState: status.kind, message: status.message, rows: [], all: 0, filters: f, filtersApplied: applied, options: { apps: [], templates: [], statuses: [], owners: [], locations: [] }, counts: { projects: null, shown: null, work: null } }
  if (status.kind !== 'ready') return hidden
  const projects = Array.isArray(state?.config?.projects) ? state.config.projects.filter(entry => entry !== null && typeof entry === 'object') : []
  const all = projects.map(project => projectRow(project, state.tasks))
  const rows = all.filter(row => matches(row, f))
  const work = rows.reduce((sum, row) => ({ active: sum.active + row.summary.active, done: sum.done + row.summary.done, blocked: sum.blocked + row.summary.blocked, cancelled: sum.cancelled + row.summary.cancelled }), { active: 0, done: 0, blocked: 0, cancelled: 0 })
  const pageState = all.length === 0 ? 'empty' : rows.length === 0 ? 'filtered_empty' : 'populated'
  return {
    status: 'ready', pageState, message: '', rows, all: all.length, filters: f, filtersApplied: applied,
    options: {
      apps: distinct(all, row => row.apps),
      templates: distinct(all, row => row.template, templateLabel),
      statuses: distinct(all, row => row.status, value => STATUS_LABELS[value] ?? cap(value)),
      owners: distinct(all, row => row.owner),
      locations: distinct(all, row => row.location, locationLabel),
    },
    counts: { projects: all.length, shown: rows.length, work },
  }
}

export const CREATE_DISABLED_REASON = 'Creating a project needs the DSH project settings (Workspace Settings → Projects & Iterations): this prototype does not create records here'
export const SEED_DISABLED_REASON = 'Seeding the synthetic demo fixture is an admin action on the server (POST /demo/heymogul/seed). This screen never writes records.'
export const PIN_NOTE = 'Pinning is kept in this browser only: pinned projects are listed first, under "Pinned". Nothing is saved to the workspace.'
/** Where this browser remembers its pins (a plain id -> boolean object). Nothing leaves the browser. */
export const PIN_STORAGE_KEY = 'hm.projects.pinned'

/** The pins this browser remembers, never throwing: a missing, unreadable or malformed value is "no override". */
export function readPinOverrides(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem?.(PIN_STORAGE_KEY) ?? '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([id, value]) => typeof id === 'string' && id !== '' && typeof value === 'boolean'))
  } catch { return {} }
}

/** Remember the pins; a storage that refuses (private mode, quota) leaves them in memory only, never an error. Returns whether they were kept. */
export function writePinOverrides(storage, overrides) {
  try { storage.setItem(PIN_STORAGE_KEY, JSON.stringify(overrides)); return true } catch { return false }
}

/**
 * The list in two groups, order inside each kept: what is PINNED (an override wins over the project's own default) and the rest. The page draws a "Pinned" heading over the first group and "All projects" over
 * the second, so a pin visibly moves the project (independent review M12: a pin changed only a chip).
 */
export function groupPinned(rows, overrides = {}) {
  const isPinned = row => (overrides[row.id] === undefined ? row.pinnedDefault === true : overrides[row.id] === true)
  return { pinned: rows.filter(isPinned), others: rows.filter(row => !isPinned(row)), isPinned }
}

/** The New Project Template + Scope review. Local only: it explains what a project of that template would look like and why nothing is created here. */
export function newProjectModel(templateId = 'software_delivery', declared = [], scope = DEFAULT_SCOPE) {
  const selected = TEMPLATE_IDS.includes(templateId) ? templateId : 'software_delivery'
  const chosen = CUSTOM_KINDS.filter(kind => (declared ?? []).includes(kind))
  const describe = id => {
    if (id === 'custom') return { id, label: 'Custom', hierarchy: chosen.length === 0 ? 'No types declared yet' : `Declared types: ${chosen.map(kind => cap(kind)).join(', ')}`, kinds: chosen.map(kind => ({ kind, label: cap(kind) })) }
    const vocab = vocabularyFor(id)
    const kinds = id === 'software_delivery' ? ['epic', 'story', 'task'] : id === 'marketing_campaign' ? ['epic', 'story', 'task'] : ['feature', 'task']
    return { id, label: vocab.label, hierarchy: vocab.hierarchy, kinds: kinds.map(kind => ({ kind, label: vocab[kind] })) }
  }
  const workspace = findWorkspace(scope?.workspaceId)
  const location = findLocation(scope?.workspaceId, scope?.locationId)
  const settingsPath = buildPath({ workspaceId: scope?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: scope?.locationId ?? DEFAULT_SCOPE.locationId, surfaceId: 'workspace-settings', query: { section: 'projects' } })
  return {
    selected,
    templates: TEMPLATE_IDS.map(describe),
    current: describe(selected),
    customKinds: CUSTOM_KINDS.map(kind => ({ kind, label: cap(kind), declared: chosen.includes(kind) })),
    scope: { workspace: workspace?.name ?? 'Unknown workspace', location: location?.name ?? 'Unknown location' },
    createDisabledReason: CREATE_DISABLED_REASON,
    settingsPath,
    settingsLabel: 'Open Workspace Settings → Projects & Iterations',
  }
}

/* ── the work-item tree ─────────────────────────────────────────────────────── */

const natural = (a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id), 'en', { numeric: true })

/**
 * Cards of one project as an indented tree in tree order, FLAT: [{ id, depth, level, kind, label, parentId, children, ... }].
 * Hierarchy comes only from card.parent. A cancelled card is left out unless `showCancelled`, and its live children (if any) attach to its nearest
 * visible ancestor. A card whose parent is in another project (or unknown) is a root of this project's tree. Nothing is invented: every node is a card of state.tasks.
 */
export function projectTree(tasks, projectId, { showCancelled = false } = {}) {
  const template = templateOf(projectId)
  const own = tasksOfProject(tasks, projectId).filter(task => typeof task.id === 'string' && task.id !== '')
  const byId = new Map(own.map(task => [task.id, task]))
  const visible = own.filter(task => showCancelled || !isCancelled(task))
  const visibleIds = new Set(visible.map(task => task.id))
  const parentOf = task => {
    const seen = new Set([task.id])
    let at = String(task.parent ?? '')
    while (at !== '' && byId.has(at) && !seen.has(at)) {
      if (visibleIds.has(at)) return at
      seen.add(at)
      at = String(byId.get(at).parent ?? '')
    }
    return ''
  }
  const kids = new Map()
  const roots = []
  const parents = new Map()
  for (const task of visible) {
    const parent = parentOf(task)
    parents.set(task.id, parent)
    if (parent === '') roots.push(task)
    else { if (!kids.has(parent)) kids.set(parent, []); kids.get(parent).push(task) }
  }
  const sorted = list => [...list].sort(natural)
  const out = []
  const done = new Set()
  const countBelow = (id, seen = new Set([id])) => (kids.get(id) ?? []).reduce((sum, child) => {
    if (seen.has(child.id)) return sum
    seen.add(child.id)
    return sum + 1 + countBelow(child.id, seen)
  }, 0)
  const visit = (task, depth) => {
    if (done.has(task.id)) return
    done.add(task.id)
    const children = sorted(kids.get(task.id) ?? [])
    const kind = kindOf(task)
    const cancelled = isCancelled(task)
    const open = Array.isArray(task.v8view?.blockers_open) ? task.v8view.blockers_open.map(String) : []
    const column = columnOf(task)
    out.push({
      id: task.id, code: String(task.code ?? ''), title: String(task.title ?? task.id), depth, level: depth + 1, kind, label: kindLabel(template, kind),
      parentId: parents.get(task.id) ?? '', children: children.map(child => child.id), childCount: children.length, descendantCount: countBelow(task.id),
      task, cancelled, rationale: cancelled ? { reason: String(task.v8?.cancelled?.reason ?? ''), by: String(task.v8?.cancelled?.by ?? ''), at: Number(task.v8?.cancelled?.at) || 0 } : null,
      column, columnLabel: COLUMN_LABELS[column], blocked: isBlocked(task) && !cancelled, blockedReason: String(task.blockedReason || task.blocked?.reason || ''),
      dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn.map(String) : [], openBlockerCodes: open,
      foreignParent: String(task.parent ?? '') !== '' && !byId.has(String(task.parent)) ? String(task.parent) : '',
    })
    for (const child of children) visit(child, depth + 1)
  }
  for (const root of sorted(roots)) visit(root, 0)
  for (const task of sorted(visible)) visit(task, 0) // a parent cycle: still show every card, never hide one
  return out.map((node, index, list) => {
    const siblings = list.filter(other => other.parentId === node.parentId && other.depth === node.depth)
    return { ...node, setSize: siblings.length, posInSet: siblings.findIndex(other => other.id === node.id) + 1 }
  })
}

/** The rows a person SEES: a node is hidden while any of its ancestors is collapsed. `collapsed` is an array/Set of node ids. */
export function visibleRows(nodes, collapsed = []) {
  const closed = new Set(collapsed)
  const hiddenUnder = new Set()
  const rows = []
  for (const node of nodes) {
    if (node.parentId !== '' && (closed.has(node.parentId) || hiddenUnder.has(node.parentId))) { hiddenUnder.add(node.id); continue }
    rows.push(node)
  }
  return rows
}

/** The dependency line of a node: what it waits for, in words. */
export function dependencyText(node) {
  if (node.openBlockerCodes.length > 0) return `Waiting on ${node.openBlockerCodes.join(', ')} (open blocking dependency)`
  if (node.dependsOn.length > 0) return `Depends on ${node.dependsOn.join(', ')} (no open blocker)`
  return ''
}

/* ── one project: overview, runs, artifacts, decisions ──────────────────────── */

const scopeOf = scope => ({ workspaceId: scope?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: scope?.locationId ?? DEFAULT_SCOPE.locationId })
const pathTo = (scope, surfaceId, params = {}, query = {}) => { try { return buildPath({ ...scopeOf(scope), surfaceId, params, query }) } catch { return '' } }
export const workItemPath = (scope, projectId, cardId) => (isId(projectId) && isId(cardId) ? pathTo(scope, 'project', { projectId }, { view: 'work-items', workItem: cardId }) : '')
const projectPath = (scope, projectId, view) => (isId(projectId) ? pathTo(scope, 'project', { projectId }, { view }) : '')

const cardRef = (task, projectId, scope) => (task === undefined || task === null
  ? null
  : { id: task.id, code: String(task.code ?? ''), title: String(task.title ?? task.id), path: workItemPath(scope, projectId, task.id) })

function planOf(projectId) {
  if (projectId !== IDS.project) return null
  return { ...PLAN_FIXTURE, stale: false, synthetic: true, shownRevision: PLAN_FIXTURE.revision, shownHash: PLAN_FIXTURE.hash, supersedesRevision: PLAN_FIXTURE.supersedes }
}

/** Decisions that need a person (synthetic fixture), limited to the ones that belong to this project. A card they name is looked up in state.tasks, never invented. */
export function projectDecisionsModel(state, projectId, scope = DEFAULT_SCOPE) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const byId = new Map(tasks.map(task => [task?.id, task]))
  const items = []
  for (const decision of DECISION_FIXTURES) {
    const card = decision.cardId === null ? undefined : byId.get(decision.cardId)
    const belongs = decision.cardId === null ? projectId === IDS.project : card !== undefined ? card.project === projectId : projectId === IDS.project
    if (!belongs) continue
    items.push({
      id: decision.id, title: decision.title, state: decision.state, stateLabel: decision.state === 'needs_you' ? 'Needs You' : cap(decision.state), synthetic: true,
      cardId: decision.cardId ?? '', card: cardRef(card, projectId, scope), cardMissing: decision.cardId !== null && card === undefined,
      inboxItem: decision.inboxItem, inboxLink: pathTo(scope, 'inbox', {}, { tab: 'needs-you', item: decision.inboxItem }),
      isRequest: decision.id === 'ai-req-7', requestVersion: decision.id === 'ai-req-7' ? IDS.requestVersion : 0,
    })
  }
  return {
    synthetic: true, items, inboxLink: pathTo(scope, 'inbox', {}, { tab: 'needs-you' }),
    rule: 'Decisions are made in Command: approval and execution are separate events. Nothing can be approved from this view.',
  }
}

/** Runs & Handoffs: the synthetic run narrative, plus the run ids and head commits that DSH really records on the cards. */
export function projectRunsModel(state, projectId, scope = DEFAULT_SCOPE) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const byId = new Map(tasks.map(task => [task?.id, task]))
  const own = tasksOfProject(tasks, projectId)
  const runs = RUN_FIXTURES.filter(run => { const card = byId.get(run.cardId); return card === undefined ? projectId === IDS.project : card.project === projectId }).map(run => {
    const card = byId.get(run.cardId)
    const fixture = workItemFixture(run.cardId)
    return {
      id: run.id, title: run.title, state: run.state, stateLabel: cap(run.state), pool: run.pool, agent: run.agent, synthetic: true,
      cardId: run.cardId, card: cardRef(card, projectId, scope), cardMissing: card === undefined,
      threadId: run.threadId, threadPath: isId(run.threadId) ? pathTo(scope, 'chat-group', { threadId: run.threadId }, { run: run.id }) : pathTo(scope, 'chat'),
      processesPath: pathTo(scope, 'processes'),
      candidates: (fixture?.assignment?.candidates ?? []).map(entry => ({ ...entry })),
      expectedArtifacts: (fixture?.expectedArtifacts ?? []).map(entry => ({ ...entry })),
      review: fixture?.review ? { ...fixture.review } : null,
      qa: fixture?.qa ? { ...fixture.qa } : null,
      returnHandoff: fixture?.returnHandoff ? { ...fixture.returnHandoff } : null,
      claim: fixture?.claim ? { ...fixture.claim } : null,
    }
  })
  const recorded = own.filter(task => !isCancelled(task)).map(task => ({
    cardId: task.id, code: String(task.code ?? ''), title: String(task.title ?? task.id), path: workItemPath(scope, projectId, task.id),
    runIds: Array.isArray(task.v8?.prior_run_ids) ? task.v8.prior_run_ids.map(String) : [], job: String(task.v8?.current_job_id ?? ''),
    headSha: /^[0-9a-f]{40}$/.test(String(task.v8?.head_commit_sha ?? '')) ? task.v8.head_commit_sha : '', dod: String(task.v8?.dod_gate?.status ?? ''),
  })).filter(entry => entry.runIds.length > 0 || entry.headSha !== '' || entry.job !== '')
  return {
    synthetic: true, runs, recorded,
    rules: [
      'A chat message or a file upload never satisfies a handoff: only the typed return (its expected artifacts and the exact commit) does.',
      'The independent review is OUTSTANDING. No provider receipt exists in this prototype, so a real review would be refused (memory_unverified). Nothing here claims otherwise.',
      'A QA verdict is bound to its exact hash and does not stand in for the independent review.',
    ],
    processesPath: pathTo(scope, 'processes'),
  }
}

/** Artifacts: the single versioned plan, the expected artifacts (fixture) and the artifacts the project's cards really carry. */
export function projectArtifactsModel(state, projectId, scope = DEFAULT_SCOPE) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const own = tasksOfProject(tasks, projectId).filter(task => !isCancelled(task))
  const expected = []
  for (const run of RUN_FIXTURES) {
    const card = tasks.find(task => task?.id === run.cardId)
    const belongs = card === undefined ? projectId === IDS.project : card.project === projectId
    if (!belongs) continue
    for (const entry of workItemFixture(run.cardId)?.expectedArtifacts ?? []) expected.push({ ...entry, cardId: run.cardId, card: cardRef(card, projectId, scope), synthetic: true })
  }
  const fromCards = []
  for (const task of own) {
    for (const artifact of Array.isArray(task.artifacts) ? task.artifacts : []) {
      const object = artifact !== null && typeof artifact === 'object'
      fromCards.push({
        cardId: task.id, code: String(task.code ?? ''), cardTitle: String(task.title ?? task.id), path: workItemPath(scope, projectId, task.id),
        title: object ? String(artifact.title ?? artifact.name ?? artifact.ref ?? 'Untitled artifact') : String(artifact),
        kind: object ? String(artifact.kind ?? 'other') : 'other', status: object ? String(artifact.status ?? '') : '', ref: object ? String(artifact.ref ?? '') : '',
      })
    }
  }
  return {
    plan: planOf(projectId), expected, cards: fromCards,
    planNote: 'The plan is ONE versioned artifact: a new revision supersedes the previous one. There is no second plan store and no copy of the plan in a card.',
  }
}

/** Overview: header facts, counts, the plan artifact, and the next things that need a person (blocked cards and decisions). */
export function projectOverviewModel(state, projectId, scope = DEFAULT_SCOPE) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const project = (state?.config?.projects ?? []).find(entry => entry?.id === projectId)
  const row = projectRow(project ?? { id: projectId, name: projectId }, tasks)
  const own = tasksOfProject(tasks, projectId)
  const blocked = own.filter(task => !isCancelled(task) && !isDone(task) && isBlocked(task)).map(task => ({
    id: task.id, code: String(task.code ?? ''), title: String(task.title ?? task.id), reason: String(task.blockedReason || task.blocked?.reason || 'No reason recorded'),
    until: String(task.blocked?.until ?? ''), path: workItemPath(scope, projectId, task.id),
  }))
  const waiting = own.filter(task => !isCancelled(task) && !isDone(task) && Array.isArray(task.v8view?.blockers_open) && task.v8view.blockers_open.length > 0).map(task => ({
    id: task.id, code: String(task.code ?? ''), title: String(task.title ?? task.id), on: task.v8view.blockers_open.map(String), path: workItemPath(scope, projectId, task.id),
  }))
  const decisions = projectDecisionsModel(state, projectId, scope)
  const plan = planOf(projectId)
  const views = projectViewsFor(row.template)
  return {
    projectId, known: project !== undefined, name: row.name, key: row.key, template: row.template, templateLabel: row.templateLabel, hierarchy: row.hierarchy,
    owner: row.owner, status: row.status, statusLabel: row.statusLabel, apps: row.apps, primaryApp: row.primaryApp, linkedApps: row.linkedApps,
    isFixture: row.isFixture, locationLabel: row.locationLabel, lastUpdatedLabel: row.lastUpdatedLabel, description: row.description,
    counts: row.summary, plan,
    needsPerson: { blocked, waiting, decisions: decisions.items, total: blocked.length + decisions.items.length },
    planningThread: plan === null ? null : { name: plan.planningThread.name, id: plan.planningThread.id, path: pathTo(scope, 'chat', {}, { thread: plan.planningThread.id }) },
    paths: { board: views.includes('board') ? projectPath(scope, projectId, 'board') : '', workItems: projectPath(scope, projectId, 'work-items'), inbox: decisions.inboxLink },
    boardDoneNote: BOARD_DONE_NOTE,
  }
}

/** Everything one project view needs, from one place. `status` is the data state; the preview transform may replace it. */
export function projectViewModel(state, projectId, scope = DEFAULT_SCOPE) {
  const status = dataStatus(state)
  const base = { projectId, status: status.kind, message: status.message, preview: null, banner: '', attention: [], empty: false, tasks: [], summary: null, overview: null, runs: null, artifacts: null, decisions: null }
  if (status.kind !== 'ready') return base
  const tasks = tasksOfProject(state.tasks, projectId)
  return {
    ...base, status: 'ready', tasks, empty: tasks.length === 0,
    summary: projectWorkSummary(state.tasks, projectId),
    overview: projectOverviewModel(state, projectId, scope),
    runs: projectRunsModel(state, projectId, scope),
    artifacts: projectArtifactsModel(state, projectId, scope),
    decisions: projectDecisionsModel(state, projectId, scope),
  }
}

/* ── preview states (development only; local fixture state, never the server) ─ */

export const PREVIEW_IDS = Object.freeze(PREVIEW_STATES.map(entry => entry.id))
const clone = value => (value === null || value === undefined ? value : JSON.parse(JSON.stringify(value)))

/**
 * The model variant for one of the 11 preview states. PURE: the input is never changed. Every variant carries `preview` and a banner that names the state and
 * says it is a preview. `error` and `denied` replace the data with NOTHING (summary null, tasks []), never with zeros, and `loading` claims nothing.
 */
export function previewProjectState(model, stateId) {
  const entry = PREVIEW_STATES.find(item => item.id === stateId)
  if (entry === undefined || model === null || typeof model !== 'object') return { ...model, preview: null, banner: '' }
  const next = { ...clone(model), preview: { id: entry.id, label: entry.label, note: entry.note } }
  next.banner = `Preview state (development only): ${entry.label}. ${entry.note} This is a local preview of the Projects screens; no server data changed.`
  next.attention = [...(next.attention ?? [])]
  const attend = (kind, text, cardId = '') => next.attention.push({ kind, text, cardId, synthetic: true })
  const hide = status => { next.status = status; next.tasks = []; next.summary = null; next.overview = null; next.runs = null; next.artifacts = null; next.decisions = null; next.empty = false }
  const run = () => next.runs?.runs?.[0]
  switch (entry.id) {
    case 'loading': hide('loading'); next.message = 'Loading the project. Nothing is claimed yet: this is not zero work items.'; break
    case 'error': hide('error'); next.message = 'The project could not be read. This is an error, not zero work items. Try again.'; break
    case 'denied': hide('denied'); next.message = 'You may not read this project. The details stay hidden; this is not zero work items.'; break
    case 'empty_backlog': {
      next.tasks = []; next.empty = true
      next.summary = { active: 0, done: 0, blocked: 0, cancelled: 0, total: 0 }
      if (next.overview) { next.overview.counts = { ...next.summary }; next.overview.needsPerson = { blocked: [], waiting: [], decisions: [], total: 0 } }
      if (next.runs) { next.runs.runs = []; next.runs.recorded = [] }
      if (next.artifacts) { next.artifacts.expected = []; next.artifacts.cards = [] }
      if (next.decisions) next.decisions.items = []
      break
    }
    case 'dependency_blocked': attend('dependency', 'task-16 waits for task-14 through a blocking dependency. It cannot start until task-14 is Done.', 'task-16'); break
    case 'waiting_capacity':
      if (run()) { run().state = 'waiting_capacity'; run().stateLabel = 'Waiting for capacity'; run().candidates = run().candidates.map(candidate => (candidate.state === 'selected' ? { ...candidate, state: 'busy', detail: 'busy in this preview: no eligible builder' } : candidate)) }
      attend('capacity', 'The software-builders pool has no eligible builder right now (builder-one busy, builder-three paused). The claim waits; nothing is started.', 'task-14')
      break
    case 'in_review':
      if (run()) { run().state = 'in_review'; run().stateLabel = 'In review' }
      attend('review', 'task-14 is built and waits for its independent review. The review is outstanding: no provider receipt exists.', 'task-14')
      break
    case 'evidence_missing':
      if (next.runs) next.runs.recorded = next.runs.recorded.map(item => ({ ...item, headSha: '', dod: '' }))
      attend('evidence', 'A card claims to be built but the exact head commit or the definition of done is not recorded, so it cannot go to review.', 'task-14')
      break
    case 'late_completion': attend('late', 'A "done" message arrived without evidence. It is flagged, not accepted: only recorded evidence and the Needs You decision count.', 'task-15'); break
    case 'stale_plan':
      if (next.overview?.plan) next.overview.plan = { ...next.overview.plan, stale: true, shownRevision: PLAN_FIXTURE.supersedes, shownHash: PLAN_FIXTURE.previousHash, supersedesRevision: null }
      if (next.artifacts?.plan) next.artifacts.plan = { ...next.artifacts.plan, stale: true, shownRevision: PLAN_FIXTURE.supersedes, shownHash: PLAN_FIXTURE.previousHash, supersedesRevision: null }
      attend('plan', `Plan revision ${PLAN_FIXTURE.supersedes} is still shown; revision ${PLAN_FIXTURE.revision} supersedes it.`)
      break
    default: break
  }
  return next
}

/** A tiny local store so the Preview state chosen once applies to every tab. It only ever holds a preview id; it never reaches the server. */
export function createPreviewStore(initial = 'populated') {
  let current = PREVIEW_IDS.includes(initial) ? initial : 'populated'
  const listeners = new Set()
  return {
    get: () => current,
    set(next) { if (!PREVIEW_IDS.includes(next) || next === current) return; current = next; for (const listener of [...listeners]) listener() },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
}
export const previewStore = createPreviewStore()
