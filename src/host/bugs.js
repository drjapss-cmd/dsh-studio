// Severity when auto-creating a bug card: follow the failing case's own priority, no longer always p2.
// Pure function, easy to unit test; card creation is in index.js autoBugFromCase.

export const SEVERITY_ORDER = ['p0', 'p1', 'p2', 'p3']

/**
 * @param casePriority case priority (p0-p3, defaults to p2)
 * @param cardStatus   column the card is currently in; a failure in Awaiting Acceptance / Done means a regression, so severity is raised one level
 */
export function bugSeverityFor(casePriority, cardStatus) {
  const raw = String(casePriority ?? '').trim().toLowerCase()
  let index = SEVERITY_ORDER.indexOf(raw)
  if (index < 0) index = SEVERITY_ORDER.indexOf('p2')
  // "A card in Done / Awaiting Acceptance failed a run" matters more than a failure in In Development: raise one level (capped at p0)
  const regression = cardStatus === 'done' || cardStatus === 'accept'
  if (regression && index > 0) index -= 1
  const severity = SEVERITY_ORDER[index]
  const priority = severity === 'p0' ? 'urgent' : severity === 'p3' ? 'relaxed' : 'normal'
  return { severity, priority, regression }
}
