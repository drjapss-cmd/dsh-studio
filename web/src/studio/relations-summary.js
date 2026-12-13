/* Pure helpers for the card drawer "Relations" section (parent / blockers / links).
 *
 * Imports NOTHING from BoardUI or the client context, so Node tests can load it directly.
 * The server is the authority on every relation; these helpers only describe what the card currently has. */

const text = value => (value === undefined || value === null ? '' : String(value).trim())
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Short label of a card: its code, falling back to the id. */
export const cardCode = task => text(task?.code) || text(task?.id)

/** Blockers of a card that are not Done. Unknown ids count as open (they cannot be verified). */
export function openBlockerCards(tasks, task) {
  const list = Array.isArray(tasks) ? tasks : []
  return (Array.isArray(task?.dependsOn) ? task.dependsOn : [])
    .map(id => list.find(entry => entry.id === id) ?? { id, code: '', title: '(unknown card)', status: 'missing' })
    .filter(entry => entry.status !== 'done')
}

/** Cards whose parent is this card. */
export function childCardsOf(tasks, task) {
  return (Array.isArray(tasks) ? tasks : []).filter(entry => text(entry.parent) !== '' && text(entry.parent) === text(task?.id))
}

/**
 * Summary of the Relations disclosure for one card.
 *   text:        'Relations · parent CARD-12 · 2 blockers (1 open) · 3 links'  ('Relations · none' when empty)
 *   defaultOpen: true when the card has any blocker, parent or link
 */
export function relationsSummary(task, tasks) {
  const list = Array.isArray(tasks) ? tasks : []
  const parentId = text(task?.parent)
  const parentCard = parentId === '' ? null : list.find(entry => entry.id === parentId)
  const parentLabel = parentId === '' ? '' : (parentCard === undefined ? parentId : cardCode(parentCard))
  const blockers = Array.isArray(task?.dependsOn) ? task.dependsOn.length : 0
  const open = openBlockerCards(list, task).length
  const links = Array.isArray(task?.links) ? task.links.length : 0
  const children = childCardsOf(list, task).length
  const parts = ['Relations']
  if (parentLabel !== '') parts.push(`parent ${parentLabel}`)
  if (blockers > 0) parts.push(`${plural(blockers, 'blocker')} (${open} open)`)
  if (links > 0) parts.push(plural(links, 'link'))
  if (children > 0) parts.push(plural(children, 'child', 'children'))
  if (parts.length === 1) parts.push('none')
  return { text: parts.join(' · '), parent: parentLabel, blockers, openCount: open, links, children, defaultOpen: parentId !== '' || blockers > 0 || links > 0 }
}

/** The "Blocked by N card(s) that are not Done: A, B" sentence; '' when nothing is open. */
export function blockedByText(openCards) {
  const list = Array.isArray(openCards) ? openCards : []
  if (list.length === 0) return ''
  return `Blocked by ${list.length} ${list.length === 1 ? 'card' : 'cards'} that ${list.length === 1 ? 'is' : 'are'} not Done: ${list.map(entry => cardCode(entry)).join(', ')}`
}

/** Link rows that are complete enough to send (kind and target both chosen). */
export const completeLinks = rows => (Array.isArray(rows) ? rows : []).filter(row => text(row?.kind) !== '' && text(row?.target) !== '')

/** True when every row is complete (nothing half-edited), so the list can be saved as is. */
export const linksReadyToSave = rows => (Array.isArray(rows) ? rows : []).every(row => text(row?.kind) !== '' && text(row?.target) !== '')

/** Stable signature of a link list, to tell whether the edited rows differ from the saved ones. */
export const linksSignature = rows => JSON.stringify((Array.isArray(rows) ? rows : []).map(row => [text(row?.kind), text(row?.target)]))

/* ── Settings → Domains helpers (pure; the panel itself lives in panels/domains.js) ─────────────────────────── */

/** Active domains first (as stored), archived ones separate. */
export function splitDomains(domains) {
  const list = Array.isArray(domains) ? domains : []
  return { active: list.filter(entry => entry.status !== 'archived'), archived: list.filter(entry => entry.status === 'archived') }
}

/** 'N cards / M requirements' (singular aware). */
export function usageText(domain) {
  const cards = Number(domain?.cards) || 0
  const requirements = Number(domain?.requirements) || 0
  return `${plural(cards, 'card')} / ${plural(requirements, 'requirement')}`
}

/** 'Name (Role)' for an expert in the default-experts picker. */
export function domainExpertLabel(expert, roleLabels = {}) {
  const role = text(roleLabels[expert?.role] ?? expert?.role)
  return role === '' ? text(expert?.name) || text(expert?.id) : `${text(expert?.name) || text(expert?.id)} (${role})`
}

/** Client-side check of a domain draft before it is sent; the server stays the authority. Returns '' or a message. */
export function validateDomainDraft(draft, domains) {
  const name = text(draft?.name)
  if (name === '') return 'A domain needs a name'
  const clash = (Array.isArray(domains) ? domains : []).find(entry => entry.id !== draft?.id && text(entry.name).toLowerCase() === name.toLowerCase())
  if (clash !== undefined) return `A domain named "${clash.name}" already exists${clash.status === 'archived' ? ' (archived: restore it instead)' : ''}`
  return ''
}

/** The payload for POST /domains/save. */
export function domainPayload(draft) {
  const out = { name: text(draft?.name), description: text(draft?.description), defaultJob: text(draft?.defaultJob), defaultExperts: [...new Set((Array.isArray(draft?.defaultExperts) ? draft.defaultExperts : []).map(text).filter(Boolean))] }
  if (text(draft?.id) !== '') out.id = text(draft.id)
  return out
}
