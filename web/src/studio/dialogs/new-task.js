/* 新建任务 / 登记缺陷对话框。
 *
 * 从 client.src.js 的 NewTaskDialog 原样迁出来，只换表现层：
 *   · 壳 = 固定覆盖层 + 卡片（Tailwind token + 4px 档位），不再是旧的 modal 类；
 *   · 字段仍走共享的 TextField / SelectField / DateField / MdField（BoardUI 适配层，语义不变）；
 *   · 动作走 BoardUI Button；点遮罩关闭、Enter 提交、默认挂当前迭代这些行为一个没动。
 *
 * 覆盖层保留桌面版的标题栏下沉（env(titlebar-area-height) 与 --ds-titlebar-floor 兜底），
 * 与抽屉/命令面板同一套规则（issue #4）。
 */
import { Button } from '../../boardui/index'
import { PRIORITY_LABEL, SEVERITY_LABEL } from '../labels.js'
import { fromDateInput } from '../roster.js'
import { client } from '../context.js'
import { AdvancedSection, DomainSelect, ParentSelect, TypeSelect, isTopLevelType, parentAllowed, relationPayload, requiresParent } from '../card-fields.js'

const OVERLAY = 'fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-6'
/* 桌面客户端把覆盖层下沉，别钻到系统标题栏下面（普通浏览器里 env() 为 0，行为不变）。 */
const OVERLAY_STYLE = {
  top: 'max(env(titlebar-area-height, 0px), var(--ds-titlebar-floor, 0px))',
  WebkitAppRegion: 'no-drag',
}
const CARD = 'flex max-h-[min(86vh,760px)] w-[min(560px,96vw)] flex-col gap-4 overflow-auto rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-xl'
const HEAD = 'text-title-3-semibold text-text-primary'
const FIELD = 'flex min-w-0 flex-col gap-1'
const LABEL = 'text-caption-2-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2'
const FULL = 'sm:col-span-2'
const FOOT = 'flex items-center gap-3 pt-1'

/* Types whose cards may exist without a requirement (the server enforces the same rule). */
const NO_REQUIREMENT_TYPES = ['bug', 'epic', 'spike', 'idea', 'request', 'process', 'campaign'] // mirrors card-graph.REQUIREMENT_OPTIONAL_TYPES

