// "Default role" used to be written to the panel and read by nobody (2026-12-01 config scan). Now the first LDAP login registers the user as a member with it.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { configureAuthRoutes, handleAuthRoute } from '../src/host/routes/auth.js'
import { SecretStore, StudioStore } from '../src/host/store.js'

const login = async (setup, ldapUser = { id: 'u1', name: 'Zhang San', role: '', source: 'ldap' }) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-studio-ldap-'))
  const store = new StudioStore(join(dir, 'state.json'), { dbFile: join(dir, 'state.db'), secrets: new SecretStore(join(dir, 'secrets.json')) })
  let sent = null
  const audits = []
  try {
    await store.ready
    await store.mutate(state => setup(state))
    configureAuthRoutes({
      readJsonBody: async () => ({ username: 'Zhang San', password: 'pw', mode: 'ldap' }),
      ldapAuthenticate: async () => ({ ok: true, user: ldapUser }),
      recordLogin: async () => {},
      issueSession: () => ({ token: 't', expiresAt: 1 }),
      recordAudit: async (target, entry) => { audits.push(entry) },
      sendJson: (res, status, body) => { sent = { status, body } },
      publicState: () => ({}),
    })
    await handleAuthRoute({ method: 'POST', route: '/auth/login', req: { socket: {} }, res: {}, store })
    return { store, sent, audits }
  } finally {
    try { store.db?.close?.() } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
}

test('member access on: first LDAP login auto-registers as a member with the "Default role"', async () => {
  const { store, sent, audits } = await login(state => {
    state.config.access = { enabled: true, agents: 'inherit', members: [] }
    state.config.ldap = { ...(state.config.ldap ?? {}), enabled: true, defaultRole: 'viewer' }
  })
  assert.equal(sent?.status, 200, 'login must succeed')
  const members = store.snapshot().config.access.members ?? []
  assert.ok(members.some(item => item.name === 'Zhang San' && item.role === 'viewer'), JSON.stringify(members))
  assert.ok(audits.some(item => String(item.summary ?? '').includes('Default role')), 'the audit must record the auto-registration')
})

test('LDAP user already on the list: role is left alone', async () => {
  const { store } = await login(state => {
    state.config.access = { enabled: true, agents: 'inherit', members: [{ name: 'Zhang San', role: 'admin' }] }
    state.config.ldap = { ...(state.config.ldap ?? {}), enabled: true, defaultRole: 'member' }
  })
  const members = store.snapshot().config.access.members ?? []
  assert.equal(members.filter(item => item.name === 'Zhang San').length, 1, 'must not register twice')
  assert.equal(members.find(item => item.name === 'Zhang San').role, 'admin', 'existing role is not overridden by the default role')
})

test('member access off: no registration (everyone is admin, registering is pointless)', async () => {
  const { store } = await login(state => {
    state.config.access = { enabled: false, agents: 'inherit', members: [] }
    state.config.ldap = { ...(state.config.ldap ?? {}), enabled: true, defaultRole: 'viewer' }
  })
  assert.deepEqual(store.snapshot().config.access.members ?? [], [])
})
