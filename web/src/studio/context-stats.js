/* Per-agent statistics cards in the "Context" section of the Insights page, modeled on the host Token statistics panel.
 *
 * Data is computed by the host-side src/host/context-profile.js from the session log (the profile from /contexts/session);
 * this module only renders it:
 *   Token statistics (cumulative tokens sent, donut chart + legend)
 *   Time statistics (wait / thinking / reply / tool arguments / tool execution / other)
 *   Current context (measured usage / window + stacked bar by category)
 *   Context timeline (one stacked column per step, compaction points outlined with a dashed box)
 *   Context browser (items and size per category)
 *   Context events (skill catalog updates, state snapshots, compaction)
 *
 * Colors use only BoardUI chart tokens (one set each for light/dark themes), never hard-coded hex.
 */
import { client } from './context.js'
import { ChartCard } from '../boardui/chart-card'
import { EmptyState } from '../boardui/empty-state'
import { Select } from '../boardui/index'
import { fmtDuration, fmtTokens, fmtTime, donutSegments } from './format.js'

/** Fixed color per content category: the same category keeps the same color in all four panels. */
const COLORS = {
  system: 'var(--color-chart-1)',
  tools: 'var(--color-chart-2)',
  user: 'var(--color-chart-3)',
  inject: 'var(--color-chart-4)',
  skill: 'var(--color-chart-5)',
  assistant: 'var(--color-chart-6)',
  toolResult: 'var(--color-chart-7)',
  toolCall: 'var(--color-chart-8)',
  reasoning: 'var(--color-chart-9)',
  wait: 'var(--color-chart-4)',
  think: 'var(--color-chart-5)',
  reply: 'var(--color-chart-6)',
  params: 'var(--color-chart-8)',
  tool: 'var(--color-chart-2)',
  other: 'var(--color-neutral-400)',
}

/** Category order of the timeline stacked bars (same as "Current context"). */
const STACK_KEYS = ['system', 'tools', 'user', 'inject', 'skill', 'assistant', 'toolResult']

const ROW = 'flex min-w-0 items-center gap-2 py-1 text-body-2-regular'
const LINE = ROW + ' border-t border-separator-border'
const NUM = 'shrink-0 tabular-nums text-caption-1-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const DOT = 'size-2 shrink-0 rounded-sm'

function colorOf(key, fallbackIndex) {
  return COLORS[key] ?? `var(--color-chart-${(fallbackIndex % 9) + 1})`
}

/** Donut chart: no chart library, segments drawn with the SVG circle dasharray. */
function Donut({ parts, center, caption, unit = 'tokens' }) {
  const { h } = client()
  const segments = donutSegments((parts ?? []).map(part => ({ key: part.key, value: part.value })))
  return h('div', { className: 'relative size-28 shrink-0', 'data-context-donut': '' },
    h('svg', { viewBox: '0 0 100 100', className: 'size-full', role: 'img', 'aria-label': caption },
      h('title', null, caption),
      h('circle', { cx: 50, cy: 50, r: 40, fill: 'none', stroke: 'var(--color-background-tertiary-default)', strokeWidth: 11 }),
      segments.map((segment, index) => (segment.length <= 0 ? null : h('circle', {
        key: segment.key,
        cx: 50, cy: 50, r: 40, fill: 'none',
        stroke: colorOf(segment.key, index),
        strokeWidth: 11,
        strokeDasharray: `${segment.length} ${segment.circumference - segment.length}`,
        strokeDashoffset: -segment.offset,
        transform: 'rotate(-90 50 50)',
      })))),
    h('div', { className: 'pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5' },
      h('span', { className: 'text-body-2-semibold tabular-nums text-text-primary' }, center),
      h('span', { className: HINT }, unit)))
}

/** One legend row: swatch + name + value + share. */
function LegendRow({ part, value, index }) {
  const { h } = client()
  return h('div', { key: part.key, className: 'flex min-w-0 items-center gap-2 text-caption-1-regular' },
    h('span', { className: DOT, style: { background: colorOf(part.key, index) } }),
    h('span', { className: 'min-w-0 flex-1 truncate text-text-secondary', title: part.label }, part.label),
    h('span', { className: 'shrink-0 tabular-nums text-text-primary' }, value),
    h('span', { className: `${NUM} w-8 text-end` }, (part.percent ?? 0) + '%'))
}

/** Stacked bar: laid out by percent, width rounded to 0.1%. */
function StackBar({ parts, height = 10, label }) {
  const { h } = client()
  const visible = (parts ?? []).filter(part => (part.percent ?? 0) > 0)
  return h('div', {
    style: { display: 'flex', height, borderRadius: height / 2, overflow: 'hidden', background: 'var(--color-background-tertiary-default)' },
    role: 'img',
    'aria-label': label,
    'data-context-stack': '',
  },
    visible.map((part, index) => h('span', {
      key: part.key,
      title: `${part.label} ${fmtTokens(part.tokens)}（${part.percent}%）`,
      style: { width: part.percent + '%', background: colorOf(part.key, index) },
    })))
}

