/* The document / artifact SURFACES of HeyMogul (P03A section 4): one detail view of ONE exact artifact version, and the lists that open it from Project -> Artifacts, a card's
   Relations, Project -> Decisions, Runs & Handoffs, a Chat thread and the Drive library. Rendering only: every fact, count, sentence and path comes from doc-model.js, which reads
   the canonical library through doc-links.js. There is no copy of a document here and nothing is kept in the browser: the library is derived from `/state`, and a document's
   content is read with POST /requirement/get and verified against its recorded SHA-256 before it is shown (doc-links.js fetchArtifactVersion).

   Imports no BoardUI (h / React come from client()), so Node renders it with react-dom/server. Layout rules: one column at 390px, min-w-0 + break-words, 44px targets, visible focus
   rings, status as TEXT (never colour alone), a dark: partner on every colour, and every <button> carries a rounded-* class (the Studio button reset strips padding otherwise). */

import { client } from '../context.js'
import { copyText } from './copy-id.js'
import { fetchArtifactVersion } from './doc-links.js'
import {
  DOC_ABSENT_TEXT, DOC_PROVENANCE_NOTE, DOC_REFERENCE_ONLY, docCardModels, docChatThreadModels, docDecisionModels, docDetailModel, docLibraryOf, docLibrarySignature, docLibraryStatus,
  docProjectArtifactModels, docRunEvidenceModel, docSeedChain, docSeedFailure, docThreadContextModels, docThreadModels,
} from './doc-model.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const PANEL = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const ROW = 'flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3'
const H3 = 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100'
const H4 = 'm-0 min-w-0 break-words text-sm font-semibold text-slate-800 dark:text-slate-200'
const TEXT = 'm-0 min-w-0 break-words text-sm text-slate-700 dark:text-slate-300'
const SMALL = 'm-0 min-w-0 break-words text-xs text-slate-600 dark:text-slate-300'
const CODE = 'min-w-0 break-all font-mono text-xs text-slate-800 dark:text-slate-200'
const NOTE = 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm font-medium text-amber-900 dark:text-amber-200'
const NOTE_PLAIN = 'min-w-0 break-words rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-slate-300'
const BTN = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-4 py-2 text-center text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-600 dark:disabled:border-slate-700 dark:disabled:bg-slate-800 dark:disabled:text-slate-300 ${FOCUS}`
const BTN_QUIET = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-center text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 ${FOCUS}`
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300'
const CHIP_ACCENT = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
const CHIP_WARN = 'inline-flex min-h-6 items-center rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200'
const CHIP_ALERT = 'inline-flex min-h-6 items-center rounded-full border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300'
const toneChip = tone => (tone === 'alert' ? CHIP_ALERT : tone === 'warn' ? CHIP_WARN : CHIP)

/* ── the library, read from /state (never stored in the browser) ──────────────────────────────────────────────────────────────────────────────── */

/** A tiny in-MEMORY mirror of the last `/state` library, so a surface that is not handed `state` (the workbench Side chat, the Chat page) reads the SAME records. It is rebuilt from the
 *  server's state on every poll and holds nothing the server does not: no storage, no copy that can outlive a reload. */
function createDocLibraryStore() {
  let library = docLibraryOf(null)
  let signature = docLibrarySignature(library)
  const listeners = new Set()
  return {
    get: () => library,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    publish(state) {
      const next = docLibraryOf(state)
      const nextSignature = docLibrarySignature(next)
      if (nextSignature === signature) return
      library = next
      signature = nextSignature
      for (const listener of [...listeners]) listener()
    },
  }
}
export const docLibraryStore = createDocLibraryStore()
export const docLibraryPublish = state => docLibraryStore.publish(state)

/** The library of this surface: from the `state` it was handed, else the shared in-memory mirror of the last `/state`. */
export function useDocLibrary(state) {
  const { React } = client()
  const shared = React.useSyncExternalStore(docLibraryStore.subscribe, docLibraryStore.get, docLibraryStore.get)
  const own = React.useMemo(() => (state === undefined || state === null ? null : docLibraryOf(state)), [state])
  return own ?? shared
}

/* ── seeding (one click, three admin POSTs in order) and the absent-library notice ────────────────────────────────────────────────────────────── */

const STEP_TEXT = Object.freeze({ done: 'Done', failed: 'Failed', not_run: 'Not run' })

