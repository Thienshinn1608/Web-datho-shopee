import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStaffStore } from '../../lib/storage/staff.ts';
import { adminPermissions, mutateAdminStaff, readAdminStaff, validateRole, validateStaff, type AdminPermission, type StaffUser } from '../../lib/admin/rbac.ts';
import { createStaffSession, hasAdminPermission, readAdminPrincipal, readStaffSession } from '../../lib/auth/admin-principal.ts';
import { createSession } from '../../lib/auth/auth.ts';

process.env.SESSION_SECRET = 'staff-test-secret-at-least-thirty-two-characters';
const actor = 'bootstrap-admin'; const password = 'Staff-Test!123';
const roleInput = {name:'Chăm sóc khách hàng',description:'Quyền theo nhiệm vụ',permissions:['dashboard.read','customers.read']};
function staffInput(roleId:string,username='support.user') { return {username,name:'Nhân sự kiểm thử',email:username+'@example.test',roleId,status:'active',password}; }
function statusError(status:number) { return (error:unknown) => error instanceof Error && 'status' in error && error.status===status; }

test('RBAC accepts only the declared permission allowlist and strong staff credentials', () => {
  assert.deepEqual(validateRole({...roleInput,permissions:['dashboard.read','dashboard.read']}).permissions,['dashboard.read']);
  assert.throws(() => validateRole({...roleInput,permissions:['staff.manage']}),/quyền/);
  assert.throws(() => validateRole({...roleInput,permissions:['*']}),/quyền/);
  assert.throws(() => validateRole({...roleInput,permissions:'all'}),/quyền/);
  assert.throws(() => validateStaff({...staffInput('role-id'),password:'weak'}),/Mật khẩu/);
  assert.throws(() => validateStaff({...staffInput('role-id'),username:'../admin'}),/Tên đăng nhập/);
  assert.throws(() => validateStaff({...staffInput('role-id'),email:'invalid'}),/Email/);
  assert.throws(() => validateStaff({...staffInput('role-id'),status:'superadmin'}),/Trạng thái/);
  assert.equal(validateStaff(staffInput('role-id')).username,'support.user');
});

test('staff and role CRUD expose safe DTOs, enforce uniqueness, and retain archived history', t => {
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('PRAGMA foreign_keys=ON');const repository=createStaffStore(db);
  const role=repository.saveRole(roleInput,undefined,actor);
  assert.throws(()=>repository.saveRole({...roleInput,name:roleInput.name.toUpperCase()},undefined,actor),/đã tồn tại/);
  const staff=repository.saveStaff(staffInput(role.id),undefined,actor);
  assert.equal(staff.version,1);assert.equal(repository.listRoles()[0].staffCount,1);
  const serialized=JSON.stringify([staff,repository.listStaff({}),repository.listRoles(),repository.listAudit()]);
  for(const hidden of ['passwordHash',password,'credentialVersion'])assert.equal(serialized.includes(hidden),false,hidden);
  assert.throws(()=>repository.archiveRole(role.id,1,actor),/đang được gán/);
  assert.throws(()=>repository.saveStaff(staffInput(role.id),undefined,actor),/đã tồn tại/);
  assert.throws(()=>repository.saveStaff({...staffInput(role.id,'admin'),username:process.env.ADMIN_USERNAME||'admin'},undefined,actor),/quản trị gốc/);
  const updated=repository.saveStaff({...staffInput(role.id),name:'Đã chỉnh sửa',expectedVersion:1},staff.id,actor);assert.equal(updated.version,2);
  assert.throws(()=>repository.saveStaff({...staffInput(role.id),expectedVersion:1},staff.id,actor),statusError(409));
  const archived=repository.setStaffStatus(staff.id,'archived',2,actor);assert.equal(archived.status,'archived');
  assert.equal(repository.getStaff(staff.id)?.id,staff.id);assert.equal(repository.listRoles()[0].staffCount,0);
  assert.throws(()=>repository.setStaffStatus(staff.id,'active',3,actor),/lưu trữ/);
  assert.equal(repository.archiveRole(role.id,1,actor).status,'archived');
  assert.throws(()=>db.prepare('DELETE FROM staff_roles WHERE id=?').run(role.id),/FOREIGN KEY/);
});

test('staff authentication is credential bound and safe DTOs record last login',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);const staff=repository.saveStaff(staffInput(role.id),undefined,actor);
  assert.equal(repository.authenticate(staff.username,'wrong'),null);assert.equal(repository.authenticate('unknown',password),null);
  const identity=repository.authenticate(staff.username,password)!;assert.ok(identity);assert.ok(repository.getStaff(staff.id)?.lastLoginAt);
  const now=Date.now();const token=createStaffSession(identity,now);const principal=readStaffSession(token,repository,now);
  assert.equal(principal?.id,staff.id);assert.equal(principal?.isBootstrap,false);assert.equal(hasAdminPermission(principal,'customers.read'),true);assert.equal(hasAdminPermission(principal,'products.write'),false);
  assert.equal(JSON.stringify(principal).includes(identity.passwordHash),false);assert.equal(token.includes(identity.passwordHash),false);
  assert.equal(readStaffSession(token+'x',repository,now),null);assert.equal(readStaffSession(token,repository,now+8*60*60*1000),null);
  assert.equal(readStaffSession('bad.token',repository,now),null);assert.equal(repository.listAudit()[0].action,'staff.login');
});

