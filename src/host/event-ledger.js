/* Event ledger (pure functions).
 *
 * Why it exists: events delivered to webhooks used to be **sent directly from a closure**, leaving no trace
 * in the store, so afterwards there was no way to ask "when was this seq sent and was the content right?"
 * (product rule #7: every seq a webhook receives must be queryable in events).
 *
 * This module only handles the ledger shape and appends: monotonic seq, keep the latest N, treat bad data as absent.
 * The "record first, then deliver" ordering is guaranteed in events.js.
 */

export const EVENT_LEDGER_SIDE_KEY = 'event-ledger'
export const EVENT_LEDGER_CAP = 500

/** Ledger sanitizing: seq only grows, events must be objects. */
export function sanitizeLedger(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const seq = Number(source.seq) > 0 ? Math.floor(Number(source.seq)) : 0
  const events = Array.isArray(source.events)
    ? source.events
      .filter(item => item !== null && typeof item === 'object' && Number(item.seq) > 0)
      .map(item => ({
        seq: Math.floor(Number(item.seq)),
        type: String(item.type ?? ''),
        at: Number(item.at) || 0,
        payload: item.payload !== null && typeof item.payload === 'object' ? item.payload : {},
      }))
      .sort((a, b) => a.seq - b.seq)
    : []
  return { seq: Math.max(seq, events.length > 0 ? events[events.length - 1].seq : 0), events }
}

/** Append a batch of events: assign each a seq; returns the new ledger + the events with seq (order unchanged). */
export function appendEvents(raw, batch, cap = EVENT_LEDGER_CAP) {
  const ledger = sanitizeLedger(raw)
  const list = Array.isArray(batch) ? batch.filter(item => item !== null && typeof item === 'object') : []
  const stamped = []
  let seq = ledger.seq
  for (const event of list) {
    seq += 1
    const entry = {
      seq,
      type: String(event.type ?? ''),
      at: Number(event.at) || Date.now(),
      payload: event.payload !== null && typeof event.payload === 'object' ? event.payload : {},
    }
    ledger.events.push(entry)
    stamped.push({ ...event, seq })
  }
  // Keep only the latest cap entries: the ledger is for troubleshooting and reconciliation, not permanent audit (see recordAudit).
  if (ledger.events.length > cap) ledger.events.splice(0, ledger.events.length - cap)
  return { ledger: { seq, events: ledger.events }, stamped }
}

/** Query the ledger: events after since (exclusive), ascending by seq. */
export function queryLedger(raw, options = {}) {
  const ledger = sanitizeLedger(raw)
  const since = Number(options.since) > 0 ? Math.floor(Number(options.since)) : 0
  const limit = Math.max(1, Math.min(500, Number(options.limit) || 100))
  const type = String(options.type ?? '').trim()
  const events = ledger.events.filter(item => item.seq > since && (type === '' || item.type === type))
  return {
    lastSeq: ledger.seq,
    total: ledger.events.length,
    events: events.slice(0, limit),
  }
}
