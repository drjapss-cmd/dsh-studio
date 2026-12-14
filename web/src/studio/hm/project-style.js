/* The shared look of the Project views (tokens + the two chips). Split out of project-tabs.js so the Project settings view and the Overview / Work items / Runs
   extras can use the same classes without importing each other in a circle. Rendering helpers only: no state, no fetch. */

import { client } from '../context.js'
import { SYNTHETIC_LABEL } from './projects-model.js'

export const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
export const PANEL = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
export const BTN = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-600 disabled:hover:bg-slate-100 dark:disabled:border-slate-700 dark:disabled:bg-slate-800 dark:disabled:text-slate-300 dark:disabled:hover:bg-slate-800 ${FOCUS}`
export const BTN_QUIET = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-center text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-600 disabled:hover:bg-slate-100 dark:disabled:border-slate-700 dark:disabled:bg-slate-800 dark:disabled:text-slate-300 dark:disabled:hover:bg-slate-800 ${FOCUS}`
export const BTN_OFF = `inline-flex min-h-11 min-w-11 max-w-full cursor-not-allowed items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-center text-sm font-medium text-slate-600 dark:text-slate-300 ${FOCUS}`
export const TEXT = 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300'
export const SMALL = 'min-w-0 break-words text-xs text-slate-500 dark:text-slate-400'
export const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300'
export const CHIP_ACCENT = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
export const CHIP_WARN = 'inline-flex min-h-6 items-center rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200'
export const CHIP_ALERT = 'inline-flex min-h-6 items-center rounded-full border border-rose-300 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300'
export const H3 = 'min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100'
export const cap = value => { const text = String(value ?? ''); return text === '' ? '' : text[0].toUpperCase() + text.slice(1).replace(/_/g, ' ') }
export const WRAP = 'mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-4'

export function ProjectChip({ tone = 'plain', children, ...rest }) {
  const { h } = client()
  const className = tone === 'accent' ? CHIP_ACCENT : tone === 'warn' ? CHIP_WARN : tone === 'alert' ? CHIP_ALERT : CHIP
  return h('span', { className, ...rest }, children)
}

/** Everything that comes from a fixture instead of from DSH is labelled with this. */
export function SyntheticChip() {
  const { h } = client()
  return h('span', { className: CHIP, title: 'Not a DSH record: a labelled synthetic fixture', 'data-hm-synthetic-chip': '' }, SYNTHETIC_LABEL)
}

