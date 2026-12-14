import { randomBytes } from 'node:crypto'
import { REQUIREMENT_OPTIONAL_TYPES, resolveCard } from '../card-graph.js'
import { appendPointAcceptance } from '../acceptance.js'
import { readArtifactImage } from '../artifact-image.js'
import { artifactInputFromBody, clearDeletedReferences } from '../domain.js'
import { designPatchFrom } from '../design.js'
import { rejectUnknownFields } from '../route-contract.js'
import { BOARD_PROJECTION, planMove, projectOfTask, projectionOf } from '../workflow-engine.js'
import { resolveRequirement, requirementRefHint, saveTaskDesign } from '../reviews.js'
import { publishNoteMentions } from '../mention-note.js'
import { parseMentions, ownerFor, resolveDispatchTarget } from '../dispatcher.js'
import { dispatchPreview, previewWarning } from '../column-preview.js'
import { emitEvent } from '../events.js'
import { collectCases, groupCaseKeys, loadSuites, resolveSuiteKeys, sanitizeSuite, saveSuites, summarizeRun } from '../cases.js'
import { clearTeamMemory, loadTeamMemory } from '../team-memory.js'
import { sanitizeCaseShell } from '../shell-case.js'
import { sanitizeDbCase } from '../db-runner.js'
import { sanitizeCaseBrowser } from '../browser-runner.js'
import { applyTierDeclarations, sanitizeTier, testPlanSummary, tierOf } from '../test-plan.js'
import {
  CASE_HTTP_METHODS,
  CASE_PRIORITIES,
  CASE_TYPES,
  ROLE_IDS,
  STATUSES,
  STATUS_SET,
  CASE_RESULTS,
  cleanId,
  defaultColumns,
  roleIdsOf,
  sanitizeArtifact,
  sanitizeCaseHttp,
  sanitizeCases,
  sanitizeColumns,
  text } from '../domain.js'
import { runSuite } from '../executor.js'
import { caseNeedsRerun, requirementDocUpdatedAt } from '../impact.js'

/** Which address the request landed on (used to "fall back to the host itself when no test environment is configured"). */
function originOf(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] ?? 'http').split(',')[0].trim() || 'http'
  const host = String(req?.headers?.host ?? '').trim()
  return host === '' ? '' : `${proto}://${host}`
}

const INJECTED = ['sendJson', 'readJsonBody', 'recordAudit', 'createTask', 'updateTask', 'commentTask', 'runTaskCases', 'syncArtifact', 'getDispatcher', 'applyConfig', 'autoBugFromCase', 'publicState', 'upsertById']

let host = {
  sendJson: () => {},
  readJsonBody: async () => ({}),
  createTask: () => ({}),
  updateTask: () => ({}),
  commentTask: () => ({}),
  runTaskCases: async () => ({}),
  syncArtifact: async () => ({}),
  getDispatcher: () => undefined,
  applyConfig: async () => {},
  autoBugFromCase: () => null,
  publicState: () => ({}),
  upsertById: () => [],
}

/** Card (task / expert / column) routes. Host capabilities are injected by configureTaskRoutes(). */
export function configureTaskRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

/**
 * Run a batch of case keys: probe the environment first, then run card by card in rounds, and finally record a "latest regression".
 * /cases/run and /suite/run share this code -- the two paths must behave identically, otherwise suites and history will not line up.
 */
async function runCaseKeys(store, keys, options = {}) {
  const grouped = groupCaseKeys(keys)
  if (grouped.size === 0) throw new Error('No runnable test cases')
  const snapshot = store.snapshot()
  const testing = snapshot.config.testing ?? {}
  const envs = Array.isArray(testing.envs) ? testing.envs : []
  const env = envs.find(item => item.id === String(options.env ?? testing.defaultEnv ?? '')) ?? envs[0]
  if (env !== undefined) {
    const probe = await host.probeEnv(env, snapshot.config)
    if (probe.ok !== true) throw new Error(`Test environment "${env.name || env.id}" is unreachable (${probe.error}): no test case was run`)
  }
  const by = String(options.by ?? 'Regression').slice(0, 40)
  const results = []
  for (const [taskId, caseIds] of grouped) {
    try {
      const out = await host.runTaskCases(store, taskId, { caseIds, env: options.env, by, origin: options.origin })
      const card = store.snapshot().tasks.find(entry => entry.id === taskId)
      results.push({
        taskId,
        taskCode: card?.code ?? '',
        taskTitle: card?.title ?? '',
        ok: true,
        total: out.run.total,
        passed: out.run.passed,
        failed: out.run.failed,
        bugs: (out.bugs ?? []).filter(item => item.created === true).length,
      })
    } catch (error) {
      results.push({ taskId, ok: false, error: String(error?.message ?? error).slice(0, 200) })
    }
  }
  const record = summarizeRun(results, by)
  try {
    const previous = await store.readSide('regressions')
    const list = Array.isArray(previous) ? previous : []
    await store.writeSide('regressions', [record, ...list].slice(0, 20))
  } catch {
    /* Failing to record does not affect the result of this run */
  }
  emitEvent('regression/finished', { by: record.by, cards: record.cards, total: record.total, passed: record.passed, failed: record.failed, bugs: record.bugs ?? 0, truncated: options.truncated ?? null })
  return { results, regression: record }
}

