/* Rules for the "Product" row of the collaboration chain.
 *
 * It used to aggregate over the whole requirement: even when a card had reached "Awaiting Acceptance", if another feature point under the same requirement lacked acceptance criteria,
 * or the three discovery questions were unanswered, the card still showed a yellow "Incomplete" chip, which was misread as blocked (2026-11-26 device report:
 * t-9bf92908 had 10 acceptance criteria on p3 yet showed "Missing acceptance: p1/p2 · Missing three questions").
 *
 * Current rule: only the **feature points attached to this card** count.
 *   - This card's feature point lacks acceptance criteria → "Incomplete" (yellow);
 *   - Other feature points of the same requirement lack acceptance criteria → grey supplementary text only, the card is no longer marked yellow;
 *   - Requirement discovery questions unanswered → also supplementary only (they do not affect the delivery this card already verified).
 * With no attached feature point (or not found in the requirement) it falls back to the requirement-level check, as before.
 */

export const DISCOVERY_FIELDS = [
  ['server', 'Is there a server side?'],
  ['auth', 'Who handles auth?'],
  ['boundary', 'Delivery boundary'],
]

const acceptanceCount = point => (Array.isArray(point?.acceptance) ? point.acceptance : [])
  .filter(item => String(item?.text ?? '').trim() !== '').length

export function productChainRow({ task, requirement, parent = null }) {
  if (requirement === null || requirement === undefined) {
    return { tone: 'missing', chip: 'No requirement', detail: 'Create a requirement and attach this card first' }
  }
  const points = Array.isArray(requirement.points) ? requirement.points : []
  const acceptance = points.map(point => ({ point, count: acceptanceCount(point) }))
  const total = acceptance.reduce((sum, item) => sum + item.count, 0)
  const detail = `${requirement.code || requirement.id} · ${points.length} feature points · ${total} acceptance criteria`
  const discovery = requirement.discovery ?? {}
  const missingDiscovery = DISCOVERY_FIELDS
    .filter(([key]) => String(discovery[key] ?? '').trim() === '')
    .map(([, label]) => label)
  /* Bug cards derive from failed test cases and have no pointId of their own -- they inherit the parent card's feature point,
     otherwise they fall back to the requirement-level check and blame this card for "other feature points of the same requirement lack acceptance criteria". */
  const ownId = String(task?.pointId ?? '') || String(parent?.pointId ?? '')
  const own = ownId === ''
    ? null
    : acceptance.find(item => String(item.point?.id ?? '') === ownId) ?? null
  if (own !== null) {
    if (own.count === 0) {
      const gaps = [`Missing acceptance: ${own.point.id}`]
      if (missingDiscovery.length > 0) gaps.push(`Missing three questions: ${missingDiscovery.join(', ')}`)
      return { tone: 'warn', chip: 'Incomplete', detail: `${detail} · ${gaps.join(' · ')}` }
    }
    const others = acceptance.filter(item => item !== own && item.count === 0).map(item => item.point.id)
    const notes = [`This card's feature point ${own.point.id} has ${own.count} acceptance criteria`]
    if (others.length > 0) notes.push(`${others.join('/')} of the same requirement still lack acceptance criteria`)
    if (missingDiscovery.length > 0) notes.push(`Requirement three questions unanswered: ${missingDiscovery.join(', ')}`)
    return { tone: 'ok', chip: 'Card ready for acceptance', detail: `${detail} · ${notes.join(' · ')}` }
  }
  const bare = acceptance.filter(item => item.count === 0).map(item => item.point.id)
  if (bare.length > 0) {
    const gaps = [`Missing acceptance: ${bare.join('/')}`]
    if (missingDiscovery.length > 0) gaps.push(`Missing three questions: ${missingDiscovery.join(', ')}`)
    return { tone: 'warn', chip: 'Incomplete', detail: `${detail} · ${gaps.join(' · ')}` }
  }
  const suffix = missingDiscovery.length > 0 ? ` · Requirement three questions unanswered: ${missingDiscovery.join(', ')}` : ''
  return { tone: 'ok', chip: 'Requirement ready for acceptance', detail: `${detail}${suffix}` }
}
