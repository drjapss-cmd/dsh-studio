/* Card detail drawer: overview, content, plan, artifacts, tests, runs and talk. */
/* 高频 class 串抽成常量：这些串在本文件里重复出现，抽出来省的是每一次的重复字节。
   命名 C1..Cn 是为了省字节；每行末尾的注释写着它原本出现几次。 */
const C1 = 'flex min-w-0 flex-wrap items-center gap-2' // ×9
const C2 = 'flex min-w-0 flex-col gap-2' // ×10
const C3 = 'text-caption-1-regular text-text-error-primary' // ×4
const C4 = 'flex min-w-0 flex-col gap-1' // ×6
const C5 = 'text-body-2-semibold text-text-primary' // ×4

import { expertIconName, statusDot, uiIcon } from './icons.js'
import { ARTIFACT_KINDS, ARTIFACT_KIND_LABEL, ARTIFACT_STATUS, ARTIFACT_STATUS_LABEL, CASE_PRIORITIES, CASE_RESULT_LABEL, CASE_RESULTS, CASE_TIERS, CASE_TIER_FULL, CASE_TIER_HINT, CASE_TIER_LABEL, CASE_TYPES, CASE_TYPE_LABEL, CODING_REVIEW_LABEL, PRIORITY_LABEL, ROLE_LABEL, SEVERITY_LABEL, TYPE_LABEL } from './labels.js'
import { artifactsWithoutBody, buildRoster, cardOwner, caseSummaryOf, checkSummaryOf, commentCountOf, filterRoster, fromDateInput, ownerLabel, toDateInput } from './roster.js'
import { fmtTime } from './format.js'
import { parseSteps } from './cases.js'
import { Button, TreeView, TreeViewItem } from '../boardui/index'
import { EmptyState } from '../boardui/empty-state'
import { ProgressTrack } from '../components/base/progress/progress'
import { archiveFailureNotice, archiveNotice, archivePendingNotice } from './archive-copy.js'
import { productChainRow } from './collab-chain.js'
import { Disclosure, deliveryDefaultOpen, deliverySummary } from './disclosure.js'
import { CardDetail } from './hm/card-detail.js'
import { DependsOnField, DomainSelect, LinksField, ParentSelect, TypeSelect, cardLabel, incomingLinks, openBlockers } from './card-fields.js'
import { blockedByText, childCardsOf, completeLinks, linksReadyToSave, linksSignature, relationsSummary } from './relations-summary.js'

/* 抽屉版面：token + Tailwind（4px 档）。这一版起不再用手写类：
   小节是圆角卡片，说明文字是 caption-1，字段是「标签 + 控件」两行。
   常量集中在这里，改一处全抽屉一致；探针靠 data-drawer-* 钩子定位，不拿样式类名当判据。 */
const HINT = 'text-caption-1-regular text-text-tertiary'
/* 评审结论的语义色：通过=绿、要求修改=红、待评审=黄。 */
const REVIEW_CHIP_VARIANT = { approved: 'lime', changes_requested: 'rose', pending: 'yellow' }
/* 行内代码块：以前 <code> 没有容器、字号跑出字阶（13px 混在 12px 里），与文件 chip 的语言不一致。 */
const CODE_CHIP = 'shrink-0 rounded bg-background-secondary-default px-1 font-mono text-caption-1-regular text-text-secondary'
const GROW = 'min-w-0 flex-1 basis-40'
const ROW = C1
const FIELD = C4
const LABEL = 'text-caption-1-medium text-text-secondary'
const SECTION = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const SECTION_HEAD = C1
const SECTION_TITLE = 'text-title-2-semibold text-text-primary'
const SECTION_BODY = 'flex min-w-0 flex-col gap-3'
const ACTIONS = 'flex flex-wrap items-center gap-2'
const PANEL = 'flex min-w-0 flex-col gap-2 rounded-xl border border-separator-border bg-background-primary-default p-3'
/* 头部元素多（徽标 / 身份 / 单测 / 两个按钮）：不给 wrap 的话窄抽屉里 GROW 会被压到 0–8px，
   身份行变成一列一字，整块高度飙到几千像素（视觉验收 640px 实测）。 */
const PANEL_HEAD = 'flex min-w-0 flex-wrap items-start gap-2'
const PANEL_LINE = 'min-w-0 break-words text-body-2-semibold text-text-primary'
const ART_TITLE = C5
const ART_REF = 'break-words font-mono text-caption-1-regular text-text-secondary'
const ERR_TEXT = C3
const OK_TEXT = 'text-caption-1-regular text-state-success-text'
const WARN_TEXT = 'whitespace-nowrap text-caption-1-semibold text-text-error-primary'
const LIST_LINE = 'flex min-w-0 items-center gap-2 border-b border-separator-border py-2 last:border-b-0'
/* 不带文字色：调用点按场景给（评审意见正文用 primary）。带 text-secondary 会把调用点压掉。 */
const NOTE_BOX = 'rounded-lg bg-background-secondary-default p-2 text-caption-1-regular'
const LINK = 'text-caption-1-regular text-accent-600 hover:underline'
/* 列表行：交付物、用例都用它；左边一条竖线表示结果（失败红、通过绿、未跑灰）。 */
const LIST_ROW = 'flex min-w-0 items-center gap-2 border-b border-l-2 border-separator-border py-2 last:border-b-0 border-l-separator-border'
const CASE_RESULT_RAIL = {
  fail: 'border-l-border-error-default bg-background-tertiary-error',
  pass: 'border-l-state-success-text',
  // pending 与 skip 必须能分开：未跑=黄，跳过=中性灰
  pending: 'border-l-status-yellow-text',
  skip: 'border-l-separator-border-strong',
}
const CASE_RESULT_CHIP = { pass: 'lime', fail: 'rose', pending: 'yellow', skip: 'neutral' }
const COMMENT_ROLE_RAIL = {
  product: 'border-l-status-blue-text',
  architect: 'border-l-status-purple-text',
  dev: 'border-l-status-lime-text',
  qa: 'border-l-status-yellow-text',
}
const EMPTY_BOX = 'flex min-w-0 flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default p-3'

const DESIGN_LABEL = { approved: 'Approved', pending: 'Pending review', changes_requested: 'Changes needed' }

/* 代码改动的文件树：git 只给扁平路径，这里拼成目录树，抽屉用 BoardUI TreeView 展示。
   目录在前、同类按名字排序；节点 id 用完整路径（选中状态与 DOM 钩子都靠它）。 */
const DIFF_CHANGE_LABEL = { added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed', copied: 'Copied' }
const DIFF_CHANGE_CLASS = {
  added: 'text-state-success-text',
  modified: 'text-accent-600',
  deleted: 'text-text-error-primary',
  renamed: 'text-status-purple-text',
  copied: 'text-status-purple-text',
}

function buildDiffTree(files) {
  const root = []
  for (const file of files) {
    const path = String(file.path ?? '')
    const segments = path.split('/').filter(Boolean)
    if (segments.length === 0) continue
    let level = root
    let prefix = ''
    for (const segment of segments.slice(0, -1)) {
      prefix = prefix === '' ? segment : `${prefix}/${segment}`
      let node = level.find(item => item.kind === 'dir' && item.name === segment)
      if (node === undefined) {
        node = { kind: 'dir', id: prefix, name: segment, path: prefix, children: [] }
        level.push(node)
      }
      level = node.children
    }
    level.push({ kind: 'file', id: path, name: segments[segments.length - 1], path, file })
  }
  const sort = nodes => {
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1))
    for (const node of nodes) if (node.kind === 'dir') sort(node.children)
  }
  sort(root)
  return root
}

/** 默认把所有目录展开：改动文件大多两三层，收着反而要多点好几下。 */
function diffDirIds(nodes, out = []) {
  for (const node of nodes) {
    if (node.kind !== 'dir') continue
    out.push(node.id)
    diffDirIds(node.children, out)
  }
  return out
}

/* 交接契约五段式：顺序与 src/host/handoff.js 的 HANDOFF_FIELDS 一致。
   标签在这里写死是为了不把 host 模块 import 进浏览器包（会多带一份纯函数）。 */
const HANDOFF_FORM = [
  ['decision', 'Decision', 'The choice made in this leg and why'],
  ['assumptions', 'Assumptions', 'What it depends on; what happens if it does not hold'],
  ['openQuestions', 'Open questions', 'Questions not yet decided / who has to decide'],
  ['risks', 'Risks', 'Where it is most likely to go wrong, and mitigation'],
  ['impactScope', 'Impact scope', 'Modules / APIs / data / users'],
]

