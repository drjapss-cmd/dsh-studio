/* Panels that project the other Studio pages into one Project (P03A G3): project-scoped risks and progress on the Overview, intake and requirement references on Work items,
   test-case rows and the release journey on Runs & Handoffs. Rendering only: every number, link and sentence comes from projects-model.js, and every link opens the canonical record or
   page by id. No panel writes anything. Shared look from project-style.js. */

import { client } from '../context.js'
import { CopyId } from './copy-id.js'
import { BTN, BTN_QUIET, H3, PANEL, ProjectChip, SMALL, TEXT } from './project-style.js'

/** Risks and progress of THIS project, with the Dashboard's definitions; each count opens this project's Board filtered by the same measure. */
export function RisksPanel({ overview, navigate }) {
  const { h } = client()
  const { risks, progress } = overview
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-risks': String(risks.flagged), 'data-hm-risks-scope': risks.scope },
    h('h3', { className: H3 }, 'Risks and progress'),
    h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-progress': String(progress.percent) },
      h('progress', { className: 'h-3 w-full', max: Math.max(progress.total, 1), value: progress.done, 'aria-label': `Progress of ${overview.name}: ${progress.text}` }),
      h('p', { className: TEXT }, progress.text)),
    h('ul', { className: 'm-0 grid min-w-0 list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2', 'aria-label': `Risks of ${overview.name}` },
      risks.items.map(item => h('li', { key: item.issue, className: 'flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1', 'data-hm-risk': item.issue, 'data-hm-risk-count': String(item.count) },
        h('span', { className: 'min-w-0 break-words text-sm text-slate-800 dark:text-slate-200' }, item.label),
        item.count > 0 && item.path !== ''
          ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-risk': item.issue, 'aria-label': `Open the ${item.count} ${item.label} work item${item.count === 1 ? '' : 's'} of ${overview.name} on its Board`, onClick: () => navigate(item.path) }, String(item.count))
          : h('span', { className: 'text-sm font-semibold text-slate-700 dark:text-slate-300' }, String(item.count))))),
    risks.flagged === 0 ? h('p', { className: TEXT, 'data-hm-no-risks': '' }, 'No risk is flagged for this project in the data shown.') : null,
    h('p', { className: SMALL }, risks.note),
    h('div', { className: 'flex min-w-0 flex-wrap gap-2' }, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-dashboard': '', onClick: () => navigate(risks.dashboardPath) }, 'Open the workspace Dashboard')))
}

