// Secret handling for the integration settings: blank keeps, an explicit flag clears, and every secret round-trips
// through the 0600 vault instead of the ledger.
//
// Ported from the GitLab/Feishu version: /repos/save + clearToken → /github/repo/save + clearToken,
// /bots/save + clearWebhook → /alerts/endpoint/save (the Slack/webhook URL IS the secret, flag `clearUrl`).
// The route handlers live in src/host/routes/v8.js (`handleV8Route`); they delegate to applyConfig, so this file wires the
// real `applyIntegrationsPatch` (src/host/config-integrations.js, what index.js's applyConfig runs inside store.mutate)
// instead of a stub that would hide what the live config path does with the route's payload.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applyIntegrationsPatch } from '../src/host/config-integrations.js'
import { handleV8Route, configureV8Routes } from '../src/host/routes/v8.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

/** index.js's upsertById, verbatim (index.js itself cannot be imported without booting the plugin). */
function upsertById(list, incoming) {
  const arrivals = Array.isArray(list) ? [...list] : []
  if (incoming === null || typeof incoming !== 'object') return arrivals
  const id = String(incoming.id ?? '').trim()
  if (id.length === 0) return [...arrivals, incoming]
  const index = arrivals.findIndex(entry => entry.id === id)
  if (index >= 0) arrivals[index] = { ...arrivals[index], ...incoming }
  else arrivals.push(incoming)
  return arrivals
}

const open = dir => new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, 'secrets.json')) })

const withStore = async fn => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-secret-clear-'))
  const stores = []
  const openStore = async () => { const store = open(dir); stores.push(store); await store.ready; return store }
  try {
    return await fn(await openStore(), { dir, reopen: openStore })
  } finally {
    for (const store of stores) { try { store.db?.close?.() } catch { /* already closed */ } }
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 })
  }
}

/** Drive one route through handleV8Route. `seen` records every patch the handler hands to applyConfig. */
const callRoute = async (store, route, body, seen = []) => {
  let payload = null
  configureV8Routes({
    readJsonBody: async () => body,
    sendJson: (res, status, out) => { payload = { status, out } },
    publicState: () => ({ config: store.snapshot().config }),
    applyConfig: async (target, patch) => { seen.push(structuredClone(patch)); return target.mutate(state => { applyIntegrationsPatch(state.config, patch) }) },
    upsertById,
    recordAudit: () => {},
    createTask: async () => ({}),
    getSyncTimer: () => undefined,
  })
  const handled = await handleV8Route({ method: 'POST', route, req: { headers: {} }, res: {}, store, url: new URL('http://x' + route) })
  assert.equal(handled, true, `${route} is handled by the v8 routes`)
  return payload
}

const vaultOf = dir => JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8'))
const ledgerOf = store => [
  store.db.prepare("SELECT value FROM meta WHERE key = 'state'").get().value,
  ...store.db.prepare('SELECT blob FROM snapshots').all().map(row => String(row.blob)),
].join('\n')
const repoOf = (store, id = 'gh-order') => store.snapshot().config.github.projects.find(item => item.id === id)
const endpointOf = (store, id = 'oncall') => store.snapshot().config.alerts.endpoints.find(item => item.id === id)

const REPO = { id: 'gh-order', name: 'Orders', repo: 'acme/orders', token: 'ghp_old' }
const ENDPOINT = { id: 'oncall', name: 'On-call', url: 'https://hooks.slack.com/services/T000/B000/SECRET', secret: 'sign-me' }

/* ── /github/repo/save ──────────────────────────────────────────────────── */

test('/github/repo/save: an empty token keeps the stored one (rename must not log the repository out)', async () => {
  await withStore(async store => {
    await callRoute(store, '/github/repo/save', { repo: REPO })
    assert.equal(repoOf(store).token, 'ghp_old')

    // only the name changes, token left blank → kept
    await callRoute(store, '/github/repo/save', { repo: { ...repoOf(store), name: 'Orders 2', token: '' } })
    assert.equal(repoOf(store).name, 'Orders 2')
    assert.equal(repoOf(store).token, 'ghp_old', 'blank means "do not change"')
    assert.equal(store.snapshot().config.github.projects.length, 1, 'saving again updates the entry instead of adding one')

    // a new value replaces it
    await callRoute(store, '/github/repo/save', { repo: { ...repoOf(store), token: '  ghp_new  ' } })
    assert.equal(repoOf(store).token, 'ghp_new', 'new token is trimmed and stored')
  })
})

