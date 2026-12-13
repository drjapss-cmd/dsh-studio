import { hashLocalPassword, sanitizeLdap, sanitizeLocalAuth, verifyLocalPassword } from '../domain.js'

let host = {
  sendJson: () => {},
  readJsonBody: async () => ({}),
  recordAudit: async () => {},
  recordLogin: async () => {},
  issueSession: () => ({ token: '', expiresAt: 0 }),
  sessionOf: () => null,
  operatorOf: () => '',
  ldapAuthenticate: async () => ({ ok: false }),
  ldapLookup: async () => ({ ok: false, entries: [] }),
  ldapAttr: () => '',
  sessions: new Map(),
  sessionKeyFor: token => token,
  clearSessions: () => {},
  dropSession: () => {},
  hasSessionStore: () => false,
  publicState: () => ({}),
}

/** 统一登录相关路由。宿主能力由 configureAuthRoutes() 注入。 */
export function configureAuthRoutes(services) {
  host = { ...host, ...(services ?? {}) }
}

export async function handleAuthRoute({ method, route, req, res, store, url }) {
  if (method === 'POST' && route === '/auth/login') {
    const body = await host.readJsonBody(req)
    const ip = String(req.socket?.remoteAddress ?? '')
    const config = store.snapshot().config
    const settings = sanitizeLdap(config.ldap ?? {})
    /* 中文输入法会把 admin 打成全角 ａｄｍｉｎ，NFKC 归一后再比对，免得
       用户明明敲对了却被告知口令不对（典型：口令框里混进全角字母/空格）。 */
    const username = String(body.username ?? body.user ?? '').trim().normalize('NFKC')
    const password = String(body.password ?? '').normalize('NFKC')
    const wideChar = /[\uFF01-\uFF5E\u3000]/.test(String(body.password ?? ''))
    // mode: local = 只试本地账号；ldap = 只试目录；'' = 先本地后目录（老调用方兼容）
    const mode = String(body.mode ?? '').trim().toLowerCase()

    /* 先试本地超管：没配 LDAP 时它是唯一账号，配了也能在目录故障时兜底。 */
    const local = mode === 'ldap' ? { ok: false, reason: 'skipped' } : verifyLocalPassword(config.localAuth, username, password)
    if (local.ok === true) {
      const localUser = sanitizeLocalAuth(config.localAuth)
      const user = { id: localUser.username, name: 'Super Admin', role: 'admin', source: 'local', mail: '', dept: '' }
      const session = host.issueSession(user, ip)
      await host.recordAudit(store, { by: user.name, route, level: 'read', status: 200, ok: true, summary: `Local super admin login succeeded: ${user.id}` })
      host.sendJson(res, 200, { ok: true, token: session.token, expiresAt: session.expiresAt, user, state: host.publicState(store) })
      return true
    }

    if (mode === 'local') {
      const localUser = sanitizeLocalAuth(config.localAuth)
      const hint =
        local.reason === 'nouser'
          ? `No such local account (the local super admin is ${localUser.username})`
          : local.reason === 'form'
            ? 'Both username and password are required'
            : wideChar
              ? `The password contains full-width characters (typed with a CJK input method); switch to an English input method and enter it again. Username: ${localUser.username}${localUser.password === null ? ', default password is admin' : ''}`
              : `Wrong username or password for the local super admin (username: ${localUser.username}${localUser.password === null ? ', the password has not been changed, so it is still the default admin' : ''}）`
      await host.recordAudit(store, { by: username === '' ? 'Anonymous' : username.slice(0, 40), route, level: 'read', status: 401, ok: false, summary: `Local login failed: ${hint}` })
      host.sendJson(res, 401, { ok: false, code: 'local', error: hint })
      return true
    }

    const result = await host.ldapAuthenticate(settings, username, password)
    if (result.ok !== true) {
      const hint =
        result.code === 'disabled' && local.reason === 'badpass'
          ? `Wrong username or password (the local super admin username is ${sanitizeLocalAuth(config.localAuth).username}; LDAP login is not enabled yet)`
          : result.message
      await host.recordAudit(store, { by: username === '' ? 'Anonymous' : username.slice(0, 40), route, level: 'read', status: 401, ok: false, summary: `Login failed: ${hint}` })
      host.sendJson(res, 401, { ok: false, code: result.code, error: hint })
      return true
    }
    await host.recordLogin(store, result.user, ip)
    /* 「默认角色」以前只写进面板、全仓库没人读（2026-12-01 配置扫描发现）：
       LDAP 用户登录后仍是名单外的人，只能看不能动。现在**首次登录按这个角色自动登记成成员**，
       只在成员权限开着时才有意义（关着的话谁都是管理员，登记也没用）。 */
    if (config.access?.enabled === true) {
      const name = String(result.user.name ?? result.user.id ?? '').trim()
      const known = new Set((store.snapshot().config.access?.members ?? []).map(item => String(item.name ?? '').toLowerCase()))
      if (name !== '' && !known.has(name.toLowerCase())) {
        await store.mutate(state => {
          state.config.access.members = [...(state.config.access.members ?? []), { name, role: settings.defaultRole }]
        })
        await host.recordAudit(store, { by: name, route, level: 'read', status: 200, ok: true, summary: `LDAP first login: auto-registered as ${settings.defaultRole} per "Default role"` })
      }
    }
    const session = host.issueSession(result.user, ip)
    await host.recordAudit(store, { by: result.user.name, route, level: 'read', status: 200, ok: true, summary: `LDAP login succeeded: ${result.user.id}` })
    const saved = (store.snapshot().config.users ?? []).find(item => item.id === result.user.id) ?? {}
    host.sendJson(res, 200, { ok: true, token: session.token, expiresAt: session.expiresAt, user: { ...result.user, ...saved }, state: host.publicState(store) })
    return true
  }
  if (method === 'POST' && route === '/auth/password') {
    const body = await host.readJsonBody(req)
    const config = store.snapshot().config
    const local = sanitizeLocalAuth(config.localAuth)
    const username = String(body.username ?? local.username).trim().toLowerCase().normalize('NFKC')
    const currentPassword = String(body.currentPassword ?? '').normalize('NFKC')
    const check = verifyLocalPassword(local, username, currentPassword)
    if (check.ok !== true) {
      host.sendJson(res, 401, { ok: false, code: check.reason, error: check.reason === 'nouser' ? 'No such local account' : 'Current password is incorrect' })
      return true
    }
    const next = String(body.newPassword ?? '').normalize('NFKC')
    if (body.reset !== true && next.length < 8) {
      host.sendJson(res, 400, { ok: false, error: 'The new password must be at least 8 characters' })
      return true
    }
    if (body.reset !== true && next === currentPassword) {
      host.sendJson(res, 400, { ok: false, error: 'The new password is the same as the current password' })
      return true
    }
    await store.mutate(state => {
      const current = sanitizeLocalAuth(state.config.localAuth)
      state.config.localAuth =
        body.reset === true
          ? { ...current, password: null, mustChange: true, updatedAt: Date.now() }
          : { ...current, password: hashLocalPassword(next), mustChange: false, updatedAt: Date.now() }
    })
    /* 改口令 = 吊销所有旧会话：否则泄露的 token 仍然能用旧口令的授权。 */
    host.clearSessions()
    await host.recordAudit(store, { by: host.operatorOf(req), route, level: 'admin', status: 200, ok: true, summary: body.reset === true ? 'Reset local super admin password to default' : 'Changed local super admin password' })
    host.sendJson(res, 200, { ok: true, state: host.publicState(store) })
    return true
  }
  if (method === 'GET' && route === '/auth/me') {
    const found = host.sessionOf(req, store.snapshot().config)
    if (found === null) {
      host.sendJson(res, 401, { ok: false, error: 'Not logged in or the session has expired' })
      return true
    }
    host.sendJson(res, 200, { ok: true, user: found.user, expiresAt: found.session.expiresAt })
    return true
  }
  if (method === 'POST' && route === '/auth/logout') {
    const rawToken = req.headers['x-studio-session']
    const token = String((Array.isArray(rawToken) ? rawToken[0] : rawToken) ?? '').trim()
    if (token !== '') {
      host.sessions.delete(host.sessionKeyFor(token))
      if (host.hasSessionStore()) host.dropSession(token)
    }
    host.sendJson(res, 200, { ok: true })
    return true
  }
  if (method === 'POST' && route === '/auth/ldap/test') {
    const body = await host.readJsonBody(req)
    const config = store.snapshot().config
    const incoming = body.ldap !== null && typeof body.ldap === 'object' ? body.ldap : {}
    const settings = sanitizeLdap({ ...(config.ldap ?? {}), ...incoming })
    if (String(body.bindPassword ?? '') !== '') settings.bindPassword = String(body.bindPassword)
    /* 换了服务器地址就必须重新输入口令：否则会拿**已存储的真口令**去连一个新地址，
       等于让调用方指定目标、由我们的服务账号去 bind（口令以明文 simple bind 送出去）。 */
    const previousUrl = String((config.ldap ?? {}).url ?? '')
    if (String(incoming.url ?? '') !== '' && String(incoming.url ?? '') !== previousUrl && String(body.bindPassword ?? '') === '') {
      host.sendJson(res, 400, { ok: false, error: 'After changing the LDAP address you must re-enter the service account password (the saved one will not be reused)' })
      return true
    }
    const steps = []
    const started = Date.now()
    const lookup = await host.ldapLookup(settings, String(body.username ?? '').trim() || '*')
    steps.push({ name: 'Service account bind and lookup', ok: lookup.ok === true, message: lookup.ok === true ? `Found ${lookup.entries.length} entries` : lookup.message, ms: Date.now() - started })
    if (lookup.ok === true && lookup.entries.length > 0) {
      const entry = lookup.entries[0]
      steps.push({
        name: 'First matching account',
        ok: true,
        message: `${host.ldapAttr(entry, 'sAMAccountName') || host.ldapAttr(entry, 'uid') || '(no sAMAccountName)'} · ${host.ldapAttr(entry, settings.nameAttr) || host.ldapAttr(entry, 'cn') || '(no display name)'} · ${entry.dn}`,
        ms: 0,
      })
    }
    const ok = steps.every(step => step.ok === true)
    host.sendJson(res, ok ? 200 : 400, { ok, steps, message: ok ? 'Connection OK, ready to save' : steps.find(step => step.ok !== true)?.message ?? 'Test failed' })
    return true
  }
  return false
}
