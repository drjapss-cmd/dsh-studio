// v8 contract: the vocabulary and registries of docs/agentic_pm_board_template-v8.xlsx.
//
// Pure data + pure validation. Nothing here touches the store, the network or the clock,
// so every rule can be unit-tested (tests/v8-contract.test.mjs).
//
// Sheets covered: Agent Execution Board (34 columns), Jobs & Skills, Agents Registry,
// Tool & MCP Registry, Stage-Status Triggers.

/* ── Board vocabulary ─────────────────────────────────────────────────────── */

export const STAGES = ['Plan / Spec', 'Build / Draft', 'Review / Validate', 'Deploy / Ship']
export const V8_STATUSES = ['Backlog', 'Ready', 'In Progress', 'Blocked', 'Waiting for Human', 'Done', 'Cancelled']
export const EXECUTION_LANES = ['Fast Lane', 'Slow Lane']
export const RUN_STATES = ['Idle', 'Running', 'Succeeded', 'Failed']
export const WORK_TYPES = ['Epic', 'Feature', 'Story', 'Requirement / Subtask', 'Bug', 'Task', 'Subtask', 'Spike', 'Research', 'Marketing']
export const V8_DOMAINS = ['Software', 'Marketing']
export const DEPENDENCY_TYPES = ['Technical', 'Requirement', 'Knowledge', 'Activity']
export const DOD_STATUSES = ['Not Checked', 'Passed', 'Failed']

/** The board-level circuit breaker: a card may fail twice; the third attempt never starts. */
export const RETRY_CAP = 3
/** Hard cap for any board-update event payload (bytes of UTF-8 JSON). */
export const EVENT_MAX_BYTES = 16 * 1024
/** Progressive Disclosure: a Job may use at most this share of the context window. */
export const MAX_CONTEXT_PCT = 0.5
export const JOB_TOOL_MIN = 3
export const JOB_TOOL_MAX = 5

export const JOB_DELIVERY_MGR = 'JOB-DELIVERY-MGR'
export const JOB_SECURITY = 'JOB-SEC-HIPAA'

/**
 * Legacy single-axis column → v8 (Stage, Status). The shipped 8 columns map one-to-one onto the
 * v8 two-axis model, so existing boards keep working while every card also speaks v8.
 */
export const COLUMN_TO_V8 = {
  clarify: { stage: 'Plan / Spec', status: 'Backlog' },
  design: { stage: 'Plan / Spec', status: 'Ready' },
  dev_ready: { stage: 'Build / Draft', status: 'Ready' },
  dev: { stage: 'Build / Draft', status: 'In Progress' },
  review: { stage: 'Review / Validate', status: 'Ready' },
  test: { stage: 'Review / Validate', status: 'In Progress' },
  accept: { stage: 'Review / Validate', status: 'Waiting for Human' },
  done: { stage: 'Deploy / Ship', status: 'Done' },
}

const V8_TO_COLUMN = new Map(Object.entries(COLUMN_TO_V8).map(([column, v]) => [`${v.stage}|${v.status}`, column]))

/** (Stage, Status) → legacy column id, or '' when the pair has no column (Blocked / Cancelled are flags). */
export function columnForV8(stage, status) {
  return V8_TO_COLUMN.get(`${stage}|${status}`) ?? ''
}

/** Derive the v8 Stage + Status for a card from its column and its blocked / cancelled flags. */
export function v8PositionOf(task) {
  const base = COLUMN_TO_V8[String(task?.status ?? '')] ?? COLUMN_TO_V8.clarify
  const cancelled = task?.v8?.cancelled
  if (cancelled !== null && cancelled !== undefined && cancelled !== false) {
    return { stage: base.stage, status: 'Cancelled' }
  }
  if (task?.blocked !== null && task?.blocked !== undefined && task?.blocked !== false) {
    return { stage: base.stage, status: 'Blocked' }
  }
  return { ...base }
}

/** Accept the full workbook label ("Fast Lane (Deterministic / Cheap)") or the short enum. */
export function normalizeLane(value, fallback = 'Slow Lane') {
  const text = String(value ?? '').trim().toLowerCase()
  if (text.startsWith('fast')) return 'Fast Lane'
  if (text.startsWith('slow')) return 'Slow Lane'
  return fallback
}

