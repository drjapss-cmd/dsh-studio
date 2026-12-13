/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'flex min-w-0 flex-col gap-1' // ×8
/* Settings panels lifted out of client.src.js; shared handles come from the studio context.
 *
 * 面板内部已经全部换成 BoardUI（Tailwind v4 token + 4px 档位），不再用手写类：
 *   - 分区 = 卡片：rounded-xl + border-separator-border + bg-background-primary-default + p-4
 *   - 小节标题 text-title-2-semibold、说明 text-caption-1-regular text-text-tertiary
 *   - 行 = 分隔线（1px + 末行去掉），动作用 BoardUI Button，状态用 Chip
 *   - 审计日志用官方 Table + Pagination（真 <table> 语义，键盘可达）
 *   - 空态用 boardui/empty-state
 *
 * 最外层容器是纯 Tailwind（设置页外壳已迁 BoardUI），不再借旧的 panel 类过渡。
 * 探针靠 data-* 钩子（data-design-gate / data-review-gate / data-case-gate / data-isolation-warning），
 * 不依赖样式类名。
 */

import { statusDot, uiIcon } from '../icons.js'
import { ROLE_LABEL, ACCESS_ROLE_OPTIONS, STRATEGIES, ROUTE_LABEL } from '../labels.js'
import { buildRoster, filterRoster } from '../roster.js'
import { fmtTime } from '../format.js'
import { client } from '../context.js'
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from '../../components/base/table/table'
import { Pagination } from '../../components/base/pagination/pagination'
import { Button } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'

const PANE = 'flex min-w-0 flex-col gap-3'
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = 'flex flex-wrap items-start justify-between gap-3'
/* 区块标题以前和页面标题同为 20px：两级一样大，读者分不出层级。现在与其它页的 PANEL_HEAD 同一档。 */
const SECTION_TITLE = 'text-body-2-medium text-text-primary'
const DESC = 'text-caption-1-regular text-text-tertiary'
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
const KV_ROW = 'flex min-w-0 items-baseline justify-between gap-3 border-b border-dashed border-separator-border py-1 last:border-b-0'

