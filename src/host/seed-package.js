/* Seed package export/import: take away "the current set of experts + skills + column owners + templates".
 *
 * Why not export the whole state: it holds cards/comments/audit, which can't and shouldn't travel to another machine,
 * and config is mixed in; **secrets are never exported** (they are not in state to begin with, this is an extra guard).
 */
import { SEED_KIND, mergeSeed } from './seed.js'
import { sanitizeSkills } from './skill-shape.js'

/** Pick only the portable part; also normalizes the shape to what loadSeedFiles produces so it can be imported interchangeably with built-in seeds. */
export function buildSeedExport(state, options = {}) {
  const config = state?.config ?? {}
  const app = String(options.app ?? '')
  return {
    kind: SEED_KIND,
    seedVersion: Math.max(1, Number(state?.seed?.applied) || 1),
    exportedAt: Number(options.at) || Date.now(),
    app,
    secretsOmitted: ['gitlabToken', 'feishuAppSecret', 'weknora.apiKey'],
    /* config.experts is authoritative (state.experts is a trimmed roster for the frontend; on a real machine it had only 5 entries while config had 8). */
    experts: (Array.isArray(config.experts) ? config.experts : (Array.isArray(state?.experts) ? state.experts : [])).map(item => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      emoji: String(item.emoji ?? ''),
      role: String(item.role ?? ''),
      domain: String(item.domain ?? ''),
      description: String(item.description ?? '').slice(0, 200),
      prompt: String(item.prompt ?? ''),
      model: String(item.model ?? ''),
      skills: Array.isArray(item.skills) ? item.skills.slice(0, 20) : [],
      enabled: item.enabled !== false,
    })),
    /* Teams: members carry only ids (custom expert ids disappear on another machine; import filters them against the roster at that time). */
    teams: (Array.isArray(config.teams) ? config.teams : []).map(item => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      emoji: String(item.emoji ?? ''),
      description: String(item.description ?? '').slice(0, 600),
      members: (Array.isArray(item.members) ? item.members : []).map(String).slice(0, 12),
      lead: String(item.lead ?? ''),
      enabled: item.enabled !== false,
    })),
    skills: sanitizeSkills(Array.isArray(state?.skills) ? state.skills : []).map(item => ({
      name: item.name,
      description: item.description,
      projects: item.projects ?? [],
      content: item.content ?? '',
      enabled: item.enabled !== false,
    })),
    /* config.columns is an object keyed by column id (not an array); the id comes from the key. */
    columns: Object.entries(config.columns ?? {}).map(([id, column]) => ({
      id: String(id),
      owner: column?.owner ?? null,
      wip: Number(column?.wip) || 0,
    })),
    roles: Array.isArray(config.roles) ? config.roles.slice(0, 24) : [],
    /* templates is likewise an object keyed by card type. */
    templates: Object.entries(config.templates ?? {}).map(([type, item]) => ({ type, items: (item?.items ?? []).slice(0, 30) })),
    /* Projects carry only name/key/description, not repoPath -- paths on another machine are necessarily wrong. */
    projects: (config.gitlab?.projects ?? []).map(item => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      key: String(item.key ?? ''),
      description: String(item.description ?? '').slice(0, 200),
    })),
  }
}

/** Shape validation before import: reject unknown kind / too-high version outright, so no half-imported data is written. */
export function parseSeedImport(raw) {
  if (raw === null || typeof raw !== 'object') return { ok: false, error: 'Import content is not an object' }
  if (String(raw.kind ?? SEED_KIND) !== SEED_KIND) return { ok: false, error: `Unknown seed type: ${String(raw.kind ?? '')}` }
  const version = Number(raw.seedVersion ?? 1)
  if (!Number.isFinite(version) || version < 1) return { ok: false, error: 'Invalid seedVersion' }
  if (version > 99) return { ok: false, error: `Seed version ${version} is too new; upgrade the plugin first` }
  if (!Array.isArray(raw.experts) && !Array.isArray(raw.skills) && !Array.isArray(raw.teams)) return { ok: false, error: 'The seed contains no experts, skills, or teams' }
  return { ok: true, seed: { seedVersion: version, experts: raw.experts ?? [], skills: raw.skills ?? [], teams: raw.teams ?? [] } }
}

/** Apply an import: experts/skills go through the same merge logic as built-in seeds; column owners and templates are overwritten by id. */
export function applySeedImport(state, seed, options = {}) {
  const merged = mergeSeed(state, seed, options)
  const config = state?.config ?? {}
  /* columns is an object: edit by id directly, skip unknown column ids. */
  const columns = config.columns !== null && typeof config.columns === 'object' ? config.columns : {}
  for (const incoming of seed.columns ?? []) {
    const target = columns[String(incoming?.id ?? '')]
    if (target === undefined) continue
    if (incoming.owner !== undefined && incoming.owner !== null) target.owner = incoming.owner
    if (Number(incoming.wip) > 0) target.wip = Math.min(50, Number(incoming.wip))
  }
  return { ...merged, columns }
}
