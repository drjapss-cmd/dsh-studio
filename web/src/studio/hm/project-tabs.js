/* The tabs of one HeyMogul project: Overview, Work items, Runs & Handoffs, Artifacts, Decisions (Board is the lead's slot) and the development-only Preview
   state selector. Rendering only: every fact, count, path and sentence comes from projects-model.js.

   Imports no BoardUI (components get `h` / `React` from client()), so Node renders them with react-dom/server.
   Props shared by every tab: { route, navigate, state, projectId, onOpenWorkItem, showPreview }.
   Layout rules: one column at 390px, min-w-0 + break-words, 44px targets, visible focus rings, status is always TEXT, motion-safe: for animation.
   Every <button> carries a rounded-* class (the Studio button reset strips padding and background from any button without one). */

import { client } from '../context.js'
import { CopyId } from './copy-id.js'
import { DocDecisionRecords, DocLinkList, DocProjectArtifacts, DocRunEvidence, useDocLibrary, useDocViewer } from './doc-views.js'
import { docDecisionLinkModels } from './doc-model.js'
import { CaseRowsPanel, IntakePanel, ReleaseJourney, RisksPanel } from './project-extras.js'
import { buildPath } from './routes.js'
import { PREVIEW_STATES } from './work-item-fixtures.js'
import {
  BOARD_DONE_NOTE, PREVIEW_IDS, SYNTHETIC_LABEL, dependencyText, formatUtc, previewProjectState, previewStore, projectIntakeModel, projectTree, projectViewModel, requirementPath, visibleRows, workItemPath,
} from './projects-model.js'

import { BTN, BTN_OFF, BTN_QUIET, CHIP, CHIP_ACCENT, CHIP_WARN, CHIP_ALERT, FOCUS, H3, PANEL, ProjectChip, SMALL, SyntheticChip, TEXT, WRAP, cap } from './project-style.js'
export { BTN, BTN_OFF, BTN_QUIET, FOCUS, PANEL, ProjectChip, SMALL, SyntheticChip, TEXT }

/* ── small shared pieces ────────────────────────────────────────────────────── */

const COUNT_LABELS = Object.freeze([
  ['active', 'Active', 'Not done and not cancelled'],
  ['done', 'Done', 'Board Done: not a release'],
  ['blocked', 'Blocked', 'Part of Active that is flagged blocked'],
  ['cancelled', 'Cancelled', 'Kept apart: never counted as active or done'],
])

/** The ONE rendering of a project's work summary. The list and every project tab use it with the same projectWorkSummary numbers. */
export function WorkCounts({ summary, label = 'Work summary' }) {
  const { h } = client()
  if (summary === null || summary === undefined) return null
  return h('dl', { className: 'm-0 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4', 'aria-label': label, 'data-hm-work-counts': '' },
    COUNT_LABELS.map(([key, text, hint]) => h('div', { key, className: 'min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2', title: hint, 'data-hm-count-box': key },
      h('dt', { className: 'text-xs font-semibold text-slate-500 dark:text-slate-400' }, text),
      h('dd', { className: 'm-0 text-lg font-semibold text-slate-900 dark:text-slate-100', 'data-hm-count': key }, String(summary[key])))))
}

/** loading / error / denied are NEVER rendered as an empty or zero project. */
export function ViewStateNotice({ status, message, onRetry, name = 'this view' }) {
  const { h } = client()
  if (status === 'loading') {
    return h('div', { role: 'status', className: `${PANEL} flex flex-col gap-3`, 'data-hm-view-state': 'loading' },
      h('p', { className: 'text-sm font-semibold text-slate-700 dark:text-slate-300' }, `Loading ${name}…`),
      h('div', { className: 'flex flex-col gap-2', 'aria-hidden': 'true' }, [0, 1, 2].map(index => h('div', { key: index, className: 'h-4 rounded bg-slate-200 dark:bg-slate-700 motion-safe:animate-pulse' }))),
      h('p', { className: SMALL }, message))
  }
  if (status === 'error') {
    return h('div', { role: 'alert', className: 'flex min-w-0 flex-col gap-3 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950 p-4', 'data-hm-view-state': 'error' },
      h('p', { className: 'text-sm font-semibold text-rose-700 dark:text-rose-300' }, `Error: ${name} could not be loaded`),
      h('p', { className: 'min-w-0 break-words text-sm text-slate-700 dark:text-slate-300' }, message),
      h('div', {}, h('button', { type: 'button', className: BTN, 'data-hm-retry': '', onClick: () => { if (typeof onRetry === 'function') onRetry() } }, 'Retry')))
  }
  if (status === 'denied') {
    return h('div', { role: 'note', className: 'flex min-w-0 flex-col gap-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 p-4', 'data-hm-view-state': 'denied' },
      h('p', { className: 'text-sm font-semibold text-amber-900 dark:text-amber-200' }, `Access denied: ${name}`),
      h('p', { className: 'min-w-0 break-words text-sm text-slate-700 dark:text-slate-300' }, message),
      h('p', { className: SMALL }, 'The details are hidden on purpose. A denied project is not a project with zero work items.'))
  }
  return null
}

