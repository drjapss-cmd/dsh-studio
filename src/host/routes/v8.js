import { cleanId } from '../domain.js'
import { auditRegistry, sanitizeV8Config } from '../v8-contract.js'
import { V8_COLUMNS, preflight, publicV8, toV8Row } from '../v8-card.js'
import { EVENTS, GatewayError, eventCatalogue } from '../v8-events.js'
import { errorResponse, submitEvent } from '../v8-gateway.js'
import { MEMORY_FALLBACK_RULE } from '../memory-loader.js'
import { sanitizeGithub, matchPrToCard, parseWebhook, verifySignature, getCiStatus, githubReady } from '../github.js'
import { sanitizeAlerts, sendTestAlert } from '../alerts.js'
import { PhiError, sanitizeRegulated, screenIntake } from '../regulated.js'
import { findDomain, setDomainArchived, upsertDomain } from '../domains.js'
import { applyImport, previewImport, validateImportPlan } from '../spec-import.js'
import { mustScreen } from '../execution-policy.js'
import { seedHeyMogulDemo } from '../demo-fixture.js'
import { readFileSync } from 'node:fs'
import { addRef, invalidateVersion, repointRef, seedDemoLinks, syncLibrary } from '../artifact-library.js'
import { INTEGRATION, githubCall, githubConfigured, githubSync, healthReport, markHealth, openCardPullRequest, recordPullRequest, projectReady } from '../integrations.js'

const INJECTED = ['applyConfig', 'createTask', 'createTasks', 'getDispatcher', 'publicState', 'readJsonBody', 'recordAudit', 'sendJson', 'upsertById', 'getSyncTimer']
let host = {
  applyConfig: () => {},
  createTask: async () => ({}),
  createTasks: undefined,
  publicState: () => ({}),
  readJsonBody: () => ({}),
  recordAudit: () => {},
  sendJson: () => {},
  upsertById: () => [],
  getSyncTimer: () => undefined,
  getDispatcher: () => undefined,
}

/** v8 board gateway, registry, GitHub + alerts settings, and the signed webhook doors. */
export function configureV8Routes(services) {
  host = { ...host, ...(services ?? {}) }
}
void INJECTED

/** Events a signed CI step may report. Everything else needs an authenticated human or an agent session. */
const CI_EVENTS = new Set(['ci.e2e_result', 'test.deployed'])

function fail(res, error) {
  const { status, body } = errorResponse(error)
  host.sendJson(res, status, body)
}

function auditFor(store) {
  return entry => host.recordAudit(store, entry)
}

