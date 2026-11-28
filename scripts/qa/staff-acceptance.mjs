import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project, adminPassword } from './sandbox.mjs';

// Owns a temporary loopback fixture; never accepts a remote URL or real account.
const development = process.argv.includes('--dev');
if (development) process.env.QA_BUILD_DIR = '.next/staff-qa';
const directory = join(project, 'docs/qa/thienstore-ui/staff-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const sandbox = await startSandbox({ development, port: 3115 });
const results = [], actor = () => ({ cookies: new Map() });
const root = actor(), reader = actor(), anonymous = actor(), password = 'Synthetic-staff-123!';
async function request(path, { user = root, method = 'GET', data, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const headers = new Headers();
  if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([key,value]) => key + '=' + value).join('; '));
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(60_000) });
  for (const cookie of response.headers.getSetCookie()) { const [name,...rest] = cookie.split(';')[0].split('='); const value = rest.join('='); if (value) user.cookies.set(name,value); else user.cookies.delete(name); }
  const text = await response.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body, headers: response.headers };
}
function status(response, expected) { assert.equal(response.status,expected,typeof response.body === 'object' ? response.body.error : String(response.body).slice(0,100)); return response.body; }
async function check(name, callback) {
  try { await callback(); results.push({name,status:'PASS'}); console.log('PASS ' + name); }
  catch (error) { results.push({name,status:'FAIL',error:String(error.message).slice(0,1000)}); console.error('FAIL '+name+': '+error.message); throw error; }
}
// Exercise real production protection without disabling or evading its bucket.
// Successful and intentionally rejected logins both count toward the limit.
const loginTimes = [];
async function login(user, username, supplied = password) {
  for (;;) {
    const now = performance.now();
    while (loginTimes.length && loginTimes[0] <= now - 61_000) loginTimes.shift();
    if (loginTimes.length < 4) { loginTimes.push(now); break; }
    const delay = Math.min(60_000, Math.max(1, Math.ceil(loginTimes[0] + 61_000 - now) + 25));
    console.log('QA login pacing: waiting ' + Math.ceil(delay / 1000) + 's');
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return request('/api/admin/login',{user,method:'POST',data:{username,password:supplied}});
}
async function mutate(data) { return status(await request('/api/admin/staff',{method:'POST',data}),200); }
let role, staff;
try {
  await check('bootstrap login and anonymous denial',async () => {
    status(await request('/api/admin/customers',{user:anonymous}),401); status(await login(root,'sandbox-admin',adminPassword),200);
    assert.ok(root.cookies.has('shopee_admin')); assert.equal(root.cookies.has('thienstore_staff'),false);
  });
  await check('role and staff creation return only safe DTOs',async () => {
    role=(await mutate({action:'saveRole',name:'Synthetic customer reader',description:'QA only',permissions:['customers.read','carriers.read','commerce.read','privacy.read','requests.read']})).role;
    staff=(await mutate({action:'saveStaff',username:'qa.reader',name:'Synthetic Staff',email:'staff@example.test',roleId:role.id,status:'active',password})).staff;
    const body=status(await request('/api/admin/staff'),200);
    for(const hidden of ['passwordHash','credentialVersion',password]) assert.equal(JSON.stringify(body).includes(hidden),false);
  });
  await check('staff login uses separate HttpOnly SameSite cookie',async () => {
    const response=await login(reader,'qa.reader');status(response,200);assert.equal(response.body.redirectTo,'/admin/requests');
    assert.ok(reader.cookies.has('thienstore_staff'));assert.equal(reader.cookies.has('shopee_admin'),false);
    assert.match(response.headers.get('set-cookie')||'',/HttpOnly/i);assert.match(response.headers.get('set-cookie')||'',/SameSite=Strict/i);
    assert.equal(JSON.stringify(response.body).includes('permissions'),false);
  });
  await check('read APIs and permitted SSR pages work; private audit stays hidden',async () => {
    for(const path of ['/api/admin/customers','/api/admin/carriers','/api/admin/commerce'])status(await request(path,{user:reader}),200);
    const commerce=status(await request('/api/admin/commerce',{user:reader}),200);assert.deepEqual(commerce.audit,[]);assert.deepEqual(commerce.reconciliations,[]);
    for(const path of ['/admin/requests','/admin/customers','/admin/shipping','/admin/products','/admin/privacy'])status(await request(path,{user:reader}),200);
    const dashboard=await request('/admin',{user:reader});assert.equal(dashboard.status,307);assert.match(dashboard.headers.get('location')||'',/admin\/access-denied/);
    // Legacy hash links need the compatibility document before the client can
    // resolve the fragment; the actual module is also exercised above.
    status(await request('/admin/commerce',{user:reader}),200);
    const page=await request('/admin/staff',{user:reader});assert.equal(page.status,307);assert.match(page.headers.get('location')||'',/admin\/(login|access-denied)/);
  });
  await check('read-only staff cannot mutate any protected domain',async () => {
    const cases=[['/api/admin/products','POST',{}],['/api/admin/products/missing/inventory','POST',{payloads:['secret']}],['/api/admin/inventory','POST',{type:'voucher',voucher:'40',stockCount:1}],['/api/admin/commerce','POST',{action:'fulfill',orderId:'missing'}],['/api/admin/commerce','POST',{action:'record_refund',claimId:'missing'}],['/api/admin/commerce','POST',{action:'reconcile_legacy_voucher'}],['/api/admin/carriers','POST',{action:'save'}],['/api/admin/requests/missing','PATCH',{}],['/api/admin/requests/missing/shipment','PATCH',{}],['/api/admin/requests/missing/support','PATCH',{}],['/api/admin/privacy/missing','PATCH',{}],['/api/admin/staff','POST',{action:'saveRole',permissions:['staff.manage']}]];
    for(const [path,method,data] of cases)status(await request(path,{user:reader,method,data}),403);
    status(await request('/api/admin/staff',{user:reader}),403);
  });
  await check('role edits revoke sessions and guard direct SSR access',async () => {
    role=(await mutate({action:'saveRole',id:role.id,name:role.name,description:'updated',permissions:['carriers.read'],expectedVersion:role.version})).role;
    status(await request('/api/admin/customers',{user:reader}),401);status(await login(reader,'qa.reader'),200);status(await request('/api/admin/customers',{user:reader}),403);
    const page=await request('/admin/customers',{user:reader});assert.equal(page.status,307);assert.match(page.headers.get('location')||'',/access-denied/);
    status(await request('/api/admin/carriers',{user:reader}),200);
  });
  await check('write permission preserves CSRF checks and audits the staff actor',async () => {
    role=(await mutate({action:'saveRole',id:role.id,name:role.name,description:'carrier operator',permissions:['carriers.read','carriers.write'],expectedVersion:role.version})).role;status(await login(reader,'qa.reader'),200);
    const data={action:'save',code:'QA-CARRIER',name:'Synthetic Carrier',region:'QA',trackingUrl:'',baseFee:null,deliveryEstimate:'',status:'active'};
    status(await request('/api/admin/carriers',{user:reader,method:'POST',data,origin:false}),403);
    status(await request('/api/admin/carriers',{user:reader,method:'POST',data,origin:'https://untrusted.example'}),403);
    const carrier=status(await request('/api/admin/carriers',{user:reader,method:'POST',data}),200).carrier;
    const view=status(await request('/api/admin/carriers?carrier='+carrier.id,{user:reader}),200);assert.equal(view.audit[0].actor,staff.id);
  });
  await check('lock, unlock, password reset and logout revoke sessions',async () => {
    staff=(await mutate({action:'status',id:staff.id,status:'locked',expectedVersion:staff.version})).staff;
    status(await request('/api/admin/carriers',{user:reader}),401);status(await login(reader,'qa.reader'),401);
    staff=(await mutate({action:'status',id:staff.id,status:'active',expectedVersion:staff.version})).staff;status(await login(reader,'qa.reader'),200);
    staff=(await mutate({action:'resetPassword',id:staff.id,password:'Synthetic-reset-456!',expectedVersion:staff.version})).staff;
    status(await request('/api/admin/carriers',{user:reader}),401);status(await login(reader,'qa.reader'),401);status(await login(reader,'qa.reader','Synthetic-reset-456!'),200);
    status(await request('/api/admin/logout',{user:reader,method:'POST'}),200);assert.equal(reader.cookies.size,0);status(await request('/api/admin/carriers',{user:reader}),401);
  });
} finally {
  const cleanup=await sandbox.stop();
  await writeFile(join(directory,'results.json'),JSON.stringify({fixture:development?'ISOLATED_DEVELOPMENT':'PRODUCTION_BUILD_FIXTURE',results,counts:{pass:results.filter(x=>x.status==='PASS').length,fail:results.filter(x=>x.status==='FAIL').length},cleanup},null,2)+'\n');
  if(results.some(result=>result.status==='FAIL'))process.exitCode=1;
}
