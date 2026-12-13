import { ISOLATION_MODES, SANDBOX_MODES } from '../domain.js'
import { effectiveSandbox, sanitizeEscalation } from '../escalation.js'
import { rejectUnknownFields } from '../route-contract.js'
const INJECTED = ["compactSession","getDispatcher","publicState","readJsonBody","sendJson"]
let host = {
  getDispatcher: () => undefined,
  publicState: () => {},
  readJsonBody: () => {},
  sendJson: () => {},
  compactSession: async () => { throw new Error('compactSession not wired') },
}
/** Dispatch runtime state, policy, and manual start/stop. Host capabilities are injected by configureAgentsRoutes(). */
export function configureAgentsRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleAgentsRoute({ method, route, req, res, store, url }) {
if (method === 'GET' && route === '/agents') {
  const dispatcher = host.getDispatcher()
  host.sendJson(res, 200, dispatcher === undefined
    ? { ok: false, error: 'dispatcher not available yet' }
    : { ok: true, ...dispatcher.status() })
  return true
}
if ((method === 'GET' || method === 'POST') && route === '/agents/policy') {
  const dispatcher = host.getDispatcher()
  if (dispatcher === undefined) {
    host.sendJson(res, 200, { ok: false, error: 'dispatcher not available yet' })
    return true
  }
  const cfg = store.snapshot().config.agents
  const live = []
  for (const info of dispatcher.running.values()) {
    let current = ''
    try {
      const agent = dispatcher.ctx.agents.get(info.sessionId)
      current = String(dispatcher.ctx.permissionPresets.current(agent?.session))
    } catch (error) {
      current = `unknown: ${error?.message ?? error}`
    }
    live.push({ sessionId: info.sessionId, expert: info.expert, taskId: info.taskId, preset: current })
  }
  host.sendJson(res, 200, {
    ok: true,
    configured: {
      sandbox: SANDBOX_MODES.includes(String(cfg.sandbox ?? '')) ? cfg.sandbox : 'workspace-write',
      // Effective tier: when elevation approval = auto-approve it is full access directly (same criterion as the dispatcher uses when writing the preset)
      effectiveSandbox: effectiveSandbox({ globalSandbox: cfg.sandbox, escalation: cfg.escalation }),
      escalation: sanitizeEscalation(cfg.escalation),
      isolation: ISOLATION_MODES.includes(String(cfg.isolation ?? '')) ? cfg.isolation : 'none',
      worktreeRoot: String(cfg.worktreeRoot ?? ''),
      cleanupWorktree: String(cfg.cleanupWorktree ?? 'manual'),
    },
    isolation: cfg.isolation ?? 'none',
    live,
  })
  return true
}
if (method === 'POST' && route === '/agents/run') {
  const dispatcher = host.getDispatcher()
  if (dispatcher === undefined) throw new Error('dispatcher not available yet')
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/agents/run', body)
  /* Failure reasons are reported separately (issue #148 item 3): card does not exist / target does not exist (or is disabled, or the team has no one) / nobody owns this column.
        Previously all three fell under "nobody owns this column yet", and the settings panel it pointed to could not fix the problem.
        `expert` accepts both an expert id and a team id (dispatched to the team lead); `instruction` is spliced into the prompt. */
  await dispatcher.launchNow(String(body.id ?? ''), String(body.expert ?? ''), String(body.instruction ?? ''))
  host.sendJson(res, 200, { ok: true, state: host.publicState(store), agents: dispatcher.status() })
  return true
}
if (method === 'POST' && route === '/agents/chat') {
  /* Cardless session (issue #148): pick an expert or a team, say what you want to talk about, and start chatting.
        The session id is studio-chat-<expert>-<hex>; it runs the conversation-mode prompt and writes no comment to any card. */
  const dispatcher = host.getDispatcher()
  if (dispatcher === undefined) throw new Error('dispatcher not available yet')
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/agents/chat', body)
  const started = await dispatcher.startChat({
    expert: String(body.expert ?? body.team ?? ''),
    // A team can designate which member replies (empty = team lead)
    member: String(body.member ?? ''),
    topic: String(body.topic ?? ''),
    instruction: String(body.instruction ?? ''),
    workdir: String(body.workdir ?? ''),
  })
  host.sendJson(res, 200, { ok: true, ...started })
  return true
}
if (method === 'POST' && route === '/agents/compact') {
  /* Manually compact a session (legacy "full context" sessions need not wait for the next dispatch): resume -> measure -> compact -> release,
        returns the size before and after compaction; whether it compacted is measured. */
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/agents/compact', body)
  try {
    const result = await host.compactSession(String(body.sessionId ?? '').trim(), { force: body.force === true })
    /* When it cannot be compacted, give a structured reason (code / hint / request size vs window), not just compacted:false (issue #243). */
    if (result?.failure !== undefined) host.sendJson(res, 400, { ok: false, ...result.failure, canRetry: result.failure.code !== 'compact_over_window', ...{ sessionId: result.sessionId, pressure: result.pressure, bytesBefore: result.bytesBefore, bytesAfter: result.bytesAfter } })
    else host.sendJson(res, 200, { ok: true, ...result })
  } catch (error) {
    host.sendJson(res, 400, { ok: false, code: String(error?.code ?? 'compact_failed'), error: String(error?.message ?? error).slice(0, 300), hint: String(error?.hint ?? '') })
  }
  return true
}
if (method === 'POST' && route === '/agents/stop') {
  const dispatcher = host.getDispatcher()
  if (dispatcher === undefined) throw new Error('dispatcher not available yet')
  const body = await host.readJsonBody(req)
  rejectUnknownFields('/agents/stop', body)
  // Cardless sessions are stopped by sessionId; card dispatches are stopped by card id (+ optional expert).
  const sessionId = String(body.sessionId ?? '').trim()
  if (sessionId !== '') {
    const stopped = dispatcher.abortSession(sessionId, String(body.by ?? '').trim().slice(0, 60) || 'User')
    host.sendJson(res, 200, { ok: true, stopped, sessionId })
    return true
  }
  const id = String(body.id ?? '')
  dispatcher.abortTask(id, body.expert === undefined ? undefined : String(body.expert), 'User')
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
  return false
}
