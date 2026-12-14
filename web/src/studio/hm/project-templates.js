/* The versioned Project Template registry (P03A). PURE: no React, no window, no fetch; Node tests import it directly.

   A template is DATA over the ONE canonical work-item backend and the ONE Board engine. It declares what a Project of that type shows (kinds, hierarchy, Board
   columns, views, tabs, sections, fields, actions) and which evidence and gates it requires. It never adds a write path: every Board column id is a CANONICAL
   projection column of src/host/workflow-engine.js BOARD_PROJECTION and maps explicitly to canonical `state_key`s, so a move into it runs the SAME planMove /
   humanMoveRefusal as on any Board. Customization can drop a column or a tab, never a core gate (dependencies, permissions, evidence, review).

   Versions: a Project stores the exact (template_id, template_version) it was created with and keeps resolving to THAT definition; adding a version changes no
   existing Project. Moving a Project to another version is `migrationDecision` (what is behind, what would change) then `approveMigration` (a named reviewer);
   neither applies anything. */

/** Mirror of workflow-engine.js STATE_KEYS / BOARD_PROJECTION drops (the web layer cannot import src/); tests/p03a-templates.test.mjs checks both against the engine. */
export const CANON_STATES = /* @__PURE__ */ Object.freeze(['clarify', 'design', 'dev_ready', 'dev', 'review', 'test', 'accept', 'done'])
export const CANON_DROP = /* @__PURE__ */ Object.freeze({ backlog: 'clarify', ready: 'dev_ready', in_progress: 'dev', in_review: 'review', blocked: '', done: '' })
const STATE_LABEL = /* @__PURE__ */ Object.freeze({ clarify: 'Pending Clarification', design: 'Pending Design', dev_ready: 'Pending Development', dev: 'In Development', review: 'Pending Review', test: 'Pending Testing', accept: 'Pending Acceptance', done: 'Done' })

export const KIND_IDS = /* @__PURE__ */ Object.freeze(['epic', 'feature', 'story', 'task', 'bug', 'spike'])
export const TAB_IDS = /* @__PURE__ */ Object.freeze(['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'])
/** tree = indented work items, columns = counts per template column, kanban / table = the shared Board (needs the Board tab), calendar = declarable for a future content template. */
export const TAB_LABELS = /* @__PURE__ */ Object.freeze({ overview: 'Overview', board: 'Board', 'work-items': 'Work items', runs: 'Runs & Handoffs', artifacts: 'Artifacts', decisions: 'Decisions' })
export const VIEW_IDS = /* @__PURE__ */ Object.freeze(['tree', 'columns', 'kanban', 'table', 'calendar'])
export const SECTION_IDS = /* @__PURE__ */ Object.freeze(['facts', 'work_summary', 'plan', 'needs_person', 'rules', 'board_done_note', 'links'])
export const FIELD_IDS = /* @__PURE__ */ Object.freeze(['owner', 'apps', 'updated'])
/** What a human move INTO review needs (mirror of src/host/workflow-engine.js REVIEW_EVIDENCE_BY_TEMPLATE; a test compares both). 'code' = the built head commit + a passed definition of done, and is also what a template that declares nothing keeps. */
export const REVIEW_EVIDENCE = /* @__PURE__ */ Object.freeze({ code: 'Built head commit and a passed definition of done', deliverable: 'A registered deliverable (a delivered artifact on the card)', completion_note: 'A completion note (a comment on the card)' })

