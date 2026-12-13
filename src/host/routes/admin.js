import { sanitizeAccess } from '../domain.js'
import { accessAdmins, withAdminFallback } from '../access.js'
import { applySeedImport, buildSeedExport, parseSeedImport } from '../seed-package.js'
const INJECTED = ["applyConfig","checkToolAccess","getSkills","getWorkspaceRegistry","operatorFromSessionId","operatorOf","publicState","readJsonBody","sendJson"]
let host = {
  applyConfig: () => {},
  checkToolAccess: () => {},
  getSkills: () => undefined,
  getWorkspaceRegistry: () => undefined,
  operatorFromSessionId: () => {},
  operatorOf: () => {},
  publicState: () => {},
  readJsonBody: () => {},
  sendJson: () => {},
}
/** Config, permission members, audit, and snapshots. Host capabilities are injected by configureAdminRoutes(). */
export function configureAdminRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleAdminRoute({ method, route, req, res, store, url }) {
/* Seed bundle: take away the current experts/skills/column owners/templates (no secrets). Same shape as the built-in seeds/. */
if (method === 'GET' && route === '/seed/export') {
  const snapshot = store.snapshot()
  const library = host.getSkills?.()
  /* The source of truth for skills is the skill library (~/.dsh/skills + JSON); state.skills in the store is not the copy meant for humans. */
  const skillsNow = typeof library?.list === 'function' ? library.list() : (snapshot.skills ?? [])
  const body = buildSeedExport({ ...snapshot, skills: skillsNow }, { app: String(host.appVersion?.() ?? '') })
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('content-disposition', `attachment; filename="dsh-studio-seed-${new Date().toISOString().slice(0, 10)}.json"`)
  host.sendJson(res, 200, body)
  return true
}
if (method === 'POST' && route === '/seed/import') {
  const body = await host.readJsonBody(req)
  const mode = String(body?.mode ?? 'merge')
  if (!['merge', 'skip', 'replace'].includes(mode)) {
    host.sendJson(res, 400, { ok: false, error: 'mode must be merge / skip / replace' })
    return true
  }
  if (mode === 'replace' && String(body?.confirm ?? '') !== 'replace') {
    host.sendJson(res, 400, { ok: false, error: 'replace overwrites experts and skills with the same name; confirm must be set to replace', code: 'confirm_required' })
    return true
  }
  const parsed = parseSeedImport(body?.seed ?? body)
  if (parsed.ok !== true) {
    host.sendJson(res, 400, { ok: false, error: parsed.error })
    return true
  }
  const library = host.getSkills?.()
  const skillsNow = typeof library?.list === 'function' ? library.list() : (Array.isArray(store.snapshot().skills) ? store.snapshot().skills : [])
  const stateNow = store.snapshot()
  const incoming = { seedVersion: parsed.seed.seedVersion, experts: parsed.seed.experts, skills: parsed.seed.skills, teams: parsed.seed.teams }
  const merged = applySeedImport({ experts: Array.isArray(stateNow?.config?.experts) ? stateNow.config.experts : [], skills: skillsNow, teams: Array.isArray(stateNow?.config?.teams) ? stateNow.config.teams : [], config: stateNow?.config ?? {} }, incoming, { mode: mode === 'skip' ? 'merge' : mode })
  await store.mutate(state => {
    state.config.experts = merged.experts
    state.config.teams = merged.teams
    state.seed = merged.seed
  })
  if (typeof library?.mutate === 'function') {
    await library.mutate(draft => { draft.skills = merged.skills })
    if (merged.added > 0) await library.syncAll().catch(() => {})
  }
  host.sendJson(res, 200, { ok: true, mode, added: merged.added, updated: merged.updated, skipped: merged.skipped })
  return true
}

if (method === 'POST' && route === '/config') {
  const body = await host.readJsonBody(req)
  /* access is managed by /access/save: passing it via /config is silently dropped by mergeConfig yet returns 200
        (hit during testing this round). Only this key gets an explicit error; other shapes stay as they are --
        the panel sends config keys directly, so rejecting every unknown top-level key would turn the panel's "Save" into a 400. */
  if (body?.access !== undefined || body?.patch?.access !== undefined) {
    host.sendJson(res, 400, { ok: false, error: 'Use /access/save for the permission list (enabled / agents / member); /config does not accept access' })
    return true
  }
  /* Same for localAuth: the patch path of /config does not recognise this key (it returns 200 but does nothing).
        The password is managed by /auth/password; the switch can currently only be changed via the code default. */
  if (body?.localAuth !== undefined || body?.patch?.localAuth !== undefined) {
    host.sendJson(res, 400, { ok: false, error: 'Use /auth/password for the local account password; /config does not accept localAuth' })
    return true
  }
  /* Write-layer validation for the document egress (REQ-2026-003 p3): wrong shape / WeKnora not fully configured -> 400 with a structured body,
        so the caller sees which key is wrong, what is missing, and which scopes are affected. Other errors keep propagating to the global catch.
        When applyConfig throws inside store.mutate the state has already been rolled back, so a 400 here means nothing was persisted. */
  try {
    await host.applyConfig(store, body)
  } catch (error) {
    /* Top-level key allowlist (flat keys such as agentsMaxConcurrent used to be silently dropped): explicit 400, listing the recognised keys. */
    if (error?.code === 'config_unknown_key') {
      host.sendJson(res, 400, { ok: false, code: error.code, error: error.message, unknown: error.unknown ?? [] })
      return true
    }
    if (error?.code === 'docs_config_invalid' || error?.code === 'docs_config_not_ready') {
      host.sendJson(res, 400, {
        ok: false, code: error.code, error: error.message,
        invalid: error.invalid ?? [], missing: error.missing ?? [], scopes: error.scopes ?? [],
      })
      return true
    }
    throw error
  }
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
/* Registry of sidebar workspaces: list them / delete duplicate registrations (session logs are not deleted).
      Workspaces are owned by exact cwd and the plugin cannot merge them; cleanup can only remove the registration. */
if (method === 'POST' && route === '/workspace/list') {
  req.__studioReadOnly = true
  const registry = host.getWorkspaceRegistry()
  let list = []
  try { list = typeof registry?.list === 'function' ? registry.list() : [] } catch { list = [] }
  host.sendJson(res, 200, {
    ok: true,
    workspaces: list.map(item => ({
      id: String(item.id ?? ''),
      title: String(item.title ?? ''),
      path: String(item.path ?? ''),
      sessions: Array.isArray(item.sessionIds) ? item.sessionIds.length : 0,
      sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds.map(String) : [],
      createdAt: String(item.createdAt ?? ''),
      updatedAt: String(item.updatedAt ?? ''),
    })),
  })
  return true
}
if (method === 'POST' && route === '/workspace/detach') {
  const body = await host.readJsonBody(req)
  const workspaceId = String(body.workspaceId ?? '').trim()
  const sessionId = String(body.sessionId ?? '').trim()
  const registry = host.getWorkspaceRegistry()
  const workspace = workspaceId === '' ? undefined : (typeof registry?.get === 'function' ? registry.get(workspaceId) : undefined)
  if (workspace === undefined || typeof workspace?.detachSession !== 'function' || sessionId === '') {
    host.sendJson(res, 400, { ok: false, error: 'Missing workspaceId/sessionId, or the host did not provide workspaceRegistry' })
    return true
  }
  await workspace.detachSession(sessionId)
  host.sendJson(res, 200, { ok: true })
  return true
}
if (method === 'POST' && route === '/workspace/delete') {
  const body = await host.readJsonBody(req)
  const id = String(body.id ?? '').trim()
  const registry = host.getWorkspaceRegistry()
  if (id === '' || typeof registry?.delete !== 'function') {
    host.sendJson(res, 400, { ok: false, error: 'Missing workspace id, or the host did not provide workspaceRegistry' })
    return true
  }
  const removed = await registry.delete(id)
  host.sendJson(res, 200, { ok: true, removed: removed === true })
  return true
}
if (method === 'POST' && route === '/access/save') {
  const body = await host.readJsonBody(req)
  /* Sending {"access":{"enabled":true}} returns 200 but has no effect -- a misspelled field name is a silent failure. */
  if (body?.access !== undefined) {
    host.sendJson(res, 400, { ok: false, error: 'enabled / agents / member must be at the top level, not wrapped in access' })
    return true
  }
  const member = body.member !== null && typeof body.member === 'object' ? body.member : null
  await store.mutate(state => {
    const access = state.config.access ?? { enabled: false, agents: 'inherit', members: [] }
    const wasEnabled = access.enabled === true
    if (typeof body.enabled === 'boolean') access.enabled = body.enabled
    if (body.agents === 'inherit' || body.agents === 'bypass') access.agents = body.agents
    if (member !== null) {
      const name = String(member.name ?? '').trim()
      if (name !== '') {
        const key = name.toLowerCase()
        const rest = access.members.filter(item => item.name.toLowerCase() !== key)
        access.members = sanitizeAccess({ members: [...rest, member] }).members
      }
    }
    // When permissions are just turned on, auto-register existing experts as "member": otherwise every AI would be blocked by its own side on the next card.
    if (wasEnabled !== true && access.enabled === true) {
      const known = new Set(access.members.map(item => item.name.toLowerCase()))
      for (const expert of state.config.experts ?? []) {
        if (expert.enabled === false) continue
        const name = String(expert.name ?? '').trim()
        if (name === '' || known.has(name.toLowerCase())) continue
        known.add(name.toLowerCase())
        access.members.push({ name, role: 'member' })
      }
      /* Registering as member only is not enough: when the list has no admin, even "turn this switch off" gets blocked
            (the test DB in issue #241 had 9 members / 0 admins). Here the person who flipped the switch is registered as admin. */
      access.members = withAdminFallback(access.members, String(req?.studioActor ?? '').trim())
    }
    /* After any save, as long as permissions are still on, there must be at least one admin -- otherwise this config locks itself out. */
    if (access.enabled === true) {
      const guarded = withAdminFallback(access.members, String(req?.studioActor ?? '').trim())
      if (guarded !== access.members) access.members = sanitizeAccess({ members: guarded }).members
    }
    state.config.access = access
  })
  host.sendJson(res, 200, { ok: true, access: store.snapshot().config.access, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/access/delete') {
  const body = await host.readJsonBody(req)
  const name = String(body.name ?? '').trim().toLowerCase()
  const accessNow = store.snapshot().config.access
  const target = (accessNow.members ?? []).find(item => String(item.name).toLowerCase() === name)
  /* Deleting the last admin = self-lockout: afterwards you could not even "turn off member permissions" or "make someone else an admin"
        (only the local escape hatch / local super admin could). Reject outright and say what to do first. */
  if (accessNow.enabled === true && target?.role === 'admin' && accessAdmins(accessNow).length <= 1) {
    host.sendJson(res, 400, { ok: false, code: 'last_admin', error: 'This is the last admin in the list: first make someone else an admin, or turn off "Member permissions", then remove' })
    return true
  }
  await store.mutate(state => {
    state.config.access.members = state.config.access.members.filter(item => item.name.toLowerCase() !== name)
  })
  host.sendJson(res, 200, { ok: true, access: store.snapshot().config.access, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/audit/clear') {
  await store.mutate(state => { state.audit = [] })
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
if (method === 'POST' && route === '/access/explain') {
  const body = await host.readJsonBody(req)
  const config = store.snapshot().config
  const sessionId = String(body.sessionId ?? '')
  const tool = String(body.tool ?? '')
  const resolved = host.operatorFromSessionId(sessionId, config)
  const who = host.operatorOf(req)
  const operator = resolved ?? { id: who, name: who }
  const verdict = host.checkToolAccess(config, operator, tool)
  host.sendJson(res, 200, {
    ok: true,
    operator,
    tool,
    level: verdict.level,
    allowed: verdict.denial === null,
    reason: verdict.denial ?? '',
    mode: config?.access?.enabled === true ? (config.access.agents ?? 'inherit') : 'off',
  })
  return true
}
if (method === 'GET' && route === '/snapshots') {
  host.sendJson(res, 200, { ok: true, storage: store.describe(), snapshots: store.snapshots() })
  return true
}
if (method === 'POST' && route === '/snapshot/restore') {
  const body = await host.readJsonBody(req)
  await store.restoreSnapshot(String(body.id ?? ''))
  host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
  return true
}
  return false
}