test('/github/repo/save: clearToken is an action flag — the route turns it into a blank token and never persists the flag itself', async () => {
  await withStore(async store => {
    await callRoute(store, '/github/repo/save', { repo: REPO })
    const seen = []
    await callRoute(store, '/github/repo/save', { repo: { ...repoOf(store), token: '', clearToken: true } }, seen)
    const sent = seen[0].github.projects.find(item => item.id === 'gh-order')
    assert.equal(sent.token, '', 'the route resolves clearToken into an empty token')
    assert.equal(Object.prototype.hasOwnProperty.call(sent, 'clearToken'), false, 'the flag must not leak into the stored record')
    assert.equal(Object.prototype.hasOwnProperty.call(repoOf(store), 'clearToken'), false)
  })
})

// SOURCE DEFECT (src/host/config-integrations.js:30): applyIntegrationsPatch rebuilds every repository with
// `token: item.token.trim() || saved.token`, so the blank token the route sends for clearToken is turned straight back
// into the stored token. "Clear saved token" in the repository drawer therefore does nothing. The route also deletes the
// flag (routes/v8.js:214 and :269) so config-integrations has no way to tell "keep" from "clear".
// Fix: pass the flag through (`clearToken: true`) and let applyIntegrationsPatch honour it, e.g.
//   token: item.clearToken === true ? '' : (String(item.token ?? '').trim() || (saved?.token ?? ''))
test('/github/repo/save: clearToken really revokes the repository token (config, vault and after a restart)', async () => {
  await withStore(async (store, { dir, reopen }) => {
    await callRoute(store, '/github/repo/save', { repo: REPO })
    await callRoute(store, '/github/repo/save', { repo: { ...repoOf(store), token: '', clearToken: true } })
    assert.equal(repoOf(store).token, '', 'clearToken has to clear the token, not be caught by "keep the old value"')
    assert.equal(vaultOf(dir).github.projects?.['gh-order']?.token ?? '', '', 'and the vault forgets it')
    const again = await reopen()
    assert.equal(repoOf(again).token, '', 'a restart does not bring it back')
  })
})

test('/github/repo/save: validates input and keeps the TEST-deploy secret when left blank', async () => {
  await withStore(async store => {
    await assert.rejects(() => callRoute(store, '/github/repo/save', { repo: { name: 'no repo slug', token: 'x' } }), /owner\/name/)
    await assert.rejects(() => callRoute(store, '/github/repo/save', { repo: {} }), /owner\/name/)
    assert.equal(store.snapshot().config.github.projects.length, 0, 'a rejected save stores nothing')

    await callRoute(store, '/github/repo/save', { repo: { ...REPO, testDeploy: { mode: 'webhook', webhookUrl: 'https://deploy.example.com/hook', webhookSecret: 'deploy-secret' } } })
    assert.equal(repoOf(store).testDeploy.webhookSecret, 'deploy-secret')
    // edit something else; the drawer sends the secret blank
    await callRoute(store, '/github/repo/save', { repo: { ...repoOf(store), token: '', testDeploy: { ...repoOf(store).testDeploy, webhookSecret: '' }, e2eWorkflow: 'e2e.yml' } })
    assert.equal(repoOf(store).testDeploy.webhookSecret, 'deploy-secret', 'blank TEST-deploy secret is kept')
    assert.equal(repoOf(store).testDeploy.mode, 'webhook')
    assert.equal(repoOf(store).e2eWorkflow, 'e2e.yml')
    assert.equal(repoOf(store).token, 'ghp_old')
  })
})

test('/github/repo/delete removes the repository and its vault entry', async () => {
  await withStore(async (store, { dir }) => {
    await callRoute(store, '/github/repo/save', { repo: REPO })
    await callRoute(store, '/github/repo/save', { repo: { id: 'gh-other', repo: 'acme/other', token: 'ghp_other' } })
    assert.equal(vaultOf(dir).github.projects['gh-order'].token, 'ghp_old')
    await callRoute(store, '/github/repo/delete', { id: 'gh-order' })
    assert.deepEqual(store.snapshot().config.github.projects.map(item => item.id), ['gh-other'])
    assert.equal(vaultOf(dir).github.projects['gh-order'], undefined, 'a deleted repository leaves no credential behind')
    assert.equal(vaultOf(dir).github.projects['gh-other'].token, 'ghp_other')
  })
})

