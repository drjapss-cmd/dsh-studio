/* Progressive disclosure: collapsible rows built on native <details>/<summary>.
 *
 * Why native: Enter / Space toggling, focus handling and the expanded/collapsed semantics come for free.
 * This module deliberately imports NOTHING from BoardUI (or any other browser-only module) so the pure
 * summary-line builders below can be imported by Node tests; the component reads `h` from the studio client
 * context lazily, only when it is actually rendered.
 */

import { client } from './context.js'

/* ── open-state memory (per page session; a plain Map, no localStorage) ──
   Keyed by the Disclosure `id`. Surviving remounts (drawer closed and reopened, a panel re-rendered after a
   save) is the point: a section the person expanded stays expanded until they collapse it or reload. */
const openMemory = new Map()
export const getOpen = (id, fallback = false) => (id !== undefined && id !== null && openMemory.has(id) ? openMemory.get(id) === true : fallback === true)
export const setOpen = (id, open) => { if (id !== undefined && id !== null) openMemory.set(id, open === true) }
export const resetOpenMemory = () => openMemory.clear()

const SUMMARY_CLASS = 'flex min-w-0 cursor-pointer list-none items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent-600 [&::-webkit-details-marker]:hidden'
const CHEVRON_CLASS = 'shrink-0 text-text-tertiary transition-transform group-open:rotate-90'
const NATIVE_INTERACTIVE = 'button, a, input, select, textarea, label, [role="switch"], [role="button"]'

/** True when a click landed on (or inside) a control that must keep its own behaviour instead of toggling the row. */
export function isInteractiveTarget(target) {
  if (target === null || target === undefined || typeof target.closest !== 'function') return false
  return target.closest(NATIVE_INTERACTIVE) !== null
}

/**
 * <details> disclosure row.
 *   summary      – always-visible content of the summary line
 *   actions      – optional controls (switch, Edit button…) kept in the summary line; clicking them never toggles the row
 *   children     – the body, shown when expanded (it stays in the DOM when collapsed, so data-* hooks are still found)
 *   defaultOpen  – initial state when nothing was remembered for `id`
 *   id           – remembers the open state for the session; omit for a throw-away disclosure
 *   Other props (data-*, className, bodyClassName) are passed through to the <details> / body.
 */