/** The "Seed demo fixture" action. `fixture: true` runs all three admin steps; `false` registers + links the documents only. Fail-closed: the first failure stops the chain and is shown. */
export function DocSeedButton({ fixture = true, label = 'Seed demo fixture', onDone, hook = 'data-hm-seed-fixture' }) {
  const { h, React } = client()
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState(null)
  const run = async () => {
    setBusy(true)
    setResult(null)
    let outcome
    try {
      const post = client().api
      outcome = typeof post === 'function' ? await docSeedChain(post, { fixture }) : { ok: false, steps: [], message: 'Not available: no API handler is attached to this screen.' }
    } catch (error) { outcome = { ok: false, steps: [], message: docSeedFailure(error) } }
    setBusy(false)
    setResult(outcome)
    if (outcome.ok && typeof onDone === 'function') onDone(outcome)
  }
  return h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-doc-seed': fixture ? 'fixture' : 'documents' },
    h('div', {}, h('button', { type: 'button', className: BTN, disabled: busy, 'aria-busy': busy ? 'true' : 'false', [hook]: '', onClick: run }, busy ? 'Working…' : label)),
    h('p', { className: SMALL }, fixture
      ? 'Admin action. One click runs three steps in order: seed the synthetic fixture, register the canonical documents, link them to the demonstration records. Each step is safe to repeat; the chain stops at the first failure.'
      : 'Admin action. Registers the canonical documents and links them to the demonstration records. Safe to repeat; it stops at the first failure.'),
    result === null ? null : h('div', { role: result.ok ? 'status' : 'alert', className: result.ok ? NOTE_PLAIN : 'min-w-0 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-3 py-2 text-sm text-rose-700 dark:text-rose-300', 'data-hm-doc-seed-result': result.ok ? 'ok' : 'failed' },
      h('p', { className: 'm-0 break-words font-semibold' }, result.message),
      result.steps.length === 0 ? null : h('ol', { className: 'm-0 mt-1 flex list-none flex-col gap-0.5 p-0 text-xs' }, result.steps.map(step => h('li', { key: step.id, 'data-hm-doc-seed-step': `${step.id}:${step.status}` }, `${step.label}: ${STEP_TEXT[step.status] ?? step.status}. ${step.message}`)))))
}

/** The honest "not registered" notice. It never reads as an empty success; an admin can register the documents from it when a reload hook is attached. */
export function DocLibraryNotice({ library, onDone, name = 'documents' }) {
  const { h } = client()
  const status = docLibraryStatus(library)
  if (status.present) return null
  return h('div', { role: 'note', className: `${PANEL} flex flex-col gap-3`, 'data-hm-doc-absent': '' },
    h('p', { className: 'm-0 text-sm font-semibold text-slate-900 dark:text-slate-100' }, `The ${name} are not available: ${status.message || DOC_ABSENT_TEXT}`),
    h('p', { className: SMALL }, 'Nothing is shown as present, linked or passed. This is not an empty list and not zero documents.'),
    typeof onDone === 'function' ? h(DocSeedButton, { fixture: false, label: 'Register documents (admin)', hook: 'data-hm-doc-register', onDone }) : null)
}

/* ── the detail of ONE exact version ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const TITLE_ID = 'hm-doc-detail-title'

/** The full value, selectable, with a 44px Copy button (the shared CopyId button is 24px, too small to tap in a dialog). */
function DocCopy({ value, label }) {
  const { h, React } = client()
  const [done, setDone] = React.useState('')
  const copy = async () => { setDone((await copyText(value)) ? 'Copied' : 'Select and copy'); setTimeout(() => setDone(''), 1800) }
  return h('span', { className: 'flex min-w-0 flex-wrap items-center gap-2', 'data-hm-copy-id': value },
    h('code', { className: CODE }, value),
    h('button', { type: 'button', className: BTN_QUIET, 'data-hm-copy': '', 'aria-label': `Copy full ${label}`, onClick: copy }, done === '' ? 'Copy' : done),
    h('span', { className: 'sr-only', role: 'status', 'aria-live': 'polite' }, done === '' ? '' : `${label} ${done === 'Copied' ? 'copied' : 'selected'}`))
}