/** The banner every preview variant carries: it names the state and says it is a preview. */
export function PreviewBanner({ model }) {
  const { h } = client()
  if (!model.preview) return null
  return h('div', { role: 'note', className: 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200', 'data-hm-preview-banner': model.preview.id }, model.banner)
}

function AttentionList({ items }) {
  const { h } = client()
  if (!items || items.length === 0) return null
  return h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-attention': '' },
    h('h3', { className: H3 }, 'Flagged in this preview'),
    h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, items.map((item, index) => h('li', { key: index, className: 'flex min-w-0 flex-wrap items-start gap-2', 'data-hm-attention-item': item.kind },
      h(ProjectChip, { tone: 'warn' }, 'Flagged'),
      h('span', { className: TEXT }, item.text)))))
}

/* ── the model every tab reads ──────────────────────────────────────────────── */

function previewIdFor(showPreview, override) {
  const { React } = client()
  const stored = React.useSyncExternalStore(previewStore.subscribe, previewStore.get, previewStore.get)
  if (!showPreview) return ''
  return PREVIEW_IDS.includes(override) ? override : stored
}

const scopeOfRoute = route => ({ workspaceId: route?.workspaceId, locationId: route?.locationId })

/** The model of one project view, with the development-only preview applied when `showPreview` is on. */
export function useProjectView({ route, state, projectId, showPreview = false, previewState }) {
  const base = projectViewModel(state, projectId, scopeOfRoute(route))
  const id = previewIdFor(showPreview, previewState)
  return id === '' ? base : previewProjectState(base, id)
}

function NotOffered({ view, projectId, route, navigate, label }) {
  const { h } = client()
  const back = buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId: 'project', params: { projectId }, query: { view: 'overview' } })
  return h('div', { role: 'note', className: `${PANEL} flex flex-col gap-3`, 'data-hm-not-offered': view },
    h('p', { className: 'text-sm font-semibold text-slate-900 dark:text-slate-100' }, `This view is not part of the ${label} project type`),
    h('p', { className: TEXT }, 'A project shows only the views its type uses. Overview and Work items are always available.'),
    h('div', {}, h('button', { type: 'button', className: BTN, 'data-hm-back-overview': '', onClick: () => navigate(back) }, 'Back to Overview')))
}

/** Wraps a tab: the preview banner, the loading / error / denied states, or the tab body. */
export function TabFrame({ view, props, render }) {
  const { h } = client()
  const model = useProjectView(props)
  const { projectId, route, navigate } = props
  if (view !== 'settings' && !model.def.tabs.includes(view)) return h(NotOffered, { view, projectId, route, navigate, label: model.def.label })
  const body = model.status === 'ready'
    ? render(model)
    : h(ViewStateNotice, { status: model.status, message: model.message, onRetry: props.onRetry, name: 'this project' })
  return h('section', { className: WRAP, 'data-hm-tab': view, 'data-hm-view-status': model.status, 'aria-label': `${view} of project ${projectId}` },
    h(PreviewBanner, { model }),
    body)
}

/* ── Preview state selector (development only) ──────────────────────────────── */

export function PreviewStateBar({ showPreview = false, previewState }) {
  const { h, React } = client()
  const stored = React.useSyncExternalStore(previewStore.subscribe, previewStore.get, previewStore.get)
  if (!showPreview) return null
  const current = PREVIEW_IDS.includes(previewState) ? previewState : stored
  const entry = PREVIEW_STATES.find(item => item.id === current)
  return h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 px-3 py-2', 'data-hm-preview-bar': '' },
    h('label', { htmlFor: 'hm-preview-state', className: 'text-xs font-semibold text-slate-600 dark:text-slate-300' }, 'Preview state (development only)'),
    h('select', {
      id: 'hm-preview-state', value: current, 'data-hm-preview-select': '', style: { minHeight: 44 },
      className: `min-h-11 min-w-0 max-w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 ${FOCUS}`,
      onChange: event => previewStore.set(event.target.value),
    }, PREVIEW_STATES.map(item => h('option', { key: item.id, value: item.id }, item.label))),
    h('span', { className: SMALL, 'data-hm-preview-note': current }, `${entry?.note ?? ''} Local fixture state only: the server is never changed.`))
}

/* ── Overview ───────────────────────────────────────────────────────────────── */

export function Fact({ label, children, hook }) {
  const { h } = client()
  return h('div', { className: 'min-w-0', ...(hook ? { 'data-hm-fact': hook } : {}) },
    h('dt', { className: 'text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400' }, label),
    h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100' }, children))
}

function PlanCard({ plan }) {
  const { h } = client()
  if (plan === null || plan === undefined) {
    return h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-plan': 'none' },
      h('h3', { className: H3 }, 'Plan artifact'),
      h('p', { className: TEXT }, 'No plan artifact is recorded for this project. The plan, when there is one, is a single versioned artifact.'))
  }
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-plan': plan.id },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h('h3', { className: H3 }, 'Plan artifact'),
      h(SyntheticChip, {}),
      plan.stale ? h(ProjectChip, { tone: 'warn', 'data-hm-plan-stale': '' }, `Stale: revision ${plan.revision} supersedes this`) : h(ProjectChip, { tone: 'accent' }, 'Latest revision')),
    h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2' },
      h(Fact, { label: 'Plan', hook: 'plan-title' }, `${plan.title} (${plan.id})`),
      h(Fact, { label: 'Revision', hook: 'plan-revision' }, plan.supersedesRevision ? `Revision ${plan.shownRevision} — supersedes revision ${plan.supersedesRevision}` : `Revision ${plan.shownRevision}`),
      h(Fact, { label: 'Author' }, plan.author),
      h(Fact, { label: 'Plan hash', hook: 'plan-hash' }, h(CopyId, { value: plan.shownHash, hash: true, label: 'plan hash' })),
      plan.supersedesRevision && plan.previousHash ? h(Fact, { label: `Superseded revision ${plan.supersedesRevision} hash`, hook: 'plan-previous-hash' }, h(CopyId, { value: plan.previousHash, hash: true, label: 'previous plan hash' })) : null))
}

