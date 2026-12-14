import { INTEGRATION, githubConfigured, healthReport, markHealth, projectReady } from '../integrations.js'
import { cleanId } from '../domain.js'
import { sanitizeWeKnoraSink } from '../doc-sink.js'
import { probeWeknora } from '../weknora-sink.js'
const INJECTED = ['mirrorCardsToBitable', "applyConfig","installedPackages","publicState","readJsonBody","resolvePackageName","runPluginCli","sendJson","getSyncTimer","upsertById"]
let host = {
  mirrorCardsToBitable: () => ({ ok: false, error: 'Not injected' }),
  applyConfig: () => {},
  installedPackages: () => {},
  publicState: () => {},
  readJsonBody: () => {},
  resolvePackageName: () => {},
  runPluginCli: () => {},
  sendJson: () => {},
  getSyncTimer: () => undefined,
  upsertById: () => {},
}
/** Market, integration health and the documents test. GitHub / alerts routes live in routes/v8.js. Host capabilities are injected by configureConnectRoutes(). */
export function configureConnectRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleConnectRoute({ method, route, req, res, store, url }) {
if (method === 'GET' && route === '/market') {
  const market = store.snapshot().config.market
  host.sendJson(res, 200, {
    ok: true,
    title: market.title,
    items: market.items,
    installed: await host.installedPackages(),
    /* 目录是空的不是坏了：这一页的条目由公司自己维护（issue #5 第 10 条）。
       给一句能照着做的提示，比留一块白板强。 */
    hint: (market.items ?? []).length > 0
      ? ''
      : 'The market catalog is not configured yet: click "+ Add item" in the panel, or POST /studio-api/market/save { "item": { "name": "plugin-name", "spec": "@scope/dsh-xxx@0.1.0", "description": "One-line description" } }',
  })
  return true
}
if (method === 'POST' && route === '/market/install') {
  const body = await host.readJsonBody(req)
  const item = store.snapshot().config.market.items.find(entry => entry.id === String(body.id ?? ''))
  if (item === undefined) throw new Error('unknown market item')
  const result = await host.runPluginCli(['add', item.spec])
  host.sendJson(res, 200, { ok: result.ok, result, installed: await host.installedPackages(), restartRequired: result.ok })
  return true
}
if (method === 'POST' && route === '/market/uninstall') {
  const body = await host.readJsonBody(req)
  const item = store.snapshot().config.market.items.find(entry => entry.id === String(body.id ?? ''))
  const requested = String(body.pkg ?? '').trim()
  const pkg = requested.length > 0 ? requested : (item === undefined ? undefined : await host.resolvePackageName(item.spec))
  if (pkg === undefined) throw new Error('unknown market item')
  const result = await host.runPluginCli(['remove', pkg])
  host.sendJson(res, 200, { ok: result.ok, pkg, result, installed: await host.installedPackages(), restartRequired: result.ok })
  return true
}
if (method === 'GET' && route === '/integrations') {
  const config = store.snapshot().config
  host.sendJson(res, 200, {
    ok: true,
    github: {
      ready: githubConfigured(config),
      syncing: host.getSyncTimer() !== undefined,
      projects: (config.github.projects ?? []).map(project => ({
        id: project.id,
        ready: projectReady(config, project),
        lastSyncAt: project.lastSyncAt,
        lastSyncError: project.lastSyncError,
      })),
    },
    alerts: {
      ready: config.alerts.enabled === true && (config.alerts.endpoints ?? []).some(endpoint => endpoint.enabled && endpoint.url.length > 0),
      lastError: INTEGRATION.lastPushError,
    },
    health: healthReport(),
  })
  return true
}

if (method === 'GET' && route === '/integrations/health') {
  host.sendJson(res, 200, { ok: true, ...healthReport() })
  return true
}
if (method === 'POST' && route === '/docs/test') {
  /* 文档出口探活：只读一次知识库列表，确认地址 / API Key / 知识库 id 三件事能对上。
     以前填错只能等第一次归档交付物才炸，面板与集成健康都没有任何提示。 */
  const config = store.snapshot().config
  const sink = sanitizeWeKnoraSink(config.docs?.weknora)
  const result = await probeWeknora({ sink, timeoutMs: 8000 })
  const healthy = result.ok === true && result.knowledgeBaseFound === true
  markHealth('weknora', healthy ? 'ok' : 'fail', String(result.error ?? (healthy ? 'Knowledge base reachable' : 'Connection failed')).slice(0, 160))
  host.sendJson(res, 200, { ok: healthy, ...result })
  return true
}
if (method === 'POST' && route === '/reset') {
  // This used to empty the whole board. Cards are cancelled, never deleted (parity spec 10.13): a wipe would destroy every card's evidence, history,
  // run ids and decision rationale, and it has no cancellation equivalent. Snapshot restore (admin) is the supported recovery tool.
  host.sendJson(res, 405, { ok: false, error: 'hard_delete_disabled', message: 'Wiping the board is disabled: cards are cancelled, never deleted, so their evidence and history are preserved. Cancel individual cards, or restore a snapshot.' })
  return true
}
  return false
}
