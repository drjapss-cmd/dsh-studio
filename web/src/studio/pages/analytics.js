/* Page-level components lifted out of client.src.js; shared handles come from the studio context. */

import { client } from '../context.js'
import { BurnChart, ProgressField } from '../charts.js'
import { fmtElapsed, fmtTime } from '../format.js'
import { StatCard, ChartCard, BarRow } from '../../boardui/chart-card'
import { TaskList, TaskRow } from '../../boardui/task-list'
import { Button, Select } from '../../boardui/index'
import { EmptyState } from '../../boardui/empty-state'
import { ContextStats } from '../context-stats.js'
import { Meter } from '../../components/base/meter/meter'
import { PAGE, PANEL, PANEL_HEAD, PANEL_BODY, STICKY } from './layout.js'

/* 分类色只用 BoardUI 的 chart token（浅/深主题各自一套），不再写死 hex。 */
const CTX_COLORS = ['var(--color-chart-1)', 'var(--color-chart-2)', 'var(--color-chart-3)', 'var(--color-chart-4)', 'var(--color-chart-5)']
const CTX_NUM = { width: 56, textAlign: 'right', fontSize: 12, flexShrink: 0 }
const CTX_ROW = 'flex min-w-0 cursor-pointer items-center gap-3 border-t border-separator-border py-2'
const CTX_DETAIL = 'flex min-w-0 flex-col gap-2 border-t border-dashed border-separator-border px-2 pb-3 pt-2'
const CTX_STACK = { display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', background: 'var(--color-separator-border)', margin: '4px 0 10px' }
const CTX_LEGEND = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 16px', fontSize: 12 }
const CTX_CHIP = 'flex min-w-[84px] flex-col gap-1 rounded-lg border border-separator-border bg-background-primary-default px-3 py-2'

/* 页面级样式：全部走 BoardUI token + Tailwind 工具类（4px 档位）。 */
/* [&>*]:shrink-0 —— 纵向 flex 默认会压缩子项：内容高于视口时每个分区被压扁，
   而分区自己 overflow-hidden，里面的内容就被裁掉（工作台出现「空条」的根因）。 */
/* 正文用 text-secondary：text-tertiary 在浅色只有 2.58:1、深色 1.94:1，正文读不清（UI 评审 P0-2）。 */
const HINT = 'text-caption-1-regular text-text-secondary'
/* px-4：面板标题与正文都在 16px 处，分区标题以前贴边，每个分区都错一格左轨。 */
const SECTION = 'mt-4 flex flex-wrap items-baseline gap-2 border-t border-separator-border px-4 pt-3 text-body-2-medium text-text-secondary'
const FOOT = 'mt-2 border-t border-separator-border pt-2 text-caption-1-regular text-text-secondary'
const KV = 'flex items-baseline justify-between gap-3 border-b border-separator-border py-1 text-body-2-regular last:border-b-0'
const ROW = 'flex min-w-0 flex-wrap items-center gap-2'
const GRID = 'grid grid-cols-1 gap-3 xl:grid-cols-12'
/* 告警线只有这一份：结论条与 KPI 卡的标红以前各写一次（还写得不一致——自动化率只有结论条判、
   卡片从不标红）。目标区间也放这里，文案里的「目标 40–70%」与判定用同一组数。 */
const ALARM = {
  coverage: { below: 0.6, target: '≥60%', label: 'Executable test case coverage' },
  rework: { above: 0.3, target: '≤30%', label: 'Rework rate' },
  gate: { below: 0.3, above: 0.9, target: '40–70%', label: 'First-pass acceptance rate' },
  automation: { below: 0.5, target: '≥50%', label: 'Automation rate' },
}
/* 判定用**未取整的值**；显示值恰好落在告警线上（如 89.7% 显示成 90%）时补一位小数，
   否则会出现「界面上写着 90%，却不在告警里」的自相矛盾。 */
function alarmText(value, rule) {
  if (value === null || value === undefined) return '—'
  const percent = value * 100
  const rounded = Math.round(percent)
  const onLine = (rule.above !== undefined && rounded === Math.round(rule.above * 100))
    || (rule.below !== undefined && rounded === Math.round(rule.below * 100))
  return onLine ? percent.toFixed(1) + '%' : rounded + '%'
}
function alarmHit(value, rule) {
  if (value === null || value === undefined) return false
  if (rule.above !== undefined && value > rule.above) return true
  if (rule.below !== undefined && value < rule.below) return true
  return false
}
const KPI_GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5'
/* 四张卡就别用五列：以前右侧空出一整格（面板宽 20%），看着像少渲染了一张。 */
const KPI_GRID_4 = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4'

export function AnalyticsPage({ state, onOpenTask, onFixPrices }) {
  const { h, React, api, ChipField } = client()
  const [days, setDays] = React.useState(30)
  /* 效能页分区：总览 / 交付效率 / AI 与成本 / 上下文。只切显示，数据仍一次加载。 */
  const [pane, setPane] = React.useState('overview')
  /* 切分区时把内容区滚回顶部：长页面里页签会被滚出视野，换了分区不滚回看起来像没反应。 */
  const pageRef = React.useRef(null)
  const [project, setProject] = React.useState('')
  const [data, setData] = React.useState(null)
  const [error, setError] = React.useState(null)
  /* 次数据（负载/燃尽/成本/质量）以前 catch(()=>{})，接口一挂就显示成「还没有数据」。
     现在记下失败原因，在页面上和「真的没数据」分开说。 */
  const [secondaryError, setSecondaryError] = React.useState(null)
  const [secondaryLoading, setSecondaryLoading] = React.useState(true)
  const [load, setLoad] = React.useState(null)
  const [burn, setBurn] = React.useState(null)
  const [costs, setCosts] = React.useState(null)
  // 价目表行数：/costs 的 budget 里带着 config.costs.prices —— 就是设置页里维护的那张表。
  const priceCount = Array.isArray(costs?.budget?.prices) ? costs.budget.prices.length : 0
  const [quality, setQuality] = React.useState(null)
  // 上下文洞察：每个专家的窗口占用峰值 / 回合 / 工具调用 / 重试（读会话日志，不额外花 token）
  const [contexts, setContexts] = React.useState(null)
  /* 上下文接口失败要单独记：以前被 catch 成空 rows，界面显示「还没有专家会话记录」——
     把「读不到」说成「没有数据」，排查方向全错。 */
  const [contextsError, setContextsError] = React.useState(null)
  /* 这台机器有没有上下文压缩后端：没有的话要明说，不能让「点了没反应」（issue #243）。 */
  const [compaction, setCompaction] = React.useState(null)
  const [ctxDetail, setCtxDetail] = React.useState(null)
  const [ctxOpen, setCtxOpen] = React.useState('')
  // 同一个专家可能有多个会话（同卡重派、换卡）：记住当前在看哪一个，换会话时重取
  const [ctxSession, setCtxSession] = React.useState('')
  // 折线：每轮 input+cacheRead 的相对高度（0-56 的 viewBox）
  const trendPointsOf = (trend) => {
    const list = Array.isArray(trend) ? trend : []
    if (list.length === 0) return ''
    const max = Math.max(1, ...list)
    return list.map((value, index) => `${(index / Math.max(1, list.length - 1)) * 560},${56 - (value / max) * 50}`).join(' ')
  }
  const openContext = async (expert, session = '') => {
    if (ctxOpen === expert && ctxSession === session) { setCtxOpen(''); setCtxSession(''); return }
    setCtxOpen(expert)
    setCtxSession(session)
    setCtxDetail(null)
    try {
      setCtxDetail(await api('/contexts/session', session === '' ? { expert } : { expert, session }))
    } catch (cause) {
      setCtxDetail({ ok: false, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }

  React.useEffect(() => {
    let alive = true
    /* 上下文接口挂了不该被说成「还没有会话记录」：错误与空态分开显示。 */
    api('/agents').then(out => { if (alive) setCompaction(out?.compaction ?? null) }).catch(() => {})
    api('/contexts', { project, days })
      .then(out => { if (alive) { setContexts(out); setContextsError(null) } })
      .catch(cause => {
        if (!alive) return
        setContexts({ rows: [], totals: { experts: 0, sessions: 0, peak: 1 } })
        setContextsError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => { alive = false }
  }, [state.revision])

  React.useEffect(() => {
    let alive = true
    const withProject = path => project === '' ? path : `${path}${path.includes('?') ? '&' : '?'}project=${encodeURIComponent(project)}`
    api(`/analytics?days=${days}${project === '' ? '' : `&project=${encodeURIComponent(project)}`}`)
      .then(out => { if (alive) { setData(out.analytics); setError(null) } })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)) })
    setSecondaryLoading(true)
    /* 四个次数据各取各的：以前用 Promise.all，一个接口挂了（例如价目表没配、会话日志读不到）
       整块负载/燃尽/成本/质量全空。现在分开收，失败的那一块单独说明，其余照常显示。 */
    const failed = []
    const settle = (path, apply) => api(path)
      .then(out => { if (alive) apply(out) })
      .catch(cause => { failed.push(`${path.split('?')[0]}: ${cause instanceof Error ? cause.message : String(cause)}`) })
    Promise.all([
      settle(withProject('/workload'), out => setLoad(out.workload ?? null)),
      settle(withProject('/burndown?days=14'), out => setBurn(out.burndown ?? null)),
      settle(withProject('/costs'), out => setCosts({ ...(out.costs ?? {}), budget: out.budget ?? null, usage: out.usage ?? null, scope: out.scope ?? null })),
      settle(withProject('/quality'), out => setQuality(out.quality ?? null)),
    ])
      .then(() => { if (alive) setSecondaryError(failed.length === 0 ? null : `${failed.length} failed to load: ${failed.join('; ')}`) })
      .finally(() => { if (alive) setSecondaryLoading(false) })
    return () => { alive = false }
  }, [days, project, state.revision])

  if (error !== null) return h('div', { className: PAGE, 'data-analytics-page': '' }, h('div', { className: 'text-caption-1-regular text-text-error-primary' }, error))
  if (data === null) return h('div', { className: PAGE + ' text-body-2-regular text-text-tertiary', 'data-analytics-page': '' }, 'Calculating…')

  const pct = value => `${Math.round((value ?? 0) * 100)}%`
  /* 一位小数的百分比：3065/3069 = 99.87%，四舍五入成 100% 会让人以为全过（评审 P2-10）。 */
  const pct1 = value => `${(Number(value ?? 0) * 100).toFixed(1)}%`
  /* 内置岗位 id → 中文名：名单里没有配置过的专家 id（product / dev…）不该原样露出来。 */
  const ROLE_LABEL_OF = { product: 'Product Manager', architect: 'Architect', dev: 'Developer', qa: 'QA Engineer', ops: 'Ops Engineer' }
  const expertNameOf = expert => {
    const known = (state.config.experts ?? []).find(item => item.id === expert)
    if (known !== undefined) return String(known.name ?? expert)
    return ROLE_LABEL_OF[expert] ?? expert
  }
  /* 条形图里的停留统一用「天」一位小数：混着「1.8 小时 / 1.4 天」时，条长没法比较（评审 P0-1）。 */
  const fmtDays = days => (Math.round((Number(days) || 0) * 10) / 10).toFixed(1) + ' days'
  const fmtSpan = value => {
    const days = Number(value) || 0
    if (days <= 0) return '0'
    if (days * 1440 < 60) return `${Math.max(1, Math.round(days * 1440))} min`
    if (days < 1) return `${(days * 24).toFixed(1)} h`
    return `${days.toFixed(1)} days`
  }
  // KPI 方块换成我们自己写的 StatCard（BoardUI 的 stats 卡是 Pro，按公开行为自研）
  const kpi = (label, value, hint, warn) => h(StatCard, { label, value, hint, warn: warn === true })
  /* 强制放行：门禁说不行、有人（或某个 agent）硬推的每一次。
     这些不是 bug，是必须被看见的例外 —— 以前只写进 history 一句话，效能页完全看不到。 */
  const ov = data.overrides ?? { total: 0, cards: 0, requirements: 0, noReason: 0, byPerson: [], list: [] }
  /* 自动化率：已交付需求里「一次人工介入都没有」的占比。没人介入不代表质量好，但它是产品定义第 13 条。 */
  const au = data.automation ?? { rate: null, untouched: 0, delivered: 0, perRequirement: [] }
  const gate = data.gate ?? { cards: 0, firstPass: 0, rate: null, bounced: [] }
  const dispatchData = data.dispatch ?? { weeks: [], latest: 0, target: 15, meetsTarget: false, average: 0 }
  const delivery = data.delivery ?? { count: 0, medianDays: null, avgDays: null, rows: [] }

  const cycleTotal = (data.cycle.buckets ?? []).reduce((sum, bucket) => sum + bucket.count, 0)
  const peak = Math.max(1, ...(data.throughput ?? []).map(point => point.count), ...(data.cycle.buckets ?? []).map(bucket => bucket.count))
  const maxDwell = Math.max(0.001, ...(data.columns ?? []).map(column => column.avgDays))
  // 面板底部的小注：把每块面板补满（等高栅格里不会被撑出一片空白），顺带给一句「所以呢」
  const slowestColumn = (data.columns ?? []).reduce((best, column) => (best === null || column.avgDays > best.avgDays ? column : best), null)
  /* 「最慢那一列占全链路多少」：比绝对值更能说明瓶颈（评审 P0-1）。 */
  const dwellTotal = (data.columns ?? []).reduce((sum, column) => sum + (Number(column.avgDays) || 0), 0)
  const dwellShare = slowestColumn === null || dwellTotal <= 0 ? 0 : Math.round((slowestColumn.avgDays / dwellTotal) * 100)
  const done14 = (data.throughput ?? []).reduce((sum, point) => sum + point.count, 0)
  /* 柱子是后端按 min(days,14) 出的：标题与日均都得跟柱子的数量走，不能写死 14。 */
  const throughputDays = (data.throughput ?? []).length || Math.min(days, 14)
  const enabledExperts = (load?.experts ?? []).filter(item => item.enabled)
  const loadOpen = enabledExperts.reduce((sum, item) => sum + item.open, 0)
  const loadOverdue = enabledExperts.reduce((sum, item) => sum + (item.overdue ?? 0), 0)
  const burnSeries = burn?.series ?? []
  const burnTail = burnSeries.length === 0 ? null : burnSeries[burnSeries.length - 1]
  const projectOptions = [
    { value: '', label: 'All projects' },
    ...(state.config.projects ?? []).map(item => ({ value: item.id, label: `${item.key ? `[${item.key}] ` : ''}${item.name}` })),
  ]
  const dayOptions = [
    { value: '7', label: 'Last 7 days' },
    { value: '30', label: 'Last 30 days' },
    { value: '90', label: 'Last 90 days' },
  ]

  // 上下文洞察面板：数据已经算好，这里只负责画（内联样式，避免再引一套 CSS）
  /* 专家名：会话目录里只有 id（architect / expert-xxxx），界面要的是名册里的中文名。
     名册里查不到就退回 id —— 不能因为没配专家就把这一行显示成空。 */
  const expertLabelOf = (name, id) => {
    const label = String(name ?? '').trim()
    const key = String(id ?? '').trim()
    if (label === '' || label === key) return key
    return label + ' (' + key + ')'
  }
  const renderContextDetail = (row) => {
    if (ctxDetail === null) return h('div', { className: `${HINT} ${CTX_DETAIL}` }, 'Calculating the context composition of this session…')
    if (ctxDetail.ok !== true) return h('div', { className: `${HINT} ${CTX_DETAIL}` }, ctxDetail.error ?? 'Unable to read')
    /* 宿主侧现在会给完整画像（Token 统计 / 耗时 / 当前上下文 / 时间线 / 浏览器 / 事件）；
       老接口只有 breakdown 时退回下面那套四类体积占比，不让页面变空。 */
    if (ctxDetail.profile !== null && ctxDetail.profile !== undefined) {
      /* 卡号查不到（卡被删了 / 这是无卡会话）时退回 taskId：至少要能看出这次会话是从哪张卡派出来的。 */
      const taskCode = String(ctxDetail.taskCode ?? '')
      const taskTitle = String(ctxDetail.taskTitle ?? '')
      const taskId = String(ctxDetail.taskId ?? '')
      const taskLabel = taskCode === '' && taskTitle === ''
        ? (taskId === '' ? '' : 'Card ' + taskId)
        : `Card ${taskCode === '' ? '' : taskCode + ' '}${taskTitle}`.trim()
      return h('div', { className: CTX_DETAIL }, h(ContextStats, {
        profile: ctxDetail.profile,
        expertLabel: expertLabelOf(ctxDetail.expertName ?? row?.expertName, ctxDetail.expert ?? row?.expert),
        taskLabel,
        options: Array.isArray(ctxDetail.options) ? ctxDetail.options : [],
        onPick: sessionId => { void openContext(String(ctxDetail.expert ?? row?.expert ?? ''), String(sessionId ?? '')) },
      }))
    }
    const data = ctxDetail.breakdown ?? {}
    const parts = Array.isArray(data.parts) ? data.parts : []
    const head = 'Latest session ' + fmtTime(Math.round(data.at)) + ' · peak ' + Math.round(data.peak / 1000) + 'k / window ' + Math.round((data.window ?? 0) / 1000) + 'k (' + (data.percent ?? 0) + '%) · about ' + Math.round(data.approxTokens / 1000) + 'k tokens overall'
    const stack = h('div', { style: CTX_STACK }, parts.map((part, index) => h('span', { key: part.key, title: part.label + ' ' + part.percent + '%', style: { width: Math.max(part.percent, 0.5) + '%', background: CTX_COLORS[index % CTX_COLORS.length] } })))
    const legend = h('div', { style: CTX_LEGEND }, parts.map((part, index) => h('div', { key: part.key, style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h('span', { style: { width: 8, height: 8, borderRadius: 2, flexShrink: 0, background: CTX_COLORS[index % CTX_COLORS.length] } }),
      h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, part.label),
      h('span', { style: { width: 34, textAlign: 'right' } }, part.percent + '%'),
      h('span', { className: HINT, style: { width: 58, textAlign: 'right' } }, Math.round(part.chars / 1000) + 'k chars'))))
    const trend = Array.isArray(data.trend) ? data.trend : []
    const drops = Array.isArray(data.drops) ? data.drops : []
    // 压缩点：曲线掉下去的那一轮画一条竖虚线 + 一个点，标出掉了多少
    const marks = drops.map((drop, index) => h('line', {
      key: 'drop-' + index,
      x1: (drop.index / Math.max(1, trend.length - 1)) * 560,
      y1: 0,
      x2: (drop.index / Math.max(1, trend.length - 1)) * 560,
      y2: 56,
      stroke: 'var(--color-status-yellow-text)',
      strokeWidth: 1,
      strokeDasharray: '3 3',
      vectorEffect: 'non-scaling-stroke',
    }))
    const trendSummary = trend.length === 0
      ? 'Context usage trend: no data yet'
      : `Context usage trend: last ${trend.length} sessions, peak usage ${Math.round(Math.max(...trend) / 1000)}k tokens`
    const chart = h('svg', {
      style: { display: 'block', width: '100%', height: 52 },
      viewBox: '0 0 560 60',
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': trendSummary,
    },
      h('title', null, trendSummary),
      h('polygon', { points: '0,60 ' + trendPointsOf(trend) + ' 560,60', fill: CTX_COLORS[0], opacity: 0.12 }),
      h('polyline', { points: trendPointsOf(trend), fill: 'none', stroke: CTX_COLORS[0], strokeWidth: 1.6, vectorEffect: 'non-scaling-stroke' }),
      marks)
    const engine = ctxDetail.engine ?? null
    const engineLine = engine === null
      ? null
      : h('div', { className: HINT, style: { marginTop: 4 } }, 'Engine metering (taken from host tokenMeasurement at dispatch end): total ' + Math.round(engine.total / 1000) + 'k · input ' + Math.round(engine.input / 1000) + 'k · cache read ' + Math.round(engine.cacheRead / 1000) + 'k · output ' + Math.round(engine.output / 1000) + 'k')
    return h('div', { className: CTX_DETAIL }, h('div', { className: HINT, style: { marginBottom: 8 } }, head), stack, legend, engineLine,
      h('div', { className: HINT, style: { margin: '10px 0 2px' } }, 'Context growth per round'), chart,
      h('div', { className: HINT }, trend.length + ' samples · ' + (drops.length === 0 ? 'no compaction throughout' : 'compacted ' + drops.length + ' times (dashed lines dropped ' + drops.map(drop => drop.drop + '%').join(' / ') + ')')))
  }
  const renderContextRow = (row) => {
    const share = Math.max(2, Math.round((row.peak / Math.max(1, contexts?.totals?.peak ?? 1)) * 100))
    const open = ctxOpen === row.expert
    const expertName = String(row.expertName ?? '').trim()
    const named = expertName !== '' && expertName !== row.expert
    // 老会话可能没有 session/title：退回「卡 <taskId>」，总比只显示一串模型名强
    const latestTitle = String(row.latestTitle ?? '').trim()
      || (String(row.latestTaskId ?? '').trim() === '' ? '' : 'Card ' + row.latestTaskId)
    const main = h('div', { onClick: () => void openContext(row.expert), className: CTX_ROW },
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { fontWeight: 600, fontSize: 13 } },
          named ? expertName + ' ' : null,
          h('span', { style: named ? { fontWeight: 400, opacity: 0.7 } : null, 'data-context-expert-id': row.expert }, row.expert)),
        h('div', { className: HINT, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: latestTitle },
          (latestTitle === '' ? '' : latestTitle + ' · ') + (row.model === '' ? 'Unknown model' : row.model) + ' · ' + row.sessions + ' sessions · latest ' + fmtTime(Math.round(row.lastAt)))),
      h('div', { style: { width: 130, height: 6, background: 'var(--color-separator-border)', borderRadius: 3, overflow: 'hidden', flexShrink: 0 } },
        h('span', { style: { display: 'block', height: '100%', width: Math.max(2, row.percent) + '%', background: row.percent >= 80 ? 'var(--color-status-rose-text)' : 'var(--color-accent-500)' } })),
      h('div', { style: CTX_NUM }, Math.round(row.peak / 1000) + 'k'),
      h('div', { style: { ...CTX_NUM, width: 44, color: row.percent >= 80 ? 'var(--color-status-rose-text)' : 'inherit' } }, (row.window > 0 ? row.percent + '%' : '—')),
      h('div', { style: { ...CTX_NUM, color: row.retries > 100 ? 'var(--color-status-yellow-text)' : 'inherit' } }, 'Retries ' + row.retries),
      h('div', { style: { ...CTX_NUM, color: row.alert === '' ? 'inherit' : 'var(--color-status-yellow-text)' } }, 'Tools ' + row.toolShare + '%'),
      h('div', { style: { width: 12, textAlign: 'right', fontSize: 11, opacity: 0.6 } }, open ? '▲' : '▼'))
    return h('div', { key: row.expert }, main, open ? renderContextDetail(row) : null)
  }
  const renderContextPanel = () => {
    const totals = contexts?.totals ?? {}
    const rows = Array.isArray(contexts?.rows) ? contexts.rows : []
    const head = h('div', { className: PANEL_HEAD }, 'Context Insights (per Expert)',
      h('span', { className: HINT, style: { marginLeft: 'auto' } }, contexts === null
        ? 'Reading session logs…'
        : 'Open a row to see token stats / duration stats / current context / timeline / injection events'))
    const chip = (label, text, warn) => h('div', { className: CTX_CHIP },
      h('span', { className: HINT, style: { fontSize: 11 } }, label),
      h('span', { style: { fontSize: 15, fontWeight: 600, color: warn ? 'var(--color-status-rose-text)' : 'inherit' } }, text))
    const kpis = h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', paddingBottom: 10 } },
      chip('Experts', String(totals.experts ?? 0)), chip('Sessions', String(totals.sessions ?? 0)),
      chip('Max window', Math.round((totals.peak ?? 0) / 1000) + 'k', false),
      chip('Max usage', (totals.percent ?? 0) + '%', (totals.percent ?? 0) >= 80),
      chip('Bloated by tools', String(totals.alerts ?? 0), (totals.alerts ?? 0) > 0))
    const body = contexts === null ? h('div', { className: HINT }, 'Reading session logs…')
      : contextsError !== null ? h('div', { className: 'text-caption-1-regular text-text-error-primary', 'data-contexts-error': '' }, `Unable to read session logs: ${contextsError} (this does not mean "no data"; the API or logs could not be read)`)
        : rows.length === 0 ? h('div', { className: HINT }, 'No Expert session records yet.')
          : h('div', null, kpis, h('div', {
            className: 'flex min-w-0 items-center gap-3 pb-1 ' + HINT,
            'data-context-cols': '',
            'aria-hidden': 'true',
          },
            h('span', { style: { flex: 1, minWidth: 0 } }, 'Expert · latest session'),
            h('span', { style: { width: 130, flexShrink: 0 }, 'data-context-col': 'bar' }, 'Usage share'),
            h('span', { style: { ...CTX_NUM, textAlign: 'right' } }, 'Peak'),
            h('span', { style: { ...CTX_NUM, width: 44, textAlign: 'right' } }, 'Usage'),
            h('span', { style: { ...CTX_NUM, textAlign: 'right' } }, 'Retries'),
            h('span', { style: { ...CTX_NUM, textAlign: 'right' } }, 'Tool share'),
            h('span', { style: { width: 12 } }, '')), rows.map(renderContextRow))
    const compactionNote = compaction !== null && compaction.present !== true
      ? h('div', { className: 'rounded-lg border border-separator-border bg-background-secondary-default px-3 py-2 text-body-2-regular text-text-primary', 'data-compaction-missing': '' },
        'This machine has no context compaction backend installed: long sessions will hit the limit and the compact button has no effect.',
        h('div', { className: HINT }, 'Install the official dsh context compaction plugin (compaction-basic), or switch to a dsh version with compaction; for sessions that are already full, start a new generation - the memory lives on the card (handoff + deliverables + recent comments).'))
      : null
    return h('div', { className: `${PANEL}`, 'data-analytics-panel': 'context' }, head, h('div', { className: PANEL_BODY }, compactionNote, body))
  }

  /* 「返工最多的卡」是质量指标，不是成本：以前它落在「成本」页签里，团队找卡点时没人会去那儿翻。 */
  const renderReworkPanel = () => (
      h('div', { className: 'xl:col-span-12' },
        h(TaskList, {
          title: 'Most reworked cards',
          aside: `${data.rework.reviewRework} sent back from review · ${data.rework.testRework} sent back from test`,
          empty: 'No cards have moved backward. Nice.',
        },
          /* 三栏：标题 / 打回次数（排名的依据，以前是行里最小的灰字）/ 动作；整行可点，不再让 8 个同样的
             蓝按钮离标题 1000px（评审 P1-10）。 */
          (data.rework.worst ?? []).map(item => h('div', {
            key: item.id,
            role: 'button',
            tabIndex: 0,
            'data-rework-row': '',
            /* 保留 data-task-row：探针/无障碍巡检按这个稳定钩子找"一行任务"（换了 DOM 结构也不能丢） */
            'data-task-row': '',
            className: 'grid min-w-0 grid-cols-[minmax(0,1fr)_110px_56px] items-center gap-3 border-b border-separator-border py-2 last:border-b-0 hover:bg-background-secondary-default',
            onClick: () => onOpenTask(item.id),
            onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenTask(item.id) } },
          },
            h('div', { className: 'min-w-0' },
              h('div', { className: 'truncate text-body-2-medium text-text-primary' }, `${item.code === '' ? '' : `${item.code} `}${item.title}`),
              h('div', { className: HINT }, `Currently in "${(state.statuses.find(entry => entry.id === item.status) ?? {}).label ?? item.status}"`)),
            h('div', { className: 'text-right text-body-2-medium tabular-nums text-text-primary' }, `Sent back ${item.backward} times`),
            h(Button, { variant: 'ghost', size: 'xs', onClick: event => { event.stopPropagation(); onOpenTask(item.id) } }, 'Open'))),
        ),
      )
  )
  return h('div', { className: PAGE, 'data-analytics-page': '', 'data-analytics-pane': pane, ref: pageRef },
    secondaryError === null ? null : h('div', { className: 'mb-2 text-caption-1-regular text-text-error-primary' }, `Some data failed to load: ${secondaryError} (workload / burndown / cost / quality may be empty or stale)`),
    /* 筛选行不吸顶：它和下面的页签行曾经都是 sticky top-0，两层同 z 叠在一起，
       滚动后页签条把两个 Select 完全盖住（点不到）。同一时刻只允许一条吸顶行。 */
    h('div', { className: ROW },
      // 天数只由右边的区间选择器承担，这里不再重复一遍（评审 P2-10）
      h('span', { className: HINT }, `Scope: ${data.scope.tasks} cards · ${data.scope.done} done`),
      project === ''
        ? null
        : h('span', { className: HINT, 'data-analytics-scope': project }, '(applies site-wide)'),
      h(Select, {
        className: 'w-52', value: project, options: projectOptions,
        'aria-label': 'Filter by project',
        onChange: event => setProject(event.target.value),
      }),
      h(Select, {
        className: 'w-32', value: String(days), options: dayOptions,
        'aria-label': 'Time range',
        onChange: event => setDays(Number(event.target.value)),
      }),
    ),
    (() => {
      /* 产品定义要求「先结论、再分区」：这条结论讲的是**整个区间**（不随页签变），
       所以放在页签之上，并显式写明这一点，免得切到「上下文」还以为它在说上下文。 */
      /* 每条越线项都带一个去向：点一下切到对应分区并回到顶部。
         以前这里是纯文本 —— 它说「最该看 自动化率 13%」，却带不你去任何地方。 */
      const focus = []
      const coverage = data.cases?.rate ?? null
      if (alarmHit(coverage, ALARM.coverage)) focus.push({ text: `Executable test case coverage ${alarmText(coverage, ALARM.coverage)} (target ${ALARM.coverage.target})`, pane: 'overview', go: 'Test Case Gaps' })
      if (alarmHit(data.rework?.rate, ALARM.rework)) focus.push({ text: `Rework rate ${alarmText(data.rework.rate, ALARM.rework)} (target ${ALARM.rework.target})`, pane: 'quality', go: 'AI Quality & Cost' })
      if (alarmHit(gate.rate, ALARM.gate)) focus.push({ text: `${ALARM.gate.label} ${alarmText(gate.rate, ALARM.gate)} (target ${ALARM.gate.target})`, pane: 'rhythm', go: 'Delivery Rhythm' })
      if (alarmHit(au.rate, ALARM.automation)) focus.push({ text: `${ALARM.automation.label} ${alarmText(au.rate, ALARM.automation)} (target ${ALARM.automation.target})`, pane: 'overview', go: 'Automation Rate' })
      if (dispatchData.weeks.length > 0 && dispatchData.latest < dispatchData.target) focus.push({ text: `Weekly dispatch activity ${dispatchData.latest} cards (target ≥${dispatchData.target})`, pane: 'overview', go: 'Overview · Weekly Dispatch Activity' })
      return h('div', {
        'data-analytics-focus': focus.length > 0 ? 'warn' : 'ok',
        className: 'flex min-w-0 flex-wrap items-baseline gap-2 rounded-xl border px-3 py-2 text-body-2-regular '
          + (focus.length > 0 ? 'border-status-yellow-text/40 bg-status-yellow-background/40 text-text-primary' : 'border-separator-border bg-background-secondary-default text-text-secondary'),
      },
        h('b', { className: 'text-body-2-semibold' }, focus.length > 0 ? 'Needs attention now' : 'Key metrics'),
        h('span', { className: HINT, 'data-analytics-focus-scope': '' }, '(whole range; does not change with the tab)'),
        focus.length === 0
          ? h('span', null, 'No alarm thresholds triggered: acceptance pass rate, rework, coverage, automation rate and weekly dispatch activity are all within target.')
          : h('span', { className: 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1' }, focus.map((item, index) => h(React.Fragment, { key: item.text },
            index === 0 ? null : h('span', { className: HINT, 'aria-hidden': 'true' }, '·'),
            h('button', {
              /* 以前整颗按钮挂点状下划线：13px 中文上 offset-2 会穿过字身，读起来像删除线（评审 P2-8）。
                 现在只有右边的去向做成胶囊，hover 才加下划线。 */
              className: 'flex items-center gap-2 rounded-md px-1 py-0.5 text-left hover:bg-status-yellow-background/40',
              'data-focus-goto': item.pane,
              'aria-label': `${item.text}; go to "${item.go}"`,
              onClick: () => { setPane(item.pane); if (pageRef.current !== null && pageRef.current !== undefined) pageRef.current.scrollTop = 0 },
            },
              h('span', null, item.text),
              h('span', { className: 'shrink-0 rounded-md bg-status-yellow-background px-2 py-0.5 text-caption-2-medium text-status-yellow-text hover:underline hover:underline-offset-[3px]' }, `Go to "${item.go}" →`))))))
    })(),
    (() => {
      const tabs = [
        { id: 'overview', label: 'Overview' },
        { id: 'rhythm', label: 'Delivery Rhythm' },
        /* 成本并进质量（评审建议）：AI 交的东西值不值这份钱，本来就该在同一屏读。 */
        { id: 'quality', label: 'AI Quality & Cost' },
        { id: 'context', label: 'Context' },
      ]
      return h('div', { className: STICKY + ' gap-1 border-b border-separator-border', role: 'group', 'aria-label': 'Insights sections' },
        tabs.map(tab => h(Button, {
          key: tab.id, 'aria-pressed': pane === tab.id ? 'true' : 'false', 'data-analytics-tab': tab.id,
          variant: pane === tab.id ? 'secondary' : 'ghost', size: 'sm',
          onClick: () => { setPane(tab.id); if (pageRef.current !== null && pageRef.current !== undefined) pageRef.current.scrollTop = 0 },
        }, tab.label)))
    })(),
    h('div', { className: SECTION, 'data-analytics-panel': 'overview' },
      'Quality',
      h('span', { className: HINT }, 'The five assertable metrics from section 4 of the product definition'),
    ),
    h('div', { className: KPI_GRID, 'data-analytics-panel': 'overview' },
      kpi(ALARM.gate.label, gate.rate === null ? '—' : alarmText(gate.rate, ALARM.gate), gate.cards === 0 ? 'No cards have reached acceptance yet' : `${gate.firstPass}/${gate.cards} cards were completed on the first pass through Awaiting Acceptance · target ${ALARM.gate.target}`, alarmHit(gate.rate, ALARM.gate)),
      kpi(ALARM.automation.label, au.rate === null ? '—' : alarmText(au.rate, ALARM.automation), au.rate === null ? 'No delivered requirements yet' : `Zero manual intervention on ${au.untouched}/${au.delivered} delivered requirements · target ${ALARM.automation.target}`, alarmHit(au.rate, ALARM.automation)),
      kpi('Requirement delivery time', delivery.medianDays === null ? '—' : fmtSpan(delivery.medianDays), delivery.count === 0 ? 'No signed-off requirements yet' : `Median over ${delivery.count} requirements · creation to sign-off`),
      (() => {
        const cases = data.cases ?? { total: 0, executable: 0, rate: null }
        const rate = cases.rate
        return kpi('Executable test case coverage', rate === null ? '—' : pct(rate), cases.total === 0 ? 'No test cases yet' : `${cases.executable}/${cases.total} cases with executable assertions · target ≥60%`, rate !== null && rate < 0.6)
      })(),
      (() => {
        const weeks = data.dispatch?.weeks ?? []
        const thisWeek = weeks.length > 0 ? (weeks[weeks.length - 1].cards ?? 0) : 0
        const avg = weeks.length > 0 ? Math.round(weeks.reduce((sum, item) => sum + (item.cards ?? 0), 0) / weeks.length) : 0
        return kpi('Weekly dispatch activity', weeks.length === 0 ? '—' : String(thisWeek), weeks.length === 0 ? 'No dispatch records yet' : `Cards with AI comments this week · avg. over last ${weeks.length} weeks ${avg} (target ≥15)`, weeks.length > 0 && thisWeek < 15)
      })(),
    ),
    (() => {
      const cases = data.cases ?? {}
      const rows = Array.isArray(cases.byCard) ? cases.byCard : []
      /* 清单只回 10 条，总量单独给：以前用 rows.length 当总数，11 张卡缺断言时会写「10 张卡」。 */
      const cardTotal = Number(cases.byCardTotal ?? rows.length)
      if (rows.length === 0) return null
      return h('div', { className: `${PANEL}`, 'data-analytics-panel': 'overview' },
        h('div', { className: PANEL_HEAD },
          'Test Case Gaps',
          h('span', { className: HINT, style: { marginLeft: 'auto' } }, 'Click a row to jump to that card and add executable assertions')),
        h('div', { className: PANEL_BODY },
          h('div', { className: FOOT },
            `Executable coverage ${cases.rate === null || cases.rate === undefined ? '—' : pct(cases.rate)} (target ≥60%) · ${cardTotal} cards have test cases without executable assertions${cardTotal > rows.length ? ` (top ${rows.length} listed by gap size)` : ''}`),
          rows.map(row => h('button', {
            key: row.id,
            className: 'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-background-primary-hover',
            onClick: () => onOpenTask(row.id),
          },
            h('span', { className: 'font-mono text-caption-1-medium text-text-secondary' }, row.code || row.id),
            h('span', { className: 'min-w-0 flex-1 truncate text-body-2-medium text-text-primary' }, row.title),
              h('span', { className: 'shrink-0 text-end tabular-nums text-caption-1-regular text-text-secondary', style: { minWidth: 84 } }, `${row.missing}/${row.total} to add`),
          )),
        ),
      )
    })(),
    /* 以前这里是四张和主 KPI 同权的大卡，标题还是一句免责（「不进门槛，供参考」）——
       免责当作分区标题，读者只能把括号读进去。现在换成紧凑行：一行一个读数，
       「不参与准出」写进标题本身。 */
    h('div', { className: SECTION, 'data-analytics-panel': 'overview' },
      'Diagnostic readings (for finding causes; not part of the exit gate)',
      h('span', { className: HINT }, 'Not weighted like the threshold metrics: they locate "why is it slow" and make no exit-gate judgment'),
    ),
    h('div', { className: PANEL + ' mt-3', 'data-analytics-panel': 'overview', 'data-diagnostics': '' },
      h('div', { className: PANEL_BODY },
        h('div', { className: KV }, h('span', {}, 'First-pass rate of done cards'), h('b', { className: 'tabular-nums' }, pct(data.rework.firstPassRate)), h('span', { className: HINT }, 'Share of done cards that were never sent back')),
        h('div', { className: KV }, h('span', {}, 'Rework rate'), h('b', { className: 'tabular-nums' }, pct(data.rework.rate)), h('span', { className: HINT }, data.rework.reworked + '/' + data.rework.moved + ' cards moved backward')),
        h('div', { className: KV }, h('span', {}, 'Median cycle time'), h('b', { className: 'tabular-nums' }, fmtSpan(data.cycle.medianDays)), h('span', { className: HINT }, 'Avg. ' + fmtSpan(data.cycle.avgDays) + ' · P90 ' + fmtSpan(data.cycle.p90Days))),
        h('div', { className: KV }, h('span', {}, 'AI deliverable acceptance rate'), h('b', { className: 'tabular-nums' }, pct(data.ai.acceptedRate)), h('span', { className: HINT }, data.ai.accepted + '/' + data.ai.artifactsAi + ' accepted · ' + pct(data.ai.aiShare) + ' of all deliverables')),
      ),
    ),
    h('div', { className: `${PANEL}`, 'data-analytics-panel': 'overview' },
      h('div', { className: PANEL_HEAD },
        'Automation Rate',
        h('span', { className: HINT }, 'Share of delivered requirements with no manual intervention (comments / column moves / sign-off) throughout')),
      h('div', { className: PANEL_BODY },
        au.rate === null
          ? h('div', { className: HINT }, 'No delivered requirements yet; cannot calculate.')
          : [
            h('div', { className: FOOT }, `Zero manual intervention on ${au.untouched}/${au.delivered} · ${pct(au.rate)} (comments posted by AI under an Expert name do not count as manual intervention)`),
            (au.unknown ?? 0) > 0
              ? h('div', { className: HINT }, `${au.unknown} more intervention points have an unknown source (old records only stored a role name, so they count as neither human nor AI) - this percentage only covers the attributable part`)
              : null,
            ...(au.perRequirement ?? []).slice(0, 6).map(item => h('div', { key: item.id, className: FOOT, title: item.interventions === 0 ? 'No manual intervention throughout' : 'Has manual intervention points' },
              `${item.code || item.id} · ${item.tasks} cards · ${item.interventions} manual interventions${item.interventions === 0 ? ' (zero intervention)' : ''}`)),
          ])),
    h('div', { className: `${PANEL}`, 'data-analytics-panel': 'overview' },
      h('div', { className: PANEL_HEAD },
        'Weekly Dispatch Activity & Three Yardsticks',
        h('span', { className: HINT }, 'How many cards AI touches each week · how long a requirement takes from creation to sign-off · how many pass acceptance the first time')),
      h('div', { className: PANEL_BODY },
        h('div', { className: FOOT }, `Weekly dispatch activity: ${dispatchData.latest} cards with AI comments this week · target ${dispatchData.target} · 8-week average ${dispatchData.average.toFixed(1)}${dispatchData.meetsTarget ? ' (target met)' : ''}`),
        /* 以前是一串「10/05 0 · 10/12 0 · …」，8 个数字挤成一行看不清趋势；这里用页内已有的 BarRow。 */
        (() => {
          const weeks = dispatchData.weeks ?? []
          if (weeks.length === 0) return h('div', { className: HINT }, 'No dispatch records yet.')
          const peak = Math.max(1, ...weeks.map(item => Number(item.cards) || 0))
          const fmt = week => new Date(week).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
          return h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-dispatch-weeks': '' },
            weeks.map(item => h(BarRow, {
              key: String(item.week),
              label: fmt(item.week),
              ratio: (Number(item.cards) || 0) / peak,
              display: String(item.cards ?? 0),
              title: `Week of ${fmt(item.week)}: ${item.cards ?? 0} cards with AI comments`,
            })))
        })(),
        gate.rate === null
          ? h('div', { className: HINT }, 'First-pass acceptance rate: no cards have reached acceptance yet.')
          : h('div', { className: FOOT }, `${gate.cards - gate.firstPass} sent back (out of ${gate.cards} cards that reached Awaiting Acceptance)${gate.bounced.length > 0 ? ': ' + gate.bounced.map(item => item.code || item.id).join(', ') : ''}`),
        delivery.medianDays === null
          ? h('div', { className: HINT }, 'Requirement delivery time: no signed-off requirements yet.')
          : h('div', { className: FOOT }, `Requirement delivery time: median ${fmtSpan(delivery.medianDays)}, average ${fmtSpan(delivery.avgDays)} (${delivery.count} signed-off requirements)`),
      )),
    ov.total === 0
      ? null
      : (() => {
        /* 这一块曾经是「一堵 39 行、48px 行距的灰字墙」（占全页约一半），而 39 行多是同一类原因反复出现。
           现在按 UX 评审给的形态收：摘要 → 按原因聚合 → 5 条样本（可点）→ 展开全部（限高内滚）。 */
        const groups = new Map()
        for (const item of ov.list) {
          const key = item.reason === '' ? '(no reason given)' : String(item.reason)
          groups.set(key, (groups.get(key) ?? 0) + 1)
        }
        const topGroups = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
        const samples = ov.list.slice(0, 5)
        const rest = ov.list.slice(5)
        const rowOf = (item, index) => h('div', {
          key: `${item.kind}:${item.id}:${index}`,
          className: FOOT + (item.kind === 'card' && typeof onOpenTask === 'function' ? ' cursor-pointer hover:text-text-primary' : ''),
          title: item.reason === '' ? 'No reason given this time' : item.reason,
          ...(item.kind === 'card' && typeof onOpenTask === 'function'
            ? { role: 'button', tabIndex: 0, 'data-override-open': item.id, onClick: () => onOpenTask(item.id), onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenTask(item.id) } } }
            : {}),
        }, `${item.kind === 'card' ? 'Card' : 'Requirement'} ${item.code || item.id} ${item.title} · ${item.by || '(signer not recorded)'} · ${fmtTime(item.at)} — ${item.reason === '' ? '(no reason given)' : item.reason}`)
        return h('div', { className: `${PANEL}`, 'data-analytics-panel': 'overview', 'data-override-panel': '' },
          h('div', { className: PANEL_HEAD },
            `${ov.overLimit ? 'Over limit · ' : ''}Forced overrides ${ov.total}`,
            h('span', { className: HINT }, `Cards ${ov.cards} · Requirements ${ov.requirements}${ov.noReason > 0 ? ` · ${ov.noReason} without a reason` : ''} (in range)`)),
          ov.overLimit
            ? h('div', { className: 'px-4 pt-2 text-caption-1-regular text-text-error-primary' }, `${ov.total} used in this range, against a limit of ${ov.max} per range: this escape hatch is being used too often; check below whether each one was really necessary`)
            : null,
          h('div', { className: PANEL_BODY },
            h('div', { className: FOOT + ' !mt-0' }, `By AI ${ov.byAgent ?? 0} · by humans ${ov.byHuman ?? 0}${(ov.byUnknown ?? 0) > 0 ? ` · signer not recorded ${ov.byUnknown}` : ''}${(ov.byPerson ?? []).length > 0 ? ' · by whom: ' + ov.byPerson.map(item => `${item.by} ${item.count}`).join(', ') : ''}`),
            topGroups.length === 0
              ? null
              : h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-override-groups': '' },
                h('span', { className: HINT }, 'By reason:'),
                topGroups.map(([reason, count]) => h(ChipField, { key: reason, variant: 'gray', title: reason }, `${reason.length > 28 ? reason.slice(0, 27) + '…' : reason} × ${count}`))),
            samples.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-col', 'data-override-samples': '' }, samples.map(rowOf)),
            rest.length === 0
              ? null
              : h('details', { className: 'rounded-lg border border-separator-border px-3 py-2', 'data-override-rest': '' },
                h('summary', { className: 'cursor-pointer text-caption-1-regular text-text-secondary' }, `Show remaining ${rest.length}`),
                h('div', { className: 'mt-2 flex max-h-72 min-w-0 flex-col overflow-auto pr-1' }, rest.map((item, index) => rowOf(item, index + 5)))),
            ov.truncated === true || ov.list.length >= 50
              ? h('div', { className: HINT, 'data-override-truncated': '' }, `Showing only the first ${ov.list.length} (the backend returns at most 50); see the card history for earlier records`)
              : null,
          ),
        )
      })(),
    h('div', { className: SECTION, 'data-analytics-panel': 'rhythm' },
      'Flow & Throughput',
      h('span', { className: HINT }, 'Cycle time and dwell follow the range above; throughput and burndown are fixed to the last 14 days'),
    ),
    h('div', { className: GRID, 'data-analytics-panel': 'rhythm' },
      h(ChartCard, {
        className: 'xl:col-span-4',
        title: 'Cycle time distribution',
        aside: `${cycleTotal} done`,
        hint: cycleTotal === 0 ? 'No completed cards in this range yet.' : '',
        footer: `Avg. ${fmtSpan(data.cycle.avgDays)} · median ${fmtSpan(data.cycle.medianDays)} · P90 ${fmtSpan(data.cycle.p90Days)} (90% of cards finish within this time)`,
      },
        (data.cycle.buckets ?? []).map(bucket => h(BarRow, {
          key: bucket.id,
          label: bucket.label,
          ratio: bucket.count / peak,
          display: `${bucket.count}`,
          title: `${bucket.label}: ${bucket.count} cards`,
        })),
      ),
      h(ChartCard, {
        className: 'xl:col-span-4',
        title: 'Dwell time per column (average)',
        aside: slowestColumn === null ? '' : `Bottleneck: ${slowestColumn.label} ${fmtDays(slowestColumn.avgDays)}`,
        footer: slowestColumn === null
          ? 'No data yet.'
          : `The bottleneck is "${slowestColumn.label}": ${dwellShare}% of the whole pipeline, with ${slowestColumn.cards} cards in this column now`,
      },
        (data.columns ?? []).map(column => h(BarRow, {
          key: column.status,
          label: column.label,
          ratio: column.avgDays / maxDwell,
          display: fmtDays(column.avgDays),
          tone: 'warn',
          title: `${column.label}: avg. dwell ${fmtSpan(column.avgDays)} (${fmtDays(column.avgDays)}) · currently ${column.cards} cards`,
        })),
      ),
      h('div', { className: `${PANEL} xl:col-span-4` },
        h('div', { className: PANEL_HEAD }, `Done in last ${throughputDays} days`, h('span', { className: HINT, style: { marginLeft: 'auto' } }, `${done14} total`)),
        h('div', { className: PANEL_BODY },
          (() => {
            const points = data.throughput ?? []
            if (points.length === 0) return h('div', { className: HINT }, 'No completed cards yet.')
            const maxCount = Math.max(1, ...points.map(item => Number(item.count) || 0))
            const activeDays = points.filter(item => (Number(item.count) || 0) > 0).length
            return [
              /* 0 张的日子不画柱子、也不留 2px 残桩：以前 14 根里 12 根是悬空短横线，像渲染坏了（评审 P1-7）。
                 非零柱顶直接标张数，纵轴按单日峰值。 */
              h('div', { key: 'bars', className: 'flex h-24 items-end gap-1 border-b border-separator-border pt-4' },
                points.map(point => {
                  const count = Number(point.count) || 0
                  return h('div', { key: point.day, className: 'flex h-full flex-1 flex-col items-center justify-end', title: `${point.day}: ${count} done` },
                    count > 0 ? h('span', { className: 'mb-0.5 text-caption-2-medium tabular-nums text-text-secondary' }, String(count)) : null,
                    count > 0
                      ? h('div', { className: 'w-[62%] rounded-t bg-accent-500', style: { height: `calc(${Math.round((count / maxCount) * 100)}% - 18px)` } })
                      : null)
                })),
              h('div', { key: 'axis', className: 'flex justify-between pt-1 text-caption-2-regular text-text-tertiary' },
                h('span', null, points[0]?.day ?? ''),
                h('span', null, points[points.length - 1]?.day ?? '')),
              h('div', { key: 'foot', className: FOOT },
                `Cards completed on ${activeDays} of ${points.length} days · ${done14} total · ${(done14 / Math.max(1, throughputDays)).toFixed(1)} per day · y-axis scaled to the daily peak of ${maxCount}`),
            ]
          })(),
        ),
      ),
    ),
    h('div', { className: SECTION, 'data-analytics-panel': 'quality' },
      'AI Quality & Cost',
      h('span', { className: HINT }, 'How much of what AI delivers gets accepted · which cards keep bouncing back · how much it costs'),
    ),
    h('div', { className: GRID, 'data-analytics-panel': 'quality' },
      h('div', { className: `${PANEL} xl:col-span-4` },
        h('div', { className: PANEL_HEAD }, 'Quality by Expert', h('span', { className: HINT }, 'Dispatch counts come from the run log (latest 300 entries in memory)')),
        h('div', { className: PANEL_BODY },
          quality === null
            ? h('div', { className: HINT }, secondaryLoading ? 'Calculating…' : 'Not calculated yet')
            : (quality.experts ?? []).length === 0
              ? h('div', { className: HINT }, 'No work dispatched yet')
              : h('div', null,
                (quality.experts ?? []).slice(0, 8).map(item => {
                  /* 红不红跟「屏幕上那个数」同源：一次过 < 50% 才红。以前按 reworkRate >= 40 上色，
                     而 reworkRate 压根没显示 —— 结果 5 行全红，连 75% 的那行也红（评审 P0-3）。 */
                  const bad = item.firstPassRate !== null && item.firstPassRate < 50
                  return h('div', { className: KV, key: item.expert },
                    h('span', {}, `${expertNameOf(item.expert) || item.label} · ${item.dispatched} dispatches`),
                    h('b', { className: bad ? 'text-text-error-primary' : undefined },
                      `${item.done}/${item.cards} done · first pass ${item.firstPassRate === null ? '—' : item.firstPassRate + '%'}${item.reworkRate === null ? '' : ` · rework ${item.reworkRate}%`}`))
                }),
                h('div', { className: HINT, style: { marginTop: 8 } },
                  `Total: ${quality.totals.dispatched} dispatches · avg. ${fmtElapsed(quality.totals.avgMs)} each · rework rate ${quality.totals.reworkRate === null ? '—' : quality.totals.reworkRate + '%'} · ${quality.totals.failures} AI failures · ${quality.totals.reopens} bug reopens`),
                h('div', { className: HINT }, quality.cost?.note ?? ''),
              ),
        ),
      ),
      h('div', { className: `${PANEL} xl:col-span-8` },
        h('div', { className: PANEL_HEAD }, 'AI Output Quality', h('span', { className: HINT, style: { marginLeft: 'auto' } }, 'Denominators are spelled out so nobody has to infer them')),
        h('div', { className: PANEL_BODY },
          /* 每一行都把「分母/单位」写全：原来 7 行 5 种写法，49 和 0 连分母都没有（评审 P2-10）。 */
          h('div', { className: KV }, h('span', {}, 'Deliverables registered by Experts'), h('b', {}, `${data.ai.artifactsAi} of ${data.ai.artifactsTotal} total`)),
          h('div', { className: KV }, h('span', {}, 'Of which accepted by a person'), h('b', { className: data.ai.acceptedRate !== null && data.ai.acceptedRate < 0.5 ? 'text-text-error-primary' : undefined }, `${data.ai.accepted} (${pct1(data.ai.acceptedRate)})`)),
          h('div', { className: KV }, h('span', {}, 'Missing body (title only)'), h('b', { className: data.ai.emptyBody > 0 ? 'text-text-error-primary' : undefined }, `${data.ai.emptyBody}`)),
          h('div', { className: KV }, h('span', {}, 'Coding cards with run records'), h('b', {}, `${data.ai.codingTasks}`)),
          h('div', { className: KV }, h('span', {}, 'Review approved / changes requested'), h('b', {}, `${data.ai.codingApproved} / ${data.ai.codingChanges}`)),
          h('div', { className: KV }, h('span', {}, 'Unit tests passed'), h('b', { className: data.ai.unitTests > 0 && data.ai.unitPassed < data.ai.unitTests ? 'text-text-error-primary' : undefined }, `${data.ai.unitPassed}/${data.ai.unitTests} (${pct1(data.ai.unitPassRate)})`)),
          h('div', { className: KV }, h('span', {}, 'Merged'), h('b', {}, `${data.ai.merged} MRs`)),
        ),
      ),
      renderReworkPanel(),
    ),
    /* 团队负载与燃尽讲的是「节奏」，不是 AI 质量：跟周期分布、每列停留放一起。 */
    h('div', { className: GRID, 'data-analytics-panel': 'rhythm', 'data-rhythm-load': '' },
      (loadOpen === 0 && loadOverdue === 0)
        /* 全 0 时不再铺 8 行空轨道（每行一条 500px 的灰条，占 420px 高）：收成一行 + 入口（评审 P1-2）。 */
        ? h('div', { className: 'xl:col-span-4' },
          h('div', { className: PANEL },
            h('div', { className: PANEL_HEAD }, 'Team Workload', h('span', { className: HINT, style: { marginLeft: 'auto' } }, `${load?.busy ?? 0} running`)),
            h('div', { className: PANEL_BODY },
              h(EmptyState, {
                title: `${enabledExperts.length} on duty, none holding cards, nothing overdue`,
                hint: 'Cards are all queued waiting for dispatch, or there are no open cards in this range',
              }))))
        : h('div', { className: `${PANEL} xl:col-span-4` },
        h('div', { className: PANEL_HEAD }, 'Team Workload', h('span', { className: HINT, style: { marginLeft: 'auto' } }, `${load?.busy ?? 0} running`)),
        h('div', { className: PANEL_BODY },
          load === null
            ? h('div', { className: HINT }, secondaryLoading ? 'Loading team workload…' : 'Workload data failed to load.')
            : (load.experts ?? []).filter(item => item.enabled).length === 0
            ? h(EmptyState, { title: 'No enabled Experts yet.' })
            : (load?.experts ?? []).filter(item => item.enabled).map(item => h('div', { key: item.id, className: 'grid grid-cols-[106px_minmax(0,1fr)_84px] items-center gap-2 py-1 text-body-2-regular' },
              h('span', { className: 'text-text-secondary' }, `${item.name}`),
              /* 负载是「容量占用」，用官方 Meter（role=meter）；完成率才用 ProgressBar。 */
              h(Meter, {
                value: Number(item.open) || 0,
                maxValue: Math.max(1, ...(load.experts ?? []).map(entry => Number(entry.open) || 0)),
                'aria-label': `${item.name}: ${item.open} open`,
                showValueLabel: false,
                size: 'sm',
                tone: Number(item.overdue) > 0 ? 'error' : 'accent',
                className: 'min-w-0',
              }),
              h('span', { className: 'text-right tabular-nums text-text-secondary' }, `Open ${item.open}${item.running > 0 ? ` · running ${item.running}` : ''}${item.overdue > 0 ? ` · overdue ${item.overdue}` : ''}`),
            )),
          h('div', { className: FOOT },
            `${enabledExperts.length} on duty, ${loadOpen} cards in hand in total${loadOverdue > 0 ? `, ${loadOverdue} of them overdue` : ', none overdue'}`),
        ),
      ),
      h('div', { className: `${PANEL} xl:col-span-8` },
        h('div', { className: PANEL_HEAD }, 'Burndown (remaining over last 14 days)', h('span', { className: HINT, style: { marginLeft: 'auto' } }, `Net reduction ${Math.max(0, (burn?.series ?? []).reduce((acc, point) => Math.max(acc, Number(point.created) - Number(point.remaining)), 0))} · ${burn?.now?.remaining ?? 0} remaining now`)),
        h('div', { className: PANEL_BODY },
          h(BurnChart, { series: burn?.series ?? [] }),
          h('div', { className: FOOT },
            burnTail === null
              ? 'No data yet.'
              : `Created ${burnTail.created} in total · done ${burnTail.done} in total · ${burnTail.remaining} remaining now`),
        ),
      ),
    ),
    h('div', { className: SECTION, 'data-analytics-panel': 'quality' },
      'Cost',
      h('span', { className: HINT }, 'How much dispatching cost · how the money is calculated · which models have no price configured yet'),
    ),
    h('div', { className: GRID, 'data-analytics-panel': 'quality' },
      h('div', { className: `${PANEL} xl:col-span-12` },
        h('div', { className: PANEL_HEAD }, 'AI Execution Cost', h('span', { className: HINT, style: { marginLeft: 'auto' } }, `${costs?.total ?? 0} dispatches`)),
        h('div', { className: PANEL_BODY },
          costs?.usage?.totals === null || costs?.usage?.totals === undefined
            ? null
            : h('div', { className: KV }, h('span', {}, 'Token usage'),
              h('b', {}, (costs.usage.totals.total / 1000).toFixed(1) + 'k'),
              h('span', { className: HINT, style: { marginLeft: 8 } },
                'in ' + (costs.usage.totals.input / 1000).toFixed(1) + 'k · out ' + (costs.usage.totals.output / 1000).toFixed(1) + 'k · cache ' + (costs.usage.totals.cacheRead / 1000).toFixed(1) + 'k')),
          costs?.usage?.totals === null || costs?.usage?.totals === undefined
            ? null
            : h('div', { className: KV }, h('span', {}, 'Estimated cost'),
              h('b', {}, costs.usage.totals.cost === null ? 'Unknown (no price table configured)' : '¥' + Number(costs.usage.totals.cost).toFixed(2)),
              (costs.usage.totals.unknownCalls ?? 0) > 0
                ? h('span', { className: HINT, style: { marginLeft: 8 } }, costs.usage.totals.unknownCalls + ' calls without a price')
                : null),
          h('div', { className: KV }, h('span', {}, 'Average run time'), h('b', {}, `${Math.round((costs?.avgMs ?? 0) / 1000)} s`)),
          (costs?.byModel ?? []).slice(0, 3).map(item => h('div', { key: `m-${item.key}`, className: KV }, h('span', {}, `Model ${item.key}`), h('b', {}, `${item.runs} runs`))),
          (costs?.byPromptVersion ?? []).slice(0, 3).map(item => h('div', { key: `p-${item.key}`, className: KV }, h('span', {}, `Prompt ${item.key}`), h('b', {}, `${item.runs} runs`))),
          // 钱是怎么来的，得写在钱旁边：币种、单位、价目表在哪维护、配了几个模型。
          h('div', { className: HINT, 'data-price-source': String(priceCount) },
            `Currency ¥ (CNY) · Unit: CNY per million tokens · Price source: the price table under Settings → "Cost & Budget" (${priceCount} models configured)` +
            (priceCount === 0 ? '; currently only tokens are counted, not money' : '')),
          (costs?.usage?.unpricedModels ?? []).length === 0
            ? null
            : h('div', { className: HINT, 'data-unpriced': String(costs.usage.unpricedModels.length) },
              'Models without a price: ' + costs.usage.unpricedModels.map(item => item.model + ' ×' + item.calls).join(', '),
              typeof onFixPrices === 'function'
                ? h(Button, {
                  variant: 'ghost', size: 'xs', className: 'ms-2',
                  title: 'Bring the unpriced models into the price table in Settings; fill in the unit prices and save to calculate cost',
                  onClick: () => onFixPrices(costs.usage.unpricedModels.map(item => item.model)),
                }, 'Add prices')
                : null),
          h('div', { className: HINT }, costs?.note ?? ''),
          costs?.budget === null || costs?.budget === undefined
            ? null
            : h('div', { style: { marginTop: 8 } },
              h('div', { className: KV },
                h('span', {}, 'Budget usage'),
                h('b', { style: { color: costs.budget.level === 'over' ? 'var(--color-text-error-primary)' : costs.budget.level === 'warn' ? 'var(--color-status-yellow-text)' : undefined } },
                  `${Math.max(costs.budget.runRate, costs.budget.hourRate)}%`),
              ),
              h(Meter, {
                value: Math.min(100, Math.max(costs.budget.runRate, costs.budget.hourRate)),
                maxValue: 100,
                'aria-label': 'Budget usage',
                showValueLabel: false,
                size: 'md',
                tone: costs.budget.level === 'over' ? 'error' : costs.budget.level === 'warn' ? 'warning' : 'accent',
              }),
              h('div', { className: HINT },
                `${costs.budget.runs}/${costs.budget.budgetRuns} runs · ${costs.budget.hours}/${costs.budget.budgetHours} hours · ${costs.budget.hint}`),
            ),
        ),
      ),
    ),
    renderContextPanel(),
  )
}
