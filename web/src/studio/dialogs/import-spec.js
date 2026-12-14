/* Import Spec (.md / .zip) dialog.
 *
 * One file at a time: pick a file -> dry-run POST /spec/import renders a PREVIEW table (one row per card, resolved
 * against the Job / Agent registry) -> "Import N cards" runs the same request with dryRun:false.
 * Shell, field components and keyboard rules follow dialogs/new-task.js (overlay + card, Escape / backdrop close).
 */
import { Button } from '../../boardui/index'
import { client } from '../context.js'

const OVERLAY = 'fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-6'
const OVERLAY_STYLE = {
  top: 'max(env(titlebar-area-height, 0px), var(--ds-titlebar-floor, 0px))',
  WebkitAppRegion: 'no-drag',
}
const CARD = 'flex max-h-[min(90vh,860px)] w-[min(1180px,96vw)] flex-col gap-4 overflow-auto rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-xl'
const HEAD = 'text-title-3-semibold text-text-primary'
const FIELD = 'flex min-w-0 flex-col gap-1'
const LABEL = 'text-caption-2-medium text-text-secondary'
const HINT = 'text-caption-1-regular text-text-tertiary'
const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2'
const FULL = 'sm:col-span-2'
const FOOT = 'flex items-center gap-3 pt-1'
const BANNER = 'rounded-lg border border-separator-border bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary'
const BANNER_WARN = 'rounded-lg bg-status-yellow-background px-3 py-2 text-caption-1-regular text-status-yellow-text'
const ERROR = 'rounded-lg bg-status-rose-background px-3 py-2 text-caption-1-regular text-status-rose-text'
const TH = 'whitespace-nowrap border-b border-separator-border px-2 py-1 text-left text-caption-2-medium text-text-secondary'
const TD = 'border-b border-separator-border px-2 py-1 align-top text-caption-1-regular text-text-primary'
const CHIP_WARN = 'inline-flex rounded-md bg-status-yellow-background px-1.5 py-0.5 text-caption-1-medium text-status-yellow-text'
const CHIP_BAD = 'inline-flex rounded-md bg-status-rose-background px-1.5 py-0.5 text-caption-1-medium text-status-rose-text'
const CHIP_OK = 'inline-flex rounded-md bg-status-lime-background px-1.5 py-0.5 text-caption-1-medium text-status-lime-text'
const CHIP_DUP = 'inline-flex rounded-md bg-background-tertiary-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary'
const FILE_INPUT = 'block w-full cursor-pointer text-caption-1-regular text-text-primary file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-separator-border file:bg-background-secondary-default file:px-3 file:py-1'

export const SPEC_MAX_BYTES = 1.4 * 1024 * 1024
const ACCEPT = '.md,.markdown,.txt,.zip'
const DOMAINS = ['Software', 'Marketing']

/** ArrayBuffer -> base64 in chunks (String.fromCharCode.apply overflows the stack on big buffers). */
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function readFile(file) {
  const isZip = /\.zip$/i.test(file.name)
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the file.'))
    reader.onload = () => resolve(isZip ? { base64: toBase64(reader.result) } : { text: String(reader.result ?? '') })
    if (isZip) reader.readAsArrayBuffer(file)
    else reader.readAsText(file)
  })
}