export const ACTION_LABELS = /* @__PURE__ */ Object.freeze({ open_work_items: 'Open Work items', open_board: 'Open Board', open_runs: 'Open Runs & Handoffs', open_command: 'Open Command: Needs You', open_planning_thread: 'Open planning thread', project_settings: 'Project settings' })
export const EVIDENCE_LABELS = /* @__PURE__ */ Object.freeze({ head_commit: 'Exact head commit', code_run: 'Code run record', independent_review: 'Independent code review', qa_verdict: 'QA verdict bound to the commit', deliverable_review: 'Deliverable review', approval_record: 'Approval record', completion_note: 'Completion note' })
export const GATE_LABELS = /* @__PURE__ */ Object.freeze({ dependencies: 'Blocking dependencies', permissions: 'Permissions', evidence: 'Required evidence', review: 'Review by someone other than the author', release_gate: 'Release gate (a person approves; Done is not released)' })
/** A template can never drop these. */
export const CORE_GATES = /* @__PURE__ */ Object.freeze(['dependencies', 'permissions', 'evidence', 'review'])
/** Only a template that declares the capability may carry these; marketing and business templates cannot. */
export const SOFTWARE_ONLY = /* @__PURE__ */ Object.freeze({ tabs: ['runs'], evidence: ['head_commit', 'code_run', 'independent_review', 'qa_verdict'], actions: ['open_runs'], mandatory: ['epic'] })
/** Project-scoped settings a template may offer. Global ones (integrations, permissions, accounts, storage, deployment, agents) stay in the host Settings. */
export const PROJECT_SETTINGS = /* @__PURE__ */ Object.freeze(['type', 'owner', 'apps', 'hierarchy'])

const deepFreeze = value => { if (value !== null && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value) } return value }
const col = (id, label, states) => ({ id, label, states })
const CANON_COLUMNS = [col('backlog', 'Backlog', ['clarify', 'design']), col('ready', 'Ready', ['dev_ready']), col('in_progress', 'In progress', ['dev']), col('in_review', 'In review', ['review', 'test', 'accept']), col('blocked', 'Blocked', []), col('done', 'Done', ['done'])]

/** What every template starts from; a template overrides what it declares. A template cannot get a code-run or release capability by omission. */
const T = def => ({ capabilities: { code_runs: false, release_gate: false }, review_evidence: 'code', mandatory: [], fields: ['owner', 'apps', 'updated'], sections: ['facts', 'work_summary', 'plan', 'needs_person', 'rules', 'links'], gates: [...CORE_GATES], evidence: [], settings: ['type', 'owner', 'apps'], compatible: { processes: [], pools: [], apps: [] }, ...def })
const SOFTWARE = T({
  template_id: 'software_delivery', template_version: 1, label: 'Software delivery', description: 'Epic → Story → Task with code runs, independent review and a human release gate.',
  capabilities: { code_runs: true, release_gate: true },
  kinds: { epic: 'Epic', feature: 'Feature', story: 'Story', task: 'Task', bug: 'Bug', spike: 'Spike' }, hierarchy: ['epic', 'story', 'task'], mandatory: ['epic'],
  columns: CANON_COLUMNS, views: ['tree', 'kanban', 'table'], tabs: ['overview', 'board', 'work-items', 'runs', 'artifacts', 'decisions'],
  sections: ['facts', 'work_summary', 'plan', 'needs_person', 'rules', 'board_done_note', 'links'],
  actions: ['open_work_items', 'open_board', 'open_planning_thread', 'open_command', 'open_runs', 'project_settings'],
  evidence: ['head_commit', 'code_run', 'independent_review', 'qa_verdict'], gates: [...CORE_GATES, 'release_gate'],
  compatible: { processes: ['software_release'], pools: ['software-builders'], apps: ['delivery'] }, settings: ['type', 'owner', 'apps', 'hierarchy'],
})
const MARKETING = T({
  template_id: 'marketing_campaign', template_version: 1, label: 'Marketing campaign', description: 'Phase → Deliverable → Task: briefs, production and approval. No code runs, no release gate.',
  kinds: { feature: 'Phase', story: 'Deliverable', task: 'Task', bug: 'Issue', spike: 'Investigation' }, hierarchy: ['feature', 'story', 'task'],
  columns: [col('backlog', 'Brief', ['clarify', 'design']), col('in_progress', 'In production', ['dev_ready', 'dev']), col('in_review', 'Review and approval', ['review', 'test', 'accept']), col('blocked', 'Blocked', []), col('done', 'Done', ['done'])],
  views: ['tree', 'columns', 'kanban'], tabs: ['overview', 'board', 'work-items', 'artifacts'], actions: ['open_work_items', 'open_board', 'open_command', 'project_settings'], review_evidence: 'deliverable',
  evidence: ['deliverable_review', 'approval_record'], compatible: { processes: ['campaign_review'], pools: ['marketing-writers'], apps: ['marketing'] },
})
const BUSINESS = T({
  template_id: 'business_operations', template_version: 1, label: 'Business operations', description: 'Workstream → Task for recurring operational work. No code runs, no release gate, no required Epics.',
  kinds: { feature: 'Workstream', task: 'Task', bug: 'Issue', spike: 'Investigation' }, hierarchy: ['feature', 'task'],
  columns: [col('backlog', 'To do', ['clarify', 'design', 'dev_ready']), col('in_progress', 'In progress', ['dev']), col('in_review', 'Awaiting sign-off', ['review', 'test', 'accept']), col('blocked', 'Blocked', []), col('done', 'Done', ['done'])],
  views: ['tree', 'columns', 'kanban'], tabs: ['overview', 'board', 'work-items'], actions: ['open_work_items', 'open_board', 'open_command', 'project_settings'], review_evidence: 'completion_note',
  evidence: ['approval_record', 'completion_note'], compatible: { processes: ['operations_review'], pools: ['operations-agents'], apps: ['operations'] },
})
/** A project that declares nothing: canonical kind names, the shared Board, no release or run surfaces (as before). */
const CUSTOM = T({
  template_id: 'custom', template_version: 1, label: 'Custom', description: 'A project that declares nothing: canonical kind names and the shared Board.',
  kinds: {}, hierarchy: [], columns: CANON_COLUMNS, views: ['tree', 'kanban', 'table'], tabs: ['overview', 'board', 'work-items', 'artifacts'],
  actions: ['open_work_items', 'open_board', 'open_command', 'project_settings'], settings: ['type', 'owner', 'apps', 'hierarchy'],
})

