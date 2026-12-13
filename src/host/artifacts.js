/* Merge rules for deliverables (pure functions).
 *
 * 2026-12-01 on a real machine: cards in Pending Review / Pending Testing / Pending Acceptance showed "missing body" everywhere -
 * because /task/update passes artifacts as a **full replacement**: one "push card" overwrote deliverables others had registered, with bodies,
 * into empty shells with only a title (sanitizeArtifact gives only title for strings). This now merges:
 *   · with the same id or the same title, if the new entry has no body it inherits the old body (ref / doc / docs inherited together);
 *   · an old entry **with a body** that has no same-named entry in the new list is kept - pushing a card should not delete evidence on the side;
 *   · everything else follows the new list (in the new order).
 */
/** Pre-check before syncing: do not create empty documents in Drive when there is no body.
 *  Returns an empty string = OK to sync; otherwise a human-readable reason (the caller records doc.error and refuses the upload). */
export function artifactSyncBlocker(content) {
  return String(content ?? '').trim() === ''
    ? 'This deliverable has no body: first add one on the card under "Deliverables -> Body" (or point ref at an existing file), then sync'
    : ''
}

/** Extract a file path from the title.
 *
 *  On a real machine: agents tend to write the path into the title when registering a deliverable (`Test report: /tmp/studio-wt-test/...-test-report.md`),
 *  leaving ref empty - so `artifactBody` cannot read a body, and the Drive document has only a title + "no body yet".
 *  This recognizes the path and puts it in ref, so the body can be read back from disk. (Only absolute paths or relative paths with a directory are recognized;
 *  bare file names are not guessed - a same-named file may exist in any repo.) */
export function refFromTitle(title) {
  /* Strip URLs first: titles are often like "...report.md (Drive https://e.com/f/1)"; otherwise
     the `s:/` in `https://` would be taken as a Windows drive letter. */
  const text = String(title ?? '').replace(/[a-z]+:\/\/[^\s）)]+/gi, ' ')
  const match = text.match(/[A-Za-z]:[\\/][^\s"'<>|（(]+/) ?? text.match(/\/(?![\/\s])[^\s"'<>|（(]+/)
  if (match === null) return ''
  let raw = match[0]
  let start = Number(match.index) || 0
  /* For relative paths, include the leading "directory/" too, otherwise docs/api.md would be cut to /api.md. */
  while (start > 0 && /[A-Za-z0-9._-]/.test(text[start - 1])) {
    start -= 1
    raw = text[start] + raw
  }
  const candidate = raw.replace(/[.,;:!?）)、，,；;！!？?]+$/, '')
  if (candidate.length < 4 || candidate.length > 500) return ''
  return candidate
}
/** Whether to archive to Drive immediately after a deliverable is registered.
 *
 *  An explicit argument wins (true / false); when not passed, use the setting "auto-archive when an expert registers a deliverable"
 *  (`config.feishu.autoSyncArtifacts`, on by default).
 *  Previously this switch was **write-only** - turning it off did nothing and archiving continued (2026-12-01 on a real machine: the user thought it was off,
 *  and the Drive folder kept growing). */
export function wantsArtifactSync(config, sync) {
  if (sync === true) return true
  if (sync === false) return false
  return config?.feishu?.autoSyncArtifacts !== false
}

export function mergeArtifacts(existing, incoming) {
  const old = Array.isArray(existing) ? existing : []
  const next = Array.isArray(incoming) ? incoming : []
  const idOf = item => String(item?.id ?? '').trim()
  const titleOf = item => String(item?.title ?? '').trim().toLowerCase()
  const oldById = new Map(old.map(item => [idOf(item), item]).filter(([key]) => key !== ''))
  const oldByTitle = new Map(old.map(item => [titleOf(item), item]).filter(([key]) => key !== ''))
  const used = new Set()
  const out = next.map(item => {
    const previous = oldById.get(idOf(item)) ?? oldByTitle.get(titleOf(item))
    if (previous === undefined) return item
    used.add(previous)
    if (String(item?.content ?? '') !== '') return item
    return {
      ...previous,
      ...item,
      content: String(previous.content ?? ''),
      ref: String(item?.ref ?? '') === '' ? String(previous.ref ?? '') : item.ref,
      doc: item?.doc !== undefined && item.doc !== null ? item.doc : previous.doc,
      docs: item?.docs !== undefined && item.docs !== null ? item.docs : previous.docs,
    }
  })
  for (const item of old) {
    if (used.has(item)) continue
    if (String(item?.content ?? '').trim() === '') continue
    out.push(item)
  }
  return out
}
