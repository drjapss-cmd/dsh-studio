// The canonical document / artifact manifest of the HeyMogul <-> DSH parity package (P03A section 4).
//
// Pure rules (no filesystem, no clock): the registry of stable artifact ids, the manifest builder (which applies the version rule against the PREVIOUS manifest, so
// a changed document becomes a NEW version that supersedes the old one, never an edit of it), the verifier, and the generated documents. The CLI
// (tools/parity-manifest.mjs) does the copying and the writing.

import { ARTIFACT_ID_MAX, ARTIFACT_SCHEMA, formatRef, isArtifactId, nextVersion, sha256Hex } from '../../src/host/artifact-meta.js'
import { fixtureSha } from '../../src/host/demo-fixture.js'
import { HASHES } from '../../web/src/studio/hm/work-item-fixtures.js'

export const PACKAGE_ID = 'heymogul-parity'
export const COPY_ROOT = 'docs/heymogul-parity'
export const MANIFEST_FILE = `${COPY_ROOT}/MANIFEST.json`
/** The SHA-256 the parity README states for the frozen Chat/Spaces mockup. The generator records the real one; a test compares the two. */
export const FROZEN_COMMS_HUB_SHA256 = '04e94e094c839049843db71ba193a796941ecbc3a2d2dcbbe719374d8b214774'

const ALL_ROUTES = ['inbox', 'chat', 'chat-group', 'projects', 'project', 'processes', 'team', 'team-routing', 'apps', 'knowledge', 'workspace-settings']
const PROJECT_SURFACES = ['project:overview', 'project:artifacts', 'project:decisions', 'project:runs', 'card-detail:relations']

/** The registry. `origin: 'package'` = a file of the parity package (copied, never moved); `'generated'` = written by the generator from the facts it names.
 *  `copy: false` = a large or non-text source that is NOT copied or inlined: the manifest keeps its source reference and its hash only. */
export const REGISTRY = Object.freeze([
  { id: 'art-parity-readme', rel: 'README.md', type: 'guide', title: 'Parity package README (owner decisions locked, handoff order)', routes: ['projects', 'project', 'chat', 'inbox', 'processes', 'apps'], surfaces: ['project:decisions', 'shell:rail'] },
  { id: 'art-parity-spec', rel: 'HEYMOGUL-UI-PRESERVATION-AND-DSH-PARITY-SPEC.md', type: 'specification', title: 'UI preservation and DSH parity specification', routes: ALL_ROUTES, surfaces: PROJECT_SURFACES },
  { id: 'art-prompt-p00', rel: 'prompts/P00-BASELINE-AND-PROVENANCE.md', type: 'prompt', title: 'P00 Baseline and provenance', routes: [], surfaces: ['provenance'] },
  { id: 'art-prompt-p01', rel: 'prompts/P01-HEYMOGUL-SHELL-AND-NAVIGATION.md', type: 'prompt', title: 'P01 HeyMogul shell and navigation', routes: ['apps', 'automation', 'workspace-settings'], surfaces: ['shell:rail', 'shell:account-menu'] },
  { id: 'art-prompt-p02', rel: 'prompts/P02-CANONICAL-CARD-CONTRACT-AND-SAFETY.md', type: 'prompt', title: 'P02 Canonical card contract and safety', routes: ['projects', 'project'], surfaces: ['card-detail:relations', 'board:moves'] },
  { id: 'art-prompt-p03', rel: 'prompts/P03-PROJECTS-BOARD-AND-CARD-DETAIL.md', type: 'prompt', title: 'P03 Projects, Board and card detail', routes: ['projects', 'project'], surfaces: PROJECT_SURFACES },
  { id: 'art-prompt-p03a', rel: 'prompts/P03A-STUDIO-DESTINATIONS-PROJECT-TEMPLATES-AND-TRACEABILITY.md', type: 'prompt', title: 'P03A Studio destinations, Project Templates and traceability', routes: ['projects', 'project', 'knowledge', 'apps', 'workspace-settings'], surfaces: [...PROJECT_SURFACES, 'chat:references', 'more:drive (proposed)'] },
  { id: 'art-prompt-p04', rel: 'prompts/P04-CHAT-AND-INBOX.md', type: 'prompt', title: 'P04 Chat and Inbox', routes: ['inbox', 'chat', 'chat-group'], surfaces: ['chat:spaces', 'chat:references'] },
  { id: 'art-prompt-p05', rel: 'prompts/P05-PROCESSES-EXECUTIONS-AND-TEAM-ROUTING.md', type: 'prompt', title: 'P05 Processes, executions and team routing', routes: ['processes', 'team', 'team-routing'], surfaces: ['project:runs'] },
  { id: 'art-prompt-p06', rel: 'prompts/P06-CONTRACT-TESTS-AND-VISUAL-VERIFICATION.md', type: 'prompt', title: 'P06 Contract tests and visual verification', routes: ALL_ROUTES, surfaces: ['project:runs', 'card-detail:relations'] },
  { id: 'art-review-p03', rel: 'reviews/P03-INDEPENDENT-REVIEW-CHECKLIST-20261214.md', type: 'review_report', title: 'P03 / P03A independent re-review checklist (2026-12-14)', routes: ['projects', 'project'], surfaces: ['project:artifacts', 'project:decisions'] },
  { id: 'art-design-comms', rel: 'references/heymogul_unified_communications_hub.html', type: 'design_reference', title: 'Frozen mockup: unified communications hub (P04 Chat / Spaces)', routes: ['chat', 'chat-group', 'inbox'], surfaces: ['chat:spaces'], copy: false },
  { id: 'art-design-refs', rel: 'references/design-references.manifest.json', type: 'design_reference', title: 'Frozen design-reference manifest', routes: ['chat', 'chat-group', 'inbox'], surfaces: ['chat:spaces', 'project:artifacts'], origin: 'generated' },
  { id: 'art-prov-license', rel: 'provenance/LICENSE', type: 'provenance', title: 'Audited baseline: LICENSE (hash only)', routes: [], surfaces: ['provenance'], copy: false },
  { id: 'art-prov-package', rel: 'provenance/package.json', type: 'provenance', title: 'Audited baseline: package.json of dsh-studio 0.25.6 (hash only)', routes: [], surfaces: ['provenance'], copy: false },
  { id: 'art-demo-run-result', rel: 'demo/run-1042-result-report.md', type: 'run_report', title: 'Synthetic result report: run-1042 (demonstration)', routes: ['project', 'processes'], surfaces: ['project:runs'], origin: 'generated', synthetic: true },
  { id: 'art-demo-run-tests', rel: 'demo/run-1042-test-output.md', type: 'test_evidence', title: 'Synthetic test output: run-1042 (demonstration)', routes: ['project', 'processes'], surfaces: ['project:runs', 'card-detail:relations'], origin: 'generated', synthetic: true },
])

