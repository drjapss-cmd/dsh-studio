// Count limits: previously hard-coded in routes (60 / 60 / 40), silently dropping data when exceeded.
// Extracted so they are configurable and to keep domain.js under its 2000-line gate.

export const LIMIT_DEFAULTS = { casesPerTask: 60, runKeys: 60, artifactsPerTask: 40, overrideMax: 3 }

export function sanitizeLimits(raw) {
  const base = { casesPerTask: 60, runKeys: 60, artifactsPerTask: 40, overrideMax: 3 }
  if (raw === null || typeof raw !== 'object') return base
  const pick = (value, fallback, max) => {
    const number = Number(value)
    if (!Number.isFinite(number) || number <= 0) return fallback
    return Math.min(max, Math.max(1, Math.round(number)))
  }
  return {
    casesPerTask: pick(raw.casesPerTask, base.casesPerTask, 500),
    runKeys: pick(raw.runKeys, base.runKeys, 500),
    artifactsPerTask: pick(raw.artifactsPerTask, base.artifactsPerTask, 500),
    // Forced overrides allowed within the Insights window: beyond this it turns red ("this escape hatch is used too often").
    overrideMax: pick(raw.overrideMax, base.overrideMax, 100),
  }
}
