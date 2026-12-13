/* Page-level components lifted out of client.src.js; shared handles come from the studio context. */
/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'text-body-2-medium text-text-primary' // ×7
const C2 = 'text-caption-1-regular text-text-error-primary' // ×4
const C3 = 'flex min-w-0 flex-col gap-3' // ×6
const C4 = 'flex flex-wrap items-center gap-2' // ×5
const C5 = 'flex min-w-0 flex-col gap-1' // ×4
const C6 = 'flex min-w-0 flex-col gap-2' // ×4

import { fmtTime, fmtDate } from '../format.js'
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from '../../components/base/table/table'
import { client } from '../context.js'
import { ImportSpecDialog } from '../dialogs/import-spec.js'
import { REQ_STATUS_LABEL, REQ_STATUS_ORDER, DOC_KIND_LABEL, DOC_KIND_ORDER, DOC_STATUS_LABEL, ARTIFACT_KIND_LABEL, ARTIFACT_STATUS_LABEL } from '../labels.js'
import { caseSummaryOf, checkSummaryOf } from '../roster.js'
import { diffLines, diffSummary } from '../diff.js'
import { Button, Select, Chip } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { ProgressTrack } from '../../components/base/progress/progress'
import { PAGE, PANEL, PANEL_HEAD, PANEL_BODY } from './layout.js'

/* 整页 BoardUI：面板 / 表单 / 列表 / 徽标 / 动作全部换成 token + Tailwind（4px 档位）。
   Markdown 正文不是组件：renderMarkdown 的产物挂语义类 md-content，排版规则（标题/列表/表格/代码）
   写在 client.src.js 的 CSS 段里——BoardUI 没有等价的富文本作用域，删了正文就没样式了。 */
/* [&>*]:shrink-0 —— 纵向 flex 默认会压缩子项：内容高于视口时每个分区被压扁，
   而分区自己 overflow-hidden，里面的内容就被裁掉（工作台出现「空条」的根因）。 */
const HINT = 'text-caption-1-regular text-text-tertiary'
const LABEL = 'text-caption-1-medium text-text-secondary'
const FIELD = C5
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const ACTIONS = C4
const LISTROW = 'flex min-w-0 items-start justify-between gap-4 border-b border-separator-border py-3 last:border-b-0'
const LISTROW_MAIN = 'flex min-w-0 flex-1 flex-col gap-1'
const STATBOX = 'flex min-w-0 flex-col gap-1 rounded-lg border border-separator-border bg-background-primary-default px-3 py-2'
const STATVALUE = 'text-title-2-semibold text-text-primary tabular-nums'
const CODE = 'inline-flex items-center rounded-md border border-separator-border bg-background-secondary-default px-1 font-mono text-caption-1-regular text-text-secondary'
const LINK = 'text-caption-1-medium text-accent-600 hover:underline'
const SECTION = 'mt-4 flex flex-wrap items-center gap-2 text-caption-1-medium text-text-tertiary'
const SECTION_BODY = C6
const MOUNT = 'rounded-xl border border-separator-border bg-background-secondary-default px-3 py-3'

