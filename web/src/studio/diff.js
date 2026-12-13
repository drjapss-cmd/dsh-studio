/* Line-level diff for requirement baseline comparison. Pure functions, no React, easy to unit test. */

const LIMIT = 800

/** Split into lines; also drops the extra trailing blank line left by the textarea. */
export function splitLines(text) {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n')
  if (raw === '') return []
  const lines = raw.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/**
 * Line-level diff (LCS). Returns [{ kind: 'same' | 'add' | 'del', text }].
 * Files that are too large get a summary only -- an O(n*m) DP on long text would freeze the page.
 */
export function diffLines(before, after) {
  const a = splitLines(before)
  const b = splitLines(after)
  if (a.length > LIMIT || b.length > LIMIT) {
    return [
      { kind: 'del', text: `(Original baseline: ${a.length} lines, over the ${LIMIT}-line comparison limit)` },
      { kind: 'add', text: `(Current document: ${b.length} lines)` },
    ]
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const rows = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { rows.push({ kind: 'same', text: a[i] }); i += 1; j += 1; continue }
    if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ kind: 'del', text: a[i] }); i += 1; continue }
    rows.push({ kind: 'add', text: b[j] })
    j += 1
  }
  while (i < a.length) { rows.push({ kind: 'del', text: a[i] }); i += 1 }
  while (j < b.length) { rows.push({ kind: 'add', text: b[j] }); j += 1 }
  return rows
}

/** Counts additions and deletions only, for the header row. */
export function diffSummary(rows) {
  const list = Array.isArray(rows) ? rows : []
  return {
    added: list.filter(row => row.kind === 'add').length,
    removed: list.filter(row => row.kind === 'del').length,
    same: list.filter(row => row.kind === 'same').length,
  }
}
