/* The DSH host panel (the host's own left sidebar) as a CONTEXTUAL, collapsible panel next to the HeyMogul shell.

   What the host allows (read from its own slot documentation, not assumed): a plugin cannot put a column to the LEFT of the host sidebar, and registering into the
   `sidebar` slot replaces the whole column (New Session, Plugins, Workspaces, Settings and Studio's own entry disappear with it). What it DOES allow is the
   public `ctx.layout.toggleSidebar()` (the host's own 56px-rail collapse). So the HeyMogul shell keeps the host sidebar intact and makes it collapsible from
   its own header, and collapses it ONCE when the shell opens so two full navigation shells never compete for the same screen.

   The shell cannot read the host's sidebar state (ILayout has no getter and the host DOM is not ours to read), so the state is derived from the one thing the
   shell may measure: where ITS OWN box starts. Pure functions here; the component is a thin button. */

import { client } from '../context.js'

/** The host sidebar is 264-420px wide expanded and 56px as a rail: any left edge beyond this is "expanded". */
export const EXPANDED_FROM = 150
export const AUTO_COLLAPSE_KEY = 'hm.hostPanel.autoCollapsed'

/** Below this FRAME width (the window) the host's sidebar is a modal drawer, not a column (dsh-client-ui-layout README), so there is nothing to collapse. */
export const HOST_DRAWER_BELOW = 768
export const hostSidebarIsDrawer = frameWidth => Number.isFinite(Number(frameWidth)) && frameWidth !== null && Number(frameWidth) < HOST_DRAWER_BELOW

/** 'expanded' | 'collapsed' | 'unknown' from the left edge of the shell's own box. */
export function hostPanelState(left) {
  // null / undefined / '' are 'not measured yet', which Number() would turn into 0 (a collapsed sidebar): they stay unknown
  if (left === null || left === undefined || left === '') return 'unknown'
  const edge = Number(left)
  if (!Number.isFinite(edge)) return 'unknown'
  return edge > EXPANDED_FROM ? 'expanded' : 'collapsed'
}

/** Has the automatic collapse already run in this browser session? Storage is read here, never in the shell (the shell does no I/O of its own). */
export function autoCollapseDone() {
  try { return typeof window !== 'undefined' && window.sessionStorage.getItem(AUTO_COLLAPSE_KEY) === '1' } catch { return false }
}
export function markAutoCollapsed() {
  try { window.sessionStorage.setItem(AUTO_COLLAPSE_KEY, '1') } catch { /* private mode: it may collapse again on the next load, which is harmless */ }
}

/**
 * Collapse once per browser session, only when it is expanded, the host really offers the toggle, and the person has not already been through it.
 * NEVER in host-native composition: there the host sidebar IS the HeyMogul navigation (its rows, workspaces and sessions), and collapsing it leaves a bare icon
 * strip with no labels (reported by the owner, 2026-12-13). The header control still lets a person collapse it on purpose.
 */
export function shouldAutoCollapse({ state, available, done, native = false }) {
  if (native === true) return false
  return state === 'expanded' && available === true && done !== true
}

/** Everything the control says, as text. `mobile` hides it: below 768px the host sidebar is a drawer, not a column. */
export function hostPanelModel({ state, availability, mobile = false }) {
  if (mobile) return { visible: false }
  const available = availability?.available === true
  if (!available) {
    return { visible: true, available: false, label: 'DSH host panel', reason: availability?.reason || 'The host does not expose its sidebar toggle in this runtime.', pressed: undefined }
  }
  const expanded = state === 'expanded'
  return {
    visible: true,
    available: true,
    pressed: expanded,
    label: expanded ? 'Hide DSH host panel' : 'Show DSH host panel',
    text: 'Host panel',
    hint: expanded
      ? 'Collapse the DSH host sidebar (sessions, plugins, workspaces) to its rail so HeyMogul navigation is the only full navigation on screen.'
      : 'Expand the DSH host sidebar: sessions, plugins and workspaces. It is the host\'s own panel, not HeyMogul.',
    reason: '',
  }
}

const BTN = 'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'

export function HostPanelControl({ model, onToggle }) {
  const { h } = client()
  if (model.visible !== true) return null
  const blocked = model.available !== true
  return h('button', {
    type: 'button', 'data-hm-host-panel': blocked ? 'unavailable' : (model.pressed ? 'expanded' : 'collapsed'),
    'aria-label': blocked ? `${model.label}: unavailable. ${model.reason}` : model.label,
    'aria-pressed': blocked ? undefined : (model.pressed ? 'true' : 'false'),
    'aria-disabled': blocked ? 'true' : undefined,
    title: blocked ? model.reason : model.hint,
    className: `${BTN}${blocked ? ' cursor-not-allowed opacity-60' : ''}`,
    onClick: () => { if (!blocked && typeof onToggle === 'function') onToggle() },
  }, blocked ? 'Host panel' : (model.pressed ? 'Hide host panel' : 'Host panel'))
}
