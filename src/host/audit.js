/* Shape of audit entries: summary only, no bodies or secrets. Extracted from domain.js. */

export function sanitizeAuditEntry(raw, index) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const route = String(input.route ?? '').slice(0, 120)
  if (route === '') return null
  return {
    id: String(input.id ?? `au-${index}`).slice(0, 60),
    at: Number.isFinite(input.at) ? Number(input.at) : 0,
    by: String(input.by ?? '').slice(0, 40) || 'User',
    route,
    level: ['read', 'write', 'admin'].includes(input.level) ? input.level : 'write',
    status: Number.isFinite(input.status) ? Number(input.status) : 0,
    ok: input.ok === true,
    summary: String(input.summary ?? '').slice(0, 200),
  }
}

export function sanitizeAudit(input) {
  if (!Array.isArray(input)) return []
  const out = []
  for (const raw of input.slice(-1000)) {
    const item = sanitizeAuditEntry(raw, out.length)
    if (item !== null) out.push(item)
  }
  return out
}

/** Audit summary: picks a few fields from the request body that identify what happened; **no bodies, no secrets**. */
export function auditSummary(body) {
  if (body === null || typeof body !== 'object') return ''
  const parts = []
  for (const key of ['id', 'taskId', 'name', 'title', 'version', 'status', 'action', 'reason', 'project', 'requirementId', 'releaseId', 'expertId']) {
    const value = body[key]
    if (typeof value === 'string' && value.trim() !== '') parts.push(`${key}=${value.trim().slice(0, 40)}`)
  }
  for (const key of ['taskIds', 'caseIds', 'members']) {
    if (Array.isArray(body[key]) && body[key].length > 0) parts.push(`${key}=${body[key].length}`)
  }
  return parts.join(' ').slice(0, 200)
}
