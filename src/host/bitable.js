// Mirror board cards to a Feishu Bitable: one Record = one card.
// Only responsible for "card -> record fields" and batching; the actual lark-cli run is in index.js (needs markHealth and reuses runCommand).
//
// The table needs these columns (names must match; TODO(i18n): the Chinese column names below belong to an existing external table and are kept as wire values): code / title / status / owner / priority / requirement / updated at

export const BITABLE_FIELDS = ['编号', '标题', '状态', '负责人', '优先级', '需求', '更新时间']
export const BATCH_LIMIT = 200

export function cardToRecord(task) {
  return {
    '编号': String(task?.code ?? '').trim() || String(task?.id ?? ''),
    '标题': String(task?.title ?? '').slice(0, 200),
    '状态': String(task?.status ?? ''),
    '负责人': String(task?.expert ?? ''),
    '优先级': String(task?.priority ?? ''),
    '需求': String(task?.requirementId ?? ''),
    '更新时间': Number(task?.updatedAt) > 0 ? new Date(Number(task.updatedAt)).toISOString() : '',
  }
}

/** At most 200 per batch; split into batches beyond that (writes to the same table must be serial, otherwise concurrency errors occur). */
export function recordsPayload(cards) {
  const list = (Array.isArray(cards) ? cards : []).map(cardToRecord)
  const batches = []
  for (let index = 0; index < list.length; index += BATCH_LIMIT) batches.push(list.slice(index, index + BATCH_LIMIT))
  return batches
}

/**
 * Actual mirroring: write to the Bitable serially in batches of 200.
 * runCommand / markHealth are injected by index.js (submodules do not depend back on the host).
 */
export async function mirrorCards(store, config, options, deps) {
  // Receive the injected capabilities under aliases: runCommand / markHealth of the same name belong to the host module, which submodules should not import
  const { runCommand: run, markHealth: health } = deps ?? {}
  const gaps = mirrorConfigGaps(config)
  if (gaps.length > 0) return { ok: false, error: 'Bitable is not configured yet: ' + gaps.join(', ') + ' (Settings → Feishu bot)' }
  const requirementId = String(options?.requirementId ?? '')
  const cards = (store.snapshot().tasks ?? []).filter(task => requirementId === '' || task.requirementId === requirementId)
  const batches = recordsPayload(cards)
  if (options?.dryRun === true) return { ok: true, dryRun: true, cards: cards.length, batches: batches.map(batch => batch.length) }
  const probe = await run('lark-cli', ['--version'], 8000)
  if (!probe.ok) {
    health?.('feishu', 'fail', 'No usable lark-cli')
    return { ok: false, error: 'No usable lark-cli on the server; mirroring needs it on the server with user authorization completed' }
  }
  const created = []
  for (const batch of batches) {
    const result = await run('lark-cli', [
      'base', '+record-batch-create',
      '--base-token', String(config.feishu.baseToken).trim(),
      '--table-id', String(config.feishu.tableId).trim(),
      '--json', JSON.stringify({ create_records: batch }),
      '--as', 'user',
    ], 60000)
    if (!result.ok) {
      health?.('feishu', 'fail', 'Bitable write failed: ' + String(result.stderr || '').slice(0, 160))
      return { ok: false, error: 'Bitable write failed: ' + String(result.stderr || result.stdout || '').slice(0, 300), created }
    }
    let parsed = {}
    try { parsed = JSON.parse(String(result.stdout || '{}')) } catch { parsed = {} }
    for (const id of (parsed.record_id_list ?? [])) created.push(String(id))
  }
  health?.('feishu', 'ok', 'Bitable mirrored ' + created.length + ' records')
  return { ok: true, cards: cards.length, created: created.length, batches: batches.map(batch => batch.length) }
}

/** If no table is configured, say so plainly so the caller does not assume it was written. */
export function mirrorConfigGaps(config) {
  const gaps = []
  if (String(config?.feishu?.baseToken ?? '').trim() === '') gaps.push('baseToken (Bitable app_token)')
  if (String(config?.feishu?.tableId ?? '').trim() === '') gaps.push('tableId (data table id)')
  return gaps
}
