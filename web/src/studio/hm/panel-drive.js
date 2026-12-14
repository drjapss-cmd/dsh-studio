/* More -> Drive (proposed global-library destination, route /w/:ws/l/:loc/drive): the broad library of CANONICAL artifact records, ONE row per artifact, over the same records that
   Project -> Artifacts, the cards, Decisions, runs and Chat open (P03A section 4, "Future Drive boundary").

   Drive here is local canonical records only: no external Drive connection, no upload, no second source of truth. Ids, versions, hashes and links stay in the shared control plane
   (doc-links.js reads them from `/state`); a row opens the exact version through the same detail view as every other surface (doc-views.js). Knowledge references these ids and
   keeps no copy.

   Rendering only: every row and sentence comes from doc-model.js (driveModel). No BoardUI import (h / React come from client()), so Node renders it with react-dom/server.
   Props: { route, navigate, state?, onReload? }. Without `state` it reads the shared in-memory mirror of the last `/state` (doc-views.js docLibraryStore). */

import { client } from '../context.js'
import { DocLibraryNotice, DocOpenButton, useDocLibrary, useDocViewer } from './doc-views.js'
import { DOC_REFERENCE_ONLY, driveModel } from './doc-model.js'

const PAGE = 'mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6'
const CARD = 'min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm'
const TEXT = 'm-0 min-w-0 break-words text-sm text-slate-700 dark:text-slate-300'
const SMALL = 'm-0 min-w-0 break-words text-xs text-slate-600 dark:text-slate-300'
const CODE = 'min-w-0 break-all font-mono text-xs text-slate-800 dark:text-slate-200'
const CHIP = 'inline-flex min-h-6 items-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300'
const CHIP_ACCENT = 'inline-flex min-h-6 items-center rounded-full border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950 px-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300'
const CHIP_WARN = 'inline-flex min-h-6 items-center rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200'
const CHIP_ALERT = 'inline-flex min-h-6 items-center rounded-full border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300'
const NOTE = 'min-w-0 break-words rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200'
const LABEL = 'text-xs font-semibold text-slate-500 dark:text-slate-400'

const BOUNDARY = Object.freeze([['drive', 'Drive'], ['knowledge', 'Knowledge'], ['project', 'Project → Artifacts'], ['card', 'A card'], ['placement', 'Placement']])

function DriveRow({ row, viewer }) {
  const { h } = client()
  const tone = row.state.tone === 'alert' ? CHIP_ALERT : row.state.tone === 'warn' ? CHIP_WARN : CHIP
  return h('li', { className: `${CARD} flex flex-col gap-3`, 'data-hm-drive-row': row.artifactId, 'data-hm-drive-address': row.address },
    h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
      h('h2', { className: 'm-0 min-w-0 break-words text-base font-semibold text-slate-900 dark:text-slate-100' }, row.title),
      h('span', { className: CHIP_ACCENT }, row.typeLabel), h('span', { className: CHIP, 'data-hm-drive-version': row.version }, row.version),
      row.state.id === 'current' ? null : h('span', { className: tone, 'data-hm-drive-state': row.state.id }, row.state.text),
      row.referenceOnly ? h('span', { className: CHIP_WARN, 'data-hm-doc-reference-only': '' }, DOC_REFERENCE_ONLY) : null,
      row.provenance !== '' ? h('span', { className: CHIP, 'data-hm-doc-provenance': '' }, row.provenance) : null),
    h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2' },
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Artifact'), h('dd', { className: 'm-0' }, h('code', { className: CODE }, row.address))),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Hash'), h('dd', { className: 'm-0', 'data-hm-drive-hash': row.hash12 }, h('code', { className: CODE }, `sha256 ${row.hash12}`))),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Source'), h('dd', { className: 'm-0 break-all text-xs text-slate-800 dark:text-slate-200', 'data-hm-drive-source': '' }, row.source)),
      h('div', { className: 'min-w-0' }, h('dt', { className: LABEL }, 'Versions'), h('dd', { className: 'm-0 text-sm text-slate-900 dark:text-slate-100' }, `${row.versions} registered`)),
      h('div', { className: 'min-w-0 sm:col-span-2' }, h('dt', { className: LABEL }, 'Linked records'),
        h('dd', { className: 'm-0 text-sm text-slate-900 dark:text-slate-100', 'data-hm-drive-counts': String(row.counts.total) }, `${row.countsText}${row.projects > 0 ? ` · ${row.projects} project${row.projects === 1 ? '' : 's'}` : ''}`))),
    h('div', {}, h(DocOpenButton, { viewer, input: row.ref, hook: row.address, label: `Open ${row.title}, ${row.version}, sha256 ${row.hash12}` })))
}

/** The global library: the SAME canonical records as every other surface, one row per artifact. */
export function DrivePage({ route, navigate, state, onReload }) {
  const { h } = client()
  const library = useDocLibrary(state)
  const viewer = useDocViewer({ library, route, navigate })
  const model = driveModel(library)
  return h('section', { className: PAGE, 'data-hm-drive-page': model.status, 'data-hm-drive-total': String(model.total), 'aria-labelledby': 'hm-title-drive' },
    h('header', { className: 'flex min-w-0 flex-col gap-2' },
      h('div', { className: 'flex min-w-0 flex-wrap items-center gap-2' },
        h('h1', { id: 'hm-title-drive', className: 'm-0 min-w-0 break-words text-xl font-semibold text-slate-900 dark:text-slate-100' }, 'Drive'),
        h('span', { className: CHIP_ACCENT }, 'Local canonical records'), model.present ? h('span', { className: CHIP, 'data-hm-drive-count': '' }, model.countText) : null),
      h('p', { className: TEXT }, 'The global library of canonical artifacts. Each row is one artifact; opening it shows the exact version, its hash, its source and every record that links to it. No external Drive is connected and nothing is uploaded here.')),
    h('p', { className: NOTE, role: 'note', 'data-hm-drive-provenance': '' }, model.provenanceNote),
    h('section', { className: `${CARD} flex flex-col gap-2`, 'aria-label': 'Drive and Knowledge', 'data-hm-drive-boundary': '' },
      h('h2', { className: 'm-0 text-sm font-semibold text-slate-800 dark:text-slate-200' }, 'Drive and Knowledge: one record, no copies'),
      h('dl', { className: 'm-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]' },
        BOUNDARY.flatMap(([key, label]) => [h('dt', { key: `${key}-t`, className: LABEL }, label), h('dd', { key: `${key}-d`, className: 'm-0 min-w-0 break-words text-sm text-slate-800 dark:text-slate-200', 'data-hm-drive-boundary-row': key }, model.boundary[key])]))),
    !model.present ? h(DocLibraryNotice, { library, onDone: onReload, name: 'Drive documents' }) : null,
    model.present && model.rows.length === 0 ? h('p', { className: `${CARD} ${TEXT}`, 'data-hm-drive-empty': '' }, 'The canonical library is registered but holds no artifact.') : null,
    model.rows.length > 0 ? h('ul', { className: 'm-0 flex min-w-0 list-none flex-col gap-3 p-0', 'aria-label': 'Canonical artifacts', 'data-hm-drive-list': String(model.rows.length) }, model.rows.map(row => h(DriveRow, { key: row.key, row, viewer }))) : null,
    viewer.element)
}