/** Timeline: one stacked column per step; the vertical axis scales to the **session peak** (scaling by window flattens the curve and hides growth),
 *  the window is stated in the footnote so the peak-to-window ratio is easy to read. Compaction points are dashed. */
function Timeline({ points, window: windowSize }) {
  const { h } = client()
  const list = Array.isArray(points) ? points : []
  const peak = list.reduce((max, point) => Math.max(max, Number(point?.used ?? 0)), 0)
  const scaleMax = Math.max(peak, Number(windowSize ?? 0) > 0 && peak === 0 ? Number(windowSize) : 1)
  return h('div', { className: 'flex h-28 items-end gap-[2px]', 'data-context-timeline': '' },
    list.map(point => {
      const height = Math.max(2, Math.round((Number(point?.used ?? 0) / scaleMax) * 100))
      const sum = STACK_KEYS.reduce((total, key) => total + Number(point?.chars?.[key] ?? 0), 0) || 1
      return h('div', {
        key: point.index,
        className: 'flex min-w-0 flex-1 items-end',
        style: { height: '100%' },
        title: `T${point.turn} S${point.step}: ${fmtTokens(point.used)} tokens${point.compact === true ? ' (context was compacted this turn)' : ''}`,
        'data-context-point': point.compact === true ? 'compact' : '',
      },
        h('div', {
          style: {
            display: 'flex', flexDirection: 'column-reverse', width: '100%', height: height + '%',
            borderRadius: 2, overflow: 'hidden',
            outline: point.compact === true ? '1px dashed var(--color-status-yellow-text)' : 'none',
            outlineOffset: 1,
          },
        },
          STACK_KEYS.map((key, index) => {
            const share = (Number(point?.chars?.[key] ?? 0) / sum) * 100
            return share <= 0 ? null : h('span', { key, style: { height: share + '%', background: colorOf(key, index) } })
          })))
    }))
}

/**
 * All statistics cards for one agent. When profile is empty, show the empty state instead of empty charts.
 * @param expertLabel one-line recognizable expert label such as "Architect (architect)"
 * @param taskLabel  "Card DEV-001 title" or empty
 * @param options    other sessions of the same expert (a dropdown appears when >1, to switch to that session's statistics)
 * @param onPick     callback when another session is picked (receives sessionId)
 */
