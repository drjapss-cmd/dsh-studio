/* Page-level components lifted out of client.src.js; shared handles come from the studio context.
 *
 * All styling goes through BoardUI tokens:
 *   - Progress bar: use the host ProgressBar (BoardUI Meter) when available; otherwise the same track + token background,
 *     instead of hand-written track / fill classes;
 *   - Burndown chart: SVG fill/stroke use Tailwind fill-* / stroke-* (accent family),
 *     no longer relying on hand-written rules in legacy CSS;
 *   - Empty state: boardui/empty-state.
 */

import { client } from './context.js'
import { EmptyState } from '../boardui/empty-state'

/* Track and fill: accent is the BoardUI primary family; over/warn use the status rose / orange. */
const TRACK = 'relative h-1.5 w-full overflow-hidden rounded-full bg-border-button-default'
const FILL = 'block h-full rounded-full transition-[width] duration-200'
const FILL_TONE = {
  over: 'bg-status-rose-text',
  warn: 'bg-status-orange-text',
  ok: 'bg-accent-500',
}

export function ProgressField({ value, tone }) {
  const { h, kit } = client()
  const Bar = kit('ProgressBar')
  const pctValue = Math.max(0, Math.min(100, Number(value) || 0))
  if (Bar !== null) return h(Bar, { value: pctValue, tone })
  const fill = FILL_TONE[tone] ?? FILL_TONE.ok
  return h('div', { className: TRACK, 'data-progress-track': '', role: 'progressbar', 'aria-valuenow': pctValue, 'aria-valuemin': 0, 'aria-valuemax': 100 },
    h('span', { className: `${FILL} ${fill}`, style: { width: `${pctValue}%` } }))
}

export function BurnChart({ series }) {
  const { h } = client()
  const points = Array.isArray(series) ? series : []
  if (points.length === 0) return h(EmptyState, { title: 'No data yet.' })
  const values = points.map(item => Math.max(0, Number(item.remaining) || 0))
  const max = Math.max(1, ...values)
  const step = points.length === 1 ? 100 : 100 / (points.length - 1)
  const coords = points.map((item, index) => ({
    x: index * step,
    y: 38 - (values[index] / max) * 32,
    remaining: values[index],
    day: String(item.day ?? ''),
  }))
  const line = coords.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ')
  const area = `${line} L100,40 L0,40 Z`
  const last = coords[coords.length - 1]
  return h('div', { className: 'flex flex-col gap-1', 'data-burn-chart': '' },
    /* Chart height raised from h-10 to h-28: 40px tall by 700px wide = 18:1 made rises/falls nearly invisible (review P1-7).
       preserveAspectRatio="none" stretches dots into short dashes, so **dots are drawn in HTML** (true circles),
       and SVG only draws the line and area. */
    h('div', { className: 'relative h-28', 'data-burn-plot': '' },
      h('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', className: 'h-full w-full', role: 'img', 'aria-label': `Burndown trend: from ${coords[0].remaining} cards down to ${last.remaining}`, 'data-burn-svg': '' },
        h('title', null, 'Burndown trend'),
        h('path', { d: area, className: 'fill-accent-500/10 stroke-none' }),
        h('path', { d: line, className: 'fill-none stroke-accent-500', strokeWidth: '1', vectorEffect: 'non-scaling-stroke' }),
      ),
      h('span', {
        className: 'absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent-500',
        style: { left: '100%', top: `${Math.min(96, Math.max(4, (last.y / 40) * 100))}%` },
        'aria-hidden': 'true',
      }),
      h('span', { className: 'absolute left-0 top-0 text-caption-2-medium tabular-nums text-text-secondary' }, `Start ${coords[0].remaining}`),
      h('span', { className: 'absolute right-0 text-caption-2-medium tabular-nums text-text-secondary', style: { top: `${Math.min(96, Math.max(4, (last.y / 40) * 100))}%`, transform: 'translateY(-50%)' } }, `${last.remaining} left`),
    ),
    h('div', { className: 'flex justify-between text-caption-2-regular text-text-secondary', 'data-burn-axis': '' },
      h('span', {}, coords[0].day),
      h('span', {}, coords[coords.length - 1].day),
    ),
  )
}