export function createDrawer({ h, React, api, kit, currentUser, renderMarkdown, tipOf, tipLabel, confirmDialog, promptDialog, TextField, TextAreaField, ChipField, CheckField, SelectField, MdField, MentionPicker, toast }) {
/* 小节 = 圆角卡片：标题行 + 内容。pane 决定它属于哪个页签，current 是当前页签。
   这两个组件放在工厂作用域里（不是 Drawer 内部）：组件身份必须跨渲染稳定，
   否则每次轮询/输入都会得到一个新类型，React 整块卸载重挂——输入框会一个字丢一次焦点。 */
function Section({ pane, current, id, children, ...rest }) {
  return h('section', {
    ...rest,
    className: SECTION,
    style: pane === current ? undefined : { display: 'none' },
    'data-drawer-section': id ?? pane,
  }, children)
}
/* 标题行：第一段是标题，其余（说明文字、动作按钮）原样跟在后面 */
function SectionHead({ children }) {
  const list = React.Children.toArray(children).filter(item => item !== null && item !== undefined && item !== '')
  if (list.length === 0) return null
  return h('div', { className: SECTION_HEAD }, h('div', { className: SECTION_TITLE }, list[0]), list.slice(1))
}

function Drawer({ task, state, onClose, onChanged, onOpenTask = null, onOpenRequirement = null, hmDetail = false, hmRoute = null, hmNavigate = null }) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(null)
  /* 状态历史全文（/state 只带最近 12 条）：null = 未加载，直接用 task.history。 */
  /* 评审意见默认收起（主行动常显）：意见是可选补充，不该占着第一屏。 */
  const [noteOpen, setNoteOpen] = React.useState(false)
  const [historyAll, setHistoryAll] = React.useState(null)
  const [historyBusy, setHistoryBusy] = React.useState(false)
  const loadFullHistory = async () => {
    setHistoryBusy(true)
    try {
      const out = await api('/task/parts', { id: task.id })
      if (Array.isArray(out.history)) setHistoryAll(out.history)
    } catch (cause) { toast(cause instanceof Error ? cause.message : String(cause)) } finally { setHistoryBusy(false) }
  }
  const [comment, setComment] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  /* 反馈不能只写在「讨论」页底部：在计划 / 设计 / 交付物 / 测试页点保存或推进，
     成功与失败都要当场看得见，否则就是「点了没反应」。error / notice 一变化就补一条
     轻提示；讨论页底部仍保留原位文案（贴图/复制上下文时还在）。 */
  const lastToast = React.useRef({ error: null, notice: null })
  React.useEffect(() => {
    if (error === null) { lastToast.current.error = null; return }
    if (lastToast.current.error === error) return
    lastToast.current.error = error
    if (typeof toast === 'function') toast(String(error), 'error')
  }, [error])
  React.useEffect(() => {
    if (notice === null) { lastToast.current.notice = null; return }
    if (lastToast.current.notice === notice) return
    lastToast.current.notice = notice
    if (typeof toast === 'function') toast(String(notice), 'success')
  }, [notice])
  const [picked, setPicked] = React.useState('')
  /* 「马上处理」可以带一句开场白（拼进提示词）；issue #148 评论：以前卡上派单没法交代这次要干什么。 */
  const [dispatchNote, setDispatchNote] = React.useState('')
  /* 这次派单实际会用哪套权限（沙箱 + 提权审批）。只对 studio-* 派单会话生效，
     手动新开的会话仍归 DSH 自己的权限档位——写清楚，免得上一次「设置里选了全权限
     为什么还弹审批」的误会再发生。 */
  const [policy, setPolicy] = React.useState(null)
  React.useEffect(() => {
    let alive = true
    void api('/agents/policy').then(out => { if (alive) setPolicy(out ?? null) }).catch(() => {})
    return () => { alive = false }
  }, [task.id, task.dispatch?.state])
  const bodyRef = React.useRef(null)
  /* 键盘可达（WCAG 2.1.1 / 2.4.3）：
     - Esc 关抽屉：抽屉占满右侧，没有它只能去点右上角的小 ×
     - 打开时把焦点移进抽屉，Tab 只在抽屉内循环（aria-modal 的语义要配焦点圈，
       否则键盘用户一路 Tab 就跑到下面被遮住的页面里去了）
     - 关闭后把焦点还给打开它的那个元素 */
  const drawerRef = React.useRef(null)
  /* onClose 每次父组件渲染都是新的内联函数：effect 依赖它就会每次轮询都重跑，
     把正在写评论的焦点抢回抽屉容器（每 15 秒一次）。用 ref 拿最新的，effect 只跑一次。 */
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  React.useEffect(() => {
    const opener = typeof document === 'undefined' ? null : document.activeElement
    const node = drawerRef.current
    if (node !== null) node.focus()
    const focusables = () => {
      if (node === null) return []
      return [...node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.disabled !== true && el.offsetParent !== null)
    }
    const onKey = event => {
      if (event.key === 'Escape') { onCloseRef.current(); return }
      if (event.key !== 'Tab') return
      const list = focusables()
      if (list.length === 0) { event.preventDefault(); return }
      const first = list[0]
      const last = list[list.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener !== null && typeof opener.focus === 'function') opener.focus()
    }
  }, [])
  const [plan, setPlan] = React.useState({
    project: task.project ?? '',
    iteration: task.iteration ?? '',
    service: task.service ?? '',
    owner: task.owner ?? '',
    due: toDateInput(task.dueAt),
    releaseId: task.releaseId ?? '',
    /* 类型 / 优先级 / 父任务以前只能建卡时定：紧急度填错、缺陷挂错父卡就只能删了重建。 */
    type: task.type ?? 'requirement',
    priority: task.priority ?? 'normal',
    parent: task.parent ?? '',
  })
  const [newItem, setNewItem] = React.useState('')
  const [artifact, setArtifact] = React.useState({ kind: 'doc', title: '', ref: '', content: '' })
  const [artEdit, setArtEdit] = React.useState(null)
  // 交付物多了先筛再找：按标题 / 类型 / 链接。
  const [artifactQuery, setArtifactQuery] = React.useState('')
  const [artRead, setArtRead] = React.useState(null)
  // 截图预览：只取 data URL，不把磁盘路径变成静态资源
  const [imageOf, setImageOf] = React.useState('')
  const [imageData, setImageData] = React.useState(null)
  const [imageError, setImageError] = React.useState(null)
  // 正文不随轮询下发（一条能到几十 KB），点「阅读 / 正文」时才单独取，取过的缓存在这里。
  const [artBodies, setArtBodies] = React.useState({})
  // 评论正文同样不随轮询下发（一条讨论动辄几百字），抽屉打开时按卡取一次。
  const [commentList, setCommentList] = React.useState(null)
  /* 评论编辑：后端 /task/comment 支持 update/remove 并留历史，界面之前没有入口。 */
  const [commentEdit, setCommentEdit] = React.useState(null)
  // 用例与验收清单的正文同样按需取，轮询只给计数。
  const [parts, setParts] = React.useState(null)
  React.useEffect(() => { setArtBodies({}); setArtRead(null); setArtEdit(null); setArtifactQuery('') }, [task.id])
  // 新用例的 pointId 默认跟卡走：一个功能点通常多条用例，别让人每条都选一次（issue #11 可发现性）
  const [newCase, setNewCase] = React.useState({ title: '', expected: '', steps: '', stepsText: '', type: 'functional', tier: '', priority: 'p2', preconditions: '', pointId: task.pointId ?? '' })
  const [caseRun, setCaseRun] = React.useState({ busy: false, note: '' })
  const [caseGen, setCaseGen] = React.useState({ busy: false, note: '' })
  /* 用例明细默认收起：接口/响应/步骤/功能点/记录一展开就是十几行，35 条用例滚不动。 */
  const [expandedCaseIds, setExpandedCaseIds] = React.useState(() => new Set())
  /* 用例筛选：默认失败→未跑→跳过→通过，和用例库页一致。 */
  const [caseFilter, setCaseFilter] = React.useState('all')
  const [caseQuery, setCaseQuery] = React.useState('')
  /* 改定义：一个表单，不再连弹 4 个 prompt。 */
  const [caseEdit, setCaseEdit] = React.useState(null)
  const [caseBugMap, setCaseBugMap] = React.useState({})
  const [codingDraft, setCodingDraft] = React.useState(null)
  const [reviewNote, setReviewNote] = React.useState('')
  const coding = task.coding ?? null
  // 设计多稿：定案（chosenId）与评审（status）分开——"这几稿都行"不等于"选了哪一稿"。
  // 必须在 tabs 之前定义：上面那个页签的 count 要读它（放后面就是 TDZ）。
  const designDrafts = Array.isArray(task.design?.drafts) ? task.design.drafts : []
  const chosenDraft = designDrafts.find(item => item.id === task.design?.chosenId) ?? null
  /* 设计评审意见：驳回要写清改什么，通过时也允许留一句结论。 */
  const [designNote, setDesignNote] = React.useState(String(task.design?.note ?? ''))
  const worktree = task.worktree ?? null
  const [worktreeMsg, setWorktreeMsg] = React.useState('')
  const [verify, setVerify] = React.useState({ busy: false, line: '', ok: null })
  /* 代码改动：直接读仓库里的 git diff（只读路由，不推 revision）。
     切到「执行记录」页签时按需加载；文件逐个折叠，点开看逐行 patch —— 人不用再自己去仓库敲 git diff。 */
  const [diffView, setDiffView] = React.useState(null)
  const [diffBusy, setDiffBusy] = React.useState(false)
  const [diffError, setDiffError] = React.useState(null)
  // 文件树里选中的那个文件：默认选第一个有改动的文件，打开就能看到内容。
  const [diffPath, setDiffPath] = React.useState('')
  // 「看全部 / 看某一次提交」与按路径筛文件。
  const [diffCommit, setDiffCommit] = React.useState('')
  const [diffQuery, setDiffQuery] = React.useState('')
  // 右边内容区看「改动（patch）」还是「全文（工作树里的文件）」。
  const [diffMode, setDiffMode] = React.useState('diff')
  const [fileView, setFileView] = React.useState(null)
  const loadFile = async path => {
    setFileView({ path, busy: true, data: null, error: null })
    try {
      const out = await api('/task/file', { id: task.id, path })
      setFileView({ path, busy: false, data: out ?? null, error: null })
    } catch (cause) {
      setFileView({ path, busy: false, data: null, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const selectDiffFile = path => {
    setDiffPath(path)
    setFileView(null)
    if (diffMode === 'file' && path !== '') void loadFile(path)
  }
  /* 复制路径 / 复制内容：非安全上下文（http 的 .218）里 navigator.clipboard 不可用，退回 execCommand。 */
  const copyPlain = async (text, label) => {
    const value = String(text ?? '')
    if (value === '') { setNotice('Nothing to copy'); return }
    let ok = false
    try { await navigator.clipboard.writeText(value); ok = true } catch { /* 走下面的兜底 */ }
    if (!ok) {
      try {
        const area = document.createElement('textarea')
        area.value = value
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        ok = document.execCommand('copy')
        area.remove()
      } catch { ok = false }
    }
    setNotice(ok ? `Copied ${label} (${value.length} chars)` : `Copy failed: the browser does not allow writing to the clipboard; select the ${label} manually`)
  }
  const loadDiff = async (commit = diffCommit) => {
    if (diffBusy) return
    setDiffBusy(true)
    setDiffError(null)
    try {
      const out = await api('/task/diff', { id: task.id, ...(commit === '' ? {} : { commit }) })
      setDiffView(out ?? null)
      const files = Array.isArray(out?.files) ? out.files : []
      setDiffPath(current => (files.some(item => item.path === current) ? current : (files[0]?.path ?? '')))
    } catch (cause) {
      setDiffError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDiffBusy(false)
    }
  }
  React.useEffect(() => {
    setDiffView(null)
    setDiffPath('')
    setDiffError(null)
    setDiffMode('diff')
    setFileView(null)
    setDiffCommit('')
    setDiffQuery('')
  }, [task.id])
  // 项目检查：跑本地质量命令（npm run check 之类），结果由服务端写回卡片。
  const [qualityRun, setQualityRun] = React.useState({ busy: false, line: '' })
  const quality = task.quality ?? null
  // 技能沉淀：把这张卡的证据汇总成一条技能草稿（默认停用，人看过再启用）。
  const [mine, setMine] = React.useState({ busy: false, line: '' })
  // 合并门禁：把「能不能合」发布成 GitHub 提交状态（控制面从不合并，合并永远由人在受保护分支上完成）。
  const [mergeRun, setMergeRun] = React.useState({ busy: false, line: '' })
  const mergeGate = task.mergeGate ?? null
  // GitHub PR：task.githubPr 驱动；task.gitlabMR 只是旧卡的只读遗留。
  const githubPr = task.githubPr ?? null
  const hasPr = Number(githubPr?.number) > 0
  const [prRun, setPrRun] = React.useState({ busy: false, line: '' })
  // v8 交付视图：task.v8（事实）+ task.v8view（解析后的阶段/状态）。简报字段只在 clarify / design 可编辑（之后由 SHA-256 卡片锁定）。
  const v8 = task.v8 ?? {}
  const v8view = task.v8view ?? {}
  const v8Editable = task.status === 'clarify' || task.status === 'design'
  const v8Source = () => ({
    card_goal: String(v8.card_goal ?? ''),
    acceptance: (v8.acceptance_criteria ?? []).map(item => String(item?.text ?? item ?? '')).join('\n'),
    // Boundaries are one text per key (src/host/v8-card.js sanitizeBoundaries): edit them as text, never as arrays.
    always: String(v8.boundaries?.always ?? ''),
    ask: String(v8.boundaries?.ask ?? ''),
    never: String(v8.boundaries?.never ?? ''),
    context_index_ref: String(v8.context_index_ref ?? ''),
    context_tags: (v8.context_tags ?? []).join(', '),
    execution_lane: String(v8.execution_lane ?? ''),
    current_job_id: String(v8.current_job_id ?? ''),
    work_type: String(v8.work_type ?? ''),
  })
  const [v8Draft, setV8Draft] = React.useState(v8Source)
  const [v8Dirty, setV8Dirty] = React.useState(false)
  const v8Signature = JSON.stringify(v8Source())
  React.useEffect(() => { setV8Dirty(false) }, [task.id])
  React.useEffect(() => { if (!v8Dirty) setV8Draft(v8Source()) }, [task.id, v8Signature, v8Dirty])
  const editV8 = patch => { setV8Draft(previous => ({ ...previous, ...patch })); setV8Dirty(true) }
  // 人工闸门（待验收）：批准发布 / 带反馈驳回。
  const [gateForm, setGateForm] = React.useState({ note: '', sha: '', feedback: '' })
  const [gateRun, setGateRun] = React.useState({ busy: false, error: '', line: '' })
  React.useEffect(() => { setGateForm({ note: '', sha: '', feedback: '' }); setGateRun({ busy: false, error: '', line: '' }) }, [task.id])
  const caseSum = caseSummaryOf(task)
  const checkSum = checkSummaryOf(task)
  const cases = parts !== null && Array.isArray(parts.cases) ? parts.cases : (Array.isArray(task.cases) ? task.cases : [])
  // 需求文档改版后，之前通过过的用例要复跑（服务端按文档更新时间算好 stale，界面只显示）
  const staleCases = cases.filter(item => item.stale === true).length
  /* 三层测试：服务端算好的分层进度与缺口（parts.plan），以及最近几次执行批次。
     界面不自己重算一遍口径 —— 门禁读的也是服务端这一份。 */
  const testPlanTiers = parts !== null && parts.plan !== null && parts.plan !== undefined && Array.isArray(parts.plan.tiers) ? parts.plan.tiers : []
  const testPlanGaps = parts !== null && parts.plan !== null && parts.plan !== undefined && Array.isArray(parts.plan.gaps) ? parts.plan.gaps : []
  const testRuns = parts !== null && Array.isArray(parts.testRuns) ? parts.testRuns : (Array.isArray(task.testRuns) ? task.testRuns : [])
  const [gate, setGate] = React.useState(null)
  const casePass = caseSum.pass
  const caseFail = caseSum.fail
  const caseSkip = cases.filter(item => item.result === 'skip').length
  const casePending = Math.max(0, caseSum.total - casePass - caseFail - caseSkip)
  const caseRank = { fail: 0, pending: 1, skip: 2, pass: 3 }
  const caseQueryText = caseQuery.trim().toLowerCase()
  const visibleCases = cases
    .filter(item => {
      if (caseFilter !== 'all' && item.result !== caseFilter) return false
      if (caseQueryText === '') return true
      return [item.title, item.expected, item.note].join(' ').toLowerCase().includes(caseQueryText)
    })
    .sort((a, b) => (caseRank[a.result] ?? 9) - (caseRank[b.result] ?? 9))
  const caseSummary = caseSum.total === 0
    ? ''
    : `${caseSum.total} total · ${casePass} passed · ${caseFail} failed${casePending > 0 ? ` · ${casePending} not run` : ''}${caseSkip > 0 ? ` · ${caseSkip} skipped` : ''}`
  const checklist = parts !== null && Array.isArray(parts.checklist) ? parts.checklist : (Array.isArray(task.checklist) ? task.checklist : [])
  const doneCount = checkSum.done
  const artifacts = task.artifacts ?? []
  const artifactQueryText = artifactQuery.trim().toLowerCase()
  const visibleArtifacts = artifactQueryText === ''
    ? artifacts
    : artifacts.filter(item => [item.title, item.ref, ARTIFACT_KIND_LABEL[item.kind] ?? item.kind].join(' ').toLowerCase().includes(artifactQueryText))
  // 轮询给的只有 contentLength；正文要么已经取过（artBodies），要么还在路上。
  const artifactBody = (item) => (artBodies[item.id] !== undefined ? artBodies[item.id] : String(item.content ?? ''))
  const artifactHasBody = (item) => (typeof item.contentLength === 'number' ? item.contentLength > 0 : String(item.content ?? '').trim() !== '')
  const loadArtifactBody = async (item) => {
    const cached = artBodies[item.id]
    if (cached !== undefined) return cached
    const json = await api('/task/artifact', { id: task.id, action: 'get', artifactId: item.id })
    const content = String(json?.artifact?.content ?? '')
    setArtBodies(previous => ({ ...previous, [item.id]: content }))
    return content
  }
  const readArtifact = async (item) => {
    if (artRead === item.id) { setArtRead(null); return }
    setArtRead(item.id)
    if (artBodies[item.id] !== undefined) return
    try { await loadArtifactBody(item) } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setArtRead(null) }
  }
  const previewArtifact = async (item) => {
    if (imageOf === item.id) { setImageOf(''); return }
    setImageOf(item.id); setImageData(null); setImageError(null)
    try {
      const out = await api('/task/artifact/image', { id: task.id, artifactId: item.id })
      if (out?.ok === true) setImageData(String(out.dataUrl ?? ''))
      else setImageError(String(out?.error ?? 'Cannot read this image'))
    } catch (cause) { setImageError(cause instanceof Error ? cause.message : String(cause)) }
  }
  const editArtifact = async (item) => {
    if (artEdit !== null && artEdit.id === item.id) { setArtEdit(null); return }
    try { setArtEdit({ id: item.id, content: await loadArtifactBody(item) }) } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  const commentTotal = commentCountOf(task)
  const comments = commentList ?? (Array.isArray(task.comments) ? task.comments : [])
  // 条数变了（比如刚发了一条）就再取一次；没评论的卡不发请求。
  React.useEffect(() => {
    if (commentTotal === 0) { setCommentList([]); return undefined }
    let alive = true
    void api('/task/comments', { id: task.id }).then(json => {
      if (alive) setCommentList(Array.isArray(json?.comments) ? json.comments : [])
    }).catch(() => { if (alive) setCommentList([]) })
    return () => { alive = false }
  }, [task.id, commentTotal, task.updatedAt])
  // 用例、清单、执行批次与测试计划正文：抽屉打开（或卡片有任何写入）时取一次。
  // 以前空卡直接跳过请求，但「零用例 + 已声明某层不适用」也是要展示的状态，所以不再短路。
  React.useEffect(() => {
    let alive = true
    void api('/task/parts', { id: task.id }).then(json => {
      if (!alive) return
      setParts({
        cases: Array.isArray(json?.cases) ? json.cases : [],
        checklist: Array.isArray(json?.checklist) ? json.checklist : [],
        testRuns: Array.isArray(json?.testRuns) ? json.testRuns : [],
        testPlan: json?.testPlan ?? null,
        plan: json?.plan ?? null,
      })
    }).catch(() => { if (alive) setParts({ cases: [], checklist: [], testRuns: [], testPlan: null, plan: null }) })
    return () => { alive = false }
  }, [task.id, task.updatedAt, caseSum.total, caseSum.pass, caseSum.fail, checkSum.total, checkSum.done])
  /* 打开卡默认落在最该干活的页：待测试 → 测试，待评审 → 执行记录，其余回概览。 */
  /* HeyMogul mode opens on the progressive card detail (summary, blockers, relations and evidence before any action); the classic panes stay one click away. */
  const initialPaneFor = status => hmDetail ? 'detail' : status === 'test' ? 'test' : status === 'review' ? 'coding' : status === 'accept' ? 'delivery' : 'overview'
  const [pane, setPane] = React.useState(() => initialPaneFor(task.status))
  React.useEffect(() => { setPane(initialPaneFor(task.status)) }, [task.id])
  /* 换一张卡就把评审意见换成那张卡自己的（抽屉是 key 重建的兜底之外的保险）。 */
  React.useEffect(() => { setDesignNote(String(task.design?.note ?? '')) }, [task.id])
  // 切页签时把内容滚回顶部，否则从长页面切到「讨论」会停在中间，看起来像只显示了半截。
  React.useEffect(() => {
    const node = bodyRef.current
    if (node !== null) node.scrollTop = 0
  }, [pane, task.id])
  /* 第一次切到「执行记录」时自动读一次 git diff：否则要人先点一下「读取」才知道有这个功能。
     已读过 / 正在读 / 上次报错都跳过，别每次轮询都去敲一遍 git；刷新有按钮。 */
  React.useEffect(() => {
    if (pane !== 'coding') return
    if (diffView !== null || diffBusy || diffError !== null) return
    void loadDiff()
  }, [pane, task.id])
  const tabs = [
    ...(hmDetail ? [{ id: 'detail', label: 'Card detail', hint: 'Summary, brief, relations, context, execution, evidence and advanced fields, with blockers and evidence before any action' }] : []),
    { id: 'overview', label: 'Overview', hint: 'Title, status, owner, blocked reason and key dates' },
    { id: 'content', label: 'Content', hint: 'Requirement body and acceptance criteria, Markdown supported' },
    { id: 'delivery', label: 'Delivery (v8)', count: task.status === 'accept' ? 'Gate' : '', hint: 'v8 delivery view: stage, job, lane, retry budget, card goal, acceptance criteria, boundaries, review verdict, CI / TEST evidence and the Human Gate' },
    { id: 'plan', label: 'Plan', hint: 'Project, iteration, service, linked requirement, priority' },
    { id: 'handoff', label: 'Handoff', count: task.handoff !== null && task.handoff !== undefined ? '✓' : '', hint: 'Decision / assumptions / open questions / risks / impact scope; the dispatch prompt reads it first' },
    { id: 'design', label: 'Design', count: designDrafts.length > 0 ? designDrafts.length : '', hint: 'Compare multiple drafts and pick the final one' },
    { id: 'deliver', label: 'Deliverables', count: artifacts.length > 0 ? artifacts.length : '', hint: 'Documents / MR / test cases / reports; empty deliverables are blocked by the exit gate' },
    { id: 'test', label: 'Testing', count: caseSum.total > 0 ? `${casePass}/${caseSum.total}` : (checkSum.total > 0 ? `${doneCount}/${checkSum.total}` : ''), hint: 'Three-tier test progress (unit / integration / end-to-end), acceptance checklist and run records; failed test cases open bugs automatically' },
    { id: 'coding', label: 'Run records', count: coding === null ? '' : (coding.review?.status === 'approved' ? '✓ Reviewed' : ''), hint: 'Code changes (line-by-line diff), the AI branch and commits, changed files and review verdict; you can "Verify code facts"' },
    { id: 'discuss', label: 'Discussion', count: commentTotal > 0 ? commentTotal : '', hint: 'Comments; @-mention an expert or team in a comment to dispatch' },
  ]
  const [draft, setDraft] = React.useState({ title: task.title, requirement: task.requirement, gitlabIssue: task.gitlabIssue, pointId: task.pointId ?? '' })
  /* 交接契约：从卡上已有的五段初始化；清空全部字段保存 = 删除契约（后端把全空归一成 null）。 */
  const [handoff, setHandoff] = React.useState(() => {
    const saved = task.handoff ?? {}
    return Object.fromEntries(HANDOFF_FORM.map(([key]) => [key, String(saved[key] ?? '')]))
  })

  const push = async (patch) => {
    setBusy(true); setError(null)
    try {
      await api('/task/update', { id: task.id, patch, ...(Number.isInteger(Number(task.version)) ? { ifVersion: Number(task.version) } : {}) })
      await onChanged()
      return true
    } catch (cause) {
      if (cause?.code === 'version_conflict') {
        /* 乐观锁：卡片在我编辑期间被 AI/同事改过。刷新拿到最新版，让人重做这次修改，
           而不是把对方刚写的内容静默覆盖掉。 */
        setError('This card was just changed (you were looking at an old version): refreshed, please redo this change')
        await onChanged()
        return false
      }
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally { setBusy(false) }
  }
  /* Related links are edited as rows; a half-filled row (no card yet) stays local and is only sent once every row is complete.
     The rows follow the saved links again whenever they change on the server (or a save was refused). */
  const savedLinks = Array.isArray(task.links) ? task.links : []
  const savedLinksKey = linksSignature(savedLinks)
  const [linkRows, setLinkRows] = React.useState(savedLinks)
  React.useEffect(() => { setLinkRows(Array.isArray(task.links) ? task.links : []) }, [task.id, savedLinksKey])
  const changeLinks = async rows => {
    setLinkRows(rows)
    if (!linksReadyToSave(rows) || linksSignature(rows) === savedLinksKey) return
    if (!(await push({ links: completeLinks(rows) }))) setLinkRows(savedLinks)
  }
  /* 推进到某列：门禁拦住时给「写原因强推」的出口，与看板拖拽同一套流程。
     以前这里只 setError，而抽屉的错误只在「讨论」页可见，看起来就是按钮没反应。 */
  const advanceTo = async (status, role) => {
    setBusy(true); setError(null); setNotice(null)
    const guard = Number.isInteger(Number(task.version)) ? { ifVersion: Number(task.version) } : {}
    try {
      await api('/task/update', { id: task.id, patch: { status, role }, ...guard })
      await onChanged()
    } catch (cause) {
      if (cause?.code === 'version_conflict') {
        setError('This card was just changed (you were looking at an old version): refreshed, please redo this advance')
        await onChanged()
        return
      }
      const message = cause instanceof Error ? cause.message : String(cause)
      if (!/准出没过|进开发被拦|进测试被拦|exit gate|blocked from entering|blocked from moving/i.test(message)) { setError(message); return }
      const reason = await promptDialog(`${message}\n\nIf you really want to force it through, give a reason (counted in override statistics):`, { title: 'Bypass gate', okText: 'Force advance' })
      if (reason === null || String(reason).trim() === '') return
      try {
        await api('/task/update', { id: task.id, patch: { status, role, override: String(reason).trim() }, ...guard })
        setNotice('Forced through, reason recorded')
        await onChanged()
      } catch (again) { setError(again instanceof Error ? again.message : String(again)) }
    } finally { setBusy(false) }
  }
  /* 交接契约单独走一次 /task/update：五段是一个整体，走 push 的 patch 包装也行，
     但这里要给出「保存成功」的明确反馈——专家写契约时最怕点了没反应。 */
  const saveHandoff = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/update', { id: task.id, handoff: { ...handoff, by: currentUser() }, ...(Number.isInteger(Number(task.version)) ? { ifVersion: Number(task.version) } : {}) })
      setNotice('Handoff saved: the next leg reads it first when dispatched')
      await onChanged()
    } catch (cause) {
      if (cause?.code === 'version_conflict') {
        setError('This card was just changed (you were looking at an old version): refreshed, please fill in the handoff again')
        await onChanged()
        return
      }
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }
  // AI 失败后：清掉失败计数与自动挂的阻塞，让派单器重新接手。
  const retryAgent = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/agent/retry', { id: task.id, by: currentUser() })
      setNotice('Failure count cleared; the next dispatch round will pick it up again')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const checkGate = async () => {
    setBusy(true); setError(null)
    try {
      const out = await api('/task/gate', { id: task.id })
      setGate(out.gate)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const send = async () => {        if (comment.trim().length === 0) return
    setBusy(true); setError(null)
    try {
      const out = await api('/task/comment', { id: task.id, body: comment, author: currentUser(), kind: 'human' })
      const told = (out.mentions ?? []).map(mention => mention.label ?? mention.id)
      /* 点了名不等于派上了：并发已满、专家停用、团里没成员都会在 dispatched 里带 failed。
         以前只报「已通知」，看上去像已经开工。 */
      const failed = (Array.isArray(out.dispatched) ? out.dispatched : [])
        .map(item => String(item))
        .filter(item => item.includes('failed:'))
        .map(item => item.split('failed:').slice(1).join('failed:').trim())
      setComment('')
      if (told.length > 0) setNotice(`Notified ${told.join(', ')}`)
      if (failed.length > 0) setError(`Comment posted, but dispatch did not start: ${failed.join('; ')}`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const startCommentEdit = item => setCommentEdit({ id: item.id, body: String(item.body ?? '') })
  const saveCommentEdit = async () => {
    if (commentEdit === null) return
    const body = String(commentEdit.body ?? '').trim()
    if (body === '') { setError('Comment cannot be empty'); return }
    setBusy(true); setError(null)
    try {
      await api('/task/comment', { id: task.id, action: 'update', commentId: commentEdit.id, body })
      setCommentEdit(null)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const removeComment = async item => {
    if (!(await confirmDialog('Delete this comment? This cannot be undone (the old version is kept in history).', { title: 'Delete comment', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try {
      await api('/task/comment', { id: task.id, action: 'remove', commentId: item.id })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const mention = name => setComment(previous => previous.replace(/\s*$/, previous.length === 0 ? '' : ' ') + `@${name} `)
  // 打「@」就地补全：只在光标前最后一个词是 @开头时给建议，选中后替换掉这半截词。
  const [picker, setPicker] = React.useState(null)
  const [active, setActive] = React.useState(0)
  const roster = React.useMemo(() => buildRoster(state.config), [state.config])
  /* 与 @ 弹层用同一份名单：弹层只显示专家 / 专家团（角色位是给 AI 按角色派单的兜底），
     输入框里的回车也必须按同一份算。以前这里用的是全量 roster，角色位排在最前，
     打「@」直接回车会插入「角色 · 产品经理」—— 文本发出去谁也不会被派单。 */
  const hits = picker === null ? [] : filterRoster(roster, picker.query).filter(item => item.group !== 'Role slot' && item.group !== '角色位')
  const refreshPicker = (value, caret) => {
    const head = value.slice(0, caret)
    const hit = /@([^\s@]{0,24})$/.exec(head)
    if (hit === null) { setPicker(previous => (previous !== null && previous.inline ? null : previous)); return }
    setPicker({ query: hit[1], from: caret - hit[0].length, inline: true })
    setActive(0)
  }
  const pick = name => {
    const current = picker
    if (current !== null && current.inline && current.from !== null) {
      const from = current.from
      setComment(value => value.slice(0, from) + `@${name} `)
    } else {
      mention(name)
    }
    setPicker(null)
  }
  const remove = async () => {
    if (!(await confirmDialog(`Cancel task "${task.title}"? Its evidence, history and run ids are kept, and a cancelled card never moves again.`, { title: 'Cancel task', danger: true, okText: 'Cancel card' }))) return
    setBusy(true)
    try { await api('/v8/events', { event: 'card.cancelled', payload: { card_id: task.id, reason: 'Cancelled from the card panel' } }); onClose(); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const runAgent = async () => {
    setBusy(true); setError(null)
    try {
      // 下拉里专家团的值带 `team:` 前缀（专家 id 与团 id 可能同名），发出去时去掉。
      const target = picked.startsWith('team:') ? picked.slice('team:'.length) : (picked.startsWith('expert:') ? picked.slice('expert:'.length) : picked)
      await api('/agents/run', { id: task.id, expert: target, instruction: dispatchNote.trim() })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  /* The card detail's writes go through the SAME server path as every other edit (POST /task/update validates parent, dependencies, links and domain). A refusal
     rejects with the server's own sentence, which the detail shows inline next to the control that caused it. */
  const detailPatch = async patch => {
    await api('/task/update', { id: task.id, patch, ...(Number.isInteger(Number(task.version)) ? { ifVersion: Number(task.version) } : {}) })
    await onChanged()
  }
  const blocked = task.blocked ?? null
  const markBlocked = async () => {
    const reason = await promptDialog('Where is it stuck? (Be specific; it decides how to continue later)', { title: 'Mark blocked', defaultValue: blocked?.reason ?? '', placeholder: 'e.g. Waiting for a payment gateway integration account' })
    if (reason === null) return
    if (reason.trim() === '') { setError('Write at least one sentence for the blocked reason'); return }
    setBusy(true); setError(null); setNotice(null)
    try { await api('/task/block', { id: task.id, reason: reason.trim() }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const resolveBlocked = async (action, expert) => {
    if (action === 'advance' && !(await confirmDialog('Unblock and move the card to the next column? The AI of the next column takes over immediately.', { title: 'Unblock', okText: 'Unblock and advance' }))) return
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/unblock', { id: task.id, action, expert })
      setNotice(action === 'advance'
        ? 'Unblocked, moved to the next column'
        : action === 'assign'
          ? 'Unblocked, handed to the chosen expert'
          : action === 'clear'
            ? 'Unblocked (not dispatched for now)'
            : 'Unblocked, handed back to the column owner')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const stopAgent = async () => {
    setBusy(true); setError(null)
    try { await api('/agents/stop', { id: task.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const savePlan = async () => {
    await push({
      project: plan.project,
      iteration: plan.project === '' ? '' : plan.iteration,
      service: plan.project === '' ? '' : (plan.service ?? ''),
      owner: plan.owner,
      dueAt: fromDateInput(plan.due),
      releaseId: plan.releaseId ?? '',
      type: plan.type,
      priority: plan.priority,
      parent: plan.parent ?? '',
    })
  }
  const addChecklist = async () => {
    const text = newItem.trim()
    if (text === '') return
    setBusy(true); setError(null)
    try { await api('/task/checklist', { id: task.id, action: 'add', text }); setNewItem(''); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const toggleChecklist = async (item) => {
    setBusy(true); setError(null)
    try {
      await api('/task/checklist', { id: task.id, action: 'toggle', itemId: item.id, done: !item.done, note: item.done ? '' : undefined })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const removeChecklist = async (item) => {
    /* 清单条目上常挂着勾选证据（命令输出、文件路径），点错「×」就没了；同文件里删卡/删用例/删评论都先确认。 */
    const label = String(item.text ?? '').slice(0, 40)
    if (!(await confirmDialog(`Delete this acceptance checklist item?${label === '' ? '' : ` "${label}"`}${item.note ? ' The evidence attached to it will be lost too.' : ''}`, { title: 'Delete checklist item', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/task/checklist', { id: task.id, action: 'remove', itemId: item.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  // shell 用例：两步录入（命令 + 期望输出），断言退出码 0。真跑要服务端打开 allowShell。
  // 数据库用例：库文件 + SQL + 期望值，三步录入。真跑要服务端打开 allowDb。
  const addDbCase = async () => {
    const file = await promptDialog('SQLite database file path', { title: 'Add a database test case', defaultValue: '' })
    if (file === null || String(file).trim() === '') return
    const sql = await promptDialog('SQL statement (the returned rows are used for assertions)', { title: 'Add a database test case', defaultValue: 'select 1 as n' })
    if (sql === null || String(sql).trim() === '') return
    const column = await promptDialog('Which column of the first row to assert (leave empty to only check that it runs)', { title: 'Add a database test case', defaultValue: 'n' })
    if (column === null) return
    const expect = await promptDialog('Expected value of this column (optional)', { title: 'Add a database test case', defaultValue: '' })
    if (expect === null) return
    setBusy(true); setError(null)
    try {
      const spec = { file: String(file).trim(), sql: String(sql).trim() }
      const expectText = String(expect ?? '').trim()
      const columnName = String(column ?? '').trim()
      if (expectText !== '' && columnName !== '') { spec.expectColumn = columnName; spec.expectValue = expectText }
      const title = ('db: ' + spec.sql).slice(0, 60)
      const server = String(column ?? 'n').trim() || 'n'
      await api('/task/case', { id: task.id, action: 'add', cases: [{ title: title, expected: expectText === '' ? 'Runs successfully' : (server + ' = ' + expectText), tier: 'integration', db: spec }] })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const addShellCase = async (tier = '') => {
    const command = await promptDialog('Shell command (asserts exit code 0)', { title: tier === 'unit' ? 'Add a unit test case' : 'Add a shell test case', defaultValue: '' })
    if (command === null || String(command).trim() === '') return
    const expect = await promptDialog('What the output should contain (optional)', { title: 'Add a shell test case', defaultValue: '' })
    if (expect === null) return
    setBusy(true); setError(null)
    try {
      const expectText = String(expect ?? '').trim()
      const item = {
        title: ('shell: ' + String(command).trim()).slice(0, 60),
        expected: expectText === '' ? 'Exit code 0' : ('Exit code 0 and output contains ' + expectText),
        shell: { command: String(command).trim(), expectExit: 0, expectContains: expectText },
      }
      if (tier !== '') item.tier = tier
      await api('/task/case', { id: task.id, action: 'add', cases: [item] })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  // 浏览器用例：地址 + 期望文本 / 期望选择器。真跑要服务端打开 allowBrowser（会真开一个浏览器）。
  const addBrowserCase = async () => {
    const url = await promptDialog('Page URL (relative to the test environment baseUrl, or a full http(s) URL)', { title: 'Add a browser test case', defaultValue: '/' })
    if (url === null || String(url).trim() === '') return
    const text = await promptDialog('Text that should appear on the page (optional)', { title: 'Add a browser test case', defaultValue: '' })
    if (text === null) return
    const selector = await promptDialog('Selector of an element that should exist on the page (optional)', { title: 'Add a browser test case', defaultValue: '' })
    if (selector === null) return
    setBusy(true); setError(null)
    try {
      const expectText = String(text ?? '').trim()
      const expectSelector = String(selector ?? '').trim()
      const browser = { url: String(url).trim() }
      if (expectText !== '') browser.expectText = expectText
      if (expectSelector !== '') browser.expectSelector = expectSelector
      const expected = expectText !== '' ? ('Page contains "' + expectText + '"') : (expectSelector !== '' ? ('Element exists: ' + expectSelector) : 'Page opens')
      await api('/task/case', { id: task.id, action: 'add', cases: [{ title: ('Browser: ' + String(url).trim()).slice(0, 60), expected, tier: 'e2e', browser }] })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  /* 改定义：接口 / shell / 数据库 / 浏览器四种都能改。
     以前只有新建入口，写错地址或命令只能删了重建——lastRun 与历史一起丢。 */
  const saveCaseDefinition = async (item, patch) => {
    setBusy(true); setError(null)
    try {
      await api('/task/case', { id: task.id, action: 'update', caseId: item.id, ...patch })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const editCaseDefinition = item => {
    if (item.http != null) {
      setCaseEdit({ id: item.id, title: item.title, kind: 'http', method: item.http.method ?? 'GET', url: item.http.url ?? '', expectStatus: String(item.http.expectStatus ?? 200), expectContains: item.http.expectContains ?? '' })
      return
    }
    if (item.shell != null) {
      setCaseEdit({ id: item.id, title: item.title, kind: 'shell', command: item.shell.command ?? '', expectContains: item.shell.expectContains ?? '' })
      return
    }
    if (item.db != null) {
      setCaseEdit({ id: item.id, title: item.title, kind: 'db', file: item.db.file ?? '', sql: item.db.sql ?? '', expectColumn: item.db.expectColumn ?? '', expectValue: item.db.expectValue ?? '' })
      return
    }
    if (item.browser != null) {
      setCaseEdit({ id: item.id, title: item.title, kind: 'browser', url: item.browser.url ?? '/', expectText: item.browser.expectText ?? '', expectSelector: item.browser.expectSelector ?? '' })
    }
  }

  const saveCaseEdit = async () => {
    if (caseEdit === null) return
    const item = cases.find(entry => entry.id === caseEdit.id)
    if (item === undefined) { setCaseEdit(null); return }
    const text = value => String(value ?? '').trim()
    let patch = null
    if (caseEdit.kind === 'http') {
      if (text(caseEdit.url) === '') { setError('API URL cannot be empty'); return }
      patch = { http: { ...item.http, method: text(caseEdit.method).toUpperCase() || 'GET', url: text(caseEdit.url), expectStatus: Number(caseEdit.expectStatus) || 200, expectContains: text(caseEdit.expectContains) } }
    } else if (caseEdit.kind === 'shell') {
      if (text(caseEdit.command) === '') { setError('Shell command cannot be empty'); return }
      patch = { shell: { ...item.shell, command: text(caseEdit.command), expectContains: text(caseEdit.expectContains) } }
    } else if (caseEdit.kind === 'db') {
      if (text(caseEdit.file) === '' || text(caseEdit.sql) === '') { setError('Database file and SQL cannot be empty'); return }
      patch = { db: { ...item.db, file: text(caseEdit.file), sql: text(caseEdit.sql), expectColumn: text(caseEdit.expectColumn), expectValue: text(caseEdit.expectValue) === '' ? null : text(caseEdit.expectValue) } }
    } else if (caseEdit.kind === 'browser') {
      if (text(caseEdit.url) === '') { setError('Page URL cannot be empty'); return }
      patch = { browser: { ...item.browser, url: text(caseEdit.url), expectText: text(caseEdit.expectText) === '' ? undefined : text(caseEdit.expectText), expectSelector: text(caseEdit.expectSelector) === '' ? undefined : text(caseEdit.expectSelector) } }
    }
    if (patch !== null) {
      await saveCaseDefinition(item, patch)
      setCaseEdit(null)
    }
  }

  const addCase = async () => {
    const title = newCase.title.trim()
    if (title === '') return
    setBusy(true); setError(null)
    try {
      const steps = parseSteps(newCase.steps)
      const item = { title, expected: newCase.expected.trim() }
      if (String(newCase.pointId ?? '').trim() !== '') item.pointId = String(newCase.pointId).trim()
      if (steps.length > 0) item.http = { steps }
      if (newCase.type !== undefined && newCase.type !== 'functional') item.type = newCase.type
      if (newCase.priority !== undefined && newCase.priority !== 'p2') item.priority = newCase.priority
      // 测试层级：空 = 按断言推断（接口/多步 → 集成，浏览器 → 端到端，单测命令 → 单元）
      if (String(newCase.tier ?? '') !== '') item.tier = String(newCase.tier)
      if (String(newCase.preconditions ?? '').trim() !== '') item.preconditions = String(newCase.preconditions).trim()
      if (String(newCase.stepsText ?? '').trim() !== '') {
        item.steps = String(newCase.stepsText).split('\n').map(line => line.trim()).filter(line => line !== '')
      }
      await api('/task/case', { id: task.id, action: 'add', cases: [item] })
      setNewCase({ title: '', expected: '', steps: '', stepsText: '', type: 'functional', tier: '', priority: 'p2', preconditions: '', pointId: newCase.pointId ?? task.pointId ?? '' })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const setCaseResult = async (item, result) => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const json = await api('/task/case', { id: task.id, action: 'update', caseId: item.id, result })
      const bug = json?.bug ?? null
      if (result === 'fail' && bug !== null) {
        const label = String(bug.code ?? '') !== '' ? bug.code : bug.id
        setNotice(`The test case failed; bug ${label} was registered automatically (under the same requirement, with this card as parent).`)
      } else if (json?.error) {
        setNotice(`Test case updated, but creating the bug automatically failed: ${json.error}`)
      }
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const runCases = async caseId => {
    setCaseRun({ busy: true, note: '' })
    setError(null)
    try {
      // caseId: 单条；caseIds: 一整层（「跑这一层」）；都不传：全部能跑的
      const body = Array.isArray(caseId) ? { caseIds: caseId } : (caseId === undefined ? {} : { caseId })
      const out = await api('/task/case/run', { id: task.id, ...body, by: 'Run from the UI' })
      const run = out?.run ?? {}
      const bugMap = {}
      for (const item of out?.bugs ?? []) { if (String(item.bug ?? '') !== '') bugMap[item.caseId] = item.bug }
      if (Object.keys(bugMap).length > 0) setCaseBugMap(previous => ({ ...previous, ...bugMap }))
      const made = (out?.bugs ?? []).filter(item => item.created === true).length
      const parts = [`Ran ${run.total ?? 0}: ${run.passed ?? 0} passed, ${run.failed ?? 0} failed`]
      if (made > 0) parts.push(`${made} bug(s) opened automatically`)
      setCaseRun({ busy: false, note: parts.join(', ') })
      await onChanged()
    } catch (cause) {
      setCaseRun({ busy: false, note: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  /* 三层测试：跑某一层 / 给某一层「不适用 + 理由」。界面直接改服务端同一份测试计划与用例分组，
     不在前端另算一遍进度（门禁读的是服务端那份）。 */
  const runTier = async tier => {
    const ids = cases
      .filter(item => (item.tierEffective ?? item.tier ?? '') === tier)
      .filter(item => item.http != null || item.shell != null || item.db != null || item.browser != null)
      .map(item => item.id)
    if (ids.length === 0) {
      setCaseRun({ busy: false, note: `${CASE_TIER_FULL[tier] ?? tier} tier has no runnable test cases yet: add one, or use studio_task_add_cases in the LLM session.` })
      return
    }
    await runCases(ids)
  }
  const setTierApplicable = async (tier, applicable) => {
    let reason
    if (applicable !== true) {
      reason = await promptDialog(`Why does the "${CASE_TIER_FULL[tier] ?? tier}" tier not apply?`, {
        title: 'Test plan',
        defaultValue: '',
        placeholder: 'e.g. This change only touches backend APIs, no frontend changes; or the case needs a real device that the environment cannot provide',
      })
      if (reason === null || String(reason).trim() === '') return
    }
    setBusy(true); setError(null)
    try {
      await api('/task/test-plan', {
        id: task.id,
        tiers: applicable === true ? [{ tier, applicable: true }] : [{ tier, applicable: false, reason: String(reason).trim() }],
        by: 'Set from the UI',
      })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const setCaseTier = async (item, tier) => {
    setBusy(true); setError(null)
    try {
      // 空串 = 恢复「按断言推断」，不是 other
      await api('/task/case', { id: task.id, action: 'update', caseId: item.id, tier: String(tier ?? '') })
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const generateCases = async () => {
    setCaseGen({ busy: true, note: '' })
    setError(null)
    try {
      const out = await api('/task/cases/generate', { id: task.id })
      const note = out?.added > 0
        ? `Generated ${out.added} draft(s) (title only, not counted in coverage); add method+path or command before they can run, preferably via studio_task_add_cases.`
        : `No test cases generated: ${out?.reason ?? 'no usable acceptance criteria'}`
      setCaseGen({ busy: false, note })
      await onChanged()
    } catch (cause) {
      setCaseGen({ busy: false, note: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const removeCase = async (item) => {
    if (!(await confirmDialog(`Delete test case "${item.title}"? This cannot be undone.`, { title: 'Delete test case', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/task/case', { id: task.id, action: 'remove', caseId: item.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const toggleFlaky = async (item) => {
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/case', { id: task.id, action: 'update', caseId: item.id, flaky: item.flaky !== true })
      setNotice(item.flaky === true ? 'Flaky mark removed' : 'Marked as a flaky test case: future failures will not open bugs automatically')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const addArtifact = async () => {
    const title = artifact.title.trim()
    if (title === '') return
    setBusy(true); setError(null); setNotice(null)
    try {
      const json = await api('/task/artifact', { id: task.id, action: 'add', artifact: { kind: artifact.kind, title, ref: artifact.ref.trim(), content: artifact.content, status: 'delivered' } })
      setArtifact({ kind: artifact.kind, title: '', ref: '', content: '' })
      setNotice(archivePendingNotice())
      await onChanged()
      try {
        const synced = await api('/task/artifact/sync', { id: task.id })
        const first = (synced?.written ?? [])[0]
        setNotice(first?.doc?.url ? archiveNotice(first.doc) : 'Archive failed; you can retry later with "Sync to Drive".')
        await onChanged()
      } catch { setNotice('Registered, but archiving failed: retry with "Sync to Drive".') }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveArtifactContent = async (item) => {
    if (artEdit === null) return
    setBusy(true); setError(null); setNotice(null)
    try {
      const savedContent = artEdit.content
      await api('/task/artifact', { id: task.id, action: 'update', artifactId: item.id, artifact: { content: savedContent } })
      setArtEdit(null)
      setArtBodies(previous => ({ ...previous, [item.id]: savedContent }))
      await onChanged()
      try {
        const synced = await api('/task/artifact/sync', { id: task.id, artifactId: item.id })
        const doc = (synced?.written ?? [])[0]?.doc
        setNotice(doc?.url ? archiveNotice(doc, { verb: 'Body updated and synced' }) : 'Body saved; if archiving failed, click "Update" to retry.')
        await onChanged()
      } catch { setNotice('Body saved; if archiving failed, click "Update" to retry.') }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const syncArtifactTo = async (item) => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const json = await api('/task/artifact/sync', { id: task.id, artifactId: item.id })
      const doc = (json?.written ?? [])[0]?.doc
      const failed = (json?.errors ?? [])[0]
      setNotice(doc?.url ? archiveNotice(doc) : archiveFailureNotice(doc?.provider, failed?.error))
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const syncAllArtifacts = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const json = await api('/task/artifact/sync', { id: task.id })
      const ok = (json?.written ?? []).length
      const bad = (json?.errors ?? []).length
      setNotice(`Archived ${ok} item(s)${bad > 0 ? `, ${bad} failed: ${json.errors[0]?.error ?? ''}` : '.'}`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const setArtifactStatus = async (item, status) => {
    setBusy(true); setError(null)
    try { await api('/task/artifact', { id: task.id, action: 'update', artifactId: item.id, artifact: { status } }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const removeArtifact = async (item) => {
    /* 交付物正文随记录一起消失，云盘那份文档会变成孤儿（卡上再无入口），必须二次确认。 */
    if (!(await confirmDialog(`Delete deliverable "${String(item.title ?? '').slice(0, 40)}"? The body and the Drive link will disappear; documents already archived on the Drive are not deleted.`, { title: 'Delete deliverable', danger: true, okText: 'Delete' }))) return
    setBusy(true); setError(null)
    try { await api('/task/artifact', { id: task.id, action: 'remove', artifactId: item.id }); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  const openCoding = () => setCodingDraft({
    agent: coding?.agent ?? '',
    model: coding?.model ?? '',
    branch: coding?.branch ?? '',
    context: coding?.context ?? '',
    total: String(coding?.unitTests?.total ?? 0),
    passed: String(coding?.unitTests?.passed ?? 0),
  })
  const worktreeAction = async (action) => {
    if (action === 'remove' && !(await confirmDialog('Reclaiming the worktree deletes this directory and branch, and unmerged changes are lost. Continue?', { title: 'Reclaim worktree', danger: true, okText: 'Reclaim' }))) return
    setBusy(true); setError(null); setWorktreeMsg('')
    try {
      const result = await api('/task/worktree', { id: task.id, action })
      if (action === 'list') setWorktreeMsg(String(result.output ?? '').replace(/\s+/g, ' ').slice(0, 400) || '(no worktree)')
      else if (result.ok === true) setWorktreeMsg(action === 'create' ? 'Worktree created' : 'Reclaimed')
      else setWorktreeMsg(result.skipped || result.result?.error || 'Failed')
      if (action !== 'list') await onChanged()
    } catch (cause) { setWorktreeMsg(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const saveCoding = async () => {
    if (codingDraft === null) return
    const total = Math.max(0, Number(codingDraft.total) || 0)
    const passed = Math.min(total, Math.max(0, Number(codingDraft.passed) || 0))
    setBusy(true); setError(null)
    try {
      await api('/task/coding', {
        id: task.id, action: 'update',
        coding: {
          agent: codingDraft.agent.trim(), model: codingDraft.model.trim(), branch: codingDraft.branch.trim(),
          context: codingDraft.context, unitTests: { total, passed },
        },
      })
      setCodingDraft(null)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const reviewCoding = async (status) => {
    setBusy(true); setError(null)
    try { await api('/task/coding', { id: task.id, action: 'review', status, note: reviewNote.trim(), by: currentUser() }); setReviewNote(''); await onChanged() }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  /* 手动「标记已合并」已移除：它只写 mergedAt（自报），真合并走「合并门禁 → 合并 MR」。 */
  // 核对代码事实：拿 worktree 里的 git 记录，比 agent 自报的提交/文件/分支。
  const verifyCoding = async () => {
    setVerify({ busy: true, line: '', ok: null })
    try {
      const result = await api('/task/coding/verify', { id: task.id })
      const report = result.report ?? {}
      if (report.skipped !== undefined) setVerify({ busy: false, line: String(report.skipped), ok: false })
      else setVerify({ busy: false, line: String(result.line ?? ''), ok: report.ok === true })
      await onChanged()
    } catch (cause) {
      setVerify({ busy: false, line: cause instanceof Error ? cause.message : String(cause), ok: false })
    }
  }
  // 项目检查：在项目目录（有 worktree 就用它）里跑一次本地质量命令，结果写回卡片并参与准出。
  // 服务端改成「提交即返回 202」：编译类命令能跑 1～2 分钟，同步等会被反代 60s 断连，
  // 结果本来就会写回卡上，这里只要说清「已提交」，结果靠已有的轮询回来。
  const runQuality = async () => {
    setQualityRun({ busy: true, line: '' })
    try {
      const result = await api('/task/quality', { id: task.id, by: currentUser() })
      if (result.queued === true) {
        setQualityRun({ busy: false, line: 'Submitted to run in the background: the result will be written back to this card (no need to wait here)' })
        return
      }
      const last = result.quality ?? {}
      const exit = last.exitCode === null || last.exitCode === undefined ? '' : ` · exit code ${last.exitCode}`
      setQualityRun({
        busy: false,
        line: `${last.ok === true ? 'Passed' : 'Failed'}${last.timedOut === true ? ' (timed out)' : ''}${exit} · ${Math.round((Number(last.ms) || 0) / 100) / 10}s`,
      })
      await onChanged()
    } catch (cause) {
      setQualityRun({ busy: false, line: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  // 技能沉淀：把这张卡上的证据汇总成技能草稿（服务端只搬事实，不推断）。
  const mineSkill = async () => {
    setMine({ busy: true, line: '' })
    try {
      const result = await api('/skill/mine', { taskId: task.id })
      const e = result.evidence ?? {}
      setMine({
        busy: false,
        line: `Saved as draft "${result.skill?.name ?? '?'}": ${e.anchors ?? 0} acceptance anchors · ${e.verifications ?? 0} runnable test cases · ${e.pitfalls ?? 0} pitfalls. It is injected into dispatches only after you enable it under Settings → Skill Library.`,
      })
      await onChanged()
    } catch (cause) {
      setMine({ busy: false, line: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  // 合并门禁：算一次「能不能合」，并把这个结论发布成 GitHub 提交状态（studio/merge-gate）。
  const syncMergeGate = async () => {
    setMergeRun({ busy: true, line: '' })
    try {
      const result = await api('/task/merge-gate', { id: task.id, by: currentUser() })
      const status = result.mergeGate ?? {}
      setMergeRun({
        busy: false,
        line: `${status.state === 'success' ? 'Published: passed' : 'Published: failed'}${status.sha ? ` (sha ${String(status.sha).slice(0, 8)})` : ''}`,
      })
      await onChanged()
    } catch (cause) {
      setMergeRun({ busy: false, line: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  // 开草稿 PR：由控制面在配置的仓库里打开（永远是 draft 起步，合并仍由人完成）。
  const openDraftPr = async () => {
    setPrRun({ busy: true, line: '' })
    try {
      const result = await api('/github/pr/open', { id: task.id })
      const pr = result.pr ?? result.githubPr ?? {}
      setPrRun({ busy: false, line: `Opened pull request${pr.number ? ` #${pr.number}` : ''}${pr.url ? ` · ${pr.url}` : ''}` })
      await onChanged()
    } catch (cause) {
      setPrRun({ busy: false, line: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  // 简报字段保存：只有 clarify / design 可写；服务端会拒绝其它列。
  const saveV8Brief = async () => {
    const lines = text => String(text ?? '').split('\n').map(item => item.trim()).filter(Boolean)
    const patch = {
      card_goal: v8Draft.card_goal.trim(),
      acceptance_criteria: lines(v8Draft.acceptance),
      boundaries: { always: String(v8Draft.always ?? '').trim(), ask: String(v8Draft.ask ?? '').trim(), never: String(v8Draft.never ?? '').trim() },
      context_index_ref: v8Draft.context_index_ref.trim(),
      context_tags: v8Draft.context_tags.split(',').map(item => item.trim()).filter(Boolean),
      execution_lane: v8Draft.execution_lane,
      current_job_id: v8Draft.current_job_id,
      work_type: v8Draft.work_type,
    }
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/update', { id: task.id, patch, ...(Number.isInteger(Number(task.version)) ? { ifVersion: Number(task.version) } : {}) })
      setV8Dirty(false)
      setNotice('Delivery brief saved')
      await onChanged()
    } catch (cause) {
      if (cause?.code === 'version_conflict') {
        setError('This card was just changed (you were looking at an old version): refreshed, please redo this change')
        setV8Dirty(false)
        await onChanged()
        return
      }
      setError(cause?.payload?.message ?? (cause instanceof Error ? cause.message : String(cause)))
    } finally { setBusy(false) }
  }
  // 人工闸门：只有人能批准发布（→ Done）或带反馈驳回（→ In Development）。服务端拒绝时 message 原样展示。
  const sendGateEvent = async (event, payload) => {
    setGateRun({ busy: true, error: '', line: '' })
    try {
      await api('/v8/events', { event, payload: { card_id: task.id, ...payload } })
      setGateRun({ busy: false, error: '', line: event === 'human.release_approved' ? 'Release approved' : 'Rejected with feedback: the card goes back to In Development' })
      await onChanged()
    } catch (cause) {
      setGateRun({ busy: false, error: String(cause?.payload?.message ?? (cause instanceof Error ? cause.message : cause)), line: '' })
    }
  }
  const approveRelease = () => sendGateEvent('human.release_approved', { approval_note: gateForm.note.trim(), merge_commit_sha: gateForm.sha.trim() })
  const rejectWithFeedback = () => {
    if (gateForm.feedback.trim() === '') { setGateRun({ busy: false, error: 'Feedback is required when rejecting: say what has to change', line: '' }); return }
    return sendGateEvent('human.rejected', { feedback: gateForm.feedback.trim() })
  }
  // 设计多稿的读写（定案与评审的变量在文件上方、tabs 之前定义）
  const saveDesignPatch = async patch => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const out = await api('/task/design', { id: task.id, design: { ...(task.design ?? {}), ...patch } })
      setNotice(out?.design?.status === 'approved'
        ? `Design review approved${out.design.chosenId === '' ? ' (no final draft yet: pick one before development)' : ''}`
        : `Design saved: ${DESIGN_LABEL[out?.design?.status] ?? out?.design?.status ?? ''}`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const addDesignDraft = async () => {
    const name = await promptDialog('Name of this draft (e.g. "Option A: card flow")', { title: 'Add a draft', defaultValue: `Option ${String.fromCharCode(65 + designDrafts.length)}` })
    if (name === null) return
    const link = await promptDialog('Draft link (Figma / image / HTML preview all work)', { title: 'Add a draft', defaultValue: '' })
    if (link === null || String(link).trim() === '') return
    const note = await promptDialog('One sentence on the idea behind this draft (optional)', { title: 'Add a draft', defaultValue: '' })
    if (note === null) return
    const draft = { id: 'd' + Date.now().toString(36), name: String(name).trim(), link: String(link).trim(), note: String(note).trim() }
    await saveDesignPatch({ drafts: [...designDrafts, draft], status: task.design?.status ?? 'pending' })
  }
  /* 标重复 / 取消重复：主缺陷传编号或 id 都行（服务端认 code 与 id）。
     空 target 表示取消标记。 */
  const markDuplicate = async target => {
    let targetId = target
    if (targetId === undefined) {
      const input = await promptDialog('Number or id of the primary bug (e.g. BUG-001)', { title: 'Mark as duplicate', okText: 'Mark as duplicate' })
      if (input === null || String(input).trim() === '') return
      const wanted = String(input).trim()
      const hit = (state.tasks ?? []).find(item => item.id === wanted || item.code === wanted)
      if (hit === undefined) { setError(`Card not found: ${wanted}`); return }
      if (hit.id === task.id) { setError('A card cannot be marked as a duplicate of itself'); return }
      targetId = hit.id
    }
    setBusy(true); setError(null); setNotice(null)
    try {
      await api('/task/duplicate', { id: task.id, targetId })
      setNotice(targetId === '' ? 'Duplicate mark removed' : 'Marked as duplicate, and a comment was added')
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const designAction = async (action, draftId) => {    if (action === 'choose') return saveDesignPatch({ chosenId: draftId })
    if (action === 'remove') {
      const rest = designDrafts.filter(item => item.id !== draftId)
      return saveDesignPatch({ drafts: rest, chosenId: task.design?.chosenId === draftId ? '' : (task.design?.chosenId ?? '') })
    }
    if (action === 'approve') return saveDesignPatch({ status: 'approved', note: String(designNote ?? '').trim() })
    if (action === 'changes') {
      /* 驳回必须给意见：研发照着「评审意见」改，空的等于让人猜。
         备注里的 @ 也会被服务端补成评论并派单（publishNoteMentions）。 */
      const written = await promptDialog('What is not satisfied? What needs to change? (Recorded as review feedback; an @mention in the note wakes that person)', {
        title: 'Design review feedback',
        danger: true,
        okText: 'Request changes',
        defaultValue: String(designNote ?? task.design?.note ?? ''),
        placeholder: 'e.g. Card density is too high; change to two columns as in "Option A"; @Developer ping me when done',
      })
      if (written === null) return
      if (String(written).trim() === '') { setError('Requesting changes needs a comment: the developer will follow it'); return }
      setDesignNote(String(written).trim())
      return saveDesignPatch({ status: 'changes_requested', note: String(written).trim() })
    }
  }
  // 还原度与规范体检：数字来自 tools/visual 的 design-diff / design-audit（要在装了 Chrome 的机器上跑），
  // 这里让人把结果录进来，卡片上才看得到还原度和规范野值。
  const editDesignMetrics = async () => {
    const diffText = await promptDialog('Fidelity difference percentage (design-diff output, leave empty to skip)', { title: 'Design fidelity', defaultValue: task.design?.diff == null ? '' : String(task.design.diff.percent) })
    if (diffText === null) return
    const violationsText = await promptDialog('Number of stray values from the spec audit (design-audit output, leave empty to skip)', { title: 'Design spec audit', defaultValue: task.design?.spec == null ? '' : String(task.design.spec.violations) })
    if (violationsText === null) return
    const patch = {}
    const diffNumber = Number(String(diffText).trim())
    if (String(diffText).trim() !== '' && Number.isFinite(diffNumber)) patch.diff = { percent: diffNumber, url: String(task.design?.diff?.url ?? '') }
    const violations = Number(String(violationsText).trim())
    if (String(violationsText).trim() !== '' && Number.isFinite(violations)) patch.spec = { checked: task.design?.spec?.checked ?? 0, violations, top: task.design?.spec?.top ?? [] }
    if (Object.keys(patch).length === 0) return
    await saveDesignPatch(patch)
  }
  // 对 GitHub 核对：拉 PR 的文件 / 提交 / CI，和卡上自报的值比一遍（没配 GitHub 仓库会直接提示）。结果仍写在 coding.gitlab（旧键名，现在装的是 GitHub 事实）。
  const verifyGithub = async () => {
    setBusy(true); setError(null); setNotice(null)
    try {
      const out = await api('/coding/github', { id: task.id })
      const facts = out?.facts ?? null
      setNotice(facts === null
        ? 'Verification finished, but no result was returned'
        : `GitHub check: files ${facts.files.declared}→${facts.files.actual} · commits ${facts.commits.declared}→${facts.commits.actual}${(facts.commitList ?? []).length > 0 ? ` (${facts.commitList.length} details received)` : ''}${facts.pipeline ? ` · CI ${facts.pipeline}` : ''}${facts.ci ? ` · CI checks ${facts.ci.passed}/${facts.ci.total}` : ''}${(facts.mismatches ?? []).length > 0 ? ` · mismatches: ${facts.mismatches.join('; ')}` : ' · consistent'}`)
      await onChanged()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }

  /* 三层测试进度块：单元 / 集成 / 端到端各一行（通过/总数、可执行数、缺口或理由），
     每行可以「跑这一层」或标记「不适用 + 理由」。数字来自服务端 parts.plan，界面不重算口径。 */
  /* 改定义：接口 / shell / 数据库 / 浏览器各一组字段，一次保存。 */
  const caseEditBlock = () => {
    if (caseEdit === null) return null
    const line = (label, node) => h('label', { className: C4 },
      h('span', { className: 'text-caption-2-medium text-text-secondary' }, label),
      node,
    )
    const textField = (key, label, placeholder) => line(label, h(TextField, {
      value: caseEdit[key] ?? '', placeholder,
      onChange: event => setCaseEdit({ ...caseEdit, [key]: event.target.value }),
    }))
    let fields = null
    if (caseEdit.kind === 'http') {
      fields = h(React.Fragment, null,
        line('HTTP method', h(SelectField, {
          value: caseEdit.method, size: 'sm',
          'aria-label': 'HTTP method',
          onChange: event => setCaseEdit({ ...caseEdit, method: event.target.value }),
        }, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map(method => h('option', { key: method, value: method }, method)))),
        textField('url', 'URL (relative to the test environment baseUrl, or full http(s))', '/api/points/available'),
        textField('expectStatus', 'Expected status code', '200'),
        textField('expectContains', 'What the response should contain (optional)', '\"availablePoints\"'),
      )
    } else if (caseEdit.kind === 'shell') {
      fields = h(React.Fragment, null,
        line('Shell command', h(TextAreaField, {
          rows: 3, value: caseEdit.command ?? '',
          onChange: event => setCaseEdit({ ...caseEdit, command: event.target.value }),
        })),
        textField('expectContains', 'What the output should contain (optional)', 'ok'),
      )
    } else if (caseEdit.kind === 'db') {
      fields = h(React.Fragment, null,
        textField('file', 'SQLite database file path', 'server/data.sqlite'),
        line('SQL statement', h(TextAreaField, {
          rows: 3, value: caseEdit.sql ?? '',
          onChange: event => setCaseEdit({ ...caseEdit, sql: event.target.value }),
        })),
        textField('expectColumn', 'Which column of the first row to assert (optional)', 'count'),
        textField('expectValue', 'Expected value of this column (optional)', '1'),
      )
    } else {
      fields = h(React.Fragment, null,
        textField('url', 'Page URL (relative to baseUrl or full http(s))', '/'),
        textField('expectText', 'Text that should appear on the page (optional)', 'Order management'),
        textField('expectSelector', 'Selector of an element that should exist (optional)', '#root'),
      )
    }
    return h('div', { className: 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-secondary-default p-3', 'data-case-edit': '' },
      h('div', { className: 'flex items-center justify-between gap-2' },
        h('div', { className: C5 }, 'Edit test case: ' + caseEdit.title),
        h(Button, { variant: 'ghost', size: 'sm', onClick: () => setCaseEdit(null) }, 'Cancel'),
      ),
      fields,
      h('div', { className: 'flex justify-end' },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveCaseEdit() }, busy ? 'Saving…' : 'Save definition'),
      ),
    )
  }

  const testPlanBlock = () => {
    if (testPlanTiers.length === 0) return null
    /* 产品/设计卡不受三层闸门约束：没有用例也没有测试计划时不显示这个块，
       否则每张需求卡一打开「测试」页都是「缺 单元/集成/端到端」，像在报假警。 */
    const codeLike = ['dev', 'test', 'bug'].includes(String(task.type ?? ''))
    if (!codeLike && cases.length === 0 && testRuns.length === 0) return null
    const required = testPlanTiers.filter(row => CASE_TIERS.includes(row.tier) && row.tier !== 'other')
    if (required.length === 0) return null
    const gapSet = new Set(testPlanGaps.map(gap => gap.tier))
    return h('details', { className: PANEL, 'data-test-plan': '' },
      h('summary', { className: 'flex cursor-pointer list-none flex-wrap items-center gap-2 border-b border-separator-border px-4 py-3 [&::-webkit-details-marker]:hidden', 'data-test-plan-summary': '' },
        h('span', { className: C5 }, 'Three-tier testing'),
        required.map(row => h(ChipField, {
          key: row.tier,
          variant: row.applicable === false ? 'neutral' : (row.fail > 0 ? 'rose' : (row.executable === 0 ? 'yellow' : 'lime')),
          title: `${CASE_TIER_FULL[row.tier]}: ${row.pass}/${row.total} passed, ${row.executable} executable`,
        }, `${CASE_TIER_LABEL[row.tier]} ${row.pass}/${row.total}`)),
        testPlanGaps.length === 0
          ? h(ChipField, { variant: 'lime', 'data-test-gap': '0' }, 'All three tiers covered')
          : h(ChipField, { variant: 'yellow', 'data-test-gap': testPlanGaps.map(gap => gap.tier).join(',') }, `Missing ${testPlanGaps.map(gap => CASE_TIER_LABEL[gap.tier] ?? gap.tier).join('/')}`),
        h('span', { className: 'ml-auto text-caption-1-regular text-text-tertiary' }, 'Show details'),
      ),
      h('div', { className: 'flex min-w-0 flex-col gap-2 p-4' },
      required.map(row => h('div', {
        key: row.tier,
        className: LIST_LINE,
        'data-tier-row': row.tier,
        'data-tier-state': row.applicable === false ? 'excluded' : (row.executable === 0 ? 'missing' : (row.fail > 0 ? 'fail' : 'ok')),
      },
        h('div', { className: 'w-[88px] shrink-0 text-body-2-semibold text-text-primary' }, CASE_TIER_FULL[row.tier]),
        h('div', { className: GROW },
          h('div', { className: ROW, style: { gap: 8 } },
            h('span', { className: 'tabular-nums text-caption-1-regular text-text-secondary' }, `${row.pass}/${row.total} passed`),
            h('span', { className: HINT }, `${row.executable} executable`),
            row.fail > 0 ? h(ChipField, { variant: 'rose' }, `${row.fail} failed`) : null,
            row.total - row.executable > 0 ? h(ChipField, { variant: 'yellow' }, `${row.total - row.executable} cannot run`) : null,
            row.applicable === false
              ? h(ChipField, { variant: 'neutral', title: row.reason }, 'Not applicable')
              : (gapSet.has(row.tier) ? h(ChipField, { variant: 'yellow' }, 'Missing') : h(ChipField, { variant: 'lime' }, 'Covered')),
          ),
          row.applicable === false && row.reason !== '' ? h('div', { className: ART_REF }, `Reason: ${row.reason}`) : null,
          row.total === 0
            ? h('div', { className: 'mt-1 text-caption-1-regular text-text-tertiary' }, 'No test cases in this tier yet')
            : h('div', { className: 'mt-1' },
              h(ProgressTrack, { percentage: Math.round(row.pass / row.total * 100), size: 'sm' }),
            ),
        ),
        row.applicable === false
          ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Restore as applicable: this tier needs test cases that pass', onClick: () => void setTierApplicable(row.tier, true) }, 'Mark applicable')
          : h(Button, {
            variant: 'ghost', size: 'sm',
            disabled: busy || caseRun.busy || (row.executable ?? 0) === 0,
            title: (row.executable ?? 0) === 0 ? 'This tier has no executable test cases yet: add some, or mark "Not applicable to this tier" and give a reason' : 'Runs only the executable test cases in this tier',
            'data-tier-action': 'run',
            onClick: () => void runTier(row.tier),
          }, [uiIcon(h, 'run'), ' Run this tier']),
        row.applicable === false
          ? null
          : h('button', {
            type: 'button',
            className: 'shrink-0 rounded px-1 text-caption-1-regular text-text-tertiary underline-offset-2 hover:text-text-secondary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus-ring disabled:cursor-default disabled:opacity-50',
            disabled: busy,
            title: 'This tier really cannot be verified: give a reason and the gate will accept it',
            'data-tier-action': 'exclude',
            onClick: () => void setTierApplicable(row.tier, false),
          }, 'Not applicable to this tier'),
      )),
      testRuns.length === 0 ? null : (() => {
        const latest = testRuns[testRuns.length - 1]
        return h('div', { className: ROW, style: { gap: 10, marginTop: 2 }, 'data-test-runs': '' },
          h('span', { className: HINT }, 'Latest run'),
          h('span', { className: HINT, title: latest.by ? `Run by: ${latest.by}` : '' },
            `${fmtTime(latest.at)} · ${latest.passed ?? 0}/${latest.total ?? 0} passed${(latest.failed ?? 0) > 0 ? ` · ${latest.failed} failed` : ''}`),
          testRuns.length > 1 ? h('span', { className: HINT }, `${testRuns.length} runs in total`) : null,
        )
      })(),
      ),
    )
  }

  /* 协作链：四个角色各自要交的东西，一行一个；状态只从已有事实推导（需求功能点/验收条件、设计定案、
     执行记录与评审、三层测试进度），不另做一套统计。 */
  const roleRow = (key, label, tone, chip, detail) => h('div', {
    key,
    className: LIST_LINE,
    'data-role-row': key,
    'data-role-state': tone,
  },
    h('div', { className: 'w-[72px] shrink-0 text-body-2-semibold text-text-primary' }, label),
    h('div', { className: GROW },
      h('div', { className: ROW, style: { gap: 8 } },
        h(ChipField, { variant: tone === 'ok' ? 'lime' : tone === 'bad' ? 'rose' : tone === 'warn' ? 'yellow' : 'neutral' }, chip),
        detail === '' ? null : h('span', { className: HINT }, detail),
      ),
    ),
  )
  /* 子卡清单：子卡没完成时主卡收不了口；抽屉里直接给「打开」按钮，省得回看板找。 */
  const childCards = (state.tasks ?? []).filter(item => String(item.parent ?? '') === String(task.id ?? ''))
  /* 子卡按钮上要显示它现在的列名；这个 helper 在合并时被丢掉过一次（只剩调用），
     结果一开抽屉就 ReferenceError → 整页「工作空间渲染失败」。 */
  const statusLabelOf = id => (state.statuses ?? []).find(item => item.id === id)?.label ?? String(id ?? '')
  /* 执行播报（机器进度）：/state 只下发最近几条（文本已截断），完整历史在台账里。 */
  const feedList = Array.isArray(task.feed) ? task.feed : []
  const feedCount = Number(task.feedCount ?? feedList.length)
  const collabRequirement = (state.requirements ?? []).find(item => item.id === task.requirementId) ?? null
  const collabDesign = task.design ?? null
  const collabDrafts = Array.isArray(collabDesign?.drafts) ? collabDesign.drafts : []
  const collabChosen = collabDrafts.find(item => item.id === collabDesign?.chosenId) ?? null
  const collabCoding = task.coding ?? null
  const collabQuality = task.quality ?? null
  const collabPlanRows = testPlanTiers.filter(row => CASE_TIERS.includes(row.tier) && row.tier !== 'other')
  const collabGaps = testPlanGaps.map(gap => CASE_TIER_LABEL[gap.tier] ?? gap.tier)

  /* 执行记录页的六个区块：抽成具名函数后，顺序在调用处一眼可见（以前是 470 行内联 JSX）。 */
  const renderCodingSection = () => (
      h(Section, { pane: 'coding', current: pane, id: 'coding' },
        h(SectionHead, null, 'AI Coding run record',
          h('span', { className: HINT }, coding === null ? 'Code changes need a record: who, which model, what changed' : 'Registered by the developer agent; people can add or review too')),
        h('div', { className: SECTION_BODY },
          coding === null
            ? h(EmptyState, { title: 'No run record yet.', hint: 'Ask the developer agent to register one, or click "Add run record manually" below and fill in agent / model / branch / unit test count' })
            : h('div', { className: PANEL },
              h('div', { className: PANEL_HEAD },
                /* 语义上色：通过=绿、要求修改=红、待评审=黄。以前恒为 gray，只能靠读字分辨。 */
                h(ChipField, { variant: REVIEW_CHIP_VARIANT[coding.review.status] ?? 'gray', 'data-review': coding.review.status }, CODING_REVIEW_LABEL[coding.review.status] ?? coding.review.status),
               h('div', { className: GROW },
                  h('div', { className: PANEL_LINE }, [coding.agent || 'Agent not registered', coding.model, coding.branch].filter(Boolean).join(' · ')),
                  /* 先归一成字符串再判断：字段缺失（老记录 / 半截记录 / 夹具）时不能拿 undefined 去读 .length，
                     否则整个面板会渲染失败（facts-probe 2026-11-29 的红就是这个）。 */
                  (() => { const context = String(coding.context ?? '')
                    return context === '' ? null : h('details', { 'data-coding-context': '' },
                      h('summary', { className: HINT + ' cursor-pointer', title: context }, context.length > 80 ? context.slice(0, 80) + '…' : context),
                      h('div', { className: HINT + ' mt-1 whitespace-pre-wrap break-words' }, context))
                  })(),
                ),
                (() => {
                  const unit = coding.unitTests ?? {}
                  const total = Number(unit.total) || 0
                  const passed = Number(unit.passed) || 0
                  const failed = Math.max(0, total - passed)
                  if (total === 0) return h(ChipField, { variant: 'gray', title: 'This run did not self-report unit tests' }, 'No unit tests')
                  return h(ChipField, {
                    variant: failed > 0 ? 'rose' : 'lime',
                    title: 'Unit test result self-reported by this run (not run by the platform)',
                  }, `Unit tests ${passed}/${total}${failed > 0 ? ` · ${failed} failed` : ''}`)
                })(),
                worktree === null
                  ? tipOf('This card has no worktree yet: create one under "Run records → Worktree", or ask the developer to register a branch',
                    h(Button, { variant: 'ghost', size: 'sm', disabled: true }, 'Verify code facts'))
                  : tipOf(
                  'Compare the git records in the worktree with the commits / files / branch self-reported in the run record',
                  h(Button, {
                    variant: 'ghost', size: 'sm', disabled: busy || verify.busy,
                    onClick: () => void verifyCoding(),
                  }, verify.busy ? 'Verifying…' : (verify.line === '' ? 'Verify code facts' : 'Verify again')),
                ),
                /* 没关联 PR 时直接 disabled：以前点下去才报错，等于让人白点一次。 */
                h(Button, {
                  variant: 'ghost', size: 'sm',
                  disabled: busy || !hasPr,
                  title: hasPr
                    ? 'Fetch the pull request files, each commit and the CI result from GitHub, and compare them with the self-reported file / commit / unit-test counts'
                    : 'This card has no GitHub pull request yet (use "Open draft PR" under "GitHub pull request"); nothing to verify',
                  onClick: () => void verifyGithub(),
                }, 'Verify against GitHub'),
              /* 结论行（独占一行，不参与头部宽度竞争）。四态：未同步 / 不适用 / 还差 N 项 / 已通过。
                 以前 mergeGate===null 时 blockers 兜成空数组 → 直接写「已通过」，而这卡的门禁从未算过。 */
              (() => {
                const gate = task.mergeGate
                const who = coding.review.by === '' ? 'Reviewer not recorded' : coding.review.by
                const when = coding.review.at > 0 ? fmtTime(coding.review.at) : '—'
                const blockers = Array.isArray(gate?.blockers) ? gate.blockers : []
                let gateText = hasPr
                  ? 'Merge gate: not synced (publish it once under "GitHub pull request" below)'
                  : 'Merge gate: no pull request linked yet (open a draft PR, then publish)'
                if (gate !== null && gate !== undefined) {
                  if (gate.applicable === false) gateText = 'Merge gate: not applicable (this card has no code changes)'
                  else if (blockers.length > 0) gateText = `Merge gate: ${blockers.length} item(s) remaining: ${blockers.slice(0, 2).join('; ')}${blockers.length > 2 ? ' and more' : ''}`
                  else if (gate.state === 'success') gateText = 'Merge gate: passed'
                  else if (gate.state === 'failed') gateText = 'Merge gate: failed (see the GitHub pull request section below)'
                  else gateText = 'Merge gate: pending check'
                }
                return h('div', { className: HINT, 'data-review-conclusion': coding.review.status, 'data-gate-state': gate === null || gate === undefined ? 'unsynced' : (gate.applicable === false ? 'n/a' : gate.state) },
                  `${who} · ${when} · ${gateText}`)
              })(),
              /* 主行动贴到结论旁边（UX：结论在最上、行动在最下，中间隔着 291px）：
                 评审通过 / 要求修改 常显；意见输入默认收起，点「写意见」再展开。 */
              (() => {
                const done = coding.review.status
                return h('div', { className: C1, 'data-review-actions': '' },
                  h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void reviewCoding('approved') }, busy ? 'Submitting…' : 'Approve review'),
                  h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void reviewCoding('changes_requested') }, 'Request changes'),
                  h(Button, { variant: 'ghost', size: 'sm', 'data-review-note-toggle': '', onClick: () => setNoteOpen(!noteOpen) }, noteOpen ? 'Hide comment' : 'Write comment'),
                  noteOpen ? null : h('span', { className: HINT }, `${done === 'approved' ? 'Approved' : done === 'changes_requested' ? 'Changes requested' : 'Pending review'}; a comment is optional`),
                )
              })(),
              noteOpen ? h('div', { className: C1 },
                h(TextField, { size: 'small', style: { flex: 1 }, value: reviewNote, placeholder: 'Review comment (optional; say which file / line, why and how to change)', onChange: event => setReviewNote(event.target.value) }),
              ) : null,
              ),
              verify.line === ''
                ? (coding.verified === null || coding.verified === undefined
                  ? null
                  : h('div', { className: HINT, 'data-verify': coding.verified.ok ? 'ok' : 'bad', style: { marginTop: 8 } },
                    `${coding.verified.ok ? '' : 'Note · '}Last verified ${fmtTime(coding.verified.at)}: branch ${coding.verified.branch} · ${coding.verified.commitCount.actual} commit(s) · ${coding.verified.fileCount.actual} file(s) changed` +
                    `${coding.verified.missingCommits.length + coding.verified.missingFiles.length === 0 ? '' : ` · ${coding.verified.missingCommits.length + coding.verified.missingFiles.length} mismatch(es)`}`))
                : h('div', { className: HINT, 'data-verify': verify.ok === true ? 'ok' : 'bad', style: { marginTop: 8 } },
                  `${verify.ok === true ? '' : 'Note · '}${verify.line}`),
                              coding.gitlab === null || coding.gitlab === undefined
                ? null
                : h('div', null,
                  h('div', { className: HINT, 'data-gitlab-facts': coding.gitlab.state },
                    'Last GitHub check ' + fmtTime(coding.gitlab.at) + ': files ' + coding.gitlab.files.declared + '→' + coding.gitlab.files.actual +
                    ' · commits ' + coding.gitlab.commits.declared + '→' + coding.gitlab.commits.actual +
                    (coding.gitlab.pipeline === null ? '' : ' · CI ' + coding.gitlab.pipeline) +
                    (coding.gitlab.ci === null || coding.gitlab.ci === undefined
                      ? ''
                      : coding.gitlab.ci.source === 'test_report'
                        ? ' · CI unit tests ' + coding.gitlab.ci.passed + '/' + coding.gitlab.ci.total + (coding.gitlab.ci.failed > 0 ? ` (${coding.gitlab.ci.failed} failed)` : '')
                        : ' · CI jobs ' + coding.gitlab.ci.passed + '/' + coding.gitlab.ci.total + ' succeeded' + (coding.gitlab.ci.failed > 0 ? ` (${coding.gitlab.ci.failed} failed)` : '')) +
                    ((coding.gitlab.mismatches ?? []).length === 0 ? ' · consistent' : ' · ' + coding.gitlab.mismatches.join('; '))),
                  (coding.gitlab.commitList ?? []).length === 0 ? null : h('details', { 'data-gitlab-commits': '' },
                    h('summary', { className: 'cursor-pointer text-caption-1-regular text-text-secondary' }, `${coding.gitlab.commitList.length} commit(s) in the pull request`),
                    h('div', { className: 'mt-1 flex max-h-56 min-w-0 flex-col gap-1 overflow-auto pr-1' },
                      coding.gitlab.commitList.slice(0, 20).map(item => h('div', { key: 'gl-' + item.id, className: LIST_LINE },
                        h('code', { className: CODE_CHIP }, String(item.sha ?? '').slice(0, 8)),
                        h('span', { className: GROW }, item.title || '(no commit message)'),
                        h('span', { className: HINT }, item.author || 'GitHub'),
                      )),
                      coding.gitlab.commitList.length > 20 ? h('div', { className: HINT }, `${coding.gitlab.commitList.length - 20} more commit(s) in the pull request`) : null,
                    )),
                  (coding.gitlab.missingCommits ?? []).length === 0 ? null : h('div', { className: HINT, 'data-warn': '1' },
                    'These self-reported commits were not found in the pull request: ' + coding.gitlab.missingCommits.map(sha => String(sha).slice(0, 8)).join(', ')),
                ),
              /* 提交明细默认折叠：有数据时能再叠 400px 上下，而「几次提交」在统计行里已经有了。 */
              (coding.commits ?? []).length === 0 ? null : h('details', { 'data-coding-commits': '' },
                h('summary', { className: 'cursor-pointer text-caption-1-regular text-text-secondary' }, `${coding.commits.length} commit(s)`),
                h('div', { className: 'mt-1 flex max-h-56 min-w-0 flex-col gap-1 overflow-auto pr-1' },
                  coding.commits.slice(0, 20).map(item => h('div', { key: item.id, className: LIST_LINE },
                    h('code', { className: CODE_CHIP }, item.sha.slice(0, 8)),
                    h('span', { className: GROW }, item.message || '(no commit message)'),
                    h('span', { className: HINT }, `${item.files} file(s)`),
                  )),
                  coding.commits.length > 20 ? h('div', { className: HINT }, `${coding.commits.length - 20} more commit(s)`) : null,
                )),
              /* 12 个文件以前铺成 4 行 chip（占全块 30% 高度），且「12 个文件 · +1563 −2」这个结论在界面上根本不存在。
                 现在：一行统计（增/删带色）+ 按改动量 Top3 + 展开全部（限高内滚）。 */
              (() => {
                const files = coding.files ?? []
                if (files.length === 0) return null
                const totals = files.reduce((acc, item) => ({
                  add: acc.add + (Number(item.additions) || 0),
                  del: acc.del + (Number(item.deletions) || 0),
                }), { add: 0, del: 0 })
                const byWeight = [...files].sort((a, b) => ((Number(b.additions) || 0) + (Number(b.deletions) || 0)) - ((Number(a.additions) || 0) + (Number(a.deletions) || 0)))
                const top = byWeight.slice(0, 3)
                const rowOf = item => h('div', { key: item.id, className: 'flex min-w-0 items-baseline gap-2' },
                  h('span', { className: 'min-w-0 truncate font-mono text-caption-1-regular text-text-primary', title: item.path }, item.path),
                  Number(item.additions) > 0 ? h('span', { className: 'shrink-0 tabular-nums text-caption-1-regular text-state-success-text' }, `+${item.additions}`) : null,
                  Number(item.deletions) > 0 ? h('span', { className: 'shrink-0 tabular-nums text-caption-1-regular text-text-error-primary' }, `−${item.deletions}`) : null,
                )
                return h('div', { className: C4, 'data-coding-files': '' },
                  h('div', { className: 'flex min-w-0 flex-wrap items-baseline gap-2 text-caption-1-regular' },
                    h('span', { className: 'text-text-secondary' }, `${files.length} file(s)`),
                    totals.add > 0 ? h('span', { className: 'tabular-nums text-state-success-text' }, `+${totals.add}`) : null,
                    totals.del > 0 ? h('span', { className: 'tabular-nums text-text-error-primary' }, `−${totals.del}`) : null,
                  ),
                  h('div', { className: 'flex min-w-0 flex-col gap-0.5' }, top.map(rowOf)),
                  files.length > top.length
                    ? h('details', { 'data-coding-files-rest': '' },
                      h('summary', { className: 'cursor-pointer text-caption-1-regular text-text-secondary' }, `Show the other ${files.length - top.length}`),
                      h('div', { className: 'mt-1 flex max-h-56 min-w-0 flex-col gap-0.5 overflow-auto pr-1' }, byWeight.slice(3).map(rowOf)))
                    : null,
                )
              })(),
              String(coding.review.note ?? '') === '' && coding.review.status === 'pending'
                ? null
                : h('div', { className: NOTE_BOX + ' text-text-primary', 'data-review-note': coding.review.status },
                  h('div', { className: 'text-caption-1-medium text-text-secondary' },
                    `Review comment${coding.review.by === '' ? '' : ` · ${coding.review.by}${coding.review.at > 0 ? ` · ${fmtTime(coding.review.at)}` : ''}`}`),
                  String(coding.review.note ?? '') === ''
                    ? h('div', null, '(no comment given)')
                    : h('details', { 'data-review-note-full': '' },
                      h('summary', { className: 'cursor-pointer break-words' }, String(coding.review.note).length > 90 ? String(coding.review.note).slice(0, 90) + '…' : String(coding.review.note)),
                      h('div', { className: 'mt-1 whitespace-pre-wrap break-words' }, String(coding.review.note)))),
            ),
          codingDraft === null
            ? h('div', { className: ROW },
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: openCoding }, coding === null ? 'Add run record manually' : 'Edit run record'))
            : h('div', null,
              h('div', { className: ROW },
                h('div', { className: FIELD, style: { flex: 1 } },
                  tipLabel('Coding Agent', 'Name of the agent that changed the code; for the record only, does not affect dispatch'),
                  h(TextField, { value: codingDraft.agent, placeholder: 'claude-code / codex / in-house', onChange: e => setCodingDraft({ ...codingDraft, agent: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: 1 } },
                  h('div', { className: LABEL }, 'Model'),
                  h(TextField, { value: codingDraft.model, placeholder: 'deepseek-v4.1-flash', onChange: e => setCodingDraft({ ...codingDraft, model: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: 1 } },
                  h('div', { className: LABEL }, 'Branch'),
                  h(TextField, { value: codingDraft.branch, placeholder: 'feature/xxx', onChange: e => setCodingDraft({ ...codingDraft, branch: e.target.value }) }),
                ),
              ),
              h('div', { className: ROW },
                h('div', { className: FIELD, style: { flex: '0 0 110px' } },
                  tipLabel('Total unit tests', 'Total unit tests reported by this run; the agent can write it back, or enter it manually'),
                  h(TextField, { value: codingDraft.total, onChange: e => setCodingDraft({ ...codingDraft, total: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: '0 0 110px' } },
                  tipLabel('Passed', 'Number passed; the card cannot pass the exit gate if it is less than the total'),
                  h(TextField, { value: codingDraft.passed, onChange: e => setCodingDraft({ ...codingDraft, passed: e.target.value }) }),
                ),
                h('div', { className: FIELD, style: { flex: 1 } },
                  h('div', { className: LABEL }, 'Context used this time'),
                  h(TextField, { value: codingDraft.context, placeholder: 'e.g. PRD v1.2 + architecture plan v1', onChange: e => setCodingDraft({ ...codingDraft, context: e.target.value }) }),
                ),
              ),
              h('div', { className: ROW },
                h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveCoding() }, 'Save run record'),
                h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => setCodingDraft(null) }, 'Cancel'),
              ),
            ),
        ),
      )
  )

  /* 执行记录页的六个区块：抽成具名函数后，顺序在调用处一眼可见（以前是 470 行内联 JSX）。 */
  const renderDiffSection = () => (
      h(Section, { pane: 'coding', current: pane, id: 'diff' },
        h(SectionHead, null, 'Code changes (git diff)',
          h('span', { className: HINT }, 'Reads the real changes straight from the repo: the card branch compared with the baseline. The file tree on the left is grouped by directory and shows added / modified / deleted and line counts')),
        h('div', { className: SECTION_BODY, 'data-drawer-diff': '' },
          (() => {
            if (diffBusy) return h('div', { className: HINT, 'data-diff-loading': '' }, 'Loading…')
            if (diffError !== null) {
              return h('div', { className: ROW, style: { gap: 8, alignItems: 'center' } },
                h('div', { className: ERR_TEXT }, `Cannot read code changes: ${diffError}`),
                h(Button, { variant: 'ghost', size: 'sm', onClick: () => void loadDiff() }, 'Try again'))
            }
            if (diffView === null) {
              return h('div', { className: ROW, style: { gap: 8, alignItems: 'center' } },
                h(Button, { variant: 'secondary', size: 'sm', onClick: () => void loadDiff() }, 'Load code changes'),
                h('span', { className: HINT }, 'Reads the branch changes relative to the baseline from the card worktree (or the project code directory)'))
            }
            /* 读不到 git 事实时别只留一句提示：研发自报的改动文件也要能看到。
               真机上就有这种卡（没有 worktree、项目也没配仓库，coding.files 却有 12 个文件）。 */
            if (String(diffView.skipped ?? '') !== '') {
              const reported = Array.isArray(coding?.files) ? coding.files : []
              const changeLabelOf = item => DIFF_CHANGE_LABEL[item.change] ?? 'Modified'
              const changeToneOf = item => DIFF_CHANGE_CLASS[item.change] ?? ''
              return h('div', { className: 'flex min-w-0 flex-col gap-2' },
                h(EmptyState, { title: diffView.skipped }),
                reported.length === 0
                  ? null
                  : h('div', { className: 'flex min-w-0 flex-col gap-1 rounded-xl border border-separator-border p-3', 'data-coding-files': String(reported.length) },
                    h('div', { className: HINT }, `The developer self-reported ${reported.length} changed file(s). This card has no readable git facts (no worktree, and the project has no code directory configured); below is the self-reported list, not verified against git:`),
                    ...reported.slice(0, 40).map(file => h('div', { key: file.path, className: 'flex min-w-0 items-center gap-2', 'data-coding-file': file.path },
                      h('span', { className: 'min-w-0 flex-1 truncate font-mono text-caption-1-regular text-text-primary' }, String(file.path ?? '')),
                      h('span', { className: changeToneOf(file), 'data-change': file.change }, changeLabelOf(file)),
                      h('span', { className: 'shrink-0 text-caption-1-regular text-state-success-text' }, `+${Number(file.additions) || 0}`),
                      h('span', { className: 'shrink-0 text-caption-1-regular text-text-error-primary' }, `−${Number(file.deletions) || 0}`),
                    )),
                    reported.length > 40 ? h('div', { className: HINT }, `${reported.length - 40} more not listed`) : null,
                  ),
              )
            }
            if (diffView.ok !== true) return h(EmptyState, { title: 'Cannot read code changes' })
            const allFiles = Array.isArray(diffView.files) ? diffView.files : []
            const fileQuery = diffQuery.trim().toLowerCase()
            const files = fileQuery === '' ? allFiles : allFiles.filter(item => String(item.path).toLowerCase().includes(fileQuery))
            const totals = diffView.totals ?? { files: 0, additions: 0, deletions: 0 }
            const uncommitted = diffView.uncommitted ?? { total: 0, files: [], additions: 0, deletions: 0 }
            /* 文件树：目录分组 + 改动标记（新增/修改/删除）+ 行数；点一个文件在下面看它的 patch。 */
            const tree = buildDiffTree(files)
            const selected = files.find(item => item.path === diffPath) ?? files[0] ?? null
            const changeLabel = item => DIFF_CHANGE_LABEL[item.change] ?? 'Modified'
            const changeClass = item => DIFF_CHANGE_CLASS[item.change] ?? ''
            const renderNode = node => (node.kind === 'dir'
              ? h(TreeViewItem, { key: node.id, id: node.id, label: node.name, textValue: node.path, title: node.path }, node.children.map(renderNode))
              : h(TreeViewItem, {
                key: node.id,
                id: node.id,
                label: node.name,
                textValue: node.path,
                'data-diff-file': node.path,
                trailingContent: h('span', { className: 'flex items-center gap-2' },
                  h('span', { className: changeClass(node.file), 'data-change': node.file.change }, changeLabel(node.file)),
                  h('span', { className: 'text-state-success-text' }, `+${node.file.additions}`),
                  h('span', { className: 'text-text-error-primary' }, `−${node.file.deletions}`)),
              }))
            const renderLine = (line, index) => h('div', {
              key: `d-${index}`,
              className: line.startsWith('+++') || line.startsWith('---')
                ? 'text-text-tertiary'
                : line.startsWith('+')
                  ? 'text-state-success-text'
                  : line.startsWith('-')
                    ? 'text-text-error-primary'
                    : line.startsWith('@@')
                      ? 'text-accent-600'
                      : 'text-text-secondary',
            }, line === '' ? ' ' : line)
            /* 「全文」：读工作树里的文件本体（只读、200KB 上限），带行号。 */
            const renderFileView = item => {
              if (fileView === null || fileView.path !== item.path) return h('div', { className: HINT }, 'Loading full file…')
              if (fileView.busy === true) return h('div', { className: HINT, 'data-diff-fulltext-loading': '' }, 'Loading…')
              if (fileView.error !== null) return h('div', { className: ERR_TEXT }, `Cannot read the full file: ${fileView.error}`)
              const data = fileView.data ?? {}
              if (String(data.skipped ?? '') !== '') return h('div', { className: HINT }, data.skipped)
              if (data.binary === true) return h('div', { className: HINT }, 'Binary file, full text not shown')
              const text = String(data.content ?? '')
              return h('pre', {
                className: 'max-h-[420px] overflow-auto rounded-md bg-background-secondary-default p-2 text-caption-1-regular',
                'data-diff-fulltext': item.path,
                style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 },
              },
                text.split('\n').map((line, index) => h('div', { key: `f-${index}`, className: 'flex gap-2 text-text-secondary' },
                  h('span', { className: 'shrink-0 select-none tabular-nums text-text-tertiary', style: { minWidth: '3em', textAlign: 'right' } }, String(index + 1)),
                  h('span', { className: 'min-w-0 whitespace-pre-wrap break-words' }, line === '' ? ' ' : line))),
                data.truncated === true ? h('div', { className: HINT }, 'File too large, showing only the first 200 KB') : null)
            }
            return h('div', { className: C2 },
              h('div', { className: ROW, style: { gap: 8, alignItems: 'center' } },
                h(ChipField, { variant: 'gray', 'data-diff-range': '1' }, diffView.rangeLabel || `${diffView.branch || '(no branch)'} ← ${diffView.base}`),
                h('span', { className: HINT, 'data-diff-totals': `${totals.files}-${totals.additions}-${totals.deletions}` },
                  `${totals.files} file(s) · +${totals.additions} −${totals.deletions}${diffView.truncated === true ? ' (truncated)' : ''}`),
                (diffView.commits ?? []).length === 0
                  ? null
                  : h('div', { className: 'w-56 max-w-full', 'data-diff-commit': '' },
                    h(SelectField, {
                      value: diffCommit,
                      'aria-label': 'Choose a commit',
                      onChange: event => { setDiffCommit(event.target.value); setDiffQuery(''); void loadDiff(event.target.value) },
                    },
                      h('option', { value: '' }, 'All changes'),
                      diffView.commits.map(item => h('option', { key: item.sha, value: item.sha }, `${item.sha} ${String(item.subject).slice(0, 24)}`)))),
                allFiles.length > 6 || diffQuery !== ''
                  ? h('div', { className: 'w-40 max-w-full', 'data-diff-filter': '' },
                    h(TextField, { value: diffQuery, placeholder: 'Filter by file path…', 'aria-label': 'Filter files', onChange: event => {
                      const value = event.target.value
                      setDiffQuery(value)
                      const query = value.trim().toLowerCase()
                      const hit = allFiles.filter(item => query === '' || String(item.path).toLowerCase().includes(query))
                      setDiffPath(hit[0]?.path ?? '')
                      setFileView(null)
                    } }))
                  : null,
                h(Button, { variant: 'ghost', size: 'sm', disabled: diffBusy, onClick: () => void loadDiff() }, 'Refresh'),
                (githubPr?.url ?? '') === ''
                  ? null
                  : h('a', { className: LINK, href: String(githubPr.url).replace(/\/$/, '') + '/files', target: '_blank', rel: 'noreferrer' }, 'View diff on GitHub')),
              h('div', { className: HINT }, `Repository: ${diffView.dir}`),
              uncommitted.total > 0
                ? h('div', { className: 'text-caption-1-regular text-status-yellow-text', 'data-diff-dirty': uncommitted.total },
                  `${uncommitted.total} file(s) not committed (+${uncommitted.additions} −${uncommitted.deletions}): these changes are not on the branch, so neither review nor testing can see them`)
                : null,
              files.length === 0
                ? h('div', { className: HINT }, allFiles.length === 0 ? 'This branch has no code changes relative to the baseline.' : 'No matching files.')
                : h('div', { className: 'min-w-0', 'data-diff-tree': '' },
                  h(TreeView, {
                    // 刷新（at 变了）就重建：新出现的目录也要按默认全部展开，避免沿用旧的展开集合。
                    key: `diff-tree-${diffView.at ?? ''}`,
                    'aria-label': 'Changed files (grouped by directory)',
                    selectionMode: 'single',
                    selectedKeys: diffPath === '' ? [] : [diffPath],
                    defaultExpandedKeys: diffDirIds(tree),
                    onSelectionChange: keys => {
                      const next = Array.from(keys)
                      selectDiffFile(next.length > 0 ? String(next[0]) : '')
                    },
                    size: 'sm',
                    showGuides: true,
                    // 跟随上游「树跟着内容长、滚动交给外层」：不再套一层 280px 内滚动。
                    // 圆角与所在区块一致（上游默认 24px，套在 12px 的区块里会显得层级更深）。
                    style: { borderRadius: 12 },
                  }, tree.map(renderNode))),
              files.length === 0
                ? null
                : (selected === null
                  ? h('div', { className: HINT }, 'Pick a file in the tree to see its changes.')
                  : h('div', { className: C2, 'data-diff-content': selected.path },
                    h('div', { className: C1 },
                      h('span', { className: 'font-mono text-caption-1-regular text-text-primary' }, selected.path),
                      h('span', { className: changeClass(selected), 'data-change': selected.change }, changeLabel(selected)),
                      h('span', { className: 'text-caption-1-regular text-state-success-text' }, `+${selected.additions}`),
                      h('span', { className: C3 }, `−${selected.deletions}`),
                      selected.binary === true ? h('span', { className: HINT }, 'Binary') : null,
                      selected.truncated === true ? h('span', { className: HINT }, 'Truncated') : null,
                      h('span', { className: GROW }),
                      h(Button, { variant: diffMode === 'diff' ? 'secondary' : 'ghost', size: 'sm', 'data-diff-mode': 'diff', onClick: () => setDiffMode('diff') }, 'Changes'),
                      h(Button, {
                        variant: diffMode === 'file' ? 'secondary' : 'ghost',
                        size: 'sm',
                        'data-diff-mode': 'file',
                        onClick: () => {
                          setDiffMode('file')
                          if (fileView === null || fileView.path !== selected.path) void loadFile(selected.path)
                        },
                      }, 'Full file'),
                      h(Button, { variant: 'ghost', size: 'sm', 'data-diff-copy': 'path', onClick: () => void copyPlain(selected.path, 'path') }, 'Copy path'),
                      h(Button, { variant: 'ghost', size: 'sm', 'data-diff-copy': 'content', onClick: () => void copyPlain(diffMode === 'file' ? String(fileView?.data?.content ?? '') : selected.patch, diffMode === 'file' ? 'full file' : 'diff') }, 'Copy content')),
                    diffMode === 'file'
                      ? renderFileView(selected)
                      : (selected.patch === ''
                        ? h('div', { className: HINT }, 'No patch to display (binary file or change too large)')
                        : h('pre', { className: 'max-h-[420px] overflow-auto rounded-md bg-background-secondary-default p-2 text-caption-1-regular', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 } },
                          String(selected.patch).split('\n').map(renderLine))))),
              diffView.omitted > 0 ? h('div', { className: HINT }, `${diffView.omitted} more file(s) not expanded (too many changes)`) : null,
            )
          })(),
        ),
      )
  )

  /* GitHub 变更请求（pull request）：task.githubPr 驱动。控制面从不合并 —— 这里只有「开草稿 PR / 对 GitHub 核对 / 发布合并门禁」，
     合并到受保护分支与生产发布永远由人手动完成。 */
  const CI_VARIANT = { green: 'lime', red: 'rose', pending: 'yellow' }
  const CI_LABEL = { green: 'CI green', red: 'CI red', pending: 'CI pending' }
  const prStateChip = pr => {
    if (pr.merged === true) return h(ChipField, { variant: 'purple', 'data-pr-state': 'merged' }, 'Merged')
    if (pr.state === 'closed') return h(ChipField, { variant: 'neutral', 'data-pr-state': 'closed' }, 'Closed')
    if (pr.draft === true) return h(ChipField, { variant: 'neutral', 'data-pr-state': 'draft' }, 'Draft')
    return h(ChipField, { variant: 'lime', 'data-pr-state': 'open' }, 'Open')
  }
  const ciChip = ci => (ci === null || ci === undefined || ci.state === undefined || ci.state === ''
    ? h(ChipField, { variant: 'neutral', 'data-ci-state': 'none' }, 'CI: no result yet')
    : (ci.url ?? '') !== ''
      ? h('a', { href: ci.url, target: '_blank', rel: 'noreferrer', 'data-ci-state': ci.state, title: 'Open the CI run on GitHub' }, h(ChipField, { variant: CI_VARIANT[ci.state] ?? 'neutral' }, CI_LABEL[ci.state] ?? `CI ${ci.state}`))
      : h(ChipField, { variant: CI_VARIANT[ci.state] ?? 'neutral', 'data-ci-state': ci.state }, CI_LABEL[ci.state] ?? `CI ${ci.state}`))
  const shaCopy = sha => (String(sha ?? '') === ''
    ? h('span', { className: HINT }, '—')
    : h('button', { type: 'button', className: CODE_CHIP + ' cursor-pointer hover:underline', title: `${sha} (click to copy)`, 'data-copy-sha': String(sha), onClick: () => void copyPlain(sha, 'commit SHA') }, String(sha).slice(0, 8)))
  const renderMergeGateSection = () => (
      h(Section, { pane: 'coding', current: pane, id: 'github-pr' },
        h(SectionHead, null, 'GitHub pull request',
          h('span', { className: HINT }, 'The control plane opens a draft PR and publishes the studio/merge-gate status; it never merges. Merging to the protected branch stays manual.')),
        h('div', { className: SECTION_BODY },
          !hasPr
            ? h('div', { className: HINT }, 'No pull request linked yet. "Open draft PR" creates one from this card\'s branch in the configured repository.')
            : h('div', { className: PANEL, 'data-drawer-pr': '' },
              h('div', { className: PANEL_HEAD },
                prStateChip(githubPr),
                h('div', { className: GROW },
                  h('div', { className: PANEL_LINE }, `#${githubPr.number}${githubPr.title ? ` · ${githubPr.title}` : ''}`),
                  (githubPr.url ?? '') === '' ? null : h('a', { className: LINK, href: githubPr.url, target: '_blank', rel: 'noreferrer' }, githubPr.url),
                  (githubPr.head_ref ?? '') === '' ? null : h('div', { className: ART_REF }, `Branch ${githubPr.head_ref}${githubPr.repo ? ` · ${githubPr.repo}` : ''}`),
                ),
              ),
              h('div', { className: C1, style: { marginTop: 8 } },
                h('span', { className: HINT }, 'Head commit'),
                shaCopy(githubPr.head_commit_sha),
                ciChip(githubPr.ci),
                githubPr.merged === true && (githubPr.merge_commit_sha ?? '') !== '' ? h('span', { className: HINT }, ['Merge commit ', shaCopy(githubPr.merge_commit_sha)]) : null,
              ),
            ),
          (task.gitlabMR?.iid ?? 0) > 0 || (task.gitlabMR?.url ?? '') !== ''
            ? h('div', { className: HINT, 'data-legacy-mr': '' }, `Legacy MR: !${task.gitlabMR.iid ?? '?'}${task.gitlabMR.state ? ` · ${task.gitlabMR.state}` : ''}${task.gitlabMR.url ? ` · ${task.gitlabMR.url}` : ''} (read-only, from before the GitHub move)`)
            : null,
          mergeGate === null
            ? null
            : h('div', { className: PANEL },
              h('div', { className: PANEL_HEAD },
                h(ChipField, {
                  variant: 'gray',
                  'data-review': mergeGate.state === 'success' ? 'approved' : 'changes_requested',
                }, mergeGate.state === 'success' ? 'Gate passed' : 'Gate failed'),
                h('div', { className: GROW },
                  h('div', { className: PANEL_LINE }, `${mergeGate.name} @ ${String(mergeGate.sha ?? '').slice(0, 8)}`),
                  h('div', { className: HINT }, `${fmtTime(mergeGate.at)} · ${mergeGate.by || 'User'}${mergeGate.error === '' || mergeGate.error === undefined ? '' : ` · ${mergeGate.error}`}`),
                ),
              ),
              (mergeGate.blockers ?? []).length === 0
                ? null
                : h('div', { className: HINT, 'data-warn': '1', style: { marginTop: 8 } },
                  mergeGate.blockers.slice(0, 5).map((item, index) => h('div', { key: 'mg-' + index }, `· ${item}`))),
            ),
          h('div', { className: ROW, style: { gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
            h(Button, {
              variant: 'secondary', size: 'sm',
              disabled: busy || prRun.busy || hasPr,
              title: hasPr ? 'This card already has a pull request' : 'Open a draft pull request for this card in the configured GitHub repository',
              onClick: () => void openDraftPr(),
            }, prRun.busy ? 'Opening…' : 'Open draft PR'),
            h(Button, {
              variant: 'ghost', size: 'sm',
              disabled: busy || !hasPr,
              title: hasPr ? 'Fetch the PR files, commits and CI from GitHub and compare them with what the card reports' : 'Open a pull request first',
              onClick: () => void verifyGithub(),
            }, 'Verify against GitHub'),
            h(Button, {
              variant: 'ghost', size: 'sm',
              disabled: busy || mergeRun.busy || !hasPr,
              title: hasPr ? 'Evaluate "can this be merged" and publish it as the studio/merge-gate commit status on the PR head commit' : 'Open a pull request first',
              onClick: () => void syncMergeGate(),
            }, mergeRun.busy ? 'Publishing…' : 'Publish merge gate'),
            h('span', { className: HINT }, 'Requires a configured GitHub repository (Settings → Integrations → GitHub).'),
          ),
          prRun.line === '' ? null : h('div', { className: HINT, style: { marginTop: 8 } }, prRun.line),
          mergeRun.line === '' ? null : h('div', { className: HINT, style: { marginTop: 8 } }, mergeRun.line),
        ),
      )
  )

  /* 执行记录页的六个区块：抽成具名函数后，顺序在调用处一眼可见（以前是 470 行内联 JSX）。 */
  const renderQualitySection = () => (
      h(Section, { pane: 'coding', current: pane, id: 'quality' },
        h(SectionHead, null, 'Project check',
          h('span', { className: HINT }, 'Runs a local quality command in this project code directory (using the worktree if there is one)')),
        h('div', { className: SECTION_BODY },
          (() => {
            const project = (state.config?.projects ?? []).find(item => item.id === task.project)
            const services = project?.services ?? []
            const service = services.find(item => item.id === task.service) ?? (services.length === 1 ? services[0] : undefined)
            const cmd = String(service?.qualityCmd ?? '').trim() || String(project?.qualityCmd ?? '').trim()
            if (cmd === '') {
              return h(EmptyState, { title: 'This project has no check command configured. Add one under "Settings → Platform → Projects" (e.g. npm run check); once configured, cards with code changes must pass it before they can close.' })
            }
            return h('div', { className: PANEL },
              h('div', { className: PANEL_HEAD },
                h(ChipField, {
                  variant: 'gray',
                  'data-review': quality === null ? 'pending' : (quality.ok === true ? 'approved' : 'changes_requested'),
                }, quality === null ? 'Not run' : (quality.ok === true ? 'Passed' : 'Failed')),
                h('div', { className: GROW },
                  h('div', { className: PANEL_LINE }, cmd),
                  quality === null
                    ? null
                    : h('div', { className: HINT },
                      `${fmtTime(quality.at)} · ${quality.by || 'User'} · ${(Number(quality.ms) || 0) / 1000}s` +
                      (quality.exitCode === null ? '' : ` · exit code ${quality.exitCode}`) +
                      (quality.timedOut === true ? ' · timed out' : '') +
                      (quality.cwd ? ` · ${quality.cwd}` : '')),
                ),
                h(Button, { variant: 'ghost', size: 'sm', disabled: busy || qualityRun.busy, onClick: () => void runQuality() },
                  qualityRun.busy ? 'Running check…' : (quality === null ? 'Run once' : 'Run again')),
              ),
              qualityRun.line === ''
                ? null
                : h('div', { className: HINT, 'data-quality': quality?.ok === true ? 'ok' : 'bad', style: { marginTop: 8 } }, qualityRun.line),
              quality === null || quality.output === ''
                ? null
                : h('pre', {
                  className: HINT,
                  'data-quality': quality.ok === true ? 'ok' : 'bad',
                  style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 180, overflow: 'auto', margin: '6px 0 0' },
                }, String(quality.output).slice(-1500)),
            )
          })(),
        ),
      )
  )

  /* 执行记录页的六个区块：抽成具名函数后，顺序在调用处一眼可见（以前是 470 行内联 JSX）。 */
  const renderFeedSection = () => (feedCount === 0 ? null : (
      h(Section, { pane: 'coding', current: pane, id: 'feed' },
        h(SectionHead, null, 'Run feed',
          h('span', { className: HINT }, 'Machine progress while the dispatch session runs (tools / model / reply summary). It is no longer written into the discussion; the discussion keeps only comments from people and experts')),
        h('div', { className: SECTION_BODY, 'data-drawer-feed': '' },
          (feedList.length === 0)
            ? h('div', { className: HINT }, 'No run feed for this card yet. Once the dispatch session runs, the latest machine progress is shown here.')
            : h('div', { className: 'flex flex-col gap-2' },
              ...feedList.slice().reverse().map((entry, index) => h('div', {
                key: `${entry.at}-${index}`,
                className: 'flex min-w-0 flex-col gap-1 rounded-lg bg-background-secondary-default px-3 py-2',
                'data-feed-entry': '',
              },
                h('div', { className: 'flex min-w-0 items-center gap-2 text-caption-1-regular text-text-tertiary' },
                  h('span', null, fmtTime(entry.at)),
                  entry.expert ? h('span', { className: 'min-w-0 truncate' }, entry.expert) : null),
                h('div', { className: 'whitespace-pre-wrap break-words text-caption-1-regular text-text-primary', style: { maxHeight: 200, overflow: 'auto' } }, String(entry.text ?? '')))),
              feedCount > feedList.length
                ? h('div', { className: HINT }, `Showing only the latest ${feedList.length} of ${feedCount}`)
                : null),
        ),
      )
  )
)

  /* 执行记录页的六个区块：抽成具名函数后，顺序在调用处一眼可见（以前是 470 行内联 JSX）。 */
  const renderSkillSection = () => (task.status !== 'accept' && task.status !== 'done' ? null : (
      h(Section, { pane: 'coding', current: pane, id: 'skill' },
        h(SectionHead, null, 'Skill capture',
          h('span', { className: HINT }, 'Summarizes the evidence that actually happened on this card into a skill draft (disabled by default)')),
        h('div', { className: SECTION_BODY },
          h('div', { className: ROW, style: { gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy || mine.busy, onClick: () => void mineSkill() },
              mine.busy ? 'Summarizing…' : 'Capture this card as a skill'),
            h('span', { className: HINT }, 'Only carries over existing acceptance anchors, commands that were run and pitfalls hit; no inference. Cards without evidence cannot be captured.'),
          ),
          mine.line === '' ? null : h('div', { className: HINT, style: { marginTop: 8 } }, mine.line),
        ),
      )
  )
)

  /* ───────── v8 Delivery tab + Human Gate ───────── */
  const V8_WORK_TYPES = ['Feature', 'Requirement / Subtask', 'Bug', 'Task', 'Subtask', 'Research', 'Marketing']
  const RESULT_VARIANT = { pass: 'lime', fail: 'rose', pending: 'yellow' }
  const RESULT_LABEL = { pass: 'Pass', fail: 'Fail', pending: 'Pending' }
  const STATUS_VARIANT = { Backlog: 'neutral', Ready: 'blue', 'In Progress': 'purple', Blocked: 'rose', 'Waiting for Human': 'yellow', Done: 'lime', Cancelled: 'neutral' }
  const retryCount = Number(v8.retry_count) || 0
  const budgetSpent = retryCount >= 3 || v8view.retry_budget_left === 0
  const retryRed = retryCount >= 2 || budgetSpent
  const jobId = String(v8view.current_job_id ?? v8.current_job_id ?? '')
  const lane = String(v8view.execution_lane ?? v8.execution_lane ?? '')
  const v8Jobs = Array.isArray(state.config?.v8?.jobs) ? state.config.v8.jobs : []
  const parentCard = (v8.parent_card_id ?? '') === '' ? null : ((state.tasks ?? []).find(item => item.id === v8.parent_card_id || item.code === v8.parent_card_id) ?? null)
  const linkLine = (url, label) => ((url ?? '') === '' ? h('span', { className: HINT }, '—') : h('a', { className: LINK, href: url, target: '_blank', rel: 'noreferrer' }, label ?? url))
  const kv = (label, node, key) => h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', key: key ?? label },
    h('div', { className: LABEL, style: { minWidth: 140 } }, label), node)
  const listLines = items => (items ?? []).length === 0
    ? h('div', { className: HINT }, '—')
    : h('ul', { className: 'm-0 flex min-w-0 list-disc flex-col gap-1 pl-5 text-body-2-regular text-text-primary' }, items.map((item, index) => h('li', { key: index, className: 'break-words' }, String(item))))
  const ciInfo = v8.ci ?? null
  const e2eState = ciInfo === null || ciInfo === undefined ? null : (ciInfo.e2e_passed === true ? 'pass' : (ciInfo.e2e_passed === false && ciInfo.e2e_report_uri ? 'fail' : 'pending'))
  const testUrl = String(ciInfo?.test_deploy_url ?? v8.deploy?.url ?? '')
  const gateSha = String(v8.head_commit_sha ?? githubPr?.head_commit_sha ?? '')

  /* Type + Domain: edited here with the same selects as the New task dialog; the server re-validates every change (parent type rules, active domains). */
  const itemTypesAll = Array.isArray(state.itemTypes) ? state.itemTypes : []
  const ownType = itemTypesAll.find(entry => entry.id === task.type)
  const typeEditable = itemTypesAll.length > 0 && ownType?.legacy !== true
  const renderClassification = () => h(Section, { pane: 'overview', current: pane, id: 'classification', 'data-drawer-classification': '' },
    h(SectionHead, null, 'Type and domain', h('span', { className: HINT }, 'The domain decides which same-domain expert the card is dispatched to')),
    h('div', { className: 'grid min-w-0 gap-3 sm:grid-cols-2' },
      typeEditable
        ? h(TypeSelect, { itemTypes: itemTypesAll, value: task.type, onChange: type => { if (type !== task.type) void push({ type }) } })
        : h('div', { className: C4 }, h('div', { className: LABEL }, 'Type'), h('div', { className: 'text-body-2-regular text-text-primary', 'data-legacy-type': task.type ?? '' }, `${ownType?.label ?? TYPE_LABEL[task.type] ?? task.type ?? '—'} (legacy type, not editable)`)),
      h(DomainSelect, { domains: state.config?.domains ?? [], value: task.domain ?? '', onChange: domain => { if (domain !== (task.domain ?? '')) void push({ domain }) } })))

  /* Relations: parent, children, blocking dependencies and related links. Collapsed unless the card has any (summary line says what is inside). */
  const relationsInfo = relationsSummary(task, state.tasks ?? [])
  const openCardButton = (item, key, extra = '') => (typeof onOpenTask === 'function'
    ? h('button', { key, type: 'button', className: LINK, 'data-open-card': item.id, onClick: () => onOpenTask(item.id) }, `${cardLabel(item)}${extra}`)
    : h('span', { key, className: 'text-caption-1-regular text-text-primary' }, `${cardLabel(item)}${extra}`))
  const renderRelations = () => {
    const tasksAll = state.tasks ?? []
    const parent = String(task.parent ?? '') === '' ? null : (tasksAll.find(item => item.id === task.parent) ?? null)
    const children = childCardsOf(tasksAll, task)
    const open = openBlockers(tasksAll, task)
    const incoming = incomingLinks(tasksAll, task.id, state.linkKinds ?? [])
    return h(Section, { pane: 'overview', current: pane, id: 'relations' },
      h(Disclosure, { id: 'drawer-relations', defaultOpen: relationsInfo.defaultOpen, summary: h('span', { className: SECTION_TITLE, 'data-relations-summary': '' }, relationsInfo.text) },
        h('div', { className: SECTION_BODY },
          open.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border-error-default bg-background-secondary-default p-3 text-body-2-semibold text-text-error-primary', role: 'alert', 'data-blocked-by': String(open.length) },
            h('span', { key: 'text' }, blockedByText(open).split(':')[0] + ':'),
            open.map(item => (item.status === 'missing' ? h('span', { key: item.id }, item.id) : openCardButton(item, item.id, ` (${statusLabelOf(item.status)})`)))),
          h(ParentSelect, { tasks: tasksAll, itemTypes: itemTypesAll, type: task.type, selfId: task.id, value: task.parent ?? '', onChange: value => { if (value !== (task.parent ?? '')) void push({ parent: value }) } }),
          parent === null ? null : h('div', { className: C1, 'data-parent-card': parent.id },
            h('span', { className: HINT }, 'Open parent:'), openCardButton(parent, 'parent', ` (${statusLabelOf(parent.status)})`)),
          children.length === 0 ? null : h('div', { className: C4, 'data-relations-children': '' },
            h('div', { className: LABEL }, `Child cards (${children.length})`),
            h('div', { className: 'flex flex-wrap items-center gap-2' }, children.map(item => openCardButton(item, item.id, ` (${statusLabelOf(item.status)})${item.status === 'done' ? ' ✓' : ''}`)))),
          h(DependsOnField, { tasks: tasksAll, selfId: task.id, parentId: String(task.parent ?? ''), value: Array.isArray(task.dependsOn) ? task.dependsOn : [], onChange: dependsOn => void push({ dependsOn }) }),
          h(LinksField, { tasks: tasksAll, linkKinds: state.linkKinds ?? [], selfId: task.id, value: linkRows, onChange: rows => void changeLinks(rows) }),
          incoming.length === 0 ? null : h('div', { className: C4, 'data-linked-from': String(incoming.length) },
            h('div', { className: LABEL }, 'Linked from'),
            incoming.map((entry, index) => h('div', { key: `${entry.from.id}:${entry.kind}:${index}`, className: C1 },
              h('span', { className: HINT }, entry.label), openCardButton(entry.from, 'from')))))))
  }

  const renderHumanGate = () => (task.status !== 'accept' ? null : h('div', {
    key: 'human-gate',
    'data-human-gate': '',
    style: pane === 'overview' || pane === 'delivery' ? undefined : { display: 'none' },
    className: 'flex min-w-0 flex-col gap-3 rounded-xl border-2 border-status-yellow-text bg-status-yellow-background p-4',
  },
    h('div', { className: C1 },
      h('div', { className: SECTION_TITLE }, 'Human Gate - verify on TEST'),
      h(ChipField, { variant: 'yellow' }, 'Waiting for Human')),
    h('div', { className: HINT }, 'Only a human can release this card. Check the TEST deployment, the pull request and the CI / E2E evidence below, then approve the release or reject it with feedback.'),
    kv('TEST URL', linkLine(testUrl)),
    kv('Pull request', hasPr ? linkLine(githubPr.url, `#${githubPr.number}${githubPr.title ? ` · ${githubPr.title}` : ''}`) : h('span', { className: HINT }, 'No pull request linked')),
    kv('Commit', shaCopy(gateSha)),
    kv('GitHub CI', ciChip(githubPr?.ci ?? (ciInfo === null ? null : { state: ciInfo.status === 'green' ? 'green' : ciInfo.status === 'red' ? 'red' : 'pending', url: ciInfo.url })), 'ci'),
    kv('Test-Env E2E', h('div', { className: C1 },
      h(ChipField, { variant: RESULT_VARIANT[e2eState] ?? 'neutral' }, e2eState === null ? 'No E2E result' : `E2E ${RESULT_LABEL[e2eState]}`),
      (ciInfo?.e2e_report_uri ?? '') === '' ? null : linkLine(ciInfo.e2e_report_uri, 'E2E report')), 'e2e'),
    h('div', { className: FIELD },
      h('div', { className: LABEL }, 'Approval note (optional)'),
      h(TextField, { value: gateForm.note, placeholder: 'e.g. Verified checkout flow on TEST', disabled: gateRun.busy, 'aria-label': 'Approval note', onChange: e => setGateForm({ ...gateForm, note: e.target.value }) })),
    h('div', { className: FIELD },
      h('div', { className: LABEL }, 'Merge commit SHA (optional)'),
      h(TextField, { value: gateForm.sha, placeholder: 'Merge commit on the protected branch, once you have merged', disabled: gateRun.busy, 'aria-label': 'Merge commit SHA', onChange: e => setGateForm({ ...gateForm, sha: e.target.value }) })),
    h('div', { className: ACTIONS },
      h(Button, { variant: 'primary', size: 'sm', disabled: gateRun.busy || busy, 'data-human-approve': '', onClick: () => void approveRelease() }, gateRun.busy ? 'Sending…' : 'Approve release')),
    h('div', { className: FIELD },
      h('div', { className: LABEL }, 'Feedback (required to reject)'),
      h(TextAreaField, { rows: 3, value: gateForm.feedback, placeholder: 'What is wrong on TEST / what has to change', disabled: gateRun.busy, 'aria-label': 'Rejection feedback', onChange: e => setGateForm({ ...gateForm, feedback: e.target.value }) })),
    h('div', { className: ACTIONS },
      h(Button, { variant: 'danger', size: 'sm', disabled: gateRun.busy || busy, 'data-danger': '1', 'data-human-reject': '', onClick: () => void rejectWithFeedback() }, 'Reject with feedback')),
    gateRun.error === '' ? null : h('div', { className: ERR_TEXT, role: 'alert', 'data-human-gate-error': '' }, gateRun.error),
    gateRun.line === '' ? null : h('div', { className: OK_TEXT }, gateRun.line),
    h('div', { className: HINT }, 'Merging to the protected branch and production release stay manual.'),
  ))

  const renderDeliverySections = () => {
    const criteria = Array.isArray(v8.acceptance_criteria) ? v8.acceptance_criteria : []
    const boundaries = v8.boundaries ?? {}
    const review = v8.review ?? null
    const dod = v8.dod_gate ?? {}
    const dodStatus = String(v8view.dod_status ?? dod.status ?? 'Not Checked')
    const lockNote = h('div', { className: HINT, 'data-v8-locked': '' }, 'Locked by the SHA-256 card lock: the brief can only be edited while the card is in Pending Clarification or Pending Design.')
    const lineField = (label, key, rows, placeholder) => h('div', { className: FIELD, key },
      h('div', { className: LABEL }, label),
      h(TextAreaField, { rows, value: v8Draft[key], placeholder, 'aria-label': label, onChange: e => editV8({ [key]: e.target.value }) }))
    /* Progressive disclosure: every Delivery section folds to a one-line summary; open state is remembered per section for the session (see disclosure.js). The Human Gate above is NOT folded. */
    const summaries = deliverySummary(task)
    const deliveryHead = (title, line, kind) => [
      h('span', { key: 'title', className: SECTION_TITLE }, title),
      h('span', { key: 'line', className: HINT + ' min-w-0 break-words', 'data-delivery-summary': kind }, line),
    ]
    return [
      h(Section, { key: 'dv-status', pane: 'delivery', current: pane, id: 'delivery-status' },
        h(Disclosure, { id: 'delivery-status', defaultOpen: deliveryDefaultOpen(task, 'status'), summary: deliveryHead('Delivery status', summaries.status, 'status') },
        h('div', { className: HINT }, 'Where this card is in the v8 pipeline'),
        h('div', { className: SECTION_BODY },
          kv('Stage / Status', h('div', { className: C1 },
            h(ChipField, { variant: 'blue', 'data-v8-stage': v8view.stage ?? '' }, v8view.stage || '—'),
            h(ChipField, { variant: STATUS_VARIANT[v8view.v8_status] ?? 'neutral', 'data-v8-status': v8view.v8_status ?? '' }, v8view.v8_status || '—'))),
          kv('Current job', jobId === '' ? h('span', { className: HINT }, '—') : h(ChipField, { variant: 'soft', 'data-v8-job': jobId }, jobId)),
          kv('Execution lane', lane === '' ? h('span', { className: HINT }, '—') : h(ChipField, { variant: lane === 'Slow Lane' ? 'purple' : 'cyan' }, lane)),
          kv('Run state', h(ChipField, { variant: v8.run_state === 'Failed' ? 'rose' : v8.run_state === 'Running' ? 'purple' : v8.run_state === 'Succeeded' ? 'lime' : 'neutral', 'data-v8-run': v8.run_state ?? 'Idle' }, v8.run_state || 'Idle')),
          kv('Retry budget', h('div', { className: C1 },
            h(ChipField, { variant: retryRed ? 'rose' : retryCount > 0 ? 'yellow' : 'neutral', 'data-v8-retry': retryCount },
              budgetSpent ? 'Retry budget spent' : `attempt ${Math.min(retryCount, 2)} of 2`),
            h('span', { className: retryRed ? ERR_TEXT : HINT }, '1st failure: fallback model + /revise; 2nd: Delivery Manager; then a human.'))),
          kv('Parent card', parentCard !== null && typeof onOpenTask === 'function'
            ? h('button', { type: 'button', className: LINK, onClick: () => onOpenTask(parentCard.id) }, `${parentCard.code || parentCard.id} · ${parentCard.title}`)
            : h('span', { className: HINT }, (v8.parent_card_id ?? '') === '' ? '—' : String(v8.parent_card_id))),
          kv('Head commit', shaCopy(v8.head_commit_sha)),
          kv('Evidence ref', (v8.evidence_ref ?? '') === '' ? h('span', { className: HINT }, '—') : (/^https?:/.test(v8.evidence_ref) ? linkLine(v8.evidence_ref) : h('code', { className: CODE_CHIP }, String(v8.evidence_ref)))),
          kv('Reviewed by', h('span', { className: 'text-body-2-regular text-text-primary' }, v8.reviewed_by || '—')),
          kv('Revision count', h('span', { className: 'text-body-2-regular text-text-primary tabular-nums' }, String(Number(v8.revision_count) || 0))),
          (v8.cancelled ?? null) === null ? null : kv('Cancelled', h('span', { className: ERR_TEXT }, `${v8.cancelled.by || 'someone'}: ${v8.cancelled.reason || 'no reason'} · ${fmtTime(v8.cancelled.at)}`)),
        ))),
      h(Section, { key: 'dv-brief', pane: 'delivery', current: pane, id: 'delivery-brief' },
        h(Disclosure, { id: 'delivery-brief', defaultOpen: deliveryDefaultOpen(task, 'brief'), summary: deliveryHead('Card brief', summaries.brief, 'brief') },
        h('div', { className: HINT }, v8Editable ? 'Editable until the card is locked' : 'Read-only'),
        h('div', { className: SECTION_BODY },
          v8Editable ? null : lockNote,
          v8Editable
            ? h('div', { className: C2 },
              lineField('Card goal', 'card_goal', 3, 'One sentence: what this card delivers'),
              lineField('Acceptance criteria (one per line)', 'acceptance', 5, 'Each line is one verifiable criterion'),
              h('div', { className: HINT }, 'Saving rewrites the criteria; existing pass/fail marks are reset by the control plane when the text changes.'),
              lineField('Always (one per line)', 'always', 3, 'Boundaries: always do'),
              lineField('Ask first (one per line)', 'ask', 3, 'Boundaries: ask a human first'),
              lineField('Never (one per line)', 'never', 3, 'Boundaries: never do'),
              h('div', { className: ROW },
                h('div', { className: FIELD, style: { flex: 1 } }, h('div', { className: LABEL }, 'Context index ref'),
                  h(TextField, { value: v8Draft.context_index_ref, placeholder: 'file.md#§anchor', 'aria-label': 'Context index ref', onChange: e => editV8({ context_index_ref: e.target.value }) })),
                h('div', { className: FIELD, style: { flex: 1 } }, h('div', { className: LABEL }, 'Context tags (comma separated)'),
                  h(TextField, { value: v8Draft.context_tags, placeholder: 'safety, payments', 'aria-label': 'Context tags', onChange: e => editV8({ context_tags: e.target.value }) }))),
              h('div', { className: ROW },
                h('div', { className: FIELD, style: { flex: 1 } }, h('div', { className: LABEL }, 'Execution lane'),
                  h(SelectField, { value: v8Draft.execution_lane, 'aria-label': 'Execution lane', onChange: e => editV8({ execution_lane: e.target.value }) },
                    h('option', { value: '' }, 'Auto'), h('option', { value: 'Fast Lane' }, 'Fast Lane'), h('option', { value: 'Slow Lane' }, 'Slow Lane'))),
                h('div', { className: FIELD, style: { flex: 1 } }, h('div', { className: LABEL }, 'Current job'),
                  h(SelectField, { value: v8Draft.current_job_id, 'aria-label': 'Current job', onChange: e => editV8({ current_job_id: e.target.value }) },
                    h('option', { value: '' }, 'Auto (by column)'),
                    v8Jobs.map(job => h('option', { key: job.id, value: job.id }, `${job.id}${job.name ? ` · ${job.name}` : ''}`)),
                    v8Draft.current_job_id !== '' && !v8Jobs.some(job => job.id === v8Draft.current_job_id) ? h('option', { value: v8Draft.current_job_id }, v8Draft.current_job_id) : null)),
                h('div', { className: FIELD, style: { flex: 1 } }, h('div', { className: LABEL }, 'Work type'),
                  h(SelectField, { value: v8Draft.work_type, 'aria-label': 'Work type', onChange: e => editV8({ work_type: e.target.value }) },
                    h('option', { value: '' }, 'Not set'), V8_WORK_TYPES.map(type => h('option', { key: type, value: type }, type))))),
              h('div', { className: ACTIONS },
                h(Button, { variant: 'primary', size: 'sm', disabled: busy || !v8Dirty, onClick: () => void saveV8Brief() }, 'Save brief'),
                v8Dirty ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => { setV8Draft(v8Source()); setV8Dirty(false) } }, 'Discard edits') : null))
            : null,
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Card goal'),
            (v8.card_goal ?? '') === '' ? h('div', { className: HINT }, 'No goal written yet') : h('div', { className: 'whitespace-pre-wrap break-words text-body-2-regular text-text-primary' }, v8.card_goal)),
          h('div', { className: FIELD, 'data-v8-acceptance': '' },
            h('div', { className: LABEL }, 'Acceptance criteria'),
            criteria.length === 0
              ? h('div', { className: HINT }, 'No acceptance criteria yet')
              : h('ol', { className: 'm-0 flex min-w-0 list-none flex-col p-0' }, criteria.map((item, index) => h('li', { key: item.id ?? index, className: LIST_LINE, 'data-ac-result': item.result ?? 'pending' },
                h('span', { className: 'w-6 shrink-0 text-caption-1-medium text-text-secondary tabular-nums' }, `${index + 1}.`),
                h('span', { className: GROW + ' break-words text-body-2-regular text-text-primary' }, item.text ?? String(item)),
                h(ChipField, { variant: RESULT_VARIANT[item.result] ?? 'yellow' }, RESULT_LABEL[item.result] ?? 'Pending'))))),
          h('div', { className: FIELD, 'data-v8-dod': '' },
            h('div', { className: LABEL }, 'DoD gate (separate from the acceptance criteria)'),
            h('div', { className: C1 },
              h(ChipField, { variant: dodStatus === 'Passed' ? 'lime' : dodStatus === 'Failed' ? 'rose' : 'neutral' }, `DoD: ${dodStatus}`),
              (dod.ref ?? '') === '' ? null : h('code', { className: CODE_CHIP }, String(dod.ref)))),
          h('div', { className: FIELD },
            h('div', { className: LABEL }, 'Boundaries'),
            h('div', { className: C2 },
              [['Always', boundaries.always], ['Ask first', boundaries.ask], ['Never', boundaries.never]].map(([label, items]) => h('div', { key: label, className: C4 },
                h('div', { className: 'text-caption-1-semibold text-text-secondary' }, label), listLines(String(items ?? '').split('\n').map(line => line.trim()).filter(Boolean)))))),
          h('div', { className: FIELD, 'data-v8-context': '' },
            h('div', { className: LABEL }, 'Context index ref · Progressive disclosure slice'),
            h('div', { className: C1 },
              (v8.context_index_ref ?? '') === '' ? h('span', { className: HINT }, 'No context index ref') : h('code', { className: CODE_CHIP }, String(v8.context_index_ref)),
              (v8.context_tags ?? []).map(tag => h(ChipField, { key: tag, variant: 'soft' }, tag))),
            h('div', { className: HINT }, 'Agents load only this slice of the context index, not the whole knowledge base.')),
        ))),
      h(Section, { key: 'dv-evidence', pane: 'delivery', current: pane, id: 'delivery-evidence' },
        h(Disclosure, { id: 'delivery-evidence', defaultOpen: deliveryDefaultOpen(task, 'evidence'), summary: deliveryHead('Review, CI and TEST', summaries.evidence, 'evidence') },
        h('div', { className: HINT }, 'Evidence collected by the control plane'),
        h('div', { className: SECTION_BODY },
          review === null
            ? kv('Last review verdict', h('span', { className: HINT }, 'No review yet'))
            : h('div', { className: PANEL, 'data-v8-review': review.verdict },
              h('div', { className: C1 },
                h(ChipField, { variant: review.verdict === 'PASS' ? 'lime' : 'rose' }, review.verdict === 'PASS' ? 'PASS' : 'REVISE'),
                review.voided === true ? h(ChipField, { variant: 'yellow', title: 'The head commit changed after this verdict: it no longer counts' }, 'Voided') : null,
                h('span', { className: HINT }, `${review.reviewer_agent || 'reviewer not recorded'} · commit`), shaCopy(review.head_commit_sha)),
              (review.fixes ?? []).length === 0 ? null : h('div', { className: C4, style: { marginTop: 8 } },
                h('div', { className: 'text-caption-1-semibold text-text-secondary' }, 'Fixes requested'),
                review.fixes.map((fix, index) => h('div', { key: index, className: HINT }, `· ${fix.loc ? fix.loc + ': ' : ''}${fix.msg ?? ''}`)))),
          kv('GitHub CI', ciChip(githubPr?.ci ?? (ciInfo === null ? null : { state: ciInfo.status === 'green' ? 'green' : ciInfo.status === 'red' ? 'red' : 'pending', url: ciInfo.url })), 'ci'),
          kv('Test-Env E2E', h('div', { className: C1 },
            h(ChipField, { variant: RESULT_VARIANT[e2eState] ?? 'neutral' }, e2eState === null ? 'No E2E result' : `E2E ${RESULT_LABEL[e2eState]}`),
            (ciInfo?.e2e_report_uri ?? '') === '' ? null : linkLine(ciInfo.e2e_report_uri, 'E2E report')), 'e2e'),
          kv('TEST deploy', h('div', { className: C1 },
            v8.deploy === null || v8.deploy === undefined ? h(ChipField, { variant: 'neutral' }, 'Not requested') : h(ChipField, { variant: v8.deploy.state === 'deployed' ? 'lime' : v8.deploy.state === 'failed' ? 'rose' : 'yellow', 'data-v8-deploy': v8.deploy.state }, `Deploy ${v8.deploy.state}`),
            linkLine(testUrl),
            v8.deploy?.error ? h('span', { className: ERR_TEXT }, String(v8.deploy.error)) : null)),
          (v8.approval ?? null) === null ? null : kv('Approval', h('span', { className: HINT }, `${v8.approval.reviewed_by || 'human'}${v8.approval.note ? ` · ${v8.approval.note}` : ''}${v8.approval.merge_commit_sha ? ` · merge ${String(v8.approval.merge_commit_sha).slice(0, 8)}` : ''} · ${fmtTime(v8.approval.at)}`)),
        ))),
    ]
  }

  const columnLabel = (state.statuses.find(item => item.id === task.status) ?? {}).label ?? task.status
  const assignee = task.dispatch?.expert ? ownerLabel(state.config ?? {}, { kind: 'expert', id: task.dispatch.expert }) : ''
  return h('div', {
    className: 'fixed inset-0 z-[60] flex justify-end bg-black/40',
    style: { top: 'max(env(titlebar-area-height, 0px), var(--ds-titlebar-floor, 0px))', WebkitAppRegion: 'no-drag' },
    'data-drawer-overlay': '',
    onClick: event => { if (event.target === event.currentTarget) onClose() },
  },
    h('div', {
      className: 'flex h-full max-h-full flex-col overflow-hidden border-l border-separator-border bg-background-primary-default text-text-primary shadow-2xl',
      style: { width: 'min(980px, 94vw)' },
      ref: drawerRef,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': `Card details: ${task.title || task.id}`,
      tabIndex: -1,
      'data-drawer': '',
    },
      h('div', { className: 'flex shrink-0 flex-wrap items-start gap-2 border-b border-separator-border px-5 pt-4 pb-3' },
        h('div', { className: GROW },
          h('div', { className: 'text-title-1-semibold break-words text-text-primary' }, task.title),
          h('div', { className: 'mt-1 ' + HINT }, `${task.id} · ${columnLabel}${assignee === '' ? '' : ` · ${assignee}`} · updated ${fmtTime(task.updatedAt)}`),
        ),
        h(Button, { variant: 'ghost', size: 'sm', className: 'max-sm:order-3 max-sm:min-h-11 max-sm:basis-full', disabled: busy, title: 'Needs a final draft + approved review before development', onClick: () => setPane('design') }, 'Design: ' + (DESIGN_LABEL[task.design?.status] ?? 'Not registered') + (designDrafts.length > 0 ? ` (${designDrafts.length} draft(s))` : '')),
        h(Button, { variant: 'secondary', size: 'sm', className: 'max-sm:min-h-11', onClick: onClose }, 'Close'),
        (Number(task.agentFailures) || 0) > 0
          ? tipOf(
            task.retryAt > 0 ? `Next automatic retry: ${fmtTime(task.retryAt)}` : 'Failure attempts used up; reset to dispatch again',
            h(Button, {
              variant: 'secondary',
              size: 'sm',
              disabled: busy,
              'data-agent-failed': '1',
              onClick: () => void retryAgent(),
            }, `AI failed ${Number(task.agentFailures) || 0} time(s) · Re-dispatch`),
          )
          : null,
      ),
      (kit('TabsBar') !== null
        ? h(kit('TabsBar'), {
            items: tabs.map(tab => ({ id: tab.id, label: tab.label, count: tab.count })),
            value: pane,
            onChange: next => setPane(next),
            className: 'shrink-0 overflow-x-auto overflow-y-hidden [scrollbar-width:thin] max-sm:[&_[role=tab]]:min-h-11',
          })
        : h('div', { className: 'flex shrink-0 flex-wrap items-center gap-1 border-b border-separator-border px-5 pt-3', 'data-drawer-tabs': '' },
          tabs.map(tab => h('button', {
            key: tab.id,
            'data-on': pane === tab.id ? '1' : '0',
            'data-drawer-tab': tab.id,
            className: 'flex items-center gap-1 rounded-t-lg border-x border-t px-3 py-2 text-body-2-medium '
              + (pane === tab.id
                ? 'border-separator-border bg-background-primary-default font-semibold text-text-primary'
                : 'border-transparent text-text-secondary hover:bg-background-secondary-hover'),
            onClick: () => setPane(tab.id),
          }, tab.label, tab.count === '' || tab.count === undefined || tab.count === null
            ? null
            : h('span', { className: 'rounded-sm bg-background-secondary-default px-1 text-caption-1-medium tabular-nums' }, String(tab.count)))),
        )),
      h('div', { className: 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-4 pb-6', ref: bodyRef, 'data-pane': pane },
      h('div', { className: 'flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary', 'data-drawer-meta': '' },
        h(ChipField, { variant: 'gray' }, task.id),
        task.type === 'bug'
          ? h(ChipField, { variant: 'rose', 'data-sev': task.severity ?? 'p2' }, `BUG ${String(task.severity || 'p2').toUpperCase()}`)
          : h(ChipField, { variant: 'gray' }, TYPE_LABEL[task.type] ?? task.type),
        h(ChipField, { variant: 'gray' }, `Current column: ${state.statuses.find(c => c.id === task.status)?.label ?? task.status}`),
        h(ChipField, {
          variant: 'gray',
          'data-role': (task.dispatch?.state === 'running' && task.dispatch?.expert) ? undefined : task.role,
          'data-open': (cardOwner(task, state.config ?? {}).label === 'Unassigned' || cardOwner(task, state.config ?? {}).label === '未指派') ? '1' : '0',
          title: cardOwner(task, state.config ?? {}).note,
        }, `${hmDetail ? 'Column owner' : 'Owner'}: ${cardOwner(task, state.config ?? {}).label}`),
        task.type === 'bug'
          ? h(SelectField, {
            style: { height: 20, fontSize: 11, padding: '0 4px' }, value: task.severity || 'p2',
            title: 'Severity', onChange: event => void push({ severity: event.target.value }),
          }, ['p0', 'p1', 'p2', 'p3'].map(value => h('option', { key: value, value }, SEVERITY_LABEL[value])))
          : null,
        h(ChipField, { variant: 'gray' }, PRIORITY_LABEL[task.priority] ?? task.priority),
        h(ChipField, { variant: 'gray', 'data-drawer-domain': task.domain ?? '', title: 'The business domain decides which same-domain expert the card is dispatched to; change it under Type, domain and relations below' },
          task.domain ? `Domain: ${task.domain}` : 'Domain: not set'),
        h('span', {}, `Created ${fmtTime(task.createdAt)}`),
        h('span', {}, `Updated ${fmtTime(task.updatedAt)}`),
      ),
      h('div', { className: 'flex min-w-0 flex-col gap-4' },
        h('div', { className: 'flex min-w-0 flex-col gap-4' },
      renderHumanGate(),
      ...renderDeliverySections(),
      h(Section, { pane: 'overview', current: pane, id: 'advance' },
        h(SectionHead, null, 'Advance to', h('span', { className: HINT }, 'One click moves the card and triggers the AI of the target column')),
        h('div', { className: ACTIONS }, (() => {
          const order = state.statuses
          const currentIndex = order.findIndex(item => item.id === task.status)
          const forward = order[currentIndex + 1] ?? null
          const rest = order.filter(item => item.id !== task.status && (forward === null || item.id !== forward.id))
          const later = rest.filter(item => order.findIndex(o => o.id === item.id) > currentIndex)
          const earlier = rest.filter(item => order.findIndex(o => o.id === item.id) < currentIndex)
          return [
            forward === null
              ? null
              : h(Button, {
                key: 'next', variant: 'primary', size: 'sm', disabled: busy,
                title: 'Advance to the next column; the AI of the next column takes over',
                onClick: () => void advanceTo(forward.id, forward.role),
              }, `Advance to "${forward.label}"`),
            rest.length === 0 ? null : h(SelectField, {
              key: 'other', value: '', disabled: busy,
              onChange: event => {
                const id = event.target.value
                if (id === '') return
                const target = order.find(item => item.id === id)
                if (target !== undefined) void advanceTo(target.id, target.role)
              },
            },
              h('option', { value: '' }, `Other statuses (${rest.length})`),
              ...later.map(item => h('option', { key: item.id, value: item.id }, `→ ${item.label}`)),
              ...earlier.map(item => h('option', { key: item.id, value: item.id }, `← ${item.label} (send back; the AI reruns)`)),
            ),
          ].filter(Boolean)
        })()),
      ),
      h(Section, { pane: 'overview', current: pane, id: 'collab' },
        h(SectionHead, null, 'Collaboration chain',
          h('span', { className: HINT }, 'Four roles in relay: Product digs out requirements and acceptance → Architect produces the design → Developer implements and self-tests → QA verifies by three tiers; any missing leg is visible at a glance')),
        h('div', { className: SECTION_BODY, 'data-role-chain': '' },
          (() => {
            const parent = (state.tasks ?? []).find(item => item.id === task.parent) ?? null
            const row = productChainRow({ task, requirement: collabRequirement, parent })
            return roleRow('product', 'Product', row.tone, row.chip, row.detail)
          })(),
          (() => {
            if (collabDesign === null) return roleRow('architect', 'Architect', 'missing', 'Design not registered', 'Ask the architect for a design (multiple drafts + final pick + review)')
            const label = { pending: 'Pending review', approved: 'Review approved', changes_requested: 'Changes requested' }[String(collabDesign.status ?? '')] ?? 'Not registered'
            const detail = `${label} · ${collabDrafts.length} draft(s)`
            if (collabDesign.status === 'approved' && collabChosen !== null) return roleRow('architect', 'Architect', 'ok', 'Design finalized', `${detail} · final "${collabChosen.name}"`)
            return roleRow('architect', 'Architect', 'warn', collabChosen === null ? 'Design not finalized' : 'Design pending review', detail)
          })(),
          (() => {
            if (collabCoding === null) return roleRow('dev', 'Developer', 'missing', 'No run record', 'The developer has not registered studio_task_coding yet')
            const bits = [
              collabCoding.branch ? `Branch ${collabCoding.branch}` : '',
              `${(collabCoding.commits ?? []).length} commit(s)`,
              `${(collabCoding.files ?? []).length} file(s)`,
              `Unit tests ${collabCoding.unitTests?.passed ?? 0}/${collabCoding.unitTests?.total ?? 0}`,
              collabQuality === null ? 'Project check not run' : `Project check ${collabQuality.ok === true ? 'passed' : 'failed'}`,
            ].filter(Boolean).join(' · ')
            const review = String(collabCoding.review?.status ?? '')
            /* 评审意见以前只在「执行记录」页签里，概览这里只写「实现已评审」四个字；
               把评审人与意见摘要带出来，人不必再翻页签才知道架构师说了什么。 */
            const reviewBy = String(collabCoding.review?.by ?? '').trim()
            const reviewNote = String(collabCoding.review?.note ?? '').trim()
            const reviewDetail = `${reviewBy === '' ? '' : ` · reviewer ${reviewBy}`}${reviewNote === '' ? '' : ` · review comment: ${reviewNote.slice(0, 80)}${reviewNote.length > 80 ? '…' : ''}`}`
            if (review === 'approved') return roleRow('dev', 'Developer', 'ok', 'Implementation reviewed', `${bits}${reviewDetail}`)
            if (review === 'changes_requested') return roleRow('dev', 'Developer', 'bad', 'Review: changes needed', `${bits}${reviewDetail}`)
            return roleRow('dev', 'Developer', 'warn', 'Implementation pending review', bits)
          })(),
          (() => {
            if (parts === null) return roleRow('qa', 'QA', 'missing', 'Loading', '')
            if (collabPlanRows.length === 0) return roleRow('qa', 'QA', 'missing', 'No test cases', 'QA has not registered test cases yet')
            const detail = collabPlanRows.map(row => `${CASE_TIER_LABEL[row.tier] ?? row.tier} ${row.pass}/${row.total}${row.applicable === false ? ' (n/a)' : ''}`).join(' · ')
            if (collabGaps.length > 0) return roleRow('qa', 'QA', 'warn', `Missing ${collabGaps.join('/')}`, detail)
            return roleRow('qa', 'QA', 'ok', 'All three tiers covered', detail)
          })(),
        ),
      ),
      h(Section, { pane: 'overview', current: pane, id: 'gate' },
        h(SectionHead, null, 'Exit gate check',
          h('span', { className: HINT }, 'Required before "Done": checklist fully ticked, test cases all passing, not blocked, child cards closed, project check passed. When everything is green the card moves to "Done" automatically; you can also advance it manually')),
        h('div', { className: SECTION_BODY },
          gate === null
            ? h('div', { className: ROW, style: { gap: 8, alignItems: 'center' } },
                h(Button, { variant: 'secondary', size: 'sm', onClick: () => void checkGate() }, 'Check now'),
                h('span', { className: HINT }, 'Click to see what this card still needs before it can close'))
            : h('div', {
                className: EMPTY_BOX + (gate.ready ? ' border-separator-border-strong' : ' border-border-error-default'),
                'data-ready': gate.ready ? '1' : '0',
                'data-drawer-gate': '',
              },
                h('div', { className: 'flex min-w-0 flex-wrap items-center justify-between gap-2 text-body-2-semibold text-text-primary' },
                  h('b', null, gate.ready ? 'Ready for "Done"' : `${gate.blockers.length} item(s) remaining`),
                  h(Button, { variant: 'ghost', size: 'sm', onClick: () => void checkGate() }, 'Check again')),
                (gate.blockers ?? []).map(line => h('div', { key: line, className: C3, 'data-kind': 'block' }, `${line}`)),
                (gate.warnings ?? []).map(line => h('div', { key: line, className: 'text-caption-1-regular text-text-secondary', 'data-kind': 'warn' }, `${line}`)),
                (gate.blockers ?? []).length === 0 && (gate.warnings ?? []).length === 0
                  ? h('div', { className: HINT }, 'Nothing outstanding.') : null),
          /* 卡级不再要求人签字（2026-12-02）：准出全绿由派单 tick 自动收口。
             这里只展示「自动验收」记录（凭什么算完成），旧的 AI/人工签字留在历史里。 */
          String(task.signoff?.actorKind ?? '') === 'system'
            ? h('div', { className: 'flex min-w-0 flex-col gap-1 rounded-xl bg-background-secondary-default p-3 text-caption-1-regular text-text-primary', 'data-drawer-signoff': '', 'data-signoff-actor': 'system' },
                h('span', { className: 'min-w-0 break-words' }, `Auto-acceptance · ${fmtTime(task.signoff.at)}: ${task.signoff.note || 'Exit gate all green'}`))
            : null,
          childCards.length === 0
            ? null
            : h('div', { className: 'flex min-w-0 flex-col gap-2 rounded-xl bg-background-secondary-default p-3', 'data-child-cards': '' },
                h('div', { className: HINT }, `${childCards.length} child card(s): the parent card cannot close until they are done`),
                h('div', { className: 'flex flex-wrap items-center gap-2' },
                  childCards.map(item => h(Button, {
                    key: item.id,
                    variant: 'secondary',
                    size: 'sm',
                    disabled: typeof onOpenTask !== 'function',
                    onClick: () => { if (typeof onOpenTask === 'function') onOpenTask(item.id) },
                  }, `Open ${item.code || item.id} (${statusLabelOf(item.status)})${item.status === 'done' ? ' ✓' : ''}`)))),
        ),
      ),
      /* 重复缺陷：以前卡面只显示一个「重复」徽标，人想标重复只能去调工具。
         同一件事被自动开了两张缺陷时，在这里指认主缺陷（另一张会被关掉并互相留评论）。 */
      task.type === 'bug'
        ? h(Section, { pane: 'overview', current: pane, id: 'duplicate' },
          h(SectionHead, null, 'Duplicate bug',
            h('span', { className: HINT }, 'If this is the same issue as another bug, mark it here: the card marked as duplicate is closed')),
          h('div', { className: SECTION_BODY },
            task.duplicateOf
              ? h('div', { className: ACTIONS },
                h('span', { className: HINT, 'data-duplicate-of': task.duplicateOf }, `Duplicate of ${(state.tasks ?? []).find(item => item.id === task.duplicateOf)?.code || task.duplicateOf}`),
                h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void markDuplicate('') }, 'Remove duplicate mark'))
              : h('div', { className: ACTIONS },
                h(Button, {
                  variant: 'ghost', size: 'sm', disabled: busy, 'data-mark-duplicate': '',
                  onClick: () => void markDuplicate(),
                }, 'Mark as duplicate…'),
                h('span', { className: HINT }, 'You will be asked for the number or id of the primary bug; the primary bug stays and this card is marked as a duplicate and closed'))),
        )
        : null,
      h(Section, { pane: 'overview', current: pane, id: 'blocked' },
        h(SectionHead, null, 'Blocked',
          h('span', { className: HINT }, 'Mark a stuck card: it stays in this column and is not auto-dispatched onward; a person decides how to continue')),
        blocked === null
          ? h('div', { className: SECTION_BODY },
            h('div', { className: HINT }, 'Missing information, missing permissions, waiting on an external dependency, tests that cannot pass -- all can be marked blocked; do not fake it.'),
            h('div', { className: ACTIONS },
              h(Button, { variant: 'ghost', size: 'sm', 'data-warn': '1', disabled: busy, onClick: () => void markBlocked() }, 'Mark blocked'),
            ),
          )
          : h('div', { className: SECTION_BODY },
            h('div', { className: 'flex min-w-0 flex-col gap-1 rounded-xl border border-border-error-default bg-background-secondary-default p-3', 'data-drawer-blocked': '' },
              h('div', { className: 'text-body-2-semibold text-text-error-primary' }, `${blocked.reason || 'No reason given'}`),
              h('div', { className: HINT }, `${blocked.by || 'User'} · ${fmtTime(blocked.at)} · stopped at "${state.statuses.find(c => c.id === task.status)?.label ?? task.status}"`),
            ),
            h('div', { className: HINT }, 'How to continue:'),
            h('div', { className: ACTIONS },
              h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void resolveBlocked('resume') }, 'Continue, hand to column owner'),
              h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void resolveBlocked('advance') }, 'Advance to next column'),
              h(SelectField, {
                style: { width: 190 }, value: picked, disabled: busy,
                onChange: e => setPicked(e.target.value),
              },
                h('option', { value: '' }, 'Pick an expert…'),
                (state.config?.experts ?? []).filter(expert => expert.enabled !== false).map(expert =>
                  h('option', { key: expert.id, value: expert.id }, expert.name)),
              ),
              h(Button, { variant: 'secondary', size: 'sm', disabled: busy || picked === '', onClick: () => void resolveBlocked('assign', picked) }, 'Reassign'),
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void resolveBlocked('clear') }, 'Unblock only, do not dispatch'),
            ),
          ),
      ),
      h(Section, { pane: 'overview', current: pane, id: 'agent' },
        h(SectionHead, null, 'AI handling', h('span', { className: HINT }, 'Uses the column owner by default; you can temporarily switch to someone else')),
        h('div', { className: SECTION_BODY },
          h('div', { className: HINT },
            task.dispatch?.state === 'running'
              ? `${ownerLabel(state.config ?? {}, { kind: 'expert', id: task.dispatch.expert ?? task.dispatch.role }) || 'AI'} working · started ${fmtTime(task.dispatch.at)}`
              : task.dispatch?.state === 'failed'
                ? `Last dispatch failed: ${task.dispatch.error ?? 'unknown reason'}`
                : task.dispatch?.state === 'stopped'
                  ? `Last dispatch was stopped (${fmtTime(task.dispatch.at)} · ${String(task.dispatch.by ?? 'stopper not recorded')}; it will not resume by itself after a restart, click "Run now" to continue)`
                  : task.dispatch?.state === 'done'
                    ? (task.dispatch.advanced === true
                        ? `Last round finished and advanced to the next column · ${ownerLabel(state.config ?? {}, { kind: 'expert', id: task.dispatch.expert ?? '' }) || 'AI'}`
                        : `Last round finished without changing column (attempt ${Number(task.dispatch.attempts) || 1}): after a cooldown the platform dispatches again automatically; once attempts run out the card is blocked awaiting instructions`)
                    : 'This card has not been dispatched to an AI yet'),
          policy === null ? null : (() => {
            const cfg = policy.configured ?? {}
            const expertId = (picked.startsWith('expert:') ? picked.slice('expert:'.length) : picked) || task.dispatch?.expert || task.expert || ''
            const expert = (state.config?.experts ?? []).find(item => item.id === expertId)
            /* 与 src/host/escalation.js 的 effectiveSandbox 同一口径：
               提权审批=自动批准 → 会话直接以完全权限（danger-full-access）运行；
               自动拒绝才把沙箱当边界用；专家的只读设置永远优先。 */
            const wanted = String(expert?.sandbox ?? '').trim() || String(cfg.sandbox ?? '').trim() || 'workspace-write'
            const configuredSandbox = ['read-only', 'danger-full-access', 'workspace-write'].includes(wanted) ? wanted : 'workspace-write'
            const allow = String(cfg.escalation ?? 'deny') === 'allow'
            const sandbox = configuredSandbox === 'read-only' ? 'read-only' : (allow ? 'danger-full-access' : configuredSandbox)
            const forced = String(cfg.isolation ?? '') === 'worktree' && sandbox !== 'danger-full-access'
            const label = value => value === 'read-only' ? 'read-only' : value === 'danger-full-access' ? 'no sandbox' : 'workspace-write'
            const live = (policy.live ?? []).find(item => item.taskId === task.id)
            return h('div', { className: C4 },
              h('div', { className: HINT, 'data-dispatch-policy': '' },
                `This dispatch: sandbox ${label(forced ? 'danger-full-access' : sandbox)}${configuredSandbox === 'read-only' ? ' (expert set to read-only)' : forced ? ' (auto-elevated by worktree isolation)' : allow ? ' (auto-approve = full access)' : ''} · escalation approval ${allow ? 'auto-approve (runs with full access directly)' : 'auto-deny (only does what fits in the sandbox)'}${live?.preset ? ` · this session actually ${label(String(live.preset))}` : ''}`),
              h('div', { className: HINT }, 'Only applies to sessions dispatched by Studio; sessions you open manually in the sidebar still follow the DSH permission level.'))
          })(),
          h('div', { className: FIELD, style: { marginTop: 4 } },
            h('div', { className: LABEL }, 'Dispatch to'),
            h(SelectField, {
              value: picked, disabled: busy,
              onChange: e => setPicked(e.target.value),
            },
              h('option', { value: '' }, 'Use the column owner'),
              (state.config?.experts ?? []).filter(expert => expert.enabled !== false).map(expert =>
                h('option', { key: expert.id, value: `expert:${expert.id}` }, expert.name)),
              (state.config?.teams ?? []).filter(team => team.enabled !== false).map(team =>
                h('option', { key: team.id, value: `team:${team.id}` }, `👥 ${team.name} (team lead takes it)`)),
            ),
          ),
          h('div', { className: FIELD, style: { marginTop: 4 } },
            h('div', { className: LABEL }, 'Opening message (optional)'),
            h(TextField, {
              value: dispatchNote, disabled: busy,
              placeholder: 'What to do first this time / which files not to touch',
              onChange: e => setDispatchNote(e.target.value),
            }),
          ),
          h('div', { className: ACTIONS, style: { marginTop: 8 } },
            h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void runAgent() }, 'Run now'),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy || task.dispatch?.state !== 'running', onClick: () => void stopAgent() }, 'Stop'),
          ),
        ),
      ),
      h(Section, { pane: 'content', current: pane, id: 'content' },
        h(SectionHead, null, 'Content'),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, 'Title'),
        h(TextField, { value: draft.title, onChange: e => setDraft({ ...draft, title: e.target.value }) }),
      ),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, 'Requirement / background / acceptance criteria'),
        String(draft.requirement ?? '').trim() === ''
          ? null
          : h('div', { className: 'md-content min-h-[84px] overflow-auto rounded-xl border border-separator-border bg-background-primary-default px-3 py-2', 'data-task-md': '1', style: { maxHeight: 220 } }, renderMarkdown(draft.requirement)),
        h(MdField, {
          rows: String(draft.requirement ?? '').trim() === '' ? 4 : 8,
          value: draft.requirement,
          placeholder: 'What this card should solve, the background, and what counts as done -- best written clearly before the AI takes over.',
          onChange: e => setDraft({ ...draft, requirement: e.target.value }),
        }),
        String(draft.requirement ?? '').trim() === ''
          ? h('div', { className: HINT }, 'This card has no requirement description yet: the expert can only guess from the title. After filling it in, click "Save changes" below.')
          : null,
      ),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, 'Feature point'),
        (() => {
          const req = (state.requirements ?? []).find(item => item.id === task.requirementId)
          if (req === undefined) return h('div', { className: HINT }, 'This card is not linked to a requirement yet: link it under "Plan" first, then you can pick a feature point.')
          const points = req.points ?? []
          if (points.length === 0) return h('div', { className: HINT }, `Requirement ${req.code || req.id} has no feature points yet; add some under "Feature points & traceability matrix" on the Requirements page.`)
          return h(SelectField, {
            value: draft.pointId ?? '',
            onChange: event => setDraft({ ...draft, pointId: event.target.value }),
          },
            h('option', { value: '' }, 'Not tied to a specific feature point'),
            points.map(point => h('option', { key: point.id, value: point.id }, `${point.id} ${point.title}`)),
          )
        })(),
      ),
      h('div', { className: FIELD },
        h('div', { className: LABEL }, 'GitHub issue'),
        h(TextField, { placeholder: 'Issue URL or #number (label only)', value: draft.gitlabIssue, onChange: e => setDraft({ ...draft, gitlabIssue: e.target.value }) }),
      ),
      (task.gitlabMR?.iid ?? 0) > 0 || (task.gitlabMR?.url ?? '') !== ''
        ? h('div', { className: FIELD, 'data-drawer-mr': '' },
          h('div', { className: LABEL }, 'Legacy MR'),
          h('div', { className: HINT }, `!${task.gitlabMR.iid ?? '?'}${task.gitlabMR.state ? ` · ${task.gitlabMR.state}` : ''}${task.gitlabMR.title ? ` · ${task.gitlabMR.title}` : ''}${task.gitlabMR.url ? ` · ${task.gitlabMR.url}` : ''} (read-only; pull requests are now tracked under "GitHub pull request" on the Run records tab)`))
        : null,
      h('div', { className: ROW },
        h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void push(draft) }, 'Save changes'),
        h(Button, { variant: 'danger', size: 'sm', disabled: busy, 'data-danger': '1', onClick: remove }, 'Cancel card'),
      ),
      ),
      h(Section, { pane: 'plan', current: pane, id: 'plan' },
        h(SectionHead, null, 'Plan',
          h('span', { className: HINT }, 'Which project / iteration this card belongs to, who raised it and when it is needed')),
        h('div', { className: SECTION_BODY },
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Business project'),
              h(SelectField, {
                value: plan.project,
                onChange: event => setPlan({ ...plan, project: event.target.value, iteration: '', service: '' }),
              },
                h('option', { value: '' }, 'Not in any project'),
                (state.config?.projects ?? []).map(item => h('option', { key: item.id, value: item.id }, `${item.key ? `${item.key} · ` : ''}${item.name}`)),
              ),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Iteration'),
              h(SelectField, {
                value: plan.iteration,
                onChange: event => setPlan({ ...plan, iteration: event.target.value }),
              },
                h('option', { value: '' }, 'No iteration'),
                ((state.config?.projects ?? []).find(item => item.id === plan.project)?.iterations ?? [])
                  .map(item => h('option', { key: item.id, value: item.id }, item.name)),
              ),
            ),
          ),
          ((state.config?.projects ?? []).find(item => item.id === plan.project)?.services ?? []).length === 0
            ? null
            : h('div', { className: FIELD },
              h('div', { className: LABEL }, 'Service (decides which git path the worktree is cut from)'),
              h(SelectField, {
                value: plan.service ?? '',
                onChange: event => setPlan({ ...plan, service: event.target.value }),
              },
                h('option', { value: '' }, 'Use the project default directory'),
                ((state.config?.projects ?? []).find(item => item.id === plan.project)?.services ?? [])
                  .map(item => h('option', { key: item.id, value: item.id }, `${item.name}${item.repoPath ? ` · ${item.repoPath}` : ''}`)),
              ),
              h('div', { className: HINT }, 'When a project has several services (one git path each), this decides which service this card changes.'),
            ),
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Type'),
              h(SelectField, {
                'aria-label': 'Type',
                value: plan.type,
                onChange: event => setPlan({ ...plan, type: event.target.value }),
              }, Object.keys(TYPE_LABEL).map(value => h('option', { key: value, value }, TYPE_LABEL[value]))),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Priority'),
              h(SelectField, {
                'aria-label': 'Priority',
                value: plan.priority,
                onChange: event => setPlan({ ...plan, priority: event.target.value }),
              }, Object.keys(PRIORITY_LABEL).map(value => h('option', { key: value, value }, PRIORITY_LABEL[value]))),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Parent task (bugs attach to the source card)'),
              h(SelectField, {
                'aria-label': 'Parent task',
                value: plan.parent ?? '',
                onChange: event => setPlan({ ...plan, parent: event.target.value }),
              },
                h('option', { value: '' }, 'No parent task'),
                (state.tasks ?? [])
                  .filter(item => item.id !== task.id && (plan.parent === item.id || !String(item.parent ?? '')))
                  .slice(0, 200)
                  .map(item => h('option', { key: item.id, value: item.id }, `${item.code || item.id} · ${String(item.title ?? '').slice(0, 30)}`)),
              ),
            ),
          ),
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 2 } },
              h('div', { className: LABEL }, 'Business owner'),
              h(TextField, {
                value: plan.owner, placeholder: 'Who raised the requirement, e.g. Jane Smith',
                onChange: event => setPlan({ ...plan, owner: event.target.value }),
              }),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Target date'),
              /* 以前是自由文本：随便打「下周」会被 fromDateInput 静默算成 0（等于没填）。
                 现在当场校验——打得不对就红字提示，不再悄悄丢掉。 */
              h(TextField, {
                value: plan.due,
                placeholder: 'YYYY-MM-DD, leave empty for none',
                'aria-label': 'Target date',
                'aria-invalid': plan.due.trim() !== '' && fromDateInput(plan.due) === 0 ? 'true' : undefined,
                onChange: event => setPlan({ ...plan, due: event.target.value }),
              }),
              plan.due.trim() !== '' && fromDateInput(plan.due) === 0
                ? h('div', { className: C3, role: 'status', 'data-due-invalid': '' }, 'Date not recognized; use YYYY-MM-DD (e.g. 2026-12-01)')
                : null,
            ),
          ),
          h('div', { className: ROW },
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Release'),
              h(SelectField, {
                value: plan.releaseId,
                onChange: event => setPlan({ ...plan, releaseId: event.target.value }),
              },
                h('option', { value: '' }, 'No release'),
                (state.releases ?? []).map(item => h('option', { key: item.id, value: item.id }, `${item.version || item.id} ${item.name}`.trim())),
              ),
            ),
            h('div', { className: FIELD, style: { flex: 1 } },
              h('div', { className: LABEL }, 'Number'),
              h('div', { className: HINT }, task.code === '' ? '— (no requirement)' : task.code),
            ),
          ),
          h('div', { className: ACTIONS },
            h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void savePlan() }, 'Save plan'),
            task.dueAt > 0 && task.dueAt < Date.now() && task.status !== 'done'
              ? h('span', { className: ERR_TEXT }, 'Overdue')
              : null,
          ),
        ),
      ),
      h(Section, { pane: 'plan', current: pane, id: 'worktree' },
        h(SectionHead, null, 'Code isolation (git worktree)',
          h('span', { className: HINT }, worktree === null ? 'This card has no dedicated working directory yet' : 'This card\'s own branch and directory')),
        h('div', { className: SECTION_BODY },
          worktree === null
            ? h('div', { className: FIELD },
              h('div', { className: HINT }, 'Once "Code isolation = worktree" is on and the project has a local code directory configured, dispatch automatically cuts a task/<number> branch; you can also create one manually first.'),
              h('div', { className: ACTIONS },
                h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void worktreeAction('create') }, 'Create worktree'),
              ),
            )
            : h('div', { className: FIELD },
              h('div', { className: PANEL_LINE }, `${worktree.branch} · base ${worktree.base}`),
              h('div', { className: PANEL_LINE }, worktree.path),
              h('div', { className: HINT }, `Repository ${worktree.repo}${worktreeMsg ? ` · ${worktreeMsg}` : ''}`),
              h('div', { className: ACTIONS },
                h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void worktreeAction('list') }, 'List git worktrees'),
                h(Button, { variant: 'danger', size: 'sm', disabled: busy, 'data-danger': '1', onClick: () => void worktreeAction('remove') }, 'Reclaim worktree'),
              ),
            ),
          worktreeMsg && worktree === null ? h('div', { className: HINT }, worktreeMsg) : null,
        ),
      ),
      h(Section, { pane: 'handoff', current: pane, id: 'handoff', 'data-handoff': '' },
        h(SectionHead, null, 'Handoff',
          h('span', { className: HINT }, 'Before handing to the next leg, write down: decision / assumptions / open questions / risks / impact scope')),
        h('div', { className: SECTION_BODY },
          HANDOFF_FORM.map(([key, label, hint]) => h('div', { className: FIELD, key, 'data-handoff-field': key },
            h('div', { className: LABEL }, label),
            h(TextAreaField, {
              rows: 3, value: handoff[key],
              placeholder: hint,
              onChange: event => setHandoff({ ...handoff, [key]: event.target.value }),
            }),
          )),
          h('div', { className: HINT }, 'The dispatch prompt reads this handoff first, then the latest comments. Saving with all fields empty deletes the handoff.'),
          h('div', { className: ACTIONS },
            h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveHandoff() }, 'Save handoff'),
            task.handoff !== null && task.handoff !== undefined
              ? h('span', { className: HINT }, `Last updated ${fmtTime(task.handoff.at)}${task.handoff.by ? ` · ${task.handoff.by}` : ''}`)
              : h('span', { className: HINT }, 'No handoff written yet'),
          ),
        ),
      ),
      h(Section, { pane: 'design', current: pane, id: 'design' },
        h(SectionHead, null, 'Design drafts and final pick',
          h('span', { className: HINT }, `${DESIGN_LABEL[task.design?.status] ?? 'Not registered'}${chosenDraft === null ? '' : ` · final "${chosenDraft.name}"`}`)),
        h('div', { className: SECTION_BODY },
          designDrafts.length === 0
            ? h(EmptyState, { title: 'No design drafts yet: add two or more so they can be compared' })
            : h('div', { className: C2 }, designDrafts.map(item => h('div', {
              key: item.id,
              'data-drawer-draft': item.id,
              className: 'flex min-w-0 items-start justify-between gap-4 rounded-xl border border-separator-border p-3'
                + (item.id === task.design?.chosenId ? ' border-separator-border-strong bg-background-secondary-default' : ''),
            },
              h('div', { className: GROW + ' flex flex-col gap-1' },
                h('div', null,
                  h(ChipField, { variant: 'gray', 'data-on': item.id === task.design?.chosenId ? '1' : '0' }, item.id === task.design?.chosenId ? 'Final' : 'Candidate'),
                  h('span', { style: { marginLeft: 8 } }, item.name),
                ),
                item.link === '' ? null : h('a', { className: ART_REF, href: item.link, target: '_blank', rel: 'noreferrer' }, item.link),
                item.note === '' ? null : h('div', { className: HINT }, item.note),
              ),
              h('div', { className: ACTIONS },
                item.id === task.design?.chosenId
                  ? null
                  : h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void designAction('choose', item.id) }, 'Pick as final'),
                h(Button, { variant: 'danger', size: 'sm', disabled: busy, 'data-danger': '1', onClick: () => void designAction('remove', item.id) }, 'Delete'),
              ),
            ))),
          /* 评审意见就地可写：「要求修改」会把这里的内容一起提交（空的会被拦下）。 */
          h('div', { className: FIELD, style: { marginTop: 8 } },
            h('div', { className: LABEL }, 'Review comment (required when rejecting; @expert-name wakes that expert)'),
            h(TextAreaField, {
              rows: 2,
              'aria-label': 'Design review comment',
              'data-design-note': '',
              value: designNote,
              placeholder: 'e.g. Card density is too high; change to two columns as in "Option A"; @Developer ping me when done',
              onChange: event => setDesignNote(event.target.value),
            }),
          ),
          h('div', { className: ROW, style: { gap: 8, marginTop: 8, flexWrap: 'wrap' } },
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => void addDesignDraft() }, '+ Add draft'),
            h(Button, { variant: 'primary', size: 'sm', disabled: busy || designDrafts.length === 0, onClick: () => void designAction('approve') }, 'Approve review'),
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void designAction('changes') }, 'Request changes'),
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy, onClick: () => void editDesignMetrics() }, 'Fidelity / spec audit'),
          ),
          task.design?.note ? h('div', { className: HINT, style: { marginTop: 8 }, 'data-design-note-saved': '' }, `Review comment: ${task.design.note}`) : null,
          task.design?.diff == null ? null : h('div', { className: HINT, style: { marginTop: 8 } }, `Fidelity difference ${task.design.diff.percent}% (higher means less faithful)`),
          task.design?.spec == null ? null : h('div', { className: HINT, style: { marginTop: 8 } }, `Spec audit: checked ${task.design.spec.checked} element(s), ${task.design.spec.violations} stray value(s)`),
        ),
      ),
      renderCodingSection(),
      renderDiffSection(),
      renderMergeGateSection(),
      renderQualitySection(),
      renderFeedSection(),
      renderSkillSection(),
        ),
        h('div', { className: 'flex min-w-0 flex-col gap-4' },
      h(Section, { pane: 'test', current: pane, id: 'checklist' },
        h(SectionHead, null, 'Acceptance checklist',
          h('span', { className: HINT }, checkSum.total === 0 ? 'This card has no checklist yet' : `${doneCount} / ${checkSum.total} ticked`)),
        h('div', { className: SECTION_BODY },
          checkSum.total === 0 ? null : h('div', { className: 'mb-1', 'data-drawer-checklist': '', 'data-full': doneCount === checkSum.total ? '1' : '0' },
            h(ProgressTrack, { percentage: checkSum.total === 0 ? 0 : Math.round(doneCount / checkSum.total * 100), size: 'sm' }),
          ),
          parts === null && checkSum.total > 0 ? h('div', { className: HINT }, 'Loading checklist…') : checklist.map(item => h('div', {
            key: item.id,
            'data-done': item.done ? '1' : '0',
            'data-drawer-check-row': item.id,
            className: 'flex min-w-0 items-start gap-2 border-b border-separator-border py-2 last:border-b-0',
          },
            h(CheckField, { checked: item.done, disabled: busy, title: item.text,
              onChange: () => void toggleChecklist(item),
            }),
            h('div', { className: GROW },
              h('div', { className: 'text-body-2-regular ' + (item.done ? 'text-text-tertiary line-through' : 'text-text-primary') }, item.text, h('span', { className: HINT }, ` #${item.id}`)),
              item.note || item.by
                ? h('div', { className: HINT }, `${item.by ? `${item.by} · ` : ''}${item.at ? fmtTime(item.at) : ''}${item.note ? ` · ${item.note}` : ''}`)
                : null,
            ),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, 'aria-label': 'Delete this acceptance item', onClick: () => void removeChecklist(item) }, '×'),
          )),
          h('div', { className: ROW },
            h(TextField, {
              style: { flex: 1 }, value: newItem, placeholder: 'Add another acceptance item, press Enter to submit',
              onChange: event => setNewItem(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter') void addChecklist() },
            }),
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy || newItem.trim() === '', onClick: () => void addChecklist() }, '+ Add item'),
          ),
          h('div', { className: HINT }, 'The checklist is the definition of "done": the AI ticks each item it completes and attaches evidence; people can tick items directly too.'),
        ),
      ),
      h(Section, { pane: 'deliver', current: pane, id: 'artifacts' },
        h(SectionHead, null, 'Deliverables',
          h('span', { className: HINT }, 'Documents, MR, test cases, reports -- delivery needs something tangible, not just "done"; after registration they are archived to the configured document sink (Feishu Drive / WeKnora)'),
          artifactsWithoutBody(task).length > 0
            ? h('span', { className: WARN_TEXT, title: 'These deliverables have no body text yet; click "Body" to add it before syncing' }, statusDot(h, 'warn'), ` ${artifactsWithoutBody(task).length} missing body`)
            : null,
          (task.artifacts ?? []).length > 0
            ? h(Button, {
              variant: 'ghost', size: 'sm', disabled: busy,
              title: 'Write all deliverables of this card into the requirement folder (already archived ones are overwritten)',
              onClick: () => void syncAllArtifacts(),
            }, 'Sync to Drive')
            : null),
        h('div', { className: SECTION_BODY, 'data-scroll': '1' },
          artifacts.length === 0
            ? h(EmptyState, { title: 'No deliverables yet.', hint: 'Documents, MR, test cases, reports -- delivery needs something tangible, not just "done".' })
            : h(React.Fragment, null,
              artifacts.length > 5 || artifactQuery !== ''
                ? h('div', { className: ROW, 'data-artifact-filter': '' },
                  h('div', { className: 'w-64 max-w-full' },
                    h(TextField, { value: artifactQuery, placeholder: 'Filter by title / type / link…', 'aria-label': 'Filter deliverables', onChange: event => setArtifactQuery(event.target.value) })),
                  h('span', { className: HINT }, `Showing ${visibleArtifacts.length} / ${artifacts.length}`),
                  artifactQuery === '' ? null : h(Button, { variant: 'ghost', size: 'xs', onClick: () => setArtifactQuery('') }, 'Clear'))
                : null,
              visibleArtifacts.length === 0
                ? h('div', { className: HINT }, 'No matching deliverables')
                : visibleArtifacts.map(item => h('div', { key: item.id, className: C2, 'data-drawer-artifact': item.id }, h('div', {
              className: LIST_ROW + (artifactHasBody(item) ? '' : ' bg-background-tertiary-error'),
              'data-missing': artifactHasBody(item) ? '0' : '1',
            },
              h(ChipField, { variant: 'gray', 'data-kind': item.kind }, ARTIFACT_KIND_LABEL[item.kind] ?? item.kind),
              h('div', { className: GROW },
                h('div', { className: ART_TITLE },
                  artifactHasBody(item)
                    ? null
                    : h('span', { className: WARN_TEXT, title: 'This deliverable has no body text yet; the Drive document has just a title' }, statusDot(h, 'warn', { style: { marginRight: 8 } })),
                  item.title,
                ),
                h('div', { className: ART_REF }, `Body ${typeof item.contentLength === 'number' ? item.contentLength : String(item.content ?? '').length} chars${artifactHasBody(item) ? '' : ' · missing body'}${item.doc?.url ? '' : ' · not archived yet'}`),
                item.ref === '' ? null : h('div', { className: ART_REF }, item.ref),
                item.doc?.url
                  ? h('a', { className: ART_REF, href: item.doc.url, target: '_blank', rel: 'noreferrer' }, uiIcon(h, 'file'), ` ${item.doc.name || 'Drive document'}`)
                  : (item.doc?.error ? h('div', { className: ERR_TEXT }, item.doc.error) : null),
              ),
              /\.(png|jpe?g|webp|gif)$/i.test(String(item.ref ?? ''))
                ? h(Button, {
                  variant: 'ghost', size: 'sm', disabled: busy, title: 'View this screenshot (read-only, from an allow-listed directory)',
                  onClick: () => void previewArtifact(item),
                }, imageOf === item.id ? 'Hide image' : 'View image')
                : null,
              h(Button, {
                variant: 'ghost', size: 'sm', disabled: busy, title: 'Read the body directly (Markdown rendered)',
                onClick: () => void readArtifact(item),
              }, artRead === item.id ? 'Collapse' : 'Read'),
              imageOf !== item.id ? null : h('div', {
                className: 'fixed inset-0 z-[70] flex cursor-zoom-out items-center justify-center bg-black/55',
                'data-drawer-image': '',
                onClick: () => setImageOf(''),
                style: { top: 'max(env(titlebar-area-height, 0px), var(--ds-titlebar-floor, 0px))', WebkitAppRegion: 'no-drag' },
              },
                imageError !== null
                  ? h('div', { className: ERR_TEXT + ' rounded-xl bg-background-primary-default p-3' }, imageError)
                  : (imageData === null
                    ? h('div', { className: HINT + ' rounded-xl bg-background-primary-default p-3' }, 'Loading this image…')
                    : h('img', {
                      src: imageData, alt: item.title,
                      onClick: event => event.stopPropagation(),
                      className: 'rounded-xl border border-separator-border bg-background-primary-default shadow-2xl',
                      style: { maxWidth: '92vw', maxHeight: '86vh' },
                    }))),
              h(Button, {
                variant: 'ghost', size: 'sm', disabled: busy, title: 'Edit body',
                onClick: () => void editArtifact(item),
              }, 'Body'),
              item.doc?.url
                ? h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Overwrite the Drive document with the latest body', onClick: () => void syncArtifactTo(item) }, 'Update')
                : h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Write into the requirement folder', onClick: () => void syncArtifactTo(item) }, 'Archive'),
              h(SelectField, {
                style: { width: 92, height: 22, fontSize: 11 }, value: item.status, disabled: busy,
                onChange: event => void setArtifactStatus(item, event.target.value),
              }, ARTIFACT_STATUS.map(value => h('option', { key: value, value }, ARTIFACT_STATUS_LABEL[value]))),
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, 'aria-label': 'Delete this deliverable', onClick: () => void removeArtifact(item) }, '×'),
            ),
            artRead === item.id
              ? h('div', { className: 'md-content overflow-auto rounded-xl border border-separator-border bg-background-primary-default px-3 py-2', style: { maxHeight: 360 } }, artBodies[item.id] === undefined && artifactHasBody(item)
                ? h('span', { className: HINT }, 'Loading…')
                : artifactBody(item).trim() === ''
                  ? h('span', { className: HINT }, 'This deliverable has no body text yet.')
                  : renderMarkdown(artifactBody(item)))
              : null,
          ))),
          artEdit === null ? null : h('div', { style: { marginTop: 8 } },
            h(MdField, {
              style: { width: '100%' }, rows: 8, value: artEdit.content,
              placeholder: 'State what was done, the conclusion and the risks. This text is written into the Drive document body as is.',
              onChange: event => setArtEdit({ ...artEdit, content: event.target.value }),
            }),
            h('div', { className: ROW, style: { justifyContent: 'flex-end', marginTop: 8 } },
              h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => setArtEdit(null) }, 'Cancel'),
              h(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => void saveArtifactContent({ id: artEdit.id }) }, 'Save body and sync'),
            ),
          ),
          h('div', { className: ROW },
            h(SelectField, {
              style: { width: 104 }, value: artifact.kind,
              onChange: event => setArtifact({ ...artifact, kind: event.target.value }),
            }, ARTIFACT_KINDS.map(value => h('option', { key: value, value }, ARTIFACT_KIND_LABEL[value]))),
            h(TextField, {
              style: { flex: 1 }, value: artifact.title, placeholder: 'Deliverable name, e.g. Login module technical design',
              onChange: event => setArtifact({ ...artifact, title: event.target.value }),
            }),
            h(TextField, {
              style: { flex: 1 }, value: artifact.ref, placeholder: 'Path / link / MR number',
              onChange: event => setArtifact({ ...artifact, ref: event.target.value }),
            }),
          ),
          h(MdField, {
            style: { width: '100%', marginTop: 8 }, rows: 5, value: artifact.content,
            placeholder: 'Deliverable body (Markdown). It is written as is into the Drive document body: what, how, conclusion, risks. You can register with it empty, but the Drive will then only have a title.',
            onChange: event => setArtifact({ ...artifact, content: event.target.value }),
          }),
          h('div', { className: ROW, style: { justifyContent: 'flex-end', marginTop: 8 } },
            h(Button, {
              variant: 'secondary', size: 'sm', disabled: busy || artifact.title.trim() === '',
              onClick: () => void addArtifact(),
            }, 'Register and archive'),
          ),
        ),
      ),
      h(Section, { pane: 'test', current: pane, id: 'cases' },
        h(SectionHead, null, 'Test cases',
          h('span', { className: HINT }, caseSum.total === 0
            ? 'QA registers test cases here, runs them one by one and fills in the results'
            : `${caseSummary}${staleCases > 0 ? ` · ${staleCases} need re-running` : ''}`),
          h(Button, {
            variant: 'ghost', size: 'sm',
            disabled: caseGen.busy,
            title: 'Generate "title drafts" from feature points / acceptance criteria: rules cannot infer executable assertions, so drafts do not count toward coverage.'
              + ' To make them runnable, use the QA expert / studio_task_add_cases to add method+path or command.',
            onClick: () => void generateCases(),
          }, caseGen.busy ? 'Generating…' : 'Generate test case drafts'),
          h(Button, {
            variant: 'primary', size: 'sm',
            disabled: caseRun.busy || cases.filter(item => item.http != null || item.shell != null || item.db != null || item.browser != null).length === 0,
            onClick: () => void runCases(undefined),
          }, caseRun.busy ? 'Running…' : [uiIcon(h, 'run'), ' Run test cases'])),
        h('div', { className: SECTION_BODY, 'data-scroll': '1' },
          caseEditBlock(),
          caseRun.busy ? h('div', { className: 'sticky top-0 z-10 rounded-lg bg-background-primary-default px-2 py-1 text-caption-1-regular text-text-secondary', 'data-case-running': '' }, 'Running test cases…') : null,
          caseRun.note === '' ? null : h('div', { className: HINT, style: { position: 'sticky', top: 0, zIndex: 5, background: 'inherit' }, 'data-run-note': '' }, caseRun.note),
          h('div', { className: C1, 'data-case-filter': '' },
            ...[['all', 'All', caseSum.total], ['pending', 'Not run', casePending], ['fail', 'Failed', caseFail], ['skip', 'Skipped', caseSkip], ['pass', 'Passed', casePass]]
              .map(([id, label, count]) => h(ChipField, {
                key: id, variant: caseFilter === id ? 'soft' : 'gray', className: 'cursor-pointer',
                'data-case-filter-chip': id,
                role: 'button', tabIndex: 0, 'aria-pressed': caseFilter === id,
                'aria-label': `Filter test cases: ${label}`,
                onClick: () => setCaseFilter(id),
                onKeyDown: event => {
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setCaseFilter(id) }
                },
              }, `${label} ${count}`)),
            h('div', { className: 'w-56 max-w-full' },
              h(TextField, {
                value: caseQuery, placeholder: 'Filter by title / expected / record', 'aria-label': 'Filter test cases',
                onChange: event => setCaseQuery(event.target.value),
              })),
            caseFilter === 'all' && caseQuery === '' ? null : h(Button, { variant: 'ghost', size: 'sm', onClick: () => { setCaseFilter('all'); setCaseQuery('') } }, 'Clear filters'),
          ),
          caseGen.note === '' ? null : h('div', { className: HINT }, caseGen.note),
          caseSum.total === 0
            ? h(EmptyState, { title: 'No test cases yet.', hint: 'QA registers test cases here, runs them one by one and fills in the results.' })
            : parts === null
              ? h('div', { className: HINT }, 'Loading test cases…')
              : visibleCases.length === 0
                ? h('div', { className: HINT }, 'No matching test cases.')
                : visibleCases.map(item => h('div', {
                key: item.id,
                'data-result': item.result,
                'data-drawer-case-row': item.id,
                /* 每条用例一张小卡片：结果选择在左、标题与操作在顶部、明细在下面。
                   以前是 items-center 的列表行，操作按钮垂直居中在一堆长文本中间，看着很乱。 */
                className: 'flex min-w-0 items-start gap-3 rounded-lg border border-separator-border border-l-4 bg-background-primary-default px-3 py-3 ' + (CASE_RESULT_RAIL[item.result] ?? ''),
              },
              h(SelectField, {
                size: 'sm', style: { width: 88 }, value: item.result, disabled: busy,
                'aria-label': `Test case result: ${item.title}`,
                onChange: event => void setCaseResult(item, event.target.value),
              }, CASE_RESULTS.map(value => h('option', { key: value, value }, CASE_RESULT_LABEL[value]))),
              h('div', { className: GROW },
                h('div', { className: 'line-clamp-2 text-body-2-semibold text-text-primary', title: item.title }, item.title),
                h('div', { className: ROW, style: { gap: 8, alignItems: 'center', marginTop: 2 } },
                  h(ChipField, { variant: CASE_RESULT_CHIP[item.result] ?? 'neutral', 'data-case-result': item.result }, CASE_RESULT_LABEL[item.result] ?? item.result),
                  h(ChipField, { variant: 'soft' }, CASE_TYPE_LABEL[item.type ?? 'functional'] ?? 'Functional'),
                  h(SelectField, {
                    size: 'sm', style: { width: 108 },
                    value: item.tier ?? '',
                    disabled: busy,
                    title: `${CASE_TIER_HINT[item.tierEffective ?? 'other'] ?? ''} (currently ${item.tier === '' || item.tier === undefined ? 'inferred from assertions' : 'set manually'}: ${CASE_TIER_FULL[item.tierEffective ?? 'other'] ?? 'Other'})`,
                    'data-case-tier-select': item.id,
                    onChange: event => void setCaseTier(item, event.target.value),
                  },
                    h('option', { value: '' }, `Auto · ${CASE_TIER_LABEL[item.tierEffective ?? 'other'] ?? 'Other'}`),
                    CASE_TIERS.map(value => h('option', { key: value, value }, CASE_TIER_LABEL[value])),
                  ),
                  h(ChipField, { variant: 'soft', 'data-pri': item.priority ?? 'p2' }, String(item.priority ?? 'p2').toUpperCase()),
                  item.stale === true
                    ? h(ChipField, { variant: 'yellow', 'data-stale': '1', title: 'Not re-run since the requirement document was updated: this result may reflect old criteria' }, 'Re-run needed')
                    : null,
                  caseBugMap[item.id] !== undefined
                    ? h(ChipField, { variant: 'rose', 'data-case-bug': caseBugMap[item.id], title: 'Bug opened automatically after this test case failed' }, 'Bug ' + caseBugMap[item.id])
                    : null,
                  String(item.preconditions ?? '') === '' ? null : h('span', { className: HINT }, `Preconditions: ${item.preconditions}`),
                  (item.steps ?? []).length === 0 ? null : h('span', { className: HINT }, `${item.steps.length} step(s)`),
                ),
                item.expected === '' ? null : h('div', { className: 'md-content min-w-0 text-caption-1-regular text-text-secondary', 'data-case-expected': '' },
                  h('span', { className: HINT }, 'Expected:'),
                  renderMarkdown(item.expected)),
              expandedCaseIds.has(item.id) === true ? h('div', { className: C4, 'data-case-details': '' },
              // 四种可执行用例各显示自己的定义。以前这里是一个三元链，db 那条永远走不到。
              (() => {
                if (item.browser != null) {
                  return h('div', { className: ART_REF }, `Browser: ${item.browser.url}`
                    + (item.browser.expectText ? ` → contains «${item.browser.expectText}»` : '')
                    + (item.browser.expectSelector ? ` → exists ${item.browser.expectSelector}` : '')
                    + ((item.browser.steps ?? []).length > 0 ? ` · ${item.browser.steps.length} step(s)` : ''))
                }
                if (item.shell != null) return h('div', { className: ART_REF }, 'shell: ' + item.shell.command)
                if (item.db != null) return h('div', { className: ART_REF }, 'db: ' + item.db.sql)
                if (item.http != null) return h('div', { className: ART_REF }, `API: ${item.http.method} ${item.http.url} → expected ${item.http.expectStatus}${item.http.expectContains ? ` and contains «${item.http.expectContains}»` : ''}`)
                return null
              })(),
                item.lastRun == null ? null : h('div', { className: ART_REF }, `${item.lastRun.ok ? 'Passed' : 'Failed'} · latest run: ${item.lastRun.status === 0 ? item.lastRun.error : `${item.lastRun.status} · ${item.lastRun.ms}ms`} (${fmtTime(item.lastRun.at)})`),
                item.lastRun?.response ? h('div', { className: NOTE_BOX }, `Response snippet: ${String(item.lastRun.response).slice(0, 400)}${String(item.lastRun.response).length > 400 ? '…' : ''}`) : null,
                (item.lastRun?.steps ?? []).length === 0 ? null : h('div', { className: ART_REF }, `Steps: ${item.lastRun.steps.map(step => `${step.ok ? '' : 'failed · '}${step.method} ${step.url}${step.status === 0 ? '' : ` → ${step.status}`}`).join('; ')}`),
                (item.http?.steps ?? []).length === 0 ? null : h(ChipField, { variant: 'soft' }, `Multi-step ${item.http.steps.length}`),
                ((state.requirements ?? []).find(entry => entry.id === task.requirementId)?.points ?? []).length === 0
                  ? (item.pointId ? h('div', { className: ART_REF }, `Feature point: ${item.pointId}`) : null)
                  : h('div', { className: ROW, style: { gap: 8, alignItems: 'center' } },
                      h('span', { className: HINT }, 'Feature point'),
                      h(SelectField, {
                        style: { width: 190, height: 26 },
                        value: item.pointId ?? '',
                        onChange: async event => {
                          try {
                            await api('/task/case', { id: task.id, action: 'update', caseId: item.id, pointId: event.target.value })
                            await onChanged()
                          } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
                        },
                      },
                        h('option', { value: '' }, 'Not tied to a feature point'),
                        ((state.requirements ?? []).find(entry => entry.id === task.requirementId)?.points ?? []).map(point => h('option', { key: point.id, value: point.id }, `${point.id} ${point.title}`)),
                      ),
                    ),
                item.note === '' ? null : h('div', { className: 'md-content min-w-0 text-caption-1-regular text-text-secondary', 'data-case-note': '' },
                  h('span', { className: HINT }, 'Record:'),
                  renderMarkdown(item.note),
                  item.by ? h('span', { className: HINT }, ` — ${item.by}`) : null),
                h('div', { className: 'flex justify-end gap-2' },
                  h(Button, {
                    variant: 'ghost', size: 'sm', disabled: busy,
                    title: 'Mark as flaky test case: failures do not open bugs automatically',
                    'data-flaky': item.flaky === true ? '1' : '0',
                    onClick: () => void toggleFlaky(item),
                  }, item.flaky === true ? 'Mark stable' : 'Mark flaky'),
                  h(Button, { variant: 'danger', size: 'sm', disabled: busy, title: 'Delete this test case (asks for confirmation)', 'aria-label': 'Delete this test case', onClick: () => void removeCase(item) }, 'Delete this test case')),
              ) : null,
              ),
              h('div', { className: 'flex shrink-0 items-start gap-1' },
              h(Button, {
                variant: 'ghost', size: 'sm',
                'data-case-expand': item.id,
                'aria-expanded': expandedCaseIds.has(item.id),
                title: 'Expand / collapse the API definition, response, steps and feature point of this test case',
                onClick: () => setExpandedCaseIds(previous => {
                  const next = new Set(previous)
                  if (next.has(item.id)) next.delete(item.id)
                  else next.add(item.id)
                  return next
                }),
              }, expandedCaseIds.has(item.id) ? 'Collapse' : 'Details'),
              (item.http == null && item.shell == null && item.db == null && item.browser == null)
                ? null
                : h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Edit the definition of this test case (URL / command / SQL / assertions); lastRun and history are kept', onClick: () => void editCaseDefinition(item) }, 'Edit definition'),
              (item.http == null && item.shell == null && item.db == null && item.browser == null)
                ? null
                : h(Button, { variant: 'ghost', size: 'sm', disabled: caseRun.busy, title: 'Run this test case', 'aria-label': 'Run this test case', onClick: () => void runCases(item.id) }, uiIcon(h, 'run')),
              ))),

          h('div', { className: ROW },
            h(TextField, {
              style: { flex: 1 }, value: newCase.title, placeholder: 'Test case: what to do, e.g. Log in 5 times in a row with a wrong password',
              onChange: event => setNewCase({ ...newCase, title: event.target.value }),
            }),
            h(TextField, {
              style: { flex: 1 }, value: newCase.expected, placeholder: 'Expected result, e.g. The 5th attempt returns 429 and locks the account for 10 minutes',
              onChange: event => setNewCase({ ...newCase, expected: event.target.value }),
            }),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Add a unit test case: runs the repo unit-test command and asserts the exit code and output (requires allowShell to be enabled in settings first)', onClick: () => void addShellCase('unit') }, '+ Unit'),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Add a shell test case: runs a command and checks the exit code and output (requires allowShell to be enabled in settings first)', onClick: () => void addShellCase() }, '+ shell'),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Add a database test case: queries the database and asserts the row count and a column value (requires allowDb to be enabled in settings first)', onClick: () => void addDbCase() }, '+ Database'),
            h(Button, { variant: 'ghost', size: 'sm', disabled: busy, title: 'Add a browser test case: opens a real Chrome/Edge page and asserts what is visible (requires allowBrowser to be enabled in settings first)', onClick: () => void addBrowserCase() }, '+ Browser'),
            h(Button, { variant: 'secondary', size: 'sm', disabled: busy || newCase.title.trim() === '', onClick: () => void addCase() }, '+ Add test case'),
          ),
          (() => {
            const points = (state.requirements ?? []).find(entry => entry.id === task.requirementId)?.points ?? []
            if (points.length === 0) return null
            return h('div', { className: ROW, style: { gap: 8, alignItems: 'center', marginTop: 8 }, 'data-case-point-row': '' },
              h('span', { className: HINT }, 'This test case counts under'),
              h(SelectField, {
                style: { width: 240, height: 28 }, value: newCase.pointId ?? '',
                onChange: event => setNewCase({ ...newCase, pointId: event.target.value }),
              },
                h('option', { value: '' }, 'Not tied to a feature point'),
                points.map(point => h('option', { key: point.id, value: point.id }, point.id + ' | ' + point.title)),
              ),
              h('span', { className: HINT }, 'Defaults to the card feature point; changing it here only affects the newly added one'),
            )
          })(),
          h('div', { className: ROW, style: { gap: 8, flexWrap: 'wrap', marginTop: 8 } },
            h(SelectField, {
              style: { width: 96 }, value: newCase.type ?? 'functional',
              onChange: event => setNewCase({ ...newCase, type: event.target.value }),
            }, CASE_TYPES.map(value => h('option', { key: value, value }, CASE_TYPE_LABEL[value]))),
            h(SelectField, {
              style: { width: 84 }, value: newCase.priority ?? 'p2',
              onChange: event => setNewCase({ ...newCase, priority: event.target.value }),
            }, CASE_PRIORITIES.map(value => h('option', { key: value, value }, value.toUpperCase()))),
            h(SelectField, {
              style: { width: 104 }, value: newCase.tier ?? '', title: 'Test tier: Auto = inferred from assertions (API/database → integration, browser → end-to-end, unit-test command → unit)',
              onChange: event => setNewCase({ ...newCase, tier: event.target.value }),
            },
              h('option', { value: '' }, 'Tier · Auto'),
              CASE_TIERS.map(value => h('option', { key: value, value }, CASE_TIER_FULL[value])),
            ),
            h(TextField, {
              style: { flex: 1, minWidth: 200 }, value: newCase.preconditions ?? '', placeholder: 'Preconditions, e.g. Membership level ≥ Silver, sufficient account balance',
              onChange: event => setNewCase({ ...newCase, preconditions: event.target.value }),
            }),
          ),
          h('div', { className: FIELD },
            h('label', {}, 'Test steps (optional, one step per line)'),
            h(TextAreaField, {
              rows: 2, value: newCase.stepsText ?? '',
              placeholder: '1. Open the points-redemption page\n2. Select "Redeem 10"\n3. Submit the order',
              onChange: event => setNewCase({ ...newCase, stepsText: event.target.value }),
            }),
          ),
          h('div', { className: FIELD },
            h('label', {}, 'Multi-step API (optional, one step per line: METHOD url | expected status | extracted variable)'),
            h(TextAreaField, {
              rows: 3, value: newCase.steps,
              placeholder: 'POST /api/auth/login | 200 | data.token\nGET /api/points | 200 |',
              onChange: event => setNewCase({ ...newCase, steps: event.target.value }),
            }),
            h('div', { className: HINT }, 'Use when you log in to get a token and then call business APIs with it; write variables as {{data.token}} in the url or body. If the first step fails, the rest do not run.'),
          ),
          testPlanBlock(),
        ),
      ),
      hmDetail
        ? h(Section, { pane: 'detail', current: pane, id: 'hm-detail' },
          h(CardDetail, {
            task, tasks: state.tasks ?? [], state, onPatch: detailPatch, onOpenCard: id => { if (typeof onOpenTask === 'function') onOpenTask(id) },
            navigate: hmNavigate ?? undefined, route: hmRoute ?? undefined, itemTypes: state.itemTypes, domains: state.config?.domains,
            onAction: ({ id }) => {
              if (id === 'block') void markBlocked()
              else if (id === 'unblock') void resolveBlocked('clear')
              else if (id === 'cancel') void remove()
              else if (id === 'request_review' || id === 'open_human_gate') setPane('delivery') // the Delivery (v8) pane is where the gateway-backed review / Human Gate controls live
            },
          }))
        : null,
      renderClassification(),
      renderRelations(),
      h(Section, { pane: 'overview', current: pane, id: 'meta' },
        h(SectionHead, null, 'Other information'),
      h('dl', {
        className: 'grid gap-x-3 gap-y-2 rounded-xl border border-separator-border bg-background-secondary-default p-3 text-caption-1-regular [&>dt]:text-text-tertiary [&>dd]:m-0 [&>dd]:break-all [&>dd]:text-text-primary',
        style: { gridTemplateColumns: '92px 1fr' },
        'data-drawer-kv': '',
      },
        h('dt', {}, 'Number'), h('dd', {}, task.code === undefined || task.code === '' ? 'No requirement (no number)' : task.code),
        h('dt', {}, 'Requirement'), h('dd', {}, (() => {
          const req = (state.requirements ?? []).find(item => item.id === task.requirementId)
          if (req === undefined) return 'No requirement'
          const label = `${req.code || req.id} | ${req.title}`
          /* 卡 → 需求以前没有入口（纯文本），这里点开需求详情。 */
          return typeof onOpenRequirement === 'function' ? h('button', { className: 'hover:underline', onClick: () => onOpenRequirement(req.id) }, label) : label
        })()),
        h('dt', {}, 'Project'), h('dd', {}, (state.config?.projects ?? []).find(item => item.id === task.project)?.name ?? 'Not in any project'),
        h('dt', {}, 'Iteration'), h('dd', {}, ((state.config?.projects ?? []).find(item => item.id === task.project)?.iterations ?? []).find(item => item.id === task.iteration)?.name ?? 'Unscheduled'),
        h('dt', {}, 'Service'), h('dd', {}, (() => {
          const project = (state.config?.projects ?? []).find(item => item.id === task.project)
          if ((task.service ?? '') === '') return 'Not specified (uses the project default directory)'
          const service = (project?.services ?? []).find(item => item.id === task.service)
          if (service === undefined) return `${task.service} (no longer valid)`
          const deps = (service.dependsOn ?? [])
            .map(id => (project.services ?? []).find(one => one.id === id))
            .filter(one => one !== undefined)
          const depNote = deps.length === 0 ? '' : ` · depends on ${deps.map(one => one.name).join(', ')}`
          return `${service.name}${service.repoPath ? ` · ${service.repoPath}` : ''}${depNote}`
        })()),
        h('dt', {}, 'Parent task'), h('dd', {}, (() => {
          if (task.parent === '' || task.parent === undefined) return 'None'
          const parent = (state.tasks ?? []).find(item => item.id === task.parent)
          return parent === undefined ? task.parent : `${parent.code || parent.id} | ${parent.title}`
        })()),
        h('dt', {}, 'Source test case'), h('dd', {}, task.bugSource == null
          ? 'None (not a bug opened automatically from a test case)'
          : `${task.bugSource.code || task.bugSource.taskId} · ${task.bugSource.caseTitle} (failed at ${fmtTime(task.bugSource.at)}, ${task.bugSource.by || 'System'})`),
        h('dt', {}, 'Linked bugs'), h('dd', {}, (() => {
          const bugs = (state.tasks ?? []).filter(item => item.bugSource != null && item.bugSource.taskId === task.id)
          return bugs.length === 0
            ? 'None'
            : bugs.map(item => `${item.code || item.id} (${(state.statuses ?? []).find(entry => entry.id === item.status)?.label ?? item.status})`).join(', ')
        })()),
        h('dt', {}, 'Feishu thread'), h('dd', {}, task.feishuThread === '' || task.feishuThread === undefined ? 'Not linked' : task.feishuThread),
      ),
      (() => {
        /* /state 每轮只带最近 12 条（全量时 75 张卡的 /state 是 1.34 MB，其中 383 KB 是历史里的长备注），
           这里按需补全文：点「加载全部」走 /task/parts。展示顺序与判据不变。 */
        const trimmed = Array.isArray(task.history) ? task.history : []
        const full = historyAll === null ? trimmed : historyAll
        const history = [...full].reverse()
        const total = Number(task.historyTotal ?? trimmed.length)
        if (history.length === 0) return h('div', { className: 'mt-3 ' + HINT, 'data-status-history': '' }, 'Status history: none')
        const row = (item, index) => {
          const label = (state.statuses ?? []).find(entry => entry.id === item.status)?.label ?? String(item.status ?? '')
          return h('li', {
            key: String(item.at ?? 0) + '-' + index,
            className: 'flex min-w-0 items-start gap-2 border-b border-separator-border pb-2 last:border-b-0 last:pb-0',
            'data-history-row': '',
          },
            h('span', { className: 'w-[86px] shrink-0 text-caption-1-regular text-text-tertiary tabular-nums' }, fmtTime(item.at)),
            h('div', { className: 'flex min-w-0 flex-1 flex-col gap-0.5' },
              h('div', { className: C1 },
                h(ChipField, { variant: 'soft' }, label),
                item.by ? h('span', { className: HINT }, String(item.by)) : null),
              (item.note === undefined || item.note === '') ? null : h('div', { className: 'break-words text-caption-1-regular text-text-secondary' }, String(item.note)),
            ),
          )
        }
        const recent = history.slice(0, 5)
        const rest = history.slice(5)
        return h('div', { className: 'mt-3 flex min-w-0 flex-col gap-2', 'data-status-history': '' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center justify-between gap-2' },
            h('div', { className: 'text-caption-2-medium text-text-secondary' }, `Status history (${total})`),
            total > trimmed.length && historyAll === null
              ? h(Button, { variant: 'ghost', size: 'xs', 'data-history-load-all': '', disabled: historyBusy, onClick: loadFullHistory }, historyBusy ? 'Loading…' : `Load all ${total}`)
              : null,
            h('span', { className: HINT }, 'Newest first')),
          h('ol', { className: C2 }, recent.map(row)),
          rest.length === 0 ? null : h('details', { className: 'rounded-lg border border-separator-border px-3 py-2', 'data-history-rest': '' },
            h('summary', { className: 'cursor-pointer text-caption-1-regular text-text-secondary' }, `Show the other ${rest.length}`),
            h('ol', { className: 'mt-2 flex min-w-0 flex-col gap-2' }, rest.map(row))),
        )
      })(),
      ),
      /* 删卡入口：`remove()` 之前只有定义、没有按钮（2026-12-02 用户「看不到删卡的地方」——
         一个 refactor 把唯一的入口弄丢了）。放在概览最下面，二次确认走 confirmDialog。 */
      h(Section, { pane: 'overview', current: pane, id: 'danger' },
        h(SectionHead, null, 'Danger zone',
          h('span', { className: HINT }, 'Cards are never deleted. Cancelling keeps the evidence, history and run ids, and the card never moves again')),
        h('div', { className: SECTION_BODY },
          h(Button, {
            variant: 'danger',
            size: 'sm',
            disabled: busy,
            'data-task-delete': '',
            title: 'Cancel this card (asks for confirmation; nothing is deleted)',
            onClick: () => void remove(),
          }, 'Cancel this card'),
        ),
      ),
      h(Section, { pane: 'discuss', current: pane, id: 'comments' },
        h(SectionHead, null, `Comments (${commentTotal})`, h('span', { className: HINT }, 'Newest first')),
        commentTotal === 0
          ? h(EmptyState, { title: 'No comments yet.', hint: 'Type below, or @mention an expert to dispatch work directly.' })
          : commentList === null
            ? h('div', { className: HINT, style: { padding: '8px 2px' } }, 'Loading comments…')
            : h('div', { className: C2, 'data-drawer-comments': '' },
            commentList.slice().reverse().map(item => {
              const experts = state.config?.experts ?? []
              const expert = experts.find(entry => entry.name === item.author)
                ?? experts.find(entry => item.author !== undefined && item.author !== ''
                  && (entry.name.includes(item.author) || item.author.includes(entry.name)))
                ?? experts.find(entry => item.author === (ROLE_LABEL[entry.role] ?? '') || item.author === ({ product: '产品', architect: '架构', dev: '研发', qa: '测试', ops: '运营' }[entry.role] ?? '\u0000'))
              // 没写 kind 的历史评论：作者对不上任何专家、也不像角色名，就按「人」处理，
              // 避免人也画出机器人头像。
              const looksAi = /产品|架构|研发|开发|测试|运维|专家|Product|Architect|Developer|\bDev\b|\bQA\b|Ops|Expert/i.test(String(item.author ?? ''))
              const human = item.kind === 'human' ? true : item.kind === 'agent' ? false : !(expert !== undefined || looksAi)
              /* 登录后作者记的是登录名：只有它等于当前登录人才显示「我」，
                 否则同事的评论会被误认成自己（以前作者一律写死「人」，所有人都看到「我提出」）。 */
              const me = currentUser()
              const mine = human && (item.author === undefined || item.author === '' || item.author === me)
              const who = human
                ? (mine ? 'Me' : item.author)
                : (expert?.name ?? (item.author === '' || item.author === undefined ? 'AI' : item.author))
              // 老评论的作者可能是「架构」「研发」这类简写，或带 emoji 前缀；
              // 能对上专家就统一显示专家本名，对不上原样显示。
              const bodyNodes = renderMarkdown(item.body)
              const roleRail = COMMENT_ROLE_RAIL[expert?.role] ?? 'border-l-separator-border'
              return h('div', {
                key: item.id,
                'data-kind': human ? 'human' : 'agent',
                'data-role': expert?.role ?? '',
                'data-drawer-comment': item.id,
                className: 'grid min-w-0 items-start gap-3 border-t border-separator-border pt-2 first:border-t-0 first:pt-0'
                  + (human ? '' : ' ml-6'),
                style: { gridTemplateColumns: '32px minmax(0,1fr)' },
              },
                h('div', {
                  className: 'flex size-8 items-center justify-center rounded-full border '
                    + (human ? 'border-transparent bg-accent-600 text-text-white' : 'border-separator-border bg-background-secondary-default text-text-secondary'),
                },
                  human ? h('span', { className: 'text-caption-1-semibold' }, who.slice(0, 1)) : h('span', { className: 'flex items-center justify-center' }, uiIcon(h, expertIconName(expert)))),
                h('div', { className: C4 },
                  h('div', { className: C1 },
                    h('span', { className: C5 }, who),
                    h('span', { className: 'rounded-full border border-separator-border px-2 text-caption-1-regular text-text-tertiary' }, human ? (mine ? 'Raised by me' : 'Raised by a person') : 'AI reply'),
                    expert !== undefined && expert.domain !== '' ? h(ChipField, { variant: 'gray', 'data-role': expert.role }, expert.domain) : null,
                    h('div', { className: 'ml-auto flex items-center gap-1' },
                      h('span', { className: 'text-caption-1-regular text-text-tertiary tabular-nums' }, fmtTime(item.at)),
                      h(Button, { variant: 'ghost', size: 'xs', disabled: busy, title: 'Edit this comment', 'data-comment-edit': item.id, onClick: () => startCommentEdit(item) }, 'Edit'),
                      h(Button, { variant: 'ghost', size: 'xs', disabled: busy, title: 'Delete this comment', 'data-comment-delete': item.id, onClick: () => void removeComment(item) }, 'Delete'),
                    ),
                  ),
                  commentEdit !== null && commentEdit.id === item.id
                    ? h('div', { className: C2 },
                      h(TextAreaField, {
                        rows: 3, value: commentEdit.body, 'aria-label': 'Edit comment',
                        onChange: event => setCommentEdit({ ...commentEdit, body: event.target.value }),
                      }),
                      h('div', { className: 'flex justify-end gap-2' },
                        h(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => setCommentEdit(null) }, 'Cancel'),
                        h(Button, { variant: 'primary', size: 'sm', disabled: busy || commentEdit.body.trim() === '', onClick: () => void saveCommentEdit() }, 'Save'),
                      ),
                    )
                    : h('div', {
                      className: 'md-content min-w-0 rounded-xl border border-l-2 border-separator-border p-2 text-body-2-regular '
                        + (human ? 'bg-background-secondary-default ' : 'bg-background-primary-default ')
                        + roleRail,
                    },
                      bodyNodes.length === 0 ? h('span', { className: HINT }, '(this comment has no body)') : bodyNodes),
                ),
              )
            }),
          ),
      ),
        ),
      ),
      ),
      pane === 'discuss' ? h('div', { className: 'flex shrink-0 flex-col gap-2 border-t border-separator-border bg-background-primary-default px-5 pt-3 pb-4', 'data-drawer-foot': '' },
        h('div', { className: 'flex flex-wrap items-center gap-2', 'data-drawer-mention-bar': '' },
          h(Button, {
            variant: 'secondary', size: 'sm', disabled: busy,
            onClick: () => { setActive(0); setPicker(current => (current === null || current.inline) ? { query: '', from: null, inline: false } : null) },
          }, picker === null ? `@ Mention (${roster.length})` : 'Hide list'),
          h('span', { className: HINT }, 'You can also type "@" in the input to search'),
        ),
        picker !== null
          ? h(MentionPicker, {
            roster,
            query: picker.query,
            active,
            onActive: setActive,
            onQuery: next => { setPicker(current => (current === null ? { query: next, from: null, inline: false } : { ...current, query: next })); setActive(0) },
            onPick: pick,
            onClose: () => setPicker(null),
          })
          : null,
        h('div', { className: C2, 'data-drawer-composer': '' },
        h(TextAreaField, {
          style: { minHeight: 58 },
          placeholder: 'Markdown supported: `# heading`, `**bold**`, `` `code` ``, ``` code block ```, `- list`, `| table |`; type "@" to pick an expert to dispatch.',
          value: comment,
          onFocus: () => setPane('discuss'),
          onChange: e => { setComment(e.target.value); refreshPicker(e.target.value, e.target.selectionStart ?? e.target.value.length) },
          onKeyDown: e => {
            if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key === 'NumpadEnter')) {
              e.preventDefault()
              void send()
              return
            }
            if (picker === null || picker.inline !== true) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (hits.length === 0) return
              setActive(current => (current + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
            } else if (e.key === 'Enter' && hits.length > 0) {
              e.preventDefault()
              pick(hits[Math.min(active, hits.length - 1)].name)
            } else if (e.key === 'Escape') {
              e.preventDefault(); setPicker(null)
            }
          },
        }),
        h('div', { className: 'flex flex-wrap items-center gap-2 border-t border-separator-border pt-2' },
          h('span', { className: HINT + ' mr-auto' }, 'Markdown supported · type @ to dispatch · Ctrl/⌘+Enter to send'),
          h('span', { className: 'shrink-0 text-caption-1-regular text-text-tertiary tabular-nums' }, comment.trim() === '' ? 'Nothing written yet' : `${comment.length} chars`),
          h(Button, { variant: 'primary', size: 'sm', disabled: busy || comment.trim() === '', onClick: () => void send() }, busy ? 'Sending…' : 'Post comment'),
        ),
        notice !== null ? h('span', { className: OK_TEXT }, notice) : null,
        error !== null ? h('span', { className: ERR_TEXT }, error) : null,
        ),
      ) : null,
    ),
  )
}

  return Drawer
}
