// Canonical card contract (HeyMogul parity P02): item kinds, who may parent whom, typed links, run vocabulary and the compatibility
// mapping for DSH's legacy card types.
//
// PURE and storage-independent: no SQLite, HTTP, provider sessions, clock or random ids (see tests/p02-purity.test.mjs). The
// application boundary injects those. The hierarchy matrix mirrors the canonical registry
// (card-schema-extract: pm1_work_items_core.sql, `work_item_types.allowed_parent_types`) and parity spec §8.1.

/** Kinds of ROOT a card can live under. `pm_project` is the DSH work project (a record, not a card); `process` and `campaign` are
 *  item kinds that are themselves roots. */
export const ROOT_KINDS = Object.freeze(['pm_project', 'process', 'campaign'])

/** The depth ceiling of canonical rule 4: the root is depth 1, so root > epic > feature > story > task is depth 5. */
export const MAX_DEPTH = 8

/** Where a kind's placement rule comes from. 'canonical-registry' rows are copied from the canonical extract (`work_item_types.allowed_parent_types`);
 *  'heymogul-decision' rows are product rules this demonstration adopted where the extract is silent. They are listed in PROVENANCE_DECISIONS. */
export const PROVENANCE = Object.freeze({ canonical: 'canonical-registry', decision: 'heymogul-decision' })

const row = (id, label, hint, allowedParents, extra = {}) => Object.freeze({ id, label, hint, parents: Object.freeze([...allowedParents]), provenance: PROVENANCE.canonical, ...extra })

/**
 * Canonical item kinds. `parents` is the list of PARENT KINDS (root kinds and card kinds) the kind may sit under:
 * a card with no parent card sits directly under its root, whose kind is its `rootType`.
 *
 * Nine of the ten rows are the canonical registry exactly (`provenance: 'canonical-registry'`). The tenth, `request`, is NOT: the extract names `request`
 * only as an allowed PARENT of story and task, and as a kind reachable through the file_request / land_request functions, but never defines its own
 * `allowed_parent_types`. Its placement (directly under a project) is therefore a HeyMogul PRODUCT DECISION for this demonstration
 * (`provenance: 'heymogul-decision'`, accepted by the owner 2026-12-13, see docs/DECISIONS.md D12), not a source-derived fact. It can never be reached by
 * changing another card's type (card-graph.js `request_kind_function_only`).
 */
export const ITEM_TYPES = Object.freeze([
  row('process', 'Process', 'A root work item that may parent stories and tasks.', [], { isRoot: true }),
  row('campaign', 'Campaign', 'A root container.', [], { isRoot: true }),
  row('idea', 'Idea', 'A proposed intake item.', ['pm_project', 'process', 'campaign']),
  row('epic', 'Epic', 'A large body of work.', ['pm_project', 'campaign']),
  row('feature', 'Feature', 'A deliverable capability.', ['pm_project', 'epic', 'campaign']),
  row('story', 'Story', 'A user-visible slice of work.', ['pm_project', 'epic', 'feature', 'process', 'campaign', 'request']),
  row('bug', 'Bug', 'A defect.', ['pm_project', 'epic', 'feature', 'campaign']),
  row('spike', 'Spike', 'A time-boxed investigation.', ['pm_project', 'epic', 'feature', 'campaign']),
  row('task', 'Task', 'A step of work. It always sits under a feature, story, process, campaign or request.', ['feature', 'story', 'process', 'campaign', 'request']),
  row('request', 'Request', 'An intake request. Distinct from every other kind.', ['pm_project'], { intake: true, provenance: PROVENANCE.decision }),
])

export const ITEM_TYPE_IDS = Object.freeze(ITEM_TYPES.map(entry => entry.id))

/** The placement rules that are HeyMogul decisions rather than canonical-registry rows (one today). */
export const PROVENANCE_DECISIONS = Object.freeze(ITEM_TYPES.filter(entry => entry.provenance === PROVENANCE.decision).map(entry => entry.id))
/** The kinds whose placement is exactly the canonical registry. */
export const CANONICAL_KINDS = Object.freeze(ITEM_TYPES.filter(entry => entry.provenance === PROVENANCE.canonical).map(entry => entry.id))
export const itemType = id => ITEM_TYPES.find(entry => entry.id === id)

/**
 * Vocabulary that must never become a canonical physical card kind in this demonstration (spec §1, §9.2):
 * `process_run` is a runtime execution record and `subtask` is frozen Slice-7 vocabulary. `requirement` is DSH's own old kind.
 */
export const FROZEN_KINDS = Object.freeze(['process_run', 'subtask'])

