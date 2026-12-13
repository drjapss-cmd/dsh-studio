/* Settings → Jobs & Agents: the v8 registry (Agent / Model profiles, Jobs, Tools) and the control-plane switches.
 *
 * The registry is read from state.config.v8 and written through POST /v8/registry/save, which replaces whole
 * lists (agents / jobs), so every save sends the full edited list. Server-side sanitising is authoritative; the
 * checks here only stop obviously wrong input before it is sent (tool count, context cap, review isolation).
 */

import { client } from '../context.js'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { Disclosure } from '../disclosure.js'

const PANE = 'flex min-w-0 flex-col gap-3'
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const DESC = 'text-caption-1-regular text-text-tertiary'
const C1 = 'flex min-w-0 flex-col gap-1'
const FIELD = C1
const LABEL = 'text-caption-1-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const OK = 'text-caption-1-regular text-state-success-text'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const TABLE_WRAP = 'min-w-0 overflow-x-auto'
const TABLE = 'w-full min-w-[720px] border-collapse text-left text-caption-1-regular'
const TH = 'whitespace-nowrap border-b border-separator-border px-2 py-2 text-caption-1-medium text-text-tertiary'
const TD = 'border-b border-separator-border px-2 py-2 align-top text-text-primary'
const MONO = 'font-mono text-caption-1-regular'
const ROW_CARD = 'rounded-lg border border-separator-border bg-background-primary-default px-3 py-2'
const DETAILS_GRID = 'grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2'
const SUMMARY_TITLE = 'text-body-2-medium text-text-primary'

export const JOB_TOOL_MIN = 3
export const JOB_TOOL_MAX = 5
export const MAX_CONTEXT_PCT = 50
/* Review / QA jobs are always isolated (zero builder history). Mirrors REVIEW_JOB_IDS in src/host/v8-contract.js. */
export const REVIEW_JOB_IDS = ['JOB-CODE-REVIEW', 'JOB-SEC-HIPAA', 'JOB-MKTG-REVIEW', 'JOB-ACCEPTANCE']
export const MEMORY_RULE = 'If memory is slow or unavailable, the job continues without it and clearly records that. Only stop when a required safety rule could not be loaded.'

const errorText = cause => (cause instanceof Error ? cause.message : String(cause))
const pctOf = fraction => Math.round((Number(fraction) || 0) * 100)
const isReviewJob = (job, agents) => REVIEW_JOB_IDS.includes(job.id) || (agents.find(agent => agent.id === job.agent)?.role === 'reviewer')
const toolDisabled = tool => tool.enabled === false || /^disabled/i.test(String(tool.gate ?? ''))

/** Client-side validation of one job draft. Returns an error string or ''. */
export function validateJobDraft(job, agents) {
  const tools = Array.isArray(job.tools) ? job.tools : []
  if (String(job.id ?? '').trim() === '') return 'A job needs an id (for example JOB-MY-TASK)'
  if (tools.length < JOB_TOOL_MIN || tools.length > JOB_TOOL_MAX) return `A job needs ${JOB_TOOL_MIN}–${JOB_TOOL_MAX} tools (it has ${tools.length})`
  const pct = Number(job.maxContextPct)
  if (!Number.isFinite(pct) || pct <= 0 || pct > MAX_CONTEXT_PCT) return `Max context must be between 1 and ${MAX_CONTEXT_PCT}%`
  if (isReviewJob(job, agents) && job.isolated !== true) return 'Review and QA jobs are always isolated'
  return ''
}

function fieldOf(h, label, control, hint) {
  return h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    control,
    hint === undefined || hint === null ? null : h('div', { className: HINT }, hint),
  )
}

