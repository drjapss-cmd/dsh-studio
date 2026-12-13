// Project-level PHI isolation (docs/SPEC.md §6).
//
//   project_regulated = false (DEFAULT) → no PHI screening anywhere. Clean code and marketing cards are never blocked.
//   project_regulated = true            → ONE boundary screen at the intake door. Never per-line inside build/review nodes.
//
// The screen talks to a local Presidio-compatible analyzer over loopback only. When a regulated project's screen
// cannot run, intake fails CLOSED (the card is not created) — the opposite of the memory loader, because here a
// silent skip would leak PHI into agent context.

export const DEFAULT_PHI_URL = 'http://127.0.0.1:5710/redact'

export class PhiError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PhiError'
    this.code = code
  }
}

/** `project_regulated` on a project entry: strict boolean, default false. */
export function sanitizeProjectRegulated(raw) {
  return raw === true
}

export function sanitizeRegulated(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  let url = String(input.presidioUrl ?? DEFAULT_PHI_URL).trim()
  try {
    const parsed = new URL(url)
    // Loopback only: card text containing PHI must never be sent to another host.
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname)) url = DEFAULT_PHI_URL
  } catch { url = DEFAULT_PHI_URL }
  const timeout = Number(input.timeoutMs)
  return { presidioUrl: url, timeoutMs: Number.isFinite(timeout) ? Math.max(500, Math.min(15_000, Math.round(timeout))) : 4000 }
}

/** The project a card/intake belongs to (config.projects entry), or undefined. */
export function projectFor(config, projectId) {
  return (config?.projects ?? []).find(project => project.id === projectId)
}

export function isRegulated(config, projectId) {
  return projectFor(config, projectId)?.project_regulated === true
}

/**
 * The single boundary screen. Returns `{ screened, ok, findings }`.
 *  - non-regulated project  → { screened: false, ok: true } without any network call
 *  - regulated, clean       → { screened: true,  ok: true, findings: [] }
 *  - regulated, PHI found   → throws PhiError('phi_detected')  (halt and ask the user)
 *  - regulated, service down → throws PhiError('screen_unavailable') (fail closed)
 */
export async function screenIntake(config, projectId, text, deps = {}) {
  if (!isRegulated(config, projectId)) return { screened: false, ok: true, findings: [] }
  const settings = sanitizeRegulated(config?.regulated)
  const fetchImpl = deps.fetch ?? globalThis.fetch
  let response
  try {
    response = await fetchImpl(settings.presidioUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: String(text ?? ''), mode: 'intake' }),
      signal: AbortSignal.timeout(settings.timeoutMs),
    })
  } catch (error) {
    throw new PhiError('screen_unavailable', `This project is flagged regulated, but the PHI screen at ${settings.presidioUrl} could not be reached (${String(error?.message ?? error).slice(0, 100)}). The card was not created.`)
  }
  if (!response.ok) throw new PhiError('screen_unavailable', `The PHI screen answered HTTP ${response.status}; the card was not created.`)
  let body
  try { body = await response.json() } catch { throw new PhiError('screen_unavailable', 'The PHI screen returned an unreadable answer; the card was not created.') }
  const findings = Array.isArray(body?.findings) ? body.findings : (Array.isArray(body?.entities) ? body.entities : [])
  if (findings.length > 0 || body?.phi === true || body?.contains_phi === true) {
    const kinds = [...new Set(findings.map(item => String(item?.type ?? item?.entity_type ?? 'PHI')))].slice(0, 6)
    throw new PhiError('phi_detected', `Possible PHI detected at intake${kinds.length > 0 ? ` (${kinds.join(', ')})` : ''}. Remove it and resubmit; the card was not created.`)
  }
  return { screened: true, ok: true, findings: [] }
}
