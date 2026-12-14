// Spec Importer: turn a structured Markdown spec (or the .md files of a .zip) into v8 cards.
//
//   parseSpecFile(text, file)  → card drafts            (pure)
//   planImport(drafts, ctx)    → resolved plan items    (pure: job, lane, models, status, dedupe, warnings)
//   applyImport(store, plan, deps) → creates the cards (the only part that writes)
//
// Format (see docs/spec-import.md): a card is a heading "Card: <title>" (or "CARD-102 — <title>"); `- key: value` lines
// under it are its fields; "### Acceptance Criteria", "### Deliverables", "### Boundaries" are its sections; a deeper
// card heading is a sub-card whose parent is the enclosing card. Runtime / proof fields are NEVER imported unless the
// card is explicitly marked historical / archived.

import { createHash } from 'node:crypto'
import { normalizeLane, DEPENDENCY_TYPES, WORK_TYPES } from './v8-contract.js'
import { checkDependencies, childTypeFor, parentAllowed } from './card-graph.js'
import { resolveRelationPatch } from './card-relations.js'
import { normalizePatch } from './domain.js'
import { roleIdsOf } from './roles.js'
import { nextCodeForTask } from './task-code.js'
import { findDomain } from './domains.js'
import { cardSha256, preflight, resolveJob, resolveProfile, modelForRun, riskOf, routeLane, sanitizeAcceptanceCriteria, sanitizeBoundaries } from './v8-card.js'
import { readZipTextFiles } from './zip-read.js'

export const MAX_CARDS_PER_IMPORT = 60
const CARD_WORD = /^(card|task|feature|bug|subtask|sub-task|requirement|story|research|marketing)\s*[:\-–—]\s*(.+)$/i
const CARD_ID = /^([A-Z][A-Z0-9]{1,10}-\d+[A-Za-z]?)\s*[:\-–—]\s*(.+)$/
const SECTION_ALIASES = {
  goal: ['goal', 'card goal', 'objective', 'outcome'],
  deliverables: ['deliverables', 'deliverable', 'outputs'],
  acceptance: ['acceptance criteria', 'acceptance', 'acceptance criteria (pass/fail)', 'criteria'],
  boundaries: ['boundaries', 'boundaries (always / ask / never)', 'always / ask / never'],
  context: ['context', 'notes', 'background'],
}
const HISTORICAL = /^(historical|archived|archive|done|completed|shipped)$/i

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
const clean = (value, max) => String(value ?? '').trim().slice(0, max)

function normalizeKey(raw) {
  return String(raw).toLowerCase().replace(/\*|`/g, '').replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, '')
}

/** `---\nkey: value\n---` at the top of a file (defaults for every card in it). */
export function parseFrontMatter(text) {
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(String(text ?? ''))
  if (match === null) return { data: {}, body: String(text ?? '') }
  const data = {}
  for (const line of match[1].split('\n')) {
    const kv = /^\s*([A-Za-z_][\w -]*)\s*:\s*(.*)$/.exec(line)
    if (kv !== null) data[normalizeKey(kv[1])] = kv[2].trim().replace(/^["']|["']$/g, '')
  }
  return { data, body: String(text).slice(match[0].length) }
}

function listValues(lines) {
  const out = []
  for (const line of lines) {
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*\S)\s*$/.exec(line)
    if (item !== null) out.push(item[1].replace(/^\[[ xX]\]\s*/, ''))
    else if (line.trim() !== '' && out.length > 0 && /^\s{2,}\S/.test(line)) out[out.length - 1] += ` ${line.trim()}` // wrapped line
  }
  return out
}

function sectionKind(title) {
  const lower = title.toLowerCase().replace(/[:*`]/g, '').trim()
  return Object.entries(SECTION_ALIASES).find(([, names]) => names.includes(lower))?.[0] ?? ''
}