/* ── /github/save (global token + webhook secret) ───────────────────────── */

test('/github/save: blank keeps the global token and webhook secret, clearToken / clearWebhookSecret revoke them', async () => {
  await withStore(async (store, { dir, reopen }) => {
    await callRoute(store, '/github/save', { github: { token: 'ghp_global', webhookSecret: 'whsec', syncEnabled: true } })
    assert.equal(store.snapshot().config.github.token, 'ghp_global')
    assert.equal(store.snapshot().config.github.webhookSecret, 'whsec')

    await callRoute(store, '/github/save', { github: { token: '', webhookSecret: '', syncEnabled: false } })
    assert.equal(store.snapshot().config.github.token, 'ghp_global', 'blank keeps the token')
    assert.equal(store.snapshot().config.github.webhookSecret, 'whsec', 'blank keeps the secret')
    assert.equal(store.snapshot().config.github.syncEnabled, false, 'other fields still change')

    await callRoute(store, '/github/save', { github: { clearToken: true } })
    assert.equal(store.snapshot().config.github.token, '')
    assert.equal(store.snapshot().config.github.webhookSecret, 'whsec', 'clearing the token leaves the secret alone')
    assert.equal(vaultOf(dir).github.token, '', 'the vault forgets the token')
    assert.equal((await reopen()).snapshot().config.github.token, '', 'and a restart does not resurrect it')

    await callRoute(store, '/github/save', { github: { clearWebhookSecret: true } })
    assert.equal(store.snapshot().config.github.webhookSecret, '')
    assert.equal(vaultOf(dir).github.webhookSecret, '')
    assert.equal((await reopen()).snapshot().config.github.webhookSecret, '')
  })
})

/* ── /alerts/endpoint/save ──────────────────────────────────────────────── */

test('/alerts/endpoint/save: a blank URL / secret keeps the stored ones (the webhook URL is a secret)', async () => {
  await withStore(async store => {
    await callRoute(store, '/alerts/endpoint/save', { endpoint: ENDPOINT })
    assert.equal(endpointOf(store).url, ENDPOINT.url)
    assert.equal(endpointOf(store).secret, 'sign-me')

    // rename + change kinds; URL and secret left blank by the drawer
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { ...endpointOf(store), name: 'Pager', url: '', secret: '', kinds: ['blocked'] } })
    assert.equal(endpointOf(store).name, 'Pager')
    assert.deepEqual(endpointOf(store).kinds, ['blocked'])
    assert.equal(endpointOf(store).url, ENDPOINT.url, '留空表示不修改: a blank URL means "do not change"')
    assert.equal(endpointOf(store).secret, 'sign-me')
    assert.equal(store.snapshot().config.alerts.endpoints.length, 1)

    // a new URL replaces the old one
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { ...endpointOf(store), url: ' https://hooks.example.com/new ' } })
    assert.equal(endpointOf(store).url, 'https://hooks.example.com/new')
  })
})

test('/alerts/endpoint/save: clearUrl is an action flag — the route turns it into a blank URL and never persists the flag', async () => {
  await withStore(async store => {
    await callRoute(store, '/alerts/endpoint/save', { endpoint: ENDPOINT })
    const seen = []
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { ...endpointOf(store), url: '', clearUrl: true } }, seen)
    const sent = seen[0].alerts.endpoints.find(item => item.id === 'oncall')
    assert.equal(sent.url, '', 'clearUrl is resolved into an empty URL by the route')
    assert.equal(Object.prototype.hasOwnProperty.call(sent, 'clearUrl'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(endpointOf(store), 'clearUrl'), false, 'the flag must not be stored')
  })
})

// SOURCE DEFECT (src/host/config-integrations.js:45): same pattern as the repository token. applyIntegrationsPatch rebuilds
// each endpoint with `url: item.url.trim() || saved.url`, so the blank URL from clearUrl is replaced by the saved one and the
// "Clear" button in the alert-endpoint drawer (web/src/studio/panels/integrations.js:345) is a no-op.
test('/alerts/endpoint/save: clearUrl really revokes the webhook URL (config, vault and after a restart)', async () => {
  await withStore(async (store, { dir, reopen }) => {
    await callRoute(store, '/alerts/endpoint/save', { endpoint: ENDPOINT })
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { ...endpointOf(store), url: '', clearUrl: true } })
    assert.equal(endpointOf(store).url, '')
    assert.equal(vaultOf(dir).alerts?.oncall?.url ?? '', '')
    assert.equal(endpointOf(await reopen()).url, '', 'a restart does not bring the URL back')
  })
})