export async function handleTaskRoute({ method, route, req, res, store, url }) {
  if (method === 'POST' && route === '/task/create') {
    const body = await host.readJsonBody(req)
    /* Cards used to be creatable without a requirementId: the card's requirementId/code were both empty,
       the requirement side could never see it, and the card showed "No requirement linked" (issue #5 item 6).
       Requirement cards must now be linked to a requirement; bugs are the exception (bugs often have no requirement yet). */
    const createType = String(body.type ?? body.item_type_key ?? 'requirement')
    const parentRef = String(body.parent ?? body.parent_id ?? '').trim()
    const parentCard = parentRef === '' ? undefined : resolveCard(store.snapshot().tasks, parentRef)
    // Epics, bugs and spikes may stand alone; any other card needs a requirement, either its own or its parent's.
    if (!REQUIREMENT_OPTIONAL_TYPES.includes(createType) && String(body.requirementId ?? '').trim() === '' && String(parentCard?.requirementId ?? '') === '') {
      throw new Error('A card must be linked to a requirement (or sit under a parent card that is): pick or create a requirement first. Epics, bugs and spikes may be left unlinked')
    }
    /* The requirement code must be normalised to the internal id before it is stored as a foreign key: previously REQ-2026-002 was stored as-is,
       the card became a dangling reference, and the requirement summary showed "cards 0/0" without any error (issue #9 item 2). */
    const snapshotNow = store.snapshot()
    if (String(body.requirementId ?? '').trim() !== '') {
      const target = resolveRequirement(snapshotNow, body.requirementId)
      if (target === undefined) throw new Error(requirementRefHint(snapshotNow, body.requirementId))
      body.requirementId = target.id
    }
    const task = await host.createTask(store, body)
    host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/design') {
    // Design review: link / status / notes. Does not go through the generic patch, so the whitelist cannot block it.
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const by = String(body.by ?? 'User').slice(0, 40)
    /* Only an id = read: no write, no revision bump, no history entry (issue #5 item 5). */
    const incoming = designPatchFrom(body)
    if (incoming === null) {
      const task = store.snapshot().tasks.find(entry => entry.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      req.__studioReadOnly = true   // Make the request pipeline's audit skip this one (a read must not push a revision)
      host.sendJson(res, 200, { ok: true, design: task.design ?? null, readOnly: true })
      return true
    }
    // Review / finalisation logic is shared with the studio_task_design tool (src/host/reviews.js)
    const design = await saveTaskDesign(store, id, incoming, by)
    /* An @ in design review notes must also be able to summon people (previously only comments parsed @). */
    const noteOut = await publishNoteMentions(
      { store, commentTask: host.commentTask, dispatcher: host.getDispatcher(), parseMentions },
      { taskId: id, note: String(incoming.note ?? ''), by, label: 'Design review' },
    )
    host.sendJson(res, 200, { ok: true, design, ...noteOut, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/update') {
    const body = await host.readJsonBody(req)
    // ifVersion means "which version I based my edit on": accepted at top level or inside the patch.
    const patchBody = { ...(body.patch ?? body) }
    const ifVersion = body.ifVersion ?? body.patch?.ifVersion
    if (ifVersion !== undefined && ifVersion !== null) patchBody.ifVersion = ifVersion
    const task = await host.updateTask(store, String(body.id ?? ''), patchBody)
    host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/move') {
    /* A Board move (drag, or the keyboard "Move to" menu): the HeyMogul projection column -> what it means in canonical states. planMove is the pure pre-check
       (cancelled never moves, Done is not a drag target, Blocked is a flag, In progress needs open blockers cleared, In review needs the built evidence);
       an accepted move then goes through updateTask, which still enforces every canonical gate. A refused move changes NOTHING and says why. */
    const body = await host.readJsonBody(req)
    rejectUnknownFields('/task/move', body)
    const id = String(body.id ?? '')
    const by = text(body.by, 60) ?? 'User'
    const snapshot = store.snapshot()
    const task = snapshot.tasks.find(entry => entry.id === id || entry.code === id)
    if (task === undefined) { host.sendJson(res, 404, { ok: false, error: 'no_such_card', message: `No card ${id}` }); return true }
    if (body.preview === true) {
      // What would each column do for this card? Read-only: the Board's "Move to" menu shows each refusal BEFORE the person picks, so no option is a surprise.
      const plans = Object.fromEntries([...BOARD_PROJECTION].map(column => [column.id, planMove(task, column.id, { tasks: snapshot.tasks, project: projectOfTask(snapshot.config, task) })]))
      host.sendJson(res, 200, { ok: true, preview: true, card: task.id, current: projectionOf(task), plans })
      return true
    }
    const plan = planMove(task, String(body.column ?? ''), { tasks: snapshot.tasks, project: projectOfTask(snapshot.config, task) })
    if (plan.kind === 'refused') {
      emitEvent('gate/blocked', { taskId: task.id, gate: 'board-move', blockers: [plan.reason] })
      host.sendJson(res, 409, { ok: false, refused: true, error: plan.code, message: plan.reason, state: host.publicState(store) })
      return true
    }
    if (plan.kind === 'noop') { host.sendJson(res, 200, { ok: true, noop: true, message: plan.reason, task, state: host.publicState(store) }); return true }
    if (plan.kind === 'block') {
      const reason = text(body.reason, 500) ?? ''
      if (reason === '') { host.sendJson(res, 400, { ok: false, error: 'reason_required', message: 'Say where this card is stuck: a blocked card waits for a person to decide how to continue.' }); return true }
      const lock = { ifVersion: Number(task.version) || 0 } // same semantics as updateTask: a never-edited card is version 0
      try {
        const blocked = await host.updateTask(store, task.id, { blocked: true, blockedReason: reason, by, ...lock })
        host.getDispatcher?.()?.abortTask?.(task.id, undefined, by)
        host.sendJson(res, 200, { ok: true, kind: 'block', task: blocked, state: host.publicState(store) })
      } catch (error) {
        host.sendJson(res, 409, { ok: false, refused: true, error: error?.code === 'version_conflict' ? 'version_conflict' : 'gate', message: String(error?.message ?? error).slice(0, 500), state: host.publicState(store) })
      }
      return true
    }
    try {
      // The plan was made on a snapshot: ifVersion makes the write fail (version_conflict) if anyone changed the card since, instead of overwriting their block / edit.
      const lock = { ifVersion: Number(task.version) || 0 } // same semantics as updateTask: a never-edited card is version 0
      const moved = await host.updateTask(store, task.id, plan.kind === 'unblock' ? { blocked: false, by, ...lock } : { status: plan.status, by, ...lock })
      host.sendJson(res, 200, { ok: true, kind: plan.kind, task: moved, state: host.publicState(store) })
    } catch (error) {
      // A canonical gate (design gate, exit gate, version conflict ...) refused it: explain, change nothing.
      host.sendJson(res, 409, { ok: false, refused: true, error: error?.code === 'version_conflict' ? 'version_conflict' : 'gate', message: String(error?.message ?? error).slice(0, 500), state: host.publicState(store) })
    }
    return true
  }
  if (method === 'POST' && route === '/task/block') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    /* Callers who want to "unblock" but hit /task/block (writing blocked:false, or sending no reason at all): treat it as an unblock,
       rather than answering "state clearly where it is stuck", which makes people think the API is broken (real-device case 2026-11-26). */
    if (body.blocked === false) {
      const task = await host.updateTask(store, id, { blocked: false, by: text(body.by, 60) ?? 'User' })
      host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
      return true
    }
    const reason = text(body.reason, 500) ?? ''
    if (reason === '') {
      host.sendJson(res, 400, { ok: false, error: 'Please state clearly where this is stuck so that it is easier to decide how to continue (to unblock, send blocked:false or call /task/unblock)' })
      return true
    }
    const task = await host.updateTask(store, id, {
      blocked: true,
      blockedReason: reason,
      by: text(body.by, 60) ?? 'User',
    })
    // Stuck means stop: close the session this expert is currently running so it does not keep going.
    host.getDispatcher()?.abortTask?.(id, undefined, 'User')
    host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/unblock') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const by = text(body.by, 60) ?? 'User'
    const action = String(body.action ?? 'resume')
    let task = await host.updateTask(store, id, { blocked: false, by })
    if (action === 'advance') {
      const index = STATUSES.findIndex(entry => entry.id === task.status)
      const next = STATUSES[Math.min(index + 1, STATUSES.length - 1)]
      task = await host.updateTask(store, id, { status: next.id, by })
    }
    const dispatcher = host.getDispatcher()
    const ran = []
    if (dispatcher !== undefined && action !== 'clear') {
      try {
        await dispatcher.launchNow(id, action === 'assign' ? String(body.expert ?? '') : undefined)
        ran.push(action === 'assign' ? `expert:${String(body.expert ?? '')}` : 'column-owner')
      } catch (error) {
        ran.push(`failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    host.sendJson(res, 200, { ok: true, task, ran, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/comment') {
    const body = await host.readJsonBody(req)
    rejectUnknownFields('/task/comment', body)
    const action = String(body.action ?? 'add')
    /* Comments used to be add-only (issue #19): wrong / duplicate / outdated ones could only stay and mislead the next person. */
    if (action === 'update') {
      const out = await host.updateTaskComment(store, String(body.id ?? ''), body.commentId, body.body, String(body.by ?? body.author ?? 'User'))
      host.sendJson(res, 200, { ok: true, task: out.task, state: host.publicState(store) })
      return true
    }
    if (action === 'remove') {
      const out = await host.removeTaskComment(store, String(body.id ?? ''), body.commentId, String(body.by ?? body.author ?? 'User'))
      host.sendJson(res, 200, { ok: true, task: out.task, state: host.publicState(store) })
      return true
    }
    const { task, mentions } = await host.commentTask(store, String(body.id ?? ''), body.body, body.author, body.kind)
    const dispatcher = host.getDispatcher()
    const dispatched = []
    if (dispatcher !== undefined) {
      for (const mention of mentions) {
        try {
          await dispatcher.dispatchMention(task.id, mention, String(body.body ?? ''))
          dispatched.push(`${mention.kind}:${mention.id}`)
        } catch (error) {
          dispatched.push(`${mention.kind}:${mention.id} failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    host.sendJson(res, 200, { ok: true, task, mentions, dispatched, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/mention') {
    const dispatcher = host.getDispatcher()
    if (dispatcher === undefined) throw new Error('dispatcher not available yet')
    const body = await host.readJsonBody(req)
    rejectUnknownFields('/mention', body)
    /* kind used to accept only team/expert, and role was silently downgraded to expert (same code pattern as #149, issue #148 comment).
       All three are now accepted, but **validated against the whitelist first**: an unknown role/expert/team gets a 400 instead of being downgraded. */
    const kind = body.kind === 'team' ? 'team' : body.kind === 'role' ? 'role' : 'expert'
    const id = String(body.id ?? '').trim()
    if (kind === 'role') {
      const roles = roleIdsOf(store.snapshot().config)
      if (!roles.includes(id)) throw new Error(`Role "${id}" is not in config.roles (available: ${roles.join(' / ')})`)
    } else {
      const target = resolveDispatchTarget(store.snapshot().config, id)
      if (target.error !== undefined) throw new Error(target.error)
    }
    await dispatcher.dispatchMention(String(body.taskId ?? ''), { kind, id }, String(body.instruction ?? ''))
    host.sendJson(res, 200, { ok: true, state: host.publicState(store), agents: dispatcher.status() })
    return true
  }
  if (method === 'POST' && route === '/experts/save') {
    const body = await host.readJsonBody(req)
    const incoming = body.expert ?? body
    if (String(incoming.name ?? '').trim() === '') throw new Error('Expert name cannot be empty')
    /* An unknown role now gets a 400 listing the valid values: previously sanitizeExperts silently cleared it,
       and 200 + role:"" made people think it was configured, when in fact this person would never enter any role slot's candidate pool (issue #150). */
    const roles = roleIdsOf(store.snapshot().config)
    const wantedRole = String(incoming.role ?? '').trim()
    if (wantedRole !== '' && !roles.includes(wantedRole)) {
      throw new Error(`Role "${wantedRole}" is not in config.roles: available ${roles.join(' / ')}; to add a new position, add it first under "Settings → Role slots"`)
    }
    await host.applyConfig(store, { experts: host.upsertById(store.snapshot().config.experts, incoming) })
    // Return the saved collection as well: scripts / the frontend no longer have to guess which one was just saved.
    const saved = store.snapshot().config.experts
    const record = saved.find(entry => entry.id === cleanId(incoming.id ?? incoming.name, 'expert')) ?? saved[saved.length - 1]
    host.sendJson(res, 200, { ok: true, expert: record, experts: saved, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/experts/delete') {
    const body = await host.readJsonBody(req)
    const id = cleanId(body.id, 'expert')
    const existing = store.snapshot().config.experts
    if (!existing.some(expert => expert.id === id)) throw new Error(`no expert ${id}`)
    await host.applyConfig(store, { experts: existing.filter(expert => expert.id !== id) })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/teams/save') {
    const body = await host.readJsonBody(req)
    const incoming = body.team ?? body
    if (String(incoming.name ?? '').trim() === '') throw new Error('Team name cannot be empty')
    await host.applyConfig(store, { teams: host.upsertById(store.snapshot().config.teams, incoming) })
    host.sendJson(res, 200, { ok: true, teams: store.snapshot().config.teams, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/teams/delete') {
    const body = await host.readJsonBody(req)
    const id = cleanId(body.id, 'team')
    const existing = store.snapshot().config.teams
    if (!existing.some(team => team.id === id)) throw new Error(`no team ${id}`)
    await host.applyConfig(store, { teams: existing.filter(team => team.id !== id) })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/columns/wip') {
    const body = await host.readJsonBody(req)
    const status = String(body.status ?? '')
    if (!STATUS_SET.has(status)) throw new Error(`unknown status ${status}`)
    const columns = { ...store.snapshot().config.columns }
    const wip = Math.min(50, Math.max(0, Math.trunc(Number(body.wip) || 0)))
    columns[status] = { ...(columns[status] ?? { kind: 'none', id: '' }), wip }
    await host.applyConfig(store, { columns })
    host.sendJson(res, 200, { ok: true, columns: store.snapshot().config.columns, state: host.publicState(store) })
    return true
  }

  if (method === 'POST' && route === '/columns/save') {
    const body = await host.readJsonBody(req)
    rejectUnknownFields('/columns/save', body)
    const status = String(body.status ?? '')
    if (!STATUS_SET.has(status)) throw new Error(`unknown status ${status}`)
    const snapshot = store.snapshot()
    const config = snapshot.config
    const roles = roleIdsOf(config)
    const expertIds = new Set((config.experts ?? []).map(entry => entry.id))
    const teamIds = new Set((config.teams ?? []).map(entry => entry.id))
    const columns = { ...config.columns }
    if (Array.isArray(body.members)) {
      /* Every item in the candidate pool must really exist: previously invalid items were silently dropped by sanitizeColumns,
         and callers got a 200 and assumed it was configured (issue #149 symptom 1). */
      const members = body.members.map((entry, index) => {
        const kind = entry?.kind === 'team' ? 'team' : entry?.kind === 'role' ? 'role' : 'expert'
        const id = String(entry?.id ?? '').trim()
        if (kind === 'role' && !roles.includes(id)) throw new Error(`Item ${index + 1}: role "${id}" is not in config.roles (available: ${roles.join(' / ')})`)
        if (kind === 'team' && !teamIds.has(id)) throw new Error(`Item ${index + 1}: team "${id}" does not exist: create one first under "Settings → Teams"`)
        if (kind === 'expert' && !expertIds.has(id)) throw new Error(`Item ${index + 1}: expert "${id}" does not exist: check the id under "Settings → Experts"`)
        return { kind, id }
      })
      columns[status] = members.length === 0
        ? { kind: 'none', id: '' }
        : { kind: 'pool', id: '', members, strategy: body.strategy }
    } else if (body.owner === null) {
      // Reset to the default owner: the default must also be computed against the current role whitelist (a deleted role slot must not be pointed back at).
      columns[status] = defaultColumns(roles)[status]
    } else {
      /* All three write paths must share the same semantics: `kind:'role'` means a role slot, and must never be silently downgraded to "bound to one expert".
         Issue #149 symptom 1: the panel/scripts configured a role slot, but it was stored as kind:'expert', and domain routing stopped working. */
      const kind = body.kind === 'team' ? 'team' : body.kind === 'none' ? 'none' : body.kind === 'role' ? 'role' : 'expert'
      const id = String(body.id ?? '').trim()
      if (kind === 'role' && !roles.includes(id)) throw new Error(`Role "${id}" is not in config.roles (available: ${roles.join(' / ')}): add it first under "Settings → Role slots", or pick another role`)
      if (kind === 'team' && !teamIds.has(id)) throw new Error(`Team "${id}" does not exist: create one first under "Settings → Teams"`)
      if (kind === 'expert' && !expertIds.has(id)) throw new Error(`Expert "${id}" does not exist: check the id under "Settings → Experts"`)
      columns[status] = { kind, id, ...(columns[status]?.wip !== undefined ? { wip: columns[status].wip } : {}) }
    }
    const next = sanitizeColumns(columns, config.experts, config.teams, roles)
    /* Changing a column owner is a starter motor: once the column owner resolves, the next tick dispatches the existing cards.
       First work out "which cards would be taken away" (issue #149 symptom 2) -- dryRun only looks without writing, and a real save also returns affected. */
    const dispatcher = host.getDispatcher()
    const column = STATUSES.find(entry => entry.id === status)
    const affected = column === undefined ? undefined : dispatchPreview({
      tasks: snapshot.tasks,
      status,
      autoStatuses: config.agents?.autoStatuses,
      handoff: {
        maxAttempts: Math.max(1, Math.trunc(Number(config.agents?.retry?.max ?? 2)) + 1),
        cooldownMs: Math.max(0, Number(config.agents?.retry?.baseMs ?? 60_000)),
      },
      running: dispatcher === undefined ? [] : [...dispatcher.running.values()].map(info => info.taskId),
      before: task => ownerFor(config, task, column, dispatcher?.loadByExpert?.() ?? new Map(), snapshot),
      after: task => ownerFor({ ...config, columns: next }, task, column, dispatcher?.loadByExpert?.() ?? new Map(), snapshot),
    })
    if (body.dryRun === true) {
      host.sendJson(res, 200, {
        ok: true,
        dryRun: true,
        status,
        column: next[status],
        affected,
        warning: previewWarning(affected),
      })
      return true
    }
    await host.applyConfig(store, { columns: next })
    host.sendJson(res, 200, {
      ok: true,
      status,
      // Read back the column as actually stored: callers no longer have to guess "did I just configure a role or an expert".
      column: store.snapshot().config.columns[status],
      affected,
      warning: previewWarning(affected),
      columns: store.snapshot().config.columns,
      state: host.publicState(store),
    })
    return true
  }
  if (method === 'POST' && route === '/task/delete') {
    /* Cards are CANCELLED, never deleted (parity spec §10.13): a delete would destroy the evidence, run ids, history and decision rationale that
       the gates and audits depend on. The route still answers (with the explanation) so an old client gets a clear message instead of a 404. */
    host.sendJson(res, 405, {
      ok: false,
      error: 'hard_delete_disabled',
      message: 'Cards are never deleted: evidence, history, run ids and the decision rationale are preserved. Cancel the card instead (event card.cancelled via POST /v8/events, or "Cancel card" in the card panel).',
    })
    return true
  }
  if (method === 'POST' && route === '/cases/run') {
    // Cross-card regression: the ticked cases are grouped by card, one round per card (the executor has always run per card), then summarised.
    const body = await host.readJsonBody(req)
    const allKeys = (Array.isArray(body.keys) ? body.keys : []).map(String).filter(key => key.length > 0)
    if (allKeys.length === 0) throw new Error('Tick some test cases before running')
    const maxRun = store.snapshot().config.limits?.runKeys ?? 60
    if (allKeys.length > maxRun) throw new Error(`At most ${maxRun} cases can be run at once (${allKeys.length} ticked this time): run them in two batches, or save them as a suite`)
    const keys = allKeys
    const out = await runCaseKeys(store, keys, { env: body.env, by: String(body.by ?? 'Regression') })
    host.sendJson(res, 200, { ok: true, ...out, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/suite/list') {
    const suites = await loadSuites(store)
    const cases = collectCases(store.snapshot())
    host.sendJson(res, 200, {
      ok: true,
      suites,
      counts: suites.map(suite => ({ id: suite.id, count: resolveSuiteKeys(suite, cases).length, keys: resolveSuiteKeys(suite, cases) })),
    })
    return true
  }
  if (method === 'POST' && route === '/suite/save') {
    const body = await host.readJsonBody(req)
    const list = await loadSuites(store)
    const rawSuite = body.suite ?? body
    if (String(rawSuite?.name ?? '').trim() === '') throw new Error('Suite name cannot be empty')
    const incoming = sanitizeSuite({ ...rawSuite, at: Date.now(), by: String(body.by ?? 'User').slice(0, 40) })
    const index = list.findIndex(item => item.id === incoming.id)
    /* "Set as default" must really switch: only one default suite is allowed at a time,
       so a newly set default must clear isDefault on the other suites. It used to write only its own entry,
       while saveSuites keeps the **first default in the array** -- so a target placed after the old default could never be set. */
    if (incoming.isDefault === true) {
      for (const item of list) if (item.id !== incoming.id) item.isDefault = false
    }
    if (index >= 0) list[index] = incoming
    else list.push(incoming)
    const saved = await saveSuites(store, list)
    const cases = collectCases(store.snapshot())
    host.sendJson(res, 200, { ok: true, suites: saved, counts: saved.map(suite => ({ id: suite.id, count: resolveSuiteKeys(suite, cases).length })) })
    return true
  }
  if (method === 'POST' && route === '/suite/delete') {
    const body = await host.readJsonBody(req)
    const list = await loadSuites(store)
    const wanted = String(body.id ?? '')
    if (!list.some(item => item.id === wanted)) throw new Error(`no suite ${wanted}`)
    const next = list.filter(item => item.id !== wanted)
    host.sendJson(res, 200, { ok: true, suites: await saveSuites(store, next) })
    return true
  }
  if (method === 'POST' && route === '/suite/run') {
    const body = await host.readJsonBody(req)
    const suites = await loadSuites(store)
    const suite = suites.find(item => item.id === String(body.id ?? ''))
    if (suite === undefined) throw new Error('Suite does not exist')
    const allKeys = resolveSuiteKeys(suite, collectCases(store.snapshot()))
    if (allKeys.length === 0) throw new Error(`Suite "${suite.name}" has no runnable test cases`)
    const keys = allKeys.slice(0, 60)
    const out = await runCaseKeys(store, keys, { env: body.env, by: `Suite: ${suite.name}`.slice(0, 40) })
    // A suite over the limit does not error (it must be able to finish overnight), but the truncation is reported so nobody assumes everything ran.
    if (allKeys.length > keys.length) out.truncated = { ran: keys.length, total: allKeys.length }
    host.sendJson(res, 200, { ok: true, ...out, suite: { id: suite.id, name: suite.name }, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/team/memory') {
    // Team-level memory is a side key, fetched separately; pure read.
    host.sendJson(res, 200, { ok: true, memory: await loadTeamMemory(store) })
    return true
  }
  if (method === 'POST' && route === '/team/memory/clear') {
    const body = await host.readJsonBody(req)
    await clearTeamMemory(store, String(body.teamId ?? ''))
    host.sendJson(res, 200, { ok: true, memory: await loadTeamMemory(store) })
    return true
  }
  if (method === 'POST' && route === '/cases') {
    // Cross-card test case overview: computed from the ledger on demand, no second copy of the data is stored. Pure read.
    const regressions = await store.readSide('regressions').catch(() => null)
    const cases = collectCases(store.snapshot())
    const suites = await loadSuites(store)
    host.sendJson(res, 200, {
      ok: true,
      cases,
      regressions: Array.isArray(regressions) ? regressions : [],
      suites,
      counts: suites.map(suite => ({ id: suite.id, count: resolveSuiteKeys(suite, cases).length, keys: resolveSuiteKeys(suite, cases) })),
    })
    return true
  }
  if (method === 'POST' && route === '/task/parts') {
    // Test cases and checklist bodies are not sent down with /state; fetched once per card when the drawer opens; pure read.
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const task = store.snapshot().tasks.find(t => t.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    /* Case bodies, checklist, run batches and test plan are returned together: the drawer's "Test" tab has to draw everything in one go
       (three-tier progress + which cases per tier + results of the latest runs); fetching separately would flicker.
       tierEffective is the result of "explicit tier or inferred from assertions"; the UI groups by it so it does not have to infer again. */
    /* After the requirement document is revised, previously passing cases must be re-run: mark stale by "doc update time vs the case's last run",
       mark only, change nothing (results and status stay), so QA can re-run when they see it. */
    const requirement = (store.snapshot().requirements ?? []).find(item => item.id === task.requirementId)
    const docUpdatedAt = requirementDocUpdatedAt(requirement)
    const decoratedCases = (task.cases ?? []).map(item => ({
      ...item,
      tierEffective: tierOf(item),
      stale: caseNeedsRerun(item, docUpdatedAt),
    }))
    host.sendJson(res, 200, {
      ok: true,
      docUpdatedAt,
      staleCount: decoratedCases.filter(item => item.stale === true).length,
      /* /state only carries the latest 12 history entries; when the drawer clicks "View all", the full text is fetched from here. */
      history: task.history ?? [],
      historyTotal: (task.history ?? []).length,
      cases: decoratedCases,
      checklist: task.checklist ?? [],
      /* Run batches only give a summary (latest 5): the drawer only shows "when, how many passed",
         and each run's per-case results can hold up to 60 entries; sending them all would make this endpoint several times heavier for nothing. */
      testRuns: (task.testRuns ?? []).slice(-5).map(run => ({
        id: run.id, at: run.at, by: run.by, env: run.env, total: run.total, passed: run.passed, failed: run.failed,
      })),
      testPlan: task.testPlan ?? null,
      plan: testPlanSummary(task.cases ?? [], task.testPlan),
    })
    return true
  }
  if (method === 'POST' && route === '/task/comments') {
    // Comment bodies are not sent down with /state; fetched once per card when the drawer opens; pure read, the ledger is not changed.
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const task = store.snapshot().tasks.find(t => t.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    host.sendJson(res, 200, { ok: true, comments: task.comments ?? [] })
    return true
  }
  if (method === 'POST' && route === '/task/artifact') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'add')
    // Read the body only, leave the ledger alone: polling has already emptied content, and this is fetched only when the drawer expands a deliverable.
    if (action === 'get') {
      const task = store.snapshot().tasks.find(t => t.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      const artifact = (task.artifacts ?? []).find(item => item.id === String(body.artifactId ?? ''))
      if (artifact === undefined) throw new Error('Deliverable not found')
      host.sendJson(res, 200, { ok: true, artifact })
      return true
    }
    const snapshot = await store.mutate(state => {
      const task = state.tasks.find(t => t.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      if (action === 'add') {
        /* When body.artifact is not given, do not treat the whole request body as the deliverable: the top-level id in the request body is the **card id**,
           passing it through would write the card id in as the deliverable id (issue #112). Take only the deliverable's own fields. */
      const created = sanitizeArtifact(artifactInputFromBody(body), task.artifacts.length)
        if (created === undefined) throw new Error('A deliverable needs at least a title')
        created.by = String(body.by ?? created.by ?? '')
        created.at = Date.now()
        const maxArtifacts = store.snapshot().config.limits?.artifactsPerTask ?? 40
        if (task.artifacts.length >= maxArtifacts) throw new Error(`A card can have at most ${maxArtifacts} deliverables: delete outdated ones before adding more`)
        task.artifacts = [...task.artifacts, created]
      } else if (action === 'remove') {
        const wantedArtifact = String(body.artifactId ?? '')
        if (!(task.artifacts ?? []).some(item => item.id === wantedArtifact)) throw new Error(`Deliverable "${wantedArtifact}" not found`)
        task.artifacts = task.artifacts.filter(item => item.id !== wantedArtifact)
      } else if (action === 'update') {
        /* Top-level fields are accepted too: previously content placed at top level → 200 but the body did not change, with no message (issue #9 item 1).
           A missing target deliverable also errors out directly now, instead of silently returning ok. */
        const patch = { ...(body.patch ?? body.artifact ?? {}) }
        for (const key of ['title', 'content', 'kind', 'ref', 'status', 'stage']) {
          if (body[key] !== undefined && patch[key] === undefined) patch[key] = body[key]
        }
        let hit = false
        task.artifacts = task.artifacts.map(item => {
          if (item.id !== String(body.artifactId ?? '')) return item
          hit = true
          const merged = sanitizeArtifact({ ...item, ...patch }, 0) ?? item
          merged.id = item.id
          return merged
        })
        if (hit !== true) throw new Error(`Deliverable "${String(body.artifactId ?? '')}" not found: use action=get or studio_task_get to check the id first`)
      } else {
        throw new Error(`unknown action ${action}`)
      }
      task.updatedAt = Date.now()
      return task
    })
    let task = snapshot.tasks.find(entry => entry.id === id)
    /* When a body is added, re-sync once right away: previously editing the body did not update the copy in Drive (it stayed "no body yet"),
       so people had to click sync again themselves and it stayed empty if they forgot (2026-12-01 real device, 4 empty documents). */
    const incomingContent = body.patch?.content ?? body.artifact?.content ?? body.content
    const target = (task?.artifacts ?? []).find(item => item.id === String(body.artifactId ?? ''))
    if (action === 'update' && incomingContent !== undefined && String(incomingContent).trim() !== ''
      && target !== undefined && String(target.doc?.token ?? '') !== '') {
      try {
        await host.syncArtifact(store, id, target.id)
        task = store.snapshot().tasks.find(entry => entry.id === id)
      } catch { /* The reason for a failed sync is already written into doc.error; editing the body itself should not fail */ }
    }
    host.sendJson(res, 200, { ok: true, task, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/artifact/image') {
    // Screenshot preview: read-only, accepts only images under whitelisted directories, returned as a data URL (the static file system is not exposed)
    const body = await host.readJsonBody(req)
    const task = store.snapshot().tasks.find(t => t.id === String(body.id ?? ''))
    if (task === undefined) throw new Error('no task ' + String(body.id ?? ''))
    const artifact = (task.artifacts ?? []).find(item => item.id === String(body.artifactId ?? ''))
    if (artifact === undefined) throw new Error('Deliverable not found')
    const out = await readArtifactImage(artifact.ref)
    host.sendJson(res, out.ok === true ? 200 : 400, out)
    return true
  }
  if (method === 'POST' && route === '/task/artifact/sync') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const artifactId = String(body.artifactId ?? '')
    const task = store.snapshot().tasks.find(entry => entry.id === id)
    if (task === undefined) throw new Error(`no task ${id}`)
    const targets = (task.artifacts ?? []).filter(item => artifactId === '' || item.id === artifactId)
    if (targets.length === 0) throw new Error('This card has no deliverables to archive yet')
    const written = []
    const errors = []
    for (const artifact of targets) {
      try {
        written.push({ id: artifact.id, doc: await host.syncArtifact(store, id, artifact.id) })
      } catch (error) {
        errors.push({ id: artifact.id, title: artifact.title, error: String(error?.message ?? error).slice(0, 200) })
      }
    }
    const fresh = store.snapshot().tasks.find(entry => entry.id === id)
    host.sendJson(res, 200, { ok: errors.length === 0, task: fresh, written, errors, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/checklist') {
    const body = await host.readJsonBody(req)
    rejectUnknownFields('/task/checklist', body)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'toggle')
    const by = String(body.by ?? 'User').slice(0, 40)
    const snapshot = await store.mutate(state => {
      const task = state.tasks.find(t => t.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      if (action === 'add') {
        const items = (Array.isArray(body.items) ? body.items : [body.text])
          .map(item => String(item ?? '').trim().slice(0, 200))
          .filter(item => item.length > 0)
        for (const text of items) {
          task.checklist.push({ id: `c${task.checklist.length + 1}-${randomBytes(2).toString('hex')}`, text, done: false, by: '', at: 0, note: '' })
          /* Writing card and feature point separately drifts apart: checklist items added on the card are written back to the requirement's feature point (duplicates are not written). */
          appendPointAcceptance(state, task, text)
        }
        task.checklist = task.checklist.slice(0, 30)
      } else if (action === 'remove') {
        task.checklist = task.checklist.filter(item => item.id !== String(body.itemId ?? ''))
      } else {
        const itemId = String(body.itemId ?? '')
        task.checklist = task.checklist.map(item => {
          if (item.id !== itemId) return item
          const done = typeof body.done === 'boolean' ? body.done : !item.done
          return { ...item, done, by: done ? by : '', at: done ? Date.now() : 0, note: String(body.note ?? item.note).slice(0, 400) }
        })
      }
      task.updatedAt = Date.now()
      return task
    })
    const task = snapshot.tasks.find(entry => entry.id === id)
    /* An @someone in the note written when ticking / unticking a checklist item (e.g. "@Developer please complete this") must also summon that person.
       The note itself hangs on the checklist item, so a comment is added only when someone was really @-mentioned. */
    const noteOut = action === 'toggle' && String(body.note ?? '').trim() !== ''
      ? await publishNoteMentions(
        { store, commentTask: host.commentTask, dispatcher: host.getDispatcher(), parseMentions },
        { taskId: id, note: String(body.note ?? ''), by, commentMode: 'mentions', label: 'Checklist note' },
      )
      : { mentions: [], dispatched: [], commented: false }
    host.sendJson(res, 200, { ok: true, task, ...noteOut, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/task/case') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const action = String(body.action ?? 'add')
    const by = String(body.by ?? 'User').slice(0, 40)
    const snapshot = await store.mutate(state => {
      const task = state.tasks.find(t => t.id === id)
      if (task === undefined) throw new Error(`no task ${id}`)
      const list = Array.isArray(task.cases) ? task.cases : []
      if (action === 'add') {
        const raw = Array.isArray(body.cases) ? body.cases : [body.case ?? body]
        /* When testing.allowShell is off, the shell definition is not persisted even if the request carries one --
           otherwise "turning the switch off" only stops cases from running, they can still be created, and the security boundary is fake. */
        const allowShell = store.snapshot().config?.testing?.allowShell === true
        const added = sanitizeCases(raw.map(item => ({
          ...item,
          http: item.http ?? (item.url !== undefined && String(item.url).trim().length > 0
            ? { method: item.method, url: item.url, body: item.body, expectStatus: item.expectStatus, expectContains: item.expectContains }
            : undefined),
          by,
          at: Date.now(),
          // Switch is off, so drop the shell definition (other fields are saved as usual)
          shell: allowShell ? item.shell : undefined,
        })))
        // Do not report success when nothing was added: previously a wrong payload (e.g. a missing title) silently returned 200 and callers thought the cases were created.
        if (added.length === 0) throw new Error('No test cases were added: each case needs at least a title (title)')
        for (const item of added) {
          if (list.length >= 60) break
          list.push({ ...item, id: `c${list.length + 1}-${randomBytes(2).toString('hex')}` })
        }
      } else if (action === 'remove') {
        /* Error when not found (issue #164): previously filter on a non-existent id was a no-op, returning 200 while nothing was written. */
        if (list.some(item => item.id === String(body.caseId ?? '')) === false) {
          throw new Error(`no case ${String(body.caseId ?? '')} on task ${task.id}${list.length === 0 && String(task.parent ?? '') !== '' ? `; this card has no cases of its own, the source case may be attached to parent card ${task.parent}` : ''}`)
        }
        task.cases = list.filter(item => item.id !== String(body.caseId ?? ''))
        task.updatedAt = Date.now()
        return task
      } else {
        const caseId = String(body.caseId ?? '')
        if (list.some(item => item.id === caseId) === false) {
          throw new Error(`no case ${caseId} on task ${task.id}${list.length === 0 && String(task.parent ?? '') !== '' ? `; this card has no cases of its own, the source case may be attached to parent card ${task.parent}` : ''}`)
        }
        if (body.result !== undefined && CASE_RESULTS.includes(String(body.result)) === false) {
          throw new Error(`result accepts only ${CASE_RESULTS.join(' / ')}, received "${String(body.result)}" (issue #164)`)
        }
        task.cases = list.map(item => {
          if (item.id !== caseId) return item
          const merged = { ...item }
          if (body.result !== undefined && CASE_RESULTS.includes(String(body.result))) merged.result = String(body.result)
          if (body.title !== undefined) merged.title = String(body.title).trim().slice(0, 200) || item.title
          if (body.expected !== undefined) merged.expected = String(body.expected).trim().slice(0, 300)
          if (body.note !== undefined) merged.note = String(body.note).trim().slice(0, 400)
          if (body.http !== undefined) merged.http = sanitizeCaseHttp(body.http)
          /* The other three execution kinds must be editable too: previously only http was accepted, so a wrong command/SQL/URL could only be fixed by deleting and recreating the case,
             losing history and lastRun together. When the switch is off the definition cannot be changed, to avoid "can't run it but still happily editing it". */
          if (body.shell !== undefined) {
            if (body.shell !== null && store.snapshot().config?.testing?.allowShell !== true) throw new Error('The shell case switch is off (testing.allowShell): turn on "Allow shell cases" under Settings → Test execution first')
            if (body.shell !== null && sanitizeCaseShell(body.shell) === null) throw new Error('A shell case needs at least a command')
            merged.shell = sanitizeCaseShell(body.shell)
          }
          if (body.db !== undefined) {
            if (body.db !== null && store.snapshot().config?.testing?.allowDb !== true) throw new Error('The database case switch is off (testing.allowDb): turn on "Allow database cases" under Settings → Test execution first')
            if (body.db !== null && sanitizeDbCase(body.db) === null) throw new Error('A database case needs at least file and sql')
            merged.db = sanitizeDbCase(body.db)
          }
          if (body.browser !== undefined) {
            if (body.browser !== null && store.snapshot().config?.testing?.allowBrowser !== true) throw new Error('The browser case switch is off (testing.allowBrowser): turn on "Allow browser cases" under Settings → Test execution first')
            if (body.browser !== null && sanitizeCaseBrowser(body.browser) === null) throw new Error('A browser case needs at least a url')
            merged.browser = sanitizeCaseBrowser(body.browser)
          }
          if (body.pointId !== undefined) merged.pointId = String(body.pointId).trim().slice(0, 24)
          /* The tool side has always been able to change acceptanceId (the update branch of studio_task_case), and the route was missing this part:
             panel and scripts that wanted to fill in "which acceptance criterion this case verifies" had to delete and recreate the case. */
          if (body.acceptanceId !== undefined) merged.acceptanceId = String(body.acceptanceId).trim().slice(0, 24)
          if (body.tier !== undefined) merged.tier = sanitizeTier(body.tier)
          if (body.flaky !== undefined) merged.flaky = body.flaky === true
          if (body.type !== undefined && CASE_TYPES.includes(String(body.type))) merged.type = String(body.type)
          if (body.priority !== undefined && CASE_PRIORITIES.includes(String(body.priority).toLowerCase())) merged.priority = String(body.priority).toLowerCase()
          if (body.preconditions !== undefined) merged.preconditions = String(body.preconditions).slice(0, 800)
          if (body.steps !== undefined) {
            merged.steps = (Array.isArray(body.steps) ? body.steps : [])
              .map(item => String(item ?? '').trim().slice(0, 200))
              .filter(item => item !== '')
              .slice(0, 20)
          }
          merged.by = by
          merged.at = Date.now()
          return merged
        })
        task.updatedAt = Date.now()
        return task
      }
      const maxCases = store.snapshot().config.limits?.casesPerTask ?? 60
      if (list.length > maxCases) throw new Error(`A card can have at most ${maxCases} test cases (this would be ${list.length}): delete unused ones first, rather than letting it be silently truncated`)
      task.cases = list
      task.updatedAt = Date.now()
      return task
    })
    const task = snapshot.tasks.find(entry => entry.id === id)
    // A failed case automatically opens a bug: a Bug is no longer a "task type" created manually.
    let autoBug = null
    let autoBugError = ''
    let autoBugSkipped = ''
    if (String(body.result ?? '') === 'fail' && task !== undefined) {
      const failed = (Array.isArray(task.cases) ? task.cases : []).find(item => item.id === String(body.caseId ?? ''))
      if (failed !== undefined && failed.flaky !== true) {
        try {
          const outcome = await host.autoBugFromCase(store, task, failed, by)
          autoBug = outcome.bug
          autoBugSkipped = String(outcome.skipped ?? '')
        } catch (error) {
          autoBugError = String(error?.message ?? error)
        }
      }
    }
    const latest = store.snapshot()
    host.sendJson(res, 200, {
      ok: true,
      task: latest.tasks.find(entry => entry.id === id),
      bug: autoBug,
      error: autoBugError,
      skipped: autoBugSkipped,
      state: host.publicState(store),
    })
    return true
  }
  if (method === 'POST' && route === '/task/test-plan') {
    /* Test plan: which of unit / integration / end-to-end does not apply (with a reason).
       Without tiers it just reads back progress; an invalid declaration rejects the whole request (same applyTierDeclarations as the tool layer). */
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    const by = String(body.by ?? 'QA').slice(0, 40)
    const tiers = Array.isArray(body.tiers) ? body.tiers : []
    const before = store.snapshot().tasks.find(item => item.id === id)
    if (before === undefined) throw new Error(`no task ${id}`)
    const applied = applyTierDeclarations(before.testPlan, tiers, { by, at: Date.now() })
    if (applied.errors.length > 0) throw new Error(applied.errors.join('；'))
    if (applied.changed > 0) {
      await store.mutate(state => {
        const task = state.tasks.find(item => item.id === id)
        if (task === undefined) return
        task.testPlan = applied.plan
        task.updatedAt = Date.now()
      })
    }
    const latest = store.snapshot().tasks.find(item => item.id === id)
    host.sendJson(res, 200, {
      ok: true,
      task: latest,
      plan: testPlanSummary(latest.cases ?? [], latest.testPlan),
      state: host.publicState(store),
    })
    return true
  }
  if (method === 'POST' && route === '/task/case/run') {
    const body = await host.readJsonBody(req)
    const id = String(body.id ?? '')
    if (body.diag === true) {
      host.sendJson(res, 200, {
        ok: true,
        storeType: typeof store,
        hasSnapshot: typeof store?.snapshot,
        hasMutate: typeof store?.mutate,
        keys: Object.keys(store ?? {}).slice(0, 16),
        runType: typeof host.runTaskCases,
      })
      return true
    }
    const caseIds = body.caseId !== undefined && String(body.caseId).length > 0 ? [String(body.caseId)] : body.caseIds
    const result = await host.runTaskCases(store, id, {
      origin: originOf(req),
      caseIds: Array.isArray(caseIds) ? caseIds : undefined,
      env: body.env,
      by: String(body.by ?? 'QA').slice(0, 40),
    })
    host.sendJson(res, 200, { ok: true, run: result.run, env: result.env, bugs: result.bugs, state: result.state })
    return true
  }
  if (method === 'POST' && route === '/tests/run') {
    const body = await host.readJsonBody(req)
    const options = {
      taskIds: Array.isArray(body.taskIds) ? body.taskIds : undefined,
      env: body.env,
      by: String(body.by ?? 'QA').slice(0, 40),
      concurrency: body.concurrency,
    }
    /* A full regression can take minutes (one case up to 600s): waiting synchronously gets disconnected by the reverse proxy at 60s,
       the panel reports an error while the cases keep running. By default it "returns 202 on submit", results are written back to each card and seen by polling /state;
       scripts that need synchronous results pass wait:true (same convention as /task/quality). */
    if (body.wait !== true) {
      host.sendJson(res, 202, { ok: true, queued: true, note: 'Submitted for background execution: results are written back to each card when done (visible after refresh)' })
      void runSuite(store, options).catch(error => {
        /* recordAudit is injected by index.js; the optional chaining only supports old test stubs that do not inject it -- it should never be missing in production. */
        host.recordAudit?.(store, { by: options.by, route: '/tests/run', level: 'write', status: 500, ok: false, summary: `Full regression failed to run: ${String(error?.message ?? error).slice(0, 120)}` })
      })
      return true
    }
    const result = await runSuite(store, options)
    host.sendJson(res, 200, { ok: true, concurrency: result.concurrency, tasks: result.tasks, state: result.state })
    return true
  }
  return false
}