export function ContextStats({ profile, expertLabel = '', taskLabel = '', options = [], onPick }) {
  const { h } = client()
  if (profile === null || typeof profile !== 'object') return h(EmptyState, { title: 'No statistics for this session yet', hint: 'The log has no model call records (it may have just been created and not run yet)' })
  if (Number(profile.calls ?? 0) === 0) return h(EmptyState, { title: 'No model calls in this session yet', hint: 'Come back once this card is running to see Token and timing statistics' })
  const tokens = profile.tokens ?? { total: 0, parts: [] }
  const context = profile.context ?? { used: 0, estimated: 0, window: 0, percent: 0, parts: [] }
  const timing = profile.timing ?? { total: 0, wall: 0 }
  const cacheHit = profile.cacheHit === null || profile.cacheHit === undefined ? null : Math.round(profile.cacheHit * 1000) / 10
  const events = Array.isArray(profile.events) ? profile.events : []
  const points = Array.isArray(profile.timeline) ? profile.timeline : []
  const compactions = points.filter(point => point.compact === true).length
  const peakUsed = points.reduce((max, point) => Math.max(max, Number(point?.used ?? 0)), 0)
  const browserParts = context.parts ?? []

  const tokenCard = h(ChartCard, {
    title: 'Token statistics',
    aside: cacheHit === null ? 'Cache hit: unknown' : 'Cache hit: ' + cacheHit + '%',
    footer: 'Total ' + fmtTokens(tokens.total) + ' · ' + Number(profile.calls ?? 0) + ' model calls' + (Number(profile.retries ?? 0) > 0 ? ' · ' + profile.retries + ' retries' : ''),
    hint: 'Every request resends the system prompt and tool definitions, so this is cumulative tokens sent',
  },
    h('div', { className: 'flex min-w-0 items-center gap-4' },
      h(Donut, { parts: (tokens.parts ?? []).map(part => ({ key: part.key, value: part.tokens })), center: fmtTokens(tokens.total), caption: 'Token statistics' }),
      h('div', { className: 'grid min-w-0 flex-1 grid-cols-2 gap-x-4' },
        (tokens.parts ?? []).map((part, index) => h(LegendRow, { key: part.key, part, value: fmtTokens(part.tokens), index })))))

  const timingParts = [
    { key: 'wait', label: 'Model wait', value: timing.wait },
    { key: 'think', label: 'Model thinking', value: timing.think },
    { key: 'reply', label: 'Model reply', value: timing.reply },
    { key: 'params', label: 'Tool arguments', value: timing.params },
    { key: 'tool', label: 'Tool execution', value: timing.tool },
    { key: 'other', label: 'Other overhead', value: timing.other },
  ].map(part => ({ ...part, percent: timing.total > 0 ? Math.round((Number(part.value ?? 0) / timing.total) * 100) : 0 }))
  const timingCard = h(ChartCard, {
    title: 'Time statistics',
    aside: 'Active ' + fmtDuration(timing.total),
    footer: 'Session span ' + fmtDuration(timing.wall),
    hint: 'Counts only time actually running: idle time between two dispatches while waiting for the next card is excluded',
  },
    h('div', { className: 'flex min-w-0 items-center gap-4' },
      h(Donut, { parts: timingParts.map(part => ({ key: part.key, value: part.value })), center: fmtDuration(timing.total), caption: 'Time statistics', unit: 'active' }),
      h('div', { className: 'grid min-w-0 flex-1 grid-cols-2 gap-x-4' },
        timingParts.map((part, index) => h('div', { key: part.key, className: 'flex min-w-0 items-center gap-2 text-caption-1-regular' },
          h('span', { className: DOT, style: { background: colorOf(part.key, index) } }),
          h('span', { className: 'min-w-0 flex-1 truncate text-text-secondary' }, part.label),
          h('span', { className: 'shrink-0 tabular-nums text-text-primary' }, fmtDuration(part.value)),
          h('span', { className: `${NUM} w-8 text-end` }, part.percent + '%'))))))

  const contextCard = h(ChartCard, {
    title: 'Current context',
    className: 'xl:col-span-2',
    aside: 'Window ' + fmtTokens(context.window) + ' tokens',
    footer: 'Estimated total ≈ ' + fmtTokens(context.estimated) + ' (estimated by characters) · Engine measured ' + fmtTokens(context.used) + ' (usage input + cache read)',
    hint: 'What this request actually fed the model: system prompt + tool definitions + message history',
  },
    h('div', { className: 'flex min-w-0 items-baseline gap-2' },
      h('span', { className: 'text-title-3-semibold tabular-nums text-text-primary' }, fmtTokens(context.used)),
      h('span', { className: HINT }, '/ ' + fmtTokens(context.window) + ' tokens'),
      h('span', {
        className: 'ms-auto rounded-md px-2 py-0.5 text-caption-1-medium ' + ((context.percent ?? 0) >= 80 ? 'bg-status-rose-background text-status-rose-text' : 'bg-background-secondary-default text-text-secondary'),
      }, (context.percent ?? 0) + '% used')),
    h(StackBar, { parts: browserParts, height: 12, label: 'Category breakdown of the current context' }),
    h('div', { className: 'grid min-w-0 grid-cols-2 gap-x-4 md:grid-cols-3' },
      browserParts.map((part, index) => h(LegendRow, { key: part.key, part, value: fmtTokens(part.tokens), index }))))

  const timelineCard = h(ChartCard, {
    title: 'Context timeline',
    className: 'xl:col-span-2',
    aside: points.length + ' sample points' + (compactions > 0 ? ' · ' + compactions + ' compactions' : ' · no compaction'),
    footer: points.length === 0
      ? 'No data yet'
      : 'From T' + points[0].turn + ' to T' + points[points.length - 1].turn + ' · Peak ' + fmtTokens(peakUsed) + ' / window ' + fmtTokens(context.window) + ' (' + (context.percent ?? 0) + '%) · dashed box marks a compaction point',
    hint: 'See at which step it hits the ceiling and whether it drops after compaction',
  },
    points.length === 0
      ? h(EmptyState, { title: 'No timeline to draw yet' })
      : h(Timeline, { points, window: context.window }))

  const browserCard = h(ChartCard, {
    title: 'Context browser',
    aside: browserParts.reduce((sum, part) => sum + Number(part.count ?? 0), 0) + ' items',
    footer: 'Browse by category: what is in this turn\'s context and how much each takes',
  },
    browserParts.map((part, index) => h('div', { key: part.key, className: LINE },
      h('span', { className: DOT, style: { background: colorOf(part.key, index) } }),
      h('span', { className: 'min-w-0 flex-1 truncate text-text-secondary', title: part.label }, part.label),
      h('span', { className: NUM + ' w-14 text-end' }, Number(part.count ?? 0) + ' items'),
      h('span', { className: NUM + ' w-14 text-end' }, fmtTokens(part.tokens)),
      h('span', { className: NUM + ' w-10 text-end' }, (part.percent ?? 0) + '%'))))

  /* This card answers "what is eating my context" -- a statistics question (issue #250: 251 injections exposed only 24 rows,
     17 of them taken by compaction points). So aggregate by source first, then show a few recent samples. */
  const inject = profile.inject !== null && typeof profile.inject === 'object' ? profile.inject : null
  const sample = events.slice(0, 8)
  const eventCard = h(ChartCard, {
    title: 'Context events',
    aside: inject === null ? 'No injection events' : 'Total ' + inject.total.count + ' · ' + fmtTokens(inject.total.tokens),
    footer: inject === null
      ? ''
      : 'Aggregated by source (tokens estimated by characters) · below are the latest ' + sample.length + ' samples; at most 4 compaction points are kept so real injections are no longer crowded out',
  },
    inject === null
      ? h(EmptyState, { title: 'No injection events in this session', hint: 'No skill catalog updates, state snapshots or compaction' })
      : [
        ...inject.rows.map((row, index) => h('div', { key: 'src-' + row.source, className: LINE },
          h('span', { className: DOT, style: { background: colorOf(String(row.source), index) } }),
          h('span', { className: 'min-w-0 flex-1 truncate text-text-secondary', title: row.label }, row.label),
          h('span', { className: NUM + ' w-14 text-end' }, row.count + ' times'),
          h('span', { className: NUM + ' w-16 text-end' }, fmtTokens(row.tokens)),
          h('span', { className: NUM + ' w-10 text-end' }, (row.percent ?? 0) + '%'))),
        inject.hidden > 0 ? h('div', { className: HINT }, inject.hidden + ' more sources not listed (smaller share)') : null,
        sample.length === 0 ? null : h('div', { className: HINT + ' mt-1' }, 'Recent events'),
        ...sample.map((event, index) => h('div', { key: String(event.at) + '-' + index, className: LINE },
          h('span', {
            className: 'shrink-0 rounded px-1.5 py-0.5 text-caption-2-medium '
              + (event.kind === 'compact' ? 'bg-status-yellow-background text-status-yellow-text' : 'bg-background-secondary-default text-text-secondary'),
          }, event.kind === 'compact' ? 'Compaction' : 'Injection'),
          h('span', { className: 'min-w-0 flex-1 truncate text-text-secondary', title: event.label }, event.label),
          h('span', { className: HINT + ' shrink-0' }, 'T' + event.turn + ' S' + event.step),
          h('span', { className: NUM + ' w-20 text-end' }, event.kind === 'compact'
            ? fmtTokens(event.from) + ' → ' + fmtTokens(event.to)
            : '+' + fmtTokens(event.tokens)))),
      ])

  const sessionName = String(profile.title ?? '').trim() || String(profile.sessionId ?? '').trim() || '(Unnamed session)'
  const picker = Array.isArray(options) && options.length > 1
    ? h(Select, {
      className: 'w-80',
      value: String(profile.sessionId ?? ''),
      options: options.map(item => ({
        value: String(item.sessionId ?? ''),
        label: (String(item.title ?? '').trim() || String(item.taskId ?? '').trim() || String(item.sessionId ?? '')) + ' · ' + fmtTime(Number(item.at ?? 0)),
      })),
      'aria-label': 'Choose a session to view',
      onChange: event => { if (typeof onPick === 'function') onPick(event.target.value) },
    })
    : null
  return h('div', { className: 'mt-1 flex min-w-0 flex-col gap-3', 'data-context-stats': '' },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-context-head': '' },
      h('span', { className: 'text-body-2-semibold text-text-primary', 'data-context-expert': '' }, expertLabel),
      h('span', { className: 'min-w-0 truncate text-body-2-regular text-text-secondary', title: String(profile.sessionId ?? ''), 'data-context-session': '' }, 'Session "' + sessionName + '"'),
      taskLabel === '' ? null : h('span', { className: HINT, 'data-context-task': '' }, taskLabel),
      h('span', { className: HINT }, '· ' + (profile.model === '' ? 'Unknown model' : profile.model) + ' · ' + Number(profile.turns ?? 0) + ' turns / ' + Number(profile.steps ?? 0) + ' steps · ' + Number(profile.toolCalls ?? 0) + ' tool calls' + (profile.startedAt > 0 ? ' · started ' + fmtTime(Math.round(profile.startedAt)) : '')),
      picker),
    h('div', { className: 'grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2' },
      tokenCard, timingCard, contextCard, timelineCard, browserCard, eventCard))
}
