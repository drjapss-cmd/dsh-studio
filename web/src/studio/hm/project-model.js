/* Pure models for the Project frame (tabs around one project) and the Board projection bar.
   No React / BoardUI, so Node tests import it directly. */

import { IDS, PROJECT_FIXTURES } from './fixtures.js'
import { PHASES, PROJECT_VIEWS, buildPath } from './routes.js'
import { rootTypeForSurface, ROOT_TYPES } from './root-type.js'
import { PROJECT_META, vocabularyFor } from './work-item-fixtures.js'
import { projectViewsFor, templateLabel, templateOf } from './projects-model.js'

export const PROJECT_TAB_LABELS = Object.freeze({
  overview: 'Overview', board: 'Board', 'work-items': 'Work items', runs: 'Runs & Handoffs', artifacts: 'Artifacts', decisions: 'Decisions',
})

/**
 * Tabs of one project (spec §5). The template decides which exist: a software_delivery project has all six; business_operations and marketing_campaign have
 * Overview and Work items only (their other tabs are hidden, never dead links); a custom / unknown project has no Runs & Handoffs or Decisions.
 * A requested view the template does not offer falls back to Overview and says so (`viewNotice`).
 */
export function projectFrameModel(route, { projects = [] } = {}) {
  const projectId = String(route.params?.projectId ?? '')
  const requested = PROJECT_VIEWS.includes(route.query?.view) ? route.query.view : 'overview'
  const fixture = PROJECT_FIXTURES.find(entry => entry.id === projectId)
  const dsh = (projects ?? []).find(entry => entry.id === projectId)
  const known = dsh !== undefined
  const template = templateOf(projectId)
  const available = projectViewsFor(template)
  const view = available.includes(requested) ? requested : 'overview'
  const pathFor = tab => buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId: 'project', params: { projectId }, query: { view: tab, ...(route.query?.workItem ? { workItem: route.query.workItem } : {}) } })
  const isFixture = fixture !== undefined || PROJECT_META[projectId] !== undefined
  return {
    projectId,
    view,
    requestedView: requested,
    viewNotice: view === requested ? '' : `${PROJECT_TAB_LABELS[requested]} is not part of the ${templateLabel(template)} project type, so Overview is shown.`,
    name: dsh?.name ?? fixture?.name ?? projectId,
    key: String(dsh?.key ?? ''),
    known,
    isFixture,
    templateId: template,
    template: fixture?.template ?? (PROJECT_META[projectId] !== undefined ? template : ''),
    templateLabel: templateLabel(template),
    hierarchyLabel: template === 'custom' ? '' : vocabularyFor(template).hierarchy,
    tabs: available.map(tab => ({ id: tab, label: PROJECT_TAB_LABELS[tab], path: pathFor(tab), active: tab === view, implemented: tab === 'board' })),
    note: known ? '' : `"${projectId}" is not a DSH work project, so the Board shows every card. Mapping DSH projects onto canonical projects is ${PHASES.P03.id} — ${PHASES.P03.title}.`,
    scaffoldNotice: view === 'board' ? '' : `Planned for ${PHASES.P03.id} — ${PHASES.P03.title}. Not implemented in this build.`,
    hierarchy: projectId === IDS.project ? [{ label: 'Epic', id: IDS.epic }, { label: 'Story', id: IDS.story }, { label: 'Task', id: IDS.task }] : [],
    workItem: String(route.query?.workItem ?? ''),
  }
}

/** The strip above the unified Board: which projection it is and how to reach the other one. */
export function projectionBarModel(route) {
  const rootType = route.surfaceId === 'processes' ? 'process' : rootTypeForSurface(route.surfaceId) || 'pm_project'
  const current = ROOT_TYPES.find(entry => entry.id === rootType)
  const other = ROOT_TYPES.find(entry => entry.id !== rootType)
  const open = (surfaceId) => buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId, query: { view: 'board' } })
  const back = route.surfaceId === 'processes'
    ? buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId: 'processes' })
    : buildPath({ workspaceId: route.workspaceId, locationId: route.locationId, surfaceId: 'projects' })
  return {
    rootType,
    title: `Unified Board · Root Type: ${current.label}`,
    backLabel: route.surfaceId === 'processes' ? 'Back to Processes' : 'Back to Projects',
    backPath: back,
    otherLabel: `Open the ${other.label} projection`,
    otherPath: open(other.surface),
    note: 'One Board over one work-item backend: Projects and Processes are filtered views, not separate boards.',
  }
}