test('/alerts/endpoint/save: needs a name or a URL; unknown formats and kinds are normalised', async () => {
  await withStore(async store => {
    await assert.rejects(() => callRoute(store, '/alerts/endpoint/save', { endpoint: {} }), /needs a name and a webhook URL/)
    await assert.rejects(() => callRoute(store, '/alerts/endpoint/save', { endpoint: { name: '   ', url: '' } }), /needs a name and a webhook URL/)
    assert.equal(store.snapshot().config.alerts.endpoints.length, 0)
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { name: 'Team chat', url: 'https://hooks.example.com/x', format: 'teams', kinds: ['blocked', 'bogus'] } })
    const saved = store.snapshot().config.alerts.endpoints[0]
    assert.equal(saved.id, 'team-chat', 'id is derived from the name')
    assert.equal(saved.format, 'slack')
    assert.deepEqual(saved.kinds, ['blocked'])
  })
})

test('/alerts/endpoint/delete removes the endpoint and its vault entry; /alerts/save toggles the switch without touching endpoints', async () => {
  await withStore(async (store, { dir }) => {
    await callRoute(store, '/alerts/endpoint/save', { endpoint: ENDPOINT })
    await callRoute(store, '/alerts/save', { alerts: { enabled: true, baseUrl: 'https://studio.example.com/' } })
    assert.equal(store.snapshot().config.alerts.enabled, true)
    assert.equal(store.snapshot().config.alerts.baseUrl, 'https://studio.example.com')
    assert.equal(endpointOf(store).url, ENDPOINT.url, 'endpoints (and their URLs) survive a switch change')
    assert.equal(vaultOf(dir).alerts.oncall.url, ENDPOINT.url)
    await callRoute(store, '/alerts/endpoint/delete', { id: 'oncall' })
    assert.equal(store.snapshot().config.alerts.endpoints.length, 0)
    assert.equal(vaultOf(dir).alerts.oncall, undefined, 'no orphaned webhook URL is left in the vault')
  })
})

/* ── vault round-trip ───────────────────────────────────────────────────── */

test('vault: tokens, webhook secrets and alert URLs live in the vault file only, and come back after a restart', async () => {
  await withStore(async (store, { dir, reopen }) => {
    await callRoute(store, '/github/save', { github: { token: 'ghp_GLOBAL_TOKEN', webhookSecret: 'GLOBAL_WEBHOOK_SECRET' } })
    await callRoute(store, '/github/repo/save', { repo: { ...REPO, token: 'ghp_REPO_TOKEN', testDeploy: { mode: 'webhook', webhookUrl: 'https://deploy.example.com/hook', webhookSecret: 'DEPLOY_SECRET' } } })
    await callRoute(store, '/alerts/endpoint/save', { endpoint: { ...ENDPOINT, url: 'https://hooks.slack.com/services/T0/B0/SLACK_URL_SECRET', secret: 'ENDPOINT_SIGNING_SECRET' } })

    const vault = vaultOf(dir)
    assert.equal(vault.github.token, 'ghp_GLOBAL_TOKEN')
    assert.equal(vault.github.webhookSecret, 'GLOBAL_WEBHOOK_SECRET')
    assert.deepEqual(vault.github.projects['gh-order'], { token: 'ghp_REPO_TOKEN', deploySecret: 'DEPLOY_SECRET' })
    assert.deepEqual(vault.alerts.oncall, { url: 'https://hooks.slack.com/services/T0/B0/SLACK_URL_SECRET', secret: 'ENDPOINT_SIGNING_SECRET' })

    const ledger = ledgerOf(store)
    for (const secret of ['ghp_GLOBAL_TOKEN', 'GLOBAL_WEBHOOK_SECRET', 'ghp_REPO_TOKEN', 'DEPLOY_SECRET', 'SLACK_URL_SECRET', 'ENDPOINT_SIGNING_SECRET']) {
      assert.ok(!ledger.includes(secret), `${secret} must not be written to the state row or any snapshot`)
    }
    // …but the non-secret parts of the same records are in the ledger
    assert.ok(ledger.includes('acme/orders'))
    assert.ok(ledger.includes('https://deploy.example.com/hook'))

    const again = await reopen()
    const config = again.snapshot().config
    assert.equal(config.github.token, 'ghp_GLOBAL_TOKEN')
    assert.equal(config.github.webhookSecret, 'GLOBAL_WEBHOOK_SECRET')
    assert.equal(repoOf(again).token, 'ghp_REPO_TOKEN')
    assert.equal(repoOf(again).testDeploy.webhookSecret, 'DEPLOY_SECRET')
    assert.equal(endpointOf(again).url, 'https://hooks.slack.com/services/T0/B0/SLACK_URL_SECRET')
    assert.equal(endpointOf(again).secret, 'ENDPOINT_SIGNING_SECRET')
    assert.equal(endpointOf(again).id, 'oncall')
  })
})