/* ── Tool & MCP Registry ──────────────────────────────────────────────────── */

export const DEFAULT_TOOLS = [
  { id: 'TOOL-01', key: 'get_memory_index', category: 'Retrieval / Context', transport: 'MCP SSE (/mcp/context/sse)', description: 'Return compact 1-2 sentence TOC summaries and lessons. Non-blocking: if slow or unavailable, the job continues without it and logs that.', gate: 'No', enabled: true },
  { id: 'TOOL-02', key: 'board_gateway_read', category: 'System of Record (Read)', transport: 'Internal Gateway (GET /studio-api/v8/cards/:id)', description: 'Fetch the full card record by exact card_id, including Stage, Status, Current Job ID, dependencies, Card Goal and Context Index Ref.', gate: 'No', enabled: true },
  { id: 'TOOL-03', key: 'get_spec_slice', category: 'Retrieval / Context', transport: 'MCP SSE (/mcp/context/sse)', description: 'Progressive Disclosure loader: fetch ONLY the requested heading/section (#§) from a Spec, PRD, or BrandGuide file.', gate: 'No', enabled: true },
  { id: 'TOOL-04', key: 'preflight_checks', category: 'Execution / CI', transport: 'Control plane (POST /studio-api/v8/preflight)', description: 'Run the deterministic zero-LLM pre-flight checks (Structure, Size, Risk, Collision, Base git) and compute the SHA-256 card lock.', gate: 'No', enabled: true },
  { id: 'TOOL-05', key: 'run_ci_and_local_dod', category: 'Execution / CI', transport: 'Local runner (shell / test cases)', description: 'Execute the write-set lock, local DoD checks, lint/tests and local E2E; return pass/fail plus an evidence SHA.', gate: 'No', enabled: true },
  { id: 'TOOL-06', key: 'github_pr_and_actions', category: 'External Action', transport: 'GitHub REST (token with no merge/admin scope)', description: 'Create a branch, open a draft PR, post /revise bound to head_commit_sha, or read GitHub Actions status. Cannot merge into a protected branch.', gate: 'Yes (Merge Protected)', enabled: true },
  { id: 'TOOL-07', key: 'phi_boundary_screen', category: 'Execution / CI', transport: 'Local Presidio (loopback only)', description: 'Optional PHI screen. SKIPPED by default; runs ONCE at the intake door only when the project is flagged project_regulated.', gate: 'Optional (Regulated Only)', enabled: true },
  { id: 'TOOL-08', key: 'cms_and_crm_draft', category: 'External Action', transport: 'Internal REST (POST /api/drafts)', description: 'Validate marketing CSV/word-count/UTMs and push approved copy as a DRAFT in CMS/CRM. Never publishes live.', gate: 'Yes (Ask First)', enabled: true },
  { id: 'TOOL-09', key: 'board_gateway_write', category: 'Control Plane (Write)', transport: 'Event gateway (POST /studio-api/v8/events)', description: 'Deterministic board write gateway: emit a structured event (<= 16 KB). The control plane validates it and only then updates the board. Blocks delete / edit_dod / archive.', gate: 'No (Validated by Engine)', enabled: true },
  { id: 'TOOL-10', key: 'test_deploy', category: 'External Action', transport: 'Release runner (POST /api/deploy/test)', description: 'Deploy the exact verified commit SHA to the TEST environment. Production stays manual.', gate: 'Yes (Manual Prod)', enabled: true },
  { id: 'TOOL-11', key: 'raw_http_admin_request', category: 'External Action', transport: 'HTTP request (disabled)', description: 'Raw HTTP tool. Disabled by default; requires explicit human enablement and tightly scoped credentials.', gate: 'Disabled by Default', enabled: false },
]

/* ── Agents Registry (Agent / Model profiles) ─────────────────────────────── */

/**
 * A profile is a reusable persona + model pair. It knows nothing about Jobs except which ones it may
 * mount. `memory.enabled` is the session-memory switch: reviewers / QA are always false.
 * Models are routed through a gateway (OpenRouter by default, Aiberm or any OpenAI-compatible router).
 */