export function ImportSpecDialog({ state, onClose, onImported }) {
  const { h, React, api, toast, SelectField, CheckField } = client()
  const projects = state?.config?.projects ?? []
  const columnLabel = React.useMemo(() => {
    const map = new Map()
    for (const column of state?.statuses ?? []) map.set(column.id, column.label)
    return id => map.get(id) ?? id
  }, [state?.statuses])
  const [upload, setUpload] = React.useState(null) // { name, text? | base64? }
  const [project, setProject] = React.useState(projects.length === 1 ? projects[0].id : '')
  const [domain, setDomain] = React.useState('')
  const [historical, setHistorical] = React.useState(false)
  const [force, setForce] = React.useState(false)
  const [preview, setPreview] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const seq = React.useRef(0)
  const fileRef = React.useRef(null)
  const cardRef = React.useRef(null)
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose

  /* Escape closes; focus returns to whatever opened the dialog. */
  React.useEffect(() => {
    const opener = document.activeElement
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); onCloseRef.current() } }
    document.addEventListener('keydown', onKey, true)
    if (fileRef.current !== null) fileRef.current.focus()
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (opener !== null && typeof opener.focus === 'function' && document.contains(opener)) opener.focus()
    }
  }, [])

  const body = React.useCallback((dryRun) => ({
    name: upload.name,
    ...(upload.base64 !== undefined ? { base64: upload.base64 } : { text: upload.text }),
    project, domain, historical, force, dryRun,
  }), [upload, project, domain, historical, force])

  /* Re-run the dry run whenever the file or an option that changes the plan changes. `force` only affects the count. */
  React.useEffect(() => {
    if (upload === null) return
    const mine = ++seq.current
    setLoading(true); setError(null)
    api('/spec/import', { name: upload.name, ...(upload.base64 !== undefined ? { base64: upload.base64 } : { text: upload.text }), project, domain, historical, dryRun: true })
      .then(result => { if (mine === seq.current) setPreview(result) })
      .catch(cause => { if (mine === seq.current) { setPreview(null); setError(cause?.payload?.message ?? (cause instanceof Error ? cause.message : String(cause))) } })
      .finally(() => { if (mine === seq.current) setLoading(false) })
  }, [upload, project, domain, historical])

  const pickFile = async event => {
    const file = event.target.files?.[0]
    seq.current += 1
    setPreview(null); setError(null); setUpload(null)
    if (file === undefined) return
    if (file.size > SPEC_MAX_BYTES) { setError(`"${file.name}" is ${(file.size / 1048576).toFixed(2)} MB; the limit is about 1.4 MB. Split the spec into smaller files.`); return }
    if (!/\.(md|markdown|txt|zip)$/i.test(file.name)) { setError('Unsupported file type. Choose a .md, .markdown, .txt or .zip file.'); return }
    try { setUpload({ name: file.name, ...(await readFile(file)) }) } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }

  const items = preview?.items ?? []
  /* The dry run asks the same validators apply uses (placement, relations, the PHI screen): a refused card is never counted as importable. */
  const importable = items.filter(item => item.verdict !== 'refused' && (item.duplicate === null || force)).length
  const counts = preview?.counts ?? null
  const screen = preview?.screen ?? { status: 'not_required' }
  const canApply = preview?.can_apply !== false
  const skippedCount = items.filter(item => item.duplicate !== null && !force).length
  const hasDuplicates = items.some(item => item.duplicate !== null)

  const submit = async () => {
    if (upload === null || importable === 0) return
    setBusy(true); setError(null)
    try {
      const result = await api('/spec/import', body(false))
      const created = Number(result.created ?? (result.results ?? []).filter(item => item.skipped !== true).length)
      const skipped = Number(result.skipped ?? (result.results ?? []).filter(item => item.skipped === true).length)
      toast(`Imported ${created} cards (${skipped} skipped)`)
      if (typeof onImported === 'function') await onImported()
      onClose()
    } catch (cause) { setError(cause?.payload?.message ?? (cause instanceof Error ? cause.message : String(cause))) } finally { setBusy(false) }
  }

  const depthOf = item => {
    let depth = 0
    let key = item.parent_key
    const seen = new Set()
    while (key !== '' && key !== undefined && !seen.has(key)) {
      seen.add(key)
      const parent = items.find(other => other.key === key)
      if (parent === undefined) break
      depth += 1
      key = parent.parent_key
    }
    return depth
  }

  const fieldOf = (label, control, hint) => h('div', { className: FIELD }, h('div', { className: LABEL }, label), control, hint ? h('div', { className: HINT }, hint) : null)
  const gate = preview?.gate

  const table = items.length === 0 ? null : h('div', { className: 'overflow-auto rounded-lg border border-separator-border', 'data-import-preview': '' },
    h('table', { className: 'w-full min-w-[980px] border-collapse', 'aria-label': 'Import preview' },
      h('thead', null, h('tr', null,
        ['Title', 'Result', 'Type', 'Domain', 'Priority', 'Initial column', 'Why', 'Job · Lane', 'Agent · model', 'AC', 'Deliv.', 'Context ref', 'Notes']
          .map(title => h('th', { key: title, scope: 'col', className: TH }, title)))),
      h('tbody', null, items.map((item, index) => {
        const depth = depthOf(item)
        const dup = item.duplicate
        const dupLabel = dup === null ? '' : (dup.inFile ? 'duplicate in file' : `duplicate${dup.code ? ` of ${dup.code}` : ''}`)
        const skipped = dup !== null && !force
        return h('tr', { key: `${item.key}:${index}`, className: skipped ? 'opacity-60' : '', 'data-import-row': item.key },
          h('td', { className: TD + ' min-w-[200px]', style: { paddingLeft: 8 + depth * 16 } },
            depth > 0 ? h('span', { className: 'mr-1 text-text-tertiary', 'aria-hidden': 'true' }, '↳') : null,
            h('span', { className: 'font-medium' }, item.title),
            item.parent_existing ? h('div', { className: HINT }, `under existing ${item.parent_existing}`) : null,
            item.historical ? h('div', { className: HINT }, 'historical') : null),
          h('td', { className: TD + ' min-w-[200px]', 'data-import-verdict': item.verdict ?? 'ok' },
            item.verdict === 'refused'
              ? h('div', { className: 'flex flex-col items-start gap-1' }, h('span', { className: CHIP_BAD }, 'Will be refused'), h('span', { className: HINT, 'data-import-refusal': '' }, item.refusal))
              : item.verdict === 'blocked'
                ? h('div', { className: 'flex flex-col items-start gap-1' }, h('span', { className: CHIP_WARN }, 'Created Blocked'), (item.dependency_problems ?? []).map((problem, pi) => h('span', { key: pi, className: HINT, 'data-import-dependency-problem': '' }, problem)))
                : item.verdict === 'skipped'
                  ? h('span', { className: CHIP_DUP }, 'Skipped (duplicate)')
                  : h('div', { className: 'flex flex-col items-start gap-1' }, h('span', { className: CHIP_OK }, 'Will be created'), (item.notes ?? []).map((note, ni) => h('span', { key: ni, className: HINT, 'data-import-note': '' }, note)))),
          h('td', { className: TD }, item.work_type),
          h('td', { className: TD }, item.domain),
          h('td', { className: TD }, item.severity ? item.severity.toUpperCase() : (item.priority ?? '')),
          h('td', { className: TD + ' whitespace-nowrap' }, columnLabel(item.column)),
          h('td', { className: TD + ' min-w-[160px]' }, item.status_reason ?? ''),
          h('td', { className: TD + ' whitespace-nowrap' }, [item.job ?? item.current_job_id, item.job_name].filter(Boolean).join(' ') || '–', h('div', { className: HINT }, item.lane ?? item.execution_lane ?? '')),
          h('td', { className: TD + ' min-w-[140px]' },
            item.agent ? h('div', null, item.agent.id) : h('div', { className: HINT }, 'no agent'),
            item.model ? h('div', { className: HINT }, `${item.model.primary || '–'} / ${item.model.fallback || '–'}`) : null),
          h('td', { className: TD + ' text-center tabular-nums' }, String((item.acceptance_criteria ?? []).length)),
          h('td', { className: TD + ' text-center tabular-nums' }, String((item.deliverables ?? []).length)),
          h('td', { className: TD + ' min-w-[140px] break-all font-mono' }, item.context_index_ref || '–'),
          h('td', { className: TD + ' min-w-[200px]' },
            h('div', { className: 'flex flex-col items-start gap-1' },
              dup !== null ? h('span', { className: CHIP_DUP, 'data-import-duplicate': '' }, dupLabel) : null,
              (item.warnings ?? []).map((warning, wi) => h('span', { key: wi, className: CHIP_WARN, 'data-import-warning': '' }, warning)))),
        )
      }))))

  return h('div', { className: OVERLAY, style: OVERLAY_STYLE, 'data-dialog': 'import-spec', onClick: event => { if (event.target === event.currentTarget) onClose() } },
    h('div', { ref: cardRef, className: CARD, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Import spec', 'data-dialog-card': '' },
      h('h3', { className: HEAD }, 'Import Spec (.md / .zip)'),
      h('div', { className: GRID },
        h('div', { className: FIELD + ' ' + FULL },
          h('label', { className: LABEL, htmlFor: 'import-spec-file' }, 'Spec file'),
          h('input', { id: 'import-spec-file', ref: fileRef, type: 'file', accept: ACCEPT, className: FILE_INPUT, 'data-import-file': '', onChange: event => void pickFile(event) }),
          h('div', { className: HINT }, 'One .md / .markdown / .txt file, or a .zip (every .md inside is read). Up to about 1.4 MB. See docs/spec-import.md for the format.')),
        projects.length === 0 ? null : fieldOf('Project (optional)', h(SelectField, { 'aria-label': 'Project', value: project, onChange: event => setProject(event.target.value) },
          h('option', { value: '' }, 'Not in any project'),
          projects.map(item => h('option', { key: item.id, value: item.id }, `${item.key ? `${item.key} · ` : ''}${item.name}`)))),
        fieldOf('Default domain (optional)', h(SelectField, { 'aria-label': 'Default domain', value: domain, onChange: event => setDomain(event.target.value) },
          h('option', { value: '' }, 'From the file (default Software)'),
          DOMAINS.map(item => h('option', { key: item, value: item }, item))), 'Used for cards that do not set their own domain.'),
        h('div', { className: FIELD + ' ' + FULL },
          h(CheckField, { checked: historical, onChange: event => setHistorical(event.target.checked), 'data-import-historical': '' }, 'Mark all as historical / archived (imports as Done and keeps run/proof fields)')),
      ),
      h('div', { className: BANNER }, 'No model needs to be selected: each card\'s Agent and its primary / fallback model are resolved from the Job / Agent registry. Run / proof fields in the file (run_id, claimed_at, evidence_ref, reviewed_by, revision_count) are ignored unless the card is historical.'),
      loading ? h('div', { className: HINT, role: 'status' }, 'Reading the spec…') : null,
      gate === undefined ? null : h('div', { className: BANNER, role: 'status', 'data-import-gate': gate },
        gate === 'off' ? 'Design Gate is OFF: complete cards go to Pending Development' : 'Design Gate is ON: cards start at Pending Clarification',
        ' (incomplete or high-risk cards always start at Pending Clarification).'),
      (preview?.warnings ?? []).length > 0
        ? h('div', { className: BANNER_WARN, role: 'status', 'data-import-warnings': '' },
          preview.warnings.map((warning, index) => h('div', { key: index }, warning)))
        : null,
      counts === null ? null : h('div', { className: counts.refused > 0 || counts.blocked > 0 ? BANNER_WARN : BANNER, role: 'status', 'data-import-counts': '' },
        `${counts.ok} will be created · ${counts.blocked} created Blocked (a dependency could not be kept) · ${counts.refused} will be refused${counts.skipped > 0 ? ` · ${counts.skipped} skipped` : ''}. Nothing has been written yet.`),
      screen.status === 'refused' ? h('div', { className: ERROR, role: 'alert', 'data-import-screen': 'refused' }, `Import would be refused: ${screen.message}`) : null,
      screen.status === 'clean' ? h('div', { className: BANNER, role: 'status', 'data-import-screen': 'clean' }, 'The PHI screen found nothing in this upload.') : null,
      table,
      hasDuplicates
        ? h('div', { className: FIELD },
          h(CheckField, { checked: force, onChange: event => setForce(event.target.checked), 'data-import-force': '' }, 'Import duplicates anyway'),
          h('div', { className: HINT }, 'Duplicates (same file, parent and title already imported) are skipped unless this is ticked.'))
        : null,
      error !== null ? h('div', { className: ERROR, role: 'alert', 'data-import-error': '' }, error) : null,
      h('div', { className: FOOT },
        preview !== null && skippedCount > 0 ? h('span', { className: HINT }, `${skippedCount} duplicate${skippedCount === 1 ? '' : 's'} will be skipped`) : null,
        h('div', { className: 'flex-1' }),
        h(Button, { variant: 'secondary', size: 'sm', 'data-action': 'cancel', onClick: onClose }, 'Cancel'),
        h(Button, { variant: 'primary', size: 'sm', 'data-action': 'submit', disabled: busy || loading || preview === null || importable === 0 || !canApply, title: canApply ? undefined : 'The PHI screen refused this upload; fix it and choose the file again', onClick: () => void submit() },
          busy ? 'Importing…' : `Import ${importable} card${importable === 1 ? '' : 's'}`),
      ),
    ),
  )
}