function Fact({ label, children, hook }) {
  const { h } = client()
  return h('div', { className: 'min-w-0', ...(hook ? { 'data-hm-doc-fact': hook } : {}) },
    h('dt', { className: 'text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400' }, label),
    h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100' }, children))
}

/** The body of the detail: loading, unavailable, or the exact version with its hash, source, content (verified), references and versions. */
export function DocDetail({ model, loading, onClose, onOpenVersion, onNavigate, closeRef }) {
  const { h } = client()
  const header = (title, chips) => h('div', { className: 'flex min-w-0 flex-wrap items-start justify-between gap-2' },
    h('div', { className: 'flex min-w-0 flex-1 flex-col gap-2' }, h('h2', { id: TITLE_ID, className: 'm-0 min-w-0 break-words text-lg font-semibold text-slate-900 dark:text-slate-100' }, title), chips),
    h('button', { ref: closeRef, type: 'button', className: BTN_QUIET, 'data-hm-doc-close': '', 'aria-label': 'Close the document detail', onClick: onClose }, 'Close'))
  if (loading) {
    return h('div', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-doc-detail': 'loading' },
      header('Loading the exact version…', null),
      h('p', { role: 'status', className: TEXT }, 'Reading the stored content and checking it against the recorded SHA-256.'))
  }
  if (model.record === null) {
    return h('div', { className: 'flex min-w-0 flex-col gap-3', 'data-hm-doc-detail': 'unavailable' },
      header(model.title, null),
      h('p', { role: 'alert', className: NOTE }, model.message))
  }
  const record = model.record
  const chips = h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
    h('span', { className: CHIP_ACCENT, 'data-hm-doc-type': '' }, record.typeLabel),
    h('span', { className: CHIP, 'data-hm-doc-version': record.version }, record.version),
    h('span', { className: toneChip(model.state.tone), 'data-hm-doc-state': model.state.id }, model.state.text),
    record.inline === false ? h('span', { className: CHIP_WARN, 'data-hm-doc-reference-only': '' }, DOC_REFERENCE_ONLY) : null,
    model.synthetic ? h('span', { className: CHIP, 'data-hm-doc-provenance': '' }, 'Demonstration provenance') : null)
  const content = model.content
  return h('div', { className: 'flex min-w-0 flex-col gap-4', 'data-hm-doc-detail': record.address, 'data-hm-doc-hash': record.hash12 },
    header(model.title, chips),
    model.status !== 'current' && model.message !== '' ? h('p', { role: 'note', className: NOTE, 'data-hm-doc-resolution': model.status }, model.message) : null,
    model.provenance !== '' ? h('p', { className: NOTE_PLAIN, 'data-hm-doc-provenance-note': '' }, model.provenance) : null,
    h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2' },
      model.facts.map(([label, value]) => h(Fact, { key: label, label, hook: label }, label === 'SHA-256' || label === 'Reference'
        ? h(DocCopy, { value, label })
        : label === 'Artifact ID' ? h('code', { className: CODE }, value) : value))),
    h('section', { className: 'flex min-w-0 flex-col gap-2', 'aria-label': 'Content', 'data-hm-doc-content': content.kind },
      h('h3', { className: H4 }, 'Content'),
      content.kind === 'verified' ? h('p', { className: SMALL, role: 'status' }, `${content.label}.`) : null,
      content.kind === 'verified'
        ? h('pre', { tabIndex: 0, 'aria-label': `Content of ${record.address}`, className: `m-0 max-h-[50vh] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 font-mono text-xs text-slate-900 dark:text-slate-100 ${FOCUS}` }, content.text)
        : content.kind === 'reference_only'
          ? h('p', { className: NOTE, 'data-hm-doc-reference-note': '' }, `${DOC_REFERENCE_ONLY}: ${content.message.replace(/^Reference-only:\s*/, '')}`)
          : h('p', { role: 'alert', className: NOTE, 'data-hm-doc-content-failed': '' }, content.message)),
    h('section', { className: 'flex min-w-0 flex-col gap-2', 'aria-label': 'Linked records', 'data-hm-doc-references': String(model.references.length) },
      h('h3', { className: H4 }, `Linked records (${model.references.length})`),
      model.references.length === 0 ? h('p', { className: TEXT }, 'No record links to this version.')
        : h('ul', { className: 'm-0 flex list-none flex-col gap-2 p-0' }, model.references.map(reference => h('li', { key: reference.key, className: ROW, 'data-hm-doc-reference': `${reference.kind}:${reference.target}` },
          h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
            h('span', { className: CHIP }, reference.kindText), h('code', { className: CODE }, reference.target),
            reference.evidence !== '' ? h('span', { className: CHIP_ACCENT }, reference.evidence) : null,
            reference.stale ? h('span', { className: CHIP_WARN }, `Link ${reference.state}`) : null,
            reference.synthetic ? h('span', { className: CHIP }, 'Demonstration provenance') : null),
          reference.label !== '' ? h('p', { className: TEXT }, reference.label) : null,
          reference.affects.length > 0 ? h('p', { className: SMALL }, `Affects: ${reference.affects.join(', ')}`) : null,
          reference.why !== '' ? h('p', { className: SMALL, 'data-hm-doc-why': '' }, `Why curated: ${reference.why}`) : null,
          reference.cardId !== '' ? h('p', { className: SMALL, 'data-hm-doc-ref-card': reference.cardId }, `About work item ${reference.cardId}${reference.runId !== '' ? `, run ${reference.runId}` : ''}.`) : null,
          reference.path !== '' || reference.cardPath !== '' ? h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
            reference.path !== '' && typeof onNavigate === 'function' ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-doc-open-record': `${reference.kind}:${reference.target}`, 'aria-label': `Open ${reference.kindText.toLowerCase()} ${reference.target}`, onClick: () => onNavigate(reference) }, `Open ${reference.kindText.toLowerCase()}`) : null,
            reference.cardPath !== '' && typeof onNavigate === 'function' ? h('button', { type: 'button', className: BTN_QUIET, 'data-hm-doc-open-record': `card:${reference.cardId}`, 'aria-label': `Open work item ${reference.cardId}`, onClick: () => onNavigate({ kind: 'card', target: reference.cardId, path: reference.cardPath }) }, 'Open work item') : null) : null,
          reference.disabledReason !== '' || reference.cardDisabledReason !== '' ? h('p', { className: NOTE, role: 'note', 'data-hm-doc-link-unavailable': `${reference.kind}:${reference.target}` }, reference.disabledReason || reference.cardDisabledReason) : null)))),
    model.versions.length > 1 ? h('section', { className: 'flex min-w-0 flex-col gap-2', 'aria-label': 'Versions', 'data-hm-doc-versions': String(model.versions.length) },
      h('h3', { className: H4 }, 'Versions of this artifact'),
      h('p', { className: SMALL }, 'Every version stays readable; a link opens the exact version it names.'),
      h('ul', { className: 'm-0 flex list-none flex-wrap gap-2 p-0' }, model.versions.map(item => h('li', { key: item.version },
        h('button', { type: 'button', className: item.current ? BTN : BTN_QUIET, 'aria-current': item.current ? 'true' : undefined, 'data-hm-doc-version-open': item.version, onClick: () => onOpenVersion(item.ref) }, `${item.version} · ${item.state.text}`))))) : null)
}