export const DEFAULT_AGENT_PROFILES = [
  { id: 'AGT-CODEX-BUILDER', persona: 'Strong Builder & Acceptance Runner', domain: 'Software', jobs: ['JOB-PLAN', 'JOB-CODE-API', 'JOB-CODE-UI', 'JOB-ACCEPTANCE'], gateway: 'openrouter', primary: 'openai/codex', fallback: 'anthropic/claude-sonnet-5.5', family: 'openai', temperature: 0, memory: { enabled: false }, maxContextPct: 0.5, directBoardWrite: false, role: 'builder', enabled: true },
  { id: 'AGT-GROK-REVIEW', persona: 'Cross-Family Adversarial Reviewer (Grok)', domain: 'All', jobs: ['JOB-CODE-REVIEW'], gateway: 'openrouter', primary: 'x-ai/grok-4.6', fallback: 'anthropic/claude-sonnet-5.5', family: 'xai', temperature: 0, memory: { enabled: false }, maxContextPct: 0.5, directBoardWrite: false, role: 'reviewer', enabled: true },
  { id: 'AGT-CLAUDE-REVIEW', persona: 'Cross-Family Reviewer (Claude)', domain: 'All', jobs: ['JOB-CODE-REVIEW', 'JOB-MKTG-REVIEW'], gateway: 'openrouter', primary: 'anthropic/claude-sonnet-5.5', fallback: 'x-ai/grok-4.6', family: 'anthropic', temperature: 0, memory: { enabled: false }, maxContextPct: 0.5, directBoardWrite: false, role: 'reviewer', enabled: true },
  { id: 'AGT-SEC-HIPAA', persona: 'Security / HIPAA Specialist (Full Lane)', domain: 'Software', jobs: ['JOB-SEC-HIPAA'], gateway: 'openrouter', primary: 'x-ai/grok-4.6', fallback: 'anthropic/claude-opus', family: 'xai', temperature: 0, memory: { enabled: false }, maxContextPct: 0.45, directBoardWrite: false, role: 'reviewer', enabled: true },
  { id: 'AGT-DELIVERY-MGR', persona: 'Agentic Delivery Manager (2nd-Fail Triage)', domain: 'All', jobs: [JOB_DELIVERY_MGR], gateway: 'openrouter', primary: 'anthropic/claude-opus', fallback: 'openai/codex', family: 'anthropic', temperature: 0.1, memory: { enabled: false }, maxContextPct: 0.4, directBoardWrite: false, role: 'manager', enabled: true },
  { id: 'AGT-FAST-TRIAGE', persona: 'Fast Intake & Release Runner', domain: 'All', jobs: ['JOB-INTAKE', 'JOB-DEPLOY'], gateway: 'openrouter', primary: 'openai/gpt-5-mini', fallback: 'google/gemini-2.5-flash', family: 'openai', temperature: 0, memory: { enabled: false }, maxContextPct: 0.15, directBoardWrite: false, role: 'builder', enabled: true },
  { id: 'AGT-MKTG-BUILDER', persona: 'Marketing & Content Builder', domain: 'Marketing', jobs: ['JOB-MKTG-WRITE'], gateway: 'openrouter', primary: 'anthropic/claude-sonnet-5.5', fallback: 'x-ai/grok-4.6', family: 'anthropic', temperature: 0.4, memory: { enabled: false }, maxContextPct: 0.45, directBoardWrite: false, role: 'builder', enabled: true },
]

/* ── Jobs & Skills ────────────────────────────────────────────────────────── */

/**
 * A Job is one expandable capability box: its own skill instructions, 3–5 mounted tools, one
 * context slice and a context ceiling. The dispatcher mounts exactly ONE Job per run.
 * `isolated: true` = memory.enabled=false with zero builder history (all Reviewer / QA jobs).
 * `lessons` = which dispatch phase loads lessons first (plan | build | review | '').
 */