export     function RequirementsPage({ state, onOpenTask, onChanged, createSignal, importSignal, focusReq }) {
  const { h, React, api, toast, currentUser, confirmDialog, promptDialog, renderMarkdown, TextField, TextAreaField, SelectField, CheckField, MdField, SideDrawer } = client()
      const requirements = state.requirements ?? []
      const projects = state.config.projects ?? []
      const statusOptions = REQ_STATUS_ORDER.map(id => ({ value: id, label: REQ_STATUS_LABEL[id] }))
      const projectOptions = [
        { value: '', label: 'Unspecified' },
        ...projects.map(project => ({ value: project.id, label: project.name })),
      ]
      const docKindOptions = DOC_KIND_ORDER.map(id => ({ value: id, label: DOC_KIND_LABEL[id] }))
      const pointPriorityOptions = [{ value: 'urgent', label: 'Urgent' }, { value: 'normal', label: 'Normal' }, { value: 'relaxed', label: 'Relaxed' }]
      const pointStatusOptions = [{ value: 'draft', label: 'Draft' }, { value: 'ready', label: 'Ready' }, { value: 'done', label: 'Done' }]
      const [selected, setSelected] = React.useState(requirements.length > 0 ? requirements[0].id : null)
      /* 来源筛选与搜索：以前「来源」按钮只写 localStorage + dispatchEvent('resize')，
         全站没有 resize 监听，点了标签变、列表不变（死交互）。改成真 state。 */
      const [reqSource, setReqSource] = React.useState(() => {
        try {
          const saved = window.localStorage.getItem('dsh-studio:reqsrc') ?? 'all'
          return ['all', 'business', 'internal'].includes(saved) ? saved : 'all'
        } catch { return 'all' }
      })
      const [reqQuery, setReqQuery] = React.useState('')
      /* 需求级沟通（issue #115 的界面那一半）：评论的草稿与提交态。 */
      const [commentDraft, setCommentDraft] = React.useState('')
      const [commentBusy, setCommentBusy] = React.useState(false)
      /* 排序：显式排序号（order）优先，其次 RICE 分从高到低。
         以前只按 RICE 排序，详情页的「排序号」存了却毫无效果 —— 用户改完保存会以为坏了。
         两套混用时按「填了 order 的排前面且按它排，没填的按 RICE 排」，口径写在悬停说明里。 */
      const reqQueryText = reqQuery.trim().toLowerCase()
      const orderOf = item => Number(item.order) || 0
      const visibleRequirements = requirements
        .filter(item => reqSource === 'all' || (item.source === 'business' ? 'business' : 'internal') === reqSource)
        .filter(item => reqQueryText === '' || [item.code, item.title, item.owner, item.requester?.name]
          .filter(Boolean).join(' ').toLowerCase().includes(reqQueryText))
        .slice()
        .sort((left, right) => {
          const lo = orderOf(left)
          const ro = orderOf(right)
          if (lo !== ro) return ro - lo
          return (right.pool?.score ?? 0) - (left.pool?.score ?? 0)
        })
      // 从顶部「＋ 新建 → 新建需求」进来时，展开新建表单（form 为 null 时不显示面板）。
      const openNew = () => {
        setForm({ title: '', description: '', project: '', iteration: '', owner: '', priority: 'normal', status: 'draft', links: {} })
        setIntake(null)
        setError(null)
      }
      React.useEffect(() => { if (Number(createSignal) > 0) openNew() }, [createSignal])
      /* Import Spec (.md / .zip): opened by the button below, the '+ New' menu or the command palette (importSignal). */
      const [importing, setImporting] = React.useState(false)
      React.useEffect(() => { if (Number(importSignal) > 0) setImporting(true) }, [importSignal])
      // 从全局搜索跳过来时，直接选中那一条需求。
      React.useEffect(() => { if (focusReq && focusReq.id) setSelected(focusReq.id) }, [focusReq])
      const [form, setForm] = React.useState(null)
      /* 对话澄清：null = 直接填写；对象 = 正在一步步聊。 */
      const [intake, setIntake] = React.useState(null)
      /* 对话生成的草稿要建 PRD 文档：用 ref 记一下，避免保存按钮拿到旧闭包里的 form。 */
      const fromChatRef = React.useRef(false)
      const [error, setError] = React.useState(null)
      /* 需求详情分区：概览 / 沟通 / 任务与验收 / 交付物。只切显示，数据仍整页加载。 */
      const [reqPane, setReqPane] = React.useState('overview')
      const [busy, setBusy] = React.useState(false)
      const [docForm, setDocForm] = React.useState(null)
      const [docNote, setDocNote] = React.useState(null)
      const [docReader, setDocReader] = React.useState(null)
      const [baseDiff, setBaseDiff] = React.useState(null)
      const [docAll, setDocAll] = React.useState(null)
      const [docBusy, setDocBusy] = React.useState(false)
      const [driveNote, setDriveNote] = React.useState(null)
      const [driveBusy, setDriveBusy] = React.useState(false)
      // ---- 功能点与可追溯矩阵：需求结构化之后，能查到「每条验收标准被谁做、被哪条用例验」
      const [matrix, setMatrix] = React.useState(null)
      /* 矩阵的三态：loading / error / ready（ready 且 matrix==null 才是「真的没有功能点」）。 */
      const [matrixState, setMatrixState] = React.useState({ status: 'idle', error: null })
      const [matrixNote, setMatrixNote] = React.useState(null)
      // 矩阵是整条需求的全部功能点，一屏十几行时先筛再编辑：按编号/标题/验收条件搜，或只看未覆盖。
      const [matrixQuery, setMatrixQuery] = React.useState('')
      const [matrixOnlyOpen, setMatrixOnlyOpen] = React.useState(false)
      const [pointForm, setPointForm] = React.useState(null)
      /* 需求矩阵里功能点描述是一整段 markdown，全渲染会把表格行撑到半屏高（一屏只看得下两三行）。
         默认只显示两行摘要，点「全文」再展开 —— 表格回到「一眼扫完」的用途。 */
      const [openPointIds, setOpenPointIds] = React.useState(() => new Set())
      /* 矩阵编辑：勾选多个功能点批量覆盖验收条件；编辑表单在表格上方就地展开（不再在页面底部）。 */
      const [selectedPointIds, setSelectedPointIds] = React.useState(() => new Set())
      const [bulkAcceptance, setBulkAcceptance] = React.useState(null)
      const [pointFormTick, setPointFormTick] = React.useState(0)
      const pointFormRef = React.useRef(null)
      // ---- 需求准出与验收签字
      const [reqSign, setReqSign] = React.useState('')
      const [reqNote, setReqNote] = React.useState(null)
      // ---- 依赖与排序
      const [reqOrder, setReqOrder] = React.useState('0')
      const [reqDeps, setReqDeps] = React.useState([])
      const [depNote, setDepNote] = React.useState(null)
      // ---- 影响面：这条需求改动之后，哪些卡和用例要重看
      const [impact, setImpact] = React.useState(null)
      const [impactBusy, setImpactBusy] = React.useState(false)
      const loadImpact = async () => {
        if (currentForDeps === null) return
        setImpactBusy(true)
        try {
          const json = await api('/requirement/impact', { id: currentForDeps.id })
          setImpact({ summary: json.summary, cards: json.cards ?? [], cases: json.cases ?? [] })
        } catch (cause) { setDepNote(cause instanceof Error ? cause.message : String(cause)) } finally { setImpactBusy(false) }
      }

      const currentForDeps = requirements.find(item => item.id === selected) ?? null
      React.useEffect(() => {
        setReqOrder(String(currentForDeps?.order ?? 0))
        setReqDeps(Array.isArray(currentForDeps?.dependsOn) ? currentForDeps.dependsOn : [])
        setDepNote(null)
      }, [selected, currentForDeps?.updatedAt])

      const saveDeps = async () => {
        if (currentForDeps === null) return
        try {
          /* 只发这三个字段。以前是把打开页面时的整份副本（标题/正文/负责人/链接…）
             一起回写，别人这期间改了标题或加了功能点，就会被这次保存静默覆盖/丢掉。 */
          await api('/requirement/save', {
            requirement: {
              id: currentForDeps.id,
              order: Number(reqOrder) || 0,
              dependsOn: reqDeps,
            },
          })
          setDepNote('Saved: order and dependencies'); toast('Order and dependencies saved')
          if (onChanged !== undefined) onChanged()
        } catch (cause) { setDepNote(cause instanceof Error ? cause.message : String(cause)) }
      }

      const signRequirement = async (action) => {
        if (current === null) return
        const note = String(reqSign ?? '').trim()
        if (action === 'sign' && note === '') { setReqNote('Sign-off needs a one-line conclusion: what was delivered and what is left over'); return }
        try {
          await api('/requirement/signoff', { id: current.id, action, note, by: currentUser() })
          setReqNote(action === 'sign' ? 'Signed off' : 'Sign-off cancelled'); toast(action === 'sign' ? 'Requirement signed off' : 'Requirement sign-off cancelled')
          setReqSign('')
          if (onChanged !== undefined) onChanged()
        } catch (err) {
          setReqNote(err.message)
        }
      }

      const loadMatrix = React.useCallback(async (id) => {
        if (id === undefined || id === null || id === '') { setMatrix(null); setMatrixState({ status: 'idle', error: null }); return }
        /* 三态分开：加载中 / 读失败 / 真的没有功能点。以前读失败只在角落写一句 note，
           主区块照样显示「还没有功能点」—— 人会去点「＋ 加功能点」，等于在错的前提上操作。 */
        setMatrixState({ status: 'loading', error: null })
        try {
          const json = await api('/requirement/matrix', { id })
          setMatrix(json.matrix)
          setMatrixState({ status: 'ready', error: null })
        } catch (err) {
          setMatrix(null)
          setMatrixState({ status: 'error', error: err instanceof Error ? err.message : String(err) })
          setMatrixNote(err.message)
        }
      }, [])

      const savePoints = async (points) => {
        if (current === null) return
        try {
          await api('/requirement/save', { requirement: { ...current, links: current.links ?? {}, points } })
          await loadMatrix(current.id)
          /* 左栏的计数与排序也读这份需求：不刷新就会出现「功能点已保存，但列表还是旧数字」。 */
          if (typeof onChanged === 'function') await onChanged()
          setMatrixNote('Feature point saved')
          setPointForm(null)
        } catch (err) {
          setMatrixNote(err.message)
        }
      }

      const blankPoint = () => ({ title: '', description: '', priority: 'normal', status: 'draft', acceptance: [] })

      /* 功能点 id 不能拿「现有条数 + 1」：删过中间的点、或两次新增之间还没刷新，
         id 会撞上已有的点，保存时按 id 过滤就把前一个静默覆盖掉（连挂在上面的卡/用例
         都会指到另一段文字）。改成「最大编号 + 1」并再兜底查重。 */
      const nextPointId = () => {
        const used = new Set((current?.points ?? []).map(item => String(item.id ?? '')))
        const nums = [...used].map(id => Number(String(id).replace(/^p/, ''))).filter(value => Number.isInteger(value) && value > 0)
        let next = (nums.length === 0 ? 0 : Math.max(...nums)) + 1
        while (used.has(`p${next}`)) next += 1
        return `p${next}`
      }

      /* 验收条件按文本对齐旧条件：文本没变的保留 id / done / evidence（证据型条件的唯一凭据），
         文本变了的只复用位置上的 id（让挂在它上面的用例不至于全变「未挂条件」），证据不沿用。 */
      const mergeAcceptance = (texts, previous = []) => {
        const pool = (Array.isArray(previous) ? previous : []).map(item => ({ ...item }))
        const oldIds = pool.map(item => item.id)
        const used = new Set()
        return texts.map((line, index) => {
          const same = pool.find(item => !used.has(item.id) && String(item.text ?? '').trim() === line)
          if (same !== undefined) { used.add(same.id); return { ...same, text: line } }
          let fallbackId = oldIds[index] !== undefined && !used.has(oldIds[index]) ? oldIds[index] : `a${index + 1}`
          let bump = index + 1
          while (used.has(fallbackId)) { bump += 1; fallbackId = `a${bump}` }
          used.add(fallbackId)
          return { id: fallbackId, text: line, done: false }
        })
      }

      const savePoint = async () => {
        if (pointForm === null || current === null) return
        if (String(pointForm.title ?? '').trim() === '') { setMatrixNote('A feature point needs a title'); return }
        const acceptance = String(pointForm.acceptanceText ?? '').split('\n').map(line => line.trim()).filter(line => line !== '')
        const previous = pointForm.acceptance
          ?? (current.points ?? []).find(item => item.id === pointForm.id)?.acceptance
          ?? []
        const entry = {
          id: pointForm.id ?? nextPointId(),
          title: pointForm.title,
          description: pointForm.description ?? '',
          priority: pointForm.priority ?? 'normal',
          status: pointForm.status ?? 'draft',
          acceptance: mergeAcceptance(acceptance, previous),
        }
        const existing = (current.points ?? []).filter(item => item.id !== entry.id)
        await savePoints([...existing, entry])
      }

      const openPointForm = point => {
        setPointForm(point)
        setPointFormTick(tick => tick + 1)
      }

      /* 表格上方就地展开：点「编辑」后滚动过去，不用再翻到页面底部找表单。 */
      React.useEffect(() => {
        if (pointForm === null) return
        const node = pointFormRef.current
        if (node !== null && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }, [pointFormTick])

      /* 批量覆盖验收条件：一行一条，替换所选功能点的全部条件。
         id 按位置复用（前 N 条保留原 id），尽量少打断已挂条件的用例；删掉的条件仍会变成「未挂条件」。 */
      const applyBulkAcceptance = async () => {
        if (current === null || bulkAcceptance === null) return
        const texts = String(bulkAcceptance.text ?? '').split('\n').map(line => line.trim()).filter(line => line !== '')
        if (texts.length === 0) { setMatrixNote('Write at least one bulk acceptance criterion'); return }
        const ids = new Set(selectedPointIds)
        if (ids.size === 0) { setMatrixNote('Select the feature points to change first'); return }
        if (!(await confirmDialog(`Replace all criteria of the ${ids.size} selected feature points with these ${texts.length} acceptance criteria? Test cases attached to those criteria will become "unlinked".`, { title: 'Bulk set acceptance criteria', danger: true, okText: 'Replace' }))) return
        const next = (current.points ?? []).map(point => {
          if (!ids.has(point.id)) return point
          /* 文本没变的条件原样保留（id / done / evidence）；文本变了只按位置复用 id，
             不把旧条件的证据带过去 —— 证据是给那条断言作证的。 */
          const previous = point.acceptance ?? []
          return { ...point, acceptance: mergeAcceptance(texts, previous) }
        })
        await savePoints(next)
        setSelectedPointIds(new Set())
        setBulkAcceptance(null)
      }

      const removePoint = async (pointId) => {
        if (current === null) return
        if (!(await confirmDialog('Delete this feature point? Cards attached to it will become "unassigned to a feature point".', { title: 'Delete feature point', danger: true, okText: 'Delete' }))) return
        await savePoints((current.points ?? []).filter(item => item.id !== pointId))
      }

      const assignLoose = async (taskId, pointId) => {
        try {
          await api('/task/update', { id: taskId, pointId })
          if (current !== null) await loadMatrix(current.id)
        } catch (err) {
          setMatrixNote(err.message)
        }
      }

      const current = requirements.find(item => item.id === selected) ?? null
      // 换一条需求就把批量选择清掉，避免把上一条需求的功能点 id 带过来。
      React.useEffect(() => { setSelectedPointIds(new Set()); setBulkAcceptance(null) }, [selected])
      const tasksOf = id => state.tasks.filter(task => task.requirementId === id)
      const statusLabel = id => (state.statuses.find(column => column.id === id)?.label ?? id)

      React.useEffect(() => {
        setMatrix(null)
        setMatrixNote(null)
        if (current !== null) void loadMatrix(current.id)
      }, [current === null ? '' : current.id, loadMatrix])

      const startIntake = () => {
        /* 默认带上第一个业务项目：项目沉淀（已有需求/PRD/卡）才有东西可参考。 */
        const project = String(form.project ?? '').trim() || String(projectOptions[0]?.value ?? '')
        if (project !== '' && form.project !== project) setForm(previous => previous === null ? previous : { ...previous, project })
        setIntake({ messages: [], input: '', busy: false, error: null, compactedTurns: 0 })
      }
      const assist = async (body) => api('/requirement/assist', { project: form.project, title: form.title, ...body })
      const submitIntake = async () => {
        if (intake === null || intake.busy === true) return
        const value = String(intake.input ?? '').trim()
        if (value === '') return
        const messages = [...intake.messages, { role: 'user', content: value }]
        setIntake({ ...intake, messages, input: '', busy: true, error: null })
        try {
          const out = await assist({ mode: 'chat', messages })
          /* 撞输出上限不再算失败（服务端保留已生成的部分）：把「可以继续」写在气泡里，
             比整轮报错、让人以为模型挂了强。 */
          const reply = String(out.reply ?? '')
          const content = out.truncated === true ? `${reply}\n\n(The answer was truncated: output hit the limit. Send "continue" or paste the material in several parts.)` : reply
          setIntake(previous => previous === null ? previous : {
            ...previous,
            messages: [...messages, { role: 'assistant', content }],
            busy: false,
            /* 服务端把更早的轮次压缩成了摘要（超过 12 轮时）：界面上说清楚，别让人以为丢了对话。 */
            compactedTurns: Number(out.compactedTurns ?? 0) || Number(previous.compactedTurns ?? 0) || 0,
          })
        } catch (cause) {
          setIntake(previous => previous === null ? previous : { ...previous, busy: false, error: cause instanceof Error ? cause.message : String(cause) })
        }
      }
      const draftIntake = async () => {
        if (intake === null || intake.busy === true || intake.messages.length === 0) return
        setIntake({ ...intake, busy: true, error: null })
        try {
          const out = await assist({ mode: 'draft', messages: intake.messages })
          const reply = String(out.reply ?? '').trim()
          const heading = /^#\s+(.+)$/m.exec(reply)
          const title = String(heading?.[1] ?? form.title ?? '').trim().slice(0, 120)
          const description = heading === null ? reply : reply.replace(/^\s*#\s+.+\n?/, '').trim()
          fromChatRef.current = true
          setForm({ ...form, title, description, fromChat: true, status: 'draft', links: {}, project: form.project })
          /* 草稿撞上输出上限：内容已经填进表单，但可能不完整——别直接关掉对话框让人以为齐了。 */
          if (out.truncated === true) {
            setIntake(previous => previous === null ? previous : {
              ...previous,
              busy: false,
              error: 'The PRD draft was truncated (output hit the limit): the content has been filled into the form but may be incomplete. Click "Turn into PRD draft" again to continue, or switch to "Fill in directly" to complete it.',
            })
            return
          }
          setIntake(null)
        } catch (cause) {
          setIntake(previous => previous === null ? previous : { ...previous, busy: false, error: cause instanceof Error ? cause.message : String(cause) })
        }
      }
      const renderIntake = () => {
        if (intake === null) return null
        const messages = intake.messages
        const bubbles = [
          h('div', { key: 'intro', className: 'rounded-xl bg-background-secondary-default px-3 py-2 text-body-2-regular text-text-primary' },
            'In one sentence, what are you trying to solve? I will check for duplicates first, then follow up on "confirmed / to be confirmed" points; once there is enough information I will stop and suggest turning it into a PRD.'),
          ...messages.map((message, index) => h('div', {
            key: 'm' + index,
            className: message.role === 'assistant'
              ? 'rounded-xl bg-background-secondary-default px-3 py-2 text-body-2-regular text-text-primary'
              : 'self-end rounded-xl bg-accent-600 px-3 py-2 text-body-2-regular text-text-white',
          }, String(message.content ?? ''))),
        ]
        if (intake.busy === true) bubbles.push(h('div', { key: 'busy', className: HINT }, 'The model is thinking with the project knowledge base…'))
        return h('div', { 'data-intake-ui': '', className: C3 },
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Reference project (existing requirements / PRDs / cards of this project will be read)'),
            h(Select, {
              className: 'w-full', value: form.project, options: projectOptions, 'aria-label': 'Reference project',
              onChange: event => setForm({ ...form, project: event.target.value }),
            }),
          ),
          h('div', { className: C6, 'data-intake-messages': '' }, bubbles),
          Number(intake.compactedTurns ?? 0) > 0
            ? h('div', { className: HINT, 'data-intake-compacted': '' }, `The earlier ${intake.compactedTurns} rounds of conversation were compacted into a summary automatically (the latest 12 rounds keep their original text; conclusions are not lost)`)
            : null,
          intake.error === null ? null : (() => {
            /* 权限拒绝不是「模型没回上来」：把服务端那句原话放出来，别让人以为是模型挂了。 */
            const denied = /不在成员名单|需要成员权限|需要管理员权限|权限名单|not on the member list|member permission|admin permission|permission list/i.test(String(intake.error))
            return h('div', { className: C2, 'data-intake-error': '' },
              denied
                ? `Insufficient permission: ${intake.error}`
                : `The model did not respond: ${intake.error} (retry, or switch to "Fill in directly")`)
          })(),
          h('div', { className: C6 },
            h(TextAreaField, {
              rows: 3, value: intake.input, 'aria-label': 'Answer the current question',
              placeholder: messages.length === 0 ? 'e.g. Lock the account after failed admin console logins to prevent brute-force attacks' : 'Keep answering; write as much as you can think of',
              onChange: event => setIntake({ ...intake, input: event.target.value }),
              onKeyDown: event => {
                if ((event.metaKey || event.ctrlKey) && (event.key === 'Enter' || event.key === 'NumpadEnter')) {
                  event.preventDefault(); void submitIntake()
                }
              },
            }),
            h('div', { className: C4 },
              h(Button, { variant: 'primary', size: 'sm', disabled: intake.busy || String(intake.input ?? '').trim() === '', onClick: () => void submitIntake() }, intake.busy ? 'Thinking…' : 'Send'),
              h(Button, { variant: 'secondary', size: 'sm', disabled: intake.busy || messages.length < 2, onClick: () => void draftIntake() }, 'Turn into PRD draft'),
              messages.length === 0 ? null : h(Button, { variant: 'ghost', size: 'sm', onClick: startIntake }, 'Start over'))),
        )
      }
      const save = async () => {
        if (form === null) return
        if (String(form.title ?? '').trim() === '') { setError('Requirement title cannot be empty'); return }
        setBusy(true)
        try {
          /* 先记下「这是新建 + 来自对话」：保存后再拿响应里的 created 判断，
             出现过字段不在回包里导致 PRD 草稿没建的情况。 */
          const isNew = form.id === undefined || form.id === null || form.id === ''
          const fromChat = fromChatRef.current === true || form.fromChat === true || String(form.description ?? '').includes('本稿由「先聊清楚」') || String(form.description ?? '').includes('Drafted from "Talk it through"')
          const payload = await api('/requirement/save', {
            intake: fromChat,
            requirement: {
              id: form.id,
              title: form.title,
              description: form.description,
              project: form.project,
              owner: form.owner,
              domain: form.domain ?? '',
              priority: form.priority,
              status: form.status,
              links: { prd: form.prd, proto: form.proto, acceptance: form.acceptance },
              discovery: form.discovery ?? { server: '', auth: '', boundary: '' },
            },
          })
          setSelected(payload.requirement.id)
          let docNote = ''
          if (isNew && fromChat) {
            try {
              await api('/requirement/doc', {
                id: payload.requirement.id, action: 'add', by: 'Requirement clarification',
                doc: { kind: 'prd', title: `${form.title} PRD`, version: 'v1.0', content: form.description },
              })
            } catch (cause) { docNote = '; PRD draft was not created: ' + (cause instanceof Error ? cause.message : String(cause)) }
            /* PRD 草稿建成后**自动提交评审**（2026-12-02 用户：生成草稿后停在「还没提交评审」，
               还得自己找按钮点一次）。提交后需求落到「待评审」，评审人点通过就会自动拆卡。 */
            try {
              await api('/requirement/review', { id: payload.requirement.id, decision: 'submit', note: 'PRD draft generated by "Talk it through"; submitted for review automatically', by: currentUser(), operator: currentUser() })
              docNote += '; submitted for review automatically (Pending Review)'
            } catch (cause) { docNote += '; automatic review submission failed: ' + (cause instanceof Error ? cause.message : String(cause)) }
          }
          fromChatRef.current = false
          setForm(null)
          setError(null)
          /* 左栏列表来自父级 state：不刷新的话，新建后会在列表里「消失」到下一次 15 秒轮询，
             人容易以为没建成再建一条。 */
          if (typeof onChanged === 'function') await onChanged()
          toast((payload.created === true ? 'Requirement created' : 'Requirement saved') + docNote)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      const setStatus = async (status) => {
        if (current === null) return
        try {
          await api('/requirement/save', { requirement: { ...current, links: current.links ?? {}, status } })
          if (typeof onChanged === 'function') await onChanged()
          toast('Requirement status updated')
        } catch (err) {
          setError(err.message)
        }
      }

      const remove = async (id) => {
        if (!(await confirmDialog('Delete this requirement? Its cards are kept; they just no longer belong to a requirement.', { title: 'Delete requirement', danger: true, okText: 'Delete' }))) return
        try {
          await api('/requirement/delete', { id })
          setSelected(null)
          if (typeof onChanged === 'function') await onChanged()
        } catch (err) {
          setError(err.message)
        }
      }

      // ---- 评审：提交评审 → 通过 / 打回（打回必须写意见，需求退回草稿）
      const REVIEW_LABEL = { pending: 'Pending Review', approved: 'Review approved', changes_requested: 'Review rejected' }
      const [reviewBusy, setReviewBusy] = React.useState(false)
      const [reviewNote, setReviewNote] = React.useState(null)
      const reviewRequirement = async (decision, note) => {
        if (current === null) return
        setReviewBusy(true)
        setReviewNote(null)
        try {
          const json = await api('/requirement/review', { id: current.id, decision, note: note ?? '', by: currentUser(), operator: currentUser() })
          const created = Array.isArray(json.split?.created) ? json.split.created : []
          const splitText = created.length > 0
            ? `; ${created.length} cards created automatically (${created.slice(0, 4).map(item => item.code || item.id).join(', ')}${created.length > 4 ? ', etc.' : ''})`
            : (String(json.splitSkipped ?? '') === '' ? '' : `; no cards created automatically: ${json.splitSkipped}`)
          setReviewNote(`Review ${decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'submitted'}: ${REVIEW_LABEL[json.review?.status] ?? ''}${splitText}`)
          if (typeof onChanged === 'function') await onChanged()
        } catch (err) {
          setReviewNote(err.message)
        } finally {
          setReviewBusy(false)
        }
      }
      const rejectReview = async () => {
        const note = await promptDialog('Rejecting requires feedback (recorded in the review history):', { title: 'Reject review', danger: true, okText: 'Reject', placeholder: 'State clearly what is not satisfied; changes will be based on this' })
        if (note === null) return
        if (String(note).trim() === '') { setReviewNote('Feedback is required to reject'); return }
        void reviewRequirement('reject', String(note).trim().slice(0, 600))
      }

      // ---- 按未覆盖的功能点批量拆卡：一条功能点一张卡，挂好 pointId，直接出现在看板
      const [splitBusy, setSplitBusy] = React.useState(false)
      const [splitNote, setSplitNote] = React.useState(null)
      const splitPoints = async () => {
        if (current === null) return
        setSplitBusy(true)
        setSplitNote(null)
        try {
          const json = await api('/requirement/split', { id: current.id })
          const created = json.created ?? []
          const warnings = Array.isArray(json.warnings) ? json.warnings : []
          setSplitNote((created.length === 0
            ? 'No feature points to split: they are either all covered or none have been added yet.'
            : `Created ${created.length} cards: ${created.map(item => item.code || item.id).join(', ')}`) + (warnings.length === 0 ? '' : ' · Note: ' + warnings.join('; ')))
          if (typeof onChanged === 'function') onChanged()
        } catch (err) {
          setSplitNote(err.message)
        } finally {
          setSplitBusy(false)
        }
      }

      // ---- 文档与基线：链路上「研发拿的是哪一版」的唯一答案
      const blankDoc = () => ({ kind: 'prd', title: '', url: current?.links?.prd ?? '', version: 'v1.0', content: '', status: 'draft' })
      const openDoc = async (docId) => {
        setDocNote(null)
        if (docId === null) { setDocForm(blankDoc()); return }
        try {
          const json = await api('/requirement/get', { id: current.id })
          const doc = (json.requirement?.docs ?? []).find(item => item.id === docId)
          setDocForm(doc === undefined ? blankDoc() : { ...doc })
        } catch (err) {
          setError(err.message)
        }
      }
      const readDoc = async (docId) => {
      if (docReader !== null && docReader.id === docId) { setDocReader(null); return }
      setDocReader({ id: docId, content: '', busy: true })
      try {
        const json = await api('/requirement/get', { id: current.id })
        const doc = (json.requirement?.docs ?? []).find(item => item.id === docId)
        setDocReader({ id: docId, content: String(doc?.content ?? ''), busy: false })
      } catch (err) {
        setError(err.message)
        setDocReader(null)
      }
    }
    // 基线 vs 当前文档：只读对比，不改任何数据。
    const compareBaseline = async () => {
      if (baseDiff !== null) { setBaseDiff(null); return }
      try {
        const json = await api('/requirement/get', { id: current.id })
        const req = json.requirement ?? {}
        const baseline = req.baseline ?? null
        const docs = req.docs ?? []
        // 「当前文档」= 最新的一篇 PRD（基线那份本身不在比较之列，否则永远没差异）
    const newest = [...docs].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
    const doc = newest.find(item => item.kind === 'prd') ?? newest[0] ?? null
        if (baseline === null) { setBaseDiff(null); setError('This requirement has no baseline yet; pick a document and click "Set as baseline" first'); return }
        if (doc === null) { setBaseDiff(null); setError('This requirement has no document to compare yet'); return }
        const rows = diffLines(baseline.content ?? '', doc.content ?? '')
        setBaseDiff({ rows, summary: diffSummary(rows), version: baseline.version, docTitle: doc.title })
      } catch (cause) {
        setBaseDiff(null)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    const expandAllDocs = async () => {
      if (docAll !== null) { setDocAll(null); return }
      try {
        const json = await api('/requirement/get', { id: current.id })
        const map = {}
        for (const item of json.requirement?.docs ?? []) map[item.id] = String(item.content ?? '')
        setDocAll(map)
      } catch (err) { setError(err.message) }
    }
    const saveDoc = async () => {
        if (docForm === null) return
        if (String(docForm.title ?? '').trim() === '') { setDocNote('A document needs a title'); return }
        setDocBusy(true)
        try {
          const json = await api('/requirement/doc', {
            id: current.id,
            action: docForm.id === undefined ? 'add' : 'update',
            docId: docForm.id,
            doc: {
              kind: docForm.kind, title: docForm.title, url: docForm.url,
              version: docForm.version, content: docForm.content, status: docForm.status,
            },
          })
          setDocForm(null)
          setDocNote(null)
          if (typeof onChanged === 'function') await onChanged()
          void json
        } catch (err) {
          setDocNote(err.message)
        } finally {
          setDocBusy(false)
        }
      }
      const createFolder = async () => {
        setDriveBusy(true); setDriveNote(null)
        try {
          const json = await api('/requirement/folder', { id: current.id })
          const ready = Object.keys(json.folder?.kinds ?? {}).length
          const tail = json.folder?.kindsError ? ` | Subfolders not fully created: ${json.folder.kindsError}` : (ready > 0 ? ` | ${ready} subfolders 01–07 ready` : '')
          setDriveNote(json.ok ? `Drive folder is ready: ${json.folder?.url ?? ''}${tail}` : `Creation failed: ${json.error || json.folder?.error || 'unknown reason'}`)
        } catch (err) { setDriveNote(err.message) } finally { setDriveBusy(false) }
      }
      const syncReqArtifacts = async () => {
        setDriveBusy(true); setDriveNote(null)
        try {
          const json = await api('/requirement/sync', { id: current.id })
          const report = json.report ?? {}
          const bad = Number(report.failed ?? 0)
          setDriveNote(`Archive complete: ${report.total ?? 0} items, ${report.written ?? 0} succeeded${bad > 0 ? `, ${bad} failed (${report.errors?.[0] ?? ''})` : '.'}`)
        } catch (err) { setDriveNote(err.message) } finally { setDriveBusy(false) }
      }
      const baselineDoc = async (docId) => {        try {
          await api('/requirement/doc', { id: current.id, action: 'baseline', docId, by: 'User' })
          if (typeof onChanged === 'function') await onChanged()
          setDocNote('This version is now in effect; cards created from now on will record it.')
        } catch (err) {
          setDocNote(err.message)
        }
      }
      const rollbackBaseline = async () => {
        const version = current?.baseline?.version ?? ''
        if (!(await confirmDialog('Restore the PRD body to baseline ' + version + '? The version number will be +1 and the acceptance sign-off is voided.', { title: 'Roll back to baseline', okText: 'Roll back' }))) return
        try {
          await api('/requirement/doc', { id: current.id, action: 'rollback', by: 'User' })
          setBaseDiff(null)
          setDocNote('Rolled back to baseline ' + version + ': version +1, sign-off voided.')
          if (typeof onChanged === 'function') onChanged()
        } catch (err) {
          setDocNote(err.message)
        }
      }
      const clearBaseline = async () => {
        try {
          await api('/requirement/doc', { id: current.id, action: 'clear-baseline' })
          if (typeof onChanged === 'function') await onChanged()
          setDocNote('Baseline cancelled; the requirement is back to "Pending Review".')
        } catch (err) {
          setDocNote(err.message)
        }
      }
      const removeDoc = async (docId) => {
        if (!(await confirmDialog('Delete this document?', { title: 'Delete document', danger: true, okText: 'Delete' }))) return
        try {
          await api('/requirement/doc', { id: current.id, action: 'remove', docId })
          if (typeof onChanged === 'function') await onChanged()
          setDocNote('Document deleted.')
        } catch (err) {
          setDocNote(err.message)
        }
      }
      const pullDoc = async () => {
        setDocBusy(true)
        setDocNote(null)
        try {
          const json = await api('/requirement/pull', { url: docForm?.url ?? '' })
          if (json.ok === true) {
            const pulled = String(json.text ?? '')
            setDocForm(current => ({
              ...current,
              title: String(current?.title ?? '').trim() === '' ? String(json.title ?? '') : current.title,
              content: pulled,
            }))
            setDocNote(`Pulled ${pulled.length} characters of body text${json.title ? `; title taken from the document "${json.title}"` : ''}.`)
          } else {
            setDocNote(json.error ?? 'Pull failed')
          }
        } catch (err) {
          setDocNote(err.message)
        } finally {
          setDocBusy(false)
        }
      }

      const closeForm = () => { setForm(null); setError(null) }
      /* 新建/编辑需求走侧滑块：页面本体只留列表与详情，不再把一长串表单铺在顶部。 */
      const formPanel = form === null ? null : h(SideDrawer, {
        title: form.id === undefined ? 'New Requirement' : `Edit ${current?.code ?? ''}`,
        hint: intake !== null ? 'Answer 5 questions and they are turned into a PRD draft automatically; you can switch back to "Fill in directly" at any time.' : 'Fill in the title and the three clarifying questions first; after saving you can add feature points, documents and acceptance criteria in the requirement details.',
        onClose: closeForm,
        footer: [
          h(Button, { key: 'cancel', variant: 'secondary', size: 'sm', onClick: closeForm }, 'Cancel'),
          /* 对话还没生成草稿时别给「保存需求」：标题/正文还空着，点了只会报错。 */
          intake === null ? h(Button, { key: 'save', variant: 'primary', size: 'sm', disabled: busy, onClick: () => void save() }, busy ? 'Saving…' : 'Save Requirement') : null,
        ],
      },
        h('div', { className: C3, 'data-intake': intake === null ? '0' : '1', 'data-form-id': form.id ?? 'new', 'data-chat-draft': form.fromChat === true ? '1' : '0' },
          h('div', { className: C4, 'data-intake-switch': '' },
            h(Button, { variant: intake === null ? 'secondary' : 'ghost', size: 'sm', onClick: startIntake }, 'Talk it through'),
            h(Button, { variant: intake === null ? 'ghost' : 'secondary', size: 'sm', onClick: () => setIntake(null) }, 'Fill in directly'),
            h('span', { className: HINT }, intake === null ? 'Not sure what to write? Use 5 questions to turn the requirement into a document' : 'After answering, an editable PRD draft is generated')),
          renderIntake(),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Requirement title'),
            h(TextField, { 'aria-label': 'Requirement title', value: form.title, onChange: e => setForm({ ...form, title: e.target.value }) }),
          ),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Is there a server side? Where is the data stored, and is it lost on refresh?'),
            h(TextField, { placeholder: 'e.g. Yes, node:sqlite; or "front-end-only demo, resets on refresh"', value: form.discovery?.server ?? '', onChange: e => setForm({ ...form, discovery: { ...(form.discovery ?? {}), server: e.target.value } }) }),
          ),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Who enforces authorization: hide buttons in the front end, or reject on the server?'),
            h(TextField, { placeholder: 'e.g. The server checks the role; a viewer calling a write API gets 403', value: form.discovery?.auth ?? '', onChange: e => setForm({ ...form, discovery: { ...(form.discovery ?? {}), auth: e.target.value } }) }),
          ),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Delivery scope: UI only, or working end to end?'),
            h(TextField, { placeholder: 'e.g. Front end and back end both delivered, with tests; or "UI only, APIs connected later"', value: form.discovery?.boundary ?? '', onChange: e => setForm({ ...form, discovery: { ...(form.discovery ?? {}), boundary: e.target.value } }) }),
          ),
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Business project'),
              h(Select, {
                className: 'w-full', value: form.project, options: projectOptions,
                'aria-label': 'Business project',
                onChange: e => setForm({ ...form, project: e.target.value }),
              }),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Status'),
              h(Select, {
                className: 'w-full', value: form.status, options: statusOptions,
                'aria-label': 'Requirement status',
                onChange: e => setForm({ ...form, status: e.target.value }),
              }),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Business owner'),
              h(TextField, { 'aria-label': 'Business owner', value: form.owner, onChange: e => setForm({ ...form, owner: e.target.value }) }),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Business domain'),
              h(TextField, { placeholder: 'Payments / Risk control / Membership (decides which domain Expert gets the dispatch)', value: form.domain ?? '', onChange: e => setForm({ ...form, domain: e.target.value }) }),
            ),
          ),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'PRD link'),
            h(TextField, { placeholder: 'https://… (Feishu cloud doc)', value: form.prd, onChange: e => setForm({ ...form, prd: e.target.value }) }),
          ),
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Prototype link'),
              h(TextField, { 'aria-label': 'Prototype link', value: form.proto, onChange: e => setForm({ ...form, proto: e.target.value }) }),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Acceptance criteria link'),
              h(TextField, { 'aria-label': 'Acceptance criteria link', value: form.acceptance, onChange: e => setForm({ ...form, acceptance: e.target.value }) }),
            ),
          ),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Requirement body / PRD summary'),
            h(MdField, {
              rows: 10,
              style: { minHeight: 180 },
              placeholder: 'Markdown supported: `# Background`, `- list`, `**emphasis**`, `` `code` ``, `| table |`; after saving it is rendered as Markdown under "Requirement Details" and is no longer truncated.',
              value: form.description,
              onChange: e => setForm({ ...form, description: e.target.value }),
            }),
          ),
        ),
      )

      const detail = current === null ? h(EmptyState, { title: 'Select a requirement on the left, or create one first.' }) : (() => {
        const tasks = tasksOf(current.id)
        const done = tasks.filter(task => task.status === 'done').length
        const blocked = tasks.filter(task => task.blocked !== undefined && task.blocked !== null).length
        const bugs = tasks.filter(task => task.type === 'bug' && task.status !== 'done').length
        // 用例与清单的正文不在轮询里，只给每张卡一个计数，这里按卡汇总。
        const check = tasks.reduce((acc, task) => {
          const one = checkSummaryOf(task)
          return { done: acc.done + one.done, total: acc.total + one.total }
        }, { done: 0, total: 0 })
        const caseAgg = tasks.reduce((acc, task) => {
          const one = caseSummaryOf(task)
          return { pass: acc.pass + one.pass, total: acc.total + one.total }
        }, { pass: 0, total: 0 })
        const artifacts = tasks.flatMap(task => (task.artifacts ?? []).map(item => ({ ...item, task })))
        const mrs = tasks.filter(task => (task.githubPr?.number ?? 0) > 0 || (task.gitlabMR?.iid ?? 0) > 0)
        const passed = caseAgg.pass
        const links = current.links ?? {}
        const folder = current.folder ?? {}
        const link = (label, url) => url === '' ? null : h('a', { className: LINK, href: url, target: '_blank', rel: 'noreferrer' }, label)
        return h('div', { className: C3, 'data-requirement-body': '', 'data-req-pane': reqPane },
          h('div', { className: 'flex min-w-0 flex-wrap items-start justify-between gap-3' },
            h('div', null,
              h('div', { className: 'font-mono text-caption-1-medium text-text-tertiary' }, current.code || current.id),
              h('div', { className: 'text-title-2-semibold text-text-primary' }, current.title),
            ),
            h('div', { className: ACTIONS },
              h(Select, {
                className: 'w-32', value: current.status, options: statusOptions,
                'aria-label': 'Requirement status',
                onChange: e => void setStatus(e.target.value),
              }),
              h(Button, { variant: 'secondary', size: 'sm', onClick: () => setForm({ ...current, ...links }) }, 'Edit'),
              h(Button, { variant: 'destructive', size: 'sm', onClick: () => void remove(current.id) }, 'Delete'),
            ),
          ),
          (() => {
            const tabs = [
              { id: 'overview', label: 'Overview' },
              { id: 'discuss', label: 'Discussion' + (Array.isArray(current.comments) && current.comments.length > 0 ? ' ' + current.comments.length : '') },
              { id: 'accept', label: 'Tasks & Acceptance' },
              { id: 'artifacts', label: 'Deliverables' + (artifacts.length > 0 ? ' ' + artifacts.length : '') },
            ]
            return h('div', { className: 'flex flex-wrap items-center gap-1 border-b border-separator-border pb-2', role: 'group', 'aria-label': 'Requirement detail sections' },
              tabs.map(tab => h(Button, {
                key: tab.id, 'aria-pressed': reqPane === tab.id ? 'true' : 'false', 'data-req-tab': tab.id,
                variant: reqPane === tab.id ? 'secondary' : 'ghost', size: 'sm',
                onClick: () => setReqPane(tab.id),
              }, tab.label)))
          })(),
          (() => {
            // 评审：草稿要先过评审才能拆卡；打回会退回草稿并留意见。
            const review = current.review ?? null
            const stateLabel = review === null ? 'Not submitted for review' : (REVIEW_LABEL[review.status] ?? review.status)
            const canSubmit = review === null || review.status === 'changes_requested'
            const canDecide = review !== null && review.status === 'pending'
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview', 'data-review': review === null ? 'none' : review.status },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Requirement Review'),
                h(Chip, { color: review?.status === 'approved' ? 'lime' : 'gray', className: 'ms-2', 'data-on': review?.status === 'approved' ? '1' : '0' }, stateLabel),
                review === null || review.at === 0 ? null : h('span', { className: HINT, style: { marginLeft: 'auto' } }, `${fmtTime(review.at)}${review.by === '' ? '' : ` · ${review.by}`}`),
              ),
              h('div', { className: PANEL_BODY },
                review !== null && String(review.note ?? '') !== ''
                  ? h('div', { className: HINT, style: { marginBottom: 8 } }, `Review feedback: ${review.note}`)
                  : null,
                h('div', { className: ROW, style: { flexWrap: 'wrap', gap: 8 } },
                  canSubmit ? h(Button, { variant: 'primary', size: 'sm', disabled: reviewBusy, onClick: () => void reviewRequirement('submit') }, reviewBusy ? 'Submitting…' : 'Submit for review') : null,
                  canDecide ? h(Button, { variant: 'primary', size: 'sm', disabled: reviewBusy, onClick: () => void reviewRequirement('approve') }, 'Approve review') : null,
                  canDecide ? h(Button, { variant: 'destructive', size: 'sm', disabled: reviewBusy, onClick: rejectReview }, 'Reject') : null,
                  review?.status === 'approved' ? h('span', { className: HINT }, 'Review approved; you can now split cards and dispatch work.') : null,
                ),
                reviewNote === null ? null : h('div', { className: HINT, style: { marginTop: 8 } }, reviewNote),
              ),
            )
          })(),
          (() => {
            /* 沟通区：需求级的追问与结论落在这里，而不是覆盖正文或散到卡上（issue #115）。 */
            const comments = Array.isArray(current.comments) ? current.comments : []
            const sendComment = async () => {
              const body = commentDraft.trim()
              if (body === '') return
              setCommentBusy(true)
              try {
                await api('/requirement/comment', { id: current.id, action: 'add', body, by: currentUser() })
                setCommentDraft('')
                toast('Posted to the requirement discussion')
                if (typeof onChanged === 'function') onChanged()
              } catch (error) { toast(error.message ?? String(error), 'error') }
              finally { setCommentBusy(false) }
            }
            const removeComment = async comment => {
              if (!(await confirmDialog('Delete this requirement comment? After deleting, it only remains in the history.', { title: 'Delete comment', danger: true, okText: 'Delete' }))) return
              setCommentBusy(true)
              try {
                await api('/requirement/comment', { id: current.id, action: 'remove', commentId: comment.id, by: currentUser() })
                toast('Deleted')
                if (typeof onChanged === 'function') onChanged()
              } catch (error) { toast(error.message ?? String(error), 'error') }
              finally { setCommentBusy(false) }
            }
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'discuss', 'data-requirement-comments': '' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Discussion'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, comments.length === 0 ? 'Nobody has said anything here yet' : `${comments.length} comments`),
              ),
              h('div', { className: PANEL_BODY },
                comments.length === 0
                  ? h('div', { className: HINT }, 'Product saying "returns must be considered here" or Architect asking "does the scope include franchises" - write it all here: it shows up directly on the requirement page, with no need to dig through card comments.')
                  : h('div', { className: C3, 'data-requirement-comment-list': '' },
                    comments.map((comment, index) => h('div', { key: comment.id, className: 'flex min-w-0 flex-col gap-1 border-b border-separator-border pb-3 last:border-b-0 last:pb-0', 'data-requirement-comment': comment.id },
                      h('div', { className: C4 },
                        h('span', { className: C1 }, comment.by || 'User'),
                        h('span', { className: HINT }, fmtTime(comment.at)),
                        (comment.edits ?? []).length > 0 ? h(Chip, { color: 'gray' }, `Edited ${comment.edits.length} times`) : null,
                        h(Button, { variant: 'ghost', size: 'sm', className: 'ms-auto', disabled: commentBusy, onClick: () => void removeComment(comment) }, 'Delete'),
                      ),
                      h('div', { className: 'md-content text-text-primary', 'data-requirement-comment-body': '' }, renderMarkdown(String(comment.body ?? ''))),
                    )),
                  ),
                h('div', { className: 'mt-3 flex min-w-0 flex-col gap-2', 'data-requirement-comment-composer': '' },
                  h(TextAreaField, {
                    rows: 3,
                    placeholder: 'Everything written here appears on the requirement page (Markdown supported, Ctrl/⌘+Enter to send)',
                    value: commentDraft,
                    onChange: event => setCommentDraft(event.target.value),
                    onKeyDown: event => {
                      if ((event.metaKey || event.ctrlKey) && (event.key === 'Enter' || event.key === 'NumpadEnter')) {
                        event.preventDefault()
                        void sendComment()
                      }
                    },
                  }),
                  h('div', { className: ROW, style: { justifyContent: 'flex-end' } },
                    h(Button, { variant: 'primary', size: 'sm', disabled: commentBusy || commentDraft.trim() === '', onClick: () => void sendComment() }, commentBusy ? 'Sending…' : 'Send'),
                  ),
                ),
              ),
            )
          })(),
          (link('PRD', links.prd) || link('Prototype', links.proto) || link('Acceptance criteria', links.acceptance))
            ? h('div', { className: ROW, 'data-req-panel': 'overview' }, link('PRD document', links.prd), link('Prototype', links.proto), link('Acceptance criteria', links.acceptance))
            : h(EmptyState, {
            'data-req-panel': 'overview',
            title: 'No PRD / prototype / acceptance criteria links registered yet',
            hint: 'The PRD and prototype are produced by Product after clarification; add them here, or click the button below to request them.',
            action: h(Button, { variant: 'ghost', size: 'sm', className: 'ms-2', onClick: async () => { const note = await promptDialog('What would you like Product to add?', { title: 'Ask Product for a PRD', defaultValue: 'Product needs to produce a PRD and prototype' }); if (note === null) return; try { await api('/requirement/request-prd', { id: current.id, by: currentUser(), note }); toast('Requested a PRD from Product'); onChanged() } catch (error) { toast(error.message ?? String(error), 'error') } } }, 'Ask Product for a PRD'),
          }),
          current.description
            ? h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Requirement Details'), current.source === 'business' ? h('span', { className: HINT, 'data-src': 'business' }, `Business request · ${current.requester?.name || 'Unsigned'}${current.requester?.dept ? ' (' + current.requester.dept + ')' : ''} · ${fmtTime(current.requester?.at || current.createdAt)}`) : null,
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, 'Markdown supported'),
              ),
              h('div', { className: PANEL_BODY },
                h('div', { className: 'md-content text-text-primary', 'data-requirement-desc': '' }, renderMarkdown(current.description)),
              ),
            )
            : h('div', { className: HINT }, 'No requirement description yet: write the product background, the problem to solve and the acceptance criteria here; click "Edit" on the right to add them.'),