/** Parse one Markdown file into card drafts (flat list; children point at their parent through `parent_key`). */
export function parseSpecFile(rawText, file = 'spec.md') {
  const { data: defaults, body } = parseFrontMatter(rawText)
  const lines = body.split('\n')
  const headings = []
  let fence = false
  lines.forEach((line, index) => {
    if (/^```/.test(line)) fence = !fence
    const match = fence ? null : /^(#{1,6})\s+(.*\S)\s*$/.exec(line)
    if (match !== null) headings.push({ index, level: match[1].length, title: match[2].trim() })
  })

  const cards = []
  const warnings = []
  // 1. card headings
  const isCardHeading = heading => CARD_WORD.test(heading.title) || CARD_ID.test(heading.title)
  let cardHeadings = headings.filter(isCardHeading)
  let singleCard = false
  if (cardHeadings.length === 0) {
    // Whole file = one card, titled by the first heading (or the file name).
    const first = headings[0]
    cardHeadings = [{ index: first?.index ?? 0, level: first?.level ?? 1, title: first?.title ?? file.replace(/^.*\//, '').replace(/\.md$/i, ''), implicit: true }]
    singleCard = true
  }

  const stack = []
  cardHeadings.forEach((heading, ci) => {
    const next = headings.find(item => item.index > heading.index && isCardHeading(item) && item.level <= heading.level)
    const nextAny = cardHeadings[ci + 1]
    // The card body runs to the next card heading (child cards are parsed on their own).
    const end = nextAny === undefined ? lines.length : nextAny.index
    void next
    while (stack.length > 0 && stack.at(-1).level >= heading.level) stack.pop()
    const parent = stack.at(-1)
    // "CARD-102 - Title" is an id heading even though "CARD" is also a type word: try the id form first.
    const idMatch = heading.implicit === true ? null : CARD_ID.exec(heading.title)
    const wordMatch = heading.implicit === true || idMatch !== null ? null : CARD_WORD.exec(heading.title)
    const title = clean(wordMatch?.[2] ?? idMatch?.[2] ?? heading.title, 200)
    const draft = {
      key: idMatch?.[1] ?? `c${cards.length + 1}`,
      title,
      parent_key: parent?.key ?? '',
      fields: {},
      goal: '',
      deliverables: [],
      acceptance: [],
      boundaries: '',
      boundaryLines: [],
      warnings: [],
      source: { file, line: heading.index + 1, anchor: slug(title) },
      heading_type: wordMatch !== null && !/^card$/i.test(wordMatch[1]) ? wordMatch[1] : '',
    }
    stack.push({ key: draft.key, level: heading.level })

    // 2. fields (before the first sub-heading) and sections (the headings inside the card)
    const inner = headings.filter(item => item.index > heading.index && item.index < end && !isCardHeading(item))
    const firstSub = inner[0]?.index ?? end
    const head = lines.slice(heading.index + 1, firstSub)
    const proseGoal = []
    for (const line of head) {
      const kv = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?([A-Za-z][\w /()-]{0,40}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*?)\s*$/.exec(line)
      if (kv !== null && kv[2] !== '' && !/^https?$/i.test(kv[1])) {
        const key = normalizeKey(kv[1])
        draft.fields[key] = kv[2].replace(/^\*\*|\*\*$/g, '').trim()
      } else if (line.trim() !== '' && !/^\s*[-*+]\s+\S+\s*:\s*$/.test(line)) proseGoal.push(line.trim())
    }
    inner.forEach((section, si) => {
      const stop = inner[si + 1]?.index ?? end
      const kind = sectionKind(section.title)
      const sectionLines = lines.slice(section.index + 1, stop)
      if (kind === 'goal') draft.goal = sectionLines.map(line => line.trim()).filter(Boolean).join(' ')
      else if (kind === 'deliverables') draft.deliverables.push(...listValues(sectionLines))
      else if (kind === 'acceptance') draft.acceptance.push(...listValues(sectionLines))
      else if (kind === 'boundaries') draft.boundaryLines.push(...listValues(sectionLines))
    })
    if (draft.goal === '') draft.goal = draft.fields.goal ?? draft.fields.card_goal ?? draft.fields.objective ?? (singleCard || proseGoal.length > 0 ? proseGoal.join(' ').slice(0, 600) : '')
    if (draft.fields.acceptance_criteria !== undefined && draft.acceptance.length === 0) draft.acceptance.push(...draft.fields.acceptance_criteria.split(/;\s*|\s\|\s/).filter(Boolean))
    if (draft.fields.deliverables !== undefined && draft.deliverables.length === 0) draft.deliverables.push(...draft.fields.deliverables.split(/;\s*|\s\|\s/).filter(Boolean))
    draft.boundaries = [...draft.boundaryLines, draft.fields.boundaries ?? ''].filter(Boolean).join('. ')
    for (const key of ['always', 'ask', 'never']) if (draft.fields[key] !== undefined && !new RegExp(`${key}\\s*:`, 'i').test(draft.boundaries)) draft.boundaries += `${draft.boundaries ? '. ' : ''}${key[0].toUpperCase()}${key.slice(1)}: ${draft.fields[key]}`
    // An explicit `- id: X` field names the card when the heading did not (children refer to it with `parent: X`).
    if (idMatch === null && clean(draft.fields.id, 40) !== '') { draft.key = clean(draft.fields.id, 40); stack.at(-1).key = draft.key }
    draft.defaults = defaults
    cards.push(draft)
  })
  if (cards.length > MAX_CARDS_PER_IMPORT) warnings.push(`${file}: more than ${MAX_CARDS_PER_IMPORT} cards; only the first ${MAX_CARDS_PER_IMPORT} are imported`)
  return { cards: cards.slice(0, MAX_CARDS_PER_IMPORT), warnings }
}

/** A .md file or a .zip (buffer) → card drafts from every Markdown file. */
export function parseSpecUpload({ name = 'spec.md', text = null, buffer = null }) {
  const warnings = []
  const drafts = []
  const files = []
  if (buffer !== null && /\.zip$/i.test(name)) {
    const zip = readZipTextFiles(buffer)
    if (!zip.ok) return { ok: false, error: zip.error }
    for (const skipped of zip.skipped) warnings.push(`Skipped ${skipped}`)
    if (zip.files.length === 0) return { ok: false, error: 'No .md files were found in the archive.' }
    files.push(...zip.files)
  } else {
    const content = text ?? (buffer === null ? '' : buffer.toString('utf8'))
    if (String(content).trim() === '') return { ok: false, error: 'The file is empty.' }
    files.push({ name, text: String(content).replace(/^\uFEFF/, '') })
  }
  for (const file of files) {
    const parsed = parseSpecFile(file.text, file.name)
    parsed.cards.forEach(card => drafts.push({ ...card, key: files.length > 1 ? `${file.name}::${card.key}` : card.key, parent_key: card.parent_key === '' ? '' : (files.length > 1 ? `${file.name}::${card.parent_key}` : card.parent_key) }))
    warnings.push(...parsed.warnings)
  }
  if (drafts.length === 0) return { ok: false, error: 'No cards were found. Start each card with a heading like "## Card: Title".' }
  if (drafts.length > MAX_CARDS_PER_IMPORT) { warnings.push(`Only the first ${MAX_CARDS_PER_IMPORT} cards are imported.`); drafts.length = MAX_CARDS_PER_IMPORT }
  return { ok: true, drafts, warnings, files: files.map(file => file.name), text: files.map(file => file.text).join('\n') }
}

/* ── Normalisation helpers ───────────────────────────────────────────────── */

const WORK_TYPE_ALIASES = {
  feature: 'Feature', story: 'Feature', epic: 'Feature', bug: 'Bug', defect: 'Bug', task: 'Task', subtask: 'Subtask', 'sub-task': 'Subtask',
  research: 'Research', spike: 'Research', marketing: 'Marketing', requirement: 'Requirement / Subtask', 'requirement / subtask': 'Requirement / Subtask',
}

function pickWorkType(draft, domain) {
  const raw = String(draft.fields.work_type ?? draft.fields.type ?? draft.heading_type ?? draft.defaults.work_type ?? '').trim().toLowerCase()
  const mapped = WORK_TYPE_ALIASES[raw] ?? WORK_TYPES.find(item => item.toLowerCase() === raw)
  // v8 nesting: a Software sub-card is a "Requirement / Subtask"; "Subtask" is the Marketing form.
  if (mapped === 'Subtask' && domain === 'Software') return 'Requirement / Subtask'
  if (mapped !== undefined) return mapped
  if (draft.parent_key !== '') return domain === 'Marketing' ? 'Subtask' : 'Requirement / Subtask'
  return domain === 'Marketing' ? 'Task' : 'Feature'
}

/** P0..P3 / urgent|normal|relaxed → the card's priority; bugs also get a severity. */
export function normalizePriority(value, workType) {
  const raw = String(value ?? '').trim().toLowerCase()
  const p = /^p?([0-3])$/.exec(raw)
  const level = p !== null ? Number(p[1]) : ({ urgent: 0, critical: 0, high: 0, normal: 1, medium: 1, relaxed: 3, low: 2 }[raw] ?? 1)
  return { priority: level === 0 ? 'urgent' : level === 1 ? 'normal' : 'relaxed', severity: workType === 'Bug' ? `p${level}` : '' }
}

const TYPE_FOR_WORK = { Epic: 'epic', Feature: 'feature', Story: 'story', 'Requirement / Subtask': 'task', Bug: 'bug', Task: 'task', Subtask: 'task', Spike: 'spike', Research: 'spike', Marketing: 'task' }

export function importKeyFor(file, title, parentTitle = '') {
  return createHash('sha256').update(`${file}\n${parentTitle}\n${title}`.toLowerCase()).digest('hex').slice(0, 24)
}

/* ── Planning ────────────────────────────────────────────────────────────── */

/**
 * Resolve every draft against the live configuration. Nothing is written.
 *  - Initial column: Design Gate OFF → "Pending Development" (dev_ready); ON → "Pending Clarification" (clarify).
 *    An incomplete brief (no goal / acceptance criteria) or a high-risk card is always placed in Pending Clarification
 *    with a warning: it cannot pass the pre-flight, so it must not reach a builder.
 *  - Job, lane and the primary/fallback model come from the Job / Agent registry; nobody picks a model on import.
 *  - Runtime / proof fields stay empty unless the card is explicitly historical / archived.
 */
export function planImport(drafts, { config, tasks = [], options = {} }) {
  const gateOn = config.design?.enabled === true
  const v8cfg = config.v8
  const byKey = new Map(drafts.map(draft => [draft.key, draft]))
  const items = []
  const existingByKey = new Map()
  for (const task of tasks) if (task.importKey) existingByKey.set(task.importKey, task)
  const seenKeys = new Set()
  for (const draft of drafts) {
    const warnings = [...draft.warnings]
    const f = draft.fields
    const defaults = draft.defaults ?? {}
    const pick = (...names) => { for (const name of names) { if (f[name] !== undefined && f[name] !== '') return f[name] } for (const name of names) { if (defaults[name] !== undefined && defaults[name] !== '') return defaults[name] } return '' }
    // Domains come from Settings -> Domains. An unknown or archived one is not created silently: the card is imported without a domain and says why.
    const domainRaw = pick('domain') || options.domain || ''
    const registry = (config.domains ?? []).filter(entry => entry.status !== 'archived')
    const known = findDomain(registry, domainRaw)
    const domain = known?.name ?? (domainRaw === '' ? (findDomain(registry, 'Software')?.name ?? '') : '')
    if (domainRaw !== '' && known === undefined) warnings.push(`Unknown or archived domain "${domainRaw}" (add it in Settings -> Domains); the card is imported without a domain`)
    const workType = pickWorkType(draft, domain)
    const { priority, severity } = normalizePriority(pick('priority', 'severity'), workType)
    const statusField = String(f.status ?? defaults.status ?? '').trim()
    const historical = options.historical === true || HISTORICAL.test(statusField) || /^(true|yes|1)$/i.test(String(f.historical ?? f.archived ?? defaults.historical ?? ''))
    const parentTitle = byKey.get(draft.parent_key)?.title ?? ''
    const importKey = importKeyFor(draft.source.file, draft.title, parentTitle)
    const duplicate = existingByKey.get(importKey) ?? null
    const duplicateInFile = seenKeys.has(importKey)
    seenKeys.add(importKey)

    const parentRefField = String(pick('parent', 'parent_card_id') ?? '').trim()
    let parent = { key: draft.parent_key, existing: '' }
    if (parent.key === '' && parentRefField !== '') {
      const local = drafts.find(other => other !== draft && (other.key === parentRefField || other.title.toLowerCase() === parentRefField.toLowerCase()))
      if (local !== undefined) parent = { key: local.key, existing: '' }
      else {
        const existing = tasks.find(task => task.id === parentRefField || task.code === parentRefField)
        if (existing !== undefined) parent = { key: '', existing: existing.id }
        else parent = { key: '', existing: '', unresolved: parentRefField } // refused later (placeItem): a card is never imported detached from a parent it named
      }
    }

    const acceptance = sanitizeAcceptanceCriteria(draft.acceptance)
    const boundaries = sanitizeBoundaries(draft.boundaries)
    const contextTags = String(pick('context_tags', 'tags')).split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 20)
    const contextRef = clean(pick('context_index_ref', 'context_ref', 'spec_ref'), 300) || `${draft.source.file}#§${draft.source.anchor}`
    const goal = clean(draft.goal, 600)
    if (goal === '') warnings.push('No goal: add a "Goal:" line or section so the card has one observable outcome')
    if (acceptance.length === 0) warnings.push('No acceptance criteria: add a "### Acceptance Criteria" list')

    const probe = {
      id: 'import', code: '', title: draft.title, status: 'dev_ready', domain, tags: [], blocked: null,
      v8: { card_goal: goal, acceptance_criteria: acceptance, boundaries, context_index_ref: contextRef, context_tags: contextTags, parent_card_id: '' },
    }
    const risk = riskOf(probe)
    const complete = goal !== '' && acceptance.length > 0 && (boundaries.always !== '' || boundaries.never !== '')
    if (!complete && goal !== '' && acceptance.length > 0) warnings.push('No Always / Never boundaries: they are required by the pre-flight')

    let column = gateOn ? 'clarify' : 'dev_ready'
    let reason = gateOn ? 'Design Gate is on' : 'Design Gate is off'
    if (historical) { column = 'done'; reason = 'marked historical / archived' }
    else if (!complete) { column = 'clarify'; reason = 'brief is incomplete, so it must be clarified before it can be built' }
    else if (risk === 'high' && !gateOn) { column = 'clarify'; reason = 'high-risk card (schema / auth / production / billing): needs design approval first' }

    // Job + lane + models from the registry.
    const explicitJob = String(pick('job', 'current_job_id', 'job_id')).toUpperCase()
    const jobCard = { ...probe, status: column === 'done' ? 'dev' : column, v8: { ...probe.v8, current_job_id: v8cfg.jobs.some(job => job.id === explicitJob) ? explicitJob : '' } }
    if (explicitJob !== '' && jobCard.v8.current_job_id === '') warnings.push(`Unknown job "${explicitJob}"; chosen from the registry instead`)
    const job = resolveJob(v8cfg, jobCard, config.domains)
    const profile = resolveProfile(v8cfg, job)
    const model = profile === null ? null : modelForRun(profile, 0)
    const laneField = pick('lane', 'execution_lane')
    // An explicit `lane:` wins; otherwise deterministic lane routing (risk, work type, brief size, estimate, sub-cards).
    const estimate = Number(pick('estimate', 'est_duration_min', 'est')) || 0
    const routed = routeLane({ ...probe, v8: { ...probe.v8, work_type: workType, est_duration_min: estimate, risk, execution_lane: laneField !== '' ? normalizeLane(laneField, '') : '' } }, { hasChildren: drafts.some(other => other.parent_key === draft.key) })
    const lane = routed.lane
    const dependencyType = DEPENDENCY_TYPES.find(item => item.toLowerCase() === String(pick('dependency_type')).toLowerCase()) ?? ''

    const proof = historical
      ? {
          run_id: clean(f.run_id, 60), claimed_at: Number(Date.parse(f.claimed_at ?? '')) || Number(f.claimed_at) || 0, evidence_ref: clean(f.evidence_ref, 400),
          reviewed_by: clean(f.reviewed_by, 80), revision_count: Number.isInteger(Number(f.revision_count)) && Number(f.revision_count) >= 0 ? Number(f.revision_count) : 0,
        }
      : null
    if (!historical && ['run_id', 'claimed_at', 'evidence_ref', 'reviewed_by', 'revision_count'].some(key => f[key] !== undefined)) {
      warnings.push('Run / proof fields (run_id, claimed_at, evidence_ref, reviewed_by, revision_count) are ignored: they are only imported for historical / archived cards')
    }

    items.push({
      key: draft.key,
      title: draft.title,
      work_type: workType,
      type: TYPE_FOR_WORK[workType] ?? 'dev',
      domain,
      priority,
      severity,
      parent_key: parent.key,
      parent_existing: parent.existing,
      parent_unresolved: parent.unresolved ?? '',
      card_goal: goal,
      deliverables: draft.deliverables.map(item => clean(item, 200)).filter(Boolean).slice(0, 20),
      acceptance_criteria: acceptance.map(item => item.text),
      boundaries,
      context_index_ref: contextRef,
      context_tags: contextTags,
      execution_lane: lane,
      current_job_id: job?.id ?? '',
      epic_id: clean(pick('epic', 'epic_id'), 60),
      initiative_id: clean(pick('initiative', 'initiative_id'), 60),
      wave_id: clean(pick('wave', 'wave_id', 'slice'), 60),
      release_id: clean(pick('release', 'release_id'), 60),
      depends_on: String(pick('depends_on', 'dependencies')).split(',').map(item => item.trim()).filter(Boolean).slice(0, 20),
      dependency_type: dependencyType,
      est_duration_min: Number(pick('estimate', 'est_duration_min', 'est')) || 0,
      risk,
      column,
      status_reason: reason,
      historical,
      proof,
      import_key: importKey,
      source: draft.source,
      agent: profile === null ? null : { id: profile.id, gateway: profile.gateway, primary: profile.primary, fallback: profile.fallback },
      model: model === null ? null : { gateway: model.gateway, primary: profile.primary, fallback: profile.fallback },
      job_name: job?.name ?? '',
      duplicate: duplicate === null && !duplicateInFile ? null : { of: duplicate?.id ?? '', code: duplicate?.code ?? '', inFile: duplicateInFile },
      warnings,
    })
  }
  return items
}

/** Order so a parent is always created before its children (a cycle falls back to file order, children keep no parent). */
export function creationOrder(items) {
  const byKey = new Map(items.map(item => [item.key, item]))
  const out = []
  const state = new Map()
  const visit = item => {
    if (state.get(item.key) === 'done') return
    if (state.get(item.key) === 'visiting') { item.parent_cycle = true; return }
    state.set(item.key, 'visiting')
    const parent = byKey.get(item.parent_key)
    if (parent !== undefined) visit(parent)
    state.set(item.key, 'done')
    out.push(item)
  }
  items.forEach(visit)
  return out
}

/* ── placement, input and dependency rules SHARED by the dry run and the real import ──────────────────────────────────────────────────────────────────────
   One definition each, so a preview can never say "fine" about something apply will refuse (or the other way round). */

/** Where an item lands: its type (changed to the kind the canonical matrix allows under its parent, and says so) or a refusal. `parent` = the parent card (or null). */
export function placeItem(item, parent) {
  if (item.parent_cycle === true) return { refusal: `its parent chain loops back on itself (${item.parent_key})` }
  if (item.parent_unresolved !== undefined && item.parent_unresolved !== '') return { refusal: `its parent "${item.parent_unresolved}" matches no card on the board or in this file` }
  if (parent === null || parent === undefined) return { type: item.type, notes: [] }
  if (parentAllowed(item.type, parent.type)) return { type: item.type, notes: [] }
  const fit = childTypeFor(parent.type)
  if (fit === '') return { refusal: `a ${parent.type} card cannot have children, so "${item.title}" (${item.type}) has no valid place under it` }
  return { type: fit, notes: [`type changed from ${item.type} to ${fit} to fit under "${parent.title || parent.code || parent.id}"`] }
}

/** The object handed to createTask for one item (the same in the dry run and in apply). */
export function importInput(item, { type, parentId, project = '', requirementId = '', by = 'Spec import' }) {
  return {
    title: item.title,
    type,
    status: item.column,
    priority: item.priority,
    severity: item.severity || undefined,
    domain: item.domain,
    project,
    requirementId,
    parent: parentId || undefined,
    releaseId: item.release_id || undefined,
    tags: ['imported'],
    artifacts: item.deliverables.map(title => ({ kind: 'doc', title, status: 'draft' })),
    by,
    v8: {
      work_type: item.work_type, parent_card_id: parentId || '', card_goal: item.card_goal, acceptance_criteria: item.acceptance_criteria,
      boundaries: item.boundaries, context_index_ref: item.context_index_ref, context_tags: item.context_tags, execution_lane: item.execution_lane,
      current_job_id: item.current_job_id, epic_id: item.epic_id, initiative_id: item.initiative_id, wave_id: item.wave_id,
      dependency_type: item.dependency_type, est_duration_min: item.est_duration_min, risk: item.risk,
    },
  }
}

/**
 * Resolve an item's `depends_on` references and validate the edges. NEVER silently drops one: an unresolved reference or a refused edge comes back in
 * `problems`, and the caller creates the card BLOCKED (apply) / reports it (dry run). `tasks` is the board to resolve and validate against.
 * @returns {{ ids: string[], problems: string[] }}
 */
export function dependencyOutcome(item, { keyToId, codeToId, tasks, selfId }) {
  const resolved = item.depends_on.map(ref => ({ ref, id: keyToId.get(ref) ?? codeToId.get(ref) ?? tasks.find(entry => entry.id === ref || entry.code === ref)?.id }))
  const problems = resolved.filter(entry => entry.id === undefined).map(entry => `dependency "${entry.ref}" does not match any card in this file or on the board`)
  const found = resolved.filter(entry => entry.id !== undefined).map(entry => entry.id)
  let ids = []
  if (found.length > 0) {
    // Same rules as every other write: no self-edge, no cycle, no edge to an ancestor.
    try { ids = checkDependencies(tasks, { id: selfId }, found) } catch (error) { problems.push(`dependencies refused: ${error.message}`) }
  }
  return { ids, problems }
}

const BLOCK_REASON = problems => `Import could not keep this card's dependencies: ${problems.join('; ')}. Fix them, then unblock.`.slice(0, 500)

/**
 * DRY RUN: run every item through the SAME placement and relationship validators that apply uses (placeItem -> normalizePatch -> resolveRelationPatch,
 * the function every card write ends in; then dependencyOutcome), against a virtual copy of the board that grows as cards "are created". Writes nothing.
 * Marks each item: verdict 'ok' | 'refused' | 'blocked' | 'skipped', plus refusal / notes / dependency_problems. Returns the counts.
 * Apply stays fail closed on its own (it runs the same validators for real); this only tells the person BEFORE they apply.
 */
export function validateImportPlan(items, { config, tasks = [], requirements = [], project = '', requirementId = '', force = false, by = 'Spec import' }) {
  const virtual = { config, requirements, tasks: [...tasks] }
  const requirementCode = String(requirements.find(entry => entry.id === requirementId)?.code ?? '').trim()
  const created = new Map() // key -> virtual card
  const roles = roleIdsOf(config)
  const counts = { ok: 0, refused: 0, blocked: 0, skipped: 0 }
  const ordered = creationOrder(items)
  for (const item of ordered) {
    item.notes = []
    item.refusal = ''
    item.dependency_problems = []
    if (item.duplicate !== null && force !== true) { item.verdict = 'skipped'; counts.skipped += 1; continue }
    if (item.parent_key !== '' && !created.has(item.parent_key)) {
      item.verdict = 'refused'; item.refusal = `its parent card (${item.parent_key}) in this file was not created`; counts.refused += 1; continue
    }
    const parent = item.parent_key === '' ? (item.parent_existing === '' ? null : virtual.tasks.find(entry => entry.id === item.parent_existing) ?? null) : created.get(item.parent_key)
    const placed = placeItem(item, parent)
    if (placed.refusal !== undefined) { item.verdict = 'refused'; item.refusal = placed.refusal; counts.refused += 1; continue }
    const parentId = parent?.id ?? item.parent_existing
    try {
      const patch = normalizePatch(importInput(item, { type: placed.type, parentId, project, requirementId, by }), roles)
      resolveRelationPatch(virtual, null, patch)
      // the code createTask would assign (same function, same inputs), so a depends_on that names it resolves in the preview exactly as it does in apply
      const code = nextCodeForTask(virtual.tasks, { requirementId, requirementCode, type: patch.type ?? placed.type })
      const card = { id: `virtual:${item.key}`, code, requirementId, title: item.title, type: patch.type ?? placed.type, parent: patch.parent ?? '', project, dependsOn: [], links: [], status: item.column, v8: {} }
      virtual.tasks = [card, ...virtual.tasks]
      created.set(item.key, card)
      item.notes = placed.notes
      item.verdict = 'ok'
    } catch (error) {
      item.verdict = 'refused'; item.refusal = String(error?.message ?? error).slice(0, 400); counts.refused += 1
    }
  }
  // Second pass, exactly as apply does it: dependencies need every card to exist.
  const keyToId = new Map([...created.entries()].map(([key, card]) => [key, card.id]))
  const codeToId = new Map([...created.values()].filter(card => card.code !== '').map(card => [card.code, card.id]))
  for (const item of ordered) {
    if (item.verdict !== 'ok') continue
    const { problems } = dependencyOutcome(item, { keyToId, codeToId, tasks: virtual.tasks, selfId: `virtual:${item.key}` })
    if (problems.length > 0) { item.verdict = 'blocked'; item.dependency_problems = problems; counts.blocked += 1 } else counts.ok += 1
  }
  return counts
}

/**
 * Create the cards (parents first). `deps.createTask(store, input)` is the same door the API uses, so every rule
 * (numbering, templates, PHI intake screen, v8 defaults) applies unchanged. Returns per-card results.
 */
export async function applyImport(store, items, deps) {
  const created = new Map() // key → task
  const results = []
  for (const item of creationOrder(items)) {
    if (item.duplicate !== null && deps.force !== true) { results.push({ key: item.key, title: item.title, skipped: true, reason: item.duplicate.inFile ? 'duplicate in this file' : `already imported as ${item.duplicate.code || item.duplicate.of}` }); continue }
    // A child whose parent card in this file was refused is refused too: it must never silently land somewhere else (e.g. at the top level).
    if (item.parent_key !== '' && !created.has(item.parent_key)) {
      results.push({ key: item.key, title: item.title, refused: true, reason: `its parent card (${item.parent_key}) in this file was not created` })
      continue
    }
    const parentTask = item.parent_key === '' ? (item.parent_existing === '' ? null : store.snapshot().tasks.find(entry => entry.id === item.parent_existing) ?? null) : created.get(item.parent_key) ?? null
    const placed = placeItem(item, parentTask)
    if (placed.refusal !== undefined) { results.push({ key: item.key, title: item.title, refused: true, reason: placed.refusal }); continue }
    const input = importInput(item, { type: placed.type, parentId: parentTask?.id ?? item.parent_existing, project: deps.project ?? '', requirementId: deps.requirementId ?? '', by: deps.by ?? 'Spec import' })
    let task
    try {
      // The whole upload was screened once at the door (regulated projects only): the in-process option says so; the input cannot.
      task = await deps.createTask(store, input, { screened: true })
    } catch (error) {
      // The same relation / hierarchy / screening validators as every other write refused it: report it, never half-create it.
      results.push({ key: item.key, title: item.title, refused: true, reason: String(error?.message ?? error).slice(0, 400) })
      continue
    }
    created.set(item.key, task)
    results.push({ key: item.key, title: item.title, id: task.id, code: task.code, column: item.column, ...(placed.notes.length > 0 ? { notes: placed.notes } : {}) })
  }
  // Second pass: things that need every card to exist (dependencies), the SHA-256 lock, the import key, history.
  const codeToId = new Map([...created.values()].map(task => [task.code, task.id]))
  const keyToId = new Map([...created.entries()].map(([key, task]) => [key, task.id]))
  await store.mutate(state => {
    for (const item of items) {
      const made = created.get(item.key)
      if (made === undefined) continue
      const task = state.tasks.find(entry => entry.id === made.id)
      if (task === undefined) continue
      task.importKey = item.import_key
      task.importSource = { file: item.source.file, line: item.source.line }
      const { ids, problems } = dependencyOutcome(item, { keyToId, codeToId, tasks: state.tasks, selfId: task.id })
      if (ids.length > 0) task.dependsOn = ids
      if (problems.length > 0) {
        // FAIL CLOSED: a card must never look free of a blocker it was imported with. It is created BLOCKED and the result says exactly why, so the
        // missing edge is fixed by a person (the references are never silently discarded).
        const reason = BLOCK_REASON(problems)
        task.blocked = { at: Date.now(), by: 'System', reason, until: 'human-decision' }
        task.blockedReason = reason
        const entry = results.find(candidate => candidate.key === item.key)
        if (entry !== undefined) { entry.blocked = true; entry.dependency_problems = problems }
      }
      if (item.column === 'dev_ready') task.v8.card_sha256 = cardSha256(task)
      if (item.historical && item.proof !== null) {
        Object.assign(task.v8, { run_id: item.proof.run_id, claimed_at: item.proof.claimed_at, evidence_ref: item.proof.evidence_ref, reviewed_by: item.proof.reviewed_by, revision_count: item.proof.revision_count })
        task.v8.dod_gate = { status: 'Passed', ref: '' }
        task.v8.run_state = 'Succeeded'
      }
      const model = item.model === null ? 'no agent profile' : `${item.model.gateway}: ${item.model.primary} (fallback ${item.model.fallback || 'none'})`
      task.history = [...(task.history ?? []), { at: Date.now(), by: deps.by ?? 'Spec import', status: task.status, note: `Imported from ${item.source.file}:${item.source.line}. ${item.status_reason}. Job ${item.current_job_id || '-'} · ${item.execution_lane} · ${model}` }]
    }
  })
  return results
}

/** One-call convenience for the route: parse → plan (and optionally apply). */
export function previewImport(upload, { config, tasks, options }) {
  const parsed = parseSpecUpload(upload)
  if (parsed.ok !== true) return parsed
  const items = planImport(parsed.drafts, { config, tasks, options })
  return { ok: true, items, warnings: parsed.warnings, files: parsed.files, text: parsed.text, gate: config.design?.enabled === true ? 'on' : 'off' }
}

export { preflight }
