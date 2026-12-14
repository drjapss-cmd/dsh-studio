/* The board itself: filters, eight columns, drag & drop and WIP limits.
   Data comes in as props; every mutation is a callback from the panel.
 *
 * 外观整块交给 BoardUI（Tailwind v4 + token + 4px 档位），一个手写类名都不留：
 * 定位只认 data-* 钩子 —— data-board / data-board-toolbar / data-board-column /
 * data-board-column-body / data-wip-count，探针按这些钩子取列、筛选条与计数。
 */

import { ROLE_LABEL, TYPE_LABEL } from './labels.js'
import { ISSUE_LABEL, matchesIssue } from './issue-filter.js'
import { artifactsWithoutBody, buildRoster, filterRoster, ownerLabel } from './roster.js'
import { Button } from '../boardui/index'
import { ImportSpecDialog } from './dialogs/import-spec.js'
import { createBoardTable } from './board-table.js'
import { EmptyState } from '../boardui/empty-state'
import { ROOT_TYPES, ROOT_TYPE_IDS, filterByRootType, rootTypeCounts } from './hm/root-type.js'
import { createProjectedKanban } from './hm/board-kanban.js'
import { columnsOf, projectBoard } from './hm/board-projection.js'

/* Root Type filter (HeyMogul parity): the unified Board seen as the Projects projection (pm_project) or the Processes projection (process).
   A prop value that is not a known root type means "all root types". */
const normalizeRootType = value => (ROOT_TYPE_IDS.includes(String(value ?? '')) ? String(value) : '')
/* The root of a card is derived from its parent chain, so a projection is empty exactly when no card hangs under a root of that kind. Said plainly, never as a zero that hides an error. */
const ROOT_EMPTY = {
  process: 'No cards under a process yet. A card belongs to the Processes projection when its parent chain ends at a process card.',
  campaign: 'No cards under a campaign yet. A card belongs to the Campaigns projection when its parent chain ends at a campaign card. This is the same Board, not a separate one.',
}

/** 每列先渲染这么多张；上千张卡时 DOM 会先炸，而不是服务端。 */
const COLUMN_PAGE = 40

/* 4px 档位：gap-1=4 / gap-2=8 / gap-3=12 / p-2=8 / px-3=12。 */
const ROOT = 'flex min-h-0 flex-1 flex-col'
const TOOLBAR = 'flex flex-none flex-wrap items-center gap-2 border-b border-separator-border px-4 py-2'
/* 列宽两档，照抄 index.css 里「看板列宽策略」那两条规则的实际行为：
   · 默认 flex 1 1 200px，列宽在 200–360 之间自适应（列多就先横向滚）；
   · 勾上「适应宽度」压到 flex 1 1 0 / min 160，一屏放下全部列。
   用 arbitrary 的 flex 简写，避免 w-[282px] 与 flex-1 同时在场时谁赢说不清。 */
const COLUMN_BASE = 'flex flex-col overflow-hidden rounded-2xl border border-separator-border bg-background-secondary-default data-[drag-over="1"]:border-accent-500 data-[drag-over="1"]:bg-accent-50'
const COLUMN_FIXED = 'w-auto min-w-[200px] max-w-[360px] flex-[1_1_200px]'
const COLUMN_FIT = 'min-w-[152px] max-w-none flex-[1_1_0]'
/* px-4：列头文字与列内卡片同一条左轨（以前 305 vs 312）。 */
const COLUMN_HEAD = 'flex flex-none items-center gap-2 border-b border-separator-border bg-background-primary-default px-4 py-2'
const COLUMN_TITLE = 'min-w-0 truncate text-body-2-semibold text-text-primary'
const COLUMN_COUNT = 'ml-auto min-w-6 shrink-0 rounded-full border border-separator-border bg-background-secondary-default px-2 text-center text-caption-1-medium tabular-nums text-text-secondary data-[zero="1"]:text-text-tertiary data-[over="1"]:border-transparent data-[over="1"]:bg-status-rose-background data-[over="1"]:text-status-rose-text'
const COLUMN_OWNER = 'flex-none truncate px-3 pb-2 text-caption-1-regular text-text-tertiary'
const COLUMN_BODY = 'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2'
/* p-4：其余页面左轨在 296（页面 p-4），看板列网格以前是 292，跨页会跳 4px。 */
const BOARD_ROW = 'flex min-h-0 flex-1 items-stretch gap-2 overflow-x-auto overflow-y-hidden p-4'
const HINT = 'text-caption-1-regular text-text-tertiary'
const LABEL_ROW = 'flex cursor-pointer items-center gap-1 text-caption-1-regular text-text-secondary'
const LABEL_ROW_WARN = 'flex cursor-pointer items-center gap-1 text-caption-1-regular text-text-error-primary'
const STAT = 'ml-auto shrink-0 text-caption-1-regular tabular-nums text-text-tertiary'