export const DEFAULT_JOBS = [
  { id: 'JOB-INTAKE', name: 'Intake & Triage', domain: 'All', lane: 'Fast Lane', agent: 'AGT-FAST-TRIAGE', skill: 'If the project is regulated (project_regulated=true) run the boundary PHI screen once; otherwise skip it. Extract Domain, Work Type, Card Goal and Tags. Never create ungrounded cards.', tools: ['TOOL-01', 'TOOL-02', 'TOOL-04', 'TOOL-07', 'TOOL-09'], slice: 'Layer 2 only: Project Memory Index TOC summaries to classify Domain & Initiative.', isolated: true, lessons: '', maxContextPct: 0.15, onFirstFailure: 'Retry with fallback model', onSecondFailure: 'Halt and ask the user (missing info / regulated PHI)', enabled: true },
  { id: 'JOB-PLAN', name: 'Quick Path Plan & Pre-Flight', domain: 'All', lane: 'Fast Lane', agent: 'AGT-CODEX-BUILDER', skill: 'Load lessons first. Draft the work item and Acceptance Criteria directly from the real code; run the deterministic pre-flight checks and the SHA-256 lock.', tools: ['TOOL-01', 'TOOL-02', 'TOOL-03', 'TOOL-04', 'TOOL-09'], slice: 'Layer 1 + Layer 2: AGENTS.md + Initiative TOC; pull specific PRD sections via Context Index Ref.', isolated: true, lessons: 'plan', maxContextPct: 0.25, onFirstFailure: 'Retry with fallback model', onSecondFailure: 'Escalate to JOB-DELIVERY-MGR', enabled: true },
  { id: 'JOB-CODE-API', name: 'Test-First Backend / API Builder', domain: 'Software', lane: 'Slow Lane', agent: 'AGT-CODEX-BUILDER', skill: 'Verify card_id and the write-set lock. Write the failing acceptance test first, implement in the isolated worktree, run the local DoD.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-05', 'TOOL-06', 'TOOL-09'], slice: "Layer 1 + Layer 3: AGENTS.md + lessons + ONLY the card's Context Index Ref (#§) section.", isolated: true, lessons: 'build', maxContextPct: 0.5, onFirstFailure: 'Switch to fallback model and retry', onSecondFailure: 'Escalate to JOB-DELIVERY-MGR (brief / split)', enabled: true },
  { id: 'JOB-CODE-UI', name: 'Test-First Frontend / UI Builder', domain: 'Software', lane: 'Slow Lane', agent: 'AGT-CODEX-BUILDER', skill: 'Verify card_id and the write-set lock. Build UI components matching the design tokens; run unit/a11y checks and the local DoD.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-05', 'TOOL-06', 'TOOL-09'], slice: 'Layer 1 + Layer 3: AGENTS.md + ONLY the frontend spec section and design-token pointers.', isolated: true, lessons: 'build', maxContextPct: 0.45, onFirstFailure: 'Switch to fallback model and retry', onSecondFailure: 'Escalate to JOB-DELIVERY-MGR (brief / split)', enabled: true },
  { id: 'JOB-MKTG-WRITE', name: 'Marketing Copy & Campaign Writer', domain: 'Marketing', lane: 'Slow Lane', agent: 'AGT-MKTG-BUILDER', skill: 'Verify card_id and Domain=Marketing. Draft blog/email copy matching the BrandGuide rubric and word limits; output a CSV/Markdown artifact.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-08', 'TOOL-09'], slice: "Layer 1 + Layer 3: BrandGuide invariants + ONLY the wave's brief / research slice.", isolated: true, lessons: 'build', maxContextPct: 0.45, onFirstFailure: 'Switch to fallback model and retry', onSecondFailure: 'Escalate to JOB-DELIVERY-MGR (brief / split)', enabled: true },
  { id: 'JOB-CODE-REVIEW', name: 'Cross-Family Read-Only Reviewer', domain: 'Software', lane: 'Slow Lane', agent: 'AGT-GROK-REVIEW', skill: 'FRESH CONTEXT (memory disabled). Audit the PR diff and evidence_ref against the Acceptance Criteria and DoD; bind the verdict to the exact head_commit_sha.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-05', 'TOOL-06', 'TOOL-09'], slice: "Zero builder history: lessons + ONLY the card's Acceptance Criteria, DoD checklist, PR diff and spec slice.", isolated: true, lessons: 'review', maxContextPct: 0.5, onFirstFailure: 'Post /revise (1st failure) to the builder', onSecondFailure: 'Flip to JOB-DELIVERY-MGR', enabled: true },
  { id: 'JOB-SEC-HIPAA', name: 'Full-Lane Security / HIPAA Specialist', domain: 'Software', lane: 'Slow Lane', agent: 'AGT-SEC-HIPAA', skill: 'Conditional, Full lane only (DB / auth / PHI changes). Run security review bound to the commit SHA.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-05', 'TOOL-09'], slice: 'Zero builder history: ONLY the DB/auth/PHI diff, security checklists and compliance rules.', isolated: true, lessons: 'review', maxContextPct: 0.45, onFirstFailure: 'Post /revise (security finding)', onSecondFailure: 'Escalate to a human (security)', enabled: true },
  { id: 'JOB-MKTG-REVIEW', name: 'Marketing Brand & QA Validator', domain: 'Marketing', lane: 'Fast Lane', agent: 'AGT-CLAUDE-REVIEW', skill: 'FRESH CONTEXT ONLY. Run deterministic word-count, CSV schema, HTTP 200 link and UTM checks plus the brand-voice rubric.', tools: ['TOOL-02', 'TOOL-03', 'TOOL-08', 'TOOL-09'], slice: "Zero writer history: ONLY the brand voice rubric, UTM taxonomy and the card's Acceptance Criteria.", isolated: true, lessons: 'review', maxContextPct: 0.3, onFirstFailure: 'Post /revise to JOB-MKTG-WRITE', onSecondFailure: 'Flip to JOB-DELIVERY-MGR', enabled: true },
  { id: 'JOB-ACCEPTANCE', name: 'Separate Acceptance & TEST E2E Gate', domain: 'Software', lane: 'Slow Lane', agent: 'AGT-CODEX-BUILDER', skill: 'Separate session tests the deliverable against the work item and runs local E2E plus the evidence hash. Propose new lessons after a pass.', tools: ['TOOL-02', 'TOOL-05', 'TOOL-06', 'TOOL-09', 'TOOL-10'], slice: "Minimal verification context: ONLY the work item's Acceptance Criteria, the E2E suite and the PR diff.", isolated: true, lessons: '', maxContextPct: 0.35, onFirstFailure: 'Switch to fallback model and retry', onSecondFailure: 'Escalate to JOB-DELIVERY-MGR', enabled: true },
  { id: JOB_DELIVERY_MGR, name: 'Agentic Delivery Manager (2nd-Fail Triage)', domain: 'All', lane: 'Slow Lane', agent: 'AGT-DELIVERY-MGR', skill: 'Triggered on the 2nd failure. Inspect both failure logs and the brief, clarify ambiguous Acceptance Criteria or split the card, then re-queue. Escalate to a human ONLY when a business decision or credential is missing.', tools: ['TOOL-01', 'TOOL-02', 'TOOL-03', 'TOOL-04', 'TOOL-09'], slice: 'Layer 2 + failure logs: Project Memory TOC + the last 2 run ids + blocker notes.', isolated: true, lessons: '', maxContextPct: 0.4, onFirstFailure: 'Rewrite brief and re-queue to Ready', onSecondFailure: 'Set Needs-You ONLY if a decision or credential is missing', enabled: true },
  { id: 'JOB-DEPLOY', name: 'TEST Deploy & Production Release', domain: 'All', lane: 'Fast Lane', agent: 'AGT-FAST-TRIAGE', skill: 'When HEAD_READY: deploy the verified SHA to TEST. After the human looks at TEST, the production release is a manual human step.', tools: ['TOOL-02', 'TOOL-06', 'TOOL-09', 'TOOL-10'], slice: "Minimal runtime context: the card's Evidence Ref, commit SHA, Release ID and downstream dependencies.", isolated: true, lessons: '', maxContextPct: 0.15, onFirstFailure: 'Rollback and set Blocked', onSecondFailure: 'Page the human on-call (incident)', enabled: true },
]

