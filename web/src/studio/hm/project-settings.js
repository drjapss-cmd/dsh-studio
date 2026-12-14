/* PROJECT SETTINGS (P03A G2): the template-driven settings of ONE project, opened as a contextual action of the Project (`?view=settings`), never as a seventh tab.

   It is a PROJECTION of two things that already exist and nothing else: the Project Template registry (project-templates.js: what the project's exact template version declares)
   and the project record in DSH config. There is no settings backend here. The one editable field (the project's Owner, stored as the record's `lead`) saves through the existing
   POST /projects/save, an administrator's route, and says so. The template id and version are shown, never edited: moving to another version is an explicit, reviewed migration.
   Global Studio configuration (integrations, permissions, accounts, storage, agent roles and routing) is NOT here: it stays in Studio Settings, Settings -> Agents and the DSH host's
   Workspace Settings, and this page only links to each by name.

   Rendering only (h comes from client()); the model is pure and imported by Node tests. */

import { client } from '../context.js'
import { BTN, BTN_OFF, BTN_QUIET, FOCUS, H3, PANEL, ProjectChip, SMALL, SyntheticChip, TEXT, cap } from './project-style.js'
import { Fact, TabFrame } from './project-tabs.js'
import { ACTION_LABELS, EVIDENCE_LABELS, GATE_LABELS, REVIEW_EVIDENCE, TAB_LABELS, hierarchyLabel, latestVersion, migrationDecision, projectionOf } from './project-templates.js'
import { projectRow, tasksOfProject, templateDefOf, templateRefOf, templateResolved } from './projects-model.js'
import { buildPath } from './routes.js'
import { DEFAULT_SCOPE } from './scope.js'

const humanize = id => cap(String(id ?? '').replace(/[-_]+/g, ' '))
const scopeOf = scope => ({ workspaceId: scope?.workspaceId ?? DEFAULT_SCOPE.workspaceId, locationId: scope?.locationId ?? DEFAULT_SCOPE.locationId })
const to = (scope, query) => buildPath({ ...scopeOf(scope), surfaceId: 'workspace-settings', query })

export const SETTINGS_SCOPE_NOTE = 'These settings belong to this project and its template. Studio-wide configuration is not here: it lives in Studio Settings, Settings → Agents and the DSH host\'s Workspace Settings.'
export const OWNER_SAVE_NOTE = 'The Owner is the project record\'s lead. Saving uses the existing project route, which only an administrator may call; anyone else is told so and nothing changes.'

export function projectSettingsModel(state, projectId, scope = DEFAULT_SCOPE) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const project = (state?.config?.projects ?? []).find(entry => entry?.id === projectId)
  const ref = templateRefOf(projectId, project)
  const def = templateDefOf(projectId, project)
  const row = projectRow(project ?? { id: projectId, name: projectId }, tasks)
  const decision = migrationDecision([{ id: projectId, template_id: ref.template_id, template_version: ref.template_version, tasks: tasksOfProject(tasks, projectId) }])[0]
  const columns = projectionOf(def)
  return {
    projectId, name: row.name, key: row.key, known: project !== undefined, isFixture: row.isFixture,
    template: {
      id: ref.template_id, version: ref.template_version, latest: latestVersion(ref.template_id), label: def.label, description: def.description, resolved: templateResolved(projectId, project),
      migration: decision.status, migrationChanges: decision.status === 'behind' ? Object.keys(decision.changes) : [], migrationNote: decision.status === 'behind'
        ? `A newer version (v${decision.latest_version}) exists. This project stays on v${decision.from_version} until a named reviewer approves a migration; nothing was applied.`
        : decision.status === 'current' ? `This is the latest version (v${decision.latest_version}). A new version never changes this project by itself.` : 'The registry does not know this template version, so the project is shown as Custom. Nothing was changed.',
    },
    hierarchy: { text: def.template_id === 'custom' ? 'Declared in the project record' : hierarchyLabel(def), kinds: def.hierarchy.map(kind => ({ kind, label: def.kinds[kind] })), mandatory: def.mandatory.map(kind => def.kinds[kind]) },
    columns: columns.map(column => ({ id: column.id, label: column.label, covers: column.covers })),
    tabs: def.tabs.map(tab => TAB_LABELS[tab]), views: [...def.views], actions: def.actions.map(id => ACTION_LABELS[id]),
    evidence: def.evidence.map(id => EVIDENCE_LABELS[id]), gates: def.gates.map(id => GATE_LABELS[id]), reviewEvidence: REVIEW_EVIDENCE[def.review_evidence] ?? REVIEW_EVIDENCE.code,
    capabilities: { codeRuns: def.capabilities.code_runs === true, releaseGate: def.capabilities.release_gate === true },
    compatible: { processes: def.compatible.processes.map(humanize), pools: def.compatible.pools.map(humanize), apps: def.compatible.apps.map(humanize) },
    linkedApps: row.apps,
    owner: { value: String(project?.lead ?? row.owner), editable: project !== undefined && def.settings.includes('owner'), reason: project === undefined ? 'This project has no DSH project record, so there is nothing to save to.' : '' },
    paths: {
      overview: buildPath({ ...scopeOf(scope), surfaceId: 'project', params: { projectId }, query: { view: 'overview' } }),
      studio: to(scope, {}), studioProjects: to(scope, { section: 'projects' }), agents: to(scope, { section: 'agents' }), host: to(scope, { section: 'host', group: 'workspaces' }),
    },
    note: SETTINGS_SCOPE_NOTE, ownerNote: OWNER_SAVE_NOTE
  }
}

