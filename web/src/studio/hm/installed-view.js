/* Apps → Installed and Apps → Marketplace: the rows and cards over installed-apps.js (the projection of the DSH host registry). Rendering only: every state, label, reason and path comes from the model.

   Layout rules (the other Apps surfaces' rules): one column at 390px, `min-w-0` + `break-words` so nothing scrolls sideways, 44px targets, a visible focus ring on every control, and every status is TEXT
   (the dot is decoration, aria-hidden). A disabled action stays focusable (aria-disabled) and its reason is visible text it is described by. No BoardUI import: plain Node renders this with provideClient. */

import { client } from '../context.js'
import { APP_PIN_NOTE, appRegistryShared } from './app-registry.js'
import { hostBridge } from './host-bridge.js'
import { installedInvoke, installedProject } from './installed-apps.js'
import { installedStoreShared } from './installed-store.js'
import { HEYMOGUL_APPS, HEYMOGUL_APPS_NOTE, heymogulAppUrl } from './heymogul-apps.js'
import { useHostBridgeVersion } from './host-panels.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const CARD = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const TEXT = 'm-0 min-w-0 break-words text-sm text-slate-600 dark:text-slate-300'
const SMALL = 'm-0 min-w-0 break-words text-xs text-slate-600 dark:text-slate-300'
const BUTTON = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 ${FOCUS}`
const BUTTON_OFF = `inline-flex min-h-11 min-w-11 max-w-full cursor-not-allowed items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-center text-sm font-medium text-slate-600 dark:text-slate-300 ${FOCUS}`
const CHIP = 'inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold'
const CHIP_KIND = { 'built-in': `${CHIP} border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300`, 'third-party': `${CHIP} border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950 text-violet-800 dark:text-violet-300` }
const CHIP_PLAIN = `${CHIP} border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300`
const DOT = { ok: 'bg-emerald-600 dark:bg-emerald-400', off: 'bg-slate-500 dark:bg-slate-400', bad: 'bg-red-600 dark:bg-red-400', wait: 'bg-amber-600 dark:bg-amber-400', unknown: 'bg-slate-400 dark:bg-slate-500' }
const NOTICE = { info: 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-200', warn: 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-200' }
const FILTERS = Object.freeze([{ id: 'all', label: 'All' }, { id: 'built-in', label: 'Built-in' }, { id: 'third-party', label: 'Third-party' }])

const scopeOf = route => ({ workspaceId: route?.workspaceId, locationId: route?.locationId })

/** The shared read cache + registry, subscribed through useSyncExternalStore, with the first read on mount and a clock so "stale" appears without a click. */
function useInstalled() {
  const { React } = client()
  useHostBridgeVersion()
  const store = installedStoreShared()
  const registry = appRegistryShared()
  const host = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const registered = React.useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot)
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => { store.ensure() }, [store])
  React.useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(timer) }, [])
  return { store, registry, host, registered, now }
}

const projectNow = ({ registry, host, scope, now }) => installedProject({ apps: registry.getSnapshot().apps, isPinned: registry.isPinned, host, bridge: hostBridge(), scope, now })

function useRunner({ registry, host, scope, navigate }) {
  const { React } = client()
  const [feedback, setFeedback] = React.useState(null)
  const run = (rowId, actionId, label) => {
    const outcome = installedInvoke({
      project: () => projectNow({ registry, host: installedStoreShared().getSnapshot(), scope, now: Date.now() }), rowId, actionId,
      deps: { navigate, bridge: hostBridge(), registry },
    })
    setFeedback({ ok: outcome.ok, text: outcome.ok ? `${label}: done.` : `${label}: ${outcome.message}` })
    return outcome
  }
  return { feedback, run }
}

const reasonIdOf = (rowId, action) => `hm-installed-reason-${rowId}-${action.id}`.replace(/[^A-Za-z0-9_-]/g, '-')

function ActionButton({ action, rowId, rowLabel, run }) {
  const { h } = client()
  const reasonId = reasonIdOf(rowId, action)
  return h('button', {
    type: 'button', className: action.disabled ? BUTTON_OFF : BUTTON, 'data-hm-installed-action': action.id, 'aria-label': `${action.label}: ${rowLabel}`,
    ...(action.disabled ? { 'aria-disabled': 'true', 'aria-describedby': reasonId } : {}),
    onClick: event => { if (action.disabled) { event.preventDefault(); return } run(rowId, action.id, `${action.label} ${rowLabel}`) },
  }, action.label)
}

function StateBadge({ state }) {
  const { h } = client()
  return h('span', { className: CHIP_PLAIN, 'data-hm-installed-state': state.id },
    h('span', { 'aria-hidden': 'true', className: `inline-block h-2 w-2 shrink-0 rounded-full ${DOT[state.tone] ?? DOT.unknown}` }), state.label)
}

function InstalledCard({ row, run }) {
  const { h } = client()
  const actions = [row.actions.open, row.actions.configure, row.actions.pin, row.actions.manage].filter(action => action !== null)
  const buttons = actions.map(action => h(ActionButton, { key: action.id, action, rowId: row.id, rowLabel: row.label, run }))
  const reasons = actions.filter(action => action.disabled).map(action => ({ id: reasonIdOf(row.id, action), action: action.label, text: action.reason }))
  const titleId = `hm-installed-title-${row.id}`.replace(/[^A-Za-z0-9_-]/g, '-')
  return h('article', {
    className: `${CARD} flex w-full flex-col gap-3`, 'data-hm-installed-app': row.id, 'data-classification': row.classification, 'data-state': row.state.id, 'data-installed': 'true', 'aria-labelledby': titleId,
  },
    h('div', { className: 'flex min-w-0 items-start gap-3' },
      h('span', { 'aria-hidden': 'true', className: 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-950 text-base font-semibold text-indigo-800 dark:text-indigo-200' }, row.label === '' ? '?' : String(row.label).match(/[A-Za-z0-9]/)?.[0]?.toUpperCase() ?? '?'),
      h('div', { className: 'flex min-w-0 flex-1 flex-col gap-1' },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
          h('h3', { id: titleId, className: 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, row.label),
          h('span', { className: CHIP_KIND[row.classification], 'data-hm-installed-kind': row.classification }, row.classificationLabel),
          h(StateBadge, { state: row.state }),
          row.scaffold ? h('span', { className: CHIP_PLAIN, 'data-hm-installed-scaffold': '' }, 'Scaffold: not built yet') : null),
        h('p', { className: TEXT }, row.description))),
    h('dl', { className: 'm-0 grid min-w-0 grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs' },
      [['ID', row.id], ['Version', row.version.text], ['Source', row.source.text], ['Provided by', row.origin], ['Rail', row.placement]].flatMap(([term, value]) => [
        h('dt', { key: `t-${term}`, className: 'min-w-0 font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400' }, term),
        h('dd', { key: `d-${term}`, className: 'm-0 min-w-0 break-words text-slate-800 dark:text-slate-200', 'data-hm-installed-field': term.toLowerCase().replace(' ', '-') }, value),
      ])),
    h('p', { className: SMALL, 'data-hm-installed-detail': '' }, row.state.detail),
    h('p', { className: SMALL, 'data-hm-installed-removal': '' }, row.removal),
    h('div', { className: 'flex min-w-0 flex-wrap gap-2', role: 'group', 'aria-label': `Actions for ${row.label}` }, buttons),
    reasons.length > 0
      ? h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-1 p-0' },
        reasons.map(reason => h('li', { key: reason.id, id: reason.id, className: SMALL, 'data-hm-disabled-reason': `${row.id}:${reason.action}` }, `${reason.action} is unavailable: ${reason.text}`)))
      : null)
}

function SourceNotices({ model }) {
  const { h } = client()
  return model.notices.map(notice => h('div', { key: notice.id, role: notice.tone === 'warn' ? 'alert' : 'status', className: `min-w-0 break-words rounded-lg border px-4 py-3 text-sm font-medium ${NOTICE[notice.tone] ?? NOTICE.info}`, 'data-hm-installed-notice': notice.id }, notice.text))
}

/** Apps → Installed. */
export function InstalledApps({ route, navigate }) {
  const { h, React } = client()
  const scope = scopeOf(route)
  const { store, registry, host, now } = useInstalled()
  const [filter, setFilter] = React.useState('all')
  const model = projectNow({ registry, host, scope, now })
  const { feedback, run } = useRunner({ registry, host, scope, navigate })
  const shown = model.rows.filter(row => filter === 'all' || row.classification === filter)
  /* The raw source status (not the projected one): a refresh with a previous answer is labelled Stale/Refreshing in the projection, but the page is still busy and must say so. */
  const loading = host.inventory?.status === 'loading' || host.bundles?.status === 'loading'
  const stateLine = [`${model.summary.active} active`, `${model.summary.disabled} disabled`, `${model.summary.failed} failed or not registered`, `${model.summary.unknown} unknown`, ...(model.summary.other > 0 ? [`${model.summary.other} starting, stopping or not running`] : [])].join(' · ')
  return h('section', { className: 'flex min-w-0 flex-col gap-4', 'data-hm-installed': '', 'aria-labelledby': 'hm-installed-heading', 'aria-busy': loading ? 'true' : 'false' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center justify-between gap-2' },
        h('h2', { id: 'hm-installed-heading', className: 'm-0 min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, `Installed apps (${model.summary.total})`),
        h('button', { type: 'button', className: BUTTON, 'data-hm-installed-refresh': '', 'aria-label': 'Refresh the installed apps from the host registry', onClick: () => { void store.refresh() } }, loading ? 'Reading the host…' : 'Refresh')),
      h('p', { className: SMALL, 'data-hm-installed-scope': '' }, `Active scope: ${model.scope.summary}. The list is the same for every scope: apps are installed in the DSH host, not per workspace.`),
      h('p', { className: TEXT, 'data-hm-installed-summary': '' }, `Built-in ${model.summary.builtIn} · Third-party ${model.summary.thirdParty} · ${stateLine}`),
      h('p', { className: SMALL, 'data-hm-installed-source': '' }, `Source: the DSH host registry (plugin inventory ${model.sources.inventory.label.toLowerCase()}, plugin list ${model.sources.bundles.label.toLowerCase()}, panels ${model.sources.panels.label.toLowerCase()}). Nothing here is stored in this browser except your pin preference.`)),
    h(SourceNotices, { model }),
    feedback === null ? null : h('div', { role: feedback.ok ? 'status' : 'alert', className: `min-w-0 break-words rounded-lg border px-4 py-3 text-sm font-medium ${feedback.ok ? NOTICE.info : NOTICE.warn}`, 'data-hm-installed-feedback': feedback.ok ? 'ok' : 'refused' }, feedback.text),
    h('div', { role: 'group', 'aria-label': 'Show installed apps', className: 'flex min-w-0 flex-wrap gap-2' },
      FILTERS.map(option => {
        const count = option.id === 'all' ? model.summary.total : option.id === 'built-in' ? model.summary.builtIn : model.summary.thirdParty
        return h('button', { key: option.id, type: 'button', className: filter === option.id ? `${BUTTON} !border-indigo-600 !bg-indigo-600 !text-white hover:!bg-indigo-700` : BUTTON, 'aria-pressed': filter === option.id ? 'true' : 'false', 'data-hm-installed-filter': option.id, onClick: () => setFilter(option.id) }, `${option.label} (${count})`)
      })),
    shown.length > 0
      ? h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-1 gap-3 p-0 lg:grid-cols-2', 'data-hm-installed-list': '' }, shown.map(row => h('li', { key: row.id, className: 'flex min-w-0' }, h(InstalledCard, { row, run }))))
      : h('p', { className: `${CARD} ${TEXT}`, 'data-hm-installed-empty': filter }, loading ? 'Reading the host registry…' : 'Nothing matches this filter.'),
    filter !== 'built-in' && model.thirdPartyEmpty
      ? h('p', { className: `${CARD} ${TEXT}`, 'data-hm-installed-no-third-party': '' }, 'No third-party plugin is installed. Discover one in the Marketplace tab; installing happens in the host Plugins page.')
      : null,
    h('p', { className: SMALL, 'data-hm-installed-lifecycle': '' }, `Installing, enabling, disabling, updating and removing happen in the host Plugins page, with the host's own permissions and confirmations; this page only opens it. ${APP_PIN_NOTE} Installing or enabling an app grants it no access.`))
}

