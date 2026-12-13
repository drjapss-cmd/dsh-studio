// Domains registry: the admin-managed list behind every "Domain" dropdown (New Requirement, New task, card drawer).
//
// Stored in `config.domains`, i.e. in the same SQLite-backed state as the rest of the settings (meta key `state`, with snapshots).
// A domain can be ARCHIVED but never deleted, so cards that already carry it keep a valid value.
//
// Optional per-domain defaults:
//   defaultJob      a Job id (e.g. JOB-CODE-API) used when a card in this domain reaches Build with no explicit current job
//   defaultExperts  expert ids preferred when the dispatcher picks an owner for a card in this domain
//
// A card stores the domain NAME (what people read, and what expert matching has always compared).

import { cleanId } from './domain.js'

export const DOMAIN_NAME_MAX = 40
export const MAX_DOMAINS = 100

export const DEFAULT_DOMAINS = [
  { id: 'software', name: 'Software', description: 'Product engineering: APIs, UI, infrastructure.', status: 'active', defaultJob: '', defaultExperts: [], legacy: false },
  { id: 'marketing', name: 'Marketing', description: 'Campaigns, content, onboarding email, launch material.', status: 'active', defaultJob: 'JOB-MKTG-WRITE', defaultExperts: [], legacy: false },
  { id: 'payments', name: 'Payments', description: 'Billing, invoicing, refunds, reconciliation.', status: 'active', defaultJob: '', defaultExperts: [], legacy: false },
  { id: 'ops', name: 'Ops', description: 'Operations, release, runbooks, incident follow-up.', status: 'active', defaultJob: '', defaultExperts: [], legacy: false },
  { id: 'clinical-phi', name: 'Clinical / PHI', description: 'Work that touches patient data. Consider flagging its project as regulated.', status: 'active', defaultJob: '', defaultExperts: [], legacy: false },
]

const JOB_ID = /^JOB-[A-Z0-9-]{2,40}$/

const clean = (value, max) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max)
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

/** config.domains from untrusted input: unique names (case-insensitive), unique ids, bounded. Empty / missing input yields the defaults. */
export function sanitizeDomains(input) {
  if (!Array.isArray(input) || input.length === 0) return DEFAULT_DOMAINS.map(entry => ({ ...entry, defaultExperts: [...entry.defaultExperts] }))
  const out = []
  for (const raw of input.slice(0, MAX_DOMAINS)) {
    if (raw === null || typeof raw !== 'object') continue
    const name = clean(raw.name, DOMAIN_NAME_MAX)
    if (name === '' || out.some(entry => same(entry.name, name))) continue
    let id = cleanId(raw.id ?? name, 'dom')
    while (out.some(entry => entry.id === id)) id = `${id}-x`
    const job = String(raw.defaultJob ?? '').trim().toUpperCase()
    out.push({
      id,
      name,
      description: clean(raw.description, 200),
      status: raw.status === 'archived' ? 'archived' : 'active',
      defaultJob: JOB_ID.test(job) ? job : '',
      defaultExperts: [...new Set((Array.isArray(raw.defaultExperts) ? raw.defaultExperts : []).map(item => String(item ?? '').trim().slice(0, 60)).filter(Boolean))].slice(0, 10),
      legacy: raw.legacy === true,
    })
  }
  return out.length === 0 ? sanitizeDomains(null) : out
}

/** A domain by id or name (case-insensitive). */
export function findDomain(domains, ref) {
  const wanted = String(ref ?? '').trim()
  if (wanted === '') return undefined
  return (domains ?? []).find(entry => entry.id === wanted) ?? (domains ?? []).find(entry => same(entry.name, wanted))
}

/**
 * The value to store for a card's / requirement's domain.
 *   ''                      -> '' (no domain)
 *   an active domain        -> its canonical name
 *   an archived domain      -> allowed only when it is the value the card already has (existing cards keep it)
 *   anything else           -> an error that says where to add it
 * `current` is the card's existing domain, so saving an unrelated edit never fails on a legacy value.
 */
export function resolveDomain(domains, value, current = '') {
  const wanted = clean(value, DOMAIN_NAME_MAX)
  if (wanted === '') return ''
  if (current !== '' && same(current, wanted)) return String(current)
  const found = findDomain(domains, wanted)
  if (found === undefined) throw new Error(`Unknown domain "${wanted}": add it in Settings -> Domains first`)
  if (found.status === 'archived') throw new Error(`Domain "${found.name}" is archived: restore it in Settings -> Domains or pick another`)
  return found.name
}

/** Insert or update one domain (admin form). `input.id` selects the entry to update; names stay unique. Returns the new list. */
export function upsertDomain(domains, input) {
  const name = clean(input?.name, DOMAIN_NAME_MAX)
  if (name === '') throw new Error('A domain needs a name')
  const existing = input?.id ? (domains ?? []).find(entry => entry.id === String(input.id)) : undefined
  const clash = (domains ?? []).find(entry => same(entry.name, name) && entry.id !== existing?.id)
  if (clash !== undefined) throw new Error(`A domain called "${clash.name}" already exists`)
  const job = String(input?.defaultJob ?? '').trim().toUpperCase()
  if (job !== '' && !JOB_ID.test(job)) throw new Error(`Default job "${job}" is not a job id (for example JOB-CODE-API)`)
  const next = {
    id: existing?.id ?? cleanId(name, 'dom'),
    name,
    description: clean(input?.description, 200),
    status: existing?.status ?? 'active',
    defaultJob: job,
    defaultExperts: [...new Set((Array.isArray(input?.defaultExperts) ? input.defaultExperts : []).map(item => String(item ?? '').trim()).filter(Boolean))].slice(0, 10),
    legacy: existing?.legacy === true,
  }
  const list = existing === undefined ? [...(domains ?? []), next] : domains.map(entry => (entry.id === existing.id ? next : entry))
  return sanitizeDomains(list)
}

/** Archive / restore. Never deletes. */
export function setDomainArchived(domains, id, archived) {
  const target = findDomain(domains, id)
  if (target === undefined) throw new Error(`Unknown domain "${id}"`)
  if (archived === true && (domains ?? []).filter(entry => entry.status !== 'archived' && entry.id !== target.id).length === 0) {
    throw new Error('At least one domain must stay active')
  }
  return domains.map(entry => (entry.id === target.id ? { ...entry, status: archived === true ? 'archived' : 'active' } : entry))
}

/**
 * Distinct domain strings already on cards / requirements / experts that the registry does not know, as `legacy` active entries.
 * Used by the one-time migration so no existing card ends up with an "unknown" domain.
 */
export function legacyDomainsFrom(domains, sources) {
  const found = []
  for (const value of sources) {
    const name = clean(value, DOMAIN_NAME_MAX)
    if (name === '' || findDomain(domains, name) !== undefined || found.some(entry => same(entry.name, name))) continue
    found.push({ id: cleanId(name, 'dom'), name, description: 'Imported from existing cards', status: 'active', defaultJob: '', defaultExperts: [], legacy: true })
  }
  return found
}