export function AccessPanel({ state, config, onChanged }) {
  const { h, sessionToken, api, apiBase, toast, currentUser, confirmDialog, TextField, ChipField, CheckField, SwitchToggle, SelectField , React } = client()
  const access = config.access ?? { enabled: false, members: [] }
  const audit = state.audit ?? []
  const [draft, setDraft] = React.useState({ name: '', role: 'member' })
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState(null)
  const [onlyBy, setOnlyBy] = React.useState('')
  const [onlyFailed, setOnlyFailed] = React.useState(false)
  const [queryText, setQueryText] = React.useState('')
  // 审计日志原来一次铺 120 行（600+ DOM 节点）。分页后每页 50 行。
  const [auditPage, setAuditPage] = React.useState(1)

  const act = async (path, body) => {
    setBusy(true); setNote(null)
    try {
      await api(path, body)
      await onChanged()
    } catch (cause) {
      { const detail = cause instanceof Error ? cause.message : String(cause); setNote(detail); toast(detail, 'error') }
    } finally { setBusy(false) }
  }

  const addMember = async () => {
    const name = draft.name.trim()
    if (name === '') return
    await act('/access/save', { member: { name, role: draft.role } })
    setDraft({ name: '', role: 'member' })
  }

  /* 名单里有没有管理员：没有的话这份配置会自锁 —— 连「关掉成员权限」本身都会被 403
     （issue #241）。这里把判据和提示都摆出来，并给一个能救回来的按钮。 */
  const admins = (access.members ?? []).filter(member => member.role === 'admin')
  const lockedOut = access.enabled === true && admins.length === 0
  const people = Array.from(new Set(audit.map(item => item.by))).sort()
  const keyword = queryText.trim().toLowerCase()
  const matched = audit.filter(item => (onlyBy === '' || item.by === onlyBy)
    && (onlyFailed === false || item.ok === false)
    && (keyword === '' || `${ROUTE_LABEL[item.route] ?? item.route} ${item.by} ${item.summary}`.toLowerCase().includes(keyword)))
  const AUDIT_PAGE_SIZE = 25
  const rows = matched.slice(0, 500)
  const auditTotalPages = Math.max(1, Math.ceil(rows.length / AUDIT_PAGE_SIZE))
  const auditCurrent = Math.min(auditPage, auditTotalPages)
  const pageRows = rows.slice((auditCurrent - 1) * AUDIT_PAGE_SIZE, auditCurrent * AUDIT_PAGE_SIZE)

  // 走服务端导出：http 页面里的 blob 下载会被 Chrome 拦，服务端 Content-Disposition 才稳
  const exportCsv = () => {
    const params = new URLSearchParams({
      by: onlyBy, q: queryText.trim(), failed: onlyFailed ? '1' : '0',
      token: sessionToken() ?? '',
    })
    const anchor = document.createElement('a')
    anchor.href = `${apiBase}/audit/export.csv?${params.toString()}`
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    toast(`Exporting ${matched.length} audit records`)
  }

  return h('div', { className: PANE, 'data-panel': 'governance-access' },
    /* 宽屏两栏：成员 380px + 审计占满剩余。原来两段竖着排，一页 10 个成员就把审计日志推到 2000px 外。 */
    h('div', { className: 'grid min-w-0 gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]' },
    h('div', { className: SECTION, 'data-section': 'members' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Member permissions'),
          h('div', { className: DESC }, access.enabled === true
            ? 'Enabled: write actions require an identified user; delete / configure / release require an admin.'
            : 'Not enabled: everyone is an admin (single-machine use).'),
        ),
        h(ChipField, { variant: 'gray' }, `Current identity: ${currentUser()}`),
      ),
      h(SwitchToggle, {
        checked: access.enabled === true,
        disabled: busy,
        label: 'Enable member permissions',
        onChange: event => void act('/access/save', { enabled: event.target.checked }),
      }),
      access.enabled === true && (access.members ?? []).length === 0
        ? h('div', { className: ERR, role: 'alert' }, 'Enabled but the list is empty: nobody outside the list can make changes. Add yourself first.')
        : null,
      lockedOut
        ? h('div', { className: ERR, role: 'alert', 'data-access-locked-out': '' },
          'Enabled, but the list has **no admin**: all write actions (including turning this switch off) will be blocked.',
          h('div', { className: 'mt-2' },
            h(Button, {
              variant: 'primary', size: 'sm', disabled: busy,
              onClick: () => void act('/access/save', { member: { name: currentUser(), role: 'admin' } }),
            }, `Make "${currentUser()}" an admin`)),
          h('div', { className: HINT }, 'If the button above is also blocked (panel not opened on this machine), sign in once via the header "Sign in → Local super admin".'))
        : null,
      access.enabled === true
        ? h(SwitchToggle, {
            checked: (access.agents ?? 'inherit') === 'inherit',
            disabled: busy,
            label: 'AI Experts are also bound by this list',
            onChange: event => void act('/access/save', { agents: event.target.checked ? 'inherit' : 'bypass' }),
          })
        : null,
      access.enabled === true
        ? h('div', { className: HINT }, (access.agents ?? 'inherit') === 'inherit'
            ? 'When Experts call tools, permissions are judged by the same list: Read-only Experts can only view, Members can work, and only Admins can change configuration. Experts not on the list are blocked, so remember to add them below.'
            : 'Exempt: Expert tool calls are not limited by the list but are still audited. Suited to teams that "leave it all to AI".')
        : null,
      (access.members ?? []).length === 0
        ? h(EmptyState, { title: 'No members yet.' })
        : h('div', { className: 'flex min-w-0 flex-col' }, (access.members ?? []).map(member => h('div', {
          key: member.name,
          className: LISTROW,
          'data-member-row': '',
        },
          h('div', { className: LISTROW_MAIN },
            h('div', { className: LISTROW_TITLE },
              h('span', { className: 'min-w-0 truncate' }, member.name),
              member.name === currentUser() ? h(ChipField, { variant: 'soft' }, 'Me') : null,
            ),
            h('div', { className: HINT }, (ACCESS_ROLE_OPTIONS.find(item => item.id === member.role) ?? ACCESS_ROLE_OPTIONS[1]).hint),
          ),
          h('div', { className: LISTROW_ACTIONS },
            h(SelectField, {
              size: 'md',
              value: member.role, disabled: busy,
              'aria-label': `Role of member ${member.name}`,
              onChange: event => void act('/access/save', { member: { name: member.name, role: event.target.value } }),
            }, ACCESS_ROLE_OPTIONS.map(option => h('option', { key: option.id, value: option.id }, option.label))),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void act('/access/delete', { name: member.name }) }, 'Remove'),
          ),
        ))),
      h('div', { className: ROW },
        h(TextField, {
          placeholder: 'Member name (same as the header "I am…")', 'aria-label': 'New member name', value: draft.name,
          style: { flex: '1 1 200px' },
          onChange: event => setDraft({ ...draft, name: event.target.value }),
        }),
        h(SelectField, {
          size: 'md',
          value: draft.role, style: { flex: '0 0 130px' }, 'aria-label': 'New member role',
          onChange: event => setDraft({ ...draft, role: event.target.value }),
        }, ACCESS_ROLE_OPTIONS.map(option => h('option', { key: option.id, value: option.id }, option.label))),
        h(Button, { variant: 'primary', size: 'sm', disabled: busy || draft.name.trim() === '', onClick: () => void addMember() }, 'Add member'),
      ),
      note !== null ? h('div', { className: ERR, role: 'alert' }, note) : null,
    ),
    h('div', { className: SECTION, 'data-section': 'audit' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Audit log'),
          h('div', { className: DESC }, `Showing ${rows.length} / matched ${matched.length} / total ${audit.length}`),
        ),
        h('div', { className: ROW },
          h(TextField, {
            placeholder: 'Search action / person / details', 'aria-label': 'Search audit log',
            value: queryText, style: { width: 170 },
            onChange: event => setQueryText(event.target.value),
          }),
          h(SelectField, {
            size: 'md',
            value: onlyBy === '' ? '__all__' : onlyBy, style: { minWidth: 150 }, 'aria-label': 'Filter by actor',
            onChange: event => setOnlyBy(event.target.value === '__all__' ? '' : event.target.value),
          },
            h('option', { value: '__all__' }, 'Everyone'),
            people.map(name => h('option', { key: name, value: name }, name))),
          h(CheckField, { checked: onlyFailed, onChange: event => setOnlyFailed(event.target.checked) }, 'Failures only'),
          h(Button, {
            variant: 'ghost', size: 'sm', disabled: busy,
            onClick: async () => { if (await confirmDialog('Clear the audit log? All operation records will be gone.', { title: 'Clear audit log', danger: true, okText: 'Clear' })) void act('/audit/clear', {}) },
          }, 'Clear'),
          h(Button, {
            variant: 'secondary', size: 'sm', disabled: matched.length === 0, onClick: exportCsv,
            title: 'Export the current filter result as CSV (opens directly in Excel)',
          }, 'Export CSV'),
        ),
      ),
      rows.length === 0
        ? h(EmptyState, { title: audit.length === 0
          ? 'No records yet. A write action will show up here.'
          : 'No records match the filter. Clear the keyword or try another person.' })
        : h('div', { className: 'flex min-w-0 flex-col gap-3' },
          // 官方 Table：真 <table> 语义（表头可被屏幕阅读器读到、行可用键盘导航），
          // 替代原来 120 个审计行 div 平铺。
          h(Table, { key: 'table', size: 'sm', 'aria-label': 'Audit log' },
            h(TableHeader, null,
              h(TableColumn, { id: 'time', isRowHeader: true }, 'Time'),
              h(TableColumn, { id: 'by' }, 'Actor'),
              h(TableColumn, { id: 'what' }, 'Action'),
              h(TableColumn, { id: 'detail' }, 'Details'),
              h(TableColumn, { id: 'status' }, 'Result'),
            ),
            h(TableBody, null,
              pageRows.map(item => h(TableRow, { key: item.id, id: item.id, 'data-ok': item.ok ? '1' : '0', 'data-audit-row': item.id },
                h(TableCell, null, fmtTime(item.at)),
                h(TableCell, null, item.by),
                h(TableCell, null, ROUTE_LABEL[item.route] ?? item.route),
                h(TableCell, null, item.summary),
                h(TableCell, null, item.ok ? 'Success' : `Failed ${item.status}`),
              )),
            ),
          ),
          auditTotalPages > 1
            ? h('div', { key: 'pager', className: ROW_END },
              h(Pagination, {
                page: auditCurrent,
                totalPages: auditTotalPages,
                onChange: next => setAuditPage(next),
                'aria-label': 'Audit log pagination',
                previousLabel: 'Previous page',
                nextLabel: 'Next page',
              }))
            : null,
        ),
    ),
    ),
  )
}

