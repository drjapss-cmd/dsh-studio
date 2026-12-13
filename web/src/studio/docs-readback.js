/**
 * Read-back verification after saving (REQ-2026-003 p3 / R7).
 *
 * After the panel saves `docs`, compare the submitted value with `state.config.docs` returned by /config (or GET /state again):
 * show "Saved" only when they match and report an error otherwise -- otherwise half-applied configs such as "200 returned but a project override is missing" go unnoticed.
 *
 * Zero-dependency pure functions: imported directly by tests/client-units.test.mjs, no DOM / components needed.
 *
 * Comparison rules:
 *   · provider equal;
 *   · perProject deep-equal (key order irrelevant);
 *   · weknora.{baseUrl,tenantId,knowledgeBaseId} equal;
 *   · apiKey is not compared (read-back is always ''), only apiKeySet === (configured before saving || a new key was entered this time).
 */
const asText = value => (value === undefined || value === null ? '' : String(value))
const asTable = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {})

/** Initial value of the panel's "Project-level overrides" section: docs.perProject → overrides array.
    No "is the project still in the list" filtering here -- historical keys missing from /state.projects are kept (R9 forbids silent removal). */
export function overridesFromDocs(perProject) {
  return Object.entries(asTable(perProject)).map(([id, provider]) => ({ id, provider }))
}

/** An empty array means the read-back matches; otherwise one line per item: "field: submitted X / read back Y". */
export function diffDocsReadback(sent, readback, { apiKeySetBefore = false } = {}) {
  const diffs = []
  const outbound = asTable(sent)
  const inbound = asTable(readback)

  const sentProvider = asText(outbound.provider)
  const readProvider = asText(inbound.provider)
  if (sentProvider !== readProvider) {
    diffs.push(`provider: submitted ${sentProvider === '' ? '(empty)' : sentProvider} / read back ${readProvider === '' ? '(empty)' : readProvider}`)
  }

  const sentTable = asTable(outbound.perProject)
  const readTable = asTable(inbound.perProject)
  const keys = [...new Set([...Object.keys(sentTable), ...Object.keys(readTable)])].sort()
  const changed = keys.filter(key => asText(sentTable[key]) !== asText(readTable[key]))
  if (changed.length > 0) {
    const detail = changed
      .map(key => `${key} submitted ${asText(sentTable[key]) === '' ? '(none)' : asText(sentTable[key])} / read back ${asText(readTable[key]) === '' ? '(none)' : asText(readTable[key])}`)
      .join('；')
    diffs.push('perProject: ' + detail)
  }

  const sentSink = asTable(outbound.weknora)
  const readSink = asTable(inbound.weknora)
  for (const field of ['baseUrl', 'tenantId', 'knowledgeBaseId']) {
    if (asText(sentSink[field]) !== asText(readSink[field])) {
      diffs.push(`weknora.${field}: submitted ${asText(sentSink[field]) === '' ? '(empty)' : asText(sentSink[field])} / read back ${asText(readSink[field]) === '' ? '(empty)' : asText(readSink[field])}`)
    }
  }
  if (asText(readSink.apiKey) !== '') diffs.push('weknora.apiKey: read-back must not contain plaintext')
  const expectSet = apiKeySetBefore === true || asText(sentSink.apiKey) !== ''
  if (inbound.weknora === undefined || readSink.apiKeySet !== expectSet) {
    diffs.push(`weknora.apiKeySet: expected ${expectSet} / read back ${String(readSink.apiKeySet)}`)
  }
  return diffs
}
