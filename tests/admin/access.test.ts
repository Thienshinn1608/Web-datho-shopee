import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStaffStore } from '../../lib/storage/staff.ts';
import { createSession } from '../../lib/auth/auth.ts';
import { createStaffSession } from '../../lib/auth/admin-principal.ts';
import { AdminAccessError, adminLandingPath, authorizeAdmin, requireAdminPermission } from '../../lib/auth/admin-access.ts';

process.env.SESSION_SECRET = 'admin-access-tests-secret-at-least-32-characters';
const denied = (status: number) => (error: unknown) => error instanceof AdminAccessError && error.status === status;
function fixture(t: { after(callback: () => void): void }, permissions: string[] = ['customers.read']) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close()); db.exec('PRAGMA foreign_keys=ON');
  const staff = createStaffStore(db);
  const role = staff.saveRole({ name: 'Read customers', description: '', permissions }, undefined, 'bootstrap');
  const user = staff.saveStaff({ username: 'customer.reader', name: 'Synthetic Staff', email: 'reader@example.test', roleId: role.id, status: 'active', password: 'Staff-access-123!' }, undefined, 'bootstrap');
  const identity = staff.authenticate(user.username, 'Staff-access-123!')!;
  return { staff, role, user, token: createStaffSession(identity) };
}

test('admin guard denies anonymous and forged cookies before granting a named permission', t => {
  const { staff, token } = fixture(t);
  assert.throws(() => authorizeAdmin(undefined, undefined, staff, 'customers.read'), denied(401));
  assert.throws(() => authorizeAdmin('invalid', token.slice(0,-1) + (token.endsWith('a') ? 'b' : 'a'), staff, 'customers.read'), denied(401));
  const principal = authorizeAdmin(undefined, token, staff, 'customers.read');
  assert.equal(principal.source, 'staff'); assert.equal(adminLandingPath(principal), '/admin/customers');
  assert.throws(() => authorizeAdmin(undefined, token, staff, 'privacy.read'), denied(403));
  assert.throws(() => authorizeAdmin(undefined, token, staff, 'carriers.write'), denied(403));
  assert.throws(() => authorizeAdmin(undefined, token, staff), denied(403));
});

test('an overlooked endpoint remains bootstrap-only and empty requirements grant no access', t => {
  const { staff, token } = fixture(t, ['dashboard.read','requests.read','requests.write','inventory.write','commerce.read','products.write','orders.write','claims.write','subscriptions.write','customers.read','privacy.read','privacy.write','carriers.read','carriers.write','audit.read']);
  assert.throws(() => authorizeAdmin(undefined, token, staff), denied(403));
  assert.throws(() => authorizeAdmin(undefined, token, staff, []), denied(403));
  assert.equal(authorizeAdmin(createSession(), token, staff).isBootstrap, true);
  assert.equal(authorizeAdmin(createSession(), undefined, staff, 'privacy.write').source, 'bootstrap');
});

test('permissions are rechecked from current role and locked sessions cannot reach guarded handlers', t => {
  const { staff, token, role, user } = fixture(t);
  staff.saveRole({ name: role.name, description: '', permissions: ['privacy.read'], expectedVersion: 1 }, role.id, 'bootstrap');
  assert.throws(() => authorizeAdmin(undefined, token, staff, 'customers.read'), denied(401));
  const next = createStaffSession(staff.authenticate(user.username, 'Staff-access-123!')!);
  assert.throws(() => authorizeAdmin(undefined, next, staff, 'customers.read'), denied(403));
  assert.equal(authorizeAdmin(undefined, next, staff, 'privacy.read').id, user.id);
  staff.setStaffStatus(user.id, 'locked', user.version, 'bootstrap');
  assert.throws(() => authorizeAdmin(undefined, next, staff, 'privacy.read'), denied(401));
});

test('read permissions do not authorize writes, compound entry points still check the action permission', t => {
  const { staff, token } = fixture(t, ['commerce.read']);
  const principal = authorizeAdmin(undefined, token, staff, 'commerce.read');
  for (const permission of ['products.write','orders.write','inventory.write','claims.write','subscriptions.write'] as const) assert.throws(() => requireAdminPermission(principal, permission), denied(403));
  assert.throws(() => requireAdminPermission(principal, ['orders.write','claims.write']), denied(403));
  assert.equal(requireAdminPermission(principal, ['customers.read','commerce.read']), principal);
  assert.equal(adminLandingPath(principal), '/admin/commerce');
});

test('single-module staff land on their permitted real route after dashboard separation', () => {
  for (const [permission, path] of [
    ['dashboard.read', '/admin'], ['requests.read', '/admin/requests'],
    ['inventory.write', '/admin/inventory'], ['support.read', '/admin/support'],
    ['content.read', '/admin/content'], ['promotions.read', '/admin/promotions'],
    ['audit.read', '/admin/audit'], ['settings.read', '/admin/settings'],
    ['referrals.read', '/admin/referrals'], ['notifications.read', '/admin/notifications'],
  ] as const) {
    const principal = { id:'qa-staff',username:'qa-staff',name:'QA',source:'staff' as const,isBootstrap:false,permissions:[permission] };
    assert.equal(adminLandingPath(principal), path);
    assert.equal(requireAdminPermission(principal, permission), principal);
    if (permission !== 'dashboard.read') assert.throws(() => requireAdminPermission(principal, 'dashboard.read'), denied(403));
  }
});