(() => {
            // 变更记录：字段级 diff，谁在什么时候把标题/正文/优先级/状态/负责人/项目/迭代改了。
            const history = (current.history ?? []).slice().reverse()
            if (history.length === 0 || (current.change ?? null) !== null) return null
            const label = { title: 'Title', description: 'Requirement details', priority: 'Priority', status: 'Status', owner: 'Owner', project: 'Project', iteration: 'Iteration' }
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Change History'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, `Latest ${history.length}`),
              ),
              h('div', { className: PANEL_BODY },
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto' } },
                  history.map((item, index) => h('div', { key: `${item.at}-${index}`, style: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12 } },
                    h('span', { className: HINT, style: { flex: '0 0 auto', fontVariantNumeric: 'tabular-nums' } }, fmtTime(item.at)),
                    h('span', { style: { flex: '0 0 auto' } }, item.by === '' ? 'User' : item.by),
                    h(Chip, { color: 'gray', className: 'shrink-0' }, label[item.field] ?? item.field),
                    h('span', { className: HINT, style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                      `${item.from === '' ? '(empty)' : item.from} → ${item.to === '' ? '(empty)' : item.to}`),
                  )),
                ),
              ),
            )
          })(),
          (() => {
            // 需求池打分：RICE，影响面 × 影响度 × 置信度 / 成本，用来给需求排序。
            const pool = current.pool ?? { reach: 0, impact: 0, confidence: 0, effort: 0, score: 0 }
            const ask = async (label, hint, currentValue) => {
              const raw = await promptDialog(hint, { title: label, defaultValue: String(currentValue ?? 0) })
              if (raw === null) return null
              const value = Number(String(raw).trim())
              return Number.isFinite(value) && value >= 0 ? value : null
            }
            const score = async () => {
              const reach = await ask('Reach', 'How many users or transactions are affected? Put the estimation basis in the body', pool.reach); if (reach === null) return
              const impact = await ask('Impact', '3 massive / 2 high / 1 medium / 0.5 low', pool.impact); if (impact === null) return
              const confidence = await ask('Confidence', '100 backed by data / 80 backed by interviews / 50 only a guess (percent)', pool.confidence); if (confidence === null) return
              const effort = await ask('Effort', 'Person-days (development + testing + integration)', pool.effort); if (effort === null) return
              try { await api('/requirement/pool', { id: current.id, pool: { reach, impact, confidence, effort } }); toast('Backlog score updated'); await onChanged() }
              catch (cause) { toast(cause instanceof Error ? cause.message : String(cause), 'error') }
            }
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Backlog Score (RICE)'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, pool.score > 0 ? `Score ${pool.score}` : 'Not scored yet: without a score it cannot be prioritized against other requirements'),
                h(Button, { variant: 'ghost', size: 'sm', style: { marginLeft: 8 }, onClick: () => void score() }, pool.score > 0 ? 'Re-score' : 'Score'),
              ),
              pool.score > 0 ? h('div', { className: PANEL_BODY }, h('div', { className: ROW, style: { flexWrap: 'wrap', gap: 8 } },
                h(Chip, { color: 'gray' }, `Reach ${pool.reach}`),
                h(Chip, { color: 'gray' }, `Impact ${pool.impact}`),
                h(Chip, { color: 'gray' }, `Confidence ${pool.confidence}%`),
                h(Chip, { color: 'gray' }, `Effort ${pool.effort} person-days`),
                h(Chip, { color: 'lime', 'data-on': '1' }, `Score ${pool.score}`),
              )) : null,
            )
          })(),
                    (() => {
            // 待确认清单：澄清阶段没定下来的问题，回答完才允许拆卡。
            const questions = current.questions ?? []
            const openCount = questions.filter(item => item.status === 'open').length
            const call = async (body, done) => {
              try { await api('/requirement/questions', { id: current.id, ...body }); if (done) toast(done); await onChanged() }
              catch (cause) { toast(cause instanceof Error ? cause.message : String(cause), 'error') }
            }
            const addQuestion = async () => {
              const text = await promptDialog('What is the question that is not yet confirmed?', { title: 'Add an open question', placeholder: 'e.g. Is manual reissue allowed when a refund fails?' })
              if (text === null || text.trim() === '') return
              await call({ action: 'add', text }, 'Added to the open questions list')
            }
            const answerQuestion = async item => {
              const answer = await promptDialog(item.text, { title: 'Answer this question', defaultValue: item.answer ?? '', placeholder: 'State the conclusion and its basis' })
              if (answer === null || answer.trim() === '') return
              await call({ action: 'answer', questionId: item.id, answer }, 'Answered')
            }
            const removeQuestion = async item => {
              const ok = await confirmDialog('Delete this question?', { title: 'Delete open question', danger: true, okText: 'Delete' })
              if (ok !== true) return
              await call({ action: 'delete', questionId: item.id }, 'Deleted')
            }
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview', 'data-open': openCount > 0 ? '1' : '0' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Open Questions'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, openCount > 0 ? `${openCount} unanswered; cards can only be split after they are answered` : (questions.length === 0 ? 'During clarification, record anything uncertain here first' : 'All answered')),
                h(Button, { variant: 'ghost', size: 'sm', style: { marginLeft: 8 }, onClick: () => void addQuestion() }, '+ Add question'),
              ),
              h('div', { className: PANEL_BODY },
                questions.length === 0
                  ? h(EmptyState, { title: 'No open questions yet. During clarification, record the points that "need a business decision" here, to avoid guessing business rules.' })
                  : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, questions.map(item => h('div', {
                    key: item.id,
                    className: 'flex min-w-0 items-start gap-3 rounded-lg border border-separator-border bg-background-primary-default px-3 py-2',
                    'data-status': item.status,
                  },
                    h(Chip, { color: item.status === 'answered' ? 'lime' : 'yellow', 'data-on': item.status === 'answered' ? '1' : '0' }, item.status === 'answered' ? 'Answered' : 'Unanswered'),
                    h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
                      h('div', { style: { fontSize: 13 } }, item.text),
                      item.answer === '' || item.answer === undefined ? null : h('div', { className: HINT, style: { marginTop: 4 } }, `Answer: ${item.answer}`),
                    ),
                    h('div', { style: { display: 'flex', gap: 8, flex: '0 0 auto' } },
                      h(Button, { variant: 'ghost', size: 'sm', onClick: () => void answerQuestion(item) }, item.status === 'answered' ? 'Edit answer' : 'Answer'),
                      h(Button, { variant: 'destructive', size: 'sm', onClick: () => void removeQuestion(item) }, 'Delete'),
                    ),
                  ))),
              ),
            )
          })(),
          (() => {
            // 变更影响：需求改过之后，已经产出过东西的卡要按新版复核，签过的字已经作废。
            const change = current.change ?? null
            if (change === null) return null
            const affected = change.affected ?? []
            const affectedCases = change.affectedCases ?? []
            const byId = new Map(tasks.map(task => [task.id, task]))
            const statusLabel = id => (state.statuses.find(entry => entry.id === id)?.label) ?? id
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview', 'data-invalidated': change.invalidated ? '1' : '0' },
              h('div', { className: PANEL_HEAD },
                h('span', null, change.invalidated ? 'Change Impact (sign-off voided)' : 'Change Impact'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } },
                  `${fmtTime(change.at)}${change.by === '' ? '' : ` · ${change.by}`}`),
              ),
              h('div', { className: PANEL_BODY },
                (function () {
                  const rows = (current.history ?? []).slice().reverse()
                  if (rows.length === 0) return null
                  const label = { title: 'Title', description: 'Requirement details', priority: 'Priority', status: 'Status', owner: 'Owner', project: 'Project', iteration: 'Iteration' }
                  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto', marginBottom: 8, paddingBottom: 8, borderBottom: '1px dashed var(--border)' } },
                    h('div', { className: HINT, style: { fontWeight: 600 } }, `Change history · latest ${rows.length}`),
                    rows.map((item, index) => h('div', { key: `${item.at}-${index}`, style: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12 } },
                      h('span', { className: HINT }, fmtTime(item.at)),
                      h('span', null, item.by === '' ? 'User' : item.by),
                      h(Chip, { color: 'gray' }, label[item.field] ?? item.field),
                      h('span', { className: HINT }, `${item.from === '' ? '(empty)' : item.from} → ${item.to === '' ? '(empty)' : item.to}`),
                    )),
                  )
                })(),
                h('div', { className: HINT },
                  `Changed: ${(change.parts ?? []).join(', ')}. ${affected.length === 0
                    ? 'No cards with existing output were affected at the time, so no rework is needed.'
                    : `${affected.length} cards already produced output${affectedCases.length === 0 ? '' : `, ${affectedCases.length} test cases must be re-run`}; review them against the new version:`}`),
                affected.length === 0 ? null : h('div', { className: ROW, style: { flexWrap: 'wrap', gap: 8, marginTop: 8 } },
                  affected.map(item => h(Chip, {
                    key: item.id,
                    color: 'yellow',
                    'data-pt': 'open',
                    className: 'cursor-pointer',
                    title: item.title,
                    onClick: () => {
                      const task = byId.get(item.id)
                      if (task !== undefined && typeof onOpenTask === 'function') onOpenTask(task)
                    },
                  }, `${item.code || item.id} ${statusLabel(item.status)}`)),
                ),
                change.invalidated ? h('div', { className: HINT, style: { marginTop: 8 } }, 'The acceptance sign-off was cleared: these cards were built against the old version; sign off again after reviewing.') : null,
              ),
            )
          })(),
          // 上线足迹：这条需求对应的版本上过哪些环境（部署记录是人工登记的，平台不触发部署）。
          (() => {
            const deploys = current.deploys ?? []
            if (deploys.length === 0) return null
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Deployment Footprint'),
                h('span', { className: HINT, style: { marginLeft: 'auto' } }, 'From the release deployment records; recorded only, nothing is triggered'),
              ),
              h('div', { className: PANEL_BODY },
                h('div', { className: ROW, style: { flexWrap: 'wrap', gap: 8 } },
                  deploys.map(item => h(Chip, {
                    key: item.id,
                    color: 'soft',
                    'data-env': item.kind,
                    title: `${item.releaseName ?? ''} · ${fmtTime(item.at)} · ${item.by}`,
                  }, `${item.name} · ${fmtDate(item.at)}`)),
                ),
              ),
            )
          })(),
          h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'overview' },
            h('div', { className: PANEL_HEAD }, h('span', null, 'Dependencies & Order')),
            h('div', { className: PANEL_BODY },
              h('div', { className: ROW },
                h('span', { className: HINT }, 'Order number'),
                h(TextField, { 'aria-label': 'Order number', style: { width: 90 }, value: reqOrder, onChange: e => setReqOrder(e.target.value) }),
                h('span', { className: HINT }, 'If a required dependency is not delivered, this requirement is blocked at its exit gate'),
              ),
              h('div', { className: ROW, style: { flexWrap: 'wrap', gap: 12 } },
                requirements.filter(item => item.id !== current.id).map(item => h(CheckField, {
                  key: item.id,
                  'data-dep-check': item.id,
                  checked: reqDeps.includes(item.id),
                  /* 文字交给 CheckField 自己渲染（它内部有 <label>）。以前这里外面又套了一层
                     <label> —— 嵌套 label 会让点击触发两次 toggle（勾上又弹回），
                     而且两个 label 抢同一次点击，行为不确定。 */
                  onChange: event => {
                    const next = event?.target?.checked === true
                    setReqDeps(done => next ? [...done, item.id] : done.filter(id => id !== item.id))
                  },
                }, `${item.code || item.id} ${item.title} (${REQ_STATUS_LABEL[item.status] ?? item.status})`)),
                requirements.length <= 1 ? h('span', { className: HINT }, 'There is only this one requirement, so there is nothing to depend on yet.') : null,
              ),
              h('div', { className: ROW },
                h(Button, { variant: 'primary', size: 'sm', onClick: () => void saveDeps() }, 'Save Order & Dependencies'),
                depNote === null ? null : h('span', { className: HINT }, depNote),
              ),
            ),
          ),
          (() => {
            // 需求级门禁：卡全完成 + 功能点全覆盖 + 无阻塞/未结缺陷/失败用例 + 人工签字
            const progress = current.progress ?? null
            const gate = progress?.gate ?? { ready: false, blockers: ['The exit gate status has not loaded yet; it will refresh automatically'], warnings: [] }
            const stats = gate.stats ?? {}
            const signoff = current.signoff ?? null
            const pct = progress?.progress ?? (tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100))
            const covered = stats.coveredPoints ?? 0
            const pointTotal = stats.points ?? (current.points ?? []).length
            const casePass = stats.pass ?? passed
            const caseTotal = stats.cases ?? caseAgg.total
            return h('div', { className: `${PANEL} mt-4`, 'data-req-panel': 'accept' },
              h('div', { className: PANEL_HEAD },
                h('span', null, 'Requirement Exit Gate & Acceptance Sign-off'),
                h(Chip, { color: gate.ready ? 'lime' : 'yellow', className: 'ms-auto', 'data-pt': gate.ready ? 'covered' : 'open' },
                  gate.ready ? 'Ready to deliver' : `${gate.blockers.length} remaining`),
              ),
              h('div', { className: PANEL_BODY },
                h('div', { className: C5, 'data-check-progress': pct },
                  h(ProgressTrack, { percentage: pct, size: 'sm' }),
                  h('div', { className: HINT },
                    `${pct}% · ${done}/${tasks.length} cards done · feature points covered ${covered}/${pointTotal} · test cases passed ${casePass}/${caseTotal}`),
                ),
                (() => {
                  /* blocker + warning 一多就是十几行：先露 5 条，其余折叠，避免首屏只剩一片字。 */
                  const items = [
                    ...(gate.blockers ?? []).map(line => ({ kind: 'block', line })),
                    ...(gate.warnings ?? []).map(line => ({ kind: 'warn', line })),
                  ]
                  const head = items.slice(0, 5)
                  const rest = items.slice(5)
                  const row = item => h('div', {
                    key: item.kind + ':' + item.line,
                    className: item.kind === 'block' ? C2 : 'text-caption-1-regular text-status-yellow-text',
                    'data-kind': item.kind,
                  }, item.line)
                  return [
                    head.map(row),
                    rest.length === 0 ? null : h('details', { key: 'gate-rest', 'data-gate-more': String(rest.length) },
                      h('summary', { className: 'cursor-pointer text-caption-1-medium text-text-secondary' }, `Show remaining ${rest.length}`),
                      h('div', { className: 'mt-1 flex min-w-0 flex-col gap-1' }, rest.map(row))),
                  ]
                })(),
                gate.ready ? h('div', { className: HINT }, 'Gate passed: once signed off, this requirement counts as delivered.') : null,
                signoff === null
                  ? h('div', { className: 'flex flex-wrap items-center gap-3 rounded-lg bg-background-secondary-default px-3 py-2' },
                    h(TextField, {
                      style: { flex: 1, minWidth: 220 },
                      placeholder: 'Acceptance conclusion: what was delivered and what is left over',
                      value: reqSign, onChange: e => setReqSign(e.target.value),
                    }),
                    h(Button, {
                      variant: 'primary',
                      size: 'sm',
                      /* 空结论点下去只会弹一句提示（服务端也会 400），人容易以为“点了没反应”。 */
                      disabled: String(reqSign ?? '').trim() === '',
                      title: String(reqSign ?? '').trim() === '' ? 'Write a one-line acceptance conclusion first (what was delivered, what is left over)' : 'Once signed off, this requirement counts as delivered',
                      onClick: () => void signRequirement('sign'),
                    }, 'Sign Off Requirement'),
                    String(reqSign ?? '').trim() === ''
                      ? h('span', { className: HINT, style: { flexBasis: '100%' } }, 'Write a one-line acceptance conclusion first (what was delivered, what is left over); the button is enabled afterwards.')
                      : null,
                  )
                  : h('div', { className: 'flex flex-wrap items-center gap-3 rounded-lg bg-background-secondary-default px-3 py-2' },
                    h('div', { className: HINT, style: { flex: 1 } }, `${signoff.by} signed off at ${fmtTime(signoff.at)}: ${signoff.note}`),
                    h(Button, { variant: 'ghost', size: 'sm', onClick: () => void signRequirement('clear') }, 'Cancel sign-off'),
                  ),
                reqNote === null ? null : h('div', { className: HINT }, reqNote),
              ),
            )
          })(),
          h('div', { 'data-req-panel': 'artifacts', className: C3 },
          h('div', { className: SECTION }, 'Deliverable Archive (Feishu Drive)',
            h('div', { className: ACTIONS },
              folder.url ? h('a', { className: LINK, href: folder.url, target: '_blank', rel: 'noreferrer' }, 'Open folder') : null,
              h(Button, { variant: 'ghost', size: 'sm', disabled: driveBusy, onClick: () => void createFolder() }, folder.url ? 'Verify folder' : 'Create folder'),
              h(Button, {
                variant: 'secondary', size: 'sm', disabled: driveBusy || artifacts.length === 0,
                onClick: () => void syncReqArtifacts(),
              }, driveBusy ? 'Archiving…' : `Archive ${artifacts.length} deliverables`),
            )),
          h('div', { className: HINT }, folder.url
            ? `Folder: ${folder.name || folder.token}  Archived ${artifacts.filter(item => item.doc?.url).length}/${artifacts.length} deliverables`
            : (folder.error ? `Last creation failed: ${folder.error}` : 'No Drive folder yet; once created, every deliverable under this requirement is written into the folder as a Markdown document.')),
          driveNote ? h('div', { className: HINT }, driveNote) : null,
          /* 交付物清单：以前这个页签只有计数和「归档」按钮，看不到是哪几件、也点不开，
             只能回看板逐张卡翻。 */
          h('div', { className: SECTION, 'data-req-artifacts': '' }, `Deliverables (${artifacts.length})`,
            artifacts.length === 0
              ? h('div', { className: HINT }, 'No deliverables under this requirement yet: register them on the "Deliverables" tab of a card, then come back here to archive them together.')
              : h('div', { className: 'flex min-w-0 flex-col' },
                artifacts.map(item => h('div', { key: `${item.task.id}:${item.id}`, className: LISTROW, 'data-req-artifact': item.id },
                  h('div', { className: LISTROW_MAIN },
                    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
                      h('b', { className: C1 }, item.title || '(untitled deliverable)'),
                      h(Chip, { color: 'soft' }, ARTIFACT_KIND_LABEL[item.kind] ?? item.kind ?? 'Other'),
                      h(Chip, { color: item.doc?.url ? 'lime' : 'gray' }, item.doc?.url ? 'Archived' : (ARTIFACT_STATUS_LABEL[item.status] ?? item.status ?? 'Draft')),
                    ),
                    h('div', { className: HINT }, `${item.task.code || item.task.id} · ${item.task.title}${item.ref ? ` · ${item.ref}` : ''}`),
                  ),
                  h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenTask(item.task.id) }, 'Open card'),
                )))),
          h('div', { className: SECTION }, 'Documents & Baseline',
            h(Button, { variant: 'ghost', size: 'sm', onClick: () => void openDoc(null) }, '+ Add document'),
          ),
          current.baseline
            ? h('div', { className: 'flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator-border bg-background-secondary-default px-3 py-2' },
              h('div', { className: C5 },
                h('b', { className: C1 }, `Current baseline ${current.baseline.version}`),
                h('span', null, `${current.baseline.title} · effective ${fmtTime(current.baseline.at)} · ${current.baseline.by || 'User'} · body ${current.baseline.contentLength ?? 0} chars`),
              ),
              h(Button, { variant: 'ghost', size: 'sm', title: 'Compare the current document with this baseline line by line (read-only)', onClick: () => void compareBaseline() }, baseDiff === null ? 'Compare with baseline' : 'Collapse comparison'),
              h(Button, { variant: 'ghost', size: 'sm', title: 'Restore the body to this baseline; version +1, sign-off voided', onClick: () => void rollbackBaseline() }, 'Roll back to baseline'),
              h(Button, { variant: 'ghost', size: 'sm', onClick: () => void clearBaseline() }, 'Cancel baseline'),
            )
            : h('div', { className: 'flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator-border px-3 py-2', 'data-empty': '1' },
              h('div', { className: C5 },
                h('b', { className: C1 }, 'No baseline yet'),
                h('span', null, 'After the PRD review passes, click "Set as baseline"; cards created afterwards will record which version they use.'),
              ),
            ),
          current.baseline !== null && baseDiff !== null
            ? h('div', { className: 'mt-3 flex min-w-0 flex-col overflow-hidden rounded-xl border border-separator-border' },
              h('div', { className: 'flex flex-wrap items-center gap-2 border-b border-separator-border bg-background-secondary-default px-3 py-2 text-body-2-medium' },
                h('b', null, `Baseline ${baseDiff.version} → current: ${baseDiff.docTitle}`),
                h('span', { className: HINT }, baseDiff.summary.added + baseDiff.summary.removed === 0
                  ? 'No change in the body'
                  : `+${baseDiff.summary.added} lines / −${baseDiff.summary.removed} lines`),
              ),
              h('div', { className: 'max-h-80 overflow-auto p-2 font-mono text-caption-1-regular' },
                baseDiff.rows.slice(0, 400).map((row, index) => h('div', {
                  key: index,
                  className: row.kind === 'add'
                    ? 'whitespace-pre-wrap rounded bg-background-tertiary-default px-2 py-1 text-status-lime-text'
                    : row.kind === 'del'
                      ? 'whitespace-pre-wrap rounded bg-background-tertiary-error px-2 py-1 text-text-error-primary'
                      : 'whitespace-pre-wrap px-2 py-1 text-text-tertiary',
                  'data-kind': row.kind,
                }, `${row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '} ${row.text}`)),
                baseDiff.rows.length > 400 ? h('div', { className: HINT }, `(${baseDiff.rows.length - 400} more lines not shown)`) : null,
              ),
            )
            : null,
          (current.docs ?? []).length === 0
            ? h('div', { className: HINT, style: { marginTop: 8 } }, 'No documents registered yet. Add a PRD link first and paste the body in; after the review passes, set it as the baseline.')
            : h('div', null,
              h('div', { className: ROW, style: { marginTop: 8, gap: 8, alignItems: 'center' } },
                h(Button, { variant: 'ghost', size: 'sm', onClick: () => void expandAllDocs() }, docAll === null ? 'Expand all' : 'Collapse all'),
                h('span', { className: HINT }, `${(current.docs ?? []).length} documents; expand to read the Markdown body directly`)),
              h('div', { className: 'mt-2 flex min-w-0 flex-col' }, (current.docs ?? []).map(doc => h('div', { key: doc.id, className: 'flex min-w-0 flex-col' }, h('div', { className: 'flex min-w-0 items-start justify-between gap-4 border-b border-separator-border py-2 last:border-b-0' },
              h(Chip, { color: 'soft', 'data-doc': doc.kind }, DOC_KIND_LABEL[doc.kind] ?? doc.kind),
              h('div', { className: LISTROW_MAIN },
                h('div', { className: 'flex flex-wrap items-center gap-2 text-body-2-medium text-text-primary' },
                  doc.url === '' ? doc.title : h('a', { className: LINK, href: doc.url, target: '_blank', rel: 'noreferrer' }, doc.title),
                  h('span', { className: CODE }, doc.version),
                  h(Chip, { color: 'gray', 'data-docstatus': doc.status }, DOC_STATUS_LABEL[doc.status] ?? doc.status),
                ),
                h('div', { className: HINT }, `Body ${doc.contentLength ?? 0} chars · ${doc.by || '—'} · ${doc.at > 0 ? fmtTime(doc.at) : '—'}`),
              ),
              h('div', { className: ACTIONS },
                doc.status === 'baseline' ? null : h(Button, { variant: 'ghost', size: 'sm', onClick: () => void baselineDoc(doc.id) }, 'Set as baseline'),
                h(Button, { variant: 'ghost', size: 'sm', title: 'Read the body directly (rendered as Markdown)', onClick: () => void readDoc(doc.id) }, docReader !== null && docReader.id === doc.id ? 'Collapse' : 'Read'),
                h(Button, { variant: 'ghost', size: 'sm', onClick: () => void openDoc(doc.id) }, 'Edit'),
                h(Button, { variant: 'destructive', size: 'sm', onClick: () => void removeDoc(doc.id) }, 'Delete'),
              ),
            ),
            docReader !== null && docReader.id === doc.id
              ? h('div', { className: 'md-content mt-2 rounded-xl border border-separator-border bg-background-secondary-default p-3' }, docReader.busy
                ? h('span', { className: HINT }, 'Reading…')
                : (docReader.content.trim() === '' ? h('span', { className: HINT }, 'This document has no body yet.') : renderMarkdown(docReader.content)))
              : (docAll !== null && docAll[doc.id] !== undefined
                ? h('div', { className: 'md-content mt-2 rounded-xl border border-separator-border bg-background-secondary-default p-3' }, docAll[doc.id].trim() === ''
                  ? h('span', { className: HINT }, 'This document has no body yet.')
                  : renderMarkdown(docAll[doc.id]))
                : null),
            )))),
          docNote === null ? null : h('div', { className: HINT, style: { marginTop: 8 } }, docNote),
          docForm === null ? null : h('div', { className: `${PANEL} mt-3` },
            h('div', { className: PANEL_HEAD }, docForm.id === undefined ? 'Add Document' : `Edit ${docForm.title}`),
            h('div', { className: PANEL_BODY },
              h('div', { className: ROW, style: { gap: 12 } },
                h('div', { className: FIELD, style: { flex: '0 0 150px' } },
                  h('div', { className: LABEL }, 'Type'),
                  h(Select, {
                    className: 'w-full', value: docForm.kind, options: docKindOptions,
                    'aria-label': 'Document type',
                    onChange: e => setDocForm({ ...docForm, kind: e.target.value }),
                  }),
                ),
                h('div', { className: FIELD, style: { flex: '1 1 220px' } },
                  h('div', { className: LABEL }, 'Title'),
                  h(TextField, { value: docForm.title, placeholder: 'e.g. Member points redemption PRD', onChange: e => setDocForm({ ...docForm, title: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: '0 0 110px' } },
                  h('div', { className: LABEL }, 'Version'),
                  h(TextField, { value: docForm.version, placeholder: 'v1.0', onChange: e => setDocForm({ ...docForm, version: e.target.value }) }),
                ),
              ),
              h('div', { className: ROW, style: { gap: 12 } },
                h('div', { className: FIELD, style: { flex: '1 1 auto' } },
                  h('div', { className: LABEL }, 'Feishu document link'),
                  h(TextField, { value: docForm.url, placeholder: 'https://<tenant>.feishu.cn/wiki/…', onChange: e => setDocForm({ ...docForm, url: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: '0 0 auto', justifyContent: 'flex-end' } },
                  h('div', { className: LABEL }, ' '),
                  h(Button, { variant: 'secondary', size: 'sm', disabled: docBusy, onClick: () => void pullDoc() }, docBusy ? 'Pulling…' : 'Pull body from link'),
                ),
              ),
              h('div', { className: FIELD },
                h('div', { className: LABEL }, 'Document body (paste it yourself if it cannot be pulled; Dev and QA both read this copy)'),
                h(MdField, { rows: 8, value: docForm.content, onChange: e => setDocForm({ ...docForm, content: e.target.value }) }),
              ),
              h('div', { className: ROW, style: { justifyContent: 'flex-end', gap: 8 } },
                h(Button, { variant: 'secondary', size: 'sm', onClick: () => { setDocForm(null); setDocNote(null) } }, 'Cancel'),
                h(Button, { variant: 'primary', size: 'sm', disabled: docBusy, onClick: () => void saveDoc() }, 'Save Document'),
              ),
            ),
          ),
          ),
          h('div', { 'data-req-panel': 'accept', className: C3 },
          h('div', { className: SECTION },
            h('div', { className: C1 }, 'Requirement Change Impact'),
            h('div', { className: 'max-w-2xl text-caption-1-regular text-text-tertiary' }, 'When a requirement changes, the cards and test cases below need another look. Click to calculate on demand; no data is changed.'),
          ),
          h('div', { className: ROW, style: { gap: 8, alignItems: 'center', marginBottom: 8 } },
            h(Button, { variant: 'secondary', size: 'sm', disabled: impactBusy || currentForDeps === null, onClick: () => void loadImpact() }, impactBusy ? 'Calculating…' : 'Calculate impact'),
            impact === null || impact.summary === undefined || impact.summary === null
              ? h('span', { className: HINT }, 'Not calculated yet')
              : h('span', { className: HINT }, `Cards ${impact.summary.cards ?? 0} · test cases ${impact.summary.cases ?? 0} (${impact.summary.runnable ?? 0} can run automatically) · failing ${impact.summary.failing ?? 0}${(impact.summary.staleCases ?? 0) > 0 ? ` · ${impact.summary.staleCases} to re-run` : ''}`),
          ),
          impact === null || impact.summary === undefined || impact.summary === null || (impact.cards ?? []).length === 0
            ? null
            : h('div', { className: 'flex max-h-40 flex-col gap-2 overflow-auto' },
              impact.cards.slice(0, 12).map(item => h('div', { key: item.id, className: 'flex min-w-0 items-center gap-2 border-b border-separator-border py-2 last:border-b-0' },
                h('span', { className: 'min-w-0 truncate text-body-2-medium text-text-primary' }, (item.code === '' ? '' : item.code + ' ') + item.title),
                h('span', { className: HINT }, item.status),
              )),
              impact.cards.length > 12 ? h('div', { className: HINT }, `${impact.cards.length - 12} more`) : null,
            ),
          h('div', { className: SECTION },
            h('div', { className: C1 }, 'Feature Points & Traceability Matrix'),
            h('div', { className: 'max-w-2xl text-caption-1-regular text-text-tertiary' }, 'Feature points are the skeleton of a requirement: one feature point maps to several cards and several test cases. Cards and test cases both carry a pointId, so here you can see which ones nobody is working on and which are unverified.'),
          ),
          matrixState.status === 'loading'
            ? h('div', { className: HINT, style: { padding: '8px 0' }, 'data-matrix-loading': '' }, 'Reading feature points and matrix…')
            : matrixState.status === 'error'
              ? h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border-error-default bg-background-secondary-default px-3 py-2', 'data-matrix-error': '' },
                h('span', { className: C2 }, `Unable to read feature points: ${matrixState.error}`),
                h(Button, { variant: 'secondary', size: 'sm', onClick: () => void loadMatrix(current.id) }, 'Retry'),
                h('span', { className: HINT }, 'This does not mean "no feature points" - do not rush to add new ones'))
              : matrix === null || matrix === undefined || matrix.summary === undefined || matrix.summary === null
                ? h('div', { className: HINT, style: { padding: '8px 0' }, 'data-matrix-empty': '' }, 'No feature points yet. Click "+ Add feature point" to break the requirement into deliverable, verifiable items.')
                : h('div', { className: 'mt-2 flex min-w-0 flex-col gap-2' },
              h('div', { className: 'text-caption-1-regular text-text-secondary' },
                `Feature points ${matrix.summary.points} · covered ${matrix.summary.coveredPoints}${matrix.summary.pointsWithoutCases > 0 ? ` (${matrix.summary.pointsWithoutCases} have no test cases yet, coverage ${matrix.summary.coverageRate}%)` : ''} · cards ${matrix.summary.cards} (${matrix.summary.looseCards} unassigned) · test cases ${matrix.summary.cases} (${matrix.summary.pass} passed${matrix.summary.fail > 0 ? `, ${matrix.summary.fail} failed` : ''}${matrix.summary.staleCases > 0 ? `, ${matrix.summary.staleCases} to re-run` : ''}) · pass rate ${matrix.summary.passRate}%`,
              ),
              /* 口径写明白：不然读者会自己推断成"一卡一点，覆盖率有天花板"（issue #9 第 5 条的真事） */
              h('div', { className: HINT, style: { marginBottom: 8 } },
                'Coverage is counted per feature point: one feature point can map to several cards and test cases. The pointId on a test case takes precedence - test cases on the same card can cover different feature points (if empty, the feature point on the card is used).'),
              /* 官方 Table：需求矩阵本来就是一张表（编号 / 功能点 / 覆盖 / 卡与用例 / 操作），
                 原来是一串 div 拼的功能点行。RAC 的 collection 组件不能被自定义组件包住，
                 所以直接用 table.tsx 的再导出。 */
              /* 勾选 + 批量覆盖验收条件 */
              h('div', { className: 'mb-2 flex min-w-0 flex-wrap items-center gap-2', 'data-point-bulk': '' },
                h('span', { className: HINT }, `${selectedPointIds.size} feature points selected`),
                h(Button, { variant: 'secondary', size: 'sm', disabled: selectedPointIds.size === 0, onClick: () => setBulkAcceptance({ text: '' }) }, 'Bulk set acceptance criteria'),
                selectedPointIds.size === 0 ? null : h(Button, { variant: 'ghost', size: 'xs', onClick: () => setSelectedPointIds(new Set()) }, 'Clear selection')),
              bulkAcceptance === null ? null : h('div', { className: `${PANEL} mb-2`, 'data-point-bulk-form': '' },
                h('div', { className: PANEL_HEAD }, `Bulk set acceptance criteria (${selectedPointIds.size} selected)`),
                h('div', { className: PANEL_BODY },
                  h('div', { className: HINT }, 'One per line; this replaces all acceptance criteria of the selected feature points, and test cases attached to those criteria will become "unlinked".'),
                  h(TextAreaField, { rows: 4, value: bulkAcceptance.text, 'aria-label': 'Bulk acceptance criteria', onChange: event => setBulkAcceptance({ text: event.target.value }) }),
                  h('div', { className: ROW, style: { justifyContent: 'flex-end', gap: 8 } },
                    h(Button, { variant: 'secondary', size: 'sm', onClick: () => setBulkAcceptance(null) }, 'Cancel'),
                    h(Button, { variant: 'primary', size: 'sm', onClick: () => void applyBulkAcceptance() }, 'Replace acceptance criteria'),
                  ),
                ),
              ),
          pointForm === null ? null : h('div', { className: `${PANEL} mb-2`, ref: pointFormRef, 'data-point-form': '' },
            h('div', { className: PANEL_HEAD }, pointForm.id === undefined ? 'New Feature Point' : `Edit Feature Point ${pointForm.id}`),
            h('div', { className: PANEL_BODY },
              h('div', { className: FIELD },
                h('div', { className: LABEL }, 'Feature point title'),
                h(TextField, { value: pointForm.title, placeholder: 'e.g. Checkout page shows available points', onChange: event => setPointForm({ ...pointForm, title: event.target.value }) }),
              ),
              h('div', { className: FIELD },
                h('div', { className: LABEL }, 'Description'),
                h(MdField, { rows: 3, value: pointForm.description ?? '', onChange: event => setPointForm({ ...pointForm, description: event.target.value }) }),
              ),
              h('div', { className: FIELD },
                h('div', { className: LABEL }, 'Acceptance criteria (one per line: what counts as done)'),
                h(TextAreaField, { rows: 4, value: pointForm.acceptanceText ?? '', onChange: event => setPointForm({ ...pointForm, acceptanceText: event.target.value }) }),
              ),
              h('div', { className: ROW, style: { gap: 12 } },
                h('div', { className: FIELD, style: { flex: '0 0 150px' } },
                  h('div', { className: LABEL }, 'Priority'),
                  h(Select, {
                    className: 'w-full', value: pointForm.priority, options: pointPriorityOptions,
                    'aria-label': 'Feature point priority',
                    onChange: event => setPointForm({ ...pointForm, priority: event.target.value }),
                  }),
                ),
                h('div', { className: FIELD, style: { flex: '0 0 150px' } },
                  h('div', { className: LABEL }, 'Status'),
                  h(Select, {
                    className: 'w-full', value: pointForm.status, options: pointStatusOptions,
                    'aria-label': 'Feature point status',
                    onChange: event => setPointForm({ ...pointForm, status: event.target.value }),
                  }),
                ),
              ),
              h('div', { className: ROW, style: { justifyContent: 'flex-end', gap: 8 } },
                h(Button, { variant: 'secondary', size: 'sm', onClick: () => setPointForm(null) }, 'Cancel'),
                h(Button, { variant: 'primary', size: 'sm', onClick: () => void savePoint() }, 'Save Feature Point'),
              ),
            ),
          ),
              (() => {
                /* 历史/降级数据里，功能点可能没有 cards / cases / acceptance（老服务或导入数据）：
                   以前行内直接读 point.cards.length，一渲染就整页「渲染失败」。这里统一补空形状。 */
                const raw = (matrix.points ?? []).map(point => ({
                  ...point,
                  cards: Array.isArray(point.cards) ? point.cards : [],
                  acceptance: Array.isArray(point.acceptance) ? point.acceptance : [],
                  cases: { total: 0, pass: 0, fail: 0, pending: 0, stale: 0, ...(point.cases ?? {}) },
                }))
                const query = matrixQuery.trim().toLowerCase()
                const points = raw.filter(point => {
                  if (matrixOnlyOpen === true && point.covered === true) return false
                  if (query === '') return true
                  const hay = [point.id, point.title, ...point.acceptance.map(item => String(item.text ?? ''))].join(' ').toLowerCase()
                  return hay.includes(query)
                })
                return h(React.Fragment, null,
                  h('div', { className: 'mb-2 flex min-w-0 flex-wrap items-center gap-2', 'data-matrix-filter': '' },
                    h('div', { className: 'w-64 max-w-full' },
                      h(TextField, { value: matrixQuery, placeholder: 'Filter by ID / feature point / acceptance criteria…', 'aria-label': 'Filter feature points', onChange: event => setMatrixQuery(event.target.value) })),
                    /* 不要再套 <label>：CheckField（BoardUI Checkbox）自己会渲染 label，
                       嵌套 label 会让一次点击触发两次 toggle（勾上又弹回）。 */
                    h('div', { className: 'flex items-center gap-1 text-caption-1-regular text-text-secondary' },
                      h(CheckField, { checked: matrixOnlyOpen, onChange: event => setMatrixOnlyOpen(event.target.checked) }, 'Uncovered only')),
                    h('span', { className: HINT, 'data-matrix-count': points.length }, `Showing ${points.length} / ${raw.length}`),
                    matrixQuery !== '' || matrixOnlyOpen === true
                      ? h(Button, { variant: 'ghost', size: 'xs', onClick: () => { setMatrixQuery(''); setMatrixOnlyOpen(false) } }, 'Clear filter')
                      : null),
                  points.length === 0
                    ? h(EmptyState, { title: 'No matching feature points' })
                    : h(Table, { size: 'sm', 'aria-label': 'Requirement traceability matrix' },
                h(TableHeader, null,
                  /* 表头不放 Checkbox：RAC 的 Table 会把表头里的勾选框当成 selection 列、要求 slot="selection"。
                     放一个纯文本按钮做全选/清空，行内勾选照旧。 */
                  h(TableColumn, { id: 'pick' },
                    h(Button, {
                      variant: 'ghost', size: 'xs',
                      'aria-label': points.length > 0 && points.every(point => selectedPointIds.has(point.id)) ? 'Clear feature point selection' : 'Select all feature points',
                      onClick: () => {
                        const all = points.length > 0 && points.every(point => selectedPointIds.has(point.id))
                        setSelectedPointIds(previous => {
                          const nextSet = new Set(previous)
                          for (const point of points) {
                            if (all) nextSet.delete(point.id)
                            else nextSet.add(point.id)
                          }
                          return nextSet
                        })
                      },
                    }, points.length > 0 && points.every(point => selectedPointIds.has(point.id)) ? 'Clear' : 'Select all')),
                  h(TableColumn, { id: 'code', isRowHeader: true }, 'ID'),
                  h(TableColumn, { id: 'point' }, 'Feature point'),
                  h(TableColumn, { id: 'covered' }, 'Coverage'),
                  h(TableColumn, { id: 'progress' }, 'Cards & test cases'),
                  h(TableColumn, { id: 'actions' }, 'Actions'),
                ),
                h(TableBody, null,
                      points.map(point => h(TableRow, { key: point.id, id: point.id },
                    h(TableCell, null,
                      // Checkbox 适配层不透传 data-*，钩子挂在外层 span 上（探针按它勾选）。
                      h('span', { 'data-point-pick': point.id },
                        h(CheckField, {
                          checked: selectedPointIds.has(point.id),
                          'aria-label': `Select feature point ${point.id}`,
                          onChange: event => {
                            const checked = event.target.checked === true
                            setSelectedPointIds(previous => {
                              const next = new Set(previous)
                              if (checked) next.add(point.id)
                              else next.delete(point.id)
                              return next
                            })
                          },
                        }))),
                    h(TableCell, null, h('span', { className: CODE }, point.id)),
                    h(TableCell, { className: 'align-top' },
                      h('b', null, point.title),
                      (() => {
                        const description = String(point.description ?? '')
                        if (description === '') return null
                        const open = openPointIds.has(point.id)
                        const summary = description
                          .replace(/[#*`>|_~]/g, '')
                          .replace(/\s+/g, ' ')
                          .trim()
                          .slice(0, 90)
                        return h(React.Fragment, null,
                          open
                            ? h('div', { className: 'md-content text-text-primary' }, renderMarkdown(point.description))
                            : h('div', { className: 'text-caption-1-regular text-text-tertiary', title: description }, summary + (summary.length >= 90 ? '…' : '')),
                          h(Button, {
                            variant: 'ghost', size: 'xs', className: 'mt-1 self-start',
                            onClick: () => setOpenPointIds((previous) => {
                              const next = new Set(previous)
                              if (next.has(point.id)) next.delete(point.id)
                              else next.add(point.id)
                              return next
                            }),
                          }, open ? 'Collapse' : 'Full text'),
                        )
                      })(),
                    ),
                    h(TableCell, null,
                      h(Chip, { color: point.covered ? 'lime' : 'gray', 'data-pt': point.covered ? 'covered' : 'open' }, point.covered ? 'Covered' : 'Uncovered'),
                    ),
                    h(TableCell, null,
                      h('div', { className: 'text-caption-1-regular text-text-tertiary' },
                        `Cards ${point.cards.length}${point.cards.length === 0 ? ' (nobody on it yet)' : ': ' + point.cards.map(card => card.code || card.id).join(', ')}`,
                        ` · test cases ${point.cases.total} (${point.cases.pass} passed${point.cases.fail > 0 ? `, ${point.cases.fail} failed` : ''}${point.cases.pending > 0 ? `, ${point.cases.pending} not run` : ''})`,
                        point.acceptance.length === 0 ? '' : ` · acceptance criteria ${point.acceptance.filter(item => item.covered).length}/${point.acceptance.length}`,
                        (point.cases.stale ?? 0) > 0 ? ` · ${point.cases.stale} to re-run` : '',
                      ),
                    ),
                    h(TableCell, null,
                      h('div', { className: ACTIONS },
                        h(Button, {
                          variant: 'ghost', size: 'sm',
                          'data-point-edit': point.id,
                          onClick: () => {
                            const editing = pointForm !== null && pointForm.id === point.id
                            if (editing) setPointForm(null)
                            else openPointForm({ ...point, acceptanceText: (point.acceptance ?? []).map(item => item.text).join('\n') })
                          },
                        }, pointForm !== null && pointForm.id === point.id ? 'Editing' : 'Edit'),
                        h(Button, { variant: 'destructive', size: 'sm', onClick: () => void removePoint(point.id) }, 'Delete'),
                      ),
                    ),
                  )),
                ),
              )
            )
              })(),
              (matrix.loose ?? []).length === 0 ? null : h('div', { className: 'mt-3 flex min-w-0 flex-col gap-2 rounded-xl border border-dashed border-separator-border p-3' },
                h('div', { className: HINT, style: { marginBottom: 8 } }, `${matrix.loose.length} more cards are not assigned to a feature point; pick one to attach them to, so the matrix is complete:`),
                matrix.loose.map(card => h('div', { key: card.id, className: 'flex min-w-0 items-center gap-2' },
                  h('span', { className: CODE }, card.code || card.id),
                  h('span', { className: 'min-w-0 flex-1 truncate text-body-2-regular text-text-primary' }, card.title),
                  h(Select, {
                    className: 'w-56',
                    value: '',
                    'aria-label': 'Attach card to a feature point',
                    options: [
                      { value: '', label: 'Attach to…' },
                      ...(matrix.points ?? []).map(point => ({ value: point.id, label: `${point.id} ${point.title}` })),
                    ],
                    onChange: event => { if (event.target.value !== '') void assignLoose(card.id, event.target.value) },
                  }),
                )),
              ),
            ),
          h('div', { className: ROW, style: { gap: 8, marginTop: 12, alignItems: 'center' } },
            h(Button, { variant: 'secondary', size: 'sm', onClick: () => setPointForm(blankPoint()) }, '+ Add feature point'),
            h(Button, { variant: 'primary', size: 'sm', disabled: splitBusy, onClick: () => void splitPoints() }, splitBusy ? 'Splitting…' : 'Split cards from uncovered feature points'),
            h(Button, { variant: 'ghost', size: 'sm', onClick: () => { if (current !== null) void loadMatrix(current.id) } }, 'Refresh matrix'),
            splitNote === null ? null : h('span', { className: HINT }, splitNote),
            matrixNote === null ? null : h('span', { className: HINT }, matrixNote),
          ),
          h('div', { className: 'grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7' },
            h('div', { className: STATBOX }, h('b', { className: STATVALUE }, `${done}/${tasks.length}`), h('span', { className: LABEL }, 'Cards done')),
            h('div', { className: STATBOX }, h('b', { className: blocked > 0 ? `${STATVALUE} text-text-error-primary` : STATVALUE }, String(blocked)), h('span', { className: LABEL }, 'Blocked')),
            h('div', { className: STATBOX }, h('b', { className: bugs > 0 ? `${STATVALUE} text-text-error-primary` : STATVALUE }, String(bugs)), h('span', { className: LABEL }, 'Open bugs')),
            h('div', { className: STATBOX }, h('b', { className: STATVALUE }, `${check.done}/${check.total}`), h('span', { className: LABEL }, 'Acceptance checklist')),
            h('div', { className: STATBOX }, h('b', { className: STATVALUE }, `${caseAgg.pass}/${caseAgg.total}`), h('span', { className: LABEL }, 'Cases passed')),
            h('div', { className: STATBOX }, h('b', { className: STATVALUE }, String(artifacts.length)), h('span', { className: LABEL }, 'Deliverables')),
            h('div', { className: STATBOX }, h('b', { className: STATVALUE }, String(mrs.length)), h('span', { className: LABEL }, 'MR')),
          ),
          h('div', { className: SECTION }, `${tasks.length} cards under this requirement`),
          tasks.length === 0
            ? h(EmptyState, { title: 'No cards attached yet. Choose this requirement when creating a card; the number is assigned automatically.' })
            : h('div', { className: 'flex min-w-0 flex-col' }, tasks.map(task => h('div', {
                key: task.id,
                className: `${LISTROW} cursor-pointer hover:bg-background-primary-hover`,
                onClick: () => onOpenTask(task.id),
              },
                h('div', { className: LISTROW_MAIN },
                  h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 text-body-2-medium text-text-primary' },
                    task.code ? h(Chip, { color: 'gray', className: 'font-mono' }, task.code) : null,
                    h('span', null, task.title),
                  ),
                  h('div', { className: HINT }, `${statusLabel(task.status)}${(() => {
                    const name = task.expert === '' ? '' : ((state.config.experts ?? []).find(entry => entry.id === task.expert)?.name ?? task.expert)
                    return name === '' ? '' : ` · ${name}`
                  })()}${task.dueAt > 0 ? ` · due ${fmtDate(task.dueAt)}` : ''}`),
                ),
                h('div', { className: ACTIONS },
                  task.blocked !== undefined && task.blocked !== null ? h(Chip, { color: 'rose' }, 'Blocked') : null,
                  task.type === 'bug' ? h(Chip, { color: 'rose', 'data-sev': task.severity ?? 'p2' }, 'BUG') : null,
                ),
              ))),
          mrs.length > 0 ? h('div', null,
            h('div', { className: SECTION }, 'Linked MRs'),
            mrs.map(task => h('div', { key: task.id, className: HINT }, (task.githubPr?.number ?? 0) > 0 ? `${task.code || task.id} · PR #${task.githubPr.number} ${task.githubPr.title ?? ''} (${task.githubPr.merged ? 'merged' : task.githubPr.draft ? 'draft' : task.githubPr.state || 'open'})` : `${task.code || task.id} · legacy MR !${task.gitlabMR.iid} ${task.gitlabMR.title ?? ''} (${task.gitlabMR.state || 'open'})`)),
          ) : null,
          ),
        )
      })()