function DocViewerPane({ mode, result, library, scope, onClose, onOpenVersion, onNavigate }) {
  const { h, React } = client()
  const panelRef = React.useRef(null)
  const closeRef = React.useRef(null)
  const model = result === null ? null : docDetailModel(result, library, scope)
  React.useEffect(() => {
    const panel = panelRef.current
    if (panel === null) return
    if (typeof panel.focus === 'function') panel.focus()
    if (mode === 'inline' && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ block: 'nearest' })
  }, [])
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onClose(); return }
    if (mode !== 'modal' || event.key !== 'Tab' || panelRef.current === null) return
    const items = [...panelRef.current.querySelectorAll('button, [tabindex="0"], a[href], input, select, textarea')].filter(element => element.getAttribute('aria-hidden') !== 'true' && element.disabled !== true)
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = typeof document === 'undefined' ? null : document.activeElement
    if (event.shiftKey && (active === first || active === panelRef.current)) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus() }
  }
  const body = h('div', {
    ref: panelRef, role: mode === 'modal' ? 'dialog' : 'region', ...(mode === 'modal' ? { 'aria-modal': 'true' } : {}), 'aria-labelledby': TITLE_ID, tabIndex: -1, onKeyDown, 'data-hm-doc-viewer': mode,
    className: mode === 'modal'
      ? `flex max-h-full w-full min-w-0 max-w-3xl flex-col gap-3 overflow-auto rounded-t-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 text-slate-900 dark:text-slate-100 shadow-xl sm:rounded-2xl sm:p-6 ${FOCUS}`
      : `flex min-w-0 flex-col gap-3 rounded-xl border-2 border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 p-4 text-slate-900 dark:text-slate-100 ${FOCUS}`,
  }, h(DocDetail, { model: model ?? { record: null, title: '', message: '' }, loading: model === null, onClose, onOpenVersion, onNavigate, closeRef }))
  if (mode !== 'modal') return body
  return h('div', { className: 'fixed inset-0 flex items-end justify-center bg-slate-900/50 dark:bg-slate-950/70 p-0 pt-12 sm:items-center sm:p-4', style: { zIndex: 90 }, 'data-hm-doc-backdrop': '', onMouseDown: event => { if (event.target === event.currentTarget) onClose() } }, body)
}

