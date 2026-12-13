/* Role slot allowlist: what counts as Product / Architect / Dev / QA / Ops, plus roles the company adds itself.
 *
 * Why it is a separate module:
 *   1. domain.js has a 2000-line gate, and role rules are **matching rules** rather than data shapes, so they read better here;
 *   2. The role allowlist is read by domain (expert/column sanitizing), dispatcher (column owner resolution),
 *      executor (card role validation) and the panel (dropdown options); keeping it in one place avoids "three copies".
 *
 * Lesson learned (issue #150): the allowlist used to be hard-coded to four roles (product/architect/dev/qa),
 * so writing `role:'ops'` was silently cleared to '' by sanitizeExperts and ops could never enter any role-slot candidate pool;
 * the API still returned 200 with no warning, so whoever configured it thought it worked. Now:
 *   - the allowlist is config.roles (default four roles + ops); a company can add finance / support and so on;
 *   - invalid values are **reported by the caller with the allowed values listed**, no longer silently dropped.
 */
import { DEFAULT_ROLES } from './role-playbooks.js'

/** Default role slots: four delivery roles + ops. The default allowlist and the fallback for config.roles. */
export const ROLE_IDS = ['product', 'architect', 'dev', 'qa', 'ops']

/** Valid shape of a role id: custom roles (finance / ops-lead...) are validated against this too. */
export const ROLE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

/**
 * Role allowlist: config.roles takes priority, invalid values are discarded; if none remain, fall back to the default (four roles + ops).
 * Every "is this role known" check should go through here; don't write ROLE_IDS.includes separately.
 */
export function sanitizeRoles(input) {
  const list = (Array.isArray(input) ? input : [])
    .map(raw => String(raw ?? '').trim().toLowerCase())
    .filter(id => ROLE_ID_PATTERN.test(id))
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, 12)
  return list.length > 0 ? list : [...ROLE_IDS]
}

/** A list of role ids (or a config) -> allowlist array. When a config is passed, reads config.roles. */
export function roleIdsOf(source) {
  if (Array.isArray(source)) return sanitizeRoles(source)
  const list = source !== null && typeof source === 'object' ? source.roles : undefined
  return sanitizeRoles(list)
}

/** Role slot ids used by column owners (including candidate pools): check whether they are still in use before deleting a role / changing the allowlist. */
export function rolesInColumns(columns) {
  const out = new Set()
  for (const raw of Object.values(columns ?? {})) {
    if (raw === null || typeof raw !== 'object') continue
    if (raw.kind === 'role' && String(raw.id ?? '') !== '') out.add(String(raw.id))
    if (Array.isArray(raw.members)) {
      for (const member of raw.members) {
        if (member?.kind === 'role' && String(member.id ?? '') !== '') out.add(String(member.id))
      }
    }
  }
  return [...out]
}

/**
 * Role display names: built-in roles have labels; custom roles newly added in config.roles show the id itself when there is no built-in label,
 * instead of throwing because DEFAULT_ROLES has no entry (it used to be `DEFAULT_ROLES[role].label`, which blew up on custom roles).
 */
export const ROLE_LABELS = Object.fromEntries(
  [...new Set([...ROLE_IDS, ...Object.keys(DEFAULT_ROLES)])].map(role => [role, DEFAULT_ROLES[role]?.label ?? role]),
)

/** Build an "id -> display name" map from the role allowlist in the config, for the panel and dispatch messages. */
export function roleLabelsFor(roles) {
  const out = { ...ROLE_LABELS }
  for (const role of roleIdsOf(roles)) if (out[role] === undefined) out[role] = role
  return out
}