function NeedsPerson({ overview, props }) {
  const { h } = client()
  const { navigate, onOpenWorkItem } = props
  const { blocked, waiting, decisions } = overview.needsPerson
  const open = (cardId, path) => { if (typeof onOpenWorkItem === 'function') onOpenWorkItem(cardId); if (path !== '') navigate(path) }
  const empty = blocked.length === 0 && decisions.length === 0 && waiting.length === 0
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-needs-person': String(overview.needsPerson.total) },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h('h3', { className: H3 }, 'Needs a person'),
      h(ProjectChip, { tone: overview.needsPerson.total > 0 ? 'warn' : 'plain' }, `${overview.needsPerson.total} open`)),
    empty ? h('p', { className: TEXT }, 'Nothing is blocked and no decision is waiting for this project in the data shown.') : null,
    blocked.length > 0 ? h('div', { className: 'flex min-w-0 flex-col gap-2' },
      h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Blocked work items'),
      h('ul', { className: 'm-0 flex list-none flex-col gap-3 p-0' }, blocked.map(item => h('li', { key: item.id, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-blocked-item': item.id },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(ProjectChip, { tone: 'warn' }, 'Blocked'), h(CopyId, { value: item.id, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title)),
        h('p', { className: TEXT, 'data-hm-blocked-reason': item.id }, item.reason),
        h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-blocked': item.id, 'aria-label': `Open ${item.id}: ${item.title}`, onClick: () => open(item.id, item.path) }, 'Open work item')))))) : null,
    waiting.length > 0 ? h('div', { className: 'flex min-w-0 flex-col gap-2' },
      h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Waiting on a dependency'),
      h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, waiting.map(item => h('li', { key: item.id, className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300', 'data-hm-waiting-item': item.id },
        h(CopyId, { value: item.id, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words' }, `${item.title} — waits on ${item.on.join(', ')}`))))) : null,
    decisions.length > 0 ? h('div', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Decisions'), h(SyntheticChip, {})),
      h('ul', { className: 'm-0 flex list-none flex-col gap-3 p-0' }, decisions.map(item => h('li', { key: item.id, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-decision-item': item.id },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(ProjectChip, { tone: 'warn' }, item.stateLabel), h(CopyId, { value: item.id, head: 24, label: 'decision ID' }), item.isRequest ? h(ProjectChip, {}, `request v${item.requestVersion}`) : null),
        h('p', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title),
        h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-inbox': item.id, 'aria-label': `Open ${item.title} in Command`, onClick: () => navigate(item.inboxLink) }, 'Open in Command')))))) : null)
}

/** The evidence and gates the project's template requires. A template never removes the core gates; marketing and business templates carry no code-run or release entries. */
function TemplateRules({ overview }) {
  const { h } = client()
  const list = items => h('ul', { className: 'm-0 flex list-disc flex-col gap-1 pl-5' }, items.map(text => h('li', { key: text, className: TEXT }, text)))
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-template-rules': overview.template_id },
    h('h3', { className: H3 }, 'Required evidence and gates'),
    h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-rules-evidence': '' }, h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Evidence'), overview.rules.evidence.length === 0 ? h('p', { className: TEXT }, 'This project type declares no extra evidence.') : list(overview.rules.evidence)),
    h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-rules-gates': '' }, h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Gates'), list(overview.rules.gates)),
    h('p', { className: SMALL }, 'A project type can add steps; it can never remove dependencies, permissions, evidence or review.'))
}

export function ProjectOverview(props) {
  const { h, React } = client()
  const { navigate } = props
  return h(TabFrame, {
    view: 'overview', props,
    render: model => {
      const ov = model.overview
      const has = id => ov.sections.includes(id)
      const field = id => ov.fields.includes(id)
      const go = path => () => navigate(path)
      const link = { open_work_items: [ov.paths.workItems, 'work-items'], open_board: [ov.paths.board, 'board'], open_runs: [ov.paths.runs, 'runs'], open_planning_thread: [ov.planningThread?.path ?? '', 'planning-thread'], open_command: [ov.paths.inbox, 'inbox'], project_settings: [ov.paths.settings, 'project-settings'] }
      return h(React.Fragment, null,
        has('facts') ? h('div', { className: `${PANEL} flex flex-col gap-4`, 'data-hm-overview-header': ov.projectId },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
            h('h3', { className: 'min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, ov.name),
            ov.key !== '' ? h(ProjectChip, {}, ov.key) : null,
            h(ProjectChip, { tone: 'accent', 'data-hm-template-version': `${ov.template_id}@${ov.template_version}` }, `${ov.templateLabel} v${ov.template_version}`),
            h(ProjectChip, {}, ov.statusLabel),
            ov.isFixture ? h(SyntheticChip, {}) : null),
          h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2' },
            h(Fact, { label: 'Project type', hook: 'template' }, `${ov.templateLabel} — ${ov.hierarchy}`),
            field('owner') ? h(Fact, { label: ov.isFixture ? `Owner (${SYNTHETIC_LABEL})` : 'Owner', hook: 'owner' }, ov.owner === '' ? 'No owner recorded' : ov.owner) : null,
            field('apps') ? h(Fact, { label: ov.isFixture ? `Linked apps (${SYNTHETIC_LABEL})` : 'Linked apps', hook: 'apps' }, ov.apps.length === 0 ? 'No linked app recorded' : ov.apps.join(', ')) : null,
            field('updated') ? h(Fact, { label: 'Last card update', hook: 'updated' }, ov.lastUpdatedLabel === '' ? 'No card activity yet' : ov.lastUpdatedLabel) : null),
          ov.templateResolved ? null : h('p', { className: SMALL, 'data-hm-template-unresolved': '' }, `This project declares ${ov.template_id} v${ov.template_version}, which is not registered here, so it is shown as Custom. Nothing was changed.`),
          ov.description !== '' ? h('p', { className: SMALL }, ov.description) : null) : null,
        has('work_summary') ? h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-overview-counts': '' },
          h('h3', { className: H3 }, 'Work summary'),
          h(WorkCounts, { summary: model.summary }),
          h('p', { className: SMALL }, model.empty ? 'This project has no work items yet. That is a real zero, not an error.' : 'Counted from the project\'s cards. Cancelled work items are kept apart and never counted as active or done.')) : null,
        has('work_summary') ? h(RisksPanel, { overview: ov, navigate }) : null,
        has('plan') ? h(PlanCard, { plan: ov.plan }) : null,
        has('needs_person') ? h(NeedsPerson, { overview: ov, props }) : null,
        h(AttentionList, { items: model.attention }),
        has('rules') ? h(TemplateRules, { overview: ov }) : null,
        has('board_done_note') ? h('p', { className: 'min-w-0 break-words rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-sm text-slate-700 dark:text-slate-300', 'data-hm-board-done-note': '' }, BOARD_DONE_NOTE) : null,
        has('links') ? h('nav', { 'aria-label': 'Project links', className: 'flex min-w-0 flex-wrap gap-2', 'data-hm-overview-links': '' },
          ov.actions.map(action => { const [path, hook] = link[action.id]; return path === '' ? null : h('button', { key: action.id, type: 'button', className: BTN, 'data-hm-link': hook, onClick: go(path) }, action.id === 'open_planning_thread' ? `${action.label}: ${ov.planningThread.name}` : action.label) })) : null)
    },
  })
}

/* ── Work items: an accessible indented tree ────────────────────────────────── */

/** The "columns" view of a template without the shared Board tab: how many live cards sit in each of ITS columns (the same canonical states, grouped by the template). Counts only; moves happen on the canonical Board / card. */
function ColumnStrip({ columns }) {
  const { h } = client()
  return h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4', 'aria-label': 'Work items by column', 'data-hm-column-strip': String(columns.length) },
    columns.map(column => h('li', { key: column.id, className: 'min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2', 'data-hm-strip-column': column.id },
      h('span', { className: 'block min-w-0 break-words text-xs font-semibold text-slate-500 dark:text-slate-400' }, column.label),
      h('span', { className: 'text-lg font-semibold text-slate-900 dark:text-slate-100', 'data-hm-strip-count': column.id }, String(column.count)))))
}

function TreeRow({ node, selected, focusable, expanded, onToggle, onOpen, onKeyDown, onFocusRow, requirementLabel = '', onOpenRequirement }) {
  const { h } = client()
  const dep = dependencyText(node)
  const when = node.rationale?.at ? formatUtc(node.rationale.at) : ''
  const muted = node.cancelled
  const aria = {
    role: 'treeitem', 'aria-level': node.level, 'aria-setsize': node.setSize, 'aria-posinset': node.posInSet, 'aria-selected': selected ? 'true' : 'false',
    ...(node.childCount > 0 ? { 'aria-expanded': expanded ? 'true' : 'false' } : {}),
  }
  return h('div', {
    ...aria, id: `hm-tree-${node.id}`, tabIndex: focusable ? 0 : -1, 'data-hm-tree-row': node.id, 'data-hm-kind': node.kind, 'data-hm-column': node.column,
    ...(node.cancelled ? { 'data-hm-cancelled': 'true' } : {}),
    className: `flex min-w-0 flex-col gap-1 rounded-lg border px-2 py-1 ${selected ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'} ${FOCUS}`,
    style: { marginLeft: `${Math.min(node.depth, 6) * 1}rem` },
    onKeyDown: event => onKeyDown(event, node), onFocus: event => { if (event.target === event.currentTarget) onFocusRow(node.id) },
  },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1' },
      node.childCount > 0
        ? h('button', {
          type: 'button', tabIndex: -1, className: BTN_QUIET + ' !px-0', 'data-hm-tree-toggle': node.id, 'aria-label': `${expanded ? 'Collapse' : 'Expand'} ${node.title} (${node.descendantCount} below)`,
          onClick: () => onToggle(node.id),
        }, expanded ? '▾' : '▸')
        : h('span', { className: 'inline-block h-11 w-3 shrink-0', 'aria-hidden': 'true' }),
      h('span', { className: muted ? CHIP : CHIP_ACCENT, 'data-hm-kind-chip': node.kind }, node.label),
      h(CopyId, { value: node.id, head: 24, label: 'card ID' }),
      node.code !== '' && node.code !== node.id ? h('span', { className: SMALL, 'data-hm-code': node.code }, node.code) : null,
      h('span', { className: CHIP, 'data-hm-column-chip': node.column }, node.cancelled ? 'Cancelled (not Done)' : node.columnLabel),
      node.blocked ? h('span', { className: CHIP_WARN, 'data-hm-marker': 'blocked' }, 'Blocked') : null,
      node.requirementId !== '' ? h('button', { type: 'button', tabIndex: -1, className: `${CHIP_ACCENT} min-h-11 cursor-pointer ${FOCUS}`, 'data-hm-requirement-ref': node.requirementId, title: 'Legacy requirement: a compatibility reference, not a card type', 'aria-label': `Open the legacy requirement ${requirementLabel === '' ? node.requirementId : requirementLabel} referenced by ${node.id}`, onClick: () => onOpenRequirement(node.requirementId) }, `Requirement ${requirementLabel === '' ? node.requirementId : requirementLabel}`) : null,
      dep !== '' ? h('span', { className: CHIP_WARN, 'data-hm-marker': 'dependency' }, node.openBlockerCodes.length > 0 ? 'Waiting on a dependency' : 'Has dependencies') : null),
    h('button', {
      type: 'button', tabIndex: -1, className: `flex min-h-11 min-w-0 max-w-full items-center rounded-lg px-2 py-1 text-left text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 ${muted ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'} ${FOCUS}`,
      'data-hm-open-work-item': node.id, 'aria-label': `Open work item ${node.id}: ${node.title}`, onClick: () => onOpen(node),
    }, node.title),
    node.blocked && node.blockedReason !== '' ? h('p', { className: SMALL, 'data-hm-blocked-reason': node.id }, `Blocked: ${node.blockedReason}`) : null,
    dep !== '' ? h('p', { className: SMALL, 'data-hm-dependency': node.id }, dep) : null,
    node.foreignParent !== '' ? h('p', { className: SMALL }, `Parent ${node.foreignParent} is in another project.`) : null,
    node.cancelled
      ? h('p', { className: SMALL, 'data-hm-rationale': node.id },
        `Rationale${node.rationale.by !== '' ? ` (cancelled by ${node.rationale.by}${when !== '' ? `, ${when}` : ''})` : ''}: ${node.rationale.reason !== '' ? node.rationale.reason : 'No rationale was recorded.'} Cancelled is not Done.`)
      : null)
}

export function ProjectWorkItems(props) {
  const { h, React } = client()
  const { route, navigate, projectId, onOpenWorkItem, defaultShowCancelled = false } = props
  const [showCancelled, setShowCancelled] = React.useState(Boolean(defaultShowCancelled))
  const [collapsed, setCollapsed] = React.useState([])
  const [focusId, setFocusId] = React.useState('')
  const [moved, setMoved] = React.useState(0)
  const treeRef = React.useRef(null)
  const model = useProjectView(props)
  const template = model.def.template_id
  const nodes = model.status === 'ready' ? projectTree(model.tasks, projectId, { showCancelled, def: model.def }) : []
  const rows = visibleRows(nodes, collapsed)
  const selectedId = String(route?.query?.workItem ?? '')
  const focusable = rows.some(row => row.id === focusId) ? focusId : rows.some(row => row.id === selectedId) ? selectedId : rows[0]?.id ?? ''
  React.useEffect(() => {
    if (moved === 0 || treeRef.current === null) return
    const target = [...treeRef.current.querySelectorAll('[data-hm-tree-row]')].find(element => element.getAttribute('data-hm-tree-row') === focusId)
    if (target !== undefined && typeof target.focus === 'function') target.focus()
  }, [moved, focusId])
  const goto = id => { setFocusId(id); setMoved(value => value + 1) }
  const toggle = id => setCollapsed(list => (list.includes(id) ? list.filter(entry => entry !== id) : [...list, id]))
  const open = node => {
    if (typeof onOpenWorkItem === 'function') onOpenWorkItem(node.id)
    const path = workItemPath({ workspaceId: route?.workspaceId, locationId: route?.locationId }, projectId, node.id)
    if (path !== '') navigate(path)
  }
  const onKeyDown = (event, node) => {
    const index = rows.findIndex(row => row.id === node.id)
    const isOpen = !collapsed.includes(node.id)
    const key = event.key
    if (key === 'ArrowDown') { event.preventDefault(); if (rows[index + 1]) goto(rows[index + 1].id) }
    else if (key === 'ArrowUp') { event.preventDefault(); if (rows[index - 1]) goto(rows[index - 1].id) }
    else if (key === 'Home') { event.preventDefault(); goto(rows[0].id) }
    else if (key === 'End') { event.preventDefault(); goto(rows[rows.length - 1].id) }
    else if (key === 'ArrowRight') {
      event.preventDefault()
      if (node.childCount > 0) { if (!isOpen) toggle(node.id); else goto(node.children[0]) }
    } else if (key === 'ArrowLeft') {
      event.preventDefault()
      if (node.childCount > 0 && isOpen) toggle(node.id)
      else if (node.parentId !== '' && rows.some(row => row.id === node.parentId)) goto(node.parentId)
    } else if ((key === 'Enter' || key === ' ') && event.target === event.currentTarget) { event.preventDefault(); open(node) }
  }
  const cancelledCount = model.summary?.cancelled ?? 0
  const scope = { workspaceId: route?.workspaceId, locationId: route?.locationId }
  const intake = model.status === 'ready' ? projectIntakeModel(props.state, projectId, scope) : null
  const reqLabels = Object.fromEntries((props.state?.requirements ?? []).map(item => [item?.id, item?.code || item?.id]))
  const openRequirement = id => navigate(requirementPath(scope, id))
  const parents = nodes.filter(node => node.childCount > 0).map(node => node.id)
  return h(TabFrame, {
    view: 'work-items', props,
    render: () => h(React.Fragment, null,
      h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-workitems-header': template },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
          h('h3', { className: H3 }, 'Work items'),
          h(ProjectChip, { tone: 'accent' }, model.def.label),
          h('span', { className: SMALL, 'data-hm-vocabulary': template }, template === 'custom' ? 'Canonical kind names' : `Hierarchy: ${model.overview.hierarchy}`)),
        h(WorkCounts, { summary: model.summary }),
        model.def.views.includes('columns') ? h(ColumnStrip, { columns: model.columns }) : null,
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-hm-tree-controls': '' },
          cancelledCount > 0
            ? h('button', { type: 'button', className: BTN_QUIET, 'aria-pressed': showCancelled ? 'true' : 'false', 'data-hm-toggle-cancelled': '', onClick: () => setShowCancelled(value => !value) }, `${showCancelled ? 'Hide' : 'Show'} cancelled (${cancelledCount})`)
            : h('span', { className: SMALL, 'data-hm-no-cancelled': '' }, 'No cancelled work items in this project.'),
          parents.length > 0 ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-expand-all': '', onClick: () => setCollapsed([]) }, 'Expand all') : null,
          parents.length > 0 ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-collapse-all': '', onClick: () => setCollapsed(parents) }, 'Collapse all') : null),
        !showCancelled && cancelledCount > 0 ? h('p', { className: SMALL, 'data-hm-cancelled-hidden': String(cancelledCount) }, `${cancelledCount} cancelled work item${cancelledCount === 1 ? ' is' : 's are'} hidden. Cancelled is never counted as done or active.`) : null),
      intake === null ? null : h(IntakePanel, { intake, navigate, onOpenWorkItem }),
      nodes.length === 0
        ? h('div', { className: `${PANEL} flex flex-col gap-1`, role: 'note', 'data-hm-tree-empty': model.empty ? 'no-work' : 'only-cancelled' },
          h('p', { className: 'text-sm font-semibold text-slate-900 dark:text-slate-100' }, model.empty ? 'No work items yet' : 'Only cancelled work items exist'),
          h('p', { className: TEXT }, model.empty ? 'This project has no work items. That is a real zero, not an error.' : 'Show cancelled to read them. None of them is Done or active.'))
        : h('div', { ref: treeRef, role: 'tree', 'aria-label': `Work items of ${model.overview.name}`, className: 'flex min-w-0 flex-col gap-1', 'data-hm-tree': String(rows.length) },
          rows.map(node => h(TreeRow, {
            key: node.id, node, selected: node.id === selectedId, focusable: node.id === focusable, expanded: !collapsed.includes(node.id),
            onToggle: toggle, onOpen: open, onKeyDown, onFocusRow: setFocusId, requirementLabel: reqLabels[node.requirementId] ?? '', onOpenRequirement: openRequirement,
          }))),
      h(AttentionList, { items: model.attention }),
      h('p', { className: SMALL, 'data-hm-tree-help': '' }, 'Arrow keys move through the tree, Right expands, Left collapses, Enter opens the work item.')),
  })
}

/* ── Runs & Handoffs ────────────────────────────────────────────────────────── */

export function ProjectRuns(props) {
  const { h, React } = client()
  const { navigate, onOpenWorkItem } = props
  const library = useDocLibrary(props.state)
  const viewer = useDocViewer({ library, route: props.route, navigate, onOpenWorkItem })
  return h(TabFrame, {
    view: 'runs', props,
    render: model => {
      const runs = model.runs
      return h(React.Fragment, null,
        h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-runs-header': '' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { className: H3 }, 'Runs & Handoffs'), h(SyntheticChip, {})),
          h('p', { className: TEXT }, 'A run is a runtime record, never a card: it is matched to cards by id. The narrative below is a synthetic fixture; the run ids and commits further down are what DSH records on the cards.')),
        h('ul', { className: 'm-0 flex list-none flex-col gap-4 p-0', 'data-hm-runs': String(runs.runs.length) },
          runs.runs.length === 0
            ? h('li', { className: `${PANEL} text-sm text-slate-600 dark:text-slate-300`, 'data-hm-runs-empty': '' }, 'No run is recorded for this project.')
            : runs.runs.map(run => h('li', { key: run.id, className: `${PANEL} flex flex-col gap-3`, 'data-hm-run': run.id },
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
                h(CopyId, { value: run.id, head: 24, label: 'run ID' }),
                h(ProjectChip, { tone: run.state === 'waiting_capacity' ? 'warn' : 'accent', 'data-hm-run-state': run.state }, run.stateLabel),
                h(SyntheticChip, {})),
              h('p', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, run.title),
              h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3' },
                h(Fact, { label: 'Card' }, run.card ? h('span', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(CopyId, { value: run.card.id, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words' }, run.card.title)) : `${run.cardId} (not in the loaded cards)`),
                h(Fact, { label: 'Pool' }, run.pool),
                h(Fact, { label: 'Agent' }, run.agent)),
              run.candidates.length > 0 ? h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-candidates': run.id },
                h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Pool capacity (fixture)'),
                h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, run.candidates.map(candidate => h('li', { key: candidate.id, className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300' },
                  h('span', { className: 'font-mono text-xs' }, candidate.id), h(ProjectChip, {}, candidate.state), h('span', { className: 'min-w-0 break-words' }, candidate.detail))))) : null,
              run.expectedArtifacts.length > 0 ? h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-expected': run.id },
                h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Expected artifacts'),
                h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, run.expectedArtifacts.map(item => h('li', { key: item.name, className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300' },
                  h('span', { className: 'font-medium' }, item.name), h('span', { className: SMALL }, item.schema), h(ProjectChip, {}, cap(item.state)),
                  item.boundTo ? h('span', { className: 'flex items-center gap-1 text-xs' }, 'bound to', h(CopyId, { value: String(item.boundTo).replace(/^sha256:/, ''), hash: true, label: 'sha256' })) : null)))) : null,
              run.review ? h('div', { className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 p-3', 'data-hm-review': run.review.state },
                h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(ProjectChip, { tone: 'warn' }, 'Independent review: OUTSTANDING'), h(SyntheticChip, {})),
                h('p', { className: 'min-w-0 break-words text-sm text-slate-800 dark:text-slate-200' }, `${run.review.required}.`),
                h('p', { className: 'min-w-0 break-words text-sm text-slate-800 dark:text-slate-200' }, run.review.note)) : null,
              run.qa ? h('p', { className: SMALL, 'data-hm-qa': run.id }, `QA verdict (fixture): ${run.qa.verdict}. ${run.qa.note}`) : null,
              h(DocRunEvidence, { library, runId: run.id, viewer }),
              run.cases === null || run.cases === undefined ? null : h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-run-cases': run.id },
                h('p', { className: SMALL }, run.cases.text),
                run.cases.total > 0 ? h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-cases': run.cardId, 'aria-label': `Open the test cases of ${run.cardId} in the Test Cases library`, onClick: () => navigate(run.cases.casesPath) }, 'Open its test cases')) : null),
              run.returnHandoff ? h('p', { className: SMALL }, `Return target: ${run.returnHandoff.target}. ${run.returnHandoff.note}`) : null,
              h('div', { className: 'flex min-w-0 flex-wrap gap-2', 'data-hm-run-links': run.id },
                run.card ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-card': run.card.id, 'aria-label': `Open work item ${run.card.id}: ${run.card.title}`, onClick: () => { if (typeof onOpenWorkItem === 'function') onOpenWorkItem(run.card.id); if (run.card.path !== '') navigate(run.card.path) } }, 'Open work item') : null,
                h('button', { type: 'button', className: BTN, 'data-hm-open-thread': run.threadId, onClick: () => navigate(run.threadPath) }, 'Open handoff thread'),
                h('button', { type: 'button', className: BTN, 'data-hm-open-processes': '', onClick: () => navigate(run.processesPath) }, 'Open Processes'))))),
        h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-handoff-rules': '' },
          h('h3', { className: H3 }, 'What counts as a handoff'),
          h('ul', { className: 'm-0 flex list-disc flex-col gap-1 pl-5' }, runs.rules.map((rule, index) => h('li', { key: index, className: TEXT }, rule)))),
        h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-recorded': String(runs.recorded.length) },
          h('h3', { className: H3 }, 'Recorded on the cards'),
          runs.recorded.length === 0
            ? h('p', { className: TEXT }, 'No card of this project has a recorded run id, job or head commit.')
            : h('ul', { className: 'm-0 flex list-none flex-col gap-3 p-0' }, runs.recorded.map(item => h('li', { key: item.cardId, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-recorded-card': item.cardId },
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(CopyId, { value: item.cardId, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title)),
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300' },
                item.runIds.length > 0 ? h('span', { className: 'flex flex-wrap items-center gap-1' }, 'Runs:', item.runIds.map(id => h(CopyId, { key: id, value: id, head: 24, label: 'run ID' }))) : null,
                item.job !== '' ? h('span', {}, `Job: ${item.job}`) : null),
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300' }, 'Head commit:', item.headSha !== '' ? h(CopyId, { value: item.headSha, head: 12, label: 'head commit' }) : h('span', { className: SMALL }, 'not recorded'),
                item.dod !== '' ? h(ProjectChip, {}, `Definition of done: ${item.dod}`) : h(ProjectChip, { tone: 'warn' }, 'Definition of done: not recorded')))))),
        h(CaseRowsPanel, { rows: runs.caseRows, navigate }),
        model.def.capabilities.release_gate ? h(ReleaseJourney, { releases: runs.releases, navigate }) : null,
        h(AttentionList, { items: model.attention }),
        viewer.element)
    },
  })
}

/* ── Artifacts ──────────────────────────────────────────────────────────────── */

export function ProjectArtifacts(props) {
  const { h, React } = client()
  const { navigate, onOpenWorkItem } = props
  const library = useDocLibrary(props.state)
  const viewer = useDocViewer({ library, route: props.route, navigate, onOpenWorkItem })
  return h(TabFrame, {
    view: 'artifacts', props,
    render: model => {
      const art = model.artifacts
      return h(React.Fragment, null,
        h(DocProjectArtifacts, { library, projectId: props.projectId, viewer, onRetry: props.onRetry }),
        h(PlanCard, { plan: art.plan }),
        h('p', { className: 'min-w-0 break-words rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-3 text-sm text-slate-700 dark:text-slate-300', 'data-hm-plan-note': '' }, art.planNote),
        h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-expected-artifacts': String(art.expected.length) },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { className: H3 }, 'Expected artifacts'), h(SyntheticChip, {})),
          art.expected.length === 0 ? h('p', { className: TEXT }, 'No expected artifact is recorded for this project.')
            : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, art.expected.map(item => h('li', { key: `${item.cardId}-${item.name}`, className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-sm text-slate-800 dark:text-slate-200', 'data-hm-expected-artifact': item.name },
              h('span', { className: 'font-medium' }, item.name), h('span', { className: SMALL }, item.schema), h(ProjectChip, {}, cap(item.state)),
              item.boundTo ? h('span', { className: 'flex items-center gap-1 text-xs' }, 'bound to', h(CopyId, { value: String(item.boundTo).replace(/^sha256:/, ''), hash: true, label: 'sha256' })) : null,
              h('span', { className: SMALL }, `for ${item.cardId}`))))),
        h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-card-artifacts': String(art.cards.length) },
          h('h3', { className: H3 }, 'Artifacts on the cards'),
          h('p', { className: SMALL }, 'Read from the project\'s cards in DSH.'),
          art.cards.length === 0 ? h('p', { className: TEXT }, 'No card of this project carries an artifact yet.')
            : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, art.cards.map((item, index) => h('li', { key: `${item.cardId}-${index}`, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-card-artifact': item.cardId },
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title), h(ProjectChip, {}, item.kind), h(ProjectChip, {}, item.status === '' ? 'Status not recorded' : cap(item.status))),
              h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300' }, 'On', h(CopyId, { value: item.cardId, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words' }, item.cardTitle)),
              item.ref !== '' ? h('p', { className: SMALL }, `Reference: ${item.ref}`) : null,
              h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-card': item.cardId, 'aria-label': `Open work item ${item.cardId}: ${item.cardTitle}`, onClick: () => { if (typeof onOpenWorkItem === 'function') onOpenWorkItem(item.cardId); if (item.path !== '') navigate(item.path) } }, 'Open work item')))))),
        h(AttentionList, { items: model.attention }),
        viewer.element)
    },
  })
}