/** Jobs whose runs are reviews / QA: memory MUST be disabled and builder history MUST be absent. */
export const REVIEW_JOB_IDS = ['JOB-CODE-REVIEW', 'JOB-SEC-HIPAA', 'JOB-MKTG-REVIEW', 'JOB-ACCEPTANCE']

export function isReviewJob(job) {
  const id = typeof job === 'string' ? job : String(job?.id ?? '')
  return REVIEW_JOB_IDS.includes(id) || id.includes('REVIEW')
}

/* ── Sanitizers (used for config.v8.jobs / agents / tools) ───────────────── */

const ID_RE = /^[A-Z][A-Z0-9-]{2,40}$/

function clampPct(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0.05, Math.min(MAX_CONTEXT_PCT, n))
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max)
}

export function sanitizeTools(input) {
  const source = Array.isArray(input) && input.length > 0 ? input : DEFAULT_TOOLS
  const out = []
  const seen = new Set()
  for (const raw of source.slice(0, 60)) {
    const id = text(raw?.id, 40).toUpperCase()
    if (!ID_RE.test(id) || seen.has(id)) continue
    seen.add(id)
    const fallback = DEFAULT_TOOLS.find(entry => entry.id === id)
    out.push({
      id,
      key: text(raw?.key ?? fallback?.key, 80) || id.toLowerCase(),
      category: text(raw?.category ?? fallback?.category, 80),
      transport: text(raw?.transport ?? fallback?.transport, 200),
      description: text(raw?.description ?? fallback?.description, 600),
      gate: text(raw?.gate ?? fallback?.gate, 60),
      // TOOL-11 (raw admin HTTP) can only be enabled by an explicit `enabled: true`; the default stays off.
      enabled: id === 'TOOL-11' ? raw?.enabled === true : raw?.enabled !== false,
    })
  }
  return out
}

