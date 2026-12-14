/* Progressive card detail (HeyMogul parity P03): ONE existing DSH card, shown as a compact always-visible header followed by seven native <details> sections
   (Summary, Brief, Relations, Context, Execution, Evidence, Advanced).

   The ORDER rule: blockers, relations and evidence come BEFORE any consequential action. The header carries the one-line "what is blocking / what is next"; the
   Summary section ends with a "Before you act" digest (blockers, relations, evidence) and only then the Actions, each disabled with a visible, specific reason
   when the evidence is missing.

   Rendering only: every decision (valid parents, open blockers, disabled reasons, "not recorded") comes from card-detail-model.js. Writes go through the prop
   `onPatch(patch)` (a promise that rejects with Error(message) when the server refuses); the refusal is shown inline and nothing here calls the API itself.
   Control-plane-owned fields are text, never inputs. Imports no BoardUI: h / React come from client(), so Node tests render it with a fake client.

   Style: slate / indigo Tailwind with dark: partners (tools/hm-dark-classes.py), >= 44px targets, visible focus rings, status always as TEXT, no hex colours. Every
   <button> carries a `rounded-*` class (the Studio CSS strips padding and background from a button without one). */

import { client } from '../context.js'
import { getOpen, setOpen } from '../disclosure.js'
import { CopyId } from './copy-id.js'
import {
  CANCELLED_BLOCKER_REASON, DONE_DISCLAIMER, LINKS_NEVER_BLOCK, NOT_RECORDED, READ_ONLY_REASON, boardColumnLabel, briefPatch, cardDetailModel, dependsOnPatch, inboxPath, linkAddCheck, linksPatch,
} from './card-detail-model.js'
import { DocCardLinks, useDocLibrary, useDocViewer } from './doc-views.js'
import { caseCountsOf, casesPath, requirementRefOf } from './projects-model.js'
import { workItemFixture } from './work-item-fixtures.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const ROOT = 'flex w-full min-w-0 flex-col gap-3 text-slate-900 dark:text-slate-100'
const PANEL = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
const SUMMARY = `flex min-h-11 min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-2 marker:hidden [&::-webkit-details-marker]:hidden ${FOCUS}`
const HEADING = 'm-0 text-sm font-semibold text-slate-900 dark:text-slate-100'
const SUB = 'm-0 text-sm font-semibold text-slate-800 dark:text-slate-200'
const BODY = 'flex min-w-0 flex-col gap-4 border-t border-slate-100 dark:border-slate-800 px-4 py-4'
const MUTED = 'text-xs text-slate-600 dark:text-slate-300'
const LABEL = 'text-xs font-semibold text-slate-600 dark:text-slate-300'
const INPUT = `min-h-11 w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 disabled:cursor-not-allowed disabled:bg-slate-100 dark:disabled:bg-slate-800 disabled:text-slate-600 dark:disabled:text-slate-300 ${FOCUS}`
const BUTTON = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-600 disabled:hover:bg-slate-100 dark:disabled:border-slate-700 dark:disabled:bg-slate-800 dark:disabled:text-slate-300 dark:disabled:hover:bg-slate-800 ${FOCUS}`
const BUTTON_OFF = `inline-flex min-h-11 min-w-11 max-w-full cursor-not-allowed items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-center text-sm font-medium text-slate-600 dark:text-slate-300 ${FOCUS}`
const LINK = `inline-flex min-h-11 min-w-11 max-w-full items-center rounded-lg px-2 py-1 text-left text-sm font-medium text-indigo-700 dark:text-indigo-300 underline-offset-2 hover:underline ${FOCUS}`
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300'
const CHIP_TONE = Object.freeze({
  cancelled: 'inline-flex min-h-6 items-center rounded-full border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300',
  blocked: 'inline-flex min-h-6 items-center rounded-full border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300',
  waiting: 'inline-flex min-h-6 items-center rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200',
  attention: 'inline-flex min-h-6 items-center rounded-full border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300',
})
const FIXTURE_TAG = 'inline-flex min-h-5 items-center rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200'
const LINE_TONE = Object.freeze({
  cancelled: 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300',
  blocked: 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300',
  waiting: 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-200',
  next: 'border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300',
  done: 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
})
const STATE_TEXT = Object.freeze({ recorded: 'Recorded', not_recorded: 'Not recorded', outstanding: 'Outstanding', void: 'Voided', stale: 'Stale' })

const message = cause => (cause instanceof Error ? cause.message : (typeof cause === 'string' ? cause : text(cause?.message) || 'The change was refused.'))
const text = value => String(value ?? '')

/* ── small pieces ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function Fixture() {
  const { h } = client()
  return h('span', { className: FIXTURE_TAG, 'data-hm-fixture': '', title: 'DSH has no record of this fact; it comes from the synthetic fixture' }, 'synthetic fixture')
}

function Inline({ error, id }) {
  const { h } = client()
  if (!error) return null
  return h('p', { id, role: 'alert', className: 'm-0 break-words rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-3 py-2 text-sm text-rose-700 dark:text-rose-300', 'data-hm-refusal': '' }, error)
}

function Field({ label, htmlFor, hint, error, errorId, children }) {
  const { h } = client()
  return h('div', { className: 'flex min-w-0 flex-col gap-1' },
    h('label', { htmlFor, className: LABEL }, label),
    children,
    hint ? h('p', { className: `m-0 ${MUTED}` }, hint) : null,
    h(Inline, { error, id: errorId }))
}

function Facts({ rows }) {
  const { h } = client()
  return h('dl', { className: 'm-0 grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]' },
    rows.filter(Boolean).flatMap(([label, value, key]) => [
      h('dt', { key: `${key ?? label}-t`, className: LABEL }, label),
      h('dd', { key: `${key ?? label}-d`, className: 'm-0 min-w-0 break-words text-sm text-slate-800 dark:text-slate-200' }, value),
    ]))
}

function OpenCard({ card, onOpenCard, extra = null }) {
  const { h } = client()
  if (typeof onOpenCard !== 'function') return h('span', { className: 'break-words text-sm text-slate-800 dark:text-slate-200' }, card.label, extra)
  return h('button', { type: 'button', className: LINK, 'data-hm-open-card': card.id, onClick: () => onOpenCard(card.id) }, card.label, extra)
}

function Section({ id, model, taskId, children }) {
  const { h } = client()
  const meta = model.sections.find(entry => entry.id === id)
  const key = `hm-detail:${taskId}:${id}`
  const headingId = `hm-detail-${taskId}-${id}`
  return h('details', {
    'data-hm-detail-section': id, open: getOpen(key, meta.defaultOpen), role: 'group', 'aria-labelledby': headingId, className: PANEL,
    onToggle: event => setOpen(key, event.currentTarget.open),
  },
  h('summary', { className: SUMMARY, 'data-hm-detail-summary': id },
    h('h3', { id: headingId, className: HEADING }, meta.title),
    h('span', { className: MUTED, 'data-hm-section-summary': id }, meta.summary)),
  h('div', { className: BODY }, children))
}

function EvidenceRow({ row }) {
  const { h } = client()
  return h('li', { className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2', 'data-hm-evidence': row.id, 'data-state': row.state },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h('span', { className: row.state === 'recorded' ? CHIP : CHIP_TONE.waiting, 'data-hm-evidence-state': '' }, STATE_TEXT[row.state] ?? row.state),
      h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, row.text),
      row.fixture === true ? h(Fixture) : null),
    row.id === 'head' && row.sha !== '' ? h('div', { className: 'min-w-0' }, h(CopyId, { value: row.sha, head: 40, label: 'head commit SHA' })) : null,
    row.id !== 'head' && row.sha ? h('div', { className: `min-w-0 ${MUTED}` }, 'Bound to ', h(CopyId, { value: row.sha, head: 40, label: 'commit SHA' })) : null,
    row.hash ? h('div', { className: `min-w-0 ${MUTED}` }, 'Bound to ', h(CopyId, { value: row.hash.replace(/^sha256:/, ''), hash: true, label: 'QA verdict hash' })) : null,
    row.detail ? h('p', { className: `m-0 break-words ${MUTED}` }, row.detail) : null)
}

/* ── the component ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * @param {{ task: object, tasks: object[], state?: object, onPatch?: (patch: object) => Promise<unknown>, onOpenCard?: (id: string) => void,
 *           navigate?: (path: string) => void, route?: object, itemTypes?: object[], domains?: object[], readOnly?: boolean,
 *           onAction?: (action: { id: string, task: object }) => void }} props
 *   onAction is optional: without it every action is shown disabled with the reason "no action handler is attached".
 */
export function CardDetail({ task, tasks, state = {}, onPatch, onOpenCard, navigate, route, itemTypes, domains, readOnly = false, onAction }) {
  const { h, React } = client()
  const all = Array.isArray(tasks) ? tasks : []
  const merged = { ...state, itemTypes: itemTypes ?? state?.itemTypes, config: { ...(state?.config ?? {}), domains: domains ?? state?.config?.domains } }
  const fixture = workItemFixture(task.id)
  const writable = readOnly !== true && typeof onPatch === 'function'
  const model = cardDetailModel(task, all, merged, fixture, { readOnly: readOnly === true || typeof onPatch !== 'function', route })
  const editable = model.cancelled === null && writable
  const editReason = model.cancelled !== null ? model.cancelled.disabledReason : (readOnly === true ? 'Read-only view: you cannot edit this card.' : (typeof onPatch !== 'function' ? 'No save handler is attached to this screen, so nothing can be edited here.' : ''))

  /* The documents linked to this card: the SAME canonical library every other surface reads (doc-links.js). The detail opens INLINE (this component often sits inside the card drawer, itself a dialog). */
  const library = useDocLibrary(state?.requirements === undefined ? undefined : state)
  const docViewer = useDocViewer({ library, route, navigate, onOpenWorkItem: onOpenCard, mode: 'inline' })
  const [errors, setErrors] = React.useState({})
  const [busy, setBusy] = React.useState('')
  const [title, setTitle] = React.useState(text(task.title))
  const [owner, setOwner] = React.useState(text(task.owner))
  const [brief, setBrief] = React.useState(model.brief.draft)
  const [dep, setDep] = React.useState('')
  const [linkKind, setLinkKind] = React.useState('relates_to')
  const [linkTarget, setLinkTarget] = React.useState('')
  React.useEffect(() => { setTitle(text(task.title)); setOwner(text(task.owner)) }, [task.id, task.title, task.owner])
  React.useEffect(() => { setBrief(model.brief.draft) }, [task.id, JSON.stringify(model.brief.draft)])

  const run = async (key, patch) => {
    if (!editable) return false
    setBusy(key)
    setErrors(previous => ({ ...previous, [key]: '' }))
    try { await onPatch(patch); return true } catch (cause) { setErrors(previous => ({ ...previous, [key]: message(cause) })); return false } finally { setBusy('') }
  }
  const idOf = name => `hm-detail-${task.id}-${name}`
  const scopeOfRoute = { workspaceId: route?.workspaceId, locationId: route?.locationId }
  const reqRef = requirementRefOf(state?.requirements, task, scopeOfRoute)
  const caseCounts = caseCountsOf(task)
  const summary = model.summary
  const rel = model.relations
  const ev = model.evidence
  const disabledAttr = editable ? {} : { disabled: true }

  const doAction = action => {
    if (action.id === 'open_needs_you') {
      const first = ev.needsYou[0]
      if (first !== undefined && typeof navigate === 'function') navigate(first.path ?? inboxPath(route, first.inboxItem))
      return
    }
    if (typeof onAction === 'function') onAction({ id: action.id, task })
  }
  const actionReady = action => action.enabled && (action.id === 'open_needs_you' ? typeof navigate === 'function' : typeof onAction === 'function')
  const actionReason = action => (action.enabled ? (actionReady(action) ? '' : 'No action handler is attached to this screen.') : action.reason)

  /* ── header ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const header = model.header
  const headerEl = h('header', { className: `${PANEL} flex flex-col gap-2 px-4 py-3`, 'data-hm-detail-header': task.id },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      // the card number and the canonical id are often the same string (task-14): show it once, still copyable in full
      header.code !== header.id ? h('span', { className: 'text-xs font-semibold text-slate-600 dark:text-slate-300', 'data-hm-detail-code': '' }, header.code) : null,
      h(CopyId, { value: header.id, head: 40, label: 'card id' })),
    h('h2', { id: idOf('title'), className: 'm-0 break-words text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100' }, header.title),
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-hm-detail-chips': '' },
      h('span', { className: CHIP, 'data-hm-kind': header.kind.canonical }, header.kindText),
      h('span', { className: CHIP, 'data-hm-board-column': header.column.id }, `Board: ${header.column.label}`),
      h('span', { className: MUTED }, header.state.label),
      header.markers.map(marker => h('span', { key: marker.id, className: CHIP_TONE[marker.tone] ?? CHIP, 'data-hm-marker': marker.id }, marker.label, marker.fixture === true ? ' (synthetic fixture)' : ''))),
    h('p', { className: `m-0 break-words rounded-lg border px-3 py-2 text-sm font-medium ${LINE_TONE[header.line.tone] ?? LINE_TONE.next}`, role: 'status', 'data-hm-blocker-line': header.line.tone }, header.line.text),
    model.cancelled === null ? null : h('div', { role: 'note', className: 'flex flex-col gap-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-3 py-2 text-sm text-rose-700 dark:text-rose-300', 'data-hm-cancelled-banner': '' },
      h('strong', { className: 'text-sm font-semibold' }, model.cancelled.title),
      h('span', null, `Cancelled by ${model.cancelled.by} on ${model.cancelled.at}.`),
      h('span', null, `Reason: ${model.cancelled.reason}`),
      h('span', null, model.cancelled.kept)))

  /* ── Summary ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const parentSelect = summary.parents
  const parentValue = text(task.parent)
  const editBlock = h('div', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-edit': '' },
    h('h4', { className: SUB }, 'Edit'),
    editReason === '' ? null : h('p', { className: `m-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-slate-300`, 'data-hm-edit-disabled': '' }, editReason),
    h('div', { className: 'grid min-w-0 gap-3 sm:grid-cols-2' },
      h(Field, { label: 'Title', htmlFor: idOf('title-input'), error: errors.title, errorId: idOf('title-error') },
        h('div', { className: 'flex min-w-0 gap-2' },
          h('input', { id: idOf('title-input'), type: 'text', className: INPUT, value: title, 'aria-describedby': errors.title ? idOf('title-error') : undefined, onChange: event => setTitle(event.target.value), ...disabledAttr }),
          h('button', { type: 'button', className: BUTTON, 'data-hm-save': 'title', disabled: !editable || busy === 'title' || title.trim() === '' || title.trim() === text(task.title), onClick: () => void run('title', { title: title.trim() }) }, 'Save'))),
      h(Field, { label: 'Owner', htmlFor: idOf('owner-input'), error: errors.owner, errorId: idOf('owner-error') },
        h('div', { className: 'flex min-w-0 gap-2' },
          h('input', { id: idOf('owner-input'), type: 'text', className: INPUT, value: owner, placeholder: 'Person or agent accountable', onChange: event => setOwner(event.target.value), ...disabledAttr }),
          h('button', { type: 'button', className: BUTTON, 'data-hm-save': 'owner', disabled: !editable || busy === 'owner' || owner.trim() === text(task.owner), onClick: () => void run('owner', { owner: owner.trim() }) }, 'Save'))),
      h(Field, { label: 'Priority', htmlFor: idOf('priority'), error: errors.priority, errorId: idOf('priority-error') },
        h('select', { id: idOf('priority'), className: INPUT, 'data-field': 'priority', value: summary.priority, onChange: event => void run('priority', { priority: event.target.value }), ...disabledAttr },
          summary.priorities.map(option => h('option', { key: option.id, value: option.id }, option.label)))),
      h(Field, { label: 'Kind', htmlFor: idOf('type'), hint: summary.typeEditable ? null : (summary.typeReason || null), error: errors.type, errorId: idOf('type-error') },
        h('select', { id: idOf('type'), className: INPUT, 'data-field': 'type', value: text(task.type), onChange: event => void run('type', { type: event.target.value }), ...(summary.typeEditable ? disabledAttr : { disabled: true }) },
          summary.kind.legacy ? h('option', { value: text(task.type) }, summary.kind.label) : null,
          summary.typeChoices.filter(choice => !(summary.kind.legacy && choice.id === text(task.type))).map(choice => h('option', { key: choice.id, value: choice.id, disabled: choice.disabled }, choice.disabled ? `${choice.label} (${choice.reason})` : choice.label)))),
      h(Field, { label: 'Parent card', htmlFor: idOf('parent'), hint: parentSelect.currentWarning || parentSelect.hint, error: errors.parent, errorId: idOf('parent-error') },
        h('select', { id: idOf('parent'), className: INPUT, 'data-field': 'parent', 'data-parent-required': parentSelect.required ? '1' : undefined, value: parentValue, onChange: event => void run('parent', { parent: event.target.value }), ...(parentSelect.topLevel ? { disabled: true } : disabledAttr) },
          h('option', { value: '', disabled: parentSelect.required }, parentSelect.placeholder),
          parentSelect.current !== null && !parentSelect.currentValid ? h('option', { key: parentSelect.current.id, value: parentSelect.current.id }, `${parentSelect.current.label} (not allowed for this kind)`) : null,
          parentSelect.candidates.map(candidate => h('option', { key: candidate.id, value: candidate.id }, `${candidate.label} · ${candidate.kind}${candidate.cancelled ? ' · cancelled' : ''}`)))),
      h(Field, { label: 'Domain', htmlFor: idOf('domain'), hint: summary.domain.legacy ? `"${summary.domain.label}" is not in Settings → Domains (legacy). Pick a registered domain to replace it.` : 'Shows the renamable label; the stable key is saved.', error: errors.domain, errorId: idOf('domain-error') },
        h('select', { id: idOf('domain'), className: INPUT, 'data-field': 'domain', value: summary.domain.value, onChange: event => void run('domain', { domain: event.target.value }), ...disabledAttr },
          h('option', { value: '' }, 'No domain'),
          summary.domain.options.map(option => h('option', { key: option.value, value: option.value }, option.label))))))

  const blockerDigest = rel.dependencies.rows.length === 0
    ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No blocking dependencies are recorded for this card.')
    : h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, rel.dependencies.rows.map(row => h('li', { key: row.id, className: 'break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-digest-blocker': row.id }, `${row.label} · ${row.columnLabel} · `, h('strong', null, row.open ? 'Open' : 'Done'), row.reason === 'cancelled' ? ` (cancelled: ${CANCELLED_BLOCKER_REASON})` : '')))
  const digest = h('div', { className: 'flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3', 'data-hm-before-actions': '' },
    h('h4', { className: SUB }, 'Before you act'),
    h('div', { className: 'flex flex-col gap-1', 'data-hm-digest': 'blockers' }, h('span', { className: LABEL }, 'Blockers'),
      isBlockedLine(task) ? h('p', { className: 'm-0 break-words text-sm text-slate-800 dark:text-slate-200' }, `Blocked flag: ${text(task.blocked?.reason) || text(task.blockedReason) || NOT_RECORDED}`) : null, blockerDigest),
    h('div', { className: 'flex flex-col gap-1', 'data-hm-digest': 'relations' }, h('span', { className: LABEL }, 'Relations'),
      h('p', { className: 'm-0 text-sm text-slate-800 dark:text-slate-200' }, model.sections.find(entry => entry.id === 'relations').summary)),
    h('div', { className: 'flex flex-col gap-1', 'data-hm-digest': 'evidence' }, h('span', { className: LABEL }, 'Evidence'),
      h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, ev.rows.map(row => h('li', { key: row.id, className: 'break-words text-sm text-slate-800 dark:text-slate-200' }, `${row.label}: `, h('strong', null, STATE_TEXT[row.state] ?? row.state)))),
      h('p', { className: `m-0 ${MUTED}` }, DONE_DISCLAIMER)))

  const actionsEl = h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-actions': '' },
    h('h4', { className: SUB, id: idOf('actions') }, 'Actions'),
    h('p', { className: `m-0 ${MUTED}` }, 'Each action stays disabled, with its reason, until the blockers and evidence above allow it.'),
    h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'aria-labelledby': idOf('actions') },
      model.actions.map(action => {
        const ready = actionReady(action)
        const reason = actionReason(action)
        const reasonId = idOf(`action-${action.id}-reason`)
        return h('li', { key: action.id, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2', 'data-hm-action': action.id, 'data-enabled': ready ? 'true' : 'false' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
            h('button', { type: 'button', className: ready ? BUTTON : BUTTON_OFF, 'aria-disabled': ready ? undefined : 'true', 'aria-describedby': ready ? undefined : reasonId, onClick: () => { if (ready) doAction(action) } }, action.label)),
          h('p', { className: `m-0 ${MUTED}` }, action.consequence),
          ready ? null : h('p', { id: reasonId, className: 'm-0 break-words text-xs font-medium text-amber-900 dark:text-amber-200', 'data-hm-disabled-reason': action.id }, `Disabled: ${reason}`))
      })))

  const summarySection = h(Section, { id: 'summary', model, taskId: task.id },
    h(Facts, { rows: [
      ['Title', summary.title, 'title'],
      ['Kind', h('span', null, summary.kind.label, summary.kind.legacy ? h('span', { className: MUTED }, ` · stored as the legacy type "${text(task.type)}"`) : null), 'kind'],
      ['Project', summary.project, 'project'],
      ['Parent', summary.parent === null ? 'No parent card' : h(OpenCard, { card: summary.parent, onOpenCard }), 'parent'],
      ['Priority', summary.priority, 'priority'],
      ['Owner', summary.owner === '' ? NOT_RECORDED : summary.owner, 'owner'],
      ['Release', summary.release, 'release'],
      ['Board column', `${header.column.label} (${header.state.label})`, 'column'],
    ] }),
    summary.doneNote === '' ? null : h('p', { className: `m-0 ${MUTED}`, 'data-hm-done-note': '' }, summary.doneNote),
    editBlock, digest, actionsEl)

  /* ── Brief ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const b = model.brief
  const briefEditableNow = b.editable && editable
  const briefSection = h(Section, { id: 'brief', model, taskId: task.id },
    briefEditableNow
      ? h('div', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-brief-edit': '' },
        h(Field, { label: 'Card goal', htmlFor: idOf('goal') }, h('textarea', { id: idOf('goal'), rows: 3, className: INPUT, value: brief.card_goal, onChange: event => setBrief({ ...brief, card_goal: event.target.value }) })),
        h(Field, { label: 'Acceptance criteria (one per line)', htmlFor: idOf('criteria') }, h('textarea', { id: idOf('criteria'), rows: 4, className: INPUT, value: brief.acceptance, onChange: event => setBrief({ ...brief, acceptance: event.target.value }) })),
        h('div', { className: 'grid min-w-0 gap-3 sm:grid-cols-3' },
          [['always', 'Always'], ['ask', 'Ask first'], ['never', 'Never']].map(([key, label]) => h(Field, { key, label, htmlFor: idOf(key) },
            h('textarea', { id: idOf(key), rows: 3, className: INPUT, value: brief[key], onChange: event => setBrief({ ...brief, [key]: event.target.value }) })))),
        h(Inline, { error: errors.brief, id: idOf('brief-error') }),
        h('div', null, h('button', { type: 'button', className: BUTTON, 'data-hm-save': 'brief', disabled: busy === 'brief', onClick: () => void run('brief', briefPatch(brief)) }, 'Save brief')))
      : h('div', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-brief-read': '' },
        b.reason === '' ? null : h('p', { className: 'm-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-slate-300', 'data-hm-brief-locked': '' }, b.reason),
        h(Facts, { rows: [['Card goal', b.goal === '' ? NOT_RECORDED : b.goal, 'goal']] }),
        h('div', { className: 'flex flex-col gap-1' }, h('span', { className: LABEL }, 'Acceptance criteria'),
          b.criteria.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, `Acceptance criteria: ${NOT_RECORDED}`)
            : h('ol', { className: 'm-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-slate-800 dark:text-slate-200', 'data-hm-criteria': '' }, b.criteria.map(item => h('li', { key: item.id, className: 'break-words' }, item.text)))),
        h('div', { className: 'grid min-w-0 gap-3 sm:grid-cols-3', 'data-hm-boundaries': '' },
          [['Always', b.boundaries.always], ['Ask first', b.boundaries.ask], ['Never', b.boundaries.never]].map(([label, value]) => h('div', { key: label, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2' },
            h('span', { className: LABEL }, label), h('span', { className: 'break-words text-sm text-slate-800 dark:text-slate-200' }, value === '' ? NOT_RECORDED : value))))),
    h('div', { className: 'flex min-w-0 flex-col gap-2' }, h('h4', { className: SUB }, 'Deliverables'),
      b.deliverables.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, `Deliverables: ${NOT_RECORDED}`) : h('ul', { className: 'm-0 flex list-disc flex-col gap-1 pl-5 text-sm text-slate-800 dark:text-slate-200' }, b.deliverables.map((item, index) => h('li', { key: index, className: 'break-words' }, item))),
      h('p', { className: `m-0 ${MUTED}` }, b.deliverablesNote)),
    b.expectedArtifacts.length === 0 ? null : h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-expected-artifacts': '' },
      h('div', { className: 'flex flex-wrap items-center gap-2' }, h('h4', { className: SUB }, 'Expected artifacts'), h(Fixture)),
      h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, b.expectedArtifacts.map(item => h('li', { key: item.name, className: 'break-words text-sm text-slate-800 dark:text-slate-200' }, `${item.name} · ${item.schema} · ${item.state}`)))))

  /* ── Relations ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const depOptions = rel.dependencies.options
  const targetOptions = rel.links.targets
  const linkCheck = linkAddCheck(task, all, { kind: linkKind, target: linkTarget })
  const removeButton = (label, onClick, key) => h('button', { type: 'button', className: BUTTON, 'aria-label': label, 'data-hm-remove': key, disabled: !editable || busy !== '', onClick }, 'Remove')
  const relationsSection = h(Section, { id: 'relations', model, taskId: task.id },
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'hierarchy' },
      h('h4', { className: SUB }, 'Parent and children'),
      h('p', { className: `m-0 ${MUTED}` }, `${rel.levelText} · ${rel.rootLabel}`),
      rel.parentTrail.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, summary.kind.canonical === 'process' || summary.kind.canonical === 'campaign' ? `This is a root (${summary.kind.canonical}): it has no parent.` : 'No parent card: this card sits directly under its root.')
        : h('ol', { className: 'm-0 flex list-none flex-col gap-0 p-0', 'data-hm-trail': '' }, rel.parentTrail.slice().reverse().map(entry => h('li', { key: entry.id, className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: MUTED }, `Level ${entry.level} · ${entry.kind}`), h(OpenCard, { card: entry, onOpenCard })))),
      h('div', { className: 'flex flex-col gap-1' }, h('span', { className: LABEL }, `Child cards (${rel.children.length})`),
        rel.children.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No child cards.') : h('ul', { className: 'm-0 flex list-none flex-col gap-0 p-0' }, rel.children.map(child => h('li', { key: child.id, className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(OpenCard, { card: child, onOpenCard }), h('span', { className: MUTED }, `${child.kind} · ${child.columnLabel}${child.cancelled ? ' · cancelled, not Done' : ''}`)))))),

    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'dependencies' },
      h('h4', { className: SUB }, 'Dependencies (blocking)'),
      h('p', { className: `m-0 ${MUTED}` }, rel.dependencies.statement),
      rel.dependencies.rows.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No blocking dependencies.') : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'data-hm-dependency-list': '' },
        rel.dependencies.rows.map(row => h('li', { key: row.id, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2', 'data-dependency': row.id, 'data-open': row.open ? '1' : '0' },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
            row.reason === 'missing' ? h('span', { className: 'text-sm text-slate-800 dark:text-slate-200' }, row.label) : h(OpenCard, { card: row, onOpenCard }),
            h('span', { className: row.open ? CHIP_TONE.waiting : CHIP }, row.open ? 'Open' : 'Done'),
            h('span', { className: MUTED }, `Board: ${row.columnLabel}`),
            removeButton(`Remove blocking dependency ${row.code || row.id}`, () => void run('dependsOn', dependsOnPatch(task.dependsOn.filter(id => id !== row.id))), row.id)),
          h('p', { className: `m-0 break-words ${MUTED}` }, row.explanation)))),
      h(Field, { label: 'Add a blocking card', htmlFor: idOf('dep-add'), hint: depOptions.note, error: errors.dependsOn, errorId: idOf('dependsOn-error') },
        h('div', { className: 'flex min-w-0 gap-2' },
          h('select', { id: idOf('dep-add'), className: INPUT, 'data-field': 'depends-on-add', value: dep, onChange: event => setDep(event.target.value), ...(depOptions.full ? { disabled: true } : disabledAttr) },
            h('option', { value: '' }, depOptions.options.length === 0 ? 'No other card can block this one' : 'Choose a blocking card…'),
            depOptions.options.map(option => h('option', { key: option.id, value: option.id }, `${option.label} · ${option.columnLabel}`))),
          h('button', { type: 'button', className: BUTTON, 'data-hm-add': 'dependency', disabled: !editable || dep === '' || busy === 'dependsOn', onClick: () => void run('dependsOn', dependsOnPatch([...(task.dependsOn ?? []), dep])).then(ok => { if (ok) setDep('') }) }, 'Add blocker'))),
      rel.dependencies.blocks.length === 0 ? null : h('div', { className: 'flex flex-col gap-1', 'data-hm-blocks': '' }, h('span', { className: LABEL }, `This card blocks (${rel.dependencies.blocks.length})`),
        h('ul', { className: 'm-0 flex list-none flex-col gap-0 p-0' }, rel.dependencies.blocks.map(entry => h('li', { key: entry.id, className: 'flex min-w-0 flex-wrap items-center gap-2' }, h(OpenCard, { card: entry, onOpenCard }), h('span', { className: MUTED }, `Board: ${entry.columnLabel}`)))))),

    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'links' },
      h('h4', { className: SUB }, 'Links (non-blocking)'),
      h('p', { className: 'm-0 text-sm font-medium text-slate-800 dark:text-slate-200', 'data-hm-links-never-block': '' }, LINKS_NEVER_BLOCK),
      h('dl', { className: 'm-0 grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]', 'data-hm-link-kinds': '' },
        rel.links.kinds.flatMap(kind => [h('dt', { key: `${kind.id}-t`, className: LABEL, 'data-hm-link-kind': kind.id }, kind.label), h('dd', { key: `${kind.id}-d`, className: `m-0 ${MUTED}` }, kind.hint)])),
      rel.links.outgoing.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No links from this card.') : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'data-hm-link-list': '' },
        rel.links.outgoing.map((link, index) => h('li', { key: `${link.kind}:${link.target}`, className: 'flex min-w-0 flex-col gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2', 'data-link': link.kind },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
            h('span', { className: CHIP }, link.label),
            h(OpenCard, { card: { id: link.target, label: link.targetLabel }, onOpenCard }),
            removeButton(`Remove link ${link.label} ${link.target}`, () => void run('links', linksPatch(task.links.filter((_, at) => at !== index))), `${link.kind}:${link.target}`)),
          h('p', { className: `m-0 ${MUTED}` }, link.hint)))),
      h(Field, { label: 'Add a link', htmlFor: idOf('link-kind'), error: errors.links, errorId: idOf('links-error') },
        h('div', { className: 'flex min-w-0 flex-col gap-2 sm:flex-row' },
          h('select', { id: idOf('link-kind'), className: INPUT, 'aria-label': 'Link type', 'data-field': 'link-kind', value: linkKind, onChange: event => setLinkKind(event.target.value), ...disabledAttr },
            rel.links.kinds.map(kind => h('option', { key: kind.id, value: kind.id }, kind.label))),
          h('select', { id: idOf('link-target'), className: INPUT, 'aria-label': 'Linked card', 'data-field': 'link-target', value: linkTarget, onChange: event => setLinkTarget(event.target.value), ...disabledAttr },
            h('option', { value: '' }, 'Choose a card…'), targetOptions.map(option => h('option', { key: option.id, value: option.id }, option.label))),
          h('button', { type: 'button', className: BUTTON, 'data-hm-add': 'link', disabled: !editable || !linkCheck.ok || busy === 'links', onClick: () => void run('links', linksPatch([...(task.links ?? []), { kind: linkKind, target: linkTarget }])).then(ok => { if (ok) setLinkTarget('') }) }, 'Add link'))),
      editable && !linkCheck.ok && linkTarget !== '' ? h('p', { className: `m-0 ${MUTED}` }, linkCheck.reason) : null,
      rel.links.incoming.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No other card links to this one.') : h('div', { className: 'flex flex-col gap-1', 'data-hm-incoming': String(rel.links.incoming.length) },
        h('span', { className: LABEL }, 'Linked from other cards'),
        h('ul', { className: 'm-0 flex list-none flex-col gap-0 p-0' }, rel.links.incoming.map((entry, index) => h('li', { key: `${entry.from.id}:${entry.kind}:${index}`, className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: CHIP }, entry.label), h(OpenCard, { card: entry.from, onOpenCard })))))),

    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'related' },
      h('h4', { className: SUB }, 'Related links'),
      h('p', { className: `m-0 ${MUTED}` }, rel.relatedNote),
      rel.related.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, `Related links: ${NOT_RECORDED}`) : h('ul', { className: 'm-0 flex list-disc flex-col gap-1 pl-5 text-sm text-slate-800 dark:text-slate-200', 'data-hm-related': '' },
        rel.related.map((entry, index) => h('li', { key: index, className: 'break-words' }, `${entry.label}: ${entry.targetLabel}`)))),

    /* The legacy Requirement this card references: an explicit compatibility reference with its feature point and acceptance criteria, never a card type and never dropped. */
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'requirement', 'data-hm-requirement-ref': reqRef === null ? '' : reqRef.id },
      h('h4', { className: SUB }, 'Legacy requirement (compatibility reference)'),
      reqRef === null ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'This card references no legacy requirement.')
        : h('div', { className: 'flex min-w-0 flex-col gap-1' },
          h('p', { className: 'm-0 break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-requirement-label': '' }, reqRef.label),
          reqRef.pointId === '' ? null : h('p', { className: `m-0 ${MUTED}` }, `Feature point ${reqRef.pointId}${reqRef.pointTitle === '' ? '' : `: ${reqRef.pointTitle}`}`),
          reqRef.criteria.length === 0 ? null : h('ul', { className: 'm-0 flex list-disc flex-col gap-0 pl-5 text-sm text-slate-800 dark:text-slate-200', 'data-hm-requirement-criteria': '' }, reqRef.criteria.map((item, index) => h('li', { key: index, className: 'break-words' }, item))),
          typeof navigate === 'function' && reqRef.known ? h('div', null, h('button', { type: 'button', className: BUTTON, 'data-hm-open-requirement': reqRef.id, onClick: () => navigate(reqRef.path) }, 'Open in Requirements')) : null),
      h('p', { className: `m-0 ${MUTED}` }, 'A Requirement is not a card type: this reference keeps the old id so nothing is lost. The request, plan and Brief of the work are this card and its parents.')),

    h(DocCardLinks, { library, cardId: task.id, viewer: docViewer }),
    docViewer.element,

    h('div', { className: 'flex min-w-0 flex-col gap-1', 'data-hm-relations': 'review-owner' },
      h('h4', { className: SUB }, 'Review Owner'),
      h('p', { className: 'm-0 text-sm text-slate-800 dark:text-slate-200', 'data-hm-review-owner': '' }, rel.reviewOwner.value === '' ? `Review Owner: ${NOT_RECORDED}` : `Review Owner: ${rel.reviewOwner.value}`),
      h('p', { className: `m-0 ${MUTED}` }, `${READ_ONLY_REASON}. ${rel.reviewOwner.reason}`)))

  /* ── Context ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const c = model.context
  const contextSection = h(Section, { id: 'context', model, taskId: task.id },
    h(Facts, { rows: [
      ['Domain', c.domain.label === '' ? 'No domain' : `${c.domain.label}${c.domain.legacy ? ' (legacy)' : ''}`, 'domain'],
      ['Domain key', c.domain.key === '' ? NOT_RECORDED : h('code', { className: 'font-mono text-xs' }, c.domain.key), 'domain-key'],
      ['Context index ref', c.contextRef === '' ? NOT_RECORDED : h('code', { className: 'break-all font-mono text-xs' }, c.contextRef), 'ref'],
      ['Context tags', c.tags.length === 0 ? NOT_RECORDED : c.tags.join(', '), 'tags'],
      ['Surface', c.surface.text, 'surface'],
      ['Routing', c.surface.routing, 'routing'],
      ['Expected context budget', c.budget, 'budget'],
      ['Epic', c.refs.epic === '' ? NOT_RECORDED : `${c.refs.epicLabel === '' ? c.refs.epic : c.refs.epicLabel}`, 'epic'],
      ['Initiative', c.refs.initiative === '' ? NOT_RECORDED : c.refs.initiative, 'initiative'],
      ['Wave', c.refs.wave === '' ? NOT_RECORDED : c.refs.wave, 'wave'],
    ] }))

  /* ── Execution ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const x = model.execution
  const executionSection = h(Section, { id: 'execution', model, taskId: task.id },
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-execution': 'assignment' },
      h('div', { className: 'flex flex-wrap items-center gap-2' }, h('h4', { className: SUB }, 'Assignment'), x.assignment.fixture ? h(Fixture) : null),
      h('p', { className: 'm-0 break-words text-sm text-slate-800 dark:text-slate-200' }, x.assignment.text),
      x.assignment.candidates.length === 0 ? (x.assignment.mode === 'pool' ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'Pool candidates: none recorded.') : null)
        : h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0', 'data-hm-candidates': '' }, x.assignment.candidates.map(candidate => h('li', { key: candidate.id, className: 'break-words text-sm text-slate-800 dark:text-slate-200', 'data-candidate': candidate.id }, h('strong', null, candidate.id), ` · ${candidate.state} · ${candidate.detail}`))),
      x.waiting === '' ? null : h('p', { className: `m-0 ${MUTED}` }, x.waiting),
      x.flag === '' ? null : h('p', { className: `m-0 ${MUTED}` }, x.flag)),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-execution': 'claim' },
      h('div', { className: 'flex flex-wrap items-center gap-2' }, h('h4', { className: SUB }, 'Active claim / run'), x.claim.fixture ? h(Fixture) : null),
      x.claim.runId === '' ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, `Run id: ${NOT_RECORDED}`) : h('div', { className: 'min-w-0' }, h(CopyId, { value: x.claim.runId, head: 40, label: 'run id' })),
      x.claim.note === '' ? null : h('p', { className: `m-0 break-words ${MUTED}`, 'data-hm-duplicate-note': '' }, x.claim.note),
      x.returnHandoff === null ? null : h('p', { className: `m-0 break-words ${MUTED}` }, `Return handoff: ${x.returnHandoff.target} (thread ${x.returnHandoff.thread}). ${x.returnHandoff.note} `, h(Fixture))),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-execution': 'lane' },
      h('h4', { className: SUB }, 'Execution lane'),
      h('p', { className: 'm-0 text-sm text-slate-800 dark:text-slate-200' }, `Lane: ${x.lane}`),
      h('p', { className: 'm-0 text-sm font-medium text-slate-800 dark:text-slate-200', 'data-hm-lane-sentence': '' }, `${x.laneSentence}.`),
      h('p', { className: `m-0 text-sm ${x.securityReview.mandatory ? 'font-semibold text-amber-900 dark:text-amber-200' : 'text-slate-800 dark:text-slate-200'}`, 'data-hm-security-required': x.securityReview.mandatory ? 'mandatory' : 'no' }, x.securityReview.line),
      x.securityReview.reasons.length === 0 ? null : h('p', { className: `m-0 ${MUTED}` }, `Why: ${x.securityReview.reasons.join('; ')}.`)),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-execution': 'run' },
      h('h4', { className: SUB }, 'Job and run (control plane, read-only)'),
      h(Facts, { rows: [
        ['Current job', x.job, 'job'],
        ['Run state', x.runState, 'run-state'],
        ['Retry budget', `${x.retryBudgetLeft} of ${x.retryCap} left (${x.retryCount} used)`, 'retry'],
        ['Failure reasons', x.failureReasons.length === 0 ? NOT_RECORDED : x.failureReasons.join(' | '), 'failures'],
      ] }),
      h('p', { className: `m-0 ${MUTED}` }, `${READ_ONLY_REASON}.`)))

  /* ── Evidence ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const evidenceSection = h(Section, { id: 'evidence', model, taskId: task.id },
    h('p', { className: 'm-0 text-sm font-semibold text-slate-900 dark:text-slate-100', 'data-hm-done-disclaimer': '' }, ev.disclaimer),
    h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0', 'data-hm-evidence-list': '' }, ev.rows.map(row => h(EvidenceRow, { key: row.id, row }))),
    h('p', { className: `m-0 ${MUTED}` }, `${ev.retryNote} ${READ_ONLY_REASON}.`),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-test-cases': String(caseCounts.total) },
      h('h4', { className: SUB }, 'Test cases'),
      h('p', { className: 'm-0 break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-test-case-counts': '' }, caseCounts.text),
      caseCounts.total > 0 && typeof navigate === 'function' ? h('div', null, h('button', { type: 'button', className: BUTTON, 'data-hm-open-cases': task.id, 'aria-label': `Open the test cases of ${task.id} in the Test Cases library`, onClick: () => navigate(casesPath(scopeOfRoute, task.id)) }, 'Open its test cases')) : null),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-needs-you': '' },
      h('div', { className: 'flex flex-wrap items-center gap-2' }, h('h4', { className: SUB }, 'Needs You'), ev.needsYou.length > 0 ? h(Fixture) : null),
      ev.needsYou.length === 0 ? h('p', { className: 'm-0 text-sm text-slate-700 dark:text-slate-300' }, 'No Needs You item is recorded for this card.')
        : h('ul', { className: 'm-0 flex list-none flex-col gap-1 p-0' }, ev.needsYou.map(item => h('li', { key: item.id, className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-needs-you': item.id },
          h('span', { className: 'min-w-0 break-words text-sm text-slate-800 dark:text-slate-200' }, `${item.id}: ${item.title}`),
          h('a', { href: item.href, className: LINK, 'data-hm-inbox-link': item.inboxItem, onClick: event => { if (typeof navigate === 'function') { event.preventDefault(); navigate(item.path) } } }, 'Open in Command'))))),
    h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-changed-paths': '' },
      h('h4', { className: SUB }, 'Changed paths vs the write set'),
      h('p', { className: 'm-0 break-words text-sm text-slate-800 dark:text-slate-200' }, ev.changedText),
      h('p', { className: `m-0 ${MUTED}` }, ev.writeSetText),
      ev.writeSet.length === 0 ? null : h('ul', { className: 'm-0 flex list-disc flex-col gap-0 pl-5 font-mono text-xs text-slate-700 dark:text-slate-300' }, ev.writeSet.map(pattern => h('li', { key: pattern, className: 'break-all' }, pattern))),
      ev.violations.length === 0 ? null : h('div', { role: 'alert', className: 'rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-3 py-2 text-sm text-rose-700 dark:text-rose-300' }, `Outside the write set: ${ev.violations.join(', ')}`)))

  /* ── Advanced ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
  const advancedSection = h(Section, { id: 'advanced', model, taskId: task.id },
    h('p', { className: `m-0 ${MUTED}`, 'data-hm-readonly-reason': '' }, `${READ_ONLY_REASON}. These values are shown so they can be copied and audited, not changed.`),
    h('dl', { className: 'm-0 grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]', 'data-hm-advanced': '' },
      model.advanced.flatMap(row => [
        h('dt', { key: `${row.id}-t`, className: LABEL }, row.label),
        h('dd', { key: `${row.id}-d`, className: 'm-0 min-w-0 break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-advanced-row': row.id }, row.copy ? h(CopyId, { value: row.value, head: 40, label: row.label }) : row.value),
      ])))

  return h('article', { className: ROOT, 'data-hm-card-detail': task.id, 'data-hm-cancelled': model.cancelled === null ? undefined : 'true', 'aria-labelledby': idOf('title') },
    headerEl, summarySection, briefSection, relationsSection, contextSection, executionSection, evidenceSection, advancedSection)
}

function isBlockedLine(task) { return task?.blocked !== null && task?.blocked !== undefined && task?.blocked !== false }
export { boardColumnLabel }