/** Apps → Marketplace: what the host can offer that is NOT installed. The host Plugin Market stays the way to install it. */
export function MarketplaceApps({ route, navigate }) {
  const { h } = client()
  const scope = scopeOf(route)
  const { store, registry, host, now } = useInstalled()
  const model = projectNow({ registry, host, scope, now })
  const { feedback, run } = useRunner({ registry, host, scope, navigate })
  const market = model.marketplace
  const loading = host.bundles?.status === 'loading'
  return h('section', { className: 'flex min-w-0 flex-col gap-4', 'data-hm-marketplace': '', 'aria-labelledby': 'hm-marketplace-heading', 'aria-busy': loading ? 'true' : 'false' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center justify-between gap-2' },
        h('h2', { id: 'hm-marketplace-heading', className: 'm-0 min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, market.known ? `Explore more apps (${market.entries.length})` : 'Explore more apps'),
        h('button', { type: 'button', className: BUTTON, 'data-hm-marketplace-refresh': '', 'aria-label': 'Refresh the marketplace list from the host', onClick: () => { void store.refresh() } }, loading ? 'Reading the host…' : 'Refresh')),
      h('p', { className: SMALL, 'data-hm-marketplace-installed': '' }, `${market.installedCount} installed app${market.installedCount === 1 ? '' : 's'} ${market.installedCount === 1 ? 'is' : 'are'} in the Installed tab and ${market.installedCount === 1 ? 'is' : 'are'} not offered again here.`)),
    market.known ? null : h('div', { role: 'alert', className: `min-w-0 break-words rounded-lg border px-4 py-3 text-sm font-medium ${NOTICE.warn}`, 'data-hm-marketplace-notice': market.source.id }, loading ? 'Reading the host plugin list…' : `The host plugin list is not available: ${market.source.detail} Use the host Plugin Market above to discover plugins.`),
    feedback === null ? null : h('div', { role: feedback.ok ? 'status' : 'alert', className: `min-w-0 break-words rounded-lg border px-4 py-3 text-sm font-medium ${feedback.ok ? NOTICE.info : NOTICE.warn}`, 'data-hm-installed-feedback': feedback.ok ? 'ok' : 'refused' }, feedback.text),
    market.known && market.entries.length === 0
      ? h('p', { className: `${CARD} ${TEXT}`, 'data-hm-marketplace-empty': '' }, 'The host lists nothing else to install right now. Other plugins can be found in the host Plugin Market (Discover).')
      : null,
    market.entries.length > 0
      ? h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-1 gap-3 p-0 lg:grid-cols-2', 'data-hm-marketplace-list': '' }, market.entries.map(entry => {
        const reasonId = `hm-market-reason-${entry.id}`.replace(/[^A-Za-z0-9_-]/g, '-')
        return h('li', { key: entry.id, className: 'flex min-w-0' },
          h('article', { className: `${CARD} flex w-full flex-col gap-2`, 'data-hm-market-app': entry.id, 'data-installed': 'false' },
            h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
              h('h3', { className: 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, entry.label),
              h('span', { className: CHIP_PLAIN, 'data-hm-market-state': 'not-installed' }, entry.stateLabel)),
            h('p', { className: TEXT }, entry.description === '' ? 'No description reported by the host.' : entry.description),
            h('p', { className: SMALL }, `Package ${entry.bundleName} · Version ${entry.version.text} · Source: ${entry.source}`),
            h('div', { className: 'flex min-w-0' }, h('button', {
              type: 'button', className: entry.install.disabled ? BUTTON_OFF : BUTTON, 'data-hm-market-install': entry.id, 'aria-label': `${entry.install.label}: ${entry.label}`,
              ...(entry.install.disabled ? { 'aria-disabled': 'true', 'aria-describedby': reasonId } : {}),
              onClick: event => { if (entry.install.disabled) { event.preventDefault(); return } run(entry.id, 'install', `Open Plugins for ${entry.label}`) },
            }, entry.install.label)),
            entry.install.disabled ? h('p', { id: reasonId, className: SMALL, 'data-hm-disabled-reason': entry.id }, entry.install.reason) : null,
            h('p', { className: SMALL }, 'Installing happens in the host Plugins page, with its own permission and confirmation. Nothing is installed from here.')))
      }))
      : null,
    h('section', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-heymogul-apps': '' },
      h('header', { className: 'flex min-w-0 flex-col gap-1' },
        h('h2', { className: 'm-0 min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, 'HeyMogul apps'),
        h('p', { className: SMALL, 'data-hm-heymogul-note': '' }, HEYMOGUL_APPS_NOTE)),
      h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-1 gap-3 p-0 lg:grid-cols-2', 'data-hm-heymogul-apps-list': '' }, HEYMOGUL_APPS.map(app => {
        const url = heymogulAppUrl(app)
        return h('li', { key: app.id, className: 'flex min-w-0' },
          h('article', { className: `${CARD} flex w-full flex-col gap-2`, 'data-hm-heymogul-app': app.id },
            h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
              h('h3', { className: 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, app.title),
              h('span', { className: CHIP_PLAIN, 'data-hm-heymogul-kind': app.type }, app.type),
              h('span', { className: CHIP_PLAIN }, app.category)),
            h('p', { className: TEXT }, app.description),
            h('p', { className: SMALL }, 'Opens on HeyMogul — not installed in this DSH host.'),
            h('div', { className: 'flex min-w-0' }, h('a', {
              href: url, target: '_blank', rel: 'noopener noreferrer', className: `${BUTTON} no-underline`,
              'data-hm-heymogul-open': app.id, 'aria-label': `Open ${app.title} on HeyMogul in a new tab`,
            }, 'Open ↗'))))
      }))))
}
