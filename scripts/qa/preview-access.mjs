import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {testPassword,adminPassword} from './sandbox.mjs';

const base='http://127.0.0.1:3000';
const customer='layout-user@example.test';
const root='sandbox-admin';
async function login(path,data,protectedPath){
  const response=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'manual',signal:AbortSignal.timeout(60000)});
  assert.equal(response.status,200,'Synthetic '+path+' must authenticate');
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  assert.ok(cookie,'Authentication did not issue a cookie');
  const protectedResponse=await fetch(base+protectedPath,{headers:{Cookie:cookie},redirect:'manual',signal:AbortSignal.timeout(60000)});
  assert.equal(protectedResponse.status,200,'Protected preview route must load');
  return {loginStatus:response.status,protectedPath,protectedStatus:protectedResponse.status};
}
const user=await login('/api/user/login',{identifier:customer,password:testPassword},'/thong-tin-tai-khoan');
const admin=await login('/api/admin/login',{username:root,password:adminPassword},'/admin');
await mkdir('.tmp',{recursive:true});
await writeFile('.tmp/ui-preview-credentials.local.md',[
  '# Local isolated preview credentials',
  '',
  'Synthetic development accounts only. Never commit or copy into public reports/screenshots.',
  '',
  'User login: '+base+'/dang-nhap',
  'User email: '+customer,
  'User password: '+testPassword,
  '',
  'Admin login: '+base+'/admin/login',
  'Admin username: '+root,
  'Admin password: '+adminPassword,
  '',
  'These accounts belong to the disposable PostgreSQL QA schema, not production or owner data.',
].join('\n')+'\n',{mode:0o600});
console.log(JSON.stringify({checkedAt:new Date().toISOString(),baseUrl:base,user:{username:customer,...user},admin:{username:root,role:'isolated QA bootstrap administrator',...admin},credentialsFile:'.tmp/ui-preview-credentials.local.md',realPayments:false},null,2));