export function ColumnsPanel({ state, onChanged }) {
  const { h, sessionToken, api, toast, currentUser, confirmDialog, TextField, TextAreaField, ChipField, CheckField, SwitchToggle, SelectField , React } = client()
  const config = state.config
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  /* 缺陷 SLA（小时）与默认验收模板：与闸门同一页，因为它们都决定「卡怎么被收口」。 */
  const [slaDraft, setSlaDraft] = React.useState(() => ({
    p0: String(config.sla?.p0 ?? 4),
    p1: String(config.sla?.p1 ?? 24),
    p2: String(config.sla?.p2 ?? 72),
    p3: String(config.sla?.p3 ?? 168),
  }))
  const [slaNote, setSlaNote] = React.useState(null)
  const [templateDraft, setTemplateDraft] = React.useState(() => ({
    dev: (config.templates?.dev ?? []).join('\n'),
  }))
  const [templateNote, setTemplateNote] = React.useState(null)
  const saveSla = async () => {
    setBusy(true); setError(null); setSlaNote(null)
    try {
      const patch = {}
      for (const level of ['p0', 'p1', 'p2', 'p3']) {
        const value = Number(slaDraft[level])
        if (Number.isFinite(value) && value > 0) patch[level] = Math.round(value)
      }
      const out = await api('/config', { sla: patch })
      const saved = out?.state?.config?.sla ?? patch
      setSlaDraft({ p0: String(saved.p0), p1: String(saved.p1), p2: String(saved.p2), p3: String(saved.p3) })
      setSlaNote('Saved: overdue is now computed with the new limits')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveTemplates = async () => {
    setBusy(true); setError(null); setTemplateNote(null)
    try {
      const items = String(templateDraft.dev ?? '').split('\n').map(line => line.trim()).filter(line => line !== '').slice(0, 12)
      const out = await api('/config', { templates: { ...(config.templates ?? {}), dev: items } })
      const saved = out?.state?.config?.templates?.dev ?? items
      setTemplateDraft({ dev: saved.join('\n') })
      setTemplateNote(`Saved: new Dev cards will now include ${saved.length} items`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const [openFor, setOpenFor] = React.useState(null)
  const [query, setQuery] = React.useState('')
  const statuses = state.statuses ?? []
  const roster = React.useMemo(() => buildRoster(config), [config])

  const membersOf = status => {
    const owner = config.columns?.[status]
    if (owner === undefined || owner === null) return []
    if (Array.isArray(owner.members)) return owner.members
    if (owner.kind === 'none') return []
    return [{ kind: owner.kind, id: owner.id }]
  }
  const strategyOf = status => config.columns?.[status]?.strategy ?? 'round_robin'
  const labelOf = member => {
    if (member.kind === 'role') return ROLE_LABEL[member.id] ?? String(member.id ?? '')
    if (member.kind === 'team') {
      const team = (config.teams ?? []).find(entry => entry.id === member.id)
      return team === undefined ? String(member.id ?? '') : team.name
    }
    const expert = (config.experts ?? []).find(entry => entry.id === member.id)
    return expert === undefined ? String(member.id ?? '') : expert.name
  }
  // 设计闸门：开关 + 勾哪几列要拦。存的是 config.design，服务端 designGate() 用它。
  const gateColumns = Array.isArray(config.design?.columns) ? config.design.columns : ['dev']
  const saveDesign = async patch => {
    setBusy(true); setError(null)
    try {
      await api('/config', { design: { ...(config.design ?? {}), ...patch } })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  // 评审闸门：默认开（只有显式 false 才算关）。存 config.reviewGate，服务端 quality.js 的 reviewGate() 用它。
  const reviewColumns = Array.isArray(config.reviewGate?.columns) && config.reviewGate.columns.length > 0 ? config.reviewGate.columns : ['test']
  const reviewEnabled = config.reviewGate?.enabled !== false
  const saveReview = async patch => {
    setBusy(true); setError(null)
    try {
      await api('/config', { reviewGate: { ...(config.reviewGate ?? {}), ...patch } })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  // 用例闸门：代码/测试类的卡一条用例都没有时不许收口（默认开）。存 config.caseGate，服务端 executor.js 用它。
  const caseGateEnabled = config.caseGate?.enabled !== false
  const saveCaseGate = async enabled => {
    setBusy(true); setError(null)
    try {
      await api('/config', { caseGate: { ...(config.caseGate ?? {}), enabled } })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  /* 三层测试闸门（单独一个开关）：代码类卡上单元/集成/端到端每条线要么有可执行用例，
     要么在测试计划里写明「不适用 + 理由」。存量卡补齐前会拦，想先放行就关这一条。 */
  const tierGateEnabled = config.caseGate?.tiers !== false
  const saveTierGate = async tiers => {
    setBusy(true); setError(null)
    try {
      await api('/config', { caseGate: { ...(config.caseGate ?? {}), tiers } })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  /* 拆卡闸门：功能点没有可判定验收条件时不许拆（产品这一棒的质量底线）。 */
  const acceptanceGateEnabled = config.requirementGate?.requireAcceptance !== false
  const saveAcceptanceGate = async requireAcceptance => {
    setBusy(true); setError(null)
    try {
      await api('/config', { requirementGate: { ...(config.requirementGate ?? {}), requireAcceptance } })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const toggleGateColumn = id => {
    const next = gateColumns.includes(id) ? gateColumns.filter(item => item !== id) : [...gateColumns, id]
    void saveDesign({ columns: next })
  }
  const save = async (status, members, strategy) => {
    setBusy(true); setError(null)
    try {
      /* 改列负责人不只是改配置：列 owner 一旦能解析，下一轮 tick（5 秒后）就把存量卡派出去。
         先 dryRun 问一次「会让哪些卡被带走」，有就让人确认；真落库后再把结果写在面板上
         （issue #149 现象二：调组织架构本身就有业务后果）。 */
      const preview = await api('/columns/save', { status, members, strategy, dryRun: true })
      const affected = preview?.affected
      const count = Number(affected?.cards?.filter(card => card.willDispatch).length ?? 0)
      if (count > 0) {
        const title = statuses.find(column => column.id === status)?.label ?? status
        const ok = await confirmDialog(
          preview.warning || `This change will cause ${count} cards to be dispatched to the new owner in the next auto-dispatch round`,
          { title: `Change owner of "${title}"`, okText: `Continue (will dispatch ${count})` },
        )
        if (ok !== true) { setBusy(false); return }
      }
      const out = await api('/columns/save', { status, members, strategy })
      const dispatched = Number(out?.affected?.cards?.filter(card => card.willDispatch).length ?? 0)
      setNotice(dispatched > 0
        ? `Saved: the next auto-dispatch round will dispatch ${dispatched} cards (${out.affected.cards.filter(card => card.willDispatch).slice(0, 5).map(card => card.code || card.id).join(', ')}${dispatched > 5 ? ', etc.' : ''})`
        : 'Saved')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const add = (status, item) => {
    const kind = item.key.startsWith('t:') ? 'team' : item.key.startsWith('r:') ? 'role' : 'expert'
    const id = item.key.slice(2)
    const current = membersOf(status)
    if (current.some(member => member.kind === kind && member.id === id)) { return }
    setQuery('')
    void save(status, [...current, { kind, id }], strategyOf(status))
  }
  const remove = (status, index) => void save(status, membersOf(status).filter((_, i) => i !== index), strategyOf(status))

  return h('div', { className: PANE, 'data-panel': 'governance-columns' },
    h('div', { className: SECTION, 'data-section': 'gates' },
      h('div', { className: SECTION_TITLE }, 'Dispatch gates'),
      h('div', { className: HINT }, 'Design gate: when on, the design must pass review before a card enters the columns selected below (can be overridden at acceptance).'),
      h('div', { className: ROW },
        h(Button, {
          variant: config.design?.enabled !== false ? 'primary' : 'secondary', size: 'sm',
          disabled: busy, 'data-design-gate': config.design?.enabled !== false ? 'on' : 'off',
          onClick: () => void saveDesign({ enabled: config.design?.enabled === false }),
        }, config.design?.enabled !== false ? 'Design gate: on' : 'Design gate: off'),
        statuses.map(column => h(Button, {
          key: 'gate-' + column.id,
          variant: gateColumns.includes(column.id) ? 'primary' : 'secondary', size: 'sm',
          disabled: busy,
          onClick: () => toggleGateColumn(column.id),
        }, column.label ?? column.id)),
      ),
      h('div', { className: HINT },
        'Review gate: code review must have a conclusion before a card enters "In Test" (on by default). Turning it off means cards can skip review and go straight to testing —',
        'this page will show "off" and the top of the board will show a notice, so it does not look protected.'),
      h('div', { className: ROW },
        h(Button, {
          variant: reviewEnabled ? 'primary' : 'secondary', size: 'sm',
          disabled: busy, 'data-review-gate': reviewEnabled ? 'on' : 'off',
          onClick: () => void saveReview({ enabled: !reviewEnabled }),
        }, reviewEnabled ? 'Review gate: on' : 'Review gate: off'),
        statuses.map(column => h(Button, {
          key: 'rgate-' + column.id,
          variant: reviewColumns.includes(column.id) ? 'primary' : 'secondary', size: 'sm',
          disabled: busy,
          onClick: () => void saveReview({ columns: reviewColumns.includes(column.id) ? reviewColumns.filter(item => item !== column.id) : [...reviewColumns, column.id] }),
        }, column.label ?? column.id)),
      ),
      h('div', { className: HINT },
        'Test case gate: code/test cards (Dev / QA / bug) with no test case at all cannot be closed (on by default).',
        'Turning it off means such cards can reach acceptance with zero cases — on a real machine, 6 of 20 cards that reached acceptance had zero cases, with a 91% first-pass gate rate.'),
      h('div', { className: ROW },
        h(Button, {
          variant: caseGateEnabled ? 'primary' : 'secondary', size: 'sm',
          disabled: busy, 'data-case-gate': caseGateEnabled ? 'on' : 'off',
          onClick: () => void saveCaseGate(!caseGateEnabled),
        }, caseGateEnabled ? 'Test case gate: on' : 'Test case gate: off'),
      ),
      h('div', { className: HINT },
        'Three-tier test gate: on code/test cards, each of unit / integration / end-to-end must either have an executable case or state "N/A + reason" on the card "Test" tab; a missing tier blocks closing (on by default).',
        'Existing cards are blocked first: add cases or explain which tier cannot be verified, then proceed.'),
      h('div', { className: ROW },
        h(Button, {
          variant: tierGateEnabled ? 'primary' : 'secondary', size: 'sm',
          disabled: busy, 'data-tier-gate': tierGateEnabled ? 'on' : 'off',
          onClick: () => void saveTierGate(!tierGateEnabled),
        }, tierGateEnabled ? 'Three-tier test gate: on' : 'Three-tier test gate: off'),
      ),
      h('div', { className: HINT },
        'Card-split gate: every feature point of a requirement needs at least one **verifiable** acceptance criterion (input/action + observable result), otherwise it cannot be split into cards (on by default).',
        'For a card without acceptance criteria, Dev can only guess and QA can only invent, so later gates spin idly.'),
      h('div', { className: ROW },
        h(Button, {
          variant: acceptanceGateEnabled ? 'primary' : 'secondary', size: 'sm',
          disabled: busy, 'data-requirement-gate': acceptanceGateEnabled ? 'on' : 'off',
          onClick: () => void saveAcceptanceGate(!acceptanceGateEnabled),
        }, acceptanceGateEnabled ? 'Card-split acceptance criteria gate: on' : 'Card-split acceptance criteria gate: off'),
      ),
      error !== null ? h('div', { className: ERR, role: 'alert' }, error) : null,
    ),
    /* 缺陷 SLA 与默认验收模板：后端早就有（config.sla / config.templates），但没入口，
       想改只能 curl /config。SLA 决定工作台的「缺陷超时」，模板决定新建卡带哪些验收清单。 */
    h('div', { className: SECTION, 'data-section': 'sla-templates' },
      h('div', { className: SECTION_TITLE }, 'Bug SLA and default acceptance checklist'),
      h('div', { className: DESC }, 'SLA = time limit to fix a bug (hours); overdue items are marked red on the Dashboard and card. The default acceptance checklist is the set of items added automatically to new Dev cards, one per line (up to 12).'),
      h('div', { className: ROW },
        ['p0', 'p1', 'p2', 'p3'].map(level => h('div', { key: level, className: C1, style: { flex: '0 1 120px' } },
          h('label', { className: 'text-caption-2-medium text-text-secondary' }, `${level.toUpperCase()}: fix within (hours)`),
          h(TextField, {
            'aria-label': `${level.toUpperCase()} bug time limit (hours)`,
            type: 'number',
            value: slaDraft[level],
            onChange: e => setSlaDraft({ ...slaDraft, [level]: e.target.value }),
          }),
        )),
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveSla() }, 'Save SLA'),
      ),
      slaNote === null ? null : h('div', { className: OK, role: 'status', 'data-sla-note': '' }, slaNote),
      h('div', { className: C1 },
        h('label', { className: 'text-caption-2-medium text-text-secondary' }, 'Default acceptance checklist for Dev cards'),
        h(TextAreaField, {
          rows: 3,
          'aria-label': 'Default acceptance checklist for Dev cards',
          placeholder: 'One per line, e.g.: changed APIs have executable test cases',
          value: templateDraft.dev,
          onChange: e => setTemplateDraft({ ...templateDraft, dev: e.target.value }),
        }),
        h('div', { className: ROW },
          h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveTemplates() }, 'Save template'),
          templateNote === null ? null : h('div', { className: HINT, role: 'status', 'data-template-note': '' }, templateNote),
        ),
      ),
    ),
    notice !== null ? h('div', { className: OK, role: 'status', 'data-column-notice': '1' }, notice) : null,
    h('div', { className: SECTION, 'data-section': 'column-owners' },      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Who owns each column'),
          h('div', { className: DESC }, 'Assigning a "role slot" is recommended: on dispatch an Expert is picked automatically by business domain (e.g. a payments product manager); you can also assign an Expert or a Team. A column can have several owners (candidate pool); with none, cards stay put waiting to be claimed.'),
        ),
      ),
      statuses.map(column => {
        const members = membersOf(column.id)
        const strategy = strategyOf(column.id)
        return h('div', {
          key: column.id,
          className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-separator-border p-3',
          'data-column-row': column.id,
        },
          h('div', { className: ROW },
            h('span', { className: 'min-w-0 text-body-2-semibold text-text-primary' }, column.label ?? column.id),
            members.length === 0
              ? h('span', { className: HINT }, 'Waiting to be claimed (no auto-dispatch)')
              : members.map((member, index) => h(ChipField, { variant: 'gray', key: `${member.kind}:${member.id}` },
                labelOf(member),
                h(Button, {
                  variant: 'ghost', size: 'xs', title: 'Remove from candidates',
                  'aria-label': `Remove ${labelOf(member)} from the candidates of ${column.label ?? column.id}`,
                  disabled: busy,
                  onClick: () => remove(column.id, index),
                }, '×'),
              )),
            h('div', { className: 'ml-auto flex min-w-0 flex-wrap items-center gap-2' },
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: busy,
                onClick: () => { setQuery(''); setOpenFor(current => current === column.id ? null : column.id) },
              }, openFor === column.id ? 'Collapse' : 'Add candidate'),
              members.length >= 2
                ? h(SelectField, {
                  size: 'md',
                  value: strategy, disabled: busy, style: { width: 240 },
                  'aria-label': `Dispatch policy of ${column.label ?? column.id}`,
                  onChange: e => void save(column.id, members, e.target.value),
                }, STRATEGIES.map(entry => h('option', { key: entry.id, value: entry.id }, entry.label)))
                : null,
            ),
          ),
          openFor === column.id
            ? h('div', { className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-separator-border bg-background-secondary-default p-2' },
              h(TextField, {
                autoFocus: true, value: query,
                placeholder: 'Search Experts or Teams; click to add as a candidate',
                onChange: e => setQuery(e.target.value),
              }),
              h('div', { className: 'flex max-h-56 min-w-0 flex-col overflow-y-auto' },
                filterRoster(roster, query).length === 0
                  ? h(EmptyState, { title: 'No matching Experts or Teams' })
                  : filterRoster(roster, query).map(item => h(Button, {
                    key: item.key, variant: 'ghost', size: 'sm',
                    onClick: () => add(column.id, item),
                  }, item.icon === undefined ? null : uiIcon(h, item.icon), h('span', null, item.name), h('span', { className: 'text-caption-1-regular text-text-tertiary' }, item.hint))),
              ),
            )
            : null,
        )
      }),
    ),
  )
}

/** 数据与备份：看台账存在哪、密钥在哪，以及回滚到某个快照。 */
export function StoragePanel({ state, onChanged }) {
  const { h, sessionToken, api, toast, currentUser, confirmDialog, TextField, ChipField, CheckField, SwitchToggle, SelectField , React } = client()
  const [info, setInfo] = React.useState(state.storage ?? null)
  const [snapshots, setSnapshots] = React.useState([])
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  /* 种子包：把当前专家/技能/列负责人/模板带走（不含密钥），或把别处的导回来。 */
  const [seedNote, setSeedNote] = React.useState(null)
  const [seedBusy, setSeedBusy] = React.useState(false)

  const load = React.useCallback(() => {
    api('/snapshots')
      .then(out => {
        setInfo(out.storage ?? null)
        setSnapshots(out.snapshots ?? [])
        setError(null)
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [])

  React.useEffect(() => { load() }, [load, state.revision])

  const restore = async id => {
    if (!(await confirmDialog(`Roll the board back to snapshot #${id}? The current version is saved as a copy first, so nothing is lost.`, { title: 'Roll back snapshot', okText: 'Roll back' }))) return
    setBusy(true)
    setNotice(null)
    api('/snapshot/restore', { id })
      .then(() => { setNotice(`Rolled back to snapshot #${id}`); load(); onChanged?.() })
      .catch(cause => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  const exportSeed = () => {
    setSeedBusy(true)
    api('/seed/export')
      .then(out => {
        const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' })
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = `dsh-studio-seed-${new Date().toISOString().slice(0, 10)}.json`
        link.click()
        URL.revokeObjectURL(link.href)
        setSeedNote(`Exported ${(out.experts ?? []).length} Experts / ${(out.skills ?? []).length} Skills`)
      })
      .catch(cause => setSeedNote('Export failed: ' + (cause instanceof Error ? cause.message : String(cause))))
      .finally(() => setSeedBusy(false))
  }
  const importSeed = async file => {
    setSeedBusy(true)
    setSeedNote(null)
    try {
      const seed = JSON.parse(await file.text())
      const out = await api('/seed/import', { mode: 'merge', seed })
      setSeedNote(`Imported: ${out.added ?? 0} added, ${out.skipped ?? 0} skipped`)
      load()
      onChanged?.()
    } catch (cause) {
      setSeedNote('Import failed: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setSeedBusy(false)
    }
  }

  const when = at => {
    const date = new Date(Number(at) || 0)
    return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
  }

  const kv = (label, value) => h('div', { className: KV_ROW },
    h('span', { className: LABEL }, label),
    h('b', { className: 'min-w-0 break-all text-body-2-medium text-text-primary' }, value),
  )

  return h('div', { className: PANE, 'data-panel': 'governance-storage' },
    h('div', { className: SECTION, 'data-section': 'ledger' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: SECTION_TITLE }, 'Ledger storage'),
        h(ChipField, { variant: 'gray', 'data-on': info?.engine === 'sqlite' ? '1' : '0' }, info?.engine === 'sqlite' ? 'SQLite' : 'Single file'),
      ),
      kv('Data file', info?.db ?? '—'),
      kv('Secrets file (600 permissions, plaintext never enters the ledger)', info?.secretsFile ?? '—'),
      kv('Retained snapshots', `${info?.snapshots ?? 0} / ${info?.snapshotLimit ?? 0}`),
      h('div', { className: HINT }, 'Every write first saves a snapshot in the same transaction, then updates the ledger; concurrent writes from multiple processes queue up (busy_timeout 5s) and never overwrite each other.'),
    ),
    h('div', { className: SECTION, 'data-section': 'seed' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: SECTION_TITLE }, 'Default Experts and Skills (seed)'),
        h(Button, { variant: 'secondary', size: 'sm', disabled: seedBusy, onClick: exportSeed, 'data-seed': 'export' }, 'Export'),
        h('label', { className: 'ds-btn ds-btn-ghost ds-btn-sm cursor-pointer', 'data-seed': 'import' }, 'Import',
          h('input', { type: 'file', accept: 'application/json', className: 'hidden', onChange: event => { const file = event.target.files?.[0]; if (file !== undefined) void importSeed(file); event.target.value = '' } })),
      ),
      h('div', { className: HINT }, 'Export does not include secrets; items with the same name are skipped and your edits are not overwritten.'),
      seedNote !== null ? h('div', { className: OK, role: 'status' }, seedNote) : null,
    ),
    h('div', { className: SECTION, 'data-section': 'snapshots' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Snapshots'),
          h('div', { className: DESC }, 'Before rollback the current version is saved as a copy, so nothing is lost'),
        ),
        h(Button, { variant: 'ghost', size: 'sm', onClick: load, disabled: busy }, 'Refresh'),
      ),
      notice !== null ? h('div', { className: OK, role: 'status' }, notice) : null,
      error !== null ? h('div', { className: ERR, role: 'alert' }, error) : null,
      snapshots.length === 0
        ? h(EmptyState, { title: info?.engine === 'sqlite' ? 'No snapshots yet.' : 'Single-file mode has no snapshots (single file is the fallback when this machine node does not support node:sqlite).' })
        : h('div', { className: 'flex min-w-0 flex-col' }, snapshots.map(item => h('div', { key: item.id, className: LISTROW, 'data-snapshot-row': '' },
          h('div', { className: LISTROW_MAIN },
            h('div', { className: LISTROW_TITLE }, `#${item.id} · rev ${item.revision}`),
            h('div', { className: HINT }, `${when(item.at)} · ${(item.bytes / 1024).toFixed(1)} KB`),
          ),
          h('div', { className: LISTROW_ACTIONS },
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => restore(item.id), 'data-warn': '1', title: 'Overwrite the current ledger with this snapshot; the current version is saved as a copy first' }, 'Roll back to this version'),
          ),
        ))),
    ),
  )
}

/** 集成健康：哪条通道在掉、什么时候掉的、还能不能补一次。 */
export function HealthPanel({ state, config, onChanged }) {
  const { h, sessionToken, api, apiBase, toast, currentUser, confirmDialog, TextField, ChipField, CheckField, SwitchToggle, SelectField , React } = client()
  const health = state.integrations ?? { channels: [], broken: 0 }
  const [busy, setBusy] = React.useState('')
  const [note, setNote] = React.useState(null)
  const firstRequirement = (state.requirements ?? []).find(item => (item.folder?.token ?? '') !== '')
  /* 派单锁与派单日志在 GET /agents（dispatcher.status()）里，**不在 /state**。
     以前这里读 state.agents，永远是 undefined —— 于是锁信息不显示、日志区永远写着
     「还没有派单日志」。改成挂载时拉一次，并给一个手动刷新入口。 */
  const [agents, setAgents] = React.useState({})
  const [concurrencyDraft, setConcurrencyDraft] = React.useState(() => String(config?.agents?.maxConcurrent ?? 2))
  const [concurrencyNote, setConcurrencyNote] = React.useState(null)
  const saveConcurrency = async () => {
    const value = Math.min(8, Math.max(1, Math.trunc(Number(concurrencyDraft)) || 1))
    setConcurrencyDraft(String(value))
    if (value === (Number(config?.agents?.maxConcurrent) || 2)) return
    try {
      await api('/config', { agents: { maxConcurrent: value } })
      setConcurrencyNote(`Saved: at most ${value} Experts run at the same time`)
      await onChanged()
      await loadAgents()
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause)
      setConcurrencyNote(detail)
      toast(detail, 'error')
    }
  }

  const loadAgents = React.useCallback(async () => {
    try {
      const out = await api('/agents')
      setAgents(out.ok === false ? {} : out)
    } catch { setAgents({}) }
  }, [api])
  React.useEffect(() => { void loadAgents() }, [loadAgents])
  const lock = agents.lock ?? null
  const lockAge = lock === null ? 0 : Math.max(0, Date.now() - (Number(lock.at) || 0))
  const [logQuery, setLogQuery] = React.useState('')
  const [logFailed, setLogFailed] = React.useState(false)
  const logKeyword = logQuery.trim().toLowerCase()
  const logRows = (agents.log ?? []).filter(entry => {
    const line = String(entry?.line ?? '')
    if (logFailed && !/失败|错误|异常|拦|拒绝|fail|error|exception|abnormal|block|denied|reject|refus/i.test(line)) return false
    return logKeyword === '' || line.toLowerCase().includes(logKeyword)
  })
  const logShown = logRows.slice(0, 12)
  const exportLogCsv = () => {
    const params = new URLSearchParams({
      q: logQuery.trim(), failed: logFailed ? '1' : '0', token: sessionToken() ?? '',
    })
    const anchor = document.createElement('a')
    anchor.href = `${apiBase}/export/dispatch.csv?${params.toString()}`
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    toast(`Exporting ${logRows.length} dispatch log entries`)
  }

  const retry = async channel => {
    setBusy(channel); setNote(null)
    try {
      if (channel === 'gitlab') {
        const out = await api('/gitlab/sync', {})
        /* 路由回的是 summary（不是 report）：以前读 out.report 永远是 undefined，
           于是「同步完了新增了几张卡」从来没显示过。现在把每个项目的结果说清。 */
        const rows = Array.isArray(out.summary?.projects) ? out.summary.projects : []
        const created = rows.reduce((sum, item) => sum + (Number(item.created) || 0), 0)
        const failed = rows.filter(item => item.error !== undefined)
        const done = rows.filter(item => item.error === undefined)
        const partial = out.summary?.partial === true
          ? `; only ${rows.length} ran within this round budget, the remaining ${(out.summary.skippedProjects ?? []).join(', ')} continue next round`
          : ''
        setNote(rows.length === 0
          ? 'No projects to sync (configure the URL / project path / token first)'
          : `Synced ${done.length} projects, created ${created} cards${failed.length > 0 ? `; ${failed.length} failed: ${failed.map(item => `${item.name || item.project} (${item.error})`).join(', ')}` : ''}${partial}`)
      } else if (channel === 'drive') {
        if (firstRequirement === undefined) {
          setNote('No requirement with a Drive folder yet; create a requirement and archive it once first.')
        } else {
          const out = await api('/requirement/sync', { id: firstRequirement.id })
          setNote(`Archived ${out.report?.written ?? 0} / ${out.report?.total ?? 0} items`); toast(`Archived ${out.report?.written ?? 0} / ${out.report?.total ?? 0} items`)
        }
      } else if (channel === 'feishu') {
        const out = await api('/feishu/test', {})
        /* 路由回的是 results 数组（每台机器人一条）。以前读 out.result?.error（单数），
           于是配了机器人但发送失败时永远显示「没配置机器人」，真实失败原因看不到。 */
        const rows = Array.isArray(out.results) ? out.results : []
        if (rows.length === 0) {
          setNote('No Feishu bot configured: add a Webhook under Settings → Feishu bots')
        } else {
          const ok = rows.filter(row => row.ok === true)
          const bad = rows.filter(row => row.ok !== true)
          setNote(ok.length > 0
            ? `Test message sent: ${ok.map(row => row.name || row.bot).join(', ')}${bad.length > 0 ? `; ${bad.length} failed: ${bad.map(row => `${row.name || row.bot} (${row.error ?? 'unknown reason'})`).join(', ')}` : ''}`
            : `Send failed: ${bad.map(row => `${row.name || row.bot} (${row.error ?? 'check the Webhook'})`).join(', ')}`)
        }
      } else if (channel === 'webhook') {
        /* 出站 webhook 没有「补发」接口，但也不能拿「代码隔离」的文案糊弄人。 */
        setNote('Outbound webhooks are not resent individually: the next batch of events (card changes / bugs / releases) will be delivered again automatically; if it keeps failing, check the receiver URL')
      } else {
        setNote('Code isolation has no separate retry entry; it retries automatically when the next card is dispatched.')
      }
      await onChanged()
    } catch (cause) {
      { const detail = cause instanceof Error ? cause.message : String(cause); setNote(detail); toast(detail, 'error') }
    } finally {
      setBusy('')
    }
  }

  const when = at => {
    const value = Number(at) || 0
    if (value === 0) return '—'
    const date = new Date(value)
    return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }

  const STATE_LABEL = { ok: 'OK', error: 'Error', idle: 'Never used' }

  const kv = (label, node) => h('div', { className: 'flex min-w-0 flex-col gap-1 md:flex-row md:items-baseline md:gap-3' },
    h('dt', { className: 'shrink-0 text-caption-1-medium text-text-tertiary' }, label),
    h('dd', { className: 'm-0 min-w-0 break-all text-body-2-regular text-text-primary' }, node),
  )

  return h('div', { className: PANE, 'data-panel': 'governance-health' },
    h('div', { className: SECTION, 'data-section': 'dispatch' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Dispatch run status'),
          h('div', { className: DESC }, 'After a card enters an auto column, dispatches, idle ticks and failures are logged here'),
        ),
        h('div', { className: ROW },
          h(ChipField, { variant: 'gray', 'data-on': agents.enabled === true ? '1' : '0' }, agents.enabled === true ? 'Running' : 'Disabled'),
          h(TextField, {
            placeholder: 'Search dispatch log', 'aria-label': 'Search dispatch log',
            value: logQuery, style: { width: 150 },
            onChange: event => setLogQuery(event.target.value),
          }),
          h(CheckField, { checked: logFailed, onChange: event => setLogFailed(event.target.checked) }, 'Failures only'),
          h(Button, { variant: 'ghost', size: 'sm', 'data-agent-log-refresh': '', onClick: () => void loadAgents() }, 'Refresh log'),
          h(Button, {
            variant: 'ghost', size: 'sm', disabled: logRows.length === 0, onClick: exportLogCsv,
            title: 'Export the current filter result as CSV',
          }, 'Export CSV'),
        ),
      ),
      h('dl', { className: 'm-0 flex min-w-0 flex-col gap-2' },
        kv('Instance', String(agents.instance ?? '—')),
        kv('Dispatch lock', lock === null
          ? 'Never acquired (possibly in-memory mode)'
          : `${lock.mine === true ? 'Held by this process' : 'Held by another instance'} · renewed ${Math.round(lockAge / 1000)}s ago`),
        kv('Concurrency in use', String(agents.isolationWarning ?? '') === ''
          ? `${(agents.running ?? []).length} / ${agents.maxConcurrent ?? '—'}`
          : `${(agents.running ?? []).length} / ${agents.effectiveMaxConcurrent ?? 1} (configured ${agents.maxConcurrent ?? '—'}, downgraded)`),
        /* 同时跑几个专家：以前只能改库/打 /config，设置里一个输入框都没有。 */
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-agent-concurrency': '' },
          h('span', { className: 'shrink-0 text-caption-2-medium text-text-tertiary' }, 'Concurrent Experts'),
          h(TextField, {
            type: 'number', min: 1, max: 8, 'aria-label': 'Experts running at once (concurrency limit)',
            value: String(concurrencyDraft), style: { width: 88 },
            onChange: event => setConcurrencyDraft(event.target.value),
            onBlur: () => void saveConcurrency(),
          }),
          h('span', { className: HINT }, '1–8; concurrency > 1 needs per-card worktree isolation, otherwise it drops to 1 automatically'),
          concurrencyNote === null ? null : h('span', { className: HINT, 'data-agent-concurrency-note': '' }, concurrencyNote)),
        kv('Last tick', when(agents.lastTickAt)),
        kv('Last error', String(agents.lastError ?? '') === '' ? 'None' : String(agents.lastError)),
      ),
      String(agents.isolationWarning ?? '') === '' ? null : h('div', { className: 'rounded-lg border border-separator-border bg-background-secondary-default p-2' },
        h('div', { className: ERR, 'data-isolation-warning': '1' }, String(agents.isolationWarning))),
      (agents.log ?? []).length === 0
        ? h(EmptyState, { title: 'No dispatch log yet. Once cards enter auto columns, dispatch, idle and failure records appear here.' })
        : logShown.length === 0
          ? h(EmptyState, { title: 'No dispatch log entries match the filter.' })
          : h('div', { className: 'flex max-h-64 min-w-0 flex-col gap-1 overflow-y-auto rounded-xl border border-separator-border bg-background-secondary-default p-2', 'data-dispatch-log': '' },
            logShown.map((entry, index) => h('div', {
              key: String(index),
              className: 'font-mono text-caption-1-regular text-text-secondary',
            }, `${when(entry.at)} · ${String(entry.line ?? '')}`)),
          ),
      (agents.log ?? []).length > 0 && logRows.length > logShown.length
        ? h('div', { className: HINT }, `Showing only the latest ${logShown.length} / matched ${logRows.length}; export to see them all`)
        : null,
    ),
    h('div', { className: SECTION, 'data-section': 'integrations' },
      h('div', { className: SECTION_HEAD },
        h('div', { className: C1 },
          h('div', { className: SECTION_TITLE }, 'Integration status'),
          h('div', { className: DESC }, 'Which channel is failing, since when, and whether it can be retried'),
        ),
        h('div', { className: ROW },
          h(ChipField, { variant: 'gray', 'data-on': health.broken === 0 ? '1' : '0' },
            health.broken === 0 ? 'All OK' : `${health.broken} failing`),
          h(Button, { variant: 'secondary', size: 'sm', onClick: () => void onChanged() }, 'Refresh'),
        ),
      ),
      note !== null ? h('div', { className: HINT, role: 'status' }, note) : null,
      health.channels.length === 0
        ? h(EmptyState, { title: 'No external integration has been called yet. After configuring GitLab / Feishu bots / Drive folders, the first success or failure will show up here.' })
        : h('div', { className: 'flex min-w-0 flex-col' }, health.channels.map(item => h('div', { key: item.channel, className: LISTROW, 'data-channel-row': item.channel },
          h('div', { className: LISTROW_MAIN },
            h('div', { className: LISTROW_TITLE },
              statusDot(h, item.state === 'ok' ? 'ok' : item.state === 'error' ? 'danger' : 'idle'),
              h('span', { className: 'min-w-0 truncate' }, item.label),
              h(ChipField, { variant: 'soft' }, STATE_LABEL[item.state]),
            ),
            h('div', { className: HINT }, item.hint),
            h('div', { className: HINT },
              `Latest: ${when(item.at)} · success ${when(item.lastOkAt)} · failure ${when(item.lastErrorAt)}${item.attempts > 0 ? ` · tried ${item.attempts} times, failed ${item.failures} in a row` : ''}`),
            item.lastError === '' ? null : h('div', { className: ERR }, item.lastError),
          ),
          h('div', { className: LISTROW_ACTIONS },
            h(Button, {
              variant: 'secondary', size: 'sm', disabled: busy !== '',
              onClick: () => void retry(item.channel),
            }, busy === item.channel ? 'Retrying…' : 'Retry'),
          ),
        ))),
    ),
    h('div', { className: SECTION, 'data-section': 'failure-policy' },
      h('div', { className: SECTION_TITLE }, 'What happens on failure'),
      h('div', { className: HINT }, 'Feishu notifications: the same message is automatically resent once; only if both attempts fail is it recorded as an error (Feishu returning 200 with code≠0 in the body also counts as failure).'),
      h('div', { className: HINT }, 'GitLab: failures pulling issues, writing back comments, or acting on an MR are recorded here; the sync timer still retries automatically next round.'),
      h('div', { className: HINT }, 'Feishu Drive: archive failures are attached to the deliverable own doc.error; a summary is also shown here.'),
      h('div', { className: HINT }, 'Code isolation: a failed worktree creation only affects that one card (it falls back to the regular workspace) and not other cards.'),
    ),
  )
}
