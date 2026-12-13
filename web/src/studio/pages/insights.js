/* Page-level components lifted out of client.src.js; shared handles come from the studio context. */

/* Dashboard: the whole page uses BoardUI (Tailwind tokens + 4px steps) instead of hand-written styles:
 *   - section shell: rounded-xl + border-separator-border + bg-background-primary-default
 *   - numbers: StatCard (boardui/chart-card; data-stat-card is the stable hook)
 *   - list rows: TaskRow (boardui/task-list, data-task-row)
 *   - empty state: boardui/empty-state
 *   - actions: Button from boardui/index
 */
import { fmtTime, fmtDate } from '../format.js'
import { client } from '../context.js'
import { StatCard } from '../../boardui/chart-card'
import { TaskRow } from '../../boardui/task-list'
import { Button } from '../../boardui/index'
import { PAGE, PANEL, PANEL_HEAD, PANEL_BODY } from './layout.js'

/* [&>*]:shrink-0 -- a vertical flex shrinks its children by default: when content is taller than the viewport every section is squashed,
   and since sections are overflow-hidden themselves their content gets clipped (the root cause of the "empty bars" on the Dashboard). */
const HINT = 'text-caption-1-regular text-text-tertiary'
const LABEL = 'text-caption-1-medium text-text-secondary'
/* 5 cards: one row of 5 on wide screens; at the next width 2 columns cannot fit them, so the 5th spans two columns,
   avoiding a last row with a single narrow card ("2+2+1"; unslop: no KPI left alone). */
/* Every KPI group has **5 cards** (5 risk / 5 overall), so xl uses 5 columns to fill exactly;
   sm has only 2 columns, so the 5th card would sit alone on a row with blank space on the right -- `sm:[&>*:last-child]:col-span-2` makes it span the full row,
   and xl restores 1 column. This is intentional, not a patch for a card/column count mismatch. */
const KPI_GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5 sm:[&>*:last-child]:col-span-2 xl:[&>*:last-child]:col-span-1'

