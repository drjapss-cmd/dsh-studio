/* Components for the DSH HOST capabilities inside the HeyMogul experience (Apps → Installed / Marketplace, Automation (DSH),
   Workspace Settings → DSH host, the Chat bridge card).

   They render only what host-model.js computes. A capability is either opened through the host's own public service (bridge), shown as a
   navigation to a Studio page, or described as living in the host (no button: there is nothing real to press). A bridge button whose host
   service is absent is aria-disabled WITH its reason as visible text, never a dead enabled button.

   No BoardUI import (plain Node can render these with provideClient({ h, React, toast })). Layout: one column at 390px, min-w-0 + break-words,
   44px targets, visible focus rings, and status is always text. */

import { client } from '../context.js'
import { entryById } from './host-capabilities.js'
import { hostBridge } from './host-bridge.js'
import { STATUS_LABEL, automationModel, chatBridgeModel, hostPaneModel } from './host-model.js'
import { buildPath } from './routes.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const CARD = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
const ACTION = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 ${FOCUS}`
const ACTION_OFF = `inline-flex min-h-11 min-w-11 max-w-full cursor-not-allowed items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-center text-sm font-medium text-slate-500 dark:text-slate-400 ${FOCUS}`
const TEXT = 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300'

/** Re-render when a host service appears or disappears (the bridge bumps its version on provide / withdraw). */
export function useHostBridgeVersion() {
  const { React } = client()
  const bridge = hostBridge()
  const subscribe = React.useMemo(() => listener => bridge.subscribe(listener), [bridge])
  const version = React.useCallback(() => bridge.version(), [bridge])
  return React.useSyncExternalStore(subscribe, version, version)
}

/** Open a bridged host capability. The host navigates on success; a refusal is shown, never swallowed. Returns the bridge outcome. */
export function runHostEntry(id) {
  const outcome = hostBridge().run(id)
  if (outcome.ok !== true) {
    const label = entryById(id)?.label ?? id
    const toast = client().toast
    if (typeof toast === 'function') toast(`${label}: ${outcome.message}`, 'error')
  }
  return outcome
}

/** One host capability. `entry` is an entryModel(...). */
export function HostEntryCard({ entry, navigate, headingLevel = 'h3' }) {
  const { h } = client()
  const action = entry.action
  const reasonId = `hm-host-reason-${entry.id}`
  const paragraph = (text, prefix, hook) => (text === '' ? null : h('p', { className: TEXT, ...(hook ?? {}) }, prefix === '' ? text : `${prefix} ${text}`))
  let control = null
  if (action.kind === 'bridge') {
    control = h('div', { className: 'flex min-w-0 flex-col gap-1' },
      h('button', {
        type: 'button', className: action.disabled ? ACTION_OFF : ACTION, 'data-hm-host-action': entry.id,
        ...(action.disabled ? { 'aria-disabled': 'true', 'aria-describedby': reasonId } : {}),
        onClick: event => { if (action.disabled) { event.preventDefault(); return } runHostEntry(entry.id) },
      }, action.label),
      action.disabled ? h('p', { id: reasonId, className: 'min-w-0 break-words text-xs text-slate-600 dark:text-slate-300', 'data-hm-disabled-reason': entry.id }, action.reason) : null)
  } else if (action.kind === 'navigate') {
    control = h('div', { className: 'flex min-w-0' },
      h('button', { type: 'button', className: ACTION, 'data-hm-host-action': entry.id, onClick: () => navigate(action.path) }, action.label))
  }
  return h('article', { className: `${CARD} flex flex-col gap-2`, 'data-hm-host-entry': entry.id, 'data-status': entry.status },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h(headingLevel, { className: 'min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, entry.label),
      h('span', { className: CHIP, 'data-status': entry.status }, STATUS_LABEL[entry.status] ?? entry.statusLabel)),
    h('p', { className: TEXT }, entry.description),
    h('p', { className: 'min-w-0 break-words text-sm font-medium text-slate-700 dark:text-slate-300', 'data-hm-host-where': entry.id }, `Where it lives: ${entry.host}`),
    paragraph(entry.note, '', undefined),
    paragraph(entry.limit, 'Limit:', undefined),
    paragraph(entry.semantics, '', undefined),
    paragraph(entry.permission, 'Permissions:', undefined),
    control)
}

const SECTION = 'mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6'

const scopeOf = route => ({ workspaceId: route?.workspaceId, locationId: route?.locationId })

/** Automation (DSH): the host capability, and the explicit contrast with HeyMogul Routines (a different thing). */
export function AutomationPage({ route, navigate }) {
  const { h } = client()
  useHostBridgeVersion()
  const model = automationModel(hostBridge(), scopeOf(route))
  const header = ['Aspect', 'DSH Automation task', 'HeyMogul Routine']
  return h('section', { className: SECTION, 'data-hm-automation': '', 'aria-labelledby': 'hm-title-automation' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('h1', { id: 'hm-title-automation', className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Automation (DSH)'),
      h('p', { className: TEXT }, 'Scheduled instructions delivered to a conversation by the DSH host. They run in the host, not in Studio.')),
    h(HostEntryCard, { entry: model.entry, navigate, headingLevel: 'h2' }),
    h('div', { className: 'flex min-w-0 flex-col gap-2' },
      h('h2', { id: 'hm-automation-contrast-title', className: 'text-base font-semibold text-slate-900 dark:text-slate-100' }, 'Automation tasks vs Routines'),
      /* Wide: a real table grid. Narrow: every row becomes a stacked card and each cell carries its own visible label, so nothing scrolls sideways. */
      h('div', { role: 'table', 'aria-labelledby': 'hm-automation-contrast-title', className: 'flex min-w-0 flex-col gap-2', 'data-hm-automation-contrast': '' },
        h('div', { role: 'row', className: 'hidden min-w-0 grid-cols-3 gap-3 px-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 sm:grid' },
          header.map(label => h('div', { key: label, role: 'columnheader', className: 'min-w-0 break-words' }, label))),
        model.contrast.map(row => h('div', {
          key: row.aspect, role: 'row', 'data-hm-contrast-row': row.aspect,
          className: 'grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 sm:grid-cols-3 sm:gap-3',
        },
          h('div', { role: 'rowheader', className: 'min-w-0 break-words text-sm font-semibold text-slate-900 dark:text-slate-100' }, row.aspect),
          h('div', { role: 'cell', className: 'min-w-0 break-words text-sm text-slate-700 dark:text-slate-300' },
            h('span', { className: 'block text-xs font-semibold text-slate-500 dark:text-slate-400 sm:hidden' }, 'DSH Automation task'), row.automation),
          h('div', { role: 'cell', className: 'min-w-0 break-words text-sm text-slate-700 dark:text-slate-300' },
            h('span', { className: 'block text-xs font-semibold text-slate-500 dark:text-slate-400 sm:hidden' }, 'HeyMogul Routine'), row.routine))))),
    h('p', { className: TEXT, 'data-hm-automation-note': '' }, model.note),
    h('div', { className: 'flex min-w-0' },
      h('button', { type: 'button', className: ACTION, 'data-hm-automation-routines': '', onClick: () => navigate(model.routinesPath) },
        'Go to Processes → Routines (a different feature, not these tasks)')))
}

/** Workspace Settings → DSH host: every inventory entry exactly once, grouped; narrowed to one group by ?group=. */
export function HostCapabilitiesPane({ scope, group = '', navigate }) {
  const { h } = client()
  useHostBridgeVersion()
  const model = hostPaneModel(hostBridge(), scope, { group })
  const allPath = buildPath({ ...scope, surfaceId: 'workspace-settings', query: { section: 'host' } })
  const shown = model.groups.reduce((sum, item) => sum + item.entries.length, 0)
  return h('section', { className: 'flex w-full min-w-0 flex-col gap-4 text-slate-900 dark:text-slate-100', 'data-hm-host-pane': group === '' ? 'all' : group, 'aria-labelledby': 'hm-title-host-pane' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('h2', { id: 'hm-title-host-pane', className: 'min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, 'DSH host'),
      h('p', { className: TEXT }, model.intro),
      h('p', { className: 'text-xs text-slate-500 dark:text-slate-400', 'data-hm-host-count': '' }, `Showing ${shown} of ${model.total} host capabilities.`),
      group !== ''
        ? h('div', { className: 'flex min-w-0' }, h('button', { type: 'button', className: ACTION, 'data-hm-host-show-all': '', onClick: () => navigate(allPath) }, 'Show all groups'))
        : null),
    model.groups.map(item => h('div', { key: item.id, className: 'flex min-w-0 flex-col gap-3', 'data-hm-host-group': item.id },
      h('h3', { className: 'min-w-0 break-words text-base font-semibold text-slate-800 dark:text-slate-200' }, item.label),
      item.entries.map(entry => h(HostEntryCard, { key: entry.id, entry, navigate, headingLevel: 'h4' })))))
}

/** Chat keeps ONE destination; the DSH conversation, a new session and the session list stay one click away in the host. */
export function ChatBridgeCard({ scope, navigate }) {
  const { h } = client()
  useHostBridgeVersion()
  const entries = chatBridgeModel(hostBridge(), scope)
  return h('section', { className: `${CARD} flex flex-col gap-3`, 'data-hm-chat-bridge': '', 'aria-labelledby': 'hm-title-chat-bridge' },
    h('h2', { id: 'hm-title-chat-bridge', className: 'min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, 'DSH conversations stay in the host'),
    h('p', { className: TEXT }, 'The DSH host keeps its own conversations and session list. Studio opens them where the host allows it; it does not copy them into HeyMogul Chat.'),
    entries.map(entry => h(HostEntryCard, { key: entry.id, entry, navigate, headingLevel: 'h3' })))
}