/** id -> version -> definition. Add a version here; existing Projects keep resolving to the version they stored. */
export const REGISTRY = deepFreeze({
  software_delivery: { 1: SOFTWARE }, marketing_campaign: { 1: MARKETING }, business_operations: { 1: BUSINESS }, custom: { 1: CUSTOM },
})
export const TEMPLATE_IDS = /* @__PURE__ */ Object.freeze(Object.keys(REGISTRY))

export const latestVersion = (id, registry = REGISTRY) => Math.max(0, ...Object.keys(registry[id] ?? {}).map(Number))
/** The EXACT definition of one version, or null (never "the latest": a Project does not drift to a newer definition). */
export const resolveTemplate = (id, version, registry = REGISTRY) => registry[id]?.[Number(version)] ?? null
/** The definition shown when no version is given (list pickers, new projects). */
export const latestTemplate = (id, registry = REGISTRY) => resolveTemplate(id, latestVersion(id, registry), registry)
export const hierarchyLabel = def => (def.hierarchy.length === 0 ? '' : def.hierarchy.map(kind => def.kinds[kind]).join(' → '))
/** A template that declares no kinds (custom) allows every canonical kind. */
export const kindAllowed = (def, kind) => Object.keys(def.kinds).length === 0 || Object.prototype.hasOwnProperty.call(def.kinds, kind)
export const columnTitle = (def, id) => def.columns.find(entry => entry.id === id)?.label ?? ''

/** The template column a state (and the Blocked flag) lands in. Total: a state no column lists falls to the first column, never vanishes. */
export function columnIdForState(def, status, blocked = false) {
  if (blocked && def.columns.some(entry => entry.id === 'blocked')) return 'blocked'
  return def.columns.find(entry => entry.states.includes(String(status ?? '')))?.id ?? def.columns[0].id
}

/** The definition as a Board projection (the shape /state publishes as `boardProjection`), so the SAME Board code can render it. */
export const projectionOf = def => def.columns.map(entry => ({
  id: entry.id, label: entry.label, states: [...entry.states], ...(entry.id === 'blocked' ? { flag: 'blocked' } : {}),
  covers: entry.id === 'blocked' ? 'any card marked Blocked, whatever state it is in' : entry.states.map(state => STATE_LABEL[state]).join(', '),
}))

