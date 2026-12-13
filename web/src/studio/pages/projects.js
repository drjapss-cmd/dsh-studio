/* Projects page: business projects / iterations / each service's local directory and card counts.
 *
 * This version uses BoardUI throughout (Tailwind v4 + tokens + 4px steps) instead of the old hand-written classes:
 *   - card surface: rounded-xl + border-separator-border + bg-background-primary-default
 *   - numbers/labels: text-title-2-semibold / text-caption-1-regular / tabular-nums
 *   - progress bar: BoardUI ProgressTrack (track and fill come from theme.css; no custom progress classes)
 *   - empty state: boardui/empty-state (BoardUI has no empty-state component; this is an equivalent built from its tokens)
 *   - actions: Button from boardui/index (variant/size translated by the adapter layer)
 */
import { Button } from '../../boardui/index'
import { fmtTime } from '../format.js'
import { EmptyState } from '../../boardui/empty-state'
import { ProgressTrack } from '../../components/base/progress/progress'
import { PAGE } from './layout.js'
import { StatCard } from '../../boardui/chart-card'

const SURFACE = 'flex min-w-0 flex-col gap-3 rounded-xl border border-separator-border bg-background-primary-default p-4'
const HINT = 'text-caption-1-regular text-text-tertiary'

export function createProjectsPage({ h, React, api }) {
  return function ProjectsOverview({ state, onOpenBoard, onOpenSettings, onOpenTask, focusProject }) {
    const [metrics, setMetrics] = React.useState(null)
    const [error, setError] = React.useState(null)
    React.useEffect(() => {
      let alive = true
      api('/metrics')
        .then(out => { if (alive) setMetrics(out.metrics) })
        .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)) })
      return () => { alive = false }
    }, [state.revision])

    if (error !== null) {
      return h('div', { className: 'p-6' },
        h('div', { className: 'rounded-xl border border-separator-border bg-background-primary-default p-4 text-body-2-regular text-text-error-primary' }, error),
      )
    }
    /* When the /metrics response lacks a metrics field (version mismatch / backend shape change) the whole page must not crash:
       the old code only checked === null, so undefined reached metrics.projects and threw,
       and the React error boundary replaced the whole workspace with "render failed". */
    if (metrics === null || metrics === undefined) {
      return h('div', { className: 'p-6 text-body-2-regular text-text-secondary', 'data-projects-loading': '' }, 'Calculating…')
    }

    /* Stat cards all use StatCard (the projects and releases pages used to have their own, three pages with three kinds of cards).
       When issue is given, the number becomes an entry point: one click lands on the filtered cards in that project. */
    const stat = (value, label, warn, issue, project) => {
      const cardNode = h(StatCard, { className: 'h-full', label, value: String(value ?? 0), warn: warn === true })
      if (issue === undefined || typeof onOpenBoard !== 'function') return cardNode
      return h('button', { className: 'min-w-0 text-left', 'data-project-stat': issue, onClick: () => onOpenBoard(project, issue) }, cardNode)
    }

    /* When the command palette finds a project, locate that entry: ring the matched card so switching tabs does not leave it hard to find. */
    const focusedKey = focusProject && focusProject.id ? String(focusProject.id) : ''
    const card = (title, subtitle, data, key, iterationNode) => h('div', { className: String(key) === focusedKey ? SURFACE + ' ring-2 ring-border-focus-ring' : SURFACE, key, 'data-project-card': String(key) },
      h('div', { className: 'flex items-start justify-between gap-3' },
        h('div', { className: 'flex min-w-0 flex-col gap-1' },
          h('div', { className: 'truncate text-body-2-medium text-text-primary', title }, title),
          h('div', { className: HINT }, subtitle),
        ),
        h(Button, { variant: 'secondary', size: 'sm', onClick: () => onOpenBoard(key) }, 'View these cards'),
      ),
      h('div', { className: 'grid grid-cols-3 gap-3' },
        stat(data.inProgress ?? 0, 'In progress'),
        stat(data.blocked ?? 0, 'Blocked', Number(data.blocked) > 0, 'blocked', key),
        stat(data.overdue ?? 0, 'Overdue', Number(data.overdue) > 0, 'overdue', key),
        stat(data.done ?? 0, 'Done'),
        stat(`${data.checklistRate ?? 0}%`, 'Checklist done'),
        stat(data.artifacts ?? 0, 'Deliverables'),
      ),
      h(ProgressTrack, { percentage: Number(data.checklistRate) || 0, size: 'sm' }),
      iterationNode,
      h('div', { className: HINT },
        `Last 7 days: ${data.created7d ?? 0} created · ${data.throughput7d ?? 0} completed`
        + (data.cycleDays > 0 ? ` · avg. cycle ${data.cycleDays} days` : '')),
    )

    const iterationList = project => {
      const iterations = project.iterations ?? []
      if (iterations.length === 0) {
        return h('div', { className: HINT }, 'No iterations yet: add one for this project under Settings → Projects & Iterations')
      }
      return h('div', { className: 'flex flex-col gap-2' },
        iterations.slice(0, 5).map(iteration => {
          const total = Number(iteration.total) || 0
          const done = Number(iteration.done) || 0
          const rate = total === 0 ? 0 : Math.round((done / total) * 100)
          return h('div', { className: 'flex min-w-0 items-center gap-3', key: iteration.id },
            h('span', {
              className: 'min-w-0 flex-1 truncate text-caption-1-regular text-text-secondary',
              title: `${iteration.start || 'TBD'} → ${iteration.due || 'TBD'}`,
            }, iteration.name || iteration.id),
            h('div', { className: 'w-24 shrink-0' }, h(ProgressTrack, { percentage: rate, size: 'sm' })),
            h('span', { className: 'shrink-0 text-caption-1-medium text-text-secondary tabular-nums' }, `${done}/${total}`),
          )
        }),
        /* This used to just slice(0,5): the card said "7 iterations" but showed only 5 rows, so people assumed data was lost. */
        iterations.length > 5
          ? h('div', { className: HINT, 'data-iteration-more': '' }, `${iterations.length - 5} more iterations (see all under Settings → Projects & Iterations)`)
          : null,
      )
    }

    /* The 400px blank area below the first screen: fill it with "cards without a project / recently updated".
       The projects page is where "which cards are still unassigned" should be most visible; a list beats empty space. */
    const statusLabel = id => (state.statuses ?? []).find(item => item.id === id)?.label ?? String(id ?? '')
    const unassignedTasks = (state.tasks ?? [])
      .filter(task => String(task.project ?? '') === '')
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const recentTasks = [...(state.tasks ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const taskPanel = unassignedTasks.length > 0
      ? { title: `Cards without a project (${unassignedTasks.length})`, subtitle: 'Cards not yet attached to a project; pick a project for them first', rows: unassignedTasks.slice(0, 10) }
      : { title: 'Recently updated', subtitle: 'Cards with recent activity (by update time)', rows: recentTasks.slice(0, 8) }

    const projects = metrics.projects ?? []
    const unassigned = metrics.unassigned
    const hasUnassigned = unassigned !== null && unassigned !== undefined && unassigned.total > 0

    return h('div', { className: PAGE, 'data-projects-page': '' },
      /* The projects page used to be view-only: the create/edit entry was hidden in Settings and hard to find. */
      h('div', { className: 'flex flex-wrap items-center justify-between gap-2' },
        h('div', { className: 'flex min-w-0 flex-col gap-1' },
          h('span', { className: 'text-body-2-medium text-text-primary' }, `${projects.length} business ${projects.length === 1 ? 'project' : 'projects'}${hasUnassigned ? ' + 1 unassigned group' : ''}`),
          h('span', { className: HINT }, 'Project → Iteration → Card; local code directories and services are managed under Settings → Projects & Iterations')),
        h(Button, { variant: 'secondary', size: 'sm', onClick: () => { if (typeof onOpenSettings === 'function') onOpenSettings() } }, '+ New / Manage Projects'),
      ),
      h('div', { className: 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3' },
        projects.map(project => card(
          `${project.key ? `[${project.key}] ` : ''}${project.name}`,
          `${(project.iterations ?? []).length} iterations · ${project.metrics.total ?? 0} cards`,
          project.metrics,
          project.id,
          // Iteration progress: one row per iteration (name · progress bar · done/total). Data comes from iterations[].total/done in /metrics.
          // This used to only count iterations, which did not show how far along they were and left most of the first screen empty.
          iterationList(project),
        )),
        hasUnassigned ? card('No project', 'Cards not yet attached to a project', unassigned, '', null) : null,
      ),
      projects.length === 0 && hasUnassigned === false
        ? h(EmptyState, {
          title: 'No cards yet',
          hint: 'First create a project under Settings → Projects & Iterations, then create a task.',
          action: h(Button, { variant: 'secondary', size: 'sm', onClick: () => onOpenBoard('') }, 'Create a card'),
        })
        : null,
      taskPanel.rows.length === 0
        ? null
        : h('div', { className: SURFACE, 'data-projects-tasklist': '' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center justify-between gap-3' },
            h('div', { className: 'flex min-w-0 flex-col gap-1' },
              h('div', { className: 'text-body-2-medium text-text-primary' }, taskPanel.title),
              h('div', { className: HINT }, taskPanel.subtitle),
            ),
            h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenBoard('') }, 'Go to Board'),
          ),
          h('div', { className: 'flex min-w-0 flex-col' },
            taskPanel.rows.map(task => h('div', {
              key: task.id,
              className: 'flex min-w-0 items-center gap-3 border-b border-separator-border py-2 last:border-b-0',
              'data-project-task': task.id,
            },
              h('span', { className: 'shrink-0 font-mono text-caption-1-regular text-text-tertiary' }, task.code || task.id),
              h('button', {
                className: 'min-w-0 flex-1 truncate text-left text-body-2-regular text-text-primary hover:underline',
                title: task.title,
                'data-unassigned-card': task.id,
                onClick: () => { if (typeof onOpenTask === 'function') onOpenTask(task.id) },
              }, task.title),
              h('span', { className: 'shrink-0 text-caption-1-regular text-text-secondary' }, statusLabel(task.status)),
              h('span', { className: 'shrink-0 text-caption-1-regular text-text-tertiary tabular-nums' }, fmtTime(task.updatedAt)),
            )),
          ),
        ),
    )
  }
}
