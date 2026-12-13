/* Settings panels lifted out of client.src.js; shared handles come from the studio context.
 *
 * 面板内部已经全部换成 BoardUI（Tailwind v4 token + 4px 档位），不再用手写类：
 *   - 分区 = 卡片：rounded-xl + border-separator-border + bg-background-primary-default + p-4
 *   - 小节标题 text-title-2-semibold、说明 text-caption-1-regular text-text-tertiary
 *   - 行 = 分隔线（1px + 末行去掉），动作用 BoardUI Button，状态用 Chip
 *   - 空态用 boardui/empty-state；勾选/开关用 CheckField / SwitchToggle 并**带文字标签**
 *     （以前是 <label><控件/><span> 的嵌套 label，读屏念不出名字，点文字也不生效）
 *   - 列表分区不再走共享 Editor（旧的 panel 那套），这里按同一套 token 内联
 *
 * 最外层容器是纯 Tailwind（设置页外壳已迁 BoardUI），不再借旧的 panel 类过渡。
 * 免得分区卡片外面再套一层卡片边框。
 */
/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'flex min-w-0 flex-col gap-1' // ×6

import { uiIcon, expertIconName } from '../icons.js'
import { ROLE_LABEL, knownRoles } from '../labels.js'
import { client } from '../context.js'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'

/* 容器是纯 Tailwind（设置页外壳已迁 BoardUI）。
   内联样式优先级高于样式表规则，正好把旧 panel 类的描边/底色/外边距抵消掉。 */
const PANE = 'flex min-w-0 flex-col gap-3'
/* 分区：面板里的一块内容 */
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
/* 区块标题以前和页面标题同为 20px：两级一样大，读者分不出层级。现在与其它页的 PANEL_HEAD 同一档。 */
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const DESC = 'text-caption-1-regular text-text-tertiary'
const FIELD = C1
const LABEL = 'text-caption-1-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const ERR = 'text-caption-1-regular text-text-error-primary'
const OK = 'text-caption-1-regular text-state-success-text'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const ROW_END = 'flex min-w-0 flex-wrap items-center justify-end gap-2'
const LISTROW = 'flex min-w-0 items-start justify-between gap-3 border-b border-separator-border py-3 last:border-b-0 last:pb-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'
const LISTROW_TITLE = 'flex flex-wrap items-center gap-2 text-body-2-medium text-text-primary'
const LISTROW_ACTIONS = 'flex shrink-0 flex-wrap items-center gap-2'

function listSection({ h, title, hint, addLabel, onAdd, rows, empty, hook, extra }) {
  return h('div', { className: SECTION, 'data-section': hook },
    h('div', { className: SECTION_HEAD },
      h('div', { className: C1 },
        h('div', { className: SECTION_TITLE }, title),
        hint === undefined || hint === null ? null : h('div', { className: DESC }, hint),
      ),
      extra === undefined || extra === null ? null : extra,
      h(Button, { variant: 'secondary', size: 'sm', onClick: onAdd }, addLabel ?? 'Add'),
    ),
    rows.length === 0
      ? h(EmptyState, { title: empty ?? 'Nothing here yet.' })
      : h('div', { className: 'flex min-w-0 flex-col' }, rows),
  )
}

function fieldOf(h, label, control, hint) {
  return h('div', { className: FIELD },
    h('div', { className: LABEL }, label),
    control,
    hint === undefined || hint === null ? null : h('div', { className: HINT }, hint),
  )
}

/* 字段标签的悬停说明：client.src.js 的 tipLabel 内部还挂着旧的 label 类，
   面板这一层自己拼一个，免得旧类名从共享函数里漏出来。 */
function labelTip(h, tipOf, text, hint) {
  const node = h('div', { className: LABEL, style: { cursor: 'help' } }, text)
  return hint === undefined || hint === null || hint === '' ? node : tipOf(hint, node)
}

