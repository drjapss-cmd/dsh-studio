// Event bus: what happens inside the platform should be knowable outside too (CI triggers, IM notifications, ticket sync).
// Any number of subscribers can register; one subscriber throwing affects neither the others nor the main flow.
//
// Two kinds of subscriber with different semantics:
//   subscribe()        -- in-process, synchronous, immediate. For internal logic (tests also use it to assert synchronous fan-out).
//   subscribeDurable() -- **record first, then deliver**. For external consumers (webhook): any event sent out is already
//                         in the events ledger and can be looked up by seq (product rule #7: no phantom events).
import { appendEvents, sanitizeLedger, EVENT_LEDGER_SIDE_KEY } from './event-ledger.js'

const subscribers = []
const durableSubscribers = []

/** Subscribe: returns the unsubscribe function. */
export function subscribe(handler) {
  if (typeof handler !== 'function') throw new Error('subscribe requires a function')
  subscribers.push(handler)
  return () => {
    const at = subscribers.indexOf(handler)
    if (at >= 0) subscribers.splice(at, 1)
  }
}

/** Subscription after recording (used by webhook): events the handler receives always carry a seq and are already in the events ledger. */
export function subscribeDurable(handler) {
  if (typeof handler !== 'function') throw new Error('subscribeDurable requires a function')
  durableSubscribers.push(handler)
  return () => {
    const at = durableSubscribers.indexOf(handler)
    if (at >= 0) durableSubscribers.splice(at, 1)
  }
}

/* Ledger read/write is injected by index.js (store has readSide/writeSide).
   When not injected (unit tests, pure logic) it degrades to "don't record, deliver directly" and never blocks business logic. */
let sink = null
export function configureEventLedger(store) {
  sink = store ?? null
}

let queue = []
let flushing = null

/** Emit an event: fan out synchronously to in-process subscribers, queue it for recording, and deliver to durable subscribers once recorded. */
export function emitEvent(type, payload = {}) {
  const event = { type: String(type), at: Date.now(), payload }
  for (const handler of subscribers) {
    try { handler(event) } catch { /* the subscriber's own problem */ }
  }
  queue.push(event)
  void drain()
  return event
}

/** Write the queue into the ledger, then deliver. Returns a promise that tests and verify scripts can await. */
export function flushEvents() {
  return drain()
}

function drain() {
  if (flushing !== null) return flushing
  flushing = (async () => {
    // Yield one event-loop turn: events emitted back-to-back are merged into one batch to write to disk less often.
    await new Promise(resolve => setTimeout(resolve, 0))
    while (queue.length > 0) {
      const batch = queue.splice(0)
      if (sink === null) {
        // No ledger attached (e.g. pure-function tests): deliver directly, seq defaults to 0; the caller knows there is no ledger.
        for (const event of batch) fanOutDurable(event)
        continue
      }
      let stamped = batch
      try {
        const raw = await sink.readSide(EVENT_LEDGER_SIDE_KEY)
        const result = appendEvents(sanitizeLedger(raw), batch)
        await sink.writeSide(EVENT_LEDGER_SIDE_KEY, result.ledger)
        stamped = result.stamped
      } catch {
        /* If recording fails, do not deliver: better that external consumers miss an event than receive one that cannot be looked up. */
        continue
      }
      for (const event of stamped) fanOutDurable(event)
    }
  })().catch(() => {}).finally(() => {
    flushing = null
    if (queue.length > 0) void drain()
  })
  return flushing
}

function fanOutDurable(event) {
  for (const handler of durableSubscribers) {
    try { handler(event) } catch { /* same as above */ }
  }
}

export function subscriberCount() {
  return subscribers.length + durableSubscribers.length
}
