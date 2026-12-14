/* Scaffold surfaces for the HeyMogul shell: labelled placeholders for later prompts, the Apps directory and route problems.

   Rendering only: every string and path comes from scaffold-model.js. `navigate(path)` receives a canonical route path
   (`/w/<workspace>/l/<location>/...`). This file imports no BoardUI, so it renders in plain Node with a provided client context.

   Layout rules: one column at 390px (grids only open up from `sm`), `min-w-0` + `break-words` so nothing overflows horizontally,
   `min-h-11` (44px) targets, a visible focus ring on every interactive element, and status is always text (never colour alone). */

import { client } from '../context.js'
import { SYNTHETIC_NOTICE, appsDirectoryModel, routeProblemModel, scaffoldModel } from './scaffold-model.js'
import { hostBridge } from './host-bridge.js'
import { appsTabsModel } from './host-model.js'
import { ChatBridgeCard, HostEntryCard, useHostBridgeVersion } from './host-panels.js'
import { DocChatReferences } from './doc-views.js'
import { InstalledApps, MarketplaceApps } from './installed-view.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const PAGE = 'mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6'
const CARD = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
const LINK_BUTTON = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 ${FOCUS}`
const DISABLED_BUTTON = `inline-flex min-h-11 min-w-11 max-w-full cursor-not-allowed items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-center text-sm font-medium text-slate-600 dark:text-slate-300 ${FOCUS}`
const TAB_BASE = `inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border px-4 text-sm font-medium ${FOCUS}`
const TAB_ON = `${TAB_BASE} border-indigo-600 bg-indigo-600 text-white`
const TAB_OFF = `${TAB_BASE} border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800`

/** A tablist whose tabs navigate (the route owns the selected tab). `hook(tab)` adds a surface-specific data attribute. */
function TabList({ tabs, surfaceId, label, navigate, hook }) {
  const { h } = client()
  if (tabs.length === 0) return null
  const panelId = `hm-panel-${surfaceId}`
  const move = (event, index) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    navigate(next.path)
  }
  return h('div', { role: 'tablist', 'aria-label': label, className: 'flex max-w-full gap-2 overflow-x-auto pb-1', 'data-hm-tabs': surfaceId },
    tabs.map((tab, index) => h('button', {
      key: tab.id, type: 'button', role: 'tab', id: `hm-tab-${surfaceId}-${tab.id}`, 'aria-selected': tab.active ? 'true' : 'false', 'aria-controls': panelId,
      tabIndex: tab.active ? 0 : -1, className: tab.active ? TAB_ON : TAB_OFF,
      ...(hook === undefined ? {} : hook(tab)),
      onClick: () => navigate(tab.path), onKeyDown: event => move(event, index),
    }, tab.label)))
}

function Tabs({ model, navigate }) {
  return TabList({
    tabs: model.tabs, surfaceId: model.surfaceId, label: `${model.title} sections`, navigate,
    hook: model.surfaceId === 'processes' ? tab => ({ 'data-hm-process-tab': tab.id }) : undefined,
  })
}

/** A placeholder for a surface owned by a later prompt. It names that prompt, says it is not implemented, and keeps every control disabled WITH its reason. */
export function SurfaceScaffold({ route, navigate }) {
  const { h } = client()
  const model = scaffoldModel(route)
  if (model === null) return null
  const hasTabs = model.tabs.length > 0
  return h('section', { className: PAGE, 'data-hm-scaffold': model.surfaceId, 'aria-labelledby': `hm-title-${model.surfaceId}` },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h('h1', { id: `hm-title-${model.surfaceId}`, className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, model.title),
        h('span', { className: CHIP, 'data-hm-phase': model.phase.id }, model.phase.id === 'LATER' ? 'Later · not scheduled' : `${model.phase.id} · ${model.phase.title}`)),
      h('p', { className: 'text-xs font-medium text-slate-500 dark:text-slate-400', 'data-hm-synthetic': '' }, SYNTHETIC_NOTICE),
      h('p', { className: 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300' }, model.summary)),
    h('div', { role: 'note', className: 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200', 'data-hm-notice': '' }, model.notice),
    h(Tabs, { model, navigate }),
    h('div', { className: `${CARD} flex flex-col gap-3`, ...(hasTabs ? { role: 'tabpanel', id: `hm-panel-${model.surfaceId}` } : {}), 'data-hm-facts': '' },
      h('dl', { className: 'grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]' },
        model.facts.flatMap((fact, index) => [
          h('dt', { key: `t${index}`, className: 'min-w-0 break-words text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400' }, fact.label),
          h('dd', { key: `d${index}`, className: 'min-w-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-fact': fact.label }, fact.value),
        ]))),
    model.links.length > 0
      ? h('nav', { 'aria-label': `${model.title} links`, className: 'flex min-w-0 flex-wrap gap-2', 'data-hm-links': '' },
        model.links.map(link => h('button', { key: link.path + link.label, type: 'button', className: LINK_BUTTON, title: link.reason, onClick: () => navigate(link.path) }, link.label)))
      : null,
    /* The Chat placeholder stays a labelled P04 scaffold; this card is REAL: it opens the DSH host's own conversation / session list. */
    model.surfaceId === 'chat' ? h(ChatBridgeCard, { scope: { workspaceId: route.workspaceId, locationId: route.locationId }, navigate }) : null,
    /* Chat references: the documents a thread cites open the SAME artifact id and version as Project Artifacts and Drive (doc-views.js); the Chat page keeps no copy. */
    model.surfaceId === 'chat' || model.surfaceId === 'chat-group'
      ? h(DocChatReferences, { threadId: String(route.params?.threadId ?? route.query?.thread ?? ''), route, navigate, name: 'Documents referenced by chat threads', className: `${CARD} flex flex-col gap-2` }) : null,
    model.controls.length > 0
      ? h('div', { className: `${CARD} flex flex-col gap-3`, 'data-hm-controls': '' },
        h('h2', { className: 'text-sm font-semibold text-slate-700 dark:text-slate-300' }, 'Future actions (disabled in this build)'),
        h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-3 p-0' },
          model.controls.map(entry => {
            const reasonId = `hm-reason-${model.surfaceId}-${entry.id}`
            return h('li', { key: entry.id, className: 'flex min-w-0 flex-col gap-1' },
              h('button', { type: 'button', className: DISABLED_BUTTON, 'aria-disabled': 'true', 'aria-describedby': reasonId, 'data-hm-control': entry.id, onClick: event => event.preventDefault() }, entry.label),
              h('p', { id: reasonId, className: 'min-w-0 break-words text-xs text-slate-600 dark:text-slate-300', 'data-hm-disabled-reason': entry.id }, entry.disabledReason))
          })))
      : null,
    h('p', { className: 'min-w-0 break-words text-xs text-slate-500 dark:text-slate-400', 'data-hm-route-detail': '' }, model.routeDetail))
}

/** The Apps destination. Tabs: Apps (DSH Delivery) | Installed | Marketplace. Installed and Marketplace are the DSH host's REAL plugin pages, opened through the host bridge. */
export function AppsDirectory({ route, navigate }) {
  const { h } = client()
  useHostBridgeVersion()
  const model = appsDirectoryModel(route ?? undefined)
  const scope = { workspaceId: route?.workspaceId, locationId: route?.locationId }
  const tabs = appsTabsModel(route ?? { query: {} }, hostBridge(), scope)
  const body = tabs.active === 'apps'
    ? [
      model.cards.map(card => h('article', { key: card.id, className: `${CARD} flex flex-col gap-3`, 'data-hm-app': card.id },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
          h('h2', { className: 'min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, card.title),
          h('span', { className: CHIP }, 'Enabled')),
        h('p', { className: 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300' }, card.description),
        h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2' },
          card.pages.map(page => h('li', { key: page.page, className: 'min-w-0' },
            h('button', { type: 'button', className: `${LINK_BUTTON} w-full flex-col items-start text-left`, 'data-hm-app-page': page.page, onClick: () => navigate(page.path) },
              h('span', { className: 'font-semibold' }, page.label),
              h('span', { className: 'break-words text-xs font-normal text-slate-600 dark:text-slate-300' }, page.hint)))))),
      ),
      h('p', { key: 'note', className: 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300', 'data-hm-apps-note': '' }, model.note),
    ]
    : [
      h('p', { key: 'blurb', className: 'min-w-0 break-words text-sm text-slate-600 dark:text-slate-300', 'data-hm-apps-blurb': tabs.active }, tabs.blurb),
      /* Marketplace: the host Plugin Market handoff first, then what the host lists that is NOT installed. Installed: the unified inventory first, then the host's own plugin-management entries. */
      tabs.active === 'marketplace' ? tabs.entries.map(entry => h(HostEntryCard, { key: entry.id, entry, navigate, headingLevel: 'h2' })) : null,
      h(tabs.active === 'installed' ? InstalledApps : MarketplaceApps, { key: 'inventory', route, navigate }),
      tabs.active === 'installed'
        ? h('div', { key: 'host', className: 'flex min-w-0 flex-col gap-3', 'data-hm-installed-host': '' },
          h('h2', { className: 'min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, 'Host plugin management'),
          tabs.entries.map(entry => h(HostEntryCard, { key: entry.id, entry, navigate, headingLevel: 'h3' })))
        : null,
    ]
  return h('section', { className: tabs.active === 'apps' ? PAGE : PAGE.replace('max-w-3xl', 'max-w-5xl'), 'data-hm-apps': tabs.active, 'aria-labelledby': 'hm-title-apps' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('h1', { id: 'hm-title-apps', className: 'text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Apps'),
      h('p', { className: 'text-xs font-medium text-slate-500 dark:text-slate-400', 'data-hm-synthetic': '' }, SYNTHETIC_NOTICE)),
    TabList({ tabs: tabs.tabs, surfaceId: 'apps', label: 'Apps sections', navigate, hook: tab => ({ 'data-hm-apps-tab': tab.id }) }),
    model.unknownApp !== ''
      ? h('div', { role: 'note', className: 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200', 'data-hm-unknown-app': model.unknownApp },
        `The app "${model.unknownApp}" is not part of this demonstration.`)
      : null,
    h('div', { role: 'tabpanel', id: 'hm-panel-apps', 'aria-labelledby': `hm-tab-apps-${tabs.active}`, className: 'flex min-w-0 flex-col gap-4' }, body))
}

/** Shown when a hash does not parse into a route. Each reason has its own wording and a way back to Inbox. */
export function RouteProblem({ result, navigate }) {
  const { h } = client()
  const model = routeProblemModel(result)
  return h('section', { className: PAGE, role: 'alert', 'data-hm-route-error': model.reason },
    h('p', { className: 'text-xs font-medium text-slate-500 dark:text-slate-400', 'data-hm-synthetic': '' }, SYNTHETIC_NOTICE),
    h('h1', { className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, model.title),
    h('p', { className: 'min-w-0 break-words text-sm text-slate-700 dark:text-slate-300' }, model.message),
    h('div', {}, h('button', { type: 'button', className: LINK_BUTTON, onClick: () => navigate(model.action.path) }, model.action.label)))
}