/**
 * The viewer a surface mounts: `viewer.open(addressOrRef, openerElement)` shows the detail of that EXACT version (it reads and verifies the content), `viewer.element` goes into the page.
 * mode 'modal' = a dialog over the page (focus is trapped, Escape and the backdrop close it, focus returns to the opener); 'inline' = a region in the page flow (used inside the card drawer,
 * which is itself a dialog). `navigate` / `onOpenWorkItem` let a linked record in the detail open its own page.
 */
export function useDocViewer({ library, route, navigate, onOpenWorkItem, mode = 'modal', post, isAvailable }) {
  const { React } = client()
  const [target, setTarget] = React.useState(null)
  const [result, setResult] = React.useState(null)
  const openerRef = React.useRef(null)
  const libraryRef = React.useRef(library)
  libraryRef.current = library
  const signature = docLibrarySignature(library)
  React.useEffect(() => {
    if (target === null) return undefined
    let live = true
    setResult(null)
    const call = typeof post === 'function' ? post : client().api
    const reader = typeof call === 'function' ? call : async () => { throw new Error('No API handler is attached to this screen.') }
    const failed = error => ({ ok: false, resolution: { open: false, status: 'error', record: null, message: String(error?.message ?? error) }, record: null, content: '', verified: false, message: String(error?.message ?? error) })
    fetchArtifactVersion(reader, libraryRef.current, target.input).then(done => { if (live) setResult(done) }, error => { if (live) setResult(failed(error)) })
    return () => { live = false }
  }, [target, signature])
  const open = (input, opener) => {
    openerRef.current = opener ?? (typeof document === 'undefined' ? null : document.activeElement)
    setTarget(previous => ({ input, n: (previous?.n ?? 0) + 1 }))
  }
  const close = () => {
    setTarget(null)
    setResult(null)
    const opener = openerRef.current
    if (opener !== null && typeof opener?.focus === 'function' && typeof setTimeout === 'function') setTimeout(() => { if (opener.isConnected !== false) opener.focus() }, 0)
  }
  const scope = { workspaceId: route?.workspaceId, locationId: route?.locationId, ...(typeof isAvailable === 'function' ? { isAvailable } : {}) }
  const onNavigate = reference => {
    if (reference.kind === 'card' && typeof onOpenWorkItem === 'function') onOpenWorkItem(reference.target)
    close()
    if (typeof navigate === 'function' && reference.path !== '') navigate(reference.path)
  }
  const element = target === null ? null : client().h(DocViewerPane, { key: 'doc-viewer', mode, result, library, scope, onClose: close, onOpenVersion: ref => open(ref, openerRef.current), onNavigate })
  return { open, close, element, active: target !== null }
}

/* ── lists ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function DocChips({ row }) {
  const { h } = client()
  return h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
    h('span', { className: CHIP_ACCENT }, row.typeLabel),
    h('span', { className: CHIP, 'data-hm-doc-row-version': row.version }, row.version),
    row.state.id === 'current' ? null : h('span', { className: toneChip(row.state.tone), 'data-hm-doc-row-state': row.state.id }, row.state.text),
    row.referenceOnly ? h('span', { className: CHIP_WARN, 'data-hm-doc-reference-only': '' }, DOC_REFERENCE_ONLY) : null,
    row.provenance !== '' ? h('span', { className: CHIP, 'data-hm-doc-provenance': '' }, row.provenance) : null)
}

/** The "Open" button of every list: it opens the exact version the row names. */
export function DocOpenButton({ viewer, input, label, hook }) {
  const { h } = client()
  return h('button', { type: 'button', className: BTN, 'data-hm-doc-open': hook ?? input, 'aria-label': label, onClick: event => viewer.open(input, event.currentTarget) }, 'Open document')
}

/** A list of links (card / decision / run / chat): one row per link, each opening the exact version (id + version + hash) it names. */
export function DocLinkList({ items, viewer, label = 'Linked documents', hook = 'links' }) {
  const { h } = client()
  return h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-2 p-0', 'aria-label': label, 'data-hm-doc-links': hook },
    items.map(item => h('li', { key: item.key, className: ROW, 'data-hm-doc-link': item.address },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h('span', { className: 'min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100' }, item.title), h(DocChips, { row: item }),
        item.evidenceKind !== '' ? h('span', { className: CHIP }, item.evidenceKind.replace('_', ' ')) : null),
      item.label !== '' ? h('p', { className: TEXT }, item.label) : null,
      h('p', { className: SMALL }, `${item.address} · sha256 ${item.hash12}`),
      item.refStateText !== '' ? h('p', { className: NOTE, 'data-hm-doc-link-stale': '' }, item.refStateText) : null,
      item.openable ? h('div', {}, h(DocOpenButton, { viewer, input: item.open, hook: item.address, label: `Open ${item.title}, ${item.version}, sha256 ${item.hash12}` }))
        : h('p', { className: NOTE, role: 'note' }, item.message))))
}