export async function handleV8Route({ method, route, req, res, store, url }) {
  /* ── Board (the 34-column v8 model) ─────────────────────────────────────── */
  if (method === 'GET' && route === '/v8/board') {
    const config = store.snapshot().config
    const domain = String(url.searchParams.get('domain') ?? '').toLowerCase()
    const rows = store.snapshot().tasks
      .filter(task => domain === '' || String(task.domain ?? '').toLowerCase() === domain)
      .map(task => toV8Row(task, config.v8, config.domains))
    host.sendJson(res, 200, { ok: true, columns: V8_COLUMNS, count: rows.length, rows })
    return true
  }
  if (method === 'GET' && route.startsWith('/v8/cards/')) {
    const id = decodeURIComponent(route.slice('/v8/cards/'.length))
    const state = store.snapshot()
    const card = state.tasks.find(task => task.id === id || task.code === id)
    if (card === undefined) { host.sendJson(res, 404, { ok: false, error: 'no_such_card', message: `No card ${id}` }); return true }
    host.sendJson(res, 200, { ok: true, card: { id: card.id, code: card.code, title: card.title, column: card.status, domain: card.domain, parent: card.parent, dependsOn: card.dependsOn ?? [], githubPr: card.githubPr ?? null, blocked: card.blocked ?? null, v8: publicV8(card, state.config.v8, state.config.projects, state.config.domains) }, row: toV8Row(card, state.config.v8) })
    return true
  }
  if (method === 'POST' && route === '/v8/preflight') {
    const body = await host.readJsonBody(req)
    const state = store.snapshot()
    const card = state.tasks.find(task => task.id === String(body.id ?? '') || task.code === String(body.id ?? ''))
    if (card === undefined) { host.sendJson(res, 404, { ok: false, error: 'no_such_card' }); return true }
    host.sendJson(res, 200, { ok: true, ...preflight(card, { siblings: state.tasks }) })
    return true
  }

  /* ── Registry: Jobs & Skills, Agent/Model profiles, tools ───────────────── */
  if (method === 'GET' && route === '/v8/registry') {
    const v8 = store.snapshot().config.v8
    host.sendJson(res, 200, { ok: true, ...v8, problems: auditRegistry(v8), events: eventCatalogue(), memoryRule: MEMORY_FALLBACK_RULE })
    return true
  }
  if (method === 'POST' && route === '/v8/registry/save') {
    const body = await host.readJsonBody(req)
    await host.applyConfig(store, { v8: body.v8 ?? body })
    const v8 = store.snapshot().config.v8
    host.sendJson(res, 200, { ok: true, v8, problems: auditRegistry(v8), state: host.publicState(store) })
    return true
  }

  /* ── Settings → Domains registry (admin; archive, never delete) ────────────── */
  if (method === 'GET' && route === '/domains') {
    const state = store.snapshot()
    const used = new Map()
    const bump = (value, key) => { const found = findDomain(state.config.domains, value); if (found !== undefined) { const row = used.get(found.id) ?? { cards: 0, requirements: 0 }; row[key] += 1; used.set(found.id, row) } }
    for (const task of state.tasks) bump(task.domain, 'cards')
    for (const requirement of state.requirements) bump(requirement.domain, 'requirements')
    host.sendJson(res, 200, { ok: true, domains: state.config.domains.map(entry => ({ ...entry, ...(used.get(entry.id) ?? { cards: 0, requirements: 0 }) })) })
    return true
  }
  if (method === 'POST' && route === '/domains/save') {
    const body = await host.readJsonBody(req)
    const incoming = body.domain ?? body
    const config = store.snapshot().config
    // Defaults must point at things that exist: a typo would otherwise silently route nothing.
    const job = String(incoming.defaultJob ?? '').trim().toUpperCase()
    if (job !== '' && !(config.v8?.jobs ?? []).some(entry => entry.id === job)) throw new Error(`Default job "${job}" is not in the Jobs registry (Settings -> Jobs & Agents)`)
    const experts = (Array.isArray(incoming.defaultExperts) ? incoming.defaultExperts : []).map(item => String(item ?? '').trim()).filter(Boolean)
    const missing = experts.filter(id => !(config.experts ?? []).some(entry => entry.id === id))
    if (missing.length > 0) throw new Error(`Unknown expert(s): ${missing.join(', ')}`)
    await store.mutate(state => {
      const before = incoming.id ? (state.config.domains ?? []).find(entry => entry.id === String(incoming.id)) : undefined
      state.config.domains = upsertDomain(state.config.domains, incoming)
      const after = before === undefined ? undefined : state.config.domains.find(entry => entry.id === before.id)
      if (before !== undefined && after !== undefined && before.name !== after.name) {
        // A RENAME changes the label, never the identity: every card / requirement that carries this key (or still carries the old label) follows it.
        const mine = item => String(item.domainKey ?? '') === after.id || (String(item.domainKey ?? '') === '' && String(item.domain ?? '').toLowerCase() === before.name.toLowerCase())
        for (const item of [...state.tasks, ...(state.requirements ?? [])]) if (mine(item)) { item.domain = after.name; if ('domainKey' in item || state.tasks.includes(item)) item.domainKey = after.id }
      }
    })
    host.sendJson(res, 200, { ok: true, domains: store.snapshot().config.domains, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/domains/archive') {
    const body = await host.readJsonBody(req)
    await store.mutate(state => { state.config.domains = setDomainArchived(state.config.domains, String(body.id ?? ''), body.archived !== false) })
    host.sendJson(res, 200, { ok: true, domains: store.snapshot().config.domains, state: host.publicState(store) })
    return true
  }

  /* ── HeyMogul demo fixture: explicit, admin-only, idempotent, synthetic ─────────────────────────────────────────────────── */
  if (method === 'POST' && route === '/demo/heymogul/seed') {
    const actor = String(req.studioActor ?? 'User')
    if (typeof host.createTasks !== 'function') { host.sendJson(res, 501, { ok: false, error: 'no_atomic_creator', message: 'This host cannot create the fixture all-or-none.' }); return true }
    const result = await seedHeyMogulDemo(store, { createTasks: host.createTasks, applyConfig: host.applyConfig, upsertById: host.upsertById, submitEvent })
    await host.recordAudit(store, { by: actor, route: '/demo/heymogul/seed', level: 'write', status: result.refused === undefined ? 200 : 422, ok: result.refused === undefined, summary: result.seeded ? `Seeded the synthetic HeyMogul demo (${result.created} cards)` : String(result.reason ?? 'not seeded').slice(0, 200) })
    host.sendJson(res, result.refused === undefined ? 200 : 422, { ok: result.refused === undefined, ...result, state: host.publicState(store) })
    return true
  }

  /* ── Canonical document library (P03A section 4): admin-only, offline, idempotent. Content and identity live in the requirement-document store. ── */
  if (method === 'POST' && route === '/artifact-library/sync') {
    const actor = String(req.studioActor ?? 'User')
    const root = new URL('../../../docs/heymogul-parity/', import.meta.url)
    let manifest
    try { manifest = JSON.parse(readFileSync(new URL('MANIFEST.json', root), 'utf8')) } catch { host.sendJson(res, 404, { ok: false, error: 'no_manifest', message: 'docs/heymogul-parity/MANIFEST.json is not part of this install.' }); return true }
    const readCopy = path => { if (!String(path).startsWith('docs/heymogul-parity/') || String(path).includes('..')) return null; try { return readFileSync(new URL(`../../../${path}`, import.meta.url)) } catch { return null } }
    const report = await syncLibrary(store, manifest, readCopy, { by: actor })
    await host.recordAudit(store, { by: actor, route: '/artifact-library/sync', level: 'write', status: report.refused.length === 0 ? 200 : 422, ok: report.refused.length === 0, summary: `Artifact library: ${report.created.length} registered, ${report.superseded.length} superseded, ${report.unchanged.length} unchanged, ${report.refused.length} refused` })
    host.sendJson(res, report.refused.length === 0 ? 200 : 422, { ok: report.refused.length === 0, report, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/artifact-library/ref') {
    const body = await host.readJsonBody(req)
    const actor = String(req.studioActor ?? 'User')
    const result = String(body.action ?? 'add') === 'repoint' ? await repointRef(store, body, { by: actor }) : await addRef(store, body, { by: actor })
    host.sendJson(res, result.ok === true ? 200 : 422, { ...result, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/artifact-library/invalidate') {
    const body = await host.readJsonBody(req)
    const result = await invalidateVersion(store, body)
    host.sendJson(res, result.ok === true ? 200 : 422, { ...result, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/demo/heymogul/artifact-links') {
    const actor = String(req.studioActor ?? 'User')
    const report = await seedDemoLinks(store, { by: actor })
    await host.recordAudit(store, { by: actor, route: '/demo/heymogul/artifact-links', level: 'write', status: report.refused.length === 0 ? 200 : 422, ok: report.refused.length === 0, summary: `Demonstration artifact links: ${report.added} added, ${report.existed} existing, ${report.refused.length} refused` })
    host.sendJson(res, report.refused.length === 0 ? 200 : 422, { ok: report.refused.length === 0, ...report, state: host.publicState(store) })
    return true
  }

  /* ── Spec Importer: .md / .zip → v8 cards ───────────────────────────────── */
  if (method === 'POST' && route === '/spec/import') {
    const body = await host.readJsonBody(req)
    const state = store.snapshot()
    const name = String(body.name ?? 'spec.md').slice(0, 200)
    const buffer = typeof body.base64 === 'string' && body.base64 !== '' ? Buffer.from(body.base64, 'base64') : null
    const options = { domain: String(body.domain ?? ''), historical: body.historical === true }
    const preview = previewImport({ name, text: typeof body.text === 'string' ? body.text : null, buffer }, { config: state.config, tasks: state.tasks, options })
    if (preview.ok !== true) { host.sendJson(res, 400, { ok: false, error: 'bad_spec', message: preview.error }); return true }
    const summary = items => items.map(item => ({
      key: item.key, title: item.title, work_type: item.work_type, domain: item.domain, priority: item.priority, parent_key: item.parent_key, parent_existing: item.parent_existing,
      column: item.column, status_reason: item.status_reason, job: item.current_job_id, job_name: item.job_name, lane: item.execution_lane, agent: item.agent, model: item.model,
      goal: item.card_goal, acceptance_criteria: item.acceptance_criteria, deliverables: item.deliverables, boundaries: item.boundaries, context_index_ref: item.context_index_ref,
      context_tags: item.context_tags, historical: item.historical, risk: item.risk, duplicate: item.duplicate, warnings: item.warnings, source: item.source,
      // The dry run's verdict, from the SAME validators apply uses: ok | refused | blocked | skipped, with the reason a person needs.
      verdict: item.verdict ?? 'ok', refusal: item.refusal ?? '', notes: item.notes ?? [], dependency_problems: item.dependency_problems ?? [],
    }))
    const project = String(body.project ?? '')
    const requirementId = String(body.requirementId ?? '')
    if (body.dryRun !== false) {
      // The dry run asks the SAME questions apply will: placement and relations (validateImportPlan -> resolveRelationPatch, the function every card write ends in)
      // and, for a regulated project, the same one boundary PHI screen. It writes nothing; apply stays fail closed on its own.
      const counts = validateImportPlan(preview.items, { config: state.config, tasks: state.tasks, requirements: state.requirements ?? [], project, requirementId, force: body.force === true })
      let screen = { status: 'not_required', code: '', message: '' }
      if (mustScreen(state.config, project)) {
        try { await screenIntake(state.config, project, preview.text); screen = { status: 'clean', code: '', message: '' } } catch (error) {
          if (!(error instanceof PhiError)) throw error
          screen = { status: 'refused', code: error.code, message: error.message }
        }
      }
      host.sendJson(res, 200, { ok: true, dryRun: true, gate: preview.gate, files: preview.files, warnings: preview.warnings, count: preview.items.length, counts, screen, can_apply: screen.status !== 'refused', items: summary(preview.items) })
      return true
    }
    const actor = String(req.studioActor ?? 'User')
    try {
      // ONE boundary PHI screen for the whole upload, only for regulated projects.
      await screenIntake(state.config, project, preview.text)
    } catch (error) {
      if (error instanceof PhiError) { host.sendJson(res, 422, { ok: false, error: error.code, message: error.message }); return true }
      throw error
    }
    const results = await applyImport(store, preview.items, { createTask: host.createTask, project, requirementId, by: actor, force: body.force === true })
    await host.recordAudit(store, { by: actor, route: '/spec/import', level: 'write', status: 200, ok: true, summary: `Imported ${results.filter(item => item.id).length} card(s) from ${name}` })
    host.sendJson(res, 200, { ok: true, dryRun: false, gate: preview.gate, warnings: preview.warnings, created: results.filter(item => item.id).length, skipped: results.filter(item => item.skipped).length, refused: results.filter(item => item.refused).length, blocked: results.filter(item => item.blocked).length, results, items: summary(preview.items), state: host.publicState(store) })
    return true
  }

  /* ── Events from authenticated humans ───────────────────────────────────── */
  if (method === 'POST' && route === '/v8/events') {
    const body = await host.readJsonBody(req)
    const name = String(body.event ?? body.name ?? '')
    const actor = String(req.studioActor ?? 'User')
    try {
      const payload = body.payload !== null && typeof body.payload === 'object' ? { ...body.payload } : {}
      // The human identity is the authenticated session, not whatever the body claims.
      if (EVENTS[name]?.sources.includes('human')) {
        if (payload.reviewed_by === undefined || name === 'human.release_approved' || name === 'human.rejected') payload.reviewed_by = actor
      }
      const result = await submitEvent(store, { name, payload, source: 'human', actor, rawBytes: req.__studioRawBody?.length }, { humanName: actor, audit: auditFor(store) })
      // A cancelled card keeps all its evidence; its running session (if any) is wrapped up so it does not keep a slot.
      if (name === 'card.cancelled' && result.duplicate !== true) host.getDispatcher?.()?.abortTask?.(result.card, undefined, actor)
      host.sendJson(res, 200, { ...result, state: host.publicState(store) })
    } catch (error) {
      fail(res, error)
    }
    return true
  }

  /* ── Signed CI door: CI result + TEST deploy result ─────────────────────── */
  if (method === 'POST' && route === '/v8/events/ci') {
    const body = await host.readJsonBody(req).catch(() => null)
    const config = store.snapshot().config
    const secrets = [config.github?.webhookSecret, ...(config.github?.projects ?? []).map(project => project.testDeploy?.webhookSecret)].filter(Boolean)
    const header = String(req.headers['x-studio-signature-256'] ?? '')
    if (body === null || req.__studioRawBody === undefined || !secrets.some(secret => verifySignature(secret, req.__studioRawBody, header))) {
      host.sendJson(res, 401, { ok: false, error: 'bad_signature', message: 'Missing or invalid X-Studio-Signature-256 (HMAC-SHA256 of the raw body with the configured webhook secret).' })
      return true
    }
    const name = String(body.event ?? body.name ?? '')
    if (!CI_EVENTS.has(name)) { host.sendJson(res, 403, { ok: false, error: 'source_not_allowed', message: `CI may only report: ${[...CI_EVENTS].join(', ')}` }); return true }
    try {
      const result = await submitEvent(store, { name, payload: { ...(body.payload ?? {}) }, source: 'ci', actor: 'GitHub Actions', rawBytes: req.__studioRawBody.length }, { audit: auditFor(store) })
      host.sendJson(res, 200, result)
    } catch (error) {
      fail(res, error)
    }
    return true
  }

  /* ── GitHub webhook: head commit tracking, CI signals, merge notices ────── */
  if (method === 'POST' && route === '/v8/webhook/github') {
    const body = await host.readJsonBody(req).catch(() => null)
    const config = store.snapshot().config
    const header = String(req.headers['x-hub-signature-256'] ?? '')
    if (body === null || req.__studioRawBody === undefined || !verifySignature(config.github?.webhookSecret ?? '', req.__studioRawBody, header)) {
      host.sendJson(res, 401, { ok: false, error: 'bad_signature', message: 'Missing or invalid X-Hub-Signature-256.' })
      return true
    }
    const parsed = parseWebhook(String(req.headers['x-github-event'] ?? ''), body)
    if (parsed === null || parsed.type === 'ping') { host.sendJson(res, 200, { ok: true, ignored: true }); return true }
    const project = (config.github?.projects ?? []).find(entry => entry.repo.toLowerCase() === String(parsed.repo).toLowerCase())
    if (project === undefined) { host.sendJson(res, 200, { ok: true, ignored: true, reason: 'repository not configured' }); return true }
    try {
      const note = await handleGithubSignal(store, config, project, parsed)
      host.sendJson(res, 200, { ok: true, ...note })
    } catch (error) {
      fail(res, error)
    }
    return true
  }

  /* ── GitHub + alerts + regulated settings ───────────────────────────────── */
  if (method === 'GET' && route === '/github') {
    const config = store.snapshot().config
    host.sendJson(res, 200, {
      ok: true,
      ready: githubConfigured(config),
      syncing: host.getSyncTimer() !== undefined,
      lastError: INTEGRATION.lastSyncError,
      projects: (config.github.projects ?? []).map(project => ({ id: project.id, ready: projectReady(config, project), lastSyncAt: project.lastSyncAt, lastSyncError: project.lastSyncError })),
      health: healthReport(),
    })
    return true
  }
  if (method === 'POST' && route === '/github/save') {
    const body = await host.readJsonBody(req)
    await host.applyConfig(store, { github: body.github ?? body })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/github/repo/save') {
    const body = await host.readJsonBody(req)
    const incoming = body.repo ?? body
    if (String(incoming.repo ?? '').trim() === '') throw new Error('A repository needs its owner/name (for example acme/billing)')
    const existing = store.snapshot().config.github.projects
    const wantedId = cleanId(incoming.id ?? incoming.name ?? incoming.repo, 'gh')
    const saved = existing.find(item => item.id === wantedId)
    const merged = {
      ...incoming,
      id: wantedId,
      // An empty token keeps the stored one; clearToken revokes it.
      token: incoming.clearToken === true ? '' : (String(incoming.token ?? '').trim() || (saved?.token ?? '')),
      testDeploy: { ...(incoming.testDeploy ?? saved?.testDeploy ?? {}), webhookSecret: incoming.testDeploy?.clearWebhookSecret === true ? '' : (String(incoming.testDeploy?.webhookSecret ?? '').trim() || (saved?.testDeploy?.webhookSecret ?? '')) },
    }
    delete merged.clearToken
    // `secretsResolved`: this route already merged stored secrets, so a blank value here means REVOKED (not "keep").
    await host.applyConfig(store, { github: { projects: host.upsertById(existing, merged), secretsResolved: true } })
    const state = host.publicState(store)
    host.sendJson(res, 200, { ok: true, repos: state.config.github.projects, state })
    return true
  }
  if (method === 'POST' && route === '/github/repo/delete') {
    const body = await host.readJsonBody(req)
    const id = cleanId(body.id, 'gh')
    await host.applyConfig(store, { github: { projects: store.snapshot().config.github.projects.filter(entry => entry.id !== id) } })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/github/repo/test') {
    const body = await host.readJsonBody(req)
    const config = store.snapshot().config
    const project = config.github.projects.find(entry => entry.id === cleanId(body.id, 'gh'))
    if (project === undefined) throw new Error('unknown repository')
    if (!projectReady(config, project)) throw new Error('This repository is not fully configured: owner/name and a token are required')
    const info = await githubCall(config, project, '', {})
    host.sendJson(res, 200, { ok: true, reachable: true, repo: info?.full_name ?? project.repo, defaultBranch: info?.default_branch ?? '', permissions: info?.permissions ?? null })
    return true
  }
  if (method === 'POST' && route === '/github/sync') {
    const body = await host.readJsonBody(req).catch(() => ({}))
    const summary = await githubSync(store, body.project === undefined ? undefined : String(body.project))
    host.sendJson(res, 200, { ok: true, summary, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/github/pr/open') {
    const body = await host.readJsonBody(req)
    const opened = await openCardPullRequest(store, String(body.id ?? ''), { title: String(body.title ?? '') })
    host.sendJson(res, 200, { ok: true, branch: opened.branch.name, pr: opened.pr, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/alerts/save') {
    const body = await host.readJsonBody(req)
    await host.applyConfig(store, { alerts: body.alerts ?? body })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/alerts/endpoint/save') {
    const body = await host.readJsonBody(req)
    const incoming = body.endpoint ?? body
    if (String(incoming.name ?? incoming.url ?? '').trim() === '') throw new Error('An alert endpoint needs a name and a webhook URL')
    const existing = store.snapshot().config.alerts.endpoints
    const wantedId = cleanId(incoming.id ?? incoming.name, 'alert')
    const saved = existing.find(item => item.id === wantedId)
    const merged = {
      ...incoming,
      id: wantedId,
      // A Slack webhook URL IS a secret: an empty value keeps the stored one.
      url: incoming.clearUrl === true ? '' : (String(incoming.url ?? '').trim() || (saved?.url ?? '')),
      secret: incoming.clearSecret === true ? '' : (String(incoming.secret ?? '').trim() || (saved?.secret ?? '')),
    }
    delete merged.clearUrl
    delete merged.clearSecret
    await host.applyConfig(store, { alerts: { endpoints: host.upsertById(existing, merged), secretsResolved: true } })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/alerts/endpoint/delete') {
    const body = await host.readJsonBody(req)
    const id = cleanId(body.id, 'alert')
    await host.applyConfig(store, { alerts: { endpoints: store.snapshot().config.alerts.endpoints.filter(entry => entry.id !== id) } })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/alerts/test') {
    const body = await host.readJsonBody(req).catch(() => ({}))
    const result = await sendTestAlert(store.snapshot().config, cleanId(body.id, 'alert'), { markHealth })
    host.sendJson(res, 200, { ok: result.ok === true, result })
    return true
  }
  if (method === 'POST' && route === '/regulated/save') {
    const body = await host.readJsonBody(req)
    await host.applyConfig(store, { regulated: sanitizeRegulated(body.regulated ?? body) })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  return false
}

/**
 * One normalised GitHub signal → board effects. Never moves a card between columns by itself:
 *  - head_updated: record the PR + new head_commit_sha (voids a review pass bound to the old commit)
 *  - ci:           when the configured E2E workflow finishes, report ci.e2e_result through the gateway
 *  - merged/closed: recorded as a note only; Done still needs the human approval event
 */
export async function handleGithubSignal(store, config, project, parsed) {
  const tasks = store.snapshot().tasks
  if (parsed.type === 'head_updated' || parsed.type === 'merged' || parsed.type === 'closed') {
    const card = matchPrToCard(tasks, parsed.pr)
    if (card === null) return { matched: false }
    await store.mutate(draft => {
      const task = draft.tasks.find(entry => entry.id === card.id)
      if (task === undefined) return
      recordPullRequest(task, parsed.pr, project)
      if (parsed.type !== 'head_updated') {
        task.history = [...(task.history ?? []), { at: Date.now(), by: 'GitHub', status: task.status, note: parsed.type === 'merged' ? `PR #${parsed.pr.number} was merged on GitHub (${parsed.pr.merge_commit_sha.slice(0, 10)}); Done still needs the human approval` : `PR #${parsed.pr.number} was closed without merging` }]
      }
    })
    return { matched: true, card: card.id, type: parsed.type }
  }
  if (parsed.type === 'ci') {
    const card = tasks.find(task => (task.githubPr?.head_commit_sha === parsed.sha || task.v8?.head_commit_sha === parsed.sha) && !task.v8?.cancelled)
    if (card === undefined) return { matched: false }
    let folded = null
    if (githubReady(config, project)) {
      try { folded = await getCiStatus(config, project, parsed.sha, { markHealth }) } catch { /* optional */ }
    }
    if (folded !== null) {
      await store.mutate(draft => {
        const task = draft.tasks.find(entry => entry.id === card.id)
        if (task?.githubPr !== undefined && task.githubPr !== null) task.githubPr.ci = { state: folded.state, url: folded.url, at: Date.now() }
      })
    }
    // The configured E2E workflow finishing is the Test-Env E2E result. Anything else is just a CI signal.
    if (project.e2eWorkflow !== '' && parsed.completed && parsed.name === project.e2eWorkflow && card.status === 'test') {
      const passed = parsed.conclusion === 'success'
      try {
        const result = await submitEvent(store, {
          name: 'ci.e2e_result', source: 'ci', actor: 'GitHub Actions',
          payload: { card_id: card.id, head_commit_sha: parsed.sha, ci_status: folded?.state === 'green' ? 'green' : (folded?.state ?? 'pending'), e2e_passed: passed, ci_run_url: parsed.url },
        })
        return { matched: true, card: card.id, e2e: true, column: result.column }
      } catch (error) {
        if (error instanceof GatewayError) return { matched: true, card: card.id, e2e: true, rejected: error.code, message: error.message }
        throw error
      }
    }
    return { matched: true, card: card.id, ci: folded?.state ?? 'unknown' }
  }
  return { matched: false }
}

export { sanitizeAlerts, sanitizeGithub, sanitizeV8Config }
