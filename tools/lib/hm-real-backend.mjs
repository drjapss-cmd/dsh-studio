/* The REAL Studio backend, in this process, for the HeyMogul real-browser harness (P03).

   Same technique as tests/p03-fixture-and-moves.test.mjs: a temp DSH_HOME (mkdtemp under os.tmpdir()), index.js apply() with a fake ctx that only
   hands out the `webServer` and `agents` services, and the route handler it registered. The harness server forwards /studio-api/* to that handler
   IN PROCESS (no second HTTP hop for the browser). After apply() the SYNTHETIC demo fixture is seeded through POST /studio-api/demo/heymogul/seed.

   What this is NOT: the real dsh host. No provider, no GitHub, no Feishu, no network: while a backend is alive, globalThis.fetch is wrapped so that
   any request to a host other than 127.0.0.1 / localhost is REFUSED (and counted in `blockedNetwork`). Everything it writes lives in the temp home,
   which dispose() removes. DSH_HOME and HOME point at it while the backend lives and are restored afterwards (the real ~/.dsh is never read or written: DSH_HOME is set BEFORE index.js is loaded). */
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** Effects the harness must not run: they probe external CLIs or poll GitHub, which is outside "real backend without external effects". */
const SKIPPED_EFFECTS = /lark probe|github sync timer|skill library boot sync/

let applied = 0

/**
 * @returns {Promise<{ handler: Function, home: string, actor: string, blockedNetwork: string[], seeded: object, call: Function, state: Function, dispose: Function }>}
 */
export async function createRealBackend({ actor = 'hm-harness', seed = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'hm-real-dsh-'))
  const previousHome = process.env.DSH_HOME
  const previousUserHome = process.env.HOME
  const previousFetch = globalThis.fetch
  process.env.DSH_HOME = home
  process.env.HOME = home // defence in depth: every os.homedir() fallback in the backend (workspace dirs, session archive) lands in the temp home too
  const blockedNetwork = []
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : (input?.url ?? String(input)))
    if (!LOCAL.has(url.hostname)) {
      blockedNetwork.push(`${init?.method ?? 'GET'} ${url.origin}${url.pathname}`)
      return Promise.reject(new Error(`hm-real-backend: network to ${url.hostname} is refused (127.0.0.1 only)`))
    }
    return previousFetch(input, init)
  }
  const handlers = []
  const disposers = []
  const servers = []
  const ctx = {
    tools: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    effect(fn, label = '') {
      if (SKIPPED_EFFECTS.test(String(label))) return
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    inject(deps, cb) {
      if (deps.length === 0) cb(ctx)
      else if (deps.includes('webServer')) cb({ webServer: { register(entry) { handlers.push(entry); return () => {} } } })
      else if (deps.includes('agents')) {
        try { cb({ on: () => () => {}, sessionController: {}, workspaceRegistry: { list: () => [] }, permissionPresets: {}, agentDefaultModel: { currentSelection: () => undefined }, sessionProjections: {} }) } catch { /* no dispatcher is fine */ }
      }
      return () => {}
    },
    get() { return undefined },
    provide() {},
    log() {},
  }
  const dispose = async () => {
    for (const server of servers.splice(0)) await new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve) })
    for (const fn of disposers.reverse()) { try { fn() } catch { /* best effort */ } }
    disposers.length = 0
    await new Promise(resolve => setTimeout(resolve, 250)) // let the store's debounced writes land before the directory goes
    globalThis.fetch = previousFetch
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousUserHome === undefined) delete process.env.HOME
    else process.env.HOME = previousUserHome
    try { rmSync(home, { recursive: true, force: true }) } catch { /* best effort */ }
  }
  try {
    const mod = await import(`${repo}/index.js`)
    applied += 1
    mod.apply(ctx)
    if (handlers.length === 0) throw new Error('index.js apply() registered no /studio-api route handler')
    const handler = (req, res) => {
      if (req.headers['x-studio-user'] === undefined) req.headers['x-studio-user'] = actor
      return handlers[0].handler(req, res)
    }
    const server = createServer((req, res) => handler(req, res))
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    const backend = {
      handler, home, actor, blockedNetwork, seeded: null, dispose, base: `http://127.0.0.1:${server.address().port}/studio-api`,
      /** GET (no body) or POST (JSON body) against the in-process server: { status, body }. */
      async call(path, body) {
        const init = body === undefined
          ? { method: 'GET', headers: { 'x-studio-user': actor } }
          : { method: 'POST', headers: { 'x-studio-user': actor, 'content-type': 'application/json' }, body: JSON.stringify(body) }
        const response = await fetch(`${backend.base}${path}`, init)
        let parsed = {}
        try { parsed = await response.json() } catch { /* not JSON */ }
        return { status: response.status, body: parsed }
      },
      async state() { return (await backend.call('/state')).body.state },
    }
    if (seed) {
      const result = await backend.call('/demo/heymogul/seed', {})
      if (result.status !== 200 || result.body?.seeded !== true) throw new Error(`demo fixture seed failed: HTTP ${result.status} ${JSON.stringify(result.body).slice(0, 300)}`)
      backend.seeded = result.body
    }
    return backend
  } catch (error) {
    await dispose()
    throw error
  }
}

export const realBackendApplyCount = () => applied
