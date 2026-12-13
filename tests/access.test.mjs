// Member access (issue #241): super-admin identity alignment, detection and fallback of self-locking config, wording no longer points at a control that does not exist.
import assert from 'node:assert/strict'
import test from 'node:test'

import { SUPER_ADMIN_NAMES, accessAdmins, accessLockedOut, checkAccess, withAdminFallback } from '../src/host/access.js'

const config = (access) => ({ access })

test('everything is allowed when member access is off (single-machine use)', () => {
  assert.equal(checkAccess(config({ enabled: false, members: [] }), 'anyone', 'admin', false), null)
  assert.equal(checkAccess({}, 'anyone', 'admin', true), null)
})

test('people off the list can only read; members can write but not manage; admins are allowed everything', () => {
  const cfg = config({ enabled: true, members: [{ name: 'Architect', role: 'member' }, { name: 'Boss', role: 'admin' }] })
  assert.equal(checkAccess(cfg, 'Stranger', 'read', true), null, 'People off the list can still view')
  assert.match(String(checkAccess(cfg, 'Stranger', 'write', true)), /is not on the member list/)
  assert.equal(checkAccess(cfg, 'Architect', 'write', true), null)
  assert.match(String(checkAccess(cfg, 'Architect', 'admin', true)), /requires Admin permission/)
  assert.equal(checkAccess(cfg, 'Boss', 'admin', true), null)
})

test('both local super-admin names are exempt, but only for the identity the server established', () => {
  const cfg = config({ enabled: true, members: [] })
  for (const name of SUPER_ADMIN_NAMES) {
    assert.equal(checkAccess(cfg, name, 'admin', true), null, name + ' should be exempt')
    assert.match(String(checkAccess(cfg, name, 'admin', false)), /is not on the member list/, name + ' must not be exempt when untrusted')
  }
  assert.ok(SUPER_ADMIN_NAMES.has('超管 admin'), 'The default identity when not locked must be recognised (one root cause of issue #241)')
})

test('lock-out detection: enabled + no admin at all', () => {
  assert.equal(accessLockedOut(config({ enabled: true, members: [{ name: 'a', role: 'member' }] })), true)
  assert.equal(accessLockedOut(config({ enabled: true, members: [] })), true)
  assert.equal(accessLockedOut(config({ enabled: true, members: [{ name: 'a', role: 'admin' }] })), false)
  assert.equal(accessLockedOut(config({ enabled: false, members: [] })), false, 'Not enabled does not count as locked out')
  assert.deepEqual(accessAdmins({ members: [{ role: 'admin' }, { role: 'member' }] }).length, 1)
})

test('admin fallback on enabling: with no admin, put the operator in', () => {
  const filled = withAdminFallback([{ name: 'Architect', role: 'member' }], '超管 admin')
  assert.equal(filled.length, 2)
  assert.deepEqual(filled[1], { name: '超管 admin', role: 'admin' })
  const withAdmin = [{ name: 'Boss', role: 'admin' }]
  assert.equal(withAdminFallback(withAdmin, '超管 admin'), withAdmin, 'With an admin already present, leave it untouched (return the same list)')
  assert.deepEqual(withAdminFallback([], ''), [{ name: 'Super Admin', role: 'admin' }], 'With no identity, use the fallback name')
})

test('403 message no longer points at an "I am…" control that does not exist in the product', () => {
  const denied = String(checkAccess(config({ enabled: true, members: [] }), 'Stranger', 'write', false))
  assert.ok(!denied.includes('I am'), denied)
  assert.match(denied, /open the panel on the host machine to turn off "Member access" directly/)
})
