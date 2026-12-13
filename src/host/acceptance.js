/* Acceptance criteria (pure functions): the line-by-line "what counts as done" on a feature point, the anchor of the whole chain.
 *
 * It connects three places:
 *   1. Card splitting - a feature point's acceptance criteria become the card's acceptance checklist as-is (previously a generic per-type template was used, and ticking it had nothing to do with acceptance)
 *   2. Test cases - each test case can be attached to one acceptance criterion (acceptanceId)
 *   3. Matrix - only a **passing** test case attached to a criterion counts as covering it
 *
 * Kept in its own module so domain.js does not exceed the 2000-line gate, and so unit tests can verify these three parts directly.
 */

export function sanitizeAcceptanceItem(raw, index) {
  if (raw === null || raw === undefined) return undefined
  const source = typeof raw === 'string' ? { text: raw } : raw
  const text = String(source.text ?? '').trim().slice(0, 300)
  if (text.length === 0) return undefined
  /* Evidence-type criteria: some acceptance criteria cannot be written as executable test cases (review conclusions, test reports, product acceptance records...),
     and are proven by deliverables. A criterion that declares evidence.kind is judged covered when "the feature point has a deliverable of this kind and it is delivered";
     criteria without it are still judged by "a passing test case attached to it", unchanged. */
  const evidenceKind = String(source.evidence?.kind ?? source.evidenceKind ?? '').trim().slice(0, 24)
  const evidenceNote = String(source.evidence?.note ?? '').trim().slice(0, 200)
  const item = {
    id: String(source.id ?? `a${index + 1}`).trim().slice(0, 24) || `a${index + 1}`,
    text,
    done: source.done === true,
  }
  const evidenceMatch = String(source.evidence?.match ?? source.evidenceMatch ?? '').trim().slice(0, 60)
  if (evidenceKind !== '') {
    item.evidence = {
      kind: evidenceKind,
      /* match: words that must appear in the deliverable title ("architecture review", "test report", "product acceptance"...).
         Without match, only kind is checked - when a feature point has several reports this catches them all, so give it whenever possible. */
      ...(evidenceMatch !== '' ? { match: evidenceMatch } : {}),
      ...(evidenceNote !== '' ? { note: evidenceNote } : {}),
    }
  }
  return item
}

/** Used when splitting cards: turn a feature point's acceptance criteria into the card's acceptance checklist (ids stay the same so the matrix can recognize them). */
export function checklistFromAcceptance(acceptance) {
  const list = Array.isArray(acceptance) ? acceptance : []
  return list
    .map((item, index) => sanitizeAcceptanceItem(item, index))
    .filter(item => item !== undefined)
    .map(item => ({ id: item.id, text: item.text.slice(0, 200), done: false, by: '', at: 0, note: '' }))
}

/** The fixed checklist item on Clarify cards: "search history first" (REQ-2026-001 / p3).
 *
 * Why it must be a checklist item: the dispatch prompt is only a soft constraint, and the exit gate (executor.taskExitGate)
 * only blocks on "N checklist items are still unchecked" - with only a prompt, the model skips the search and the card can still be pushed forward.
 *
 * Three cases where it is not added: not the Clarify column; someone already wrote an acceptance criterion containing "search"/"检索" in the checklist (the one inherited from splitting wins);
 * the checklist has already reached the 30-item cap (the cap in sanitizeChecklist), so an added item would be truncated anyway.
 * Returns a new array; does not modify the input.
 */
export const CLARIFY_HISTORY_ITEM_ID = 'c-history'

export function withClarifyHistoryItem(checklist, status) {
  const list = Array.isArray(checklist) ? checklist : []
  const next = list.slice()
  if (status !== 'clarify') return next
  if (next.length >= 30) return next
  if (next.some(item => String(item?.id ?? '') === CLARIFY_HISTORY_ITEM_ID)) return next
  if (next.some(item => /检索|search/i.test(String(item?.text ?? '')))) return next
  next.push({
    id: CLARIFY_HISTORY_ITEM_ID,
    text: 'Searched past conclusions (if hit, state reuse/overturn; if no hit, write "Searched, no hits")',
    done: false,
    by: '',
    at: 0,
    note: '',
  })
  return next
}

/* A card's checklist items and the feature point it is attached to (the requirement's acceptance) are two separate places: copied over when splitting cards, then each is written on its own.
   On a real machine, Product added 8 checklist items on the card while p2 in the requirement still had 0 acceptance criteria - the collaboration chain honestly marked it yellow
   "Product to complete", and requirement-level exit was blocked too (2026-11-26 .218). */

const normText = value => String(value ?? '').replace(/\s+/g, '').toLowerCase()

/** Write checklist items newly added on the card back to the feature point it is attached to. Returns whether it was actually written (duplicate / no feature point attached -> false). */
export function appendPointAcceptance(state, task, text) {
  const requirementId = String(task?.requirementId ?? '')
  const pointId = String(task?.pointId ?? '')
  const clean = String(text ?? '').trim().slice(0, 200)
  if (requirementId === '' || pointId === '' || clean === '') return false
  const requirement = (state?.requirements ?? []).find(item => String(item?.id ?? '') === requirementId)
  if (requirement === undefined) return false
  const point = (requirement.points ?? []).find(item => String(item?.id ?? '') === pointId)
  if (point === undefined) return false
  const list = Array.isArray(point.acceptance) ? point.acceptance : []
  if (list.some(item => normText(item?.text) === normText(clean))) return false
  point.acceptance = [...list, { id: `a${list.length + 1}`, text: clean }].slice(0, 30)
  requirement.updatedAt = Date.now()
  return true
}

/** Does the feature point this card is attached to have acceptance criteria in the requirement? If not, return a reminder (exit warning, not a blocker). */
export function pointAcceptanceGap(state, task) {
  const requirementId = String(task?.requirementId ?? '')
  const pointId = String(task?.pointId ?? '')
  if (requirementId === '' || pointId === '') return ''
  const requirement = (state?.requirements ?? []).find(item => String(item?.id ?? '') === requirementId)
  const point = (requirement?.points ?? []).find(item => String(item?.id ?? '') === pointId)
  if (point === undefined) return ''
  const count = (Array.isArray(point.acceptance) ? point.acceptance : []).filter(item => String(item?.text ?? '').trim() !== '').length
  if (count > 0) return ''
  return `Feature point ${pointId} has no acceptance criteria in the requirement yet (the collaboration chain will mark it yellow "Product to complete", and requirement-level exit will also be blocked): ask Product to add one on the requirement page, or add one on this card's checklist (it is written back to the feature point automatically)`
}
