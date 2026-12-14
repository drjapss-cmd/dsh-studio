/* The HeyMogul PROJECTS destination (route /w/:ws/l/:loc/projects): the list of DSH projects with filters, a work summary computed from the SAME cards as the
   project view, a local New Project Template + Scope review, and every page state (loading, populated, empty, filtered-empty, error, denied).

   Rendering only: rows, options, counts and every sentence come from projects-model.js. No BoardUI import (h / React come from client()), so Node renders it
   with react-dom/server. The persistent "Prototype — synthetic data" label belongs to the shell and is NOT repeated here.

   Filter state is kept in React state, not in the URL: routes.js lists only `view` and `issue` for the projects surface and this file does not widen it. */

import { client } from '../context.js'
import { DocSeedButton } from './doc-views.js'
import { BTN, BTN_OFF, BTN_QUIET, FOCUS, PANEL, SMALL, TEXT, ProjectChip, SyntheticChip, ViewStateNotice, WorkCounts } from './project-tabs.js'
import { FILTER_KEYS, PIN_NOTE, SEED_DISABLED_REASON, groupPinned, newProjectModel, projectsModel, readPinOverrides, writePinOverrides } from './projects-model.js'
import { buildPath } from './routes.js'

const FIELD = `min-h-11 w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 ${FOCUS}`
const LABEL = 'text-xs font-semibold text-slate-600 dark:text-slate-300'
const SELECTS = Object.freeze([
  ['app', 'App', 'apps', 'All apps'],
  ['template', 'Project type', 'templates', 'All project types'],
  ['status', 'Status', 'statuses', 'All statuses'],
  ['owner', 'Owner', 'owners', 'All owners'],
  ['location', 'Location', 'locations', 'All locations'],
])

const scopeOf = route => ({ workspaceId: route?.workspaceId, locationId: route?.locationId })
const projectPath = (route, projectId, view) => buildPath({ ...scopeOf(route), surfaceId: 'project', params: { projectId }, query: { view } })

/* ── New Project: Template + Scope review (local; creates nothing) ──────────── */