/** Project -> Artifacts: the canonical documents this project references: type, version, hash, source and linked-record counts. */
export function DocProjectArtifacts({ library, projectId, viewer, onRetry }) {
  const { h } = client()
  const status = docLibraryStatus(library)
  const rows = status.present ? docProjectArtifactModels(library, projectId) : []
  return h('section', { className: `${PANEL} flex flex-col gap-3`, 'aria-labelledby': 'hm-doc-artifacts-title', 'data-hm-doc-artifacts': status.present ? String(rows.length) : 'absent' },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { id: 'hm-doc-artifacts-title', className: H3 }, 'Documents'), h('span', { className: CHIP_ACCENT }, 'Canonical library'),
      status.present ? h('span', { className: CHIP, 'data-hm-doc-count': '' }, `${rows.length} linked`) : null),
    h('p', { className: SMALL }, 'The specifications, prompts, design references, reviews and evidence this project links. Each row is one exact version of one canonical artifact: the same record Drive, the cards, Decisions, runs and Chat open.'),
    h('p', { className: NOTE, 'data-hm-doc-demo-note': '' }, DOC_PROVENANCE_NOTE),
    !status.present ? h(DocLibraryNotice, { library, onDone: onRetry }) : null,
    status.present && rows.length === 0 ? h('p', { className: TEXT, 'data-hm-doc-empty': '' }, 'No document in the canonical library is linked to this project. That is a real zero for this project, not an error.') : null,
    rows.length === 0 ? null : h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-3 p-0', 'aria-label': 'Documents linked to this project' },
      rows.map(row => h('li', { key: row.key, className: ROW, 'data-hm-doc-row': row.address },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: 'min-w-0 break-words text-sm font-semibold text-slate-900 dark:text-slate-100' }, row.title), h(DocChips, { row })),
        h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 text-xs text-slate-700 dark:text-slate-300 sm:grid-cols-2' },
          h('div', { className: 'min-w-0' }, h('dt', { className: 'font-semibold text-slate-500 dark:text-slate-400' }, 'Artifact'), h('dd', { className: 'm-0' }, h('code', { className: CODE }, row.address))),
          h('div', { className: 'min-w-0' }, h('dt', { className: 'font-semibold text-slate-500 dark:text-slate-400' }, 'Hash'), h('dd', { className: 'm-0', 'data-hm-doc-row-hash': row.hash12 }, h('code', { className: CODE, title: row.hash }, `sha256 ${row.hash12}`))),
          h('div', { className: 'min-w-0' }, h('dt', { className: 'font-semibold text-slate-500 dark:text-slate-400' }, 'Source'), h('dd', { className: 'm-0 break-all', 'data-hm-doc-row-source': '' }, row.source)),
          h('div', { className: 'min-w-0' }, h('dt', { className: 'font-semibold text-slate-500 dark:text-slate-400' }, 'Linked records'), h('dd', { className: 'm-0', 'data-hm-doc-counts': String(row.counts.total) }, row.countsText))),
        row.stale ? h('p', { className: NOTE, 'data-hm-doc-row-stale': '' }, row.state.id === 'invalidated' ? 'This version is invalidated: it is shown for the record, not as valid evidence.' : `This version is superseded${row.supersededBy !== '' ? ` (newer: ${row.supersededBy})` : ''}. A link keeps opening the version it names until it is explicitly re-pointed.`) : null,
        row.staleRefs > 0 && !row.stale ? h('p', { className: NOTE }, `${row.staleRefs} link${row.staleRefs === 1 ? ' is' : 's are'} stale.`) : null,
        h('div', {}, h(DocOpenButton, { viewer, input: row.ref, hook: row.address, label: `Open ${row.title}, ${row.version}, sha256 ${row.hash12}` }))))))
}

