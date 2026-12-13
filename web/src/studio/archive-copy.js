/**
 * Deliverable archive notices (REQ-2026-003 p3 / c-copy).
 *
 * The old notice hardcoded "Feishu Drive", which became misleading once the sink switched to weknora (PRD R8).
 * Notices now follow the actual sink: weknora notices **do not mention Feishu**; on both success they name both (Feishu is primary);
 * when both is configured and WeKnora fails it is still a Feishu success, but the knowledge-base failure reason is reported.
 *
 * Zero-dependency pure functions: tests/client-units.test.mjs asserts the strings directly, no DOM needed.
 */
const KNOWN = ['feishu', 'weknora', 'both']
const FEISHU_LABEL = 'Feishu Drive'
const WEKNORA_LABEL = 'WeKnora knowledge base'
const clip = (value, max = 120) => {
  const text = String(value ?? '').trim()
  return text.length > max ? text.slice(0, max) + '…' : text
}

/** Unknown/missing sink defaults to feishu: legacy data (only doc.token/url) was always Feishu. */
function providerOf(doc) {
  const value = doc !== null && typeof doc === 'object' ? doc.provider : ''
  return KNOWN.includes(value) ? value : 'feishu'
}

/** Interim notice after registration, before the effective sink is known: must not name Feishu yet. */
export function archivePendingNotice() {
  return 'Registered, archiving deliverable…'
}

/** Success / partial-success notice. doc is the syncArtifact result (provider/primary/sinks/url/error). */
export function archiveNotice(doc, { verb = 'Archived' } = {}) {
  const provider = providerOf(doc)
  const url = typeof doc?.url === 'string' ? doc.url.trim() : ''
  const target = url === '' ? '' : `: ${url}`
  if (provider === 'weknora') return `${verb} to ${WEKNORA_LABEL}${target}`
  if (provider === 'feishu') return `${verb} to ${FEISHU_LABEL}${target}`
  /* both: Feishu is the primary sink, so if it succeeds the archive counts as successful; the WeKnora result is reported separately so nobody assumes both have a copy.
     Each link directly follows its own sink name (previously the Feishu URL trailed the WeKnora name, so copying it gave the wrong link). */
  const feishuPart = `${verb} to ${FEISHU_LABEL} (primary)${target}`
  const weknora = doc?.sinks?.weknora ?? {}
  if (weknora.ok === true) {
    const weknoraUrl = typeof weknora.url === 'string' ? weknora.url.trim() : ''
    return `${feishuPart}; ${WEKNORA_LABEL}${weknoraUrl === '' ? '' : `: ${weknoraUrl}`}`
  }
  const reason = clip(weknora.error === '' || weknora.error === undefined ? 'unknown reason' : weknora.error)
  return `${feishuPart}; ${WEKNORA_LABEL} not written: ${reason}`
}

/** Failure notice: when the primary sink (Feishu) of "both" fails, name it too and give the reason (≤120 chars). */
export function archiveFailureNotice(provider, error) {
  const reason = clip(error === '' || error === undefined || error === null ? 'unknown reason' : error)
  if (provider === 'weknora') return `Archive failed (${WEKNORA_LABEL}): ${reason}`
  if (provider === 'both') return `Archive failed (${FEISHU_LABEL} is the primary sink): ${reason}`
  return `Archive failed (${FEISHU_LABEL}): ${reason}`
}