for (const item of REGISTRY) if (!isArtifactId(item.id)) throw new Error(`registry id ${item.id} is not a valid artifact id (max ${ARTIFACT_ID_MAX})`)

export const copyPathOf = item => (item.copy === false ? '' : `${COPY_ROOT}/${item.rel}`)
export const sourceRelOf = item => item.rel

/* ── generated documents: deterministic, and honest about being synthetic ─────────────────────────────────────────────────────────────────────────── */

export function designReferencesDocument({ commsHub }) {
  return `${JSON.stringify({
    schema: 'dsh-studio.design-reference-manifest@1',
    frozen: true,
    note: 'Large design references are not copied into the repository and never inlined into a card. This manifest keeps the frozen source reference and the hash; the canonical artifact record carries the same hash.',
    references: [{
      artifactId: 'art-design-comms',
      file: 'references/heymogul_unified_communications_hub.html',
      sha256: commsHub.sha256,
      bytes: commsHub.bytes,
      frozenSha256: FROZEN_COMMS_HUB_SHA256,
      role: 'P04 Chat / Spaces visual reference. A design reference, not a standalone replacement application.',
      inlined: false,
      copied: false,
    }],
  }, null, 2)}\n`
}

const RUN_HEAD = fixtureSha('task-14@candidate')
export const demoRunResultDocument = () => `# Result report: run-1042 (SYNTHETIC)

> **Synthetic demonstration evidence.** No agent ran, no command was executed and nothing here was produced by a provider. It exists so that the
> Runs & Handoffs tab has an exact, hashed document to open. It is not a result and not a release claim.

| | |
|---|---|
| Run | \`run-1042\` |
| Card | \`task-14\` (Implement return-handoff contract) |
| Head commit (synthetic fixture value) | \`${RUN_HEAD}\` |
| Expected artifacts | \`contract.json\`, \`test-report.json\`, the exact commit |
| QA verdict hash (fixture) | \`sha256:${HASHES.qaVerdict}\` |

The return contract names its target and its expected artifacts. A chat message or a file upload alone never satisfies a handoff.

Independent review: **outstanding**. There is no provider receipt in this prototype, so no review evidence is claimed.
`

export const demoRunTestsDocument = () => `# Test output: run-1042 (SYNTHETIC)

> **Synthetic demonstration evidence.** No test was run for this document. The lines below are fixture values, labelled as such, so that the evidence link
> resolves to an exact, hashed document. A real run replaces it with a new version; it does not edit this one.

\`\`\`
run        run-1042   (synthetic)
card       task-14
commit     ${RUN_HEAD}   (synthetic fixture value)
checks     contract.json validates against the schema      fixture: passed
           test-report.json is bound to the exact commit   fixture: passed (sha256:${HASHES.qaVerdict})
review     independent review                              NOT RECORDED
\`\`\`
`