/** Problems with a definition ([] = valid). A definition that fails is never registered and a future template (calendar views, other columns) passes by the same rules. */
export function validateTemplate(def) {
  const out = []
  const list = value => (Array.isArray(value) ? value : [])
  const within = (name, values, allowed) => list(values).filter(value => !allowed.includes(value)).forEach(value => out.push(`${name}: unknown "${value}"`))
  if (typeof def !== 'object' || def === null) return ['not an object']
  if (!/^[a-z][a-z0-9_]*$/.test(String(def.template_id ?? ''))) out.push('template_id must be a stable lower_snake id')
  if (!Number.isInteger(def.template_version) || def.template_version < 1) out.push('template_version must be a positive integer')
  if (String(def.label ?? '') === '' || String(def.description ?? '') === '') out.push('label and description are required')
  const caps = def.capabilities ?? {}
  within('kinds', Object.keys(def.kinds ?? {}), KIND_IDS)
  within('hierarchy', def.hierarchy, Object.keys(def.kinds ?? {}))
  within('mandatory', def.mandatory, def.hierarchy ?? [])
  const states = list(def.columns).filter(entry => entry.id !== 'blocked').flatMap(entry => entry.states ?? [])
  const ids = list(def.columns).map(entry => entry.id)
  if (new Set(ids).size !== ids.length) out.push('columns: duplicate id')
  within('columns', ids, Object.keys(CANON_DROP))
  for (const state of CANON_STATES) if (states.filter(entry => entry === state).length !== 1) out.push(`columns: state "${state}" must belong to exactly one column`)
  within('column states', states, CANON_STATES)
  for (const entry of list(def.columns)) {
    if (entry.id === 'blocked' && list(entry.states).length > 0) out.push('columns: blocked is a flag and lists no state')
    if (entry.id === 'done' && (entry.states ?? []).join() !== 'done') out.push('columns: done lists only done')
    if (CANON_DROP[entry.id] && !list(entry.states).includes(CANON_DROP[entry.id])) out.push(`columns: "${entry.id}" must list ${CANON_DROP[entry.id]} (the state a move into it asks for)`)
    if (String(entry.label ?? '') === '') out.push(`columns: "${entry.id}" needs a label`)
  }
  if (!ids.includes('done')) out.push('columns: a done column is required')
  within('tabs', def.tabs, TAB_IDS)
  if (!list(def.tabs).includes('overview')) out.push('tabs: overview is required')
  within('views', def.views, VIEW_IDS)
  if (list(def.views).some(view => view === 'kanban' || view === 'table') && !list(def.tabs).includes('board')) out.push('views: kanban and table need the board tab')
  within('sections', def.sections, SECTION_IDS)
  within('fields', def.fields, FIELD_IDS)
  within('actions', def.actions, Object.keys(ACTION_LABELS))
  within('evidence', def.evidence, Object.keys(EVIDENCE_LABELS))
  within('gates', def.gates, Object.keys(GATE_LABELS))
  within('settings', def.settings, PROJECT_SETTINGS)
  for (const gate of CORE_GATES) if (!list(def.gates).includes(gate)) out.push(`gates: core gate "${gate}" cannot be dropped`)
  if (!Object.keys(REVIEW_EVIDENCE).includes(def.review_evidence)) out.push('review_evidence: must be one of ' + Object.keys(REVIEW_EVIDENCE).join(', '))
  if (def.review_evidence === 'code' && caps.code_runs !== true && def.template_id !== 'custom') out.push('review_evidence: a template without code runs declares its own approval-style evidence')
  if (caps.code_runs === true && def.review_evidence !== 'code') out.push('review_evidence: a template with code runs keeps the built-commit evidence')
  if (!caps.code_runs) {
    for (const [name, values] of [['tabs', def.tabs], ['evidence', def.evidence], ['actions', def.actions], ['mandatory', def.mandatory]]) {
      const bad = list(values).filter(value => SOFTWARE_ONLY[name].includes(value))
      if (bad.length > 0) out.push(`${name}: ${bad.join(', ')} is software-only (needs the code_runs capability)`)
    }
  }
  if (!caps.release_gate && list(def.gates).includes('release_gate')) out.push('release_gate is software-only (needs the release_gate capability)')
  for (const key of ['processes', 'pools', 'apps']) if (!Array.isArray(def.compatible?.[key])) out.push(`compatible.${key} must be a list`)
  return out
}