/** Card detail -> Relations: the documents linked to THIS card, each opening the exact version. */
export function DocCardLinks({ library, cardId, viewer, onRetry }) {
  const { h } = client()
  const status = docLibraryStatus(library)
  const items = status.present ? docCardModels(library, cardId) : []
  return h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-relations': 'documents', 'data-hm-doc-card': status.present ? String(items.length) : 'absent' },
    h('h4', { className: H4 }, 'Linked documents'),
    h('p', { className: SMALL }, 'Only the documents linked to this card. Each opens the exact version it names.'),
    !status.present ? h('p', { className: TEXT, 'data-hm-doc-absent': '' }, `Linked documents: not recorded. ${status.message}`) : null,
    status.present && items.length === 0 ? h('p', { className: TEXT, 'data-hm-doc-empty': '' }, 'No document is linked to this card.') : null,
    items.length > 0 ? h('p', { className: NOTE, 'data-hm-doc-demo-note': '' }, DOC_PROVENANCE_NOTE) : null,
    items.length > 0 ? h(DocLinkList, { items, viewer, label: `Documents linked to ${cardId}`, hook: `card:${cardId}` }) : null,
    !status.present && typeof onRetry === 'function' ? h(DocSeedButton, { fixture: false, label: 'Register documents (admin)', hook: 'data-hm-doc-register', onDone: onRetry }) : null)
}

/** Runs & Handoffs: the four evidence slots of one run. A slot with nothing recorded says "not recorded" and why; nothing absent is shown as passed. */
export function DocRunEvidence({ library, runId, viewer }) {
  const { h } = client()
  const slots = docRunEvidenceModel(library, runId)
  return h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-doc-evidence': runId },
    h('h4', { className: H4 }, 'Evidence documents'),
    h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-2 p-0', 'aria-label': `Evidence of run ${runId}` },
      slots.map(slot => h('li', { key: slot.kind, className: ROW, 'data-hm-doc-slot': slot.kind, 'data-hm-doc-slot-status': slot.recorded ? 'recorded' : 'not_recorded' },
        h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: 'text-sm font-medium text-slate-900 dark:text-slate-100' }, slot.label), h('span', { className: slot.recorded ? CHIP_ACCENT : CHIP_WARN }, slot.status)),
        slot.recorded ? h(DocLinkList, { items: slot.entries, viewer, label: `${slot.label} of ${runId}`, hook: `run:${runId}:${slot.kind}` }) : h('p', { className: TEXT }, slot.reason)))))
}

/** Project -> Decisions: the owner decisions that affect this project's templates, routes, gates and lifecycle, each opening the decision document (the exact version that backs it). */
export function DocDecisionRecords({ library, projectId, viewer }) {
  const { h } = client()
  const status = docLibraryStatus(library)
  const decisions = status.present ? docDecisionModels(library, projectId) : []
  return h('section', { className: `${PANEL} flex flex-col gap-3`, 'aria-labelledby': 'hm-doc-decisions-title', 'data-hm-doc-decisions': status.present ? String(decisions.length) : 'absent' },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('h3', { id: 'hm-doc-decisions-title', className: H3 }, 'Owner decisions and their documents'), h('span', { className: CHIP_ACCENT }, 'Canonical library')),
    h('p', { className: SMALL }, 'The decisions that affect this project\'s templates, routes, gates or lifecycle. Opening one shows the exact document version that records it.'),
    h('p', { className: NOTE, 'data-hm-doc-demo-note': '' }, DOC_PROVENANCE_NOTE),
    !status.present ? h('p', { className: TEXT, 'data-hm-doc-absent': '' }, `Decision documents: not recorded. ${status.message}`) : null,
    status.present && decisions.length === 0 ? h('p', { className: TEXT, 'data-hm-doc-empty': '' }, 'No decision document is linked to this project.') : null,
    decisions.length === 0 ? null : h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-3 p-0' }, decisions.map(decision => h('li', { key: decision.id, className: ROW, 'data-hm-doc-decision': decision.id },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: 'min-w-0 break-words text-sm font-semibold text-slate-900 dark:text-slate-100' }, decision.title), h('code', { className: CODE }, decision.id)),
      decision.affects.length > 0 ? h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' }, h('span', { className: SMALL }, 'Affects'), decision.affects.map(area => h('span', { key: area, className: CHIP }, area))) : null,
      h(DocLinkList, { items: decision.links, viewer, label: `Documents for decision ${decision.id}`, hook: `decision:${decision.id}` })))))
}