function NewProjectDialog({ route, navigate, onClose }) {
  const { h, React } = client()
  const [template, setTemplate] = React.useState('software_delivery')
  const [declared, setDeclared] = React.useState([])
  const panelRef = React.useRef(null)
  const model = newProjectModel(template, declared, scopeOf(route))
  React.useEffect(() => { if (panelRef.current !== null && typeof panelRef.current.focus === 'function') panelRef.current.focus() }, [])
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return }
    if (event.key !== 'Tab' || panelRef.current === null) return
    const items = [...panelRef.current.querySelectorAll('button, input, select, [tabindex="0"]')].filter(element => element.getAttribute('aria-hidden') !== 'true')
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = typeof document === 'undefined' ? null : document.activeElement
    if (event.shiftKey && (active === first || active === panelRef.current)) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
  }
  const toggleKind = kind => setDeclared(list => (list.includes(kind) ? list.filter(entry => entry !== kind) : [...list, kind]))
  const reasonId = 'hm-newproject-reason'
  return h('div', { className: 'fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4', 'data-hm-newproject-backdrop': '', onMouseDown: event => { if (event.target === event.currentTarget) onClose() } },
    h('div', {
      ref: panelRef, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hm-newproject-title', tabIndex: -1, 'data-hm-newproject': '', onKeyDown,
      className: `flex max-h-full w-full min-w-0 max-w-2xl flex-col gap-4 overflow-auto rounded-t-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-xl sm:rounded-2xl sm:p-6 ${FOCUS}`,
    },
      h('div', { className: 'flex min-w-0 flex-col gap-1' },
        h('h2', { id: 'hm-newproject-title', className: 'min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, 'New project: Template and Scope review'),
        h('p', { className: TEXT }, 'Review what a project of each type looks like. This review is local: it creates nothing.')),
      h('fieldset', { className: 'flex min-w-0 flex-col gap-2 border-0 p-0', 'data-hm-newproject-templates': '' },
        h('legend', { className: 'mb-1 text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Project type'),
        model.templates.map(entry => h('label', {
          key: entry.id, htmlFor: `hm-template-${entry.id}`, 'data-hm-template-option': entry.id,
          className: `flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 ${entry.id === template ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'}`,
        },
        h('input', { type: 'radio', name: 'hm-template', id: `hm-template-${entry.id}`, value: entry.id, checked: entry.id === template, onChange: () => setTemplate(entry.id), className: `mt-1 h-5 w-5 shrink-0 ${FOCUS}` }),
        h('span', { className: 'flex min-w-0 flex-col' }, h('span', { className: 'text-sm font-medium text-slate-900 dark:text-slate-100' }, entry.label), h('span', { className: SMALL }, entry.hierarchy))))),
      template === 'custom'
        ? h('fieldset', { className: 'flex min-w-0 flex-col gap-2 border-0 p-0', 'data-hm-newproject-declared': '' },
          h('legend', { className: 'mb-1 text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Declare the types this project uses'),
          h('div', { className: 'flex min-w-0 flex-wrap gap-2' }, model.customKinds.map(entry => h('label', { key: entry.kind, htmlFor: `hm-kind-${entry.kind}`, className: 'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100' },
            h('input', { type: 'checkbox', id: `hm-kind-${entry.kind}`, checked: entry.declared, onChange: () => toggleKind(entry.kind), 'data-hm-declare-kind': entry.kind, className: `h-5 w-5 ${FOCUS}` }), entry.label))))
        : null,
      h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 sm:grid-cols-2', 'data-hm-newproject-review': template },
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Project type'), h('dd', { className: 'm-0 text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-type': '' }, model.current.label)),
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Hierarchy'), h('dd', { className: 'm-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100', 'data-hm-newproject-hierarchy': '' }, model.current.hierarchy)),
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Version'), h('dd', { className: 'm-0 text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-version': '' }, `v${model.current.version}: a new project keeps this exact version`)),
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Tabs'), h('dd', { className: 'm-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-tabs': '' }, model.current.tabs.join(' · '))),
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Board columns'), h('dd', { className: 'm-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-columns': '' }, model.current.columns.join(' · '))),
        h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Evidence and gates'), h('dd', { className: 'm-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-gates': '' }, [...model.current.evidence, ...model.current.gates].join(' · '))),
        h('div', { className: 'min-w-0 sm:col-span-2' }, h('dt', { className: LABEL }, 'Scope'), h('dd', { className: 'm-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-newproject-scope': '' }, `${model.scope.workspace} · ${model.scope.location}`))),
      h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-newproject-actions': '' },
        h('p', { id: reasonId, role: 'note', className: 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm font-medium text-amber-900 dark:text-amber-200', 'data-hm-disabled-reason': 'create-project' }, model.createDisabledReason),
        h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
          h('button', { type: 'button', className: BTN_OFF, 'aria-disabled': 'true', 'aria-describedby': reasonId, 'data-hm-create-project': '', onClick: event => event.preventDefault() }, 'Create project'),
          h('button', { type: 'button', className: BTN, 'data-hm-open-project-settings': '', onClick: () => { onClose(); navigate(model.settingsPath) } }, model.settingsLabel),
          h('button', { type: 'button', className: BTN_QUIET, 'data-hm-newproject-cancel': '', onClick: onClose }, 'Cancel')))))
}

/* ── one project row ───────────────────────────────────────────────────────── */

function ProjectCard({ row, pinned, onPin, route, navigate }) {
  const { h } = client()
  const open = view => navigate(projectPath(route, row.id, view))
  const reasonId = `hm-open-reason-${row.id}`
  return h('article', { className: `${PANEL} flex flex-col gap-4`, 'data-hm-project-row': row.id, 'data-hm-template': row.template, 'aria-labelledby': `hm-project-${row.id}` },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h('h2', { id: `hm-project-${row.id}`, className: 'min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, row.name),
      row.key !== '' ? h(ProjectChip, {}, row.key) : null,
      h(ProjectChip, { tone: 'accent', 'data-hm-row-template': row.template, 'data-hm-row-template-version': String(row.templateVersion) }, `${row.templateLabel} v${row.templateVersion}`),
      h(ProjectChip, { 'data-hm-row-status': row.status }, row.statusLabel),
      row.isFixture ? h(SyntheticChip, {}) : null,
      pinned ? h(ProjectChip, { 'data-hm-row-pinned': '' }, 'Pinned (local)') : null),
    h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2' },
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Apps'),
        h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-row-apps': '' },
          row.primaryApp === '' ? 'No app recorded' : `Primary: ${row.primaryApp}`,
          row.primaryApp !== '' ? h('span', { className: 'block text-xs text-slate-500 dark:text-slate-400' }, row.linkedApps.length > 0 ? `Linked: ${row.linkedApps.join(', ')}` : 'No other linked app') : null)),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Owner'), h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-row-owner': '' }, row.owner === '' ? 'No owner recorded' : row.owner)),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Location'), h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-row-location': '' }, row.locationLabel)),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Last updated'), h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100', 'data-hm-row-updated': '' }, row.lastUpdatedLabel === '' ? 'No card activity yet' : row.lastUpdatedLabel)),
      h('div', { className: 'min-w-0 sm:col-span-2' }, h('dt', { className: LABEL }, 'Hierarchy'), h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100' }, row.hierarchy))),
    h('div', { className: 'flex min-w-0 flex-col gap-2' },
      h('h3', { className: LABEL }, 'Work summary'),
      h(WorkCounts, { summary: row.summary, label: `Work summary of ${row.name}` }),
      h('p', { className: SMALL }, 'Cancelled work items are kept apart: they never count as active or done.')),
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      row.openable
        ? h('button', { type: 'button', className: BTN, 'data-hm-open-project': row.id, 'aria-label': `Open project ${row.name}`, onClick: () => open('overview') }, 'Open project')
        : h('button', { type: 'button', className: BTN_OFF, 'aria-disabled': 'true', 'aria-describedby': reasonId, 'data-hm-open-project': row.id, 'aria-label': `Open project ${row.name} (unavailable)`, onClick: event => event.preventDefault() }, 'Open project'),
      row.openable ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-workitems': row.id, 'aria-label': `Open work items of ${row.name}`, onClick: () => open('work-items') }, 'Work items') : null,
      h('button', { type: 'button', className: BTN_QUIET, 'aria-pressed': pinned ? 'true' : 'false', 'data-hm-pin': row.id, title: PIN_NOTE, 'aria-label': `${pinned ? 'Unpin' : 'Pin'} ${row.name} (local only)`, onClick: () => onPin(row.id) }, pinned ? 'Unpin' : 'Pin'),
      row.openable ? null : h('span', { id: reasonId, className: SMALL }, 'This project id cannot be used in a route, so it cannot be opened here.')))
}

