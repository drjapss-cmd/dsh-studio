/* More -> Knowledge (route /w/:ws/l/:loc/knowledge, optional ?entry=<entry id>): curated, readable guidance that REFERENCES canonical artifacts (P03A section 4, "Future Drive boundary").

   A Knowledge entry stores a title, the artifact id + version it points at, and why it was curated. It stores NO content: every entry is a `knowledge` reference on one exact artifact version in the
   shared canonical library (doc-links.js knowledgeCatalog, derived from `/state`), so it opens the SAME detail view as Drive and Project -> Artifacts (doc-views.js): the exact version, its SHA-256,
   its source and every record that links to it. When the version is superseded or invalidated the entry says so and still opens the exact version it names. There is no entry store of its own,
   no upload and no connected source here.

   Rendering only: every row and sentence comes from doc-model.js (docKnowledgeModel). No BoardUI import (h / React come from client()), so Node renders it with react-dom/server.
   Props: { route, navigate, state?, onReload? }. Without `state` it reads the shared in-memory mirror of the last `/state` (doc-views.js docLibraryStore). */

import { client } from '../context.js'
import { DocLibraryNotice, DocOpenButton, useDocLibrary, useDocViewer } from './doc-views.js'
import { DOC_REFERENCE_ONLY, docKnowledgeModel } from './doc-model.js'
import { buildPath } from './routes.js'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2'
const PAGE = 'mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6'
const CARD = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const TEXT = 'm-0 min-w-0 break-words text-sm text-slate-700 dark:text-slate-300'
const CODE = 'min-w-0 break-all font-mono text-xs text-slate-800 dark:text-slate-200'
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300'
const CHIP_ACCENT = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
const CHIP_WARN = 'inline-flex min-h-6 items-center rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200'
const CHIP_ALERT = 'inline-flex min-h-6 items-center rounded-full border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300'
const NOTE = 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200'
const LABEL = 'text-xs font-semibold text-slate-500 dark:text-slate-400'
const BTN_QUIET = `inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-center text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 ${FOCUS}`

const BOUNDARY = Object.freeze([['knowledge', 'Knowledge'], ['drive', 'Drive'], ['project', 'Project → Artifacts'], ['card', 'A card'], ['placement', 'Placement']])

function EntryRow({ entry, viewer, selected }) {
  const { h, React } = client()
  const ref = React.useRef(null)
  React.useEffect(() => {
    const element = ref.current
    if (selected && element !== null) {
      if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' })
      if (typeof element.focus === 'function') element.focus()
    }
  }, [selected])
  const tone = entry.state.tone === 'alert' ? CHIP_ALERT : entry.state.tone === 'warn' ? CHIP_WARN : CHIP
  return h('li', {
    ref, tabIndex: -1, id: `hm-knowledge-${entry.id}`, className: `${CARD} flex flex-col gap-3 ${selected ? 'border-2 border-indigo-400 dark:border-indigo-600' : ''} ${FOCUS}`,
    'data-hm-knowledge-entry': entry.id, 'data-hm-knowledge-address': entry.address, 'data-hm-knowledge-hash': entry.hash12, ...(selected ? { 'data-hm-knowledge-selected': '', 'aria-current': 'true' } : {}),
  },
  h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
    h('h3', { className: 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, entry.title),
    h('span', { className: CHIP_ACCENT }, entry.typeLabel), h('span', { className: CHIP, 'data-hm-knowledge-version': entry.version }, entry.version),
    entry.state.id === 'current' ? null : h('span', { className: tone, 'data-hm-knowledge-state': entry.state.id }, entry.state.text),
    entry.referenceOnly ? h('span', { className: CHIP_WARN, 'data-hm-doc-reference-only': '' }, DOC_REFERENCE_ONLY) : null,
    entry.provenance !== '' ? h('span', { className: CHIP, 'data-hm-doc-provenance': '' }, entry.provenance) : null),
  h('p', { className: TEXT, 'data-hm-knowledge-why': '' }, h('span', { className: 'font-semibold' }, 'Why curated: '), entry.why),
  h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2' },
    h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'References artifact'), h('dd', { className: 'm-0' }, h('code', { className: CODE }, entry.address))),
    h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Hash'), h('dd', { className: 'm-0' }, h('code', { className: CODE }, `sha256 ${entry.hash12}`))),
    h('div', { className: 'min-w-0 sm:col-span-2' }, h('dt', { className: LABEL }, 'Document'), h('dd', { className: 'm-0 min-w-0 break-words text-sm text-slate-900 dark:text-slate-100' }, entry.docTitle))),
  entry.staleText !== '' ? h('p', { className: NOTE, 'data-hm-knowledge-stale': '' }, entry.staleText) : null,
  entry.openable
    ? h('div', {}, h(DocOpenButton, { viewer, input: entry.open, hook: entry.address, label: `Open ${entry.docTitle}, ${entry.version}, sha256 ${entry.hash12}, referenced by the Knowledge entry ${entry.title}` }))
    : h('p', { className: NOTE, role: 'note' }, entry.message))
}