function Group({ title, hook, children }) {
  const { h } = client()
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-settings-group': hook }, h('h3', { className: H3 }, title), children)
}
const List = ({ items, hook }) => { const { h } = client(); return items.length === 0 ? h('p', { className: TEXT }, 'None declared.') : h('ul', { className: 'm-0 flex list-disc flex-col gap-1 pl-5', ...(hook ? { 'data-hm-settings-list': hook } : {}) }, items.map(text => h('li', { key: text, className: TEXT }, text))) }

function OwnerForm({ model, onSaved }) {
  const { h, React, api, toast } = client()
  const [value, setValue] = React.useState(model.owner.value)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const dirty = value.trim() !== model.owner.value
  const save = async () => {
    setBusy(true); setError('')
    try {
      await api('/projects/save', { id: model.projectId, name: model.name, lead: value.trim() })
      if (typeof toast === 'function') toast('Owner saved')
      if (typeof onSaved === 'function') await onSaved()
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setBusy(false) }
  }
  const offReason = model.owner.editable ? '' : model.owner.reason || 'This project type does not offer an Owner setting.'
  return h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-owner-form': '' },
    h('label', { htmlFor: 'hm-settings-owner', className: 'text-xs font-semibold text-slate-600 dark:text-slate-300' }, 'Owner (project lead)'),
    h('div', { className: 'flex min-w-0 flex-col gap-2 sm:flex-row' },
      h('input', { id: 'hm-settings-owner', type: 'text', value, maxLength: 40, disabled: !model.owner.editable, 'aria-describedby': 'hm-settings-owner-note', onChange: event => setValue(event.target.value), 'data-hm-owner-input': '',
        className: `min-h-11 w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 disabled:cursor-not-allowed disabled:bg-slate-100 dark:disabled:bg-slate-800 ${FOCUS}` }),
      model.owner.editable
        ? h('button', { type: 'button', className: BTN, disabled: !dirty || busy, 'data-hm-owner-save': '', onClick: () => void save() }, busy ? 'Saving…' : 'Save owner')
        : h('button', { type: 'button', className: BTN_OFF, 'aria-disabled': 'true', 'aria-describedby': 'hm-settings-owner-note', 'data-hm-owner-save': '', onClick: event => event.preventDefault() }, 'Save owner')),
    h('p', { id: 'hm-settings-owner-note', className: SMALL }, offReason === '' ? model.ownerNote : `${offReason} ${model.ownerNote}`),
    error === '' ? null : h('p', { role: 'alert', className: 'text-sm text-rose-700 dark:text-rose-300', 'data-hm-owner-error': '' }, `Not saved: ${error}`))
}