return h('div', { className: PAGE, 'data-requirements-page': '' },
        error !== null ? h('div', { className: C2, style: { marginBottom: 12 } }, error) : null,
        formPanel,
        /* 工具栏是页面级动作，必须放在两列网格之外：
           以前它和「列表」「明细」一起塞进 grid-cols-[20rem_1fr]（两列三个子元素），
           结果明细被挤到第一列的 20rem 里，正文预览只有 252px 宽。 */
        h('div', { className: 'flex flex-wrap items-center gap-2 pb-2' },
          h('span', { className: HINT }, 'Start a new requirement here:'),
          h(Button, {
            variant: 'primary', size: 'sm',
            onClick: () => openNew(),
          }, 'New Requirement'),
          h(Button, {
            variant: 'secondary', size: 'sm', 'data-action': 'import-spec',
            title: 'Import cards from a structured Markdown spec (.md) or a .zip of specs',
            onClick: () => setImporting(true),
          }, 'Import Spec (.md / .zip)'),
        ),
        importing ? h(ImportSpecDialog, { state, onClose: () => setImporting(false), onImported: onChanged }) : null,
        h('div', { className: 'grid grid-cols-1 items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]' },
          h('div', { className: C6, 'data-requirement-list': '' },
            /* 左栏只有 20rem：三件挤一行会折成三行，所以分两行——
               第一行「计数 + 来源筛选」，第二行搜索独占宽度。内联的 190×28 去掉了。 */
            h('div', { className: 'flex items-center justify-between gap-2 text-caption-1-regular text-text-tertiary' },
              h('span', { className: 'shrink-0 tabular-nums' }, `Requirements ${visibleRequirements.length}${visibleRequirements.length === requirements.length ? '' : ` / ${requirements.length}`}`),
              h(Button, {
                variant: 'ghost', size: 'sm',
                title: 'Filter by source: All / Business request / Internal',
                onClick: () => {
                  const next = reqSource === 'all' ? 'business' : reqSource === 'business' ? 'internal' : 'all'
                  setReqSource(next)
                  try { window.localStorage.setItem('dsh-studio:reqsrc', next) } catch { /* 隐私模式写不了 localStorage，不影响本次筛选 */ }
                },
              }, reqSource === 'all' ? 'Source: All' : reqSource === 'business' ? 'Source: Business request' : 'Source: Internal'),
            ),
            h(TextField, {
              placeholder: 'Search ID / title / owner',
              value: reqQuery,
              onChange: event => setReqQuery(event.target.value),
            }),
            visibleRequirements.length === 0
              ? h(EmptyState, {
                title: requirements.length === 0
                  ? 'No requirements yet. Create one first - all later cards, test cases, bugs and MRs hang under it.'
                  : 'No requirements match the filter: clear the search term, or switch the source back to "All".',
              })
              : visibleRequirements.map(req => {
                  const tasks = tasksOf(req.id)
                  const reqDone = tasks.filter(task => task.status === 'done').length
                  const pct = req.progress?.progress ?? (tasks.length === 0 ? 0 : Math.round((reqDone / tasks.length) * 100))
                  const gate = req.progress?.gate ?? null
                  return h('div', {
                    key: req.id,
                    className: req.id === selected
                      ? 'flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-accent-500 bg-background-secondary-default px-3 py-2'
                      : 'flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-separator-border bg-background-primary-default px-3 py-2 hover:border-border-button-hover',
                    'data-on': req.id === selected ? '1' : '0',
                    'data-requirement-row': req.id,
                    onClick: () => setSelected(req.id),
                  },
                    h('div', { className: C1 }, req.title),
                    h('div', { className: C4 },
                      h(Chip, { color: 'gray', className: 'font-mono' }, req.code || 'Unnumbered'),
                      req.source === 'business' ? h(Chip, { color: 'blue', 'data-src': 'business', title: [req.requester?.name, req.requester?.dept].filter(Boolean).join(' · ') || 'Business request' }, 'Business request') : null,
                      h(Chip, { color: 'soft', 'data-req': req.status }, REQ_STATUS_LABEL[req.status] ?? req.status),
                      /* 状态说「已交付」、门禁却说「还差 N 项」时，把矛盾直接写出来 ——
                         以前两个信号并排、谁也不解释谁，进度条还画成 100%。 */
                      req.status === 'delivered' && gate !== null && gate.ready !== true
                        ? h(Chip, { color: 'rose', 'data-req-gate-conflict': '' }, 'Delivered but gate not passed')
                        : null,
                      h('span', { className: HINT }, `${reqDone}/${tasks.length} cards`),
                      gate === null ? null : h('span', { className: HINT, style: { color: gate.ready ? 'var(--color-notification-success-foreground)' : 'var(--color-chart-8-active)' } },
                        gate.ready ? 'Exit gate passed' : `${gate.blockers.length} remaining`),
                      req.progress?.coverage !== undefined && req.progress.coverage.total > 0
                        ? h('span', { className: HINT, 'data-coverage': `${req.progress.coverage.executable}/${req.progress.coverage.total}`, title: 'Executable test cases / total test cases; below 60% blocks sign-off' },
                          `Executable ${req.progress.coverage.executable}/${req.progress.coverage.total}`)
                        : null,
                    ),
                    h(ProgressTrack, { percentage: gate !== null && gate.ready !== true ? Math.min(pct, 99) : pct, size: 'sm', className: 'mt-1' }),
                  )
                }),
          ),
          h('div', { className: 'flex min-w-0 flex-col rounded-xl border border-separator-border bg-background-primary-default p-4', 'data-requirement-detail': '' }, detail),
        ),
      )
    }