export function V8RegistryPanel({ state, config, onChanged, onOpenSection }) {
  const { h, api, toast, TextField, TextAreaField, ChipField, CheckField, SelectField, SwitchToggle, SideDrawer, React } = client()
  const v8 = config.v8 ?? {}
  const agents = v8.agents ?? []
  const jobs = v8.jobs ?? []
  const tools = v8.tools ?? []
  const designOn = state?.gates?.design?.enabled === true

  const [agentDraft, setAgentDraft] = React.useState(null)
  const [jobDraft, setJobDraft] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [problems, setProblems] = React.useState([])
  const [cp, setCp] = React.useState(() => ({
    enforceEvents: v8.enforceEvents !== false,
    autoAccept: v8.autoAccept === true,
    retryCap: String(v8.retryCap ?? 3),
    routing: v8.routing === 'experts' ? 'experts' : 'profiles',
    timeoutMs: String(v8.memory?.timeoutMs ?? 3000),
    safetyFiles: (v8.memory?.requiredSafetyFiles ?? []).join('\n'),
  }))

  const save = async (patch, done) => {
    setBusy(true); setError(null); setNote(null)
    try {
      const out = await api('/v8/registry/save', patch)
      setProblems(Array.isArray(out.problems) ? out.problems : [])
      setNote(done ?? 'Saved'); toast(done ?? 'Saved')
      await onChanged()
      return true
    } catch (cause) { setError(errorText(cause)); return false } finally { setBusy(false) }
  }

  /* ── agents ── */
  const setAgent = (key, value) => setAgentDraft({ ...agentDraft, [key]: value })
  const saveAgent = async () => {
    if (String(agentDraft.primary ?? '').trim() === '') { setError('The PRIMARY model is required'); return }
    const temperature = Number(agentDraft.temperature)
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) { setError('Temperature must be between 0 and 2'); return }
    const next = agents.map(agent => (agent.id === agentDraft.id
      ? { ...agent, gateway: agentDraft.gateway.trim(), primary: agentDraft.primary.trim(), fallback: agentDraft.fallback.trim(), temperature, enabled: agentDraft.enabled !== false }
      : agent))
    if (await save({ agents: next }, `Saved ${agentDraft.id}`)) setAgentDraft(null)
  }
  const toggleAgent = agent => save({ agents: agents.map(item => (item.id === agent.id ? { ...item, enabled: item.enabled === false } : item)) }, `${agent.enabled === false ? 'Enabled' : 'Disabled'} ${agent.id}`)

  /* ── jobs ── */
  const setJob = (key, value) => setJobDraft({ ...jobDraft, [key]: value })
  const editJob = job => setJobDraft({ ...job, tools: [...(job.tools ?? [])], maxContextPct: String(pctOf(job.maxContextPct)) })
  const jobReview = jobDraft === null ? false : isReviewJob(jobDraft, agents)
  const toggleTool = id => setJob('tools', jobDraft.tools.includes(id) ? jobDraft.tools.filter(item => item !== id) : [...jobDraft.tools, id])
  const saveJob = async () => {
    const candidate = { ...jobDraft, isolated: jobReview ? true : jobDraft.isolated !== false, maxContextPct: Number(jobDraft.maxContextPct) }
    const problem = validateJobDraft(candidate, agents)
    if (problem !== '') { setError(problem); return }
    const stored = { ...candidate, maxContextPct: candidate.maxContextPct / 100 }
    const next = jobs.map(job => (job.id === stored.id ? { ...job, ...stored } : job))
    if (await save({ jobs: next }, `Saved ${stored.id}`)) setJobDraft(null)
  }
  const toggleJob = job => save({ jobs: jobs.map(item => (item.id === job.id ? { ...item, enabled: item.enabled === false } : item)) }, `${job.enabled === false ? 'Enabled' : 'Disabled'} ${job.id}`)

  /* ── control plane ── */
  const saveControl = () => {
    const retryCap = Math.trunc(Number(cp.retryCap))
    if (!Number.isFinite(retryCap) || retryCap < 1 || retryCap > 3) { setError('Retry cap must be 1, 2 or 3'); return Promise.resolve(false) }
    const timeoutMs = Math.trunc(Number(cp.timeoutMs))
    if (!Number.isFinite(timeoutMs) || timeoutMs < 200 || timeoutMs > 30000) { setError('Memory timeout must be between 200 and 30000 ms'); return Promise.resolve(false) }
    return save({
      enforceEvents: cp.enforceEvents, autoAccept: cp.autoAccept, retryCap, routing: cp.routing,
      memory: { ...(v8.memory ?? {}), timeoutMs, requiredSafetyFiles: cp.safetyFiles.split('\n').map(line => line.trim()).filter(Boolean) },
    }, 'Saved the control plane settings')
  }

  const agentName = id => agents.find(agent => agent.id === id)?.persona ?? id
  /* label + value pair for the expanded bodies */
  const detail = (label, node, attrs = {}) => h('div', { className: C1, ...attrs }, h('div', { className: LABEL }, label), h('div', { className: 'min-w-0 break-words text-body-2-regular text-text-primary' }, node))
  const toolChips = ids => h('div', { className: 'flex flex-wrap gap-1' }, (ids ?? []).map(id => h(ChipField, { variant: 'gray', key: id, title: tools.find(tool => tool.id === id)?.key ?? id }, id.replace('TOOL-', 'T'))))
  const disabledChip = enabled => (enabled ? null : h(ChipField, { variant: 'gray' }, 'Disabled'))

  const agentRows = agents.map(agent => {
    const reviewer = agent.role === 'reviewer'
    return h(Disclosure, {
      key: agent.id, id: `v8-agent:${agent.id}`, className: ROW_CARD, 'data-agent-row': agent.id,
      summary: [
        h('code', { key: 'id', className: MONO }, agent.id),
        h('span', { key: 'persona', className: SUMMARY_TITLE }, agent.persona),
        h(ChipField, { key: 'role', variant: 'gray' }, agent.role),
        h('span', { key: 'gw', className: HINT }, agent.gateway || 'no gateway'),
        disabledChip(agent.enabled !== false),
      ],
      actions: [
        h(SwitchToggle, { key: 'enabled', checked: agent.enabled !== false, 'aria-label': `Enable ${agent.id}`, disabled: busy, onChange: () => void toggleAgent(agent) }),
        h(Button, { key: 'edit', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => { setError(null); setAgentDraft({ ...agent, gateway: agent.gateway ?? '', fallback: agent.fallback ?? '', temperature: String(agent.temperature ?? 0) }) } }, 'Edit'),
      ],
    },
      h('div', { className: DETAILS_GRID },
        detail('Primary model', h('code', { className: MONO }, agent.primary)),
        detail('Fallback model', h('code', { className: MONO }, agent.fallback || '—')),
        detail('Temperature', String(agent.temperature ?? 0)),
        detail('Max context', `${pctOf(agent.maxContextPct)}%`),
        h('div', { className: C1, 'data-memory-enabled': agent.memory?.enabled === true ? 'true' : 'false' },
          h('div', { className: LABEL }, 'memory.enabled'),
          reviewer ? h(ChipField, { variant: 'gray', title: 'Reviewers are always stateless: zero builder history' }, 'false (locked)') : h('div', { className: 'text-body-2-regular text-text-primary' }, agent.memory?.enabled === true ? 'true' : 'false')),
        detail('Jobs it may mount', (agent.jobs ?? []).length === 0 ? '—' : (agent.jobs ?? []).join(', ')),
      ))
  })

  const jobRows = jobs.map(job => {
    const agent = agents.find(item => item.id === job.agent)
    const reviewJob = isReviewJob(job, agents)
    return h(Disclosure, {
      key: job.id, id: `v8-job:${job.id}`, className: ROW_CARD, 'data-job-row': job.id,
      summary: [
        h('code', { key: 'id', className: MONO }, job.id),
        h('span', { key: 'name', className: SUMMARY_TITLE }, job.name),
        h(ChipField, { key: 'lane', variant: job.lane === 'Slow Lane' ? 'purple' : 'cyan' }, job.lane),
        h('code', { key: 'agent', className: MONO, title: agentName(job.agent) }, job.agent),
        disabledChip(job.enabled !== false),
      ],
      actions: [
        h(SwitchToggle, { key: 'enabled', checked: job.enabled !== false, 'aria-label': `Enable ${job.id}`, disabled: busy, onChange: () => void toggleJob(job) }),
        h(Button, { key: 'edit', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => { setError(null); editJob(job) } }, 'Edit'),
      ],
    },
      h('div', { className: 'flex min-w-0 flex-col gap-3' },
        detail('Skill instructions', job.skill || '—'),
        h('div', { className: DETAILS_GRID },
          detail(`Mounted tools (${(job.tools ?? []).length}; ${JOB_TOOL_MIN}–${JOB_TOOL_MAX} required)`, toolChips(job.tools)),
          detail('Context slice', job.slice || '—', { title: job.slice }),
          detail('Max context', `${pctOf(job.maxContextPct)}%`),
          h('div', { className: C1 },
            h('div', { className: LABEL }, 'Isolated'),
            reviewJob ? h(ChipField, { variant: 'gray', title: 'Review / QA jobs are always isolated' }, 'isolated (locked)') : h('div', { className: 'text-body-2-regular text-text-primary' }, job.isolated === false ? 'no' : 'yes')),
          detail('Memory policy', `${agent?.memory?.enabled === true ? 'memory on' : 'memory off'}${job.lessons ? ` · loads lessons at the ${job.lessons} phase` : ''}`),
          detail('1st failure', job.onFirstFailure || '—'),
          detail('2nd failure', job.onSecondFailure || '—'),
          detail('Primary model', h('code', { className: MONO }, agent?.primary ?? '—')),
          detail('Fallback model', h('code', { className: MONO }, agent?.fallback || '—')),
          detail('Temperature', agent === undefined ? '—' : String(agent.temperature ?? 0)),
        )))
  })

  const sectionHead = (title, desc) => h('div', { className: C1 }, h('div', { className: SECTION_TITLE }, title), desc === undefined ? null : h('div', { className: DESC }, desc))

  return h('div', { className: PANE, 'data-panel': 'v8-registry' },
    note !== null ? h('div', { className: OK, role: 'status' }, note) : null,
    error !== null && agentDraft === null && jobDraft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    problems.length > 0
      ? h('div', { className: 'rounded-lg bg-status-yellow-background px-3 py-2 text-caption-1-regular text-status-yellow-text', 'data-registry-problems': '' },
        h('div', { className: 'font-medium' }, 'The registry has problems:'), problems.map(problem => h('div', { key: problem }, problem)))
      : null,

    h('div', { className: SECTION, 'data-section': 'agents' },
      h('div', { className: C1 }, h('div', { className: SECTION_TITLE }, 'Agent / Model profiles'),
        h('div', { className: DESC }, 'Each job runs under one profile: a PRIMARY model, a FALLBACK model used on the first failure, and a gateway. Reviewers are always stateless (memory off) and use a different model family from the builder.')),
      agents.length === 0 ? h(EmptyState, { title: 'No agent profiles.' }) : h('div', { className: 'flex min-w-0 flex-col gap-2' }, agentRows),
    ),

    h('div', { className: SECTION, 'data-section': 'jobs' },
      h('div', { className: C1 }, h('div', { className: SECTION_TITLE }, 'Jobs'),
        h('div', { className: DESC }, `Each job gets ${JOB_TOOL_MIN}–${JOB_TOOL_MAX} tools and only the context slice it needs (at most ${MAX_CONTEXT_PCT}% of the model window). A first failure retries per the 1st-failure action; the second failure goes to the 2nd-failure action.`)),
      jobs.length === 0 ? h(EmptyState, { title: 'No jobs.' }) : h('div', { className: 'flex min-w-0 flex-col gap-2' }, jobRows),
    ),

    h('div', { className: SECTION, 'data-section': 'tools' }, h(Disclosure, {
      id: 'v8-tools', defaultOpen: false,
      summary: sectionHead('Tools', `${tools.length} read-only ${tools.length === 1 ? 'tool' : 'tools'}. Tools marked "Disabled by default" need explicit human enablement and tightly scoped credentials.`),
    },
      tools.length === 0 ? h(EmptyState, { title: 'No tools.' }) : h('div', { className: TABLE_WRAP },
        h('table', { className: TABLE },
          h('thead', null, h('tr', null, ['ID', 'Key', 'Category', 'Transport', 'Gate', ''].map(label => h('th', { className: TH, key: label || 'x' }, label)))),
          h('tbody', null, tools.map(tool => h('tr', { key: tool.id, 'data-tool-row': tool.id },
            h('td', { className: TD }, h('code', { className: MONO }, tool.id)),
            h('td', { className: TD, title: tool.description }, h('code', { className: MONO }, tool.key)),
            h('td', { className: TD }, tool.category),
            h('td', { className: TD }, tool.transport),
            h('td', { className: TD }, tool.gate),
            h('td', { className: TD }, toolDisabled(tool) ? h(ChipField, { variant: 'rose', 'data-tool-disabled': '' }, 'Disabled by default') : null),
          ))))),
    )),

    h('div', { className: SECTION, 'data-section': 'control-plane' }, h(Disclosure, {
      id: 'v8-control-plane', defaultOpen: true,
      summary: sectionHead('Control plane', 'Switches for how agents and the board interact.'),
    },
      h(SwitchToggle, { checked: cp.enforceEvents, label: 'Enforce events: agents emit events, only the control plane writes the board', onChange: e => setCp({ ...cp, enforceEvents: e.target.checked }) }),
      h('div', { className: HINT }, 'On (default): an agent cannot move a card or edit its status directly; it emits a structured event and the control plane validates it and applies the change.'),
      h(SwitchToggle, { checked: cp.autoAccept, label: 'Auto-accept (off by default)', onChange: e => setCp({ ...cp, autoAccept: e.target.checked }) }),
      h('div', { className: HINT }, 'Off (default): a human approves every card at the Human Gate (Waiting for Human). Turn on only for low-risk work you are happy to see accepted without a person.'),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-3' },
        h('div', { className: FIELD, style: { flex: '0 0 150px' } },
          h('div', { className: LABEL }, 'Retry cap (1–3)'),
          h(SelectField, { size: 'md', value: cp.retryCap, 'aria-label': 'Retry cap', onChange: e => setCp({ ...cp, retryCap: e.target.value }) },
            ['1', '2', '3'].map(value => h('option', { key: value, value }, value)))),
        h('div', { className: FIELD, style: { flex: '0 0 220px' } },
          h('div', { className: LABEL }, 'Routing'),
          h(SelectField, { size: 'md', value: cp.routing, 'aria-label': 'Routing', onChange: e => setCp({ ...cp, routing: e.target.value }) },
            h('option', { value: 'profiles' }, 'profiles (Jobs + Agent profiles)'),
            h('option', { value: 'experts' }, 'experts (legacy Experts)'))),
        h('div', { className: FIELD, style: { flex: '0 0 170px' } },
          h('div', { className: LABEL }, 'Memory timeout (ms)'),
          h(TextField, { inputMode: 'numeric', value: cp.timeoutMs, 'aria-label': 'Memory timeout in milliseconds', onChange: e => setCp({ ...cp, timeoutMs: e.target.value }) })),
      ),
      fieldOf(h, 'Required safety files (one path per line)',
        h(TextAreaField, { rows: 3, value: cp.safetyFiles, placeholder: 'docs/SAFETY.md', 'aria-label': 'Required safety files', onChange: e => setCp({ ...cp, safetyFiles: e.target.value }) }),
        'Files that hold safety rules a job must load before it runs.'),
      h('div', { className: 'rounded-lg border border-separator-border bg-background-secondary-default p-3 text-caption-1-regular text-text-secondary', 'data-memory-rule': '' }, MEMORY_RULE),
      h('div', { className: ROW, 'data-design-gate': designOn ? 'on' : 'off' },
        h('span', { className: LABEL }, 'Design Gate'),
        h(ChipField, { variant: 'gray' }, designOn ? 'ON' : 'OFF (default)'),
        h('span', { className: HINT }, 'Read-only here; it is switched under Column Owners. The Human Gate before Done is always on.'),
        typeof onOpenSection === 'function' ? h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenSection('columns'), 'data-open-columns': '' }, 'Open Column Owners') : null),
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveControl(), 'data-control-save': '' }, busy ? 'Saving…' : 'Save control plane'),
      ),
    )),

    agentDraft === null ? null : h(SideDrawer, {
      title: `Edit agent profile: ${agentDraft.id}`,
      hint: agentDraft.persona,
      onClose: () => setAgentDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveAgent() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setAgentDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
      fieldOf(h, 'Gateway', h(TextField, { value: agentDraft.gateway, placeholder: 'openrouter', onChange: e => setAgent('gateway', e.target.value) })),
      fieldOf(h, 'PRIMARY model', h(TextField, { value: agentDraft.primary, placeholder: 'provider/model', onChange: e => setAgent('primary', e.target.value) })),
      fieldOf(h, 'FALLBACK model', h(TextField, { value: agentDraft.fallback, placeholder: 'provider/model', onChange: e => setAgent('fallback', e.target.value) }),
        'Used on the first failure of a job. Keep a different model from the primary.'),
      fieldOf(h, 'Temperature', h(TextField, { inputMode: 'decimal', style: { width: 100 }, value: agentDraft.temperature, onChange: e => setAgent('temperature', e.target.value) })),
      h('div', { className: HINT }, agentDraft.role === 'reviewer' ? 'memory.enabled is false and cannot be changed: reviewers always start from a fresh context.' : `Role: ${agentDraft.role} · max context ${pctOf(agentDraft.maxContextPct)}%`),
      h(SwitchToggle, { checked: agentDraft.enabled !== false, label: 'Enabled', onChange: e => setAgent('enabled', e.target.checked) }),
    ),

    jobDraft === null ? null : h(SideDrawer, {
      title: `Edit job: ${jobDraft.id}`,
      hint: jobDraft.name,
      onClose: () => setJobDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveJob() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setJobDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
      fieldOf(h, 'Name', h(TextField, { value: jobDraft.name, onChange: e => setJob('name', e.target.value) })),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-3' },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Lane'),
          h(SelectField, { size: 'md', value: jobDraft.lane, 'aria-label': 'Lane', onChange: e => setJob('lane', e.target.value) },
            h('option', { value: 'Fast Lane' }, 'Fast Lane'), h('option', { value: 'Slow Lane' }, 'Slow Lane'))),
        h('div', { className: FIELD, style: { flex: 2 } },
          h('div', { className: LABEL }, 'Agent'),
          h(SelectField, { size: 'md', value: jobDraft.agent, 'aria-label': 'Agent', onChange: e => setJob('agent', e.target.value) },
            agents.map(agent => h('option', { key: agent.id, value: agent.id }, `${agent.id} · ${agent.persona}`)))),
      ),
      fieldOf(h, `Tools (${jobDraft.tools.length} selected; ${JOB_TOOL_MIN}–${JOB_TOOL_MAX} required)`,
        h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-job-tools': '' },
          tools.map(tool => {
            const selected = jobDraft.tools.includes(tool.id)
            const locked = !selected && toolDisabled(tool)
            return h(CheckField, { key: tool.id, checked: selected, disabled: locked, onChange: () => toggleTool(tool.id) },
              `${tool.id} · ${tool.key}${locked ? ' (Disabled by default)' : ''}`)
          })),
        jobDraft.tools.length < JOB_TOOL_MIN || jobDraft.tools.length > JOB_TOOL_MAX ? `Choose ${JOB_TOOL_MIN} to ${JOB_TOOL_MAX} tools before saving.` : null),
      fieldOf(h, 'Context slice', h(TextAreaField, { rows: 3, value: jobDraft.slice, 'aria-label': 'Context slice', onChange: e => setJob('slice', e.target.value) }),
        'What this job is allowed to see. Smaller is better: this is what keeps the context small.'),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-3' },
        h('div', { className: FIELD, style: { flex: '0 0 150px' } },
          h('div', { className: LABEL }, `Max context % (≤ ${MAX_CONTEXT_PCT})`),
          h(TextField, { inputMode: 'numeric', value: jobDraft.maxContextPct, 'aria-label': 'Max context percent', onChange: e => setJob('maxContextPct', e.target.value) })),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Isolated'),
          jobReview
            ? h('div', { className: HINT, 'data-isolated-locked': '' }, 'Always on for review and QA jobs: fresh context, zero builder history.')
            : h(SwitchToggle, { checked: jobDraft.isolated !== false, label: 'Isolated (no builder history)', onChange: e => setJob('isolated', e.target.checked) })),
      ),
      fieldOf(h, '1st failure action', h(TextField, { value: jobDraft.onFirstFailure, onChange: e => setJob('onFirstFailure', e.target.value) })),
      fieldOf(h, '2nd failure action', h(TextField, { value: jobDraft.onSecondFailure, onChange: e => setJob('onSecondFailure', e.target.value) })),
      h(SwitchToggle, { checked: jobDraft.enabled !== false, label: 'Enabled', onChange: e => setJob('enabled', e.target.checked) }),
    ),
  )
}