/* ── migration: decide and review, never apply ──────────────────────────────── */

const SET_FIELDS = ['tabs', 'views', 'sections', 'actions', 'evidence', 'gates', 'hierarchy', 'mandatory']
/** What differs between two definitions, field by field (only fields that differ appear). */
export function diffTemplates(from, to) {
  const out = {}
  for (const field of SET_FIELDS) {
    const added = to[field].filter(value => !from[field].includes(value)); const removed = from[field].filter(value => !to[field].includes(value))
    if (added.length > 0 || removed.length > 0) out[field] = { added, removed }
  }
  const ids = [...new Set([...from.columns, ...to.columns].map(entry => entry.id))]
  const moved = ids.filter(id => JSON.stringify(from.columns.find(entry => entry.id === id)) !== JSON.stringify(to.columns.find(entry => entry.id === id)))
  if (moved.length > 0) out.columns = { changed: moved }
  const kinds = [...new Set([...Object.keys(from.kinds), ...Object.keys(to.kinds)])].filter(kind => from.kinds[kind] !== to.kinds[kind])
  if (kinds.length > 0) out.kinds = { changed: kinds }
  return out
}

/**
 * Which Projects are on an older version and what would change for them. `projects`: [{ id, template_id, template_version, tasks? }]. PURE and never applies:
 * every entry has `applied: false`, `autoApply: false`, `requiresReview: true`; a Project already on the latest version has no action; an unregistered id or
 * version is reported, not guessed. `cardImpact` (when the cards are given) lists cards whose kind the newer version no longer allows and cards whose Board column changes.
 */
export function migrationDecision(projects, registry = REGISTRY) {
  return (Array.isArray(projects) ? projects : []).map(project => {
    const id = String(project?.template_id ?? ''); const from = Number(project?.template_version)
    const latest = latestVersion(id, registry); const current = resolveTemplate(id, from, registry); const target = resolveTemplate(id, latest, registry)
    const base = { projectId: String(project?.id ?? ''), template_id: id, from_version: from, latest_version: latest, applied: false, autoApply: false, requiresReview: true }
    if (current === null || target === null) return { ...base, status: latest === 0 ? 'unregistered_template' : 'unregistered_version', action: 'none', changes: null, cardImpact: null }
    if (from >= latest) return { ...base, status: 'current', action: 'none', changes: null, cardImpact: null }
    const tasks = (Array.isArray(project.tasks) ? project.tasks : []).filter(task => !task?.v8?.cancelled)
    const blocked = task => task?.blocked !== null && task?.blocked !== undefined && task.blocked !== false
    return {
      ...base, status: 'behind', action: 'review_migration', to_version: latest, changes: diffTemplates(current, target),
      cardImpact: {
        kindsNotAllowed: tasks.filter(task => !kindAllowed(target, String(task.type))).map(task => task.id),
        columnMoves: tasks.map(task => ({ id: task.id, from: columnIdForState(current, task.status, blocked(task)), to: columnIdForState(target, task.status, blocked(task)) })).filter(move => move.from !== move.to),
      },
    }
  })
}

/** A reviewer signs one decision. Returns an approval RECORD for the host's canonical write path; it changes nothing itself and is refused without a named reviewer, a note, or a decision that needs one. */
export function approveMigration(decision, review) {
  const reviewer = String(review?.reviewer ?? '').trim(); const note = String(review?.note ?? '').trim()
  if (decision?.status !== 'behind' || decision.action !== 'review_migration') return { ok: false, reason: 'There is nothing to migrate for this project.' }
  if (reviewer === '' || note === '') return { ok: false, reason: 'A migration needs a named reviewer and a review note. Nothing was changed.' }
  return { ok: true, applied: false, record: { projectId: decision.projectId, template_id: decision.template_id, from_version: decision.from_version, to_version: decision.to_version, reviewer, note, changes: decision.changes, cardImpact: decision.cardImpact } }
}