/* ── the page ──────────────────────────────────────────────────────────────── */

export function ProjectsPage({ route, navigate, state, onRetry, initialFilters, initialNewProject = false }) {
  const { h, React } = client()
  const [filters, setFilters] = React.useState(() => ({ app: '', template: '', status: '', owner: '', location: '', search: '', ...(initialFilters ?? {}) }))
  const [dialog, setDialog] = React.useState(Boolean(initialNewProject))
  const storage = typeof window === 'undefined' ? null : (() => { try { return window.localStorage } catch { return null } })()
  const [pinOverrides, setPinOverrides] = React.useState(() => readPinOverrides(storage))
  const openerRef = React.useRef(null)
  const model = projectsModel(state, filters)
  const set = (key, value) => setFilters(current => ({ ...current, [key]: value }))
  const clear = () => setFilters({ app: '', template: '', status: '', owner: '', location: '', search: '' })
  const groups = groupPinned(model.rows, pinOverrides)
  const isPinned = groups.isPinned
  const rows = [...groups.pinned, ...groups.others]
  const togglePin = id => {
    const row = model.rows.find(entry => entry.id === id)
    if (row === undefined) return
    setPinOverrides(current => { const next = { ...current, [id]: !groups.isPinned(row) }; writePinOverrides(storage, next); return next })
  }
  const closeDialog = () => { setDialog(false); if (openerRef.current !== null && typeof openerRef.current.focus === 'function') openerRef.current.focus() }
  const retry = typeof onRetry === 'function' ? onRetry : () => { if (typeof window !== 'undefined' && window.location?.reload) window.location.reload() }
  const ready = model.status === 'ready'
  const inboxLink = buildPath({ ...scopeOf(route), surfaceId: 'inbox' })
  const header = h('header', { className: 'flex min-w-0 flex-wrap items-start justify-between gap-3' },
    h('div', { className: 'flex min-w-0 flex-col gap-1' },
      h('h1', { id: 'hm-title-projects', className: 'min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Projects'),
      h('p', { className: TEXT }, 'Projects over the one work-item backend. Counts come from the same cards the Board and every project tab show.')),
    ready ? h('button', { ref: openerRef, type: 'button', className: BTN, 'data-hm-new-project': '', 'aria-haspopup': 'dialog', onClick: () => setDialog(true) }, 'New project') : null)

  let body
  if (!ready) {
    body = model.status === 'denied'
      ? h('div', { className: 'flex min-w-0 flex-col gap-3' },
        h(ViewStateNotice, { status: 'denied', message: 'You do not have access to the projects of this location. The project list stays hidden: it is not an empty list and it is not zero projects.', name: 'the projects' }),
        h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-denied-inbox': '', onClick: () => navigate(inboxLink) }, 'Go to Command')))
      : h(ViewStateNotice, { status: model.status, message: model.message, onRetry: retry, name: 'the projects' })
  } else if (model.pageState === 'empty') {
    body = h('div', { className: `${PANEL} flex flex-col gap-3`, role: 'note', 'data-hm-projects-state': 'empty' },
      h('h2', { className: 'text-base font-semibold text-slate-900 dark:text-slate-100' }, 'No projects yet'),
      h('p', { className: TEXT }, 'DSH has no project in this workspace. This is a true empty list, not an error and not a hidden one.'),
      h('p', { className: TEXT }, 'The synthetic demo fixture is seeded by an admin with POST /demo/heymogul/seed. It creates three projects and their cards as ordinary DSH cards.'),
      h('div', { className: 'flex min-w-0 flex-col gap-2' },
        h(DocSeedButton, { fixture: true, label: 'Seed demo fixture', onDone: retry }),
        h('p', { id: 'hm-seed-reason', className: SMALL, 'data-hm-seed-note': 'seed-fixture' }, SEED_DISABLED_REASON)))
  } else {
    body = h(React.Fragment, null,
      h('section', { className: `${PANEL} flex flex-col gap-3`, 'aria-label': 'Filter projects', 'data-hm-filters': '' },
        h('div', { className: 'grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3' },
          SELECTS.map(([key, label, optionKey, anyLabel]) => h('div', { key, className: 'flex min-w-0 flex-col gap-1' },
            h('label', { htmlFor: `hm-filter-${key}`, className: LABEL }, label),
            h('select', { id: `hm-filter-${key}`, className: FIELD, value: filters[key], 'data-hm-filter': key, onChange: event => set(key, event.target.value) },
              h('option', { value: '' }, anyLabel),
              model.options[optionKey].map(option => h('option', { key: option.value, value: option.value }, `${option.label} (${option.count})`))))),
          h('div', { className: 'flex min-w-0 flex-col gap-1' },
            h('label', { htmlFor: 'hm-filter-search', className: LABEL }, 'Search'),
            h('input', { id: 'hm-filter-search', type: 'search', className: FIELD, value: filters.search, placeholder: 'Name, key, app or owner', 'data-hm-filter': 'search', onChange: event => set('search', event.target.value) }))),
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-3' },
          model.filtersApplied.length > 0
            ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-clear-filters': '', onClick: clear }, 'Clear filters')
            : h('button', { type: 'button', className: BTN_OFF, 'aria-disabled': 'true', 'aria-describedby': 'hm-clear-reason', 'data-hm-clear-filters': '', onClick: event => event.preventDefault() }, 'Clear filters'),
          model.filtersApplied.length === 0 ? h('span', { id: 'hm-clear-reason', className: SMALL }, 'No filter is applied.') : null,
          h('span', { className: SMALL, 'data-hm-filter-scope': '' }, 'Filters apply to this view only; they are not saved in the address.'))),
      h('p', { role: 'status', 'aria-live': 'polite', className: 'text-sm font-medium text-slate-700 dark:text-slate-300', 'data-hm-result-count': String(model.counts.shown) },
        `Showing ${model.counts.shown} of ${model.counts.projects} project${model.counts.projects === 1 ? '' : 's'}`),
      model.pageState === 'filtered_empty'
        ? h('div', { className: `${PANEL} flex flex-col gap-3`, role: 'note', 'data-hm-projects-state': 'filtered-empty' },
          h('h2', { className: 'text-base font-semibold text-slate-900 dark:text-slate-100' }, 'No project matches these filters'),
          h('p', { className: TEXT }, `${model.counts.projects} project${model.counts.projects === 1 ? ' exists' : 's exist'}; ${model.filtersApplied.map(item => `${item.label}: ${item.value}`).join(', ')} hides all of them.`),
          h('div', {}, h('button', { type: 'button', className: BTN, 'data-hm-clear-filters-empty': '', onClick: clear }, 'Clear filters')))
        : h('div', { className: 'flex min-w-0 flex-col gap-6', 'data-hm-projects-state': 'populated', 'data-hm-projects': String(rows.length) },
          /* Pinned first, under its own heading: pinning visibly moves a project (review M12). The empty state says how to use it. */
          h('section', { className: 'flex min-w-0 flex-col gap-3', 'aria-labelledby': 'hm-pinned-heading', 'data-hm-pinned-section': String(groups.pinned.length) },
            h('h2', { id: 'hm-pinned-heading', className: 'text-sm font-semibold text-slate-700 dark:text-slate-300' }, `Pinned (${groups.pinned.length})`),
            groups.pinned.length === 0
              ? h('p', { className: SMALL, 'data-hm-pinned-empty': '' }, 'No project is pinned. Pin one with its Pin button to keep it at the top of this list.')
              : h('ul', { className: 'm-0 flex list-none flex-col gap-4 p-0', 'data-hm-pinned-list': '' }, groups.pinned.map(row => h('li', { key: row.id, className: 'min-w-0' }, h(ProjectCard, { row, pinned: true, onPin: togglePin, route, navigate }))))),
          h('section', { className: 'flex min-w-0 flex-col gap-3', 'aria-labelledby': 'hm-all-heading', 'data-hm-others-section': String(groups.others.length) },
            h('h2', { id: 'hm-all-heading', className: 'text-sm font-semibold text-slate-700 dark:text-slate-300' }, `All projects (${groups.others.length})`),
            groups.others.length === 0
              ? h('p', { className: SMALL }, 'Every project shown is pinned.')
              : h('ul', { className: 'm-0 flex list-none flex-col gap-4 p-0', 'data-hm-others-list': '' }, groups.others.map(row => h('li', { key: row.id, className: 'min-w-0' }, h(ProjectCard, { row, pinned: false, onPin: togglePin, route, navigate })))))),
      model.pageState === 'populated' ? h('p', { className: SMALL, 'data-hm-pin-note': '' }, PIN_NOTE) : null)
  }

  return h('section', { className: 'mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6', 'data-hm-projects-page': model.status === 'ready' ? model.pageState : model.status, 'data-hm-filter-keys': FILTER_KEYS.join(','), 'aria-labelledby': 'hm-title-projects' },
    header,
    body,
    dialog ? h(NewProjectDialog, { route, navigate, onClose: closeDialog }) : null)
}
