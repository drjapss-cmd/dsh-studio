// HTTP layer for /state: data + ETag/304.
//
// Why a separate layer: with thousands of cards the full state is 1-2 MB, the frontend polls every 15 s and re-downloads it each time,
// while most polls get exactly the same thing as the previous one. An ETag (data version + viewer) blocks the duplicate body:
// unchanged -> reply 304 and send zero bytes; changed -> send the full state.
//
// Another benefit of a standalone module: this logic can be unit-tested with fake req/res, without starting the whole dsh host.

import { createHash } from 'node:crypto'

const INJECTED = ['publicState', 'getDispatcher', 'sendJson']
let host = {
  publicState: () => ({}),
  getDispatcher: () => undefined,
  sendJson: () => {},
}

/** Host capabilities are injected by configureStateRoutes() (same pattern as the other routes/*.js). */
export function configureStateRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

/**
  * ETag = data version + viewer. A version change must always resend; different people see different scopes, so they cannot share one cache.
  * The viewer comes from req.studioActor written by unified login (empty string when not logged in, so everyone shares one version).
 */
export function stateEtag(revision, viewer) {
  // The name must be hashed: if non-ASCII names were simply filtered to underscores, two people would get the same ETag.
  const name = String(viewer ?? '').trim()
  const who = name === '' ? 'anon' : createHash('sha1').update(name).digest('hex').slice(0, 10)
  return 'W/"' + String(Number(revision) || 0) + '-' + who + '"'
}

/** GET /state (and `/`): carries an ETag, returns 304 on a match. Returns true when the request has been handled. */
export function handleStateRoute({ method, route, req, res, store }) {
  if (method !== 'GET' || (route !== '/' && route !== '/state')) return false
  const asked = String(req?.headers?.['if-none-match'] ?? '')
  /* Take the revision first to check the ETag, then build the full state.
        The order used to be reversed: although 304 sends zero bytes, publicState (which includes the exit-gate calculation for each requirement)
        was recomputed every time for nothing. With thousands of cards that is pure waste. */
  const revision = typeof store?.snapshot === 'function' ? Number(store.snapshot().revision) || 0 : null
  if (revision !== null) {
    const etag = stateEtag(revision, req?.studioActor ?? '')
    if (asked !== '' && asked === etag) {
      if (typeof res?.writeHead === 'function') res.writeHead(304, { etag, 'cache-control': 'no-cache' })
      else if (typeof res?.setHeader === 'function') res.setHeader('etag', etag)
      res?.end?.()
      return true
    }
  }
  const dispatcher = host.getDispatcher()
  const state = host.publicState(store)
  const body = dispatcher === undefined ? { ok: true, state } : { ok: true, state: { ...state, agents: dispatcher.status() } }
  const etag = stateEtag(body.state?.revision, req?.studioActor ?? '')
  if (asked !== '' && asked === etag) {
    if (typeof res?.writeHead === 'function') res.writeHead(304, { etag, 'cache-control': 'no-cache' })
    else if (typeof res?.setHeader === 'function') res.setHeader('etag', etag)
    res?.end?.()
    return true
  }
  if (typeof res?.setHeader === 'function') {
    res.setHeader('etag', etag)
    res.setHeader('cache-control', 'no-cache')
  }
  host.sendJson(res, 200, body)
  return true
}