/** The legacy Requirements of this project and the cards that reference them (compatibility references, not a card type). */
export function IntakePanel({ intake, navigate, onOpenWorkItem }) {
  const { h } = client()
  const open = card => { if (typeof onOpenWorkItem === 'function') onOpenWorkItem(card.id); if (card.path !== '') navigate(card.path) }
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-intake': String(intake.total) },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { className: H3 }, 'Intake and requirements'), h(ProjectChip, {}, `${intake.total} legacy requirement${intake.total === 1 ? '' : 's'}`)),
    h('p', { className: SMALL }, intake.note),
    intake.rows.length === 0 ? h('p', { className: TEXT, 'data-hm-intake-empty': '' }, 'No legacy Requirement belongs to this project. Its intake is whatever request and plan work items exist in the list below.') : null,
    intake.rows.length === 0 ? null : h('ul', { className: 'm-0 flex list-none flex-col gap-3 p-0' }, intake.rows.map(row => h('li', { key: row.id, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-intake-row': row.id },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(ProjectChip, { tone: 'accent' }, 'Legacy requirement'), h(CopyId, { value: row.code || row.id, head: 24, label: 'requirement id' }), h(ProjectChip, {}, row.statusLabel || 'Status not recorded')),
      h('p', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, row.title),
      h('p', { className: SMALL }, `${row.points} feature point${row.points === 1 ? '' : 's'} · ${row.criteria} acceptance criteri${row.criteria === 1 ? 'on' : 'a'} · ${row.cards.length} work item${row.cards.length === 1 ? '' : 's'} linked`),
      row.cards.length === 0 ? null : h('ul', { className: 'm-0 flex list-none flex-wrap gap-2 p-0' }, row.cards.map(card => h('li', { key: card.id }, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-intake-card': card.id, 'aria-label': `Open work item ${card.id}: ${card.title}`, onClick: () => open(card) }, card.code || card.id)))),
      h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-requirement': row.id, 'aria-label': `Open requirement ${row.code || row.id} in Requirements`, onClick: () => navigate(row.path) }, 'Open in Requirements'))))),
    intake.unknown.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-intake-unknown': String(intake.unknown.length) },
      h('h4', { className: 'text-sm font-semibold text-amber-900 dark:text-amber-200' }, 'References DSH does not know'),
      h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, intake.unknown.map(item => h('li', { key: item.cardId, className: TEXT }, `${item.cardId} references requirement ${item.requirementId}, which is not in the Requirements store. The reference is kept.`)))),
    h('div', {}, h('button', { type: 'button', className: BTN, 'data-hm-open-requirements': '', onClick: () => navigate(intake.listPath) }, 'Open Requirements (all)')))
}

/** The cards of this project that carry test cases: the counts the card shows, and a link to exactly their records in the Test Cases library. */
export function CaseRowsPanel({ rows, navigate }) {
  const { h } = client()
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-case-rows': String(rows.length) },
    h('h3', { className: H3 }, 'Test cases on the cards'),
    h('p', { className: SMALL }, 'Counts come from each card\'s own cases. A case that was never run is "not run": it is never shown as passing. The cross-card Test Cases library is the page that runs and edits them.'),
    rows.length === 0 ? h('p', { className: TEXT, 'data-hm-case-rows-empty': '' }, 'No card of this project carries a test case.')
      : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, rows.map(row => h('li', { key: row.cardId, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-case-row': row.cardId },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(CopyId, { value: row.cardId, head: 24, label: 'card ID' }), h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, row.title)),
        h('p', { className: TEXT, 'data-hm-case-counts': row.cardId }, row.counts.text),
        h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
          h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-cases': row.cardId, 'aria-label': `Open the test cases of ${row.cardId} in the Test Cases library`, onClick: () => navigate(row.casesPath) }, 'Open its test cases'),
          h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-card': row.cardId, 'aria-label': `Open work item ${row.cardId}`, onClick: () => navigate(row.path) }, 'Open work item'))))))
}

/** One release's eligibility, read from the existing release gate (POST /release/get): loading / error / ready, never assumed. */
function ReleaseGate({ id }) {
  const { h, React, api } = client()
  const [gate, setGate] = React.useState({ status: typeof api === 'function' ? 'loading' : 'unavailable' })
  React.useEffect(() => {
    if (typeof api !== 'function') return undefined
    let alive = true
    api('/release/get', { id }).then(result => { if (alive) setGate({ status: 'ready', ready: result?.gate?.ready === true, blockers: Array.isArray(result?.gate?.blockers) ? result.gate.blockers.map(String) : [], approvable: result?.gate?.approvable === true }) }).catch(cause => { if (alive) setGate({ status: 'error', message: cause instanceof Error ? cause.message : String(cause) }) })
    return () => { alive = false }
  }, [id])
  if (gate.status === 'loading') return h('p', { role: 'status', className: SMALL, 'data-hm-release-gate': 'loading' }, 'Checking the release gate…')
  if (gate.status === 'unavailable') return h('p', { className: SMALL, 'data-hm-release-gate': 'unavailable' }, 'The release gate cannot be read from this screen. Open the Releases page.')
  if (gate.status === 'error') return h('p', { role: 'alert', className: 'text-xs text-rose-700 dark:text-rose-300', 'data-hm-release-gate': 'error' }, `The release gate could not be read: ${gate.message}. Nothing is shown as eligible.`)
  return h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-release-gate': gate.ready ? 'eligible' : 'not_eligible' },
    h(ProjectChip, { tone: gate.ready ? 'accent' : 'warn' }, gate.ready ? 'Gate clear: eligible to release (not released)' : `Not eligible: ${gate.blockers.length} blocker${gate.blockers.length === 1 ? '' : 's'}`),
    gate.blockers.length === 0 ? null : h('ul', { className: 'm-0 flex list-disc flex-col gap-0 pl-5' }, gate.blockers.slice(0, 4).map((text, index) => h('li', { key: index, className: SMALL }, text))))
}

/** The software project's release journey inside Runs & Handoffs: which releases its cards are in, and what the release gate says. No Production or Deploy action exists here. */
export function ReleaseJourney({ releases, navigate }) {
  const { h } = client()
  return h('div', { className: `${PANEL} flex flex-col gap-3`, 'data-hm-release-journey': String(releases.rows.length) },
    h('h3', { className: H3 }, 'Release journey'),
    releases.notes.map((text, index) => h('p', { key: index, className: SMALL }, text)),
    releases.rows.length === 0 ? h('p', { className: TEXT, 'data-hm-release-empty': '' }, 'No release is linked to this project\'s work items. Done work is not released: a release collects cards and passes its own gate.')
      : h('ul', { className: 'm-0 flex list-none flex-col gap-3 p-0' }, releases.rows.map(row => h('li', { key: row.id, className: 'flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3', 'data-hm-release': row.id },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(CopyId, { value: row.id, head: 24, label: 'release ID' }), h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, row.version || row.name || row.id), h(ProjectChip, {}, row.statusLabel || 'Status not recorded')),
        h('p', { className: TEXT }, `${row.cards.linked} work item${row.cards.linked === 1 ? '' : 's'} of this project in it, ${row.cards.done} Done.`),
        h(ReleaseGate, { id: row.id }),
        h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-release': row.id, 'aria-label': `Open release ${row.version || row.id} on the Releases page`, onClick: () => navigate(row.path) }, 'Open on the Releases page'))))),
    h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-open-releases': '', onClick: () => navigate(releases.pagePath) }, 'Open Releases (all)')))
}