export function modelFamily(model) {
  const value = String(model ?? '').toLowerCase()
  if (/claude|anthropic/.test(value)) return 'anthropic'
  if (/grok|x-ai|xai/.test(value)) return 'xai'
  if (/gpt|codex|openai|(^|\/)o[134]-/.test(value)) return 'openai'
  if (/gemini|google/.test(value)) return 'google'
  if (/deepseek/.test(value)) return 'deepseek'
  return value.split('/')[0] || 'unknown'
}

/** A provider receipt that reviewer memory is disabled AT THE PROVIDER: { provider_enforced: true, evidence_ref, checked_at }. Anything less is null (= unverified). */
export function sanitizeMemoryProof(raw) {
  if (raw === null || typeof raw !== 'object' || raw.provider_enforced !== true) return null
  const evidenceRef = text(raw.evidence_ref, 300)
  const checkedAt = Number(raw.checked_at)
  if (evidenceRef === '' || !Number.isFinite(checkedAt) || checkedAt <= 0) return null
  return { provider_enforced: true, evidence_ref: evidenceRef, checked_at: Math.round(checkedAt) }
}

export function sanitizeAgentProfiles(input) {
  const source = Array.isArray(input) && input.length > 0 ? input : DEFAULT_AGENT_PROFILES
  const out = []
  const seen = new Set()
  for (const raw of source.slice(0, 40)) {
    const id = text(raw?.id, 40).toUpperCase()
    if (!ID_RE.test(id) || seen.has(id)) continue
    seen.add(id)
    const fallback = DEFAULT_AGENT_PROFILES.find(entry => entry.id === id)
    const role = ['builder', 'reviewer', 'manager'].includes(raw?.role) ? raw.role : (fallback?.role ?? 'builder')
    // Reviewers / QA are ALWAYS stateless. No setting can turn their memory back on.
    const memoryEnabled = role === 'reviewer' ? false : raw?.memory?.enabled === true
    const primary = text(raw?.primary ?? fallback?.primary, 120)
    out.push({
      id,
      persona: text(raw?.persona ?? fallback?.persona, 160),
      domain: text(raw?.domain ?? fallback?.domain ?? 'All', 40) || 'All',
      jobs: (Array.isArray(raw?.jobs) ? raw.jobs : (fallback?.jobs ?? [])).map(job => text(job, 40).toUpperCase()).filter(Boolean).slice(0, 20),
      gateway: text(raw?.gateway ?? fallback?.gateway ?? 'openrouter', 40) || 'openrouter',
      primary,
      fallback: text(raw?.fallback ?? fallback?.fallback, 120),
      family: text(raw?.family ?? fallback?.family, 40) || modelFamily(primary),
      temperature: Number.isFinite(Number(raw?.temperature)) ? Math.max(0, Math.min(2, Number(raw.temperature))) : 0,
      // `enabled` is a declaration (reviewers are always declared stateless). Only `proof` - a receipt that the PROVIDER enforces it - lets a real
      // review run: see evidence-gates.reviewerMemoryStatus. No receipt = the execution path is UNVERIFIED and fails closed.
      memory: { enabled: memoryEnabled, proof: sanitizeMemoryProof(raw?.memory?.proof) },
      maxContextPct: clampPct(raw?.maxContextPct, fallback?.maxContextPct ?? MAX_CONTEXT_PCT),
      // Agents never write the board directly. The flag exists only so the contract is explicit and testable.
      directBoardWrite: false,
      role,
      enabled: raw?.enabled !== false,
    })
  }
  return out
}

