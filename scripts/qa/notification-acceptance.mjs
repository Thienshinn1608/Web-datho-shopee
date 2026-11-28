import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startSandbox,project,adminPassword,testPassword} from './sandbox.mjs';

// Owned loopback PostgreSQL/SMTP fixture only. No real provider, email or cron.
const development=process.argv.includes('--dev');
const directory=join(project,'docs/qa/thienstore-ui/notifications-http-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(directory,{recursive:true});
const results=[];let sandbox;
const actor=()=>({cookies:new Map()});const root=actor(),owner=actor(),stranger=actor(),reader=actor(),anonymous=actor();
async function request(path,{user=owner,method='GET',data,raw,origin=method!=='GET'}={}){
  assert.ok(path.startsWith('/')&&!path.startsWith('//'));const headers=new Headers();
  if(origin)headers.set('Origin',origin===true?sandbox.baseUrl:origin);if(data!==undefined||raw!==undefined)headers.set('Content-Type','application/json');
  if(user.cookies.size)headers.set('Cookie',[...user.cookies].map(([key,value])=>key+'='+value).join('; '));
  const response=await fetch(sandbox.baseUrl+path,{method,headers,body:raw??(data===undefined?undefined:JSON.stringify(data)),redirect:'manual',signal:AbortSignal.timeout(development?60000:30000)});
  for(const cookie of response.headers.getSetCookie()){const [name,...rest]=cookie.split(';')[0].split('=');const value=rest.join('=');if(value)user.cookies.set(name,value);else user.cookies.delete(name);}
  const text=await response.text();let body;try{body=JSON.parse(text);}catch{body=text;}return {status:response.status,body,headers:response.headers};
}
function status(response,expected){assert.equal(response.status,expected,typeof response.body?.error==='string'?response.body.error:'Unexpected HTTP status');return response.body;}
async function check(name,callback){try{await callback();results.push({name,status:'PASS'});console.log('PASS '+name);}catch(error){const message=String(error.message||error).replace(/postgres(?:ql)?:[/][/][^ "']+/gi,'[private database URL]').slice(0,800);results.push({name,status:'FAIL',error:message});console.error('FAIL '+name+': '+message);throw error;}}
let draft,aliceId;
try{
  sandbox=await startSandbox({development,port:Number(process.env.QA_NOTIFICATION_PORT||3127),rateLimitEnabled:true});
  const privacy=(await readFile(join(project,'lib/privacy/privacy.ts'),'utf8')).match(/privacyNoticeVersion = '([^']+)'/)?.[1];assert.ok(privacy);
  async function register(user,email){const data={name:'Synthetic Notification Customer',email,password:testPassword,passwordConfirmation:testPassword,privacyConsentVersion:privacy};status(await request('/api/user/register',{user,method:'POST',data}),200);const code=sandbox.smtp.latestCode(email);assert.match(code||'',/^[0-9]{6}$/);status(await request('/api/user/verify',{user,method:'POST',data:{...data,code}}),201);}
  const mutate=async data=>status(await request('/api/admin/notifications',{user:root,method:'POST',data}),200);
  await check('APIs and account/admin SSR require authenticated sessions',async()=>{
    for(const path of ['/api/notifications','/api/admin/notifications'])status(await request(path,{user:anonymous}),401);
    for(const path of ['/thong-bao','/admin/notifications'])status(await request(path,{user:anonymous}),307);
    await register(owner,'notice-owner@example.test');await register(stranger,'notice-other@example.test');
    aliceId=(await sandbox.database.query("SELECT id FROM users WHERE email='notice-owner@example.test'")).rows[0].id;
    status(await request('/api/admin/login',{user:root,method:'POST',data:{username:'sandbox-admin',password:adminPassword}}),200);
    status(await request('/api/admin/notifications',{user:owner}),401);status(await request('/api/notifications',{user:root}),401);
    status(await request('/thong-bao'),200);status(await request('/admin/notifications',{user:root}),200);
  });
  await check('CSRF, JSON, unsafe targets and invalid pagination reject without writes',async()=>{
    const data={action:'save',requestKey:randomUUID(),title:'Synthetic notice title',body:'Synthetic notification content.',target:'orders',audience:'single',targetUserId:aliceId};
    for(const origin of [false,'https://untrusted.example'])status(await request('/api/admin/notifications',{user:root,method:'POST',origin,data}),403);
    status(await request('/api/admin/notifications',{user:root,method:'POST',raw:'{'}),400);
    status(await request('/api/admin/notifications',{user:root,method:'POST',data:{...data,target:'https://untrusted.example'}}),400);
    status(await request('/api/admin/notifications?page=-1',{user:root}),400);status(await request('/api/notifications?read=injected'),400);
    assert.equal(status(await request('/api/admin/notifications',{user:root}),200).total,0);draft=await mutate(data);
    assert.equal((await mutate(data)).id,draft.id);assert.equal(status(await request('/api/notifications'),200).total,0);
  });
  await check('publish requires confirmation and concurrent retries have one winner',async()=>{
    status(await request('/api/admin/notifications',{user:root,method:'POST',data:{action:'publish',id:draft.id,expectedVersion:1}}),400);
    const attempts=await Promise.all([1,2].map(()=>request('/api/admin/notifications',{user:root,method:'POST',data:{action:'publish',id:draft.id,expectedVersion:1,confirmation:'PUBLISH'}})));assert.deepEqual(attempts.map(row=>row.status).sort(),[200,409]);
    draft=attempts.find(row=>row.status===200).body;assert.equal(draft.recipientCount,1);assert.equal(draft.pending,1);
    const listed=await request('/api/notifications');status(listed,200);assert.equal(listed.body.total,0);assert.match(listed.headers.get('cache-control')||'',/no-store/);assert.match(listed.headers.get('cache-control')||'',/private/);
  });
  await check('durable dispatch delivers once and customer DTO excludes queue internals',async()=>{
    assert.equal((await mutate({action:'dispatch',confirmation:'DISPATCH',limit:25})).delivered,1);assert.equal((await mutate({action:'dispatch',confirmation:'DISPATCH',limit:25})).delivered,0);
    const list=status(await request('/api/notifications'),200);assert.equal(list.total,1);assert.equal(list.unread,1);
    assert.deepEqual(Object.keys(list.items[0]).sort(),['id','kind','title','body','target','createdAt','readAt'].sort());
    for(const value of ['source_id','user_id','lease_token','announcement_id','fingerprint','password','encrypted'])assert.equal(JSON.stringify(list).includes(value),false);
    assert.equal(status(await request('/api/notifications',{user:stranger}),200).total,0);
  });
  await check('read mutations enforce ownership, CSRF and snapshot cutoff',async()=>{
    const list=status(await request('/api/notifications'),200);const data={action:'read',ids:[list.items[0].id]};
    status(await request('/api/notifications',{method:'POST',data,origin:false}),403);status(await request('/api/notifications',{user:stranger,method:'POST',data}),404);
    assert.equal(status(await request('/api/notifications'),200).unread,1);status(await request('/api/notifications',{method:'POST',data}),200);
    assert.equal(status(await request('/api/notifications?read=read'),200).total,1);status(await request('/api/notifications',{method:'POST',data:{action:'readAll',before:list.snapshotAt}}),200);
    status(await request('/api/notifications',{method:'POST',data:{action:'readAll',before:'2999-01-01T00:00:00.000Z'}}),400);
  });
  await check('read-only staff cannot publish, archive or dispatch',async()=>{
    const role=status(await request('/api/admin/staff',{user:root,method:'POST',data:{action:'saveRole',name:'Synthetic notification reader',description:'',permissions:['notifications.read']}}),200).role;
    status(await request('/api/admin/staff',{user:root,method:'POST',data:{action:'saveStaff',username:'qa.notifications',name:'Synthetic reader',email:'notifications-staff@example.test',roleId:role.id,status:'active',password:testPassword}}),200);
    status(await request('/api/admin/login',{user:reader,method:'POST',data:{username:'qa.notifications',password:testPassword}}),200);
    status(await request('/admin/notifications',{user:reader}),200);status(await request('/api/admin/notifications',{user:reader}),200);
    for(const action of ['publish','archive','dispatch'])status(await request('/api/admin/notifications',{user:reader,method:'POST',data:{action,id:draft.id,expectedVersion:draft.version,confirmation:action.toUpperCase()}}),403);
  });
  await check('archive cancels pending rows and preserves delivered history and immutable audit',async()=>{
    const queued=await mutate({action:'save',requestKey:randomUUID(),title:'Synthetic second account notice',body:'Synthetic body for queued cancellation.',target:'notifications',audience:'all',targetUserId:null});
    const published=await mutate({action:'publish',id:queued.id,expectedVersion:1,confirmation:'PUBLISH'});assert.equal(published.recipientCount,2);
    const archived=await mutate({action:'archive',id:queued.id,expectedVersion:published.version,confirmation:'ARCHIVE'});assert.equal(archived.cancelled,2);
    assert.equal((await mutate({action:'dispatch',confirmation:'DISPATCH'})).delivered,0);assert.equal(status(await request('/api/notifications'),200).total,1);
    const history=status(await request('/api/admin/notifications',{user:root}),200);assert.ok(history.audit.some(row=>row.action==='published'));assert.ok(history.audit.some(row=>row.action==='archived'));
    await assert.rejects(sandbox.database.query('DELETE FROM notification_audit'),/append-only/);
    assert.equal(status(await request('/api/admin/notifications?search='+encodeURIComponent("' OR 1=1 --"),{user:root}),200).total,0);
  });
}catch(error){if(!results.some(row=>row.status==='FAIL'))results.push({name:'fixture lifecycle',status:'FAIL',error:String(error?.name||'UnknownError')});process.exitCode=1;}finally{
  let cleanup;try{cleanup=sandbox?await sandbox.stop():{started:false};}catch(error){cleanup={error:String(error?.name||'UnknownError')};process.exitCode=1;}
  await writeFile(join(directory,'results.json'),JSON.stringify({fixture:development?'ISOLATED_DEVELOPMENT_POSTGRES_TLS':'PRODUCTION_BUILD_POSTGRES_TLS',results,counts:{pass:results.filter(row=>row.status==='PASS').length,fail:results.filter(row=>row.status==='FAIL').length},cleanup},null,2)+String.fromCharCode(10));
}