/**
 * Legacy DSH card types and the canonical kind each is stored as. This is the ONLY place legacy values are understood:
 * everything else validates and stores canonical kinds. The choice is a compatibility decision, recorded in docs/DECISIONS.md D12:
 * all five legacy kinds were standalone deliverable work items, and `story` is the only non-defect kind (besides idea/epic/feature/
 * spike) that may sit directly under a project, so cards created the old way remain placeable without inventing a parent.
 */
export const LEGACY_TYPE_MAP = Object.freeze({
  requirement: 'story',
  dev: 'story',
  design: 'spike',
  test: 'story',
  ops: 'story',
})
export const LEGACY_TYPES = Object.freeze(Object.keys(LEGACY_TYPE_MAP))

/**
 * Resolve any type string to { type, legacy, from }. Canonical kinds pass through; legacy kinds map; anything else (including the
 * frozen vocabulary) is { type: '' } so the caller refuses it instead of guessing.
 */
export function canonicalType(value) {
  const raw = String(value ?? '').trim()
  if (ITEM_TYPE_IDS.includes(raw)) return { type: raw, legacy: false, from: raw }
  if (Object.hasOwn(LEGACY_TYPE_MAP, raw)) return { type: LEGACY_TYPE_MAP[raw], legacy: true, from: raw }
  return { type: '', legacy: false, from: raw }
}

/** The kind a card presents as a PARENT: its canonical kind (legacy cards map). Empty for an unknown kind. */
export const parentKindOf = card => canonicalType(card?.type).type

/** The kind of a card's root: a root kind is its own root; everything else uses its explicit, valid `rootType`, else pm_project. */
export function rootKindOf(card) {
  const own = canonicalType(card?.type).type
  if (own === 'process' || own === 'campaign') return own
  const explicit = String(card?.rootType ?? card?.v8?.root_type ?? '').trim()
  return ROOT_KINDS.includes(explicit) ? explicit : 'pm_project'
}

/** Is a card of `childType` allowed directly under a parent of `parentKind` (a root kind or a card kind)? */
export function parentKindAllowed(childType, parentKind) {
  const entry = itemType(childType)
  return entry !== undefined && entry.parents.includes(parentKind)
}

/** The kinds a new card of this parent kind may have (used by pickers and to choose a type for generated children). */
export function childKindsAllowedUnder(parentKind) {
  return ITEM_TYPES.filter(entry => entry.parents.includes(parentKind)).map(entry => entry.id)
}

/* ── typed non-blocking links ─────────────────────────────────────────────── */

export const LINK_KINDS = Object.freeze([
  Object.freeze({ id: 'relates_to', label: 'Relates to', inverse: 'Related to' }),
  Object.freeze({ id: 'discovered_from', label: 'Discovered from', inverse: 'Led to discovery of' }),
  Object.freeze({ id: 'follow_on_of', label: 'Follow-on of', inverse: 'Followed on by' }),
  Object.freeze({ id: 'duplicates', label: 'Duplicates', inverse: 'Duplicated by' }),
  Object.freeze({ id: 'supersedes', label: 'Supersedes', inverse: 'Superseded by' }),
])
export const LINK_KIND_IDS = Object.freeze(LINK_KINDS.map(entry => entry.id))

export const MAX_DEPENDENCIES = 20
export const MAX_LINKS = 30

/* ── evidence identifiers ─────────────────────────────────────────────────── */

/** Every accepted commit binding is a full, lowercase, 40-character hex SHA. Short, uppercase and malformed values are refused. */
export const SHA40 = /^[0-9a-f]{40}$/
export const isSha40 = value => typeof value === 'string' && SHA40.test(value)

/** A run / process-run reference: opaque, bounded, no whitespace or path characters. */
export const RUN_REF = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
export const isRunRef = value => typeof value === 'string' && RUN_REF.test(value)

/* ── run vocabulary (spec §9.2). Run state is separate from card state, and technical state from business outcome. ───────────────────── */

export const RUN_STATE_KEYS = Object.freeze([
  'queued', 'claimed', 'running', 'waiting_capacity', 'waiting_approval', 'waiting_retry',
  'succeeded', 'failed', 'cancelled', 'result_unknown', 'recovery_required',
  'not_run', 'not_configured', 'not_applicable', 'stale', 'unknown', 'skipped_by_policy',
  'duplicate_suppressed', 'trigger_disabled', 'no_eligible_agent',
])
/** States in which an outcome is uncertain: they are reconciled, never blindly retried (spec §9.3, §10.14). */
export const UNCERTAIN_RUN_STATES = Object.freeze(['result_unknown', 'recovery_required'])
export const isRunStateKey = value => RUN_STATE_KEYS.includes(value)
export const mayAutoRetry = runState => !UNCERTAIN_RUN_STATES.includes(runState)