test('role updates revoke old sessions and do not grant staff-management permissions',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);const staff=repository.saveStaff(staffInput(role.id),undefined,actor);
  const now=Date.now();const token=createStaffSession(repository.getSessionIdentity(staff.id)!,now);
  repository.saveRole({...roleInput,permissions:['dashboard.read'],expectedVersion:1},role.id,actor);
  assert.equal(readStaffSession(token,repository,now),null);
  const principal=readStaffSession(createStaffSession(repository.getSessionIdentity(staff.id)!,now),repository,now);
  assert.equal(hasAdminPermission(principal,'customers.read'),false);assert.equal(hasAdminPermission(principal,'staff.manage' as AdminPermission),false);
});

test('locking, unlocking, role reassignment, password reset and archive revoke existing staff sessions',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);let staff=repository.saveStaff(staffInput(role.id),undefined,actor);const now=Date.now();
  const token=()=>createStaffSession(repository.getSessionIdentity(staff.id)!,now);
  let previous=token();staff=repository.setStaffStatus(staff.id,'locked',staff.version,actor);assert.equal(readStaffSession(previous,repository,now),null);assert.equal(repository.authenticate(staff.username,password),null);
  staff=repository.setStaffStatus(staff.id,'active',staff.version,actor);assert.equal(readStaffSession(previous,repository,now),null);
  const nextRole=repository.saveRole({...roleInput,name:'Vai trò khác'},undefined,actor);previous=token();
  staff=repository.saveStaff({...staffInput(nextRole.id),expectedVersion:staff.version},staff.id,actor);assert.equal(readStaffSession(previous,repository,now),null);
  previous=token();staff=repository.resetPassword(staff.id,'New-Staff!456',staff.version,actor);assert.equal(readStaffSession(previous,repository,now),null);assert.equal(repository.authenticate(staff.username,password),null);assert.ok(repository.authenticate(staff.username,'New-Staff!456'));
  previous=token();repository.setStaffStatus(staff.id,'archived',staff.version,actor);assert.equal(readStaffSession(previous,repository,now),null);
});

test('staff transactions roll back when audit cannot be persisted and do not leak passwords',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);
  db.exec("CREATE TRIGGER reject_staff_audit BEFORE INSERT ON staff_audit WHEN NEW.action='staff.created' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  assert.throws(()=>repository.saveStaff(staffInput(role.id),undefined,actor),/audit unavailable/);assert.equal(repository.listStaff({}).total,0);
  db.exec('DROP TRIGGER reject_staff_audit');const staff=repository.saveStaff(staffInput(role.id),undefined,actor);
  db.exec("CREATE TRIGGER reject_password_audit BEFORE INSERT ON staff_audit WHEN NEW.action='staff.password_reset' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  assert.throws(()=>repository.resetPassword(staff.id,'Never-Saved!456',1,actor),/audit unavailable/);assert.ok(repository.authenticate(staff.username,password));assert.equal(repository.getStaff(staff.id)?.version,1);
  assert.equal(JSON.stringify(repository.listAudit()).includes('Never-Saved'),false);
});

test('bootstrap compatibility and permission checks remain explicit',()=>{
  const now=Date.now();const repository={getSessionIdentity:()=>null};const principal=readAdminPrincipal(createSession(now),undefined,repository,now);
  assert.equal(principal?.isBootstrap,true);assert.equal(principal?.source,'bootstrap');assert.equal(principal?.permissions.length,adminPermissions.length);
  assert.equal(hasAdminPermission(principal,'products.write'),true);assert.equal(hasAdminPermission(principal,'unregistered' as AdminPermission),false);assert.equal(readAdminPrincipal(undefined,undefined,repository,now),null);
});

test('staff search, filtering, pagination and admin services are bounded and literal',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);
  for(let index=0;index<6;index++)repository.saveStaff({...staffInput(role.id,'member-'+index),status:index%2?'locked':'active'},undefined,actor);
  assert.equal(repository.listStaff({query:"' OR 1=1 --"}).total,0);assert.equal(repository.listStaff({query:'%'}).total,0);assert.equal(repository.listStaff({status:'locked'}).total,3);assert.equal(repository.listStaff({},999,2).page,3);
  assert.equal(readAdminStaff(repository,new URLSearchParams('pageSize=999')).pageSize,50);assert.throws(()=>readAdminStaff(repository,new URLSearchParams('status=superadmin')),/Bộ lọc/);
  const value=mutateAdminStaff(repository,{action:'saveRole',name:'Mới',description:'',permissions:[]},actor);assert.ok('role'in value);
  assert.throws(()=>mutateAdminStaff(repository,{action:'delete',id:'member',expectedVersion:1},actor),/Thao tác/);
});

test('staff migrations are idempotent and password hashes use salted scrypt',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const repository=createStaffStore(db);const role=repository.saveRole(roleInput,undefined,actor);const first=repository.saveStaff(staffInput(role.id),undefined,actor);const second=repository.saveStaff(staffInput(role.id,'second.member'),undefined,actor);
  const firstHash=repository.getSessionIdentity(first.id)!.passwordHash;const secondHash=repository.getSessionIdentity(second.id)!.passwordHash;
  assert.match(firstHash,/^[a-f0-9]{32}:[a-f0-9]{128}$/);assert.notEqual(firstHash,secondHash);assert.equal(firstHash.includes(password),false);
  createStaffStore(db);assert.equal(Number(db.prepare('SELECT COUNT(*) AS total FROM staff_schema_migrations').get()!.total),1);assert.equal(repository.listStaff({}).total,2);
});