export const GENERATED = Object.freeze({
  'art-demo-run-result': demoRunResultDocument,
  'art-demo-run-tests': demoRunTestsDocument,
})

/* ── building the manifest ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const iso = ms => new Date(ms).toISOString()

/**
 * Build the manifest from the registry, the current facts of each source, and the PREVIOUS manifest (or null).
 *  files: Map<artifactId, { sha256, bytes, at: ms }>  (`at` = the source's modification time: deterministic from the inputs, no wall clock)
 * The version rule is applied against the previous entry: unchanged bytes keep the entry exactly as it was (times included); changed bytes become the next
 * version, the previous version stays in `versions` marked superseded. History is only ever appended.
 */
export function buildManifest({ files, previous = null, sourceRoot = '' }) {
  const before = new Map((previous?.entries ?? []).map(entry => [entry.artifactId, entry]))
  const entries = []
  for (const item of REGISTRY) {
    const fact = files.get(item.id)
    if (fact === undefined) throw new Error(`no facts for ${item.id}`)
    const old = before.get(item.id)
    const next = nextVersion(old, fact.sha256)
    let versions = old === undefined ? [] : old.versions.map(entry => ({ ...entry }))
    if (next.changed) {
      const ref = formatRef({ artifactId: item.id, version: next.version, sha256: fact.sha256 })
      versions = versions.map(entry => (entry.state === 'current' ? { ...entry, state: 'superseded', supersededAt: iso(fact.at), supersededBy: ref } : entry))
      versions.push({ version: next.version, sha256: fact.sha256, bytes: fact.bytes, at: iso(fact.at), state: 'current' })
    }
    const current = versions.find(entry => entry.state === 'current')
    entries.push({
      artifactId: item.id,
      title: item.title,
      type: item.type,
      origin: item.origin ?? 'package',
      synthetic: item.synthetic === true,
      version: current.version,
      sha256: current.sha256,
      bytes: current.bytes,
      ref: formatRef({ artifactId: item.id, version: current.version, sha256: current.sha256 }),
      inline: item.copy !== false,
      source: { path: item.origin === 'generated' ? '(generated by tools/parity-manifest.mjs)' : `${sourceRoot}/${item.rel}`, rel: sourceRelOf(item) },
      copy: copyPathOf(item),
      createdAt: versions[0].at,
      updatedAt: current.at,
      routes: [...item.routes],
      surfaces: [...item.surfaces],
      versions,
    })
  }
  return { schema: ARTIFACT_SCHEMA, packageId: PACKAGE_ID, sourceRoot, copyRoot: COPY_ROOT, entries }
}

/** Facts of one source from its bytes. */
export const factOf = (bytes, at) => ({ sha256: sha256Hex(bytes), bytes: bytes.length, at })

/**
 * Verify a manifest against the copies it describes. `readCopy(path)` returns a Buffer or null. Returns the problems (empty = consistent):
 * a copy that does not hash to the entry, a reference-only entry with a copy, a version history that is not contiguous / does not end in the entry, ids that repeat.
 */
export function verifyManifest(manifest, readCopy) {
  const problems = []
  const seen = new Set()
  for (const entry of manifest.entries ?? []) {
    const where = entry.artifactId
    if (!isArtifactId(entry.artifactId)) problems.push(`${where}: not a valid artifact id`)
    if (seen.has(entry.artifactId)) problems.push(`${where}: duplicate artifact id`)
    seen.add(entry.artifactId)
    if (entry.inline) {
      const bytes = readCopy(entry.copy)
      if (bytes === null) problems.push(`${where}: the copy ${entry.copy} is missing`)
      else if (sha256Hex(bytes) !== entry.sha256) problems.push(`${where}: the copy ${entry.copy} hashes to ${sha256Hex(bytes).slice(0, 12)}, the manifest says ${entry.sha256.slice(0, 12)} (regenerate: it becomes a new version, the old one is superseded)`)
      else if (bytes.length !== entry.bytes) problems.push(`${where}: byte length differs`)
    } else if (entry.copy !== '') problems.push(`${where}: a reference-only entry must not name a copy`)
    const versions = entry.versions ?? []
    versions.forEach((version, index) => { if (version.version !== `v${index + 1}`) problems.push(`${where}: version history is not contiguous at ${version.version}`) })
    const current = versions.filter(version => version.state === 'current')
    if (current.length !== 1 || versions[versions.length - 1]?.state !== 'current') problems.push(`${where}: exactly the last version must be current`)
    else if (current[0].version !== entry.version || current[0].sha256 !== entry.sha256) problems.push(`${where}: the entry does not match its current version`)
    for (const version of versions.slice(0, -1)) if (version.state !== 'superseded' || !version.supersededBy) problems.push(`${where}: ${version.version} is not marked superseded`)
  }
  return problems
}