/** The Knowledge page: curated references to canonical artifact versions, grouped by document type. */
export function KnowledgePage({ route, navigate, state, onReload }) {
  const { h } = client()
  const library = useDocLibrary(state)
  const viewer = useDocViewer({ library, route, navigate })
  const wanted = String(route?.query?.entry ?? '')
  const model = docKnowledgeModel(library, { entry: wanted })
  const drivePath = (() => { try { return buildPath({ workspaceId: route?.workspaceId, locationId: route?.locationId, surfaceId: 'drive' }) } catch { return '' } })()
  return h('section', { className: PAGE, 'data-hm-knowledge-page': model.status, 'data-hm-knowledge-total': String(model.total), 'aria-labelledby': 'hm-title-knowledge' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h('h1', { id: 'hm-title-knowledge', className: 'm-0 min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Knowledge'),
        h('span', { className: CHIP_ACCENT }, 'References to canonical artifacts'), model.present ? h('span', { className: CHIP, 'data-hm-knowledge-count': '' }, model.countText) : null),
      h('p', { className: TEXT }, 'Curated, reusable guidance. Each entry points at one exact version of one canonical artifact and says why it was curated. Nothing is copied here.'),
      h('p', { className: TEXT, 'data-hm-knowledge-not-copy': '' }, model.notCopy)),
    h('p', { className: NOTE, role: 'note', 'data-hm-knowledge-provenance': '' }, model.provenanceNote),
    h('section', { className: `${CARD} flex flex-col gap-2`, 'aria-label': 'Knowledge and Drive', 'data-hm-knowledge-boundary': '' },
      h('h2', { className: 'm-0 text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Knowledge and Drive: one record, no copies'),
      h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]' },
        BOUNDARY.flatMap(([key, label]) => [h('dt', { key: `${key}-t`, className: LABEL }, label), h('dd', { key: `${key}-d`, className: 'm-0 min-w-0 break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-knowledge-boundary-row': key }, model.boundary[key])])),
      drivePath !== '' && typeof navigate === 'function' ? h('div', {}, h('button', { type: 'button', className: BTN_QUIET, 'data-hm-knowledge-open-drive': '', onClick: () => navigate(drivePath) }, 'Open Drive library')) : null),
    h('p', { className: TEXT, 'data-hm-knowledge-unconnected': '' }, 'Wiki pages, uploaded files and connected sources are not part of this build: nothing can be connected or uploaded here, and no external source is read.'),
    !model.selected.found ? h('p', { className: NOTE, role: 'alert', 'data-hm-knowledge-unknown-entry': model.selected.id }, `There is no Knowledge entry "${model.selected.id}". The entries that exist are listed below; nothing was opened.`) : null,
    !model.present ? h(DocLibraryNotice, { library, onDone: onReload, name: 'Knowledge entries' }) : null,
    model.present && model.total === 0 ? h('p', { className: `${CARD} ${TEXT}`, 'data-hm-knowledge-empty': '' }, 'No Knowledge entry is recorded. That is a real zero for the library, not an error: the canonical documents are still in Drive.') : null,
    model.groups.map(group => h('section', { key: group.label, className: 'flex min-w-0 flex-col gap-3', 'aria-label': `${group.label} entries`, 'data-hm-knowledge-group': group.label },
      h('h2', { className: 'm-0 text-base font-semibold text-slate-900 dark:text-slate-100' }, `${group.label} (${group.entries.length})`),
      h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-3 p-0' }, group.entries.map(entry => h(EntryRow, { key: entry.key, entry, viewer, selected: model.selected.id === entry.id }))))),
    viewer.element)
}
