// Sign-in settings: LDAP connection, the local super-admin account and its password hash. Pure sanitizers plus scrypt helpers,
// split out of domain.js (which stays under its line ratchet); domain.js re-exports everything here.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { ACCESS_ROLES } from './users.js'

/** LDAP 设置：只收白名单字段，URL 必须是 ldap(s)://，过滤器里的 {user} 由调用方替换。 */
export function sanitizeLdap(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const url = String(input.url ?? '').trim().slice(0, 200)
  const baseDN = String(input.baseDN ?? '').trim().slice(0, 200)
  const bindDN = String(input.bindDN ?? '').trim().slice(0, 200)
  const filterRaw = String(input.userFilter ?? '').trim().slice(0, 300)
  const userFilter = filterRaw.includes('{user}') ? filterRaw : '(|(sAMAccountName={user})(uid={user})(mail={user}))'
  const timeout = Number(input.timeoutMs)
  return {
    enabled: input.enabled === true,
    url: /^ldaps?:\/\/[^\s]+$/i.test(url) ? url : 'ldap://localhost:389',
    baseDN: baseDN === '' ? 'DC=LYF,DC=COM' : baseDN,
    bindDN: bindDN === '' ? 'cn=root' : bindDN,
    bindPassword: String(input.bindPassword ?? '').trim().slice(0, 200),
    userFilter,
    nameAttr: String(input.nameAttr ?? 'displayName').trim().slice(0, 60) || 'displayName',
    mailAttr: String(input.mailAttr ?? 'mail').trim().slice(0, 60) || 'mail',
    deptAttr: String(input.deptAttr ?? 'department').trim().slice(0, 60) || 'department',
    defaultRole: ACCESS_ROLES.includes(input.defaultRole) ? input.defaultRole : 'member',
    requireLogin: input.requireLogin === true,
    timeoutMs: Number.isFinite(timeout) ? Math.max(1000, Math.min(Math.round(timeout), 30000)) : 6000,
  }
}

/** 本地超管：默认账号 admin、默认口令 admin；口令用 scrypt + 随机盐存，不落明文。 */
export const LOCAL_DEFAULT_PASSWORD = 'admin'

export function sanitizeLocalAuth(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const username = String(input.username ?? 'admin').trim().toLowerCase().slice(0, 40) || 'admin'
  const stored = input.password !== null && typeof input.password === 'object' ? input.password : null
  const password =
    stored !== null && typeof stored.salt === 'string' && typeof stored.hash === 'string'
      ? { salt: String(stored.salt).slice(0, 64), hash: String(stored.hash).slice(0, 256), at: Number(stored.at) || 0 }
      : null
  return {
    enabled: input.enabled !== false,
    username,
    password,
    mustChange: password === null ? true : input.mustChange === true,
    updatedAt: Number(input.updatedAt) || 0,
  }
}

export function hashLocalPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(String(password), salt, 64).toString('hex')
  return { salt, hash, at: Date.now() }
}

/** 校验本地超管：用户名大小写不敏感；没设过口令时比对默认口令。 */
export function verifyLocalPassword(localAuth, username, password) {
  const local = sanitizeLocalAuth(localAuth)
  if (local.enabled !== true) return { ok: false, reason: 'disabled' }
  if (String(username ?? '').trim().toLowerCase() !== local.username) return { ok: false, reason: 'nouser' }
  const given = String(password ?? '')
  if (local.password === null) {
    return { ok: given === LOCAL_DEFAULT_PASSWORD, reason: given === LOCAL_DEFAULT_PASSWORD ? '' : 'badpass' }
  }
  const hash = scryptSync(given, local.password.salt, 64).toString('hex')
  const stored = Buffer.from(local.password.hash, 'hex')
  const computed = Buffer.from(hash, 'hex')
  const ok = stored.length === computed.length && timingSafeEqual(stored, computed)
  return { ok, reason: ok ? '' : 'badpass' }
}