export function ExpertsPanel({ config, onChanged }) {
  const { h, React, api, toast, promptDialog, confirmDialog, tipOf, TextField, TextAreaField, ChipField, CheckField, SwitchToggle, SelectField, SideDrawer } = client()
  const experts = config.experts ?? []
  const roles = knownRoles(config)
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [busy, setBusy] = React.useState(false)

  /* 和某位专家「发起一次会话」（issue #148）：说一句想聊什么就开聊——
     不建卡、不派单、不往看板写评论，聊清楚再决定建不建需求/卡。 */
  const startChat = async (expert) => {
    const topic = await promptDialog(`What would you like to discuss with "${expert.name}"?`, {
      title: 'Start a session',
      placeholder: 'e.g. Which cards should the settlement module do first in the next release?',
      okText: 'Start chat',
    })
    if (topic === null || String(topic).trim() === '') return
    setBusy(true); setError(null)
    try {
      const out = await api('/agents/chat', { expert: expert.id, topic: String(topic).trim() })
      toast(out.hint ?? `Started a session with "${expert.name}"`, 'success')
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null)
    try { await api('/experts/save', { expert: draft }); setDraft(null); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async expert => {
    if (!(await confirmDialog(`Delete Expert "${expert.name}"? Cards already dispatched to them keep their comment history.`, { title: 'Delete Expert', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/experts/delete', { id: expert.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })
  /* 角色位（岗位白名单，issue #150）：没有这个入口的话，「加财务/支持等岗位」就只能手打
     POST /config —— 能力在接口里、界面里选不到，等于没做。删岗位前平台会检查
     「还有专家或列负责人在用」，挡下来就把原因显示出来。 */
  const [roleInput, setRoleInput] = React.useState('')
  const saveRoles = async next => {
    setBusy(true); setError(null)
    try { await api('/config', { roles: next }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const addRole = () => {
    const id = roleInput.trim().toLowerCase()
    if (id === '') return
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) { setError('A role id may only contain lowercase letters / digits / hyphens and must start with a letter (e.g. finance, support-lead)'); return }
    if (roles.includes(id)) { setError(`Role "${id}" is already in the whitelist`); return }
    setRoleInput('')
    void saveRoles([...roles, id])
  }
  const removeRole = role => {
    if (roles.length <= 1) { setError('Keep at least one role slot (if all are deleted, no one can be chosen as a column owner)'); return }
    void saveRoles(roles.filter(item => item !== role))
  }
  const [batchDomain, setBatchDomain] = React.useState('')
  const [library, setLibrary] = React.useState([])
  React.useEffect(() => {
    let alive = true
    void api('/skills').then(payload => { if (alive) setLibrary(payload.skills ?? []) }).catch(() => {})
    return () => { alive = false }
  }, [])
  const toggleSkill = name => {
    const current = draft.skills ?? []
    set('skills', current.includes(name) ? current.filter(entry => entry !== name) : [...current, name])
  }
  const [skillInput, setSkillInput] = React.useState('')
  const addSkillName = () => {
    const value = skillInput.trim()
    if (value === '' || draft === null) return
    const current = draft.skills ?? []
    if (!current.includes(value)) set('skills', [...current, value])
    setSkillInput('')
  }
  const createDomainSet = async () => {
    const domain = batchDomain.trim()
    if (domain.length === 0) return
    setBusy(true); setError(null)
    try {
      const roles = [
        { role: 'product', name: 'Product Manager', emoji: '📋', prompt: `You are the product manager of the ${domain} line of business.\nRead docs/ and the historical tickets of this domain first, then start.\nWrite requirements clearly: target users, main flow, exception paths, acceptance criteria.` },
        { role: 'architect', name: 'Architect', emoji: '🏛️', prompt: `You are the architect of the ${domain} line of business.\nThe design must include: data model, interface contract, failure and rollback, performance and capacity estimates.\nWhen unsure, look for evidence in the code.` },
        { role: 'dev', name: 'Developer', emoji: '🛠️', prompt: `You are the developer of the ${domain} line of business.\nKeep changes small and verifiable, run the tests, and state the changed files and the risks.` },
        { role: 'qa', name: 'QA Engineer', emoji: '🧪', prompt: `You are the QA engineer of the ${domain} line of business.\nDesign cases by boundary values, exception flows, concurrency and idempotency, and list the actual execution results.` },
      ]
      for (const role of roles) {
        await api('/experts/save', {
          expert: {
            name: `${domain}${role.name}`,
            emoji: role.emoji,
            role: role.role,
            domain,
            description: `Responsible for the ${role.name} work of the ${domain} line of business`,
            prompt: role.prompt,
            model: '', preset: '', enabled: true,
          },
        })
      }
      setBatchDomain('')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const promptPreview = text => {
    const value = String(text ?? '').trim()
    if (value === '') return ''
    const compact = value.replace(/\s*\n\s*/g, ' / ')
    return compact.length > 96 ? `${compact.slice(0, 96)}…` : compact
  }
  const rows = experts.map(expert => h('div', { className: LISTROW, key: expert.id, 'data-expert-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        uiIcon(h, expertIconName(expert)),
        h('span', { className: 'min-w-0 truncate' }, expert.name),
        expert.domain ? h(ChipField, { variant: 'gray' }, expert.domain) : null,
        expert.enabled === false ? h('span', { className: HINT }, 'Disabled') : null,
      ),
      h('div', { className: HINT }, `${expert.model || 'Follow default model'}${expert.description ? ' · ' + expert.description : ''}`),
      promptPreview(expert.prompt) === ''
        ? h('div', { className: HINT, 'data-empty': '1' }, 'Prompt: not written yet; falls back to the one-line duty of the role slot (click "Edit" to add the full requirements)')
        : h('div', {
            className: HINT,
            'data-prompt': '1',
            title: String(expert.prompt ?? ''),
            style: { cursor: 'pointer' },
            onClick: () => setDraft({ ...expert }),
          }, `Prompt: ${promptPreview(expert.prompt)}`),
      (expert.skills ?? []).length > 0 ? h('div', { className: HINT }, `Skills: ${expert.skills.join(', ')}`) : null,
    ),
    h('div', { className: LISTROW_ACTIONS },
      tipOf('Start a session with this Expert (no card, no dispatch)', h(Button, {
        variant: 'ghost', size: 'sm', disabled: busy, 'data-chat': 'expert',
        onClick: () => void startChat(expert),
      }, 'Start a session')),
      tipOf('Edit this Expert', h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...expert }) }, 'Edit')),
      tipOf('Delete this Expert', h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(expert), 'data-danger': '1' }, 'Delete')),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'people-experts' },
    listSection({
      h, hook: 'experts',
      title: 'Experts (mention them with @ in comments)',
      hint: 'Each Expert has a name, business domain, role prompt and Skills; @name in a comment dispatches that work to them.',
      rows, addLabel: 'Add Expert',
      onAdd: () => setDraft({ id: '', name: '', emoji: '🧩', role: '', domain: '', description: '', prompt: '', skills: [], model: '', preset: '', sandbox: '', enabled: true }),
      empty: 'No Experts yet; click "Add Expert" to create one.',
    }),
    h('div', { className: 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4', 'data-section': 'roles' },
      h('div', { className: SECTION_TITLE }, 'Role slots (position whitelist)'),
      h('div', { className: HINT }, 'Role slots are the basis for "picking people by business domain" (Expert position / column owner / card role are all validated against it). Add positions such as Finance or Support here; before deleting a position, change the Experts and columns that use it.'),
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-role-chips': roles.join(',') },
        roles.map(role => h(ChipField, { key: role, variant: 'gray', 'data-role-chip': role },
          ROLE_LABEL[role] ?? role,
          h(Button, {
            variant: 'ghost', size: 'xs', disabled: busy || roles.length <= 1,
            'aria-label': `Remove ${ROLE_LABEL[role] ?? role} from the position whitelist`,
            title: 'Remove from whitelist',
            onClick: () => removeRole(role),
          }, '×'),
        )),
      ),
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h(TextField, {
          style: { maxWidth: 220 }, value: roleInput, placeholder: 'New position id, e.g. finance',
          'aria-label': 'New position id',
          onChange: e => setRoleInput(e.target.value),
          onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); addRole() } },
        }),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy || roleInput.trim() === '', onClick: () => addRole() }, 'Add position'),
      ),
    ),
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-separator-border bg-background-primary-default p-4', 'data-section': 'batch-domain' },
      h('span', { className: DESC }, 'Generate all four by business domain at once:'),
      h(TextField, {
        style: { maxWidth: 180 }, value: batchDomain, placeholder: 'Payments / Risk / Membership',
        onChange: e => setBatchDomain(e.target.value),
      }),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy || batchDomain.trim().length === 0, onClick: () => void createDomainSet() }, 'Generate Product/Architect/Dev/QA'),
      error !== null && draft === null ? h('span', { className: ERR, role: 'alert' }, error) : null,
    ),
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit Expert: ${draft.name || draft.id}` : 'Add Expert',
      hint: 'Skills and prompts take effect on the next dispatch; click "Save" at the bottom right when done.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
        fieldOf(h, 'Name (use this name for @)',
          h(TextField, { value: draft.name, placeholder: 'Security Expert', onChange: e => set('name', e.target.value) })),
        h('div', { className: HINT }, 'The icon is determined by the role (one each for Product / Architect / Dev / QA) and is consistent across the product; no need to pick an emoji.'),
        fieldOf(h, 'One-line positioning',
          h(TextField, { value: draft.description, placeholder: 'Responsible for API security and permission model review', onChange: e => set('description', e.target.value) })),
        h('div', { className: 'flex min-w-0 items-start gap-3' },
          h('div', { className: FIELD, style: { flex: '0 0 132px' } },
            labelTip(h, tipOf, 'Role slot', 'Determines which board column it maps to; used when column owners are picked by role slot'),
            h(SelectField, {
              size: 'md',
              value: draft.role ?? '',
              'aria-label': 'Role slot',
              onChange: e => set('role', e.target.value),
            },
              h('option', { value: '' }, 'Any'),
              roles.map(v => h('option', { key: v, value: v }, ROLE_LABEL[v] ?? v))),
            h('div', { className: HINT }, roles.length === 5 ? 'Determines which column it takes by default' : `Determines which column it takes by default (${roles.length} role slots available)`),
          ),
          h('div', { className: FIELD, style: { flex: 1 } },
            labelTip(h, tipOf, 'Business domain', '"Match by expertise" looks here: cards in the same domain are dispatched to it first'),
            h(TextField, { value: draft.domain ?? '', placeholder: 'Payments / Risk / Membership (optional)', onChange: e => set('domain', e.target.value) }),
            h('div', { className: HINT }, 'A card is dispatched to an Expert in the same domain first'),
          ),
        ),
        h('div', { className: FIELD },
          h('div', { className: LABEL }, `Skills (pick from the Skill library · ${(draft.skills ?? []).length} selected)`),
          library.length > 0
            ? h('div', { className: 'flex max-h-[190px] min-w-0 flex-col gap-1 overflow-y-auto rounded-xl border border-separator-border bg-background-secondary-default p-2' },
              library.map(skill => {
                const on = (draft.skills ?? []).includes(skill.name)
                const users = experts.filter(item => (item.skills ?? []).includes(skill.name)).length
                return h('div', {
                  key: skill.name,
                  className: 'flex min-w-0 items-center gap-2 rounded-lg px-1 py-1',
                  'data-on': on ? '1' : '0',
                  title: String(skill.description ?? ''),
                },
                  h(CheckField, { checked: on, 'aria-label': skill.name, onChange: () => toggleSkill(skill.name) }),
                  h('span', { className: 'font-mono text-caption-1-regular text-text-primary' }, skill.name),
                  h('span', { className: 'min-w-0 flex-1 truncate text-caption-1-regular text-text-tertiary' }, String(skill.description ?? '').slice(0, 46)),
                  users > 0 ? h('span', { className: 'shrink-0 text-caption-1-regular text-text-tertiary' }, `${users} using`) : null,
                )
              }),
            )
            : h('div', { className: HINT }, 'The Skill library is empty; create one in "Skill library" or type a name below.'),
          h('div', { className: ROW },
            h(TextField, {
              style: { flex: 1 }, value: skillInput,
              placeholder: 'Skill names outside the library, e.g. lark-doc, office-xlsx (press Enter or click "Add")',
              onChange: e => setSkillInput(e.target.value),
              onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); addSkillName() } },
            }),
            h(Button, { variant: 'secondary', size: 'sm', onClick: () => addSkillName() }, 'Add'),
          ),
          (draft.skills ?? []).filter(name => !library.some(skill => skill.name === name)).length > 0
            ? h('div', { className: ROW },
              h('span', { className: HINT }, 'Not in the Skill library (still written into the prompt):'),
              (draft.skills ?? []).filter(name => !library.some(skill => skill.name === name)).map(name => h(ChipField, { key: name, variant: 'rose', 'data-missing': '1' },
                name,
                h(Button, { variant: 'ghost', size: 'xs', 'aria-label': `Remove Skill ${name}`, onClick: () => set('skills', (draft.skills ?? []).filter(entry => entry !== name)) }, '×'),
              )),
            )
            : null,
        ),
        h('div', { className: 'flex min-w-0 flex-wrap items-start gap-2' },
          h('div', { className: FIELD, style: { flex: 1 } },
            h('div', { className: LABEL }, 'Model'),
            h(TextField, { value: draft.model, placeholder: 'deepseek-v4.1-flash (empty = follow role default)', onChange: e => set('model', e.target.value) }),
          ),
          h('div', { className: FIELD, style: { flex: 1 } },
            labelTip(h, tipOf, 'Agent preset', 'The preset decides which tools this Expert can use and in what identity it works (e.g. standard, Architect)'),
            h(TextField, { value: draft.preset, placeholder: 'standard', onChange: e => set('preset', e.target.value) }),
          ),
          h('div', { className: FIELD, style: { flex: 1 } },
            labelTip(h, tipOf, 'Sandbox level', 'read-only can only view; workspace-write can modify the workspace; danger-full-access has no restrictions'),
            h(SelectField, {
              size: 'md',
              value: draft.sandbox ?? '',
              'aria-label': 'Sandbox level',
              onChange: e => set('sandbox', e.target.value),
            },
              [['', 'Follow global'],
                ['read-only', 'Read-only'],
                ['workspace-write', 'Workspace write'],
                ['danger-full-access', 'No sandbox']].map(([id, label]) =>
                h('option', { key: id, value: id }, label)),
            ),
            h('div', { className: HINT }, 'For Dev/QA Experts that really run commands, "Workspace write" is recommended.'),
          ),
        ),
        fieldOf(h, 'Role prompt (sent to this Expert as the system prompt on every dispatch)',
          h(TextAreaField, {
            rows: 9, value: draft.prompt,
            placeholder: 'e.g.:\nYou are the product manager of the payments domain. Read docs/ and payment-related ADRs first, then start.\nWrite requirements clearly: target users, main flow, exception and refund paths.\nWhen unsure, look for evidence in the code or historical tickets; never invent API fields.',
            onChange: e => set('prompt', e.target.value),
          })),
        h(SwitchToggle, {
          checked: draft.enabled !== false,
          label: 'Enable this Expert',
          onChange: e => set('enabled', e.target.checked),
        }),
    ),
  )
}

export function TeamsPanel({ config, onChanged }) {
  const { h, React, api, toast, promptDialog, confirmDialog, tipOf, TextField, CheckField, SelectField, SideDrawer } = client()
  const teams = config.teams ?? []
  const experts = config.experts ?? []
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  /* 和整个专家团「发起一次会话」：由团长接话，需要成员接手时会 @ 他。同样不建卡（issue #148）。 */
  const startChat = async (team) => {
    const topic = await promptDialog(`What would you like to discuss with "${team.name}"? (Team lead ${(experts.find(item => item.id === team.lead)?.name ?? team.lead) || '—'} will respond)`, {
      title: 'Start a session',
      placeholder: 'e.g. Which cards should this Team take first in the next release?',
      okText: 'Start chat',
    })
    if (topic === null || String(topic).trim() === '') return
    setBusy(true); setError(null)
    try {
      const out = await api('/agents/chat', { expert: team.id, topic: String(topic).trim() })
      toast(out.hint ?? `Started a session with "${team.name}"`, 'success')
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  // 团级记忆：卡做完/缺陷修完会自动记一条，派活时会带进专家提示词。
  const [memory, setMemory] = React.useState({})
  React.useEffect(() => {
    let alive = true
    void api('/team/memory', {}).then(out => { if (alive) setMemory(out?.memory ?? {}) }).catch(() => {})
    return () => { alive = false }
  }, [config.teams])
  const clearMemory = async team => {
    if (!(await confirmDialog('Clear the Team memory of "' + team.name + '"?', { title: 'Clear Team memory', danger: true, okText: 'Clear' }))) return
    try {
      const out = await api('/team/memory/clear', { teamId: team.id })
      setMemory(out?.memory ?? {})
      toast('Cleared the memory of this Team')
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  const nameOf = id => {
    const found = experts.find(expert => expert.id === id)
    return found === undefined ? id : found.name
  }
  const save = async () => {
    if (draft === null) return
    setBusy(true); setError(null)
    try { await api('/teams/save', { team: draft }); setDraft(null); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const remove = async team => {
    if (!(await confirmDialog(`Delete Team "${team.name}"?`, { title: 'Delete Team', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/teams/delete', { id: team.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const set = (key, value) => setDraft({ ...draft, [key]: value })

  const rows = teams.map(team => h('div', { className: LISTROW, key: team.id, 'data-team-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE }, team.name),
      h('div', { className: HINT }, `Lead ${nameOf(team.lead)} · Members ${team.members.map(nameOf).join(', ')}`),
      h('div', { className: HINT }, (memory[team.id] ?? []).length === 0
        ? 'Team memory: none yet (one is recorded automatically when a card is done and added to the prompt on dispatch)'
        : `Team memory: ${memory[team.id].length} entries · latest: ${memory[team.id][0]?.outcome ?? ''} ${memory[team.id][0]?.title ?? ''}`),
    ),
    h('div', { className: LISTROW_ACTIONS },
      tipOf('Start a session with this Team (the lead responds, no card)', h(Button, {
        variant: 'ghost', size: 'sm', disabled: busy, 'data-chat': 'team',
        onClick: () => void startChat(team),
      }, 'Start a session')),
      tipOf('Clear the memory of this Team', h(Button, { variant: 'ghost', size: 'sm', disabled: busy || (memory[team.id] ?? []).length === 0, onClick: () => void clearMemory(team) }, 'Clear memory')),
      tipOf('Edit this Team', h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...team }) }, 'Edit')),
      tipOf('Delete this Team', h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void remove(team), 'data-danger': '1' }, 'Delete')),
    ),
  ))

  return h('div', { className: PANE, 'data-panel': 'people-teams' },
    listSection({
      h, hook: 'teams',
      title: 'Teams (working together)',
      hint: 'A Team has a lead and members. @TeamName in a comment, and the lead splits the work, dispatches it to members and summarizes the conclusion; members can keep passing the baton with @.',
      rows, addLabel: 'Add Team',
      onAdd: () => setDraft({ id: '', name: '', description: '', members: [], lead: '', enabled: true }),
      empty: 'No Teams yet.',
    }),
    error !== null && draft === null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    draft === null ? null : h(SideDrawer, {
      title: draft.id ? `Edit Team: ${draft.name || draft.id}` : 'Add Team',
      hint: 'The lead splits the work, and members pass the baton with @name in comments; click "Save" at the bottom right when done.',
      onClose: () => setDraft(null),
      footer: [
        h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save'),
        h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
        error !== null ? h('span', { key: 'error', className: ERR }, error) : null,
      ],
    },
        fieldOf(h, 'Team name (use this name for @)',
          h(TextField, { value: draft.name, placeholder: 'Requirement Delivery Team', onChange: e => set('name', e.target.value) })),
        fieldOf(h, 'What this Team is responsible for',
          h(TextField, { value: draft.description, placeholder: 'From requirement clarification all the way to acceptance', onChange: e => set('description', e.target.value) })),
        h('div', { className: FIELD },
          h('div', { className: LABEL }, 'Members'),
          experts.length === 0
            ? h('div', { className: HINT }, 'Create some Experts above first.')
            : h('div', { className: 'flex min-w-0 flex-col gap-2' },
              experts.map(expert => h(CheckField, {
                key: expert.id,
                checked: (draft.members ?? []).includes(expert.id),
                onChange: e => set('members', e.target.checked
                  ? [...(draft.members ?? []), expert.id]
                  : (draft.members ?? []).filter(id => id !== expert.id)),
              }, expert.name)),
            ),
        ),
        fieldOf(h, 'Team lead (splits work and summarizes)',
          h(SelectField, {
            size: 'md',
            value: draft.lead ?? '',
            'aria-label': 'Team lead',
            onChange: e => set('lead', e.target.value),
          },
            h('option', { value: '' }, 'Auto (first member)'),
            (draft.members ?? []).map(id => h('option', { key: id, value: id }, nameOf(id))),
          )),
    ),
  )
}

export function TestingPanel({ config, onChanged }) {
  const { h, React, api, toast, confirmDialog, tipOf, TextField, CheckField, SwitchToggle, SideDrawer } = client()
  const testing = config.testing ?? {}
  const envs = Array.isArray(testing.envs) ? testing.envs : []
  const [draft, setDraft] = React.useState(null)
  const [hosts, setHosts] = React.useState((Array.isArray(testing.allowHosts) ? testing.allowHosts : []).join(', '))
  const [timeoutText, setTimeoutText] = React.useState(String(testing.timeoutMs ?? 15000))
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  const [note, setNote] = React.useState(null)
  const [flags, setFlags] = React.useState({ allowShell: testing.allowShell === true, allowDb: testing.allowDb === true, allowBrowser: testing.allowBrowser === true })
  const [browserPath, setBrowserPath] = React.useState(String(testing.browserPath ?? ''))
  const [shellCwdDraft, setShellCwdDraft] = React.useState(String(testing.shellCwd ?? ''))
  /* 整批跑用例的并发：以前只能打 /config 改，界面上没有输入框。 */
  const [concurrencyDraft, setConcurrencyDraft] = React.useState(String(testing.concurrency ?? 4))
  const [limitsDraft, setLimitsDraft] = React.useState({
    casesPerTask: config.limits?.casesPerTask ?? 60,
    runKeys: config.limits?.runKeys ?? 60,
    artifactsPerTask: config.limits?.artifactsPerTask ?? 40,
  })
  const [hooks, setHooks] = React.useState(() => (Array.isArray(config.webhooks) ? config.webhooks : []).map(hook => ({ ...hook })))
  const saveFlags = async next => {
    setFlags(next)
    setBusy(true); setNote(null)
    try { await api('/config', { testing: { ...testing, allowShell: next.allowShell, allowDb: next.allowDb, allowBrowser: next.allowBrowser } }); setNote('Saved'); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveLimits = async () => {
    setBusy(true); setNote(null)
    try { await api('/config', { limits: limitsDraft }); setNote('Limits saved'); toast('Limits saved'); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveHooks = async () => {
    setBusy(true); setNote(null)
    try { await api('/config', { webhooks: hooks.filter(hook => String(hook.url ?? '').trim() !== '') }); setNote('Webhook saved'); toast('Webhook saved'); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const push = async next => {
    setBusy(true); setError(null); setNote(null)
    try {
      await api('/config', {
        testing: {
          envs: next.envs ?? envs,
          defaultEnv: next.defaultEnv !== undefined ? next.defaultEnv : (testing.defaultEnv ?? ''),
          timeoutMs: next.timeoutMs !== undefined ? next.timeoutMs : (testing.timeoutMs ?? 15000),
          allowHosts: next.allowHosts !== undefined ? next.allowHosts : (Array.isArray(testing.allowHosts) ? testing.allowHosts : []),
          concurrency: testing.concurrency ?? 4,
        },
      })
      setNote('Saved'); toast('Saved')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveEnv = async () => {
    if (draft === null) return
    const name = String(draft.name ?? '').trim()
    const baseUrl = String(draft.baseUrl ?? '').trim()
    if (name === '') { setError('Environment name cannot be empty'); return }
    const entry = { id: draft.id ?? '', name, baseUrl }
    const next = draft.id === undefined || draft.id === ''
      ? [...envs, entry]
      : envs.map(item => (item.id === draft.id ? { ...item, ...entry } : item))
    setDraft(null)
    await push({ envs: next, defaultEnv: testing.defaultEnv === '' ? '' : testing.defaultEnv })
  }
  const removeEnv = async env => {
    if (!(await confirmDialog(`Delete environment "${env.name}"?`, { title: 'Delete environment', danger: true, okText: 'Delete' }))) return
    const next = envs.filter(item => item.id !== env.id)
    await push({ envs: next, defaultEnv: testing.defaultEnv === env.id ? (next[0]?.id ?? '') : testing.defaultEnv })
  }
  const saveHosts = async () => {
    const list = hosts.split(/[,，\s]+/).map(item => item.trim()).filter(item => item !== '')
    const ms = Number(timeoutText)
    await push({ allowHosts: list, timeoutMs: Number.isFinite(ms) && ms > 0 ? ms : 15000 })
  }

  const envRow = env => h('div', { key: env.id, className: LISTROW, 'data-env-row': '' },
    h('div', { className: LISTROW_MAIN },
      h('div', { className: LISTROW_TITLE },
        h('span', { className: 'min-w-0 truncate' }, env.name),
        testing.defaultEnv === env.id ? h('span', { className: HINT }, 'Default') : null,
      ),
      h('div', { className: HINT }, env.baseUrl === '' ? 'Relative URLs will fail because there is no baseUrl' : env.baseUrl),
    ),
    h('div', { className: LISTROW_ACTIONS },
      testing.defaultEnv === env.id ? null : h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void push({ defaultEnv: env.id }) }, 'Set as default'),
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ ...env }) }, 'Edit'),
      h(Button, { variant: 'danger', size: 'sm', disabled: busy, onClick: () => void removeEnv(env), 'data-danger': '1' }, 'Delete'),
    ),
  )

  const form = draft === null ? null : h('div', { className: SECTION, 'data-section': 'env-form' },
    h('div', { className: SECTION_TITLE }, draft.id === undefined || draft.id === '' ? 'Add environment' : `Edit environment: ${draft.name}`),
    fieldOf(h, 'Environment name',
      h(TextField, { value: draft.name ?? '', placeholder: 'e.g. Test environment / Staging environment', onChange: event => setDraft({ ...draft, name: event.target.value }) })),
    fieldOf(h, labelTip(h, tipOf, 'baseUrl', 'Root URL for API tests; the /path in a test case is appended to it'),
      h(TextField, { value: draft.baseUrl ?? '', placeholder: 'https://test.example.com', onChange: event => setDraft({ ...draft, baseUrl: event.target.value }) })),
    h('div', { className: ROW_END },
      h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft(null) }, 'Cancel'),
      h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveEnv() }, 'Save environment'),
    ),
  )

  return h('div', { className: PANE, 'data-panel': 'people-testing' },
    form,
    h('div', { className: SECTION, 'data-section': 'run-flags' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Execution switches'),
          h('div', { className: DESC }, 'All off by default: turning one on hands host machine capabilities to board users'),
        ),
      ),
      h(CheckField, {
        checked: flags.allowShell,
        disabled: busy,
        onChange: e => void saveFlags({ ...flags, allowShell: e.target.checked }),
      }, 'Allow shell test cases (can run commands on the host)'),
      h(CheckField, {
        checked: flags.allowDb,
        disabled: busy,
        onChange: e => void saveFlags({ ...flags, allowDb: e.target.checked }),
      }, 'Allow database test cases (SQLite is opened read-only by default)'),
      h(CheckField, {
        checked: flags.allowBrowser,
        disabled: busy,
        onChange: e => void saveFlags({ ...flags, allowBrowser: e.target.checked }),
      }, 'Allow browser test cases (actually launches Chrome / Edge to open pages; can reach intranet addresses, same risk as shell)'),
      fieldOf(h, 'Browser executable (empty = auto-detect Chrome / Edge, or read the CHROME_PATH environment variable)',
        h(TextField, {
          value: browserPath, placeholder: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          onChange: e => setBrowserPath(e.target.value),
          onBlur: async () => {
            setBusy(true); setNote(null)
            try { await api('/config', { testing: { ...testing, allowBrowser: flags.allowBrowser, browserPath } }); setNote('Saved'); await onChanged() }
            catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
          },
        })),
      /* shell 用例的默认工作目录：用例里给了 cwd 就用它的，没给就用这里。
         以前只能在 /config 里改，界面上完全看不到（表现是「命令跑了但找不到文件」）。 */
      fieldOf(h, 'Default working directory for shell test cases (empty = current process directory)',
        h(TextField, {
          value: shellCwdDraft, placeholder: 'e.g. /srv/app or E:/work/repo',
          'aria-label': 'Default working directory for shell test cases',
          onChange: e => setShellCwdDraft(e.target.value),
          onBlur: async () => {
            setBusy(true); setNote(null)
            try { await api('/config', { testing: { ...testing, allowShell: flags.allowShell, shellCwd: shellCwdDraft } }); setNote('Saved'); await onChanged() }
            catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
          },
        })),
      /* 整批跑用例的并发（1–8）：以前只在保存载荷里带着，界面上没有输入框。 */
      fieldOf(h, 'Concurrency for batch test runs (1–8, default 4)',
        h(TextField, {
          type: 'number',
          'aria-label': 'Concurrency for batch test runs',
          value: String(concurrencyDraft),
          onChange: e => setConcurrencyDraft(e.target.value),
          onBlur: async () => {
            const value = Math.min(8, Math.max(1, Math.trunc(Number(concurrencyDraft)) || 4))
            setConcurrencyDraft(String(value))
            setBusy(true); setNote(null)
            try { await api('/config', { testing: { ...testing, allowShell: flags.allowShell, concurrency: value } }); setNote('Saved: concurrency ' + value); await onChanged() }
            catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
          },
        })),
    ),
    h('div', { className: SECTION, 'data-section': 'limits' },
      h('div', { className: SECTION_TITLE }, 'Limits'),
      h('div', { className: 'flex min-w-0 flex-wrap items-start gap-2' },
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Test case limit per card'),
          h(TextField, { type: 'number', 'aria-label': 'Max test cases per card', value: String(limitsDraft.casesPerTask), onChange: e => setLimitsDraft({ ...limitsDraft, casesPerTask: Number(e.target.value) }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Batch run limit'),
          h(TextField, { type: 'number', 'aria-label': 'Max test cases per run', value: String(limitsDraft.runKeys), onChange: e => setLimitsDraft({ ...limitsDraft, runKeys: Number(e.target.value) }) }),
        ),
        h('div', { className: FIELD, style: { flex: 1 } },
          h('div', { className: LABEL }, 'Deliverable limit'),
          h(TextField, { type: 'number', 'aria-label': 'Max deliverables per card', value: String(limitsDraft.artifactsPerTask), onChange: e => setLimitsDraft({ ...limitsDraft, artifactsPerTask: Number(e.target.value) }) }),
        ),
      ),
      h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveLimits() }, 'Save limits'),
      ),
    ),
    h('div', { className: SECTION, 'data-section': 'webhooks' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 }, h('div', { className: SECTION_TITLE }, 'Outbound webhooks')),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setHooks(list => [...list, { url: '', events: ['task/moved'], enabled: true }]) }, 'Add one'),
      ),
      hooks.length === 0
        ? h(EmptyState, { title: 'No webhooks yet. Configure one to push card transitions, test case failures and gate blocks to CI / IM / ticketing systems.' })
        : h('div', { className: 'flex min-w-0 flex-col gap-3' },
          hooks.map((hook, index) => h('div', { key: index, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-separator-border p-3' },
            h('div', { className: ROW },
              h(TextField, { style: { flex: 1 }, placeholder: 'https://ci.example/hook', 'aria-label': `Webhook ${index + 1} URL`, value: hook.url ?? '', onChange: e => setHooks(list => list.map((item, i) => (i === index ? { ...item, url: e.target.value } : item))) }),
              h(SwitchToggle, { checked: hook.enabled !== false, label: 'Enabled', onChange: e => setHooks(list => list.map((item, i) => (i === index ? { ...item, enabled: e.target.checked } : item))) }),
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, 'aria-label': `Delete webhook ${index + 1}`, onClick: () => setHooks(list => list.filter((_, i) => i !== index)) }, 'Delete'),
            ),
            h('div', { className: 'flex min-w-0 flex-wrap items-center gap-3' },
              ['task/moved', 'case/failed', 'gate/blocked', 'agent/failed', 'regression/finished'].map(name => h(CheckField, {
                key: name,
                checked: (hook.events ?? []).includes(name),
                onChange: e => setHooks(list => list.map((item, i) => (i === index
                  ? { ...item, events: e.target.checked ? Array.from(new Set([...(item.events ?? []), name])) : (item.events ?? []).filter(x => x !== name) }
                  : item))),
              }, name)),
              (hook.events ?? []).length === 0
                ? h('span', { className: HINT }, 'None checked = subscribe to all events')
                : null,
            ),
          )),
        ),
      hooks.length === 0 ? null : h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveHooks() }, 'Save webhook'),
      ),
    ),
    h('div', { className: SECTION, 'data-section': 'test-envs' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 }, h('div', { className: SECTION_TITLE }, 'Test environments')),
        h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => setDraft({ name: '', baseUrl: '' }) }, 'Add environment'),
      ),
      envs.length === 0
        ? h(EmptyState, { title: 'No environments yet. Relative URLs in API test cases are appended to the baseUrl configured here.' })
        : h('div', { className: 'flex min-w-0 flex-col' }, envs.map(envRow)),
    ),
    h('div', { className: SECTION, 'data-section': 'constraints' },
      h('div', { className: SECTION_TITLE }, 'Execution constraints'),
      fieldOf(h, 'Allowed domains (comma separated, *.example.com supported)',
        h(TextField, { value: hosts, placeholder: '127.0.0.1, localhost, test.example.com', onChange: event => setHosts(event.target.value) })),
      fieldOf(h, 'Per-test-case timeout (ms)',
        h(TextField, { value: timeoutText, onChange: event => setTimeoutText(event.target.value) })),
      h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveHosts() }, busy ? 'Saving…' : 'Save constraints'),
      ),
      note === null ? null : h('div', { className: OK, role: 'status' }, note),
      error === null ? null : h('div', { className: ERR, role: 'alert' }, error),
    ),
  )
}

/** 通知升级：通道连续失败达到阈值时，往另一个群发一条，别和日常通知混在一起。 */
export function EscalatePanel({ config, onChanged }) {
  const { h, React, api, TextField } = client()
  const feishu = config.feishu ?? {}
  const [hook, setHook] = React.useState('')
  const [after, setAfter] = React.useState(String(feishu.escalateAfter ?? 3))
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const save = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      const payload = {}
      if (String(hook ?? '').trim() !== '') payload.escalateWebhook = String(hook).trim()
      payload.escalateAfter = Number(after) || 3
      await api('/config', { feishu: payload })
      setHook('')
      setNote('Saved: send one message to the escalation group after ' + (Number(after) || 3) + ' consecutive failures')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  return h('div', { className: PANE, style: { marginTop: 16 }, 'data-panel': 'people-escalate' },
    h('div', { className: SECTION, 'data-section': 'escalate' },
      h('div', { className: SECTION_TITLE }, 'Notification escalation'),
      fieldOf(h, 'Escalation group Webhook',
        h(TextField, {
          value: hook,
          placeholder: feishu.escalateWebhookSet === true ? 'Set (leave empty to keep unchanged)' : 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
          onChange: event => setHook(event.target.value),
        })),
      fieldOf(h, 'Escalate after N consecutive failures',
        h(TextField, { style: { width: 90 }, value: after, onChange: event => setAfter(event.target.value) }),
        'When the same channel fails this many times in a row, a message is sent to the escalation group'),
      h('div', { className: HINT }, 'When any of Feishu notifications, GitLab, Drive archive or code isolation fails consecutively up to the threshold, one message is sent to the escalation group only at the moment the threshold is crossed, containing the channel, failure count and latest error.'),
      h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save escalation settings'),
      ),
      note === null ? null : h('div', { className: OK, role: 'status' }, note),
      error === null ? null : h('div', { className: ERR, role: 'alert' }, error),
    ),
  )
}

/** 部署环境：只用于登记「版本上过哪个环境」，平台不触发任何部署。 */
export function EnvironmentsPanel({ config, onChanged }) {
  const { h, React, api, toast, TextField, SelectField, CheckField } = client()
  const [rows, setRows] = React.useState(() => (config.environments ?? []).map(env => ({ id: env.id, name: env.name, kind: env.kind, note: env.note })))
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [rulesNote, setRulesNote] = React.useState(null)
  /* 发布准入：成功/失败要分开显示 —— 以前失败也写进绿色那行，看起来像保存成功了。 */
  const saveRules = async patch => {
    setRulesNote(null)
    try {
      await api('/config', { releaseRules: patch })
      setRulesNote({ ok: true, text: 'Release admission updated' })
      await onChanged()
    } catch (cause) {
      setRulesNote({ ok: false, text: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const addRow = () => setRows(list => (list.length >= 12 ? list : [...list, { id: '', name: '', kind: 'other', note: '' }]))
  const setRow = (index, patch) => setRows(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  const dropRow = index => setRows(list => list.filter((row, i) => i !== index))
  const save = async () => {
    setBusy(true); setNote(null); setError(null)
    try {
      const payload = rows
        .map(row => ({ ...row, name: String(row.name ?? '').trim() }))
        .filter(row => row.name !== '')
      if (payload.length === 0) throw new Error('Keep at least one environment, otherwise deployment records have nowhere to attach')
      await api('/config', { environments: payload })
      setNote(`Saved ${payload.length} environments`); toast(`Saved ${payload.length} environments`)
      await onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return h('div', { className: PANE, 'data-panel': 'people-environments' },
    h('div', { className: SECTION, 'data-section': 'environments' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Deployment environments'),
          h('div', { className: DESC }, 'Record only, never triggers'),
        ),
      ),
      h('div', { className: HINT }, 'These environments only leave a trace on releases: who put which release into which environment and when. The platform never calls any deploy script, webhook or CI; deployment is still done by people or your own pipeline.'),
      rows.length === 0
        ? h(EmptyState, { title: 'No environments yet. Keep at least one, otherwise deployment records have nowhere to attach.' })
        : h('div', { className: 'flex min-w-0 flex-col gap-3' }, rows.map((row, index) => h('div', { key: `env-${index}`, className: 'flex min-w-0 flex-wrap items-end gap-2', 'data-deploy-env-row': '' },
          h('div', { className: FIELD, style: { flex: 1 } },
            h('div', { className: LABEL }, 'Name'),
            h(TextField, {
              value: row.name, placeholder: 'e.g. Staging', 'aria-label': `Name of environment ${index + 1}`,
              onChange: event => setRow(index, { name: event.target.value }),
            }),
          ),
          h('div', { className: FIELD, style: { flex: '0 0 120px' } },
            h('div', { className: LABEL }, 'Type'),
            h(SelectField, {
              size: 'md',
              value: row.kind,
              'aria-label': `Type of environment ${index + 1}`,
              onChange: event => setRow(index, { kind: event.target.value }),
            }, ['dev', 'staging', 'prod', 'other'].map(kind => h('option', { key: kind, value: kind }, kind))),
          ),
          h('div', { className: FIELD, style: { flex: 2 } },
            h('div', { className: LABEL }, 'Description'),
            h(TextField, {
              value: row.note, placeholder: 'e.g. Last stop before go-live', 'aria-label': `Description of environment ${index + 1}`,
              onChange: event => setRow(index, { note: event.target.value }),
            }),
          ),
          h(Button, { variant: 'danger', size: 'sm', 'aria-label': `Delete environment ${index + 1}`, onClick: () => dropRow(index), 'data-danger': '1' }, 'Delete'),
        ))),
      h('div', { className: ROW },
        h(Button, { variant: 'secondary', size: 'sm', onClick: addRow, disabled: rows.length >= 12 }, 'Add environment'),
      ),
      h('div', { className: HINT }, 'The id is generated from the name once and then fixed: renaming does not break existing deployment records; for a deleted environment, history records show the id instead of the name.'),
      h('div', { className: ROW_END },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save environment'),
      ),
      note === null ? null : h('div', { className: OK, role: 'status' }, note),
      error === null ? null : h('div', { className: ERR, role: 'alert' }, error),
      h('div', { className: 'flex min-w-0 flex-col gap-2 border-t border-separator-border pt-3' },
        h('div', { className: LABEL }, 'Release admission (checked on release; if unmet you must "force release" and give a reason)'),
        h(CheckField, {
          checked: (config.releaseRules?.requireStaging ?? false) === true,
          onChange: event => void saveRules({ requireStaging: event.target.checked }),
        }, 'A deployment must be recorded in the "Staging" environment before release'),
        h(CheckField, {
          checked: (config.releaseRules?.requireRequirementSignoff ?? false) === true,
          onChange: event => void saveRules({ requireRequirementSignoff: event.target.checked }),
        }, 'All linked requirements must be signed off for acceptance'),
        h('div', { className: HINT }, 'Both are unchecked by default: when unchecked, release only looks at the gates, not whether you went through staging or whether sign-off is needed.'),
        rulesNote === null ? null : h('div', { className: rulesNote.ok === true ? OK : ERR, role: rulesNote.ok === true ? 'status' : 'alert', 'data-release-rules-note': rulesNote.ok === true ? 'ok' : 'error' }, rulesNote.text),
      ),
    ),
  )
}