/** The Project settings view. Props are the same as every tab, plus `onRetry` (reload after a save). */
export function ProjectSettings(props) {
  const { h, React } = client()
  const { navigate, projectId, route } = props
  return h(TabFrame, {
    view: 'settings', props,
    render: () => {
      const model = projectSettingsModel(props.state, projectId, { workspaceId: route?.workspaceId, locationId: route?.locationId })
      const t = model.template
      return h(React.Fragment, null,
        h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-project-settings': projectId, 'data-hm-settings-template': `${t.id}@${t.version}` },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { className: H3 }, model.name), model.key !== '' ? h(ProjectChip, {}, model.key) : null, h(ProjectChip, { tone: 'accent', 'data-hm-settings-version': '' }, `${t.label} v${t.version}`), model.isFixture ? h(SyntheticChip, {}) : null),
          h('p', { className: TEXT }, t.description),
          h('p', { className: SMALL, 'data-hm-settings-scope-note': '' }, model.note),
          h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-settings-back': '', onClick: () => navigate(model.paths.overview) }, '← Back to Overview'))),
        h(Group, { title: 'Project type and version', hook: 'template' },
          h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2' },
            h(Fact, { label: 'Template', hook: 'template-id' }, t.id === 'custom' ? 'Custom' : t.label),
            h(Fact, { label: 'Version', hook: 'template-version' }, `v${t.version}${t.latest > t.version ? ` (latest is v${t.latest})` : ''}`),
            h(Fact, { label: 'Hierarchy', hook: 'hierarchy' }, model.hierarchy.text),
            h(Fact, { label: 'Required parent', hook: 'mandatory' }, model.hierarchy.mandatory.length === 0 ? 'No kind is mandatory' : model.hierarchy.mandatory.join(', '))),
          h('p', { className: TEXT, 'data-hm-settings-migration': t.migration }, t.migrationNote),
          t.migrationChanges.length === 0 ? null : h('p', { className: SMALL }, `What would change: ${t.migrationChanges.join(', ')}.`)),
        h(Group, { title: 'Board columns', hook: 'columns' },
          h('p', { className: SMALL }, 'Each column is a view over the canonical lifecycle: a move into it runs the same rules as every Board.'),
          h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'data-hm-settings-columns': String(model.columns.length) }, model.columns.map(column => h('li', { key: column.id, className: 'flex min-w-0 flex-col rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2', 'data-hm-settings-column': column.id },
            h('span', { className: 'text-sm font-semibold text-slate-900 dark:text-slate-100' }, column.label), h('span', { className: SMALL }, column.covers))))),
        h(Group, { title: 'Tabs and views', hook: 'tabs' },
          h('p', { className: TEXT, 'data-hm-settings-tabs': model.tabs.join('|') }, `Tabs: ${model.tabs.join(' · ')}`),
          h('p', { className: TEXT }, `Views: ${model.views.map(humanize).join(' · ')}`),
          h('p', { className: TEXT }, `Actions: ${model.actions.join(' · ')}`)),
        h(Group, { title: 'Evidence and gates', hook: 'gates' },
          h('div', { className: 'flex min-w-0 flex-col gap-1' }, h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Required evidence'), h(List, { items: model.evidence, hook: 'evidence' })),
          h('p', { className: TEXT, 'data-hm-settings-review-evidence': '' }, `A move into review needs: ${model.reviewEvidence}.`),
          h('div', { className: 'flex min-w-0 flex-col gap-1' }, h('h4', { className: 'text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Gates'), h(List, { items: model.gates, hook: 'gates' })),
          h('p', { className: SMALL }, 'A project type can add steps. It can never remove dependencies, permissions, evidence or review.')),
        h(Group, { title: 'Compatible associations', hook: 'compatible' },
          h('p', { className: SMALL }, 'What this project type declares it works with. Assigning an agent or a process happens in Team and Processes; nothing is assigned here.'),
          h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3' },
            h(Fact, { label: 'Processes', hook: 'processes' }, model.compatible.processes.length === 0 ? 'None declared' : model.compatible.processes.join(', ')),
            h(Fact, { label: 'Agent pools', hook: 'pools' }, model.compatible.pools.length === 0 ? 'None declared' : model.compatible.pools.join(', ')),
            h(Fact, { label: 'Apps', hook: 'apps' }, model.compatible.apps.length === 0 ? 'None declared' : model.compatible.apps.join(', '))),
          model.linkedApps.length === 0 ? null : h('p', { className: SMALL }, `Linked apps recorded for this project: ${model.linkedApps.join(', ')} (synthetic fixture).`)),
        h(Group, { title: 'Editable here', hook: 'editable' }, h(OwnerForm, { model, onSaved: props.onRetry })),
        h(Group, { title: 'Where the other settings live', hook: 'elsewhere' },
          h('p', { className: SMALL }, 'These are different pages with different scopes. None of them is part of this project.'),
          h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
            h('button', { type: 'button', className: BTN, 'data-hm-settings-link': 'studio-projects', onClick: () => navigate(model.paths.studioProjects) }, 'Studio Settings → Projects & Iterations'),
            h('button', { type: 'button', className: BTN_QUIET, 'data-hm-settings-link': 'agents', onClick: () => navigate(model.paths.agents) }, 'Settings → Agents (roles, Jobs, routing)'),
            h('button', { type: 'button', className: BTN_QUIET, 'data-hm-settings-link': 'host', onClick: () => navigate(model.paths.host) }, 'Workspace Settings (DSH host)'))))
    },
  })
}