/** 每列一条色条：原先 index.css 按 [data-col] 给 --col-accent 写死 8 个 hex，
    这里改成 token 工具类，同色系、不写死颜色。认不出列 id 时退回角色色。 */
const COLUMN_ACCENT = {
  clarify: 'border-t-2 border-t-zinc-400',
  design: 'border-t-2 border-t-purple-500',
  dev_ready: 'border-t-2 border-t-blue-500',
  dev: 'border-t-2 border-t-cyan-500',
  review: 'border-t-2 border-t-yellow-500',
  test: 'border-t-2 border-t-orange-500',
  accept: 'border-t-2 border-t-emerald-500',
  done: 'border-t-2 border-t-zinc-600',
}

const ROLE_ACCENT = {
  product: 'border-t-2 border-t-accent-500',
  architect: 'border-t-2 border-t-purple-500',
  dev: 'border-t-2 border-t-green-500',
  qa: 'border-t-2 border-t-orange-500',
}

export function createBoard({ h, React, Card, TextField, SearchField, SelectField, CheckField, toast }) {
const BoardTable = createBoardTable({ h, React })
const ProjectedKanban = createProjectedKanban({ Card })
/* Kanban | Table: the same filtered cards, either as swimlane columns or as one row per card (v8 board columns). Remembered locally. */
const VIEW_KEY = 'studio.boardView'
function Board({ state, onOpen, onMove, onWip, onCreate, onChanged, initialProject = '', initialIssue = '', rootType = '', onRootTypeChange, projection = false }) {
  const config = state.config ?? {}
  const experts = config.experts ?? []
  const [query, setQuery] = React.useState('')
  const [importing, setImporting] = React.useState(false)
  const [view, setViewState] = React.useState(() => {
    try { return window.localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'kanban' } catch { return 'kanban' }
  })
  const setView = next => {
    setViewState(next)
    try { window.localStorage.setItem(VIEW_KEY, next) } catch { /* private mode: keep it for this session only */ }
  }
  /* Root Type: starts from the `rootType` prop and follows it when it changes. The prop is also the "cleared" value: Clear filters
     returns to it (a destination that opens the Board as Processes keeps that projection; a plain Board returns to all root types). */
  const baseRootType = normalizeRootType(rootType)
  const [rootTypeFilter, setRootTypeState] = React.useState(baseRootType)
  React.useEffect(() => { setRootTypeState(baseRootType) }, [baseRootType])
  const setRootTypeFilter = next => {
    const clean = normalizeRootType(next)
    setRootTypeState(clean)
    if (typeof onRootTypeChange === 'function') onRootTypeChange(clean)
  }
  const rootTypeChanged = rootTypeFilter !== baseRootType
  /* HeyMogul projection: six columns over the one lifecycle + a Cancelled lane (hidden by default, never counted as Done or as active work). */
  const [showCancelled, setShowCancelled] = React.useState(false)
  /* On a phone-width Board (its OWN width, not the window's) the filters collapse behind one Filters button so the column tabs stay on the first screen. */
  const boardRef = React.useRef(null)
  const [narrowBoard, setNarrowBoard] = React.useState(false)
  const [filtersOpen, setFiltersOpen] = React.useState(false)
  React.useEffect(() => {
    const el = boardRef.current
    if (!projection || el === null || el === undefined) { setNarrowBoard(false); return undefined }
    const measure = () => setNarrowBoard(el.getBoundingClientRect().width < 640)
    measure()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure) }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [projection])
  const collapsedFilters = projection && narrowBoard && !filtersOpen
  // Escape closes the phone filter panel and returns focus to its button (the panel must never stay open on its own)
  React.useEffect(() => {
    if (!(projection && narrowBoard && filtersOpen)) return undefined
    const onKey = event => {
      if (event.key !== 'Escape') return
      setFiltersOpen(false)
      document.querySelector('[data-board-filters-toggle]')?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [projection, narrowBoard, filtersOpen])
  const touch = projection && narrowBoard ? 'min-h-11 min-w-11' : undefined
  const [expertFilter, setExpertFilter] = React.useState('')
  const [typeFilter, setTypeFilter] = React.useState('')
  const [projectFilter, setProjectFilter] = React.useState(initialProject)
  /* 工作台/项目页点过来的「问题筛选」：逾期 / 停摆 / 准出被拦 / 未挂需求。
     这些数在别处点得动，落到这里就得是筛好的看板，否则点进去等于没点。 */
  const [issueFilter, setIssueFilter] = React.useState(initialIssue)
  /* 这个判据必须声明在下面的 useMemo 之前：它们在渲染期就会执行，
     放在文件后面会得到「Cannot access … before initialization」（2026-11-29 真机踩到）。 */
  const isOpenBlocked = task => (task.blocked ?? null) !== null && String(task.status ?? "") !== "done"
  const [iterationFilter, setIterationFilter] = React.useState('')
  const [serviceFilter, setServiceFilter] = React.useState('')
  const [requirementFilter, setRequirementFilter] = React.useState('')
  /* 空列**不**默认收起：收起后就没法把卡拖进空列（探针 ⑥c 当场抓到 target=false）。
     真正的问题不是列多，而是列太宽：8 列 ×160 + 7×12 = 1364px > 可见 1296px，首屏唯一有卡的列被裁到 87px。
     已把列宽收到 152、gap 收到 8（合计 1272px），8 列都能进首屏，空列仍可拖入。 */
  const [hideEmpty, setHideEmpty] = React.useState(false)
  // 列多时默认给可读列宽、横向滚；打开这个把列压到一屏看全（记在本地）
  /* 横向滚动的边缘阴影：列多时让人一眼看出「右边还有列」。 */
  const rowRef = React.useRef(null)
  const [edges, setEdges] = React.useState({ left: false, right: false })
  const syncEdges = event => {
    const el = event?.currentTarget ?? rowRef.current
    if (el === null || el === undefined) return
    const max = el.scrollWidth - el.clientWidth
    setEdges({ left: el.scrollLeft > 4, right: max > 4 && el.scrollLeft < max - 4 })
  }
  React.useEffect(() => {
    syncEdges()
    const onResize = () => syncEdges()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [state.statuses?.length, state.config?.columns])
  const [fitWidth, setFitWidth] = React.useState(() => {
    try {
      const saved = window.localStorage.getItem('studio.boardFit')
      if (saved === '1' || saved === '0') return saved === '1'
    } catch { /* if private mode blocks reading, use the default */ }
    /* 没存过偏好：列多或屏窄时先压成一屏（默认 8 列在 1440 下会横向滚、第 8 列看不全）；
       宽屏且列不多时保持可读列宽。用户勾/取消后记在本地，不再走这里。 */
    const columnCount = Array.isArray(state?.statuses) ? state.statuses.length : 8
    const width = typeof window === 'undefined' ? 0 : window.innerWidth
    // 桌面宽屏才有意义：1280 以下压 8 列会把列压到 100px 出头，宁可横向滚。
    return width >= 1280 && width < 1920 && columnCount * 240 + 120 > width
  })
  const [onlyBlocked, setOnlyBlocked] = React.useState(false)
  const [onlyNoBody, setOnlyNoBody] = React.useState(false)
  // 每列当前渲染到第几张；点「显示更多」一页一页加。
  const [shown, setShown] = React.useState({})
  // 筛选后视角常停在最左边的空列：自动滚到第一个有卡的列（只在开启筛选时做，别打断正常浏览）
  React.useEffect(() => {
    const filtering = query !== '' || expertFilter !== '' || typeFilter !== '' || projectFilter !== '' || iterationFilter !== '' || serviceFilter !== '' || requirementFilter !== '' || onlyBlocked === true || onlyNoBody === true || rootTypeChanged
    if (!filtering) return undefined
    const timer = setTimeout(() => {
      const columns = [...document.querySelectorAll('[data-dsh-studio] [data-board-column]')]
      // 空列里也有一行「暂无任务」，所以要看真正的卡片，不能数子节点
      const first = columns.find(node => (node.querySelectorAll('[data-board-column-body] [data-kanban-card]').length) > 0)
      /* Scroll only the board's own horizontal row. scrollIntoView() scrolls EVERY scrollable ancestor too: inside the HeyMogul outlet that
         pushed the toolbar and the projection bar out of view on load (the filtered Board opened scrolled past its own controls). */
      const row = rowRef.current
      if (first !== undefined && row !== null && row !== undefined && typeof row.scrollBy === 'function') {
        const delta = first.getBoundingClientRect().left - row.getBoundingClientRect().left - 16
        if (Math.abs(delta) > 4) row.scrollBy({ left: delta, behavior: 'smooth' })
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [query, expertFilter, typeFilter, projectFilter, iterationFilter, serviceFilter, requirementFilter, onlyBlocked, onlyNoBody, issueFilter, rootTypeFilter])

  const projects = config.projects ?? []
  const activeProject = projects.find(item => item.id === projectFilter)
  const byStatus = React.useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const map = new Map()
    for (const column of state.statuses) map.set(column.id, [])
    /* Root Type is applied first, so Kanban, Table and the card count all see the same scoped set. */
    for (const task of filterByRootType(state.tasks, rootTypeFilter)) {
      if (onlyBlocked && !isOpenBlocked(task)) continue
      /* 工作台/项目页点进来的问题筛选：判据在 issue-filter.js（与 dashboard.js 的统计同源）。
         以前这块是内联的 if 链，`gateFailed` 读 `task.gate` —— /state 根本没这个字段，
         点「准出被拦」进去永远是空板。 */
      if (!matchesIssue(task, issueFilter)) continue
      if (onlyNoBody && artifactsWithoutBody(task).length === 0) continue
      if (typeFilter !== '' && (task.type ?? 'requirement') !== typeFilter) continue
      if (projectFilter !== '' && task.project !== projectFilter) continue
      if (iterationFilter !== '' && task.iteration !== iterationFilter) continue
      if (serviceFilter !== '' && (task.service ?? '') !== serviceFilter) continue
      if (requirementFilter !== '' && (task.requirementId ?? '') !== requirementFilter) continue
      if (expertFilter !== '' && task.expert !== expertFilter && task.dispatch?.expert !== expertFilter) continue
      if (keyword !== '' && !`${task.title} ${task.requirement} ${task.domain} ${task.id}`.toLowerCase().includes(keyword)) continue
      if (!map.has(task.status)) map.set(task.status, [])
      map.get(task.status).push(task)
    }
    const weight = { urgent: 0, normal: 1, relaxed: 2 }
    for (const list of map.values()) {
      list.sort((left, right) => (weight[left.priority] ?? 1) - (weight[right.priority] ?? 1) || right.updatedAt - left.updatedAt)
    }
    return map
  }, [state, query, expertFilter, typeFilter, projectFilter, iterationFilter, serviceFilter, requirementFilter, onlyBlocked, onlyNoBody, issueFilter, rootTypeFilter])
  const filteredFlat = React.useMemo(() => [...byStatus.values()].flat(), [byStatus])
  const projected = React.useMemo(() => projectBoard(filteredFlat, { projection: columnsOf(state), showCancelled }), [filteredFlat, state?.boardProjection, showCancelled])
  const total = projection ? projected.counts.total : [...byStatus.values()].reduce((sum, list) => sum + list.length, 0)
  const bugCount = [...byStatus.values()].reduce((sum, list) => sum + list.filter(task => task.type === 'bug' && !(projection && task.v8?.cancelled)).length, 0)
  const designPending = state.tasks.filter(task => task.design !== null && task.design !== undefined && task.design.status !== 'approved').length
  /* 口径与宿主一致：未完成且挂阻塞（src/host/blocked.js）。已完成的卡留着标记不算阻塞。 */
  const blockedCount = state.tasks.filter(isOpenBlocked).length
  const noBodyCount = state.tasks.filter(task => artifactsWithoutBody(task).length > 0).length
  const columns = state.statuses.filter(column => !hideEmpty || (byStatus.get(column.id) ?? []).length > 0)
  /* 一张卡都没有时给一条「从零到一」的路，而不是让 8 列各写一句「暂无任务」。
     注意顺序：filtering 必须先声明。以前它写在 boardEmpty 后面，靠 && 短路侥幸不触发 ——
     空看板（新装用户）第一条就为 true，于是去读还没初始化的 filtering：
     `Cannot access 're' before initialization`（issue #6，macOS 桌面版首次打开看板）。 */
  const filtering = query !== '' || expertFilter !== '' || typeFilter !== '' || onlyBlocked || onlyNoBody || projectFilter !== '' || iterationFilter !== '' || serviceFilter !== '' || requirementFilter !== '' || issueFilter !== '' || rootTypeChanged
  /* Counts for the Root Type select are taken over ALL cards in state.tasks (not the project/search-filtered set), so the numbers do not
     move while other filters change and always add up to the 'All root types' count. */
  const rootCounts = rootTypeCounts((state.tasks ?? []).filter(task => !(projection && task.v8?.cancelled)))
  const processRootEmpty = (rootTypeFilter === 'process' || rootTypeFilter === 'campaign') && rootCounts[rootTypeFilter] === 0
  const boardEmpty = (state.tasks ?? []).length === 0 && filtering === false && !processRootEmpty
  /* data-issue-filter 是稳定钩子：探针要能断言「工作台点过来的筛选真的生效了」。 */
  return h('div', { ref: boardRef, className: ROOT, 'data-board': '', 'data-issue-filter': issueFilter },
    /* 闸门关掉时要一眼看见：数据来自 /state.gates（服务端算好的按钮态），不是前端猜配置 */
    (() => {
      const gates = state.gates ?? {}
      const off = []
      if (gates.design !== undefined && gates.design.enabled !== true) off.push('Design gate')
      if (gates.review !== undefined && gates.review.enabled === false) off.push('Review gate')
      if (off.length === 0 || projection) return null
      return h('div', { className: `px-5 pt-1 ${HINT}`, 'data-gate-off': '1' },
        off.join(' / ') + ' off: cards can skip the corresponding review and move on (the Design Gate is off by default in v8; the Human Gate before Done is always on). To enable, go to "Settings → Who owns each column".')
    })(),
    boardEmpty && typeof onCreate === 'function'
      ? h('div', { className: 'px-5 pt-4' },
        h(EmptyState, {
          title: 'No cards yet. Create a card first, then attach requirements, test cases and releases to it.',
          hint: 'The requirement anchors the whole chain: pick one when creating a card and the number is filled in automatically.',
          action: h(Button, { variant: 'primary', size: 'sm', onClick: () => onCreate() }, 'Create your first card'),
        }))
      : null,
    processRootEmpty
      ? h('div', { className: 'px-5 pt-4', 'data-board-root-empty': rootTypeFilter }, h(EmptyState, { title: ROOT_EMPTY[rootTypeFilter] }))
      : null,
    h('div', { className: TOOLBAR, 'data-board-toolbar': '' },
      /* View toggle: a two-button radio group (aria-pressed), first in the toolbar so it never moves when filters appear. */
      h('div', { role: 'group', 'aria-label': 'Board view', className: 'flex flex-none items-center gap-1', 'data-board-view-toggle': view },
        ['kanban', 'table'].map(mode => h(Button, {
          key: mode, className: touch, variant: view === mode ? 'primary' : 'secondary', size: 'xs', 'aria-pressed': view === mode ? 'true' : 'false', 'data-board-view': mode,
          title: mode === 'kanban' ? 'Swimlane columns, drag cards between them' : 'One row per card with lane, job, model, revisions and evidence',
          onClick: () => setView(mode),
        }, mode === 'kanban' ? 'Kanban' : 'Table'))),
      projection && projected.counts.cancelled > 0
        ? h(Button, { className: touch, variant: showCancelled ? 'primary' : 'secondary', size: 'xs', 'aria-pressed': showCancelled ? 'true' : 'false', 'data-board-show-cancelled': showCancelled ? '1' : '0',
          title: 'Cancelled is not Done: cancelled cards keep their evidence and rationale, and are not counted as active work',
          onClick: () => setShowCancelled(value => !value) }, `${showCancelled ? 'Hide' : 'Show'} cancelled (${projected.counts.cancelled})`)
        : null,
      /* Root Type: Projects (pm_project) vs Processes (process). The frozen Slice-7 vocabulary is deliberately not offered. */
      h(SelectField, {
        style: { width: 168, ...(touch ? { minHeight: 44 } : {}) }, value: rootTypeFilter, 'aria-label': 'Root type', 'data-board-root-type': rootTypeFilter,
        title: 'Show the unified Board as Projects or as Processes. Both are the same work-item backend.',
        onChange: event => setRootTypeFilter(event.target.value),
      },
        // the counts are WORK ITEMS under that kind of root (cancelled excluded), not the number of projects / processes / campaigns
        h('option', { value: '' }, projection ? `All root types (${rootCounts.all} items)` : `All root types (${rootCounts.all})`),
        ROOT_TYPES.map(item => h('option', { key: item.id, value: item.id }, projection ? `${item.label} (${rootCounts[item.id]} items)` : `${item.label} (${rootCounts[item.id]})`)),
      ),
      projection && narrowBoard
        ? h(Button, { className: touch, variant: 'secondary', size: 'xs', 'aria-expanded': filtersOpen ? 'true' : 'false', 'aria-controls': 'hm-board-filters', 'data-board-filters-toggle': filtersOpen ? 'open' : 'closed',
          title: 'Search and narrow the cards: project, type, expert and more', onClick: () => setFiltersOpen(value => !value) }, filtersOpen ? 'Hide filters' : 'Filters')
        : null,
      h('div', { id: 'hm-board-filters', className: collapsedFilters ? 'hidden' : (projection && narrowBoard ? 'flex w-full flex-wrap items-center gap-2' : 'contents'), 'data-board-filters': collapsedFilters ? 'collapsed' : 'open' },
      /* 搜索用官方 SearchField：放大镜与清除键都是组件自带的，以前是给普通 Input 用 ::before 画了个假放大镜。 */
      h(SearchField, {
        style: { width: 200 }, value: query, placeholder: 'Search title / requirement / domain / number',
        onChange: event => setQuery(event.target.value),
      }),
      projects.length > 0
        ? h(SelectField, {
          style: { width: 150 }, value: projectFilter,
          onChange: event => { setProjectFilter(event.target.value); setIterationFilter(''); setServiceFilter('') },
        },
          h('option', { value: '' }, `All projects (${projects.filter(item => item.status !== 'archived').length})`),
          projects.map(item => h('option', { key: item.id, value: item.id }, `${item.key ? `${item.key} · ` : ''}${item.name}`)),
        )
        : null,
      activeProject !== undefined && (activeProject.iterations ?? []).length > 0
        ? h(SelectField, {
          style: { width: 132 }, value: iterationFilter,
          onChange: event => setIterationFilter(event.target.value),
        },
          h('option', { value: '' }, 'All iterations'),
          activeProject.iterations.map(item => h('option', { key: item.id, value: item.id }, item.name)),
        )
        : null,
      activeProject !== undefined && (activeProject.services ?? []).length > 0
        ? h(SelectField, {
          style: { width: 150 }, value: serviceFilter,
          onChange: event => setServiceFilter(event.target.value),
        },
          h('option', { value: '' }, `All services (${(activeProject.services ?? []).length})`),
          activeProject.services.map(item => h('option', { key: item.id, value: item.id }, item.name || item.id)),
        )
        : null,
      (state.requirements ?? []).length > 0
        ? h(SelectField, {
          style: { width: 190 }, value: requirementFilter,
          title: 'Show only cards under one requirement (the requirement anchors the whole chain)',
          onChange: event => setRequirementFilter(event.target.value),
        },
          h('option', { value: '' }, `All requirements (${(state.requirements ?? []).length})`),
          (state.requirements ?? []).map(item =>
            h('option', { key: item.id, value: item.id }, `${item.code || item.id} ${item.title}`)),
        )
        : null,
      h(SelectField, {
        style: { width: 108 }, value: typeFilter,
        onChange: event => setTypeFilter(event.target.value),
      },
        h('option', { value: '' }, 'All types'),
        ['requirement', 'bug', 'design', 'dev', 'test', 'ops'].map(value =>
          h('option', { key: value, value }, TYPE_LABEL[value] ?? value)),
      ),
      h(SelectField, {
        style: { width: 158 }, value: expertFilter,
        onChange: event => setExpertFilter(event.target.value),
      },
        h('option', { value: '' }, 'All experts'),
        experts.filter(expert => expert.enabled !== false).map(expert =>
          h('option', { key: expert.id, value: expert.id }, expert.name)),
      ),
      projection ? null : h('label', { className: LABEL_ROW },
        h(CheckField, { checked: hideEmpty, onChange: event => setHideEmpty(event.target.checked) }),

        h('span', {}, 'Hide empty columns'),
      ),
      projection ? null : h('label', {
        className: LABEL_ROW,
        title: 'Squeeze columns to fit one screen: faster than horizontal scrolling when there are many columns, at the cost of card titles wrapping',
      },
        h(CheckField, {
          checked: fitWidth,
          onChange: event => {
            const next = event.target.checked
            setFitWidth(next)
            try { window.localStorage.setItem('studio.boardFit', next ? '1' : '0') } catch { /* ignore write failures in private mode */ }
          },
        }),
        h('span', {}, 'Fit width'),
      ),
      blockedCount > 0
        ? h('label', {
          className: LABEL_ROW_WARN,
          title: 'Show only cards marked as blocked (they stay in their column until someone decides how to continue)',
        },
          h(CheckField, { checked: onlyBlocked, onChange: event => setOnlyBlocked(event.target.checked) }),
          h('span', {}, `Blocked only ${blockedCount}`),
        )
        : null,
      noBodyCount > 0
        ? h('label', {
          className: LABEL_ROW_WARN,
          title: 'Show only cards with deliverables but no body text (the Drive document has just a title, which is as good as undelivered)',
        },
          h(CheckField, { checked: onlyNoBody, onChange: event => setOnlyNoBody(event.target.checked) }),
          h('span', {}, `Missing body only ${noBodyCount}`),
        )
        : null,
      h(Button, { variant: 'secondary', size: 'xs', 'data-action': 'import-spec', title: 'Import cards from a Markdown spec (.md) or a .zip of specs', onClick: () => setImporting(true) }, 'Import Spec'),
      importing ? h(ImportSpecDialog, { state, onClose: () => setImporting(false), onImported: onChanged }) : null,
      filtering
        ? h(Button, {
          variant: 'secondary', size: 'xs',
          onClick: () => { setRootTypeFilter(baseRootType); setQuery(''); setExpertFilter(''); setTypeFilter(''); setOnlyBlocked(false); setOnlyNoBody(false); setProjectFilter(''); setIterationFilter(''); setServiceFilter(''); setRequirementFilter(''); setIssueFilter('') },
        }, 'Clear filters')
        : null,
      h('span', { className: STAT, 'data-board-stat': '' },
        `${ISSUE_LABEL[issueFilter] ? ISSUE_LABEL[issueFilter] + ' · ' : ''}${total} cards${projection && showCancelled && projected.counts.cancelled > 0 ? ` + ${projected.counts.cancelled} cancelled (shown, not counted)` : ''} · `),
      /* 这两个数是最该点得动的筛选，以前是纯文本。 */
      designPending > 0 ? h('button', { className: STAT + ' hover:underline', 'data-board-stat-link': 'designPending', onClick: () => setIssueFilter('designPending') }, `${designPending} design(s) pending review`) : null,
      bugCount > 0 ? h('button', { className: STAT + ' hover:underline', 'data-board-stat-link': 'bug', onClick: () => setIssueFilter('bug') }, `${bugCount} bug(s)`) : h('span', { className: STAT }, projection ? `${projected.columns.length} columns` : `${columns.length} columns`),
      ),
    ),
    view === 'table'
      ? h(BoardTable, {
        tasks: projection
          ? projected.columns.flatMap(column => column.tasks).concat(showCancelled ? projected.cancelled.tasks : [])
          : (state.statuses ?? []).flatMap(column => byStatus.get(column.id) ?? []),
        state, onOpen,
        emptyHint: processRootEmpty ? ROOT_EMPTY[rootTypeFilter] : (filtering ? 'No cards match the current filters.' : 'No cards yet.'),
      })
      : projection
        ? h(ProjectedKanban, {
          state, tasks: filteredFlat, showCancelled, onOpen, onChanged, config,
          onPickRequirement: id => setRequirementFilter(current => (current === id ? '' : id)),
          onPickProject: id => { setProjectFilter(current => (current === id ? '' : id)); setIterationFilter('') },
        })
        : h('div', { className: 'relative flex min-h-0 min-w-0 flex-1' },
    h('div', {
      ref: rowRef,
      className: BOARD_ROW,
      'data-fit': fitWidth ? '1' : '0',
      tabIndex: 0,
      'aria-label': 'Board columns, scroll horizontally or use the arrow keys',
      onScroll: syncEdges,
      onKeyDown: event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          event.currentTarget.scrollBy({ left: event.key === 'ArrowRight' ? 240 : -240, behavior: 'smooth' })
        }
      },
    },
      columns.map(column => {
        const tasks = byStatus.get(column.id) ?? []
        const owner = ownerLabel(config, config.columns?.[column.id])
        const roleAccent = COLUMN_ACCENT[column.id] ?? ROLE_ACCENT[column.role] ?? ''
        return h('div', {
          className: `${COLUMN_BASE} ${fitWidth ? COLUMN_FIT : COLUMN_FIXED} ${roleAccent}`.trim(), key: column.id,
          'data-col': column.id, 'data-board-column': column.id, 'data-role': column.role,
          onDragOver: event => { event.preventDefault(); if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'; event.currentTarget.setAttribute('data-drag-over', '1') },
          onDragLeave: event => event.currentTarget.removeAttribute('data-drag-over'),
          onDrop: event => { event.preventDefault(); event.currentTarget.removeAttribute('data-drag-over'); const id = event.dataTransfer === null ? '' : event.dataTransfer.getData('text/plain'); if (id === '' || id === undefined) return; /* Dropping back into the original column is a no-op: it must not count as an advance -- that would rerun the design/review/exit gates (asking for an override) and clear the blocked mark. */ const moved = state.tasks.find(task => task.id === id); if (moved !== undefined && moved.status === column.id) return; const wip = Number(config.columns?.[column.id]?.wip) || 0; /* Judge WIP by the **full** task count: byStatus is the filtered result, and counting it would let filters bypass the limit */
            const filled = state.tasks.filter(task => task.status === column.id).length; if (wip > 0 && filled >= wip) { toast(`"${column.label}" has reached its WIP limit of ${wip}; move cards forward first`, 'error'); return } void onMove(id, column.id) },
        },
          h('div', { className: COLUMN_HEAD },
            h('div', { className: 'flex min-w-0 flex-1 items-center gap-2' },
              h('span', { className: COLUMN_TITLE }, column.label),
              (() => {
                const wip = Number(config.columns?.[column.id]?.wip) || 0
                const over = wip > 0 && tasks.length > wip
                return h('span', { className: COLUMN_COUNT, 'data-wip-count': '', 'data-zero': tasks.length === 0 ? '1' : '0', 'data-over': over ? '1' : '0', onClick: event => { event.stopPropagation(); if (typeof onWip === 'function') onWip(column.id, wip) }, title: wip > 0 ? `WIP limit ${wip}, currently ${tasks.length}${over ? ' (over the limit, clear some before adding more)' : ''}` : 'No WIP limit set for this column' }, wip > 0 ? `${tasks.length}/${wip}` : String(tasks.length))
              })(),
            ),
          ),
          h('div', { className: COLUMN_OWNER, 'data-col-owner': '', 'data-empty': owner.length === 0 ? '1' : '0', title: 'Default owner of this column: takes over once a card moves here' },
            h('span', { className: owner.length === 0 ? 'min-w-0 truncate rounded-full border border-dashed border-separator-border px-2' : 'min-w-0 truncate rounded-full bg-background-secondary-default px-2' },
              owner.length === 0
                ? (tasks.length > 0 ? `No owner configured · ${tasks.length} card(s) will not be auto-dispatched` : 'No owner configured')
                : owner),
          ),
          h('div', { className: COLUMN_BODY, 'data-board-column-body': '' },
            tasks.length === 0
              ? h(EmptyState, {
                /* 从工作台 KPI 点进来时最容易误会：KPI 说「停摆 1 张」，看板却每列都空。
                   两侧现在取同一份判定（同一个 stalledCtx），刚处理掉的卡会立刻消失——把这句写出来。 */
                title: issueFilter !== ''
                  ? `No "${ISSUE_LABEL[issueFilter] ?? issueFilter}" cards`
                  : (query !== '' || expertFilter !== '' ? 'No matching cards' : 'No tasks yet'),
                hint: issueFilter !== '' ? 'Cards you just handled disappear from here immediately; click the × above to clear the filter and see all cards' : undefined,
              })
              : tasks.slice(0, shown[column.id] ?? COLUMN_PAGE).map(task => h(Card, {
                  key: task.id,
                  task,
                  onOpen,
                  config,
                  requirements: state.requirements ?? [],
                  onPickRequirement: id => setRequirementFilter(current => (current === id ? '' : id)),
                  onPickProject: id => { setProjectFilter(current => (current === id ? '' : id)); setIterationFilter('') },
                })),
            tasks.length > (shown[column.id] ?? COLUMN_PAGE)
              ? h('div', { className: 'pt-1' },
                h(Button, {
                  variant: 'ghost', size: 'xs',
                  onClick: () => setShown(previous => ({ ...previous, [column.id]: (previous[column.id] ?? COLUMN_PAGE) + COLUMN_PAGE })),
                }, `Show more (+${tasks.length - (shown[column.id] ?? COLUMN_PAGE)})`))
              : null,
          ),
        )
      }),
    ),
      edges.left ? h('div', {
        className: 'pointer-events-none absolute inset-y-0 left-0 w-8',
        style: { background: 'linear-gradient(to right, var(--color-background-primary-default), transparent)' },
        'data-board-fade': 'left',
      }) : null,
      edges.right ? h('div', {
        className: 'pointer-events-none absolute inset-y-0 right-0 w-8',
        style: { background: 'linear-gradient(to left, var(--color-background-primary-default), transparent)' },
        'data-board-fade': 'right',
      }) : null,
    ),
  )
}

  return Board
}