export function sanitizeJobs(input, tools = DEFAULT_TOOLS, agents = DEFAULT_AGENT_PROFILES) {
  const source = Array.isArray(input) && input.length > 0 ? input : DEFAULT_JOBS
  const toolIds = new Set(tools.map(entry => entry.id))
  const agentIds = new Set(agents.map(entry => entry.id))
  const out = []
  const seen = new Set()
  for (const raw of source.slice(0, 60)) {
    const id = text(raw?.id, 40).toUpperCase()
    if (!ID_RE.test(id) || seen.has(id)) continue
    seen.add(id)
    const fallback = DEFAULT_JOBS.find(entry => entry.id === id)
    // 3–5 mounted tools, all known. Over-long lists are cut (never silently padded); too-short lists fall back.
    let toolList = (Array.isArray(raw?.tools) ? raw.tools : (fallback?.tools ?? [])).map(tool => text(tool, 40).toUpperCase()).filter(tool => toolIds.has(tool))
    toolList = [...new Set(toolList)].slice(0, JOB_TOOL_MAX)
    if (toolList.length < JOB_TOOL_MIN) toolList = (fallback?.tools ?? toolList).filter(tool => toolIds.has(tool)).slice(0, JOB_TOOL_MAX)
    const review = isReviewJob(id)
    const agent = text(raw?.agent ?? fallback?.agent, 40).toUpperCase()
    out.push({
      id,
      name: text(raw?.name ?? fallback?.name, 120) || id,
      domain: text(raw?.domain ?? fallback?.domain ?? 'All', 40) || 'All',
      lane: normalizeLane(raw?.lane ?? fallback?.lane),
      agent: agentIds.has(agent) ? agent : (fallback?.agent ?? ''),
      skill: text(raw?.skill ?? fallback?.skill, 1500),
      tools: toolList,
      slice: text(raw?.slice ?? fallback?.slice, 400),
      // Review / QA jobs are always isolated; builders may opt out, default isolated.
      isolated: review ? true : raw?.isolated !== false,
      lessons: ['plan', 'build', 'review', ''].includes(raw?.lessons) ? raw.lessons : (fallback?.lessons ?? ''),
      maxContextPct: clampPct(raw?.maxContextPct, fallback?.maxContextPct ?? MAX_CONTEXT_PCT),
      onFirstFailure: text(raw?.onFirstFailure ?? fallback?.onFirstFailure, 200),
      onSecondFailure: text(raw?.onSecondFailure ?? fallback?.onSecondFailure, 200),
      enabled: raw?.enabled !== false,
    })
  }
  return out
}

