/* Conditional blocking: when blocking, record "what we are waiting for"; when the condition is met, the system unblocks automatically.
 *
 * Previously `blocked` was only `{ by, at, reason }` and the reason was free text. So for **machine-checkable** waits like "waiting for human sign-off"
 * or "close the child cards first", once the person had signed and the child cards were all done, the marker still hung there and a person had to
 * click "Unblock" again (2026-11-26 real machine: BUG-001 was still judged "still has a blocked marker" after the human signed).
 *
 * Now: a block can carry an `until` condition code; only blocks whose `by` is agent / System are unblocked automatically -
 * a block set by a person's own hand (`by` is a person's name) always waits for that person to click; the platform does not decide for people.
 * Legacy data without `until` gets a one-time guess from reason keywords, without changing stored records.
 */

export const BLOCK_UNTIL = ['human-signoff', 'sub-cards-done']

export const BLOCK_UNTIL_LABEL = {
  'human-signoff': 'Human acceptance sign-off',
  'sub-cards-done': 'All child cards done',
}

const AUTO_BY = ['agent', 'System', '系统']

/** Recognize the condition from reason (one-time guess for legacy data without until; better to miss than to unblock by mistake). */
const INFER = [
  [/先收口子卡|先关子卡|子卡没完成|子卡未完成|子卡还没|close (the )?child cards first|child cards? (not|still not) (done|complete)/i, 'sub-cards-done'],
  [/人工签字|人工验收签字|人工两签|AI 签字|准出只认人|准出闸门只认人|只认人签|human sign-?off|human acceptance sign-?off|only humans? can sign|exit gate only accepts humans?/i, 'human-signoff'],
]

/** What is this block waiting for? No condition written means '' (purely a human judgment, no automatic unblock). */
export function blockUntilOf(task) {
  const explicit = String(task?.blocked?.until ?? '')
  if (BLOCK_UNTIL.includes(explicit)) return explicit
  const reason = String(task?.blocked?.reason ?? '')
  for (const [pattern, code] of INFER) {
    if (pattern.test(reason)) return code
  }
  return ''
}

/** Automatic unblocking only applies to blocks set by agent / System; blocks set by people always return false. */
export function autoUnblockEligible(task) {
  const by = String(task?.blocked?.by ?? '')
  return AUTO_BY.includes(by)
}

/** Is the waiting condition satisfied now? */
export function blockUntilMet(task, tasks = []) {
  const code = blockUntilOf(task)
  if (code === '') return false
  if (code === 'human-signoff') {
    const sign = task?.signoff ?? null
    /* Only actorKind=human counts: AI proxy signing (agent) does not count, same standard as the exit gate. */
    return sign !== null && String(sign.actorKind ?? '') === 'human'
  }
  if (code === 'sub-cards-done') {
    const children = (Array.isArray(tasks) ? tasks : []).filter(item => item?.parent === task?.id)
    return children.length > 0 && children.every(item => item.status === 'done')
  }
  return false
}

/** Should it be unblocked automatically? (condition code exists + set by agent/System + condition satisfied) */
export function shouldAutoUnblock(task, tasks = []) {
  if (task?.blocked === null || task?.blocked === undefined) return false
  if (!autoUnblockEligible(task)) return false
  return blockUntilMet(task, tasks)
}

/** Note written to history on automatic unblocking. */
export function autoUnblockNote(task) {
  const code = blockUntilOf(task)
  if (code === '') return 'System unblocked automatically: the waiting condition is met'
  return `System unblocked automatically: ${BLOCK_UNTIL_LABEL[code] ?? code} is met`
}
