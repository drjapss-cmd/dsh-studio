/* Full IDs and hashes stay COPYABLE even when they are shown abbreviated (spec §7, P03). One component, used by every HeyMogul surface that shows an id, an exact
   commit SHA or a sha256: the visible text may be short ("4db8…c21e", "a1b2c3d4e5"), the title and the Copy button always carry the FULL value.

   `abbreviateId` is pure (Node tests import it directly); `CopyId` renders through client() like the other hm/ components. No BoardUI import. */

import { client } from '../context.js'

/** Visual abbreviation only: a value that already fits is returned as is. Never used for a comparison, a lookup or a copy. */
export function abbreviateId(value, { head = 10, tail = 0 } = {}) {
  const text = String(value ?? '')
  if (text.length <= head + tail + 1) return text
  return tail > 0 ? `${text.slice(0, head)}…${text.slice(-tail)}` : `${text.slice(0, head)}…`
}

/** Hash display used by the spec: sha256:4db8…c21e (first 4, last 4). */
export const abbreviateHash = (value, prefix = 'sha256:') => `${prefix}${abbreviateId(String(value ?? ''), { head: 4, tail: 4 })}`

const BTN = 'inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white px-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 max-sm:min-h-11 max-sm:min-w-11 max-sm:text-[11px]'

/** Copy text; resolves true when the browser accepted it. Falls back to a hidden textarea where the async clipboard API is missing. */
export async function copyText(value) {
  const text = String(value ?? '')
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText !== undefined) { await navigator.clipboard.writeText(text); return true }
  } catch { /* fall through to the legacy path */ }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok === true
  } catch { return false }
}

/**
 * @param {{ value: string, head?: number, tail?: number, hash?: boolean, label?: string }} props
 *   value  the FULL id / sha (what is copied)    head / tail  how much to show    hash  show as sha256:xxxx…yyyy    label  what it is ("Commit", "Run")
 */
export function CopyId({ value, head = 10, tail = 0, hash = false, label = 'ID' }) {
  const { h, React } = client()
  const [done, setDone] = React.useState('')
  const full = String(value ?? '')
  if (full === '') return h('span', { className: 'text-[11px] text-slate-500 dark:text-slate-400', 'data-hm-copy-id': '' }, 'not recorded')
  const shown = hash ? abbreviateHash(full) : abbreviateId(full, { head, tail })
  const copy = async () => { setDone((await copyText(full)) ? 'Copied' : 'Select and copy'); setTimeout(() => setDone(''), 1800) }
  return h('span', { className: 'inline-flex max-w-full items-center gap-1 align-middle', 'data-hm-copy-id': full },
    h('code', { className: 'min-w-0 break-all font-mono text-[11px] text-slate-800 dark:text-slate-200', title: full }, shown),
    h('button', { type: 'button', className: BTN, onClick: copy, 'aria-label': `Copy full ${label}: ${full}`, 'data-hm-copy': '' }, done === '' ? 'Copy' : done),
    h('span', { className: 'sr-only', role: 'status', 'aria-live': 'polite' }, done === '' ? '' : `${label} ${done === 'Copied' ? 'copied' : 'selected'}`))
}