/** The canonical records a chat thread is about: its Project, card and run, each opened BY ID in its own page (no copy lives here), with the exact artifact versions the thread cites there. */
export function DocThreadContext({ library, threadId, scope, navigate }) {
  const { h } = client()
  const contexts = docThreadContextModels(library, threadId, scope)
  if (contexts.length === 0) return null
  const go = destination => (typeof navigate === 'function' && destination.path !== '' ? () => navigate(destination.path) : undefined)
  const open = (destination, hook, label, text) => (destination === null ? null
    : destination.enabled === false ? h('p', { key: hook, className: NOTE, role: 'note', 'data-hm-doc-link-unavailable': hook }, destination.reason)
      : go(destination) === undefined ? null : h('button', { key: hook, type: 'button', className: BTN_QUIET, 'data-hm-doc-context-open': hook, 'aria-label': label, onClick: go(destination) }, text))
  return h('div', { className: 'flex min-w-0 flex-col gap-2', 'data-hm-doc-thread-context': threadId },
    h('h4', { className: H4 }, 'Linked work (opens the shared record by id)'),
    h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-2 p-0', 'aria-label': `Work linked to thread ${threadId}` }, contexts.map(context => h('li', { key: context.key, className: ROW, 'data-hm-doc-context': context.key },
      h('p', { className: TEXT }, context.linkedText),
      context.via.length > 0 ? h('p', { className: SMALL }, `Cites ${context.via.map(via => `${via.address} (sha256 ${via.hash12})`).join(', ')}`) : null,
      h('div', { className: 'flex min-w-0 flex-wrap gap-2' },
        open(context.project, `project:${context.projectId}`, `Open project ${context.projectId}`, 'Open project'),
        context.card === null ? null : open(context.card, `card:${context.cardId}`, `Open work item ${context.cardId} in project ${context.projectId}`, 'Open work item'),
        context.run === null ? null : open(context.run, `run:${context.runId}`, `Open run ${context.runId} evidence in project ${context.projectId}`, 'Open run evidence'))))))
}

/** The documents a Chat thread references (the same artifact id and version as every other surface; no Chat-local copy). With no thread: every thread the library references. */
export function DocThreadRefs({ library, threadId = '', viewer, name = 'Referenced documents', scope, navigate }) {
  const { h } = client()
  const status = docLibraryStatus(library)
  const groups = !status.present ? [] : threadId !== '' ? [{ threadId, links: docThreadModels(library, threadId) }].filter(group => group.links.length > 0) : docChatThreadModels(library)
  return h('section', { className: 'flex min-w-0 flex-col gap-2', 'aria-label': name, 'data-hm-doc-thread-refs': threadId === '' ? 'all' : threadId, 'data-hm-doc-thread-count': String(groups.reduce((sum, group) => sum + group.links.length, 0)) },
    h('h3', { className: H4 }, name),
    !status.present ? h('p', { className: TEXT, 'data-hm-doc-absent': '' }, `Chat references: not recorded. ${status.message}`) : null,
    status.present && groups.length === 0 ? h('p', { className: TEXT, 'data-hm-doc-empty': '' }, threadId === '' ? 'No chat thread references a document.' : 'This thread references no document.') : null,
    groups.length > 0 ? h('p', { className: NOTE, 'data-hm-doc-demo-note': '' }, DOC_PROVENANCE_NOTE) : null,
    groups.map(group => h('div', { key: group.threadId, className: 'flex min-w-0 flex-col gap-2', 'data-hm-doc-thread': group.threadId },
      h('p', { className: SMALL }, h('span', { className: 'font-semibold' }, 'Thread '), h('code', { className: CODE }, group.threadId)),
      h(DocThreadContext, { library, threadId: group.threadId, scope, navigate }),
      h(DocLinkList, { items: group.links, viewer, label: `Documents referenced by ${group.threadId}`, hook: `chat:${group.threadId}` }))))
}

/** A Chat surface's references with its own viewer (the workbench Side chat and the Chat page have no other viewer). */
export function DocChatReferences({ threadId = '', route, navigate, state, name, hideEmpty = false, isAvailable, className = 'flex min-w-0 flex-col gap-2' }) {
  const { h } = client()
  const library = useDocLibrary(state)
  const viewer = useDocViewer({ library, route, navigate, isAvailable })
  const nothing = hideEmpty && (!docLibraryStatus(library).present || (threadId !== '' ? docThreadModels(library, threadId) : docChatThreadModels(library)).length === 0)
  if (nothing && viewer.element === null) return null
  return h('div', { className, 'data-hm-doc-chat-refs': threadId === '' ? 'all' : threadId }, nothing ? null : h(DocThreadRefs, { library, threadId, viewer, name, scope: { workspaceId: route?.workspaceId, locationId: route?.locationId, ...(typeof isAvailable === 'function' ? { isAvailable } : {}) }, navigate }), viewer.element)
}
