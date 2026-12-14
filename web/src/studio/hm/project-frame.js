/* Components around the unified Board: the Project frame (tabs) and the projection bar. Models live in project-model.js. */

import { client } from '../context.js'
import { projectFrameModel, projectTabKeyTarget, projectionBarModel } from './project-model.js'
import { PageHeading } from './page-title.js'
import { ProjectSettings } from './project-settings.js'
import { PreviewStateBar, ProjectArtifacts, ProjectDecisions, ProjectOverview, ProjectRuns, ProjectWorkItems, SyntheticChip } from './project-tabs.js'

const TAB_BASE = 'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
const LINK = 'rounded-lg px-2 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 min-h-[32px]'

const ACTION_LINK = 'inline-flex min-h-11 items-center rounded-lg px-3 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
const BACK_LINK = 'inline-flex min-h-11 items-center rounded-lg px-3 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'

export function ProjectionBar({ route, navigate }) {
  const { h } = client()
  const model = projectionBarModel(route)
  return h('div', { className: 'sticky top-0 z-10 flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2', 'data-hm-projection-bar': model.rootType },
    h('button', { type: 'button', className: LINK, onClick: () => navigate(model.backPath), 'data-hm-projection-back': '' }, `← ${model.backLabel}`),
    h('span', { className: 'text-xs font-bold text-slate-900 dark:text-slate-100' }, model.title),
    h('span', { className: 'text-[11px] text-slate-500 dark:text-slate-400' }, model.note),
    h('button', { type: 'button', className: `${LINK} ml-auto`, onClick: () => navigate(model.otherPath), 'data-hm-projection-other': '' }, model.otherLabel))
}

const VIEW_COMPONENTS = { overview: ProjectOverview, 'work-items': ProjectWorkItems, runs: ProjectRuns, artifacts: ProjectArtifacts, decisions: ProjectDecisions, settings: ProjectSettings }

/**
 * The frame of one project: header, the tabs the project's template offers, and the active view. The Board tab renders the lead's slot (`children`);
 * every other tab is rendered here from project-tabs.js over `state` (the Studio state: tasks + config.projects).
 * Props: { route, navigate, projects, state, children, onOpenWorkItem, showPreview, onRetry }. Without `state` the tabs say they are loading: never zero.
 */
export function ProjectFrame({ route, navigate, projects, state, children, onOpenWorkItem, showPreview = false, onRetry }) {
  const { h } = client()
  const model = projectFrameModel(route, { projects })
  const data = state ?? { config: { projects: projects ?? [] } }
  const View = VIEW_COMPONENTS[model.view]
  const move = (event, index) => {
    const target = projectTabKeyTarget(event.key, index, model.tabs.length)
    if (target === null) return
    event.preventDefault()
    // Focus follows the arrow (the new tab is also opened): without this, focus stayed on the old tab and a second Right went to the same neighbour again.
    const buttons = event.currentTarget.parentElement?.querySelectorAll('[role="tab"]')
    if (buttons !== undefined && buttons !== null && buttons[target] !== undefined) buttons[target].focus()
    navigate(model.tabs[target].path)
  }
  return h('div', { className: 'flex min-h-0 flex-1 flex-col bg-white dark:bg-slate-900', 'data-hm-project-frame': model.projectId },
    h('div', { className: 'flex flex-none flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 dark:border-slate-700 px-4 pt-3' },
      h('button', { type: 'button', className: BACK_LINK, onClick: () => navigate(route.path.replace(/\/projects\/[^/?]+.*$/, '/projects')), 'data-hm-project-back': '' }, '← Projects'),
      h('h2', { className: 'min-w-0 break-words text-sm font-bold text-slate-900 dark:text-slate-100' }, model.name),
      model.key !== '' ? h('span', { className: 'rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-400' }, model.key) : null,
      model.templateLabel !== '' ? h('span', { className: 'text-[11px] text-slate-500 dark:text-slate-400', 'data-hm-project-template': model.templateId, 'data-hm-project-template-version': String(model.templateVersion) }, `${model.templateLabel} v${model.templateVersion}`) : null,
      model.isFixture ? h(SyntheticChip, {}) : null,
      /* Project settings: a contextual ACTION of the project (never a tab). It is the template-driven, project-scoped settings, not Studio Settings and not the DSH host's Workspace Settings. */
      model.settingsPath !== '' ? h('button', { type: 'button', 'aria-current': model.action === 'settings' ? 'page' : undefined, 'data-hm-project-settings-action': '', onClick: () => navigate(model.settingsPath), className: `${ACTION_LINK} ml-auto` }, 'Project settings') : null),
    showPreview ? h('div', { className: 'flex-none border-b border-slate-200 dark:border-slate-700 px-4 py-2' }, h(PreviewStateBar, { showPreview })) : null,
    h('div', { role: 'tablist', 'data-hm-tabs': 'project', 'aria-label': 'Project views', className: 'flex flex-none gap-2 overflow-x-auto border-b border-slate-200 dark:border-slate-700 px-4 py-2' },
      model.tabs.map((tab, index) => h('button', {
        key: tab.id, type: 'button', role: 'tab', id: `hm-project-tab-${tab.id}`, 'aria-selected': tab.active ? 'true' : 'false', 'aria-controls': 'hm-project-panel', tabIndex: tab.active || (model.action === 'settings' && index === 0) ? 0 : -1, 'data-hm-project-tab': tab.id,
        // rounded-* matters: the Studio's button reset strips padding and background from any button WITHOUT a rounded-* class
        className: TAB_BASE + (tab.active ? ' border-indigo-600 bg-indigo-600 text-white dark:bg-indigo-500' : ' border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'),
        onClick: () => navigate(tab.path), onKeyDown: event => move(event, index),
      }, tab.label))),
    model.viewNotice !== '' ? h('div', { role: 'note', className: 'flex-none border-b border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-4 py-2 text-[11px] text-amber-900 dark:text-amber-200', 'data-hm-project-view-notice': '' }, model.viewNotice) : null,
    /* The page title of the view the person is on (routeNav's own titles: Overview, Board, ..., Project settings). */
    h('div', { className: 'flex flex-none items-center gap-2 px-4 pt-3', 'data-hm-project-title-row': model.view }, h(PageHeading, { title: model.title, className: 'm-0 min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' })),
    model.note !== '' && model.view === 'board'
      ? h('div', { className: 'flex-none border-b border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-4 py-2 text-[11px] text-amber-900 dark:text-amber-200', 'data-hm-project-note': '' }, model.note)
      : null,
    model.view === 'board'
      ? children
      : h('div', { role: 'tabpanel', id: 'hm-project-panel', 'aria-labelledby': model.action === 'settings' ? 'hm-page-title' : `hm-project-tab-${model.view}`, className: 'flex-1 overflow-auto p-4', 'data-hm-project-view': model.view },
        h(View, { route, navigate, state: data, projectId: model.projectId, onOpenWorkItem, showPreview, onRetry })))
}