export function NewTaskDialog({ state, onClose, onCreated }) {
  const { h, React, api, TextField, SelectField, DateField, MdField } = client()
  const projects = state?.config?.projects ?? []
  const tasks = state?.tasks ?? []
  const itemTypes = state?.itemTypes ?? []
  const [title, setTitle] = React.useState('')
  const [requirement, setRequirement] = React.useState('')
  /* Default type is "task" (a generic unit of work). The old default "requirement" is still offered in the Type list. */
  const [type, setType] = React.useState('task')
  const [priority, setPriority] = React.useState('normal')
  const [severity, setSeverity] = React.useState('p2')
  const [domain, setDomain] = React.useState('')
  /* Parent, depends-on, links and the control-plane fields live in one object so AdvancedSection / relationPayload can share it. */
  const [rel, setRel] = React.useState({ parent: '', dependsOn: [], links: [], lane: '', job: '', contextRef: '', writeSet: '' })
  const requirements = state?.requirements ?? []
  const [requirementId, setRequirementId] = React.useState('')
  const [project, setProject] = React.useState(projects.length === 1 ? projects[0].id : '')
  /* 默认挂「当前迭代」：以前每次都要手选，结果就是没人选 —— 真机上 36 张卡一张都没挂迭代，
     项目页的迭代进度永远是 0/0。这里取该项目的 active 迭代，只有一个迭代时也直接用。 */
  const activeIterationOf = id => {
    const list = projects.find(item => item.id === id)?.iterations ?? []
    const active = list.find(item => String(item.status ?? '') === 'active')
    return active?.id ?? (list.length === 1 ? list[0].id : '')
  }
  const [iteration, setIteration] = React.useState(() => activeIterationOf(projects.length === 1 ? projects[0].id : ''))
  const [owner, setOwner] = React.useState('')
  const [due, setDue] = React.useState('')
  const [error, setError] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const isBug = type === 'bug'
  const isEpic = type === 'epic'
  const parentRequired = requiresParent(itemTypes, type)
  const projectIterations = (projects.find(item => item.id === project)?.iterations ?? [])
  /* A card without its own requirement inherits the parent's: show it as pre-selected and do not demand a choice. */
  const parentTask = rel.parent === '' ? undefined : tasks.find(item => item.id === rel.parent)
  const inheritedRequirementId = String(parentTask?.requirementId ?? '')
  const effectiveRequirementId = requirementId !== '' ? requirementId : inheritedRequirementId
  const needsRequirement = !NO_REQUIREMENT_TYPES.includes(type)
  const inheritedFrom = requirementId === '' && inheritedRequirementId !== ''
    ? requirements.find(item => item.id === inheritedRequirementId)
    : undefined
  const onTypeChange = next => {
    setType(next)
    /* A top-level type (epic) has no parent; a parent that the new type may not sit under is dropped rather than refused later. */
    if (rel.parent !== '' && (isTopLevelType(itemTypes, next) || (parentTask !== undefined && !parentAllowed(itemTypes, next, parentTask.type)))) setRel({ ...rel, parent: '' })
  }
  const submit = async () => {
    setBusy(true); setError(null)
    try {
      // The server enforces this too; saying it here keeps the person on the form instead of in an error.
      if (parentRequired && rel.parent === '') throw new Error(`A ${type} always sits under another card: choose its parent card first`)
      await api('/task/create', {
        title, requirement: isEpic ? '' : requirement, type, priority, domain,
        severity: isBug ? severity : '',
        role: isBug ? 'dev' : 'product',
        status: isBug ? 'dev_ready' : 'clarify',
        project, iteration: project === '' ? '' : iteration,
        owner: owner.trim(), dueAt: fromDateInput(due),
        requirementId: effectiveRequirementId,
        ...relationPayload(rel),
      })
      await onCreated()
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const fieldOf = (label, control) => h('div', { className: FIELD }, h('div', { className: LABEL }, label), control)
  return h('div', { className: OVERLAY, style: OVERLAY_STYLE, 'data-dialog': 'new-task', onClick: e => { if (e.target === e.currentTarget) onClose() } },
    h('div', { className: CARD, role: 'dialog', 'aria-modal': 'true', 'aria-label': isBug ? 'Report bug' : 'New task', 'data-dialog-card': '' },
      h('h3', { className: HEAD }, isBug ? 'Report bug' : 'New task'),
      fieldOf('Title', h(TextField, {
        'aria-label': 'Title', autoFocus: true,
        placeholder: isBug ? 'Say in one sentence what is broken, e.g. "Wrong total after stacking coupons"' : 'Say in one sentence what needs to be done',
        value: title,
        onChange: e => setTitle(e.target.value),
        onKeyDown: e => { if (e.key === 'Enter' && !e.isComposing) void submit() },
      })),
      h('div', { className: GRID },
        h(TypeSelect, { itemTypes, value: type, onChange: onTypeChange }),
        h(DomainSelect, { domains: state?.config?.domains ?? [], value: domain, onChange: setDomain }),
        h(ParentSelect, { tasks, itemTypes, type, value: rel.parent, onChange: parent => setRel({ ...rel, parent }) }),
        isBug
          ? fieldOf('Severity', h(SelectField, { 'aria-label': 'Severity', value: severity, onChange: e => setSeverity(e.target.value) },
            Object.keys(SEVERITY_LABEL).map(v => h('option', { key: v, value: v }, SEVERITY_LABEL[v]))))
          : null,
        fieldOf('Priority', h(SelectField, { 'aria-label': 'Priority', value: priority, onChange: e => setPriority(e.target.value) },
          Object.keys(PRIORITY_LABEL).map(v => h('option', { key: v, value: v }, PRIORITY_LABEL[v])))),
      ),
      isEpic
        ? h('div', { className: HINT }, 'An epic only needs a title: it groups other cards and does not need a requirement text.')
        : fieldOf(isBug ? 'Repro steps / symptoms' : 'Requirement / Acceptance Criteria', h(MdField, {
          'aria-label': isBug ? 'Repro steps / symptoms' : 'Requirement / Acceptance Criteria', rows: 5,
          placeholder: isBug
            ? 'Repro steps: 1… 2…\nActual result:\nExpected result:\nImpact / environment (version, account, data conditions):'
            : 'Background, expected result, acceptance criteria. The expert will start work from this.',
          value: requirement, onChange: e => setRequirement(e.target.value),
        })),
      h('div', { className: GRID },
        h('div', { className: FIELD + ' ' + FULL },
          h('div', { className: LABEL }, 'Linked requirement'),
          requirements.length === 0
            ? h('div', { className: HINT }, needsRequirement && inheritedRequirementId === ''
              ? 'No requirements yet. Create one on the Requirements page first, and this card will get a number like DEV-001.'
              : 'No requirements yet.')
            : h(SelectField, { 'aria-label': 'Linked requirement', value: effectiveRequirementId, onChange: e => setRequirementId(e.target.value) },
              h('option', { value: '' }, needsRequirement ? 'Select a requirement (required)' : 'No requirement for now (optional for this type)'),
              requirements.map(item => h('option', { key: item.id, value: item.id }, `${item.code || item.id} · ${item.title}`)),
            ),
          inheritedRequirementId !== ''
            ? h('div', { className: HINT, 'data-hint': 'inherited-requirement' }, requirementId === ''
              ? `Taken from the parent card${inheritedFrom !== undefined ? `: ${inheritedFrom.code || inheritedFrom.id}` : ''}. Pick another one only if this card belongs elsewhere.`
              : 'The parent card has its own requirement; this card is linked to the one chosen here.')
            : null,
        ),
        projects.length === 0
          ? null
          : fieldOf('Business project', h(SelectField, {
            'aria-label': 'Business project', value: project,
            onChange: e => { setProject(e.target.value); setIteration(activeIterationOf(e.target.value)) },
          },
            h('option', { value: '' }, 'Not in any project'),
            projects.map(item => h('option', { key: item.id, value: item.id }, `${item.key ? `${item.key} · ` : ''}${item.name}`)),
          )),
        projects.length === 0 || projectIterations.length === 0
          ? null
          : h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Iteration'),
            h(SelectField, { 'aria-label': 'Iteration', value: iteration, onChange: e => setIteration(e.target.value) },
              h('option', { value: '' }, 'No iteration'),
              projectIterations.map(item => h('option', { key: item.id, value: item.id }, item.name))),
            h('div', { className: HINT }, 'Defaults to the current iteration of this project; you can change it'),
          ),
        fieldOf('Business owner (optional)', h(TextField, {
          'aria-label': 'Business owner', placeholder: 'Who raised the requirement, e.g. Jane Smith',
          value: owner, onChange: e => setOwner(e.target.value),
        })),
        fieldOf('Target date (optional)', h(DateField, { 'aria-label': 'Target date', value: due, onChange: e => setDue(e.target.value) })),
      ),
      h(AdvancedSection, { form: rel, setForm: setRel, jobs: state?.config?.v8?.jobs ?? [], tasks, linkKinds: state?.linkKinds ?? [] }),
      isBug
        ? h('div', { className: HINT }, 'Bug cards go straight to "Pending Development": the developer reproduces the bug and finds the root cause before fixing it, then hands it to QA for verification automatically.')
        : null,
      h('div', { className: FOOT },
        error !== null ? h('span', { className: 'text-caption-1-regular text-text-error-primary' }, error) : null,
        h('div', { className: 'flex-1' }),
        h(Button, { variant: 'secondary', size: 'sm', 'data-action': 'cancel', onClick: onClose }, 'Cancel'),
        h(Button, { variant: 'primary', size: 'sm', 'data-action': 'submit', disabled: busy || title.trim() === '' || (needsRequirement && effectiveRequirementId === ''), onClick: () => void submit() },
          busy ? 'Creating…' : (isBug ? 'Report bug' : 'Create')),
      ),
    ),
  )
}