export function DashboardPage({ state, onOpenTask, onOpenBoard, onOpenCases, onOpenRequirement, onOpenRelease, onOpenTarget }) {
  const { h, React, api, toast } = client()
  const [data, setData] = React.useState(null)
  const [regression, setRegression] = React.useState(null)
  const [note, setNote] = React.useState(null)
  React.useEffect(() => {
    let alive = true
    const read = async () => {
      try {
        const json = await api('/dashboard')
        if (alive) { setData(json?.dashboard ?? null); setRegression(json?.regression ?? null); setNote(null) }
      } catch (cause) {
        if (alive) { const detail = cause instanceof Error ? cause.message : String(cause); setNote(detail); toast(detail, 'error') }
      }
    }
    void read()
    /* Besides refetching whenever there is a write, refetch on a timer: **stalled / running** are computed from the live session table,
       and a session dying or starting does not necessarily write to the DB (revision unchanged), so relying on revision alone would leave these numbers stuck. */
    const timer = window.setInterval(() => { void read() }, 15000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [state.revision])

  if (data === null) {
    /* While loading, or when the API returns no dashboard, still draw the "Needs attention today" skeleton:
       it used to be a single gray line and the page looked empty; now real StatCards are placeholders (value —)
       and are replaced in place once the numbers arrive. */
    const pending = (label) => h(StatCard, { key: label, label, value: '—', hint: note === null ? 'Calculating…' : 'Unable to load data' })
    return h('div', { className: PAGE, 'data-insights-page': '', 'data-insights-pending': note === null ? 'loading' : 'error' },
      note === null ? null : h('div', { className: 'rounded-xl border border-border-error-default bg-background-tertiary-error px-4 py-3 text-caption-1-regular text-text-error-primary' }, `Could not calculate: ${note}`),
      h('div', { className: 'flex min-w-0 flex-col gap-2' },
        h('div', { className: 'text-caption-1-medium text-text-tertiary' }, 'Needs attention today'),
        h('div', { className: KPI_GRID },
          ['Overdue', 'Blocked', 'Stalled', 'Bug SLA breached', 'Exit gate blocked'].map(pending),
        ),
      ),
    )
  }
  // Latest regression: last night's scheduled regression runs here; the whole bar turns red on failures.
  const regressionLine = regression === null ? null : (() => {
    const failed = (Number(regression.failed) || 0) + (Number(regression.failedCards) || 0) > 0
    return h('div', {
      className: failed
        ? 'flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-border-error-default bg-background-tertiary-error px-4 py-3'
        : 'flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3',
      'data-regression-banner': failed ? 'bad' : 'ok',
    },
      h('span', { className: 'text-body-2-medium text-text-primary' }, `Latest regression · ${fmtTime(regression.at)} · ${regression.by || 'User'}`),
      h('span', { className: HINT },
        `${regression.cards} cards / ${regression.total} cases: ${regression.passed} passed${failed ? `, ${regression.failed} failed` : ''}${regression.bugs > 0 ? ` · ${regression.bugs} bugs auto-created` : ''}`),
      onOpenCases === undefined ? null : h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenCases() }, 'View test cases'),
    )
  })()
  const risks = data.risks ?? {}
  const flow = data.flow ?? {}
  const ai = data.ai ?? {}
  // KPIs and task rows are BoardUI implementations: they share one shell with the Insights page and no longer mix with hand-written KPI cards.
  /* KPI cards used to do nothing on click (the number is eye-catching but led nowhere). Now the whole block is clickable and keyboard-activatable, landing on the Board. */
  /* 5th parameter issue: clicking this card lands on a "filtered Board" (overdue/stalled/exit gate blocked/no requirement),
     otherwise clicking would be pointless. */
  /* The last two parameters are mutually exclusive: issue = land on a "filtered Board", goto = the number is not on cards at all
     (integration errors are global health, forced overrides are on the Insights page, AI running is dispatch runtime state); do not force them into a Board filter. */
  const kpiTarget = (issue, goto) => (issue !== undefined ? { issue } : (goto !== undefined ? { goto } : undefined))
  const kpi = (label, value, hint, warn, issue, goto) => (onOpenBoard === undefined && onOpenTarget === undefined)
    ? h(StatCard, { key: label, className: 'h-full', label, value: String(value ?? 0), hint, warn: warn === true })
    : h('div', {
      key: label,
      role: 'button',
      tabIndex: 0,
      'data-kpi-link': label,
      className: 'min-w-0 cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
      onClick: () => { const target = kpiTarget(issue, goto); if (target?.issue !== undefined) { onOpenBoard?.({ issue: target.issue }); return } if (target?.goto !== undefined) { onOpenTarget?.(target.goto); return } onOpenBoard?.() },
      onKeyDown: event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        /* Keyboard activation must land in the same place as a click: the issue used to be dropped here, so Enter opened the full Board. */
        const target = kpiTarget(issue, goto)
        if (target?.issue !== undefined) { onOpenBoard?.({ issue: target.issue }); return }
        if (target?.goto !== undefined) { onOpenTarget?.(target.goto); return }
        onOpenBoard?.()
      },
    }, h(StatCard, { className: 'h-full', label, value: String(value ?? 0), hint, warn: warn === true }))
  const taskRow = (item) => h(TaskRow, {
    key: item.id,
    title: `${item.code || item.id} · ${item.title}`,
    hint: `${item.statusLabel}${item.dueAt > 0 ? ` · due ${fmtDate(item.dueAt)}` : ''}${item.sla?.state === 'overdue' ? ' · bug SLA breached' : ''}`,
    action: h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenTask(item.id) }, 'Open'),
  })
  /* In the row labeled "Where people need to act", the two stuck-item numbers used to be unclickable; now they open the matching details. */
  const flowCell = (label, value, onOpen) => {
    const body = [h('div', { key: 'label', className: LABEL }, label),
      h('div', { key: 'value', className: 'text-title-2-semibold text-text-primary tabular-nums' }, String(value ?? 0))]
    /* key is required: these 8 cells are array children, and a missing key makes React dev builds warn 8 times per render
       (this is how the panel-probe warning baseline grew). */
    if (typeof onOpen !== 'function' || Number(value) === 0) return h('div', { key: label, className: 'flex min-w-0 flex-col gap-1' }, body)
    return h('button', { key: label, className: 'flex min-w-0 flex-col gap-1 text-left', 'data-flow-link': label, onClick: onOpen }, body)
  }
  /* Blocks with no content collapse into one row: six or seven empty 150px panels would make the first screen say "none" everywhere.
     Blocks with content stay full panels (table rows need space). (unslop: every block on the first screen must say something; no padding with blank space) */
  /* The backend returns only 6 items per list (fits the first screen) but sends the total too:
     the KPI used to say "Overdue 12" with only 6 rows listed, leaving the other 6 cards unknown.
     When total exceeds rows, the block header says "N more" and offers a filtered entry into the Board. */
  const block = (title, rows, empty, hint, total, issue) => {
    const rest = Number(total ?? rows.length) - rows.length
    const more = rest > 0
      ? h('span', { className: 'ml-auto flex items-center gap-2 text-caption-1-regular text-text-secondary', 'data-more-hint': title },
        h('span', null, `${rest} more`),
        /* Clicking "N more" must carry this block's own filter, otherwise it just returns to the full Board (reported by a user on 2026-12-01). */
        onOpenBoard === undefined ? null : h(Button, { variant: 'ghost', size: 'xs', onClick: () => onOpenBoard(issue === undefined ? undefined : { issue }) }, 'Go to Board'))
      : null
    return rows.length === 0
      ? h('div', {
        className: 'flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-separator-border bg-background-secondary-default px-4 py-2',
        'data-empty-block': title,
        // A collapsed row is still an "empty state": the pages probe uses data-empty-state to assert that every empty section states its reason.
        'data-empty-state': '',
      },
        h('span', { className: 'text-caption-1-medium text-text-secondary' }, title),
        h('span', { className: HINT }, empty))
      : h('div', { className: PANEL },
        h('div', { className: PANEL_HEAD },
          h('span', null, title),
          h('span', { className: HINT }, hint ?? ''),
          more),
        h('div', { className: PANEL_BODY },
          h('div', { className: 'flex min-w-0 flex-col' }, rows)),
      )
  }

  return h('div', { className: PAGE, 'data-insights-page': '' },
    regressionLine,
    /* The 8 metrics used to be laid out flat (20px vs 18px, only 2px apart, so the eye could not read a hierarchy).
       Now there are two tiers: the top five are "act today", the bottom five are "good to know" background numbers. */
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-stat-section': 'action' },
      h('div', { className: 'text-caption-1-medium text-text-tertiary' }, 'Needs attention today'),
      h('div', { className: KPI_GRID },
        kpi('Overdue', risks.overdue, 'Past the expected completion time and not yet done', risks.overdue > 0, 'overdue'),
        kpi('Blocked', risks.blocked, 'Marked as blocked, waiting for a decision', risks.blocked > 0, 'blocked'),
        kpi('Stalled', risks.stalled ?? 0, 'Dispatch interrupted and will not resume on its own; someone must click "Re-dispatch"', (risks.stalled ?? 0) > 0, 'stalled'),
        kpi('Bug SLA breached', risks.slaOverdue, 'Based on P0-P3 time limits', risks.slaOverdue > 0, 'slaOverdue'),
        kpi('Exit gate blocked', risks.gateFailed, 'Pending Testing / Pending Acceptance and failing the exit gate', risks.gateFailed > 0, 'gateFailed'),
      ),
    ),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-stat-section': 'background' },
      h('div', { className: 'text-caption-1-medium text-text-tertiary' }, 'Overview'),
      h('div', { className: KPI_GRID },
        kpi('Open cards', data.scope.open, `${data.scope.tasks} total`, false, 'open'),
        /* This card reads the MR pipeline status cached on the card (written by the latest GitHub sync or webhook),
           not a fresh GitHub query on every refresh -- say so clearly, so a red CI is not mistaken for an unresponsive panel. */
        kpi('CI failed', risks.pipelineFailed, 'Based on the latest GitHub sync or webhook', risks.pipelineFailed > 0, 'pipelineFailed'),
        kpi('Integration errors', risks.integrationsBroken, 'GitHub/Alerts/Archive/Isolation · based on the latest real call', risks.integrationsBroken > 0, undefined, { tab: 'settings', section: 'health' }),
        // Forced override is an escape hatch: if it is overused within 30 days it shows up here, so it does not become the default action.
        kpi('Forced overrides', risks.overrideOver ?? 0, `Last 30 days · limit ${risks.overrideMax ?? 3}`, (risks.overrideOver ?? 0) > 0, undefined, { tab: 'analytics' }),
        kpi('AI running', ai.running, `${ai.todayRuns} dispatches today`, false, undefined, { tab: 'settings', section: 'health' }),
      ),
    ),
    h('div', { className: PANEL, 'data-flow-panel': '' },
      h('div', { className: PANEL_HEAD },
        h('span', null, 'Flow & Output'),
        h('span', { className: HINT }, 'Where people need to act')),
      h('div', { className: `${PANEL_BODY} grid grid-cols-2 gap-3 lg:grid-cols-4` },
        flowCell('Pending Review', flow.review),
        flowCell('Pending Testing', flow.test),
        flowCell('Pending Acceptance', flow.accept),
        flowCell('Done today', flow.doneToday),
        flowCell('Done in last 7 days', flow.doneWeek),
        flowCell('Requirements stuck', risks.requirementBlocked, typeof onOpenRequirement === 'function' && risks.requirementBlocked > 0 ? () => onOpenRequirement() : undefined),
        flowCell('Releases stuck', risks.releaseBlocked, typeof onOpenRelease === 'function' && risks.releaseBlocked > 0 ? () => onOpenRelease() : undefined),
        h('div', { className: 'flex min-w-0 flex-col justify-end' },
          h(Button, { variant: 'ghost', size: 'sm', onClick: () => onOpenBoard() }, 'Go to Board')),
      ),
    ),
    block('Overdue', (data.list?.overdue ?? []).map(taskRow), 'No overdue cards.', undefined, data.listTotal?.overdue, 'overdue'),
    block('Blocked', (data.list?.blocked ?? []).map(taskRow), 'No cards waiting for a decision.', undefined, data.listTotal?.blocked, 'blocked'),
    block('Stalled', (data.list?.stalled ?? []).map(taskRow), 'No stalled cards.', undefined, data.listTotal?.stalled, 'stalled'),
    block('Bug SLA breached', (data.list?.slaOverdue ?? []).map(taskRow), 'All bugs are within their time limits.', undefined, data.listTotal?.slaOverdue, 'slaOverdue'),
    block('Exit gate blocked', (data.list?.gateFailed ?? []).map(taskRow), 'No cards blocked by exit rules.', 'Checklist incomplete / test case failed / signed off but sent back', data.listTotal?.gateFailed, 'gateFailed'),
    block('CI failed', (data.list?.pipelineFailed ?? []).map(taskRow), 'No cards with failed CI.', undefined, data.listTotal?.pipelineFailed, 'pipelineFailed'),
    block('Requirements & releases stuck', [
      ...(data.list?.requirementBlocked ?? []).map(item => h('div', { key: item.id, className: 'flex min-w-0 items-start justify-between gap-4 border-b border-separator-border py-3 last:border-b-0' },
        h('div', { className: 'flex min-w-0 flex-1 flex-col gap-1' },
          h('div', { className: 'text-body-2-medium text-text-primary' }, `${item.code || item.id} · ${item.title}`),
          h('div', { className: HINT }, `Requirement: ${(item.blockers ?? []).join('; ')}`),
        ),
      )),
      ...(data.list?.releaseBlocked ?? []).map(item => h('div', { key: item.id, className: 'flex min-w-0 items-start justify-between gap-4 border-b border-separator-border py-3 last:border-b-0' },
        h('div', { className: 'flex min-w-0 flex-1 flex-col gap-1' },
          h('div', { className: 'text-body-2-medium text-text-primary' }, `${item.version || item.id} · ${item.name || ''}`),
          h('div', { className: HINT }, `Release: ${(item.blockers ?? []).join('; ')}`),
        ),
      )),
    ], 'Requirements and releases are on track.', undefined, Number(data.listTotal?.requirementBlocked ?? 0) + Number(data.listTotal?.releaseBlocked ?? 0)),
    h('div', { className: HINT }, `Calculated at ${fmtTime(data.at)}: card-based numbers (overdue/blocked/stalled/exit gate/flow) are recalculated every 15 seconds with the Board and are not stored; pipeline and integration health reflect the latest sync/call and do not actively poll external systems.`),
  )
}