test('vault: public state only reports whether a secret is set, never its value', async () => {
  // index.js publicConfig exposes tokenSet / webhookSecretSet / urlSet; the raw values must not be in the source of those fields.
  const index = source('index.js')
  for (const field of ['tokenSet: project.token.length > 0', 'tokenSet: config.github.token.length > 0', 'webhookSecretSet: config.github.webhookSecret.length > 0', 'urlSet: endpoint.url.length > 0']) {
    assert.ok(index.includes(field), `publicConfig must expose ${field}`)
  }
  assert.doesNotMatch(index, /\n\s+token: project\.token\b/, 'the repository token itself is not part of the public config')
  assert.doesNotMatch(index, /\n\s+url: endpoint\.url\b/, 'the endpoint URL itself is not part of the public config')
})

/* ── panels (source checks: the UI offers each revoke path) ─────────────── */

test('panel: the repository drawer offers a "Clear saved Token" entry (goes through clearToken, not a global clear)', () => {
  const panel = source('web/src/studio/panels/integrations.js')
  assert.match(panel, /const clearRepoToken = async \(\) =>/)
  assert.match(panel, /api\('\/github\/repo\/save', \{ repo: repoPayload\(\{ token: '', clearToken: true \}\) \}\)/, '要发 clearToken 给这个仓库')
  assert.match(panel, /data-clear-repo-token/)
  assert.match(panel, /confirmDialog\('Clear the saved token of this repository\?/, '撤销是不可逆动作，要先确认')
})

test('panel: the global GitHub token / webhook secret, and the alert endpoint URL can be cleared too', () => {
  const panel = source('web/src/studio/panels/integrations.js')
  const platform = source('web/src/studio/panels/platform.js')
  assert.match(panel, /github: which === 'token' \? \{ clearToken: true \} : \{ clearWebhookSecret: true \}/)
  assert.match(panel, /data-clear-github-token/)
  assert.match(panel, /data-clear-github-secret/)
  assert.match(panel, /clearUrl: true/, 'alert endpoints must be able to clear their webhook URL')
  assert.match(panel, /api\('\/alerts\/endpoint\/save', \{ endpoint: payloadOf\(\{ url: '', clearUrl: true \}\) \}\)/)
  assert.match(panel, /data-clear-alert-url/)
  assert.match(panel, /confirmDialog\('Clear the saved webhook URL of this endpoint\?/)
  // LDAP service-account password is unchanged by the GitHub/alerts swap
  assert.match(platform, /const clearBindPassword = async \(\) =>/)
  assert.match(platform, /api\('\/config', \{ ldap: \{ clearBindPassword: true \} \}\)/)
  assert.match(platform, /data-clear-bind-password/)
})

test('routes: every panel save path exists server-side (a button must never post to a dead route)', () => {
  const routes = source('src/host/routes/v8.js')
  const panel = source('web/src/studio/panels/integrations.js')
  for (const route of [...panel.matchAll(/api\('(\/(?:github|alerts)[^']*)'/g)].map(match => match[1])) {
    assert.ok(routes.includes(`route === '${route}'`), `${route} is posted by the panel but not handled by routes/v8.js`)
  }
  for (const route of ['/github/save', '/github/repo/save', '/github/repo/delete', '/github/repo/test', '/github/sync', '/alerts/save', '/alerts/endpoint/save', '/alerts/endpoint/delete', '/alerts/test']) {
    assert.ok(routes.includes(`route === '${route}'`), `${route} should exist`)
  }
})