/* ── Decisions ──────────────────────────────────────────────────────────────── */

export function ProjectDecisions(props) {
  const { h, React } = client()
  const { navigate, onOpenWorkItem } = props
  const library = useDocLibrary(props.state)
  const viewer = useDocViewer({ library, route: props.route, navigate, onOpenWorkItem })
  return h(TabFrame, {
    view: 'decisions', props,
    render: model => {
      const dec = model.decisions
      return h(React.Fragment, null,
        h('div', { className: `${PANEL} flex flex-col gap-2`, 'data-hm-decisions-header': '' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { className: H3 }, 'Decisions'), h(SyntheticChip, {})),
          h('p', { className: 'min-w-0 break-words text-sm font-semibold text-slate-800 dark:text-slate-200', 'data-hm-decisions-rule': '' }, dec.rule)),
        dec.items.length === 0
          ? h('div', { className: `${PANEL} text-sm text-slate-600 dark:text-slate-300`, role: 'note', 'data-hm-decisions-empty': '' }, 'No decision is waiting for a person in this project.')
          : h('ul', { className: 'm-0 flex list-none flex-col gap-4 p-0', 'data-hm-decisions': String(dec.items.length) }, dec.items.map(item => h('li', { key: item.id, className: `${PANEL} flex flex-col gap-3`, 'data-hm-decision': item.id },
            h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(ProjectChip, { tone: 'warn' }, item.stateLabel), h(CopyId, { value: item.id, head: 24, label: 'decision ID' }), item.isRequest ? h(ProjectChip, {}, `request v${item.requestVersion}`) : null),
            h('p', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title),
            docDecisionLinkModels(library, item.id).length === 0 ? null : h(DocLinkList, { items: docDecisionLinkModels(library, item.id), viewer, label: `Documents for decision ${item.id}`, hook: `decision:${item.id}` }),
            h('div', { className: 'min-w-0 text-sm text-slate-700 dark:text-slate-300' }, 'Work item: ',
              item.card ? h('span', { className: 'inline-flex min-w-0 flex-wrap items-center gap-2' }, h(CopyId, { value: item.card.id, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words' }, item.card.title))
                : item.cardMissing ? `${item.cardId} (not in the loaded cards)` : 'not tied to a single work item'),
            h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
              item.card ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-card': item.card.id, 'aria-label': `Open work item ${item.card.id}: ${item.card.title}`, onClick: () => { if (typeof onOpenWorkItem === 'function') onOpenWorkItem(item.card.id); if (item.card.path !== '') navigate(item.card.path) } }, 'Open work item') : null,
              h('button', { type: 'button', className: BTN, 'data-hm-open-inbox': item.id, 'aria-label': `Open ${item.title} in Command`, onClick: () => navigate(item.inboxLink) }, 'Open in Command'))))),
        h(DocDecisionRecords, { library, projectId: props.projectId, viewer }),
        h(AttentionList, { items: model.attention }),
        viewer.element)
    },
  })
}
