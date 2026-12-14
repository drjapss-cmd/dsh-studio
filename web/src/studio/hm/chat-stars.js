/* Starred sessions: a local preference (which conversations this browser keeps in "Starred"), persisted in `localStorage`.

   No I/O happens at import and nothing is fetched: the storage is injected (the tests pass a fake) and every access is wrapped, so a browser with no storage
   (private mode, a policy) keeps the stars in memory for this tab and says so (`persisted: false`) instead of throwing. The value is a JSON array of session ids
   under `hm.chat.starred`; a corrupt value reads as "nothing starred", never as a crash. Pure otherwise: `chatStarsParse` / `chatStarsToggle` take plain values. */

export const chatStarsKey = 'hm.chat.starred'

const chatStarsText = value => (value === undefined || value === null ? '' : String(value).trim())

/** A stored value -> the starred session ids (deduplicated, junk dropped). A missing / corrupt value is "nothing starred". */
export function chatStarsParse(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return []
  let parsed
  try { parsed = JSON.parse(raw) } catch { return [] }
  const list = Array.isArray(parsed) ? parsed : (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.ids) ? parsed.ids : [])
  const seen = new Set()
  const out = []
  for (const value of list) {
    const id = chatStarsText(value)
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** The new id list after starring / unstarring `id`: a fresh array (the input is never changed); an empty id changes nothing. */
export function chatStarsToggle(ids, id) {
  const list = (Array.isArray(ids) ? ids : []).map(chatStarsText).filter(value => value !== '')
  const key = chatStarsText(id)
  if (key === '') return list
  return list.includes(key) ? list.filter(value => value !== key) : [...list, key]
}

/**
 * The star store: `get()` -> frozen { ids, persisted }; `toggle(id)`; `subscribe(listener)`; `reset()` (a test seam that also clears the stored key).
 * `persisted` is true only while the injected storage can really be read and written; false means the list lives in memory only.
 */
export function chatStarsCreate({ storage = null, key = chatStarsKey } = {}) {
  let loaded = false
  let ids = []
  let persisted = false
  let snapshot = Object.freeze({ ids: Object.freeze([]), persisted })
  const listeners = new Set()

  const publish = () => {
    const next = Object.freeze({ ids: Object.freeze(ids.slice()), persisted })
    const same = next.persisted === snapshot.persisted && next.ids.length === snapshot.ids.length && next.ids.every((value, index) => value === snapshot.ids[index])
    if (same) return
    snapshot = next
    for (const listener of [...listeners]) { try { listener() } catch { /* a bad subscriber must not break the others */ } }
  }
  const load = () => {
    if (loaded) return
    loaded = true
    if (storage === null || storage === undefined) { persisted = false; publish(); return }
    try {
      ids = chatStarsParse(storage.getItem(key))
      persisted = true
    } catch {
      ids = []
      persisted = false
    }
    publish()
  }
  const write = () => {
    if (storage === null || storage === undefined) { persisted = false; return }
    try { storage.setItem(key, JSON.stringify(ids)); persisted = true } catch { persisted = false }
  }

  return {
    key,
    /** { ids, persisted }: the same frozen object until something really changes (useSyncExternalStore wants that). */
    get() { load(); return snapshot },
    isStarred(id) { load(); return ids.includes(chatStarsText(id)) },
    toggle(id) {
      load()
      const next = chatStarsToggle(ids, id)
      if (next.length === ids.length && next.every((value, index) => value === ids[index])) return snapshot
      ids = next
      write()
      publish()
      return snapshot
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** Test seam: empty the list (and the stored key). The panel never calls it. */
    reset() {
      loaded = true
      ids = []
      persisted = storage !== null && storage !== undefined
      if (persisted) { try { storage.removeItem(key) } catch { persisted = false } }
      publish()
      return snapshot
    },
    subscriberCount: () => listeners.size,
  }
}

/** The browser's localStorage, resolved lazily on every access (a module imported before `window` still works, and a refusal is caught by the store). */
const chatStarsBrowserStorage = {
  getItem: key => { const storage = globalThis.localStorage; if (storage === null || storage === undefined) throw new Error('localStorage is unavailable'); return storage.getItem(key) },
  setItem: (key, value) => { const storage = globalThis.localStorage; if (storage === null || storage === undefined) throw new Error('localStorage is unavailable'); storage.setItem(key, value) },
  removeItem: key => { const storage = globalThis.localStorage; if (storage === null || storage === undefined) throw new Error('localStorage is unavailable'); storage.removeItem(key) },
}

/** The one store the Chat panel reads. In a browser without storage it stays in memory and reports `persisted: false`. */
export const chatStarStore = chatStarsCreate({ storage: chatStarsBrowserStorage })