export function Disclosure({ summary, actions = null, children = null, defaultOpen = false, id, className = '', bodyClassName = '', summaryClassName = '', ...rest }) {
  const { h } = client()
  const open = getOpen(id, defaultOpen)
  return h('details', {
    ...rest,
    open,
    className: `group min-w-0 ${className}`.trim(),
    'data-disclosure': id ?? '',
    onToggle: event => { setOpen(id, event.currentTarget.open) },
  },
    h('summary', { className: `${SUMMARY_CLASS} ${summaryClassName}`.trim() },
      h('svg', { className: CHEVRON_CLASS, width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M6 3.5 10.5 8 6 12.5' })),
      h('div', { className: 'flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1' }, summary),
      actions === null || actions === undefined ? null : h('div', {
        className: 'flex shrink-0 flex-wrap items-center gap-2',
        'data-disclosure-actions': '',
        onClick: event => { event.stopPropagation(); if (!isInteractiveTarget(event.target)) event.preventDefault() },
        onKeyDown: event => { event.stopPropagation() },
      }, actions)),
    h('div', { className: `flex min-w-0 flex-col gap-3 pt-3 ${bodyClassName}`.trim() }, children))
}

/* ── pure summary-line builders ─────────────────────────────────────────────── */

const text = value => (value === undefined || value === null ? '' : String(value).trim())
export const excerpt = (value, max = 80) => {
  const flat = text(value).replace(/\s+/g, ' ')
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`
}
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Job summary line pieces + a one-line text form: `JOB-CODE-API · Name · Slow Lane · AGT-X · enabled`. */
export function jobSummary(job) {
  const enabled = job?.enabled !== false
  const parts = { id: text(job?.id), name: text(job?.name), lane: text(job?.lane), agent: text(job?.agent), enabled }
  return { ...parts, text: [parts.id, parts.name, parts.lane, parts.agent, enabled ? 'enabled' : 'disabled'].filter(Boolean).join(' · ') }
}

/** Agent / model profile summary: id, persona, gateway, role, enabled state. */
export function agentSummary(agent) {
  const enabled = agent?.enabled !== false
  const parts = { id: text(agent?.id), persona: text(agent?.persona), gateway: text(agent?.gateway), role: text(agent?.role), enabled }
  return { ...parts, text: [parts.id, parts.persona, parts.gateway, parts.role, enabled ? 'enabled' : 'disabled'].filter(Boolean).join(' · ') }
}

/** Skill summary: name, enabled state and project scope (global when no projects). */
export function skillSummary(skill) {
  const enabled = skill?.enabled !== false
  const projects = (Array.isArray(skill?.projects) ? skill.projects : []).map(text).filter(Boolean)
  const scope = projects.length === 0 ? 'global' : `projects: ${projects.join(', ')}`
  return { name: text(skill?.name), enabled, projects, scope, text: [text(skill?.name), enabled ? 'enabled' : 'disabled', scope].filter(Boolean).join(' · ') }
}

/**
 * One-line summaries for the card Delivery tab sections, derived from task.v8 / task.v8view / task.githubPr.
 *   status:   'Build / Draft · In Progress · Slow Lane · job JOB-CODE-API · attempt 1 of 2'
 *   brief:    'Add the export button · 3 acceptance criteria'
 *   evidence: 'head abc1234 · CI green · TEST deployed'
 */
export function deliverySummary(task) {
  const v8 = task?.v8 ?? {}
  const view = task?.v8view ?? {}
  const pr = task?.githubPr ?? null

  const retryCount = Number(v8.retry_count) || 0
  const spent = retryCount >= 3 || view.retry_budget_left === 0
  const job = text(view.current_job_id ?? v8.current_job_id)
  const lane = text(view.execution_lane ?? v8.execution_lane)
  const status = [
    text(view.stage), text(view.v8_status), lane,
    job === '' ? '' : `job ${job}`,
    spent ? 'retry budget spent' : (retryCount > 0 ? `attempt ${Math.min(retryCount, 2)} of 2` : ''),
    text(v8.run_state) === 'Failed' ? 'run failed' : '',
  ].filter(Boolean).join(' · ') || 'No delivery state yet'

  const criteria = Array.isArray(v8.acceptance_criteria) ? v8.acceptance_criteria.length : 0
  const goal = excerpt(v8.card_goal, 70)
  const brief = [goal === '' ? 'No goal yet' : goal, plural(criteria, 'acceptance criterion', 'acceptance criteria')].join(' · ')

  const sha = text(v8.head_commit_sha ?? pr?.head_commit_sha)
  const ci = pr?.ci ?? (v8.ci ? { state: v8.ci.status } : null)
  const ciState = text(ci?.state)
  const e2e = v8.ci === null || v8.ci === undefined ? '' : (v8.ci.e2e_passed === true ? 'E2E pass' : (v8.ci.e2e_passed === false && v8.ci.e2e_report_uri ? 'E2E fail' : ''))
  const review = v8.review ?? null
  const deployState = text(v8.deploy?.state)
  // Security / HIPAA review (JOB-SEC-HIPAA): only shown for cards that owe one or already have a verdict.
  const security = v8.security ?? null
  const securityText = security !== null
    ? `security ${text(security.verdict)}${security.voided === true ? ' (voided)' : ''}`
    : (view.security_required === true ? 'security review owed' : '')
  const evidence = [
    sha === '' ? 'no head commit' : `head ${sha.slice(0, 7)}`,
    review === null ? '' : `review ${text(review.verdict)}${review.voided === true ? ' (voided)' : ''}`,
    securityText,
    ciState === '' ? 'CI not run' : `CI ${ciState}`,
    e2e,
    deployState === '' ? 'TEST not deployed' : `TEST ${deployState}`,
  ].filter(Boolean).join(' · ')

  return { status, brief, evidence }
}

/** Default open state per Delivery section: the brief while it can still be edited, the evidence while a human must verify it. */
export function deliveryDefaultOpen(task, section) {
  const v8Editable = ['clarify', 'design'].includes(text(task?.status))
  if (section === 'brief') return v8Editable
  if (section === 'evidence') return text(task?.status) === 'accept'
  return false
}