/** Defaults for config.v8. Every field is overridable; sanitizeV8Config clamps them. */
export function defaultV8Config() {
  return {
    /** Agents emit events; only the control plane writes board state. Turning this off is an admin decision. */
    enforceEvents: true,
    /** Cards used to complete themselves when the exit gate was green. In v8 production release is a human step. */
    autoAccept: false,
    /** Conditional security / HIPAA review of Slow Lane cards that touch PHI, security or database migrations (see securityReason). */
    securityReview: true,
    retryCap: RETRY_CAP,
    memory: { timeoutMs: 3000, requiredSafetyFiles: [], lessonsFiles: ['.agile-v/lessons.md', 'docs/LESSONS.md'] },
    tools: sanitizeTools(),
    agents: sanitizeAgentProfiles(),
    jobs: sanitizeJobs(),
  }
}

/**
 * Normalise config.v8 from untrusted input. Registry sections that are missing take their defaults;
 * cross-references are re-validated (Job → Agent → Tool).
 */
export function sanitizeV8Config(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const defaults = defaultV8Config()
  const tools = sanitizeTools(input.tools)
  const agents = sanitizeAgentProfiles(input.agents)
  const jobs = sanitizeJobs(input.jobs, tools, agents)
  const memory = input.memory !== null && typeof input.memory === 'object' ? input.memory : {}
  const timeout = Number(memory.timeoutMs)
  return {
    // The event gateway and the agent guard are not optional: there is no setting that turns them off.
    enforceEvents: true,
    // Automatic System acceptance is disabled for this demonstration and cannot be re-enabled by configuration (execution-policy.AUTO_ACCEPT_ENABLED).
    autoAccept: false,
    securityReview: input.securityReview !== false,
    // The cap can be tightened but never loosened past the contract's 3.
    retryCap: Number.isInteger(Number(input.retryCap)) && Number(input.retryCap) >= 1 ? Math.min(RETRY_CAP, Number(input.retryCap)) : defaults.retryCap,
    memory: {
      timeoutMs: Number.isFinite(timeout) ? Math.max(200, Math.min(30_000, Math.round(timeout))) : defaults.memory.timeoutMs,
      requiredSafetyFiles: (Array.isArray(memory.requiredSafetyFiles) ? memory.requiredSafetyFiles : []).map(file => text(file, 300)).filter(Boolean).slice(0, 20),
      lessonsFiles: (Array.isArray(memory.lessonsFiles) ? memory.lessonsFiles : defaults.memory.lessonsFiles).map(file => text(file, 300)).filter(Boolean).slice(0, 20),
    },
    tools,
    agents,
    jobs,
  }
}

/** Structural audit of a registry; returns a list of human-readable violations (empty = contract holds). */
export function auditRegistry(v8) {
  const problems = []
  const tools = new Map((v8?.tools ?? []).map(entry => [entry.id, entry]))
  const agents = new Map((v8?.agents ?? []).map(entry => [entry.id, entry]))
  for (const job of v8?.jobs ?? []) {
    if (job.tools.length < JOB_TOOL_MIN || job.tools.length > JOB_TOOL_MAX) problems.push(`${job.id}: mounts ${job.tools.length} tools (must be ${JOB_TOOL_MIN}-${JOB_TOOL_MAX})`)
    if (job.maxContextPct > MAX_CONTEXT_PCT) problems.push(`${job.id}: max_context_pct ${job.maxContextPct} > ${MAX_CONTEXT_PCT}`)
    if (!agents.has(job.agent)) problems.push(`${job.id}: unknown agent ${job.agent}`)
    if (isReviewJob(job) && job.isolated !== true) problems.push(`${job.id}: review/QA job must be isolated`)
    for (const tool of job.tools) {
      if (!tools.has(tool)) problems.push(`${job.id}: unknown tool ${tool}`)
      else if (tools.get(tool).enabled === false) problems.push(`${job.id}: mounts disabled tool ${tool}`)
    }
  }
  for (const agent of v8?.agents ?? []) {
    if (agent.directBoardWrite !== false) problems.push(`${agent.id}: agents must not write the board directly`)
    if (agent.role === 'reviewer' && agent.memory?.enabled !== false) problems.push(`${agent.id}: reviewer must have memory.enabled=false`)
  }
  return problems
}
