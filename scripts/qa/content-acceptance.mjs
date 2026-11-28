import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startSandbox,project,adminPassword,testPassword} from './sandbox.mjs';

// Owned PostgreSQL schema and local-only SMTP; never targets an external site.
const development=process.argv.includes('--dev');
if(development)process.env.QA_BUILD_DIR='.next/content-qa';
const directory=join(project,'docs/qa/thienstore-ui/content-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(directory,{recursive:true});
const sandbox=await startSandbox({development,port:3118,rateLimitEnabled:true});
const actor=()=>({cookies:new Map()}),root=actor(),reader=actor(),anonymous=actor();
const results=[];
async function request(path,{user=anonymous,method='GET',data,origin=method!=='GET'}={}){
  assert.ok(path.startsWith('/')&&!path.startsWith('//'));
  const headers=new Headers();
  if(origin)headers.set('Origin',origin===true?sandbox.baseUrl:origin);
  if(data!==undefined)headers.set('Content-Type','application/json');
  if(user.cookies.size)headers.set('Cookie',[...user.cookies].map(([key,value])=>key+'='+value).join('; '));
  const response=await fetch(sandbox.baseUrl+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),redirect:'manual',signal:AbortSignal.timeout(development?60000:20000)});
  for(const cookie of response.headers.getSetCookie()){const[name,...rest]=cookie.split(';')[0].split('=');const value=rest.join('=');if(value)user.cookies.set(name,value);else user.cookies.delete(name);}
  const raw=await response.text();let body;try{body=JSON.parse(raw);}catch{body=raw;}
  return {status:response.status,body,headers:response.headers};
}
function status(response,expected){assert.equal(response.status,expected,typeof response.body==='object'?response.body.error:String(response.body).slice(0,160));return response.body;}
async function privatePage(slug,privateValues){
  const response=await request('/noi-dung/'+slug);
  // Installed Next notFound docs: streamed 404 UI retains HTTP200 and injects noindex.
  assert.ok([200,404].includes(response.status),'Unavailable page must render the not-found boundary');
  assert.equal(typeof response.body,'string');
  assert.match(response.body,/<meta name="robots" content="noindex"/);
  for(const value of privateValues)if(value)assert.equal(response.body.includes(value),false,'Private content reached public SSR');
}
async function check(name,callback){try{await callback();results.push({name,status:'PASS'});console.log('PASS '+name);}catch(error){results.push({name,status:'FAIL',error:String(error.message).slice(0,1000)});console.error('FAIL '+name+': '+error.message);throw error;}}
const base={action:'save',slug:'synthetic-content',kind:'page',title:'Synthetic content title',summary:'Synthetic QA content only',body:'Synthetic first revision text.',status:'draft',target:'support',linkLabel:'Open support',position:0};
let document;
const save=async data=>status(await request('/api/admin/content',{user:root,method:'POST',data:{...base,...data}}),200);
try{
  await check('anonymous admin routes are protected while public library is accessible',async()=>{
    status(await request('/api/admin/content'),401);status(await request('/admin/content'),307);status(await request('/api/content'),200);status(await request('/noi-dung'),200);
  });
  await check('bootstrap login, CSRF and validation protect content writes',async()=>{
    status(await request('/api/admin/login',{user:root,method:'POST',data:{username:'sandbox-admin',password:adminPassword}}),200);
    for(const origin of[false,'https://untrusted.example'])status(await request('/api/admin/content',{user:root,method:'POST',origin,data:base}),403);
    status(await request('/api/admin/content',{user:root,method:'POST',data:{...base,target:'javascript:alert(1)'}}),400);
    status(await request('/api/admin/content',{user:root,method:'POST',data:{...base,slug:'homepage-hero'}}),400);
    document=(await save({})).document;assert.equal(document.version,1);
  });
  await check('draft is unavailable through public API and rendered route',async()=>{
    status(await request('/api/content/'+base.slug),404);await privatePage(base.slug,[base.title,base.body]);
    assert.equal(status(await request('/api/content'),200).total,0);
    assert.equal(status(await request('/api/admin/content',{user:root}),200).total,1);
  });
  await check('published body is escaped in SSR and audit stays private',async()=>{
    const body='<img src=x onerror=window.__cms_xss=1> Synthetic harmless QA text';
    document=(await save({id:document.id,expectedVersion:document.version,status:'published',body})).document;
    const result=status(await request('/api/content/'+base.slug),200);assert.equal(result.document.body,body);assert.equal(Object.hasOwn(result,'audit'),false);
    const html=status(await request('/noi-dung/'+base.slug),200);assert.equal(html.includes('<img src=x'),false);assert.ok(html.includes('&lt;img'));
    assert.equal(status(await request('/api/content?kind=page'),200).total,1);
  });
  await check('concurrent edits have one winner, stale revision and slug changes fail',async()=>{
    const version=document.version;
    const responses=await Promise.all(['First synthetic revision','Second synthetic revision'].map(title=>request('/api/admin/content',{user:root,method:'POST',data:{...base,id:document.id,expectedVersion:version,status:'published',title}})));
    assert.deepEqual(responses.map(value=>value.status).sort(),[200,409]);
    const detail=status(await request('/api/admin/content/'+document.id,{user:root}),200);document=detail.document;assert.equal(detail.audit.length,3);
    status(await request('/api/admin/content',{user:root,method:'POST',data:{...base,id:document.id,expectedVersion:document.version,slug:'changed-public-slug'}}),400);
  });
  await check('search, pagination and filters reject malformed input and SQL payload remains text',async()=>{
    assert.equal(status(await request('/api/admin/content?search='+encodeURIComponent("' OR 1=1 --"),{user:root}),200).total,0);
    status(await request('/api/admin/content?page=-1',{user:root}),400);status(await request('/api/content?kind=invalid'),400);
    assert.equal(status(await request('/api/admin/content?page=999&pageSize=1',{user:root}),200).page,1);
  });
  await check('content reader has SSR and API access but cannot mutate or use bootstrap tools',async()=>{
    const role=status(await request('/api/admin/staff',{user:root,method:'POST',data:{action:'saveRole',name:'Synthetic CMS reader',description:'QA only',permissions:['content.read']}}),200).role;
    status(await request('/api/admin/staff',{user:root,method:'POST',data:{action:'saveStaff',username:'qa.cms',name:'Synthetic CMS reader',email:'cms-reader@example.test',roleId:role.id,status:'active',password:testPassword}}),200);
    status(await request('/api/admin/login',{user:reader,method:'POST',data:{username:'qa.cms',password:testPassword}}),200);
    status(await request('/api/admin/content',{user:reader}),200);status(await request('/admin/content',{user:reader}),200);
    status(await request('/api/admin/content',{user:reader,method:'POST',data:base}),403);status(await request('/api/admin/backups',{user:reader}),403);
    status(await request('/api/admin/activity',{user:reader}),403);
  });
  await check('consolidated audit requires audit permission and exposes safe metadata only',async()=>{
    status(await request('/api/admin/activity'),401);
    const page=status(await request('/api/admin/activity?domain=content&pageSize=2',{user:root}),200);
    assert.equal(page.total,3);assert.equal(page.items.length,2);assert.equal(page.items[0].actor,'bootstrap');
    assert.equal(JSON.stringify(page).includes('Synthetic first revision text.'),false);
    status(await request('/api/admin/activity?domain=invalid',{user:root}),400);status(await request('/api/admin/activity?from=2026-02-30',{user:root}),400);
    assert.equal(status(await request('/api/admin/activity?q='+encodeURIComponent("' OR 1=1 --"),{user:root}),200).total,0);
    status(await request('/admin/audit',{user:root}),200);
  });
  await check('homepage uses only the published banner inside the approved layout',async()=>{
    let banner=(await save({slug:'homepage-hero',kind:'banner',title:'SYNTHETIC PUBLISHED HERO',body:'Synthetic configured homepage banner.',status:'draft'})).document;
    assert.equal(status(await request('/'),200).includes('SYNTHETIC PUBLISHED HERO'),false);
    banner=(await save({...banner,id:banner.id,expectedVersion:banner.version,status:'published'})).document;
    assert.equal(status(await request('/'),200).includes('SYNTHETIC PUBLISHED HERO'),true);
  });
  await check('archive withdraws public content and immutable revisions match persisted totals',async()=>{
    status(await request('/api/admin/content',{user:root,method:'POST',data:{action:'archive',items:[{id:document.id,expectedVersion:document.version+1}]}}),409);
    status(await request('/api/admin/content',{user:root,method:'POST',data:{action:'archive',items:[{id:document.id,expectedVersion:document.version}]}}),200);
    status(await request('/api/content/'+base.slug),404);await privatePage(base.slug,[document.title,document.body]);
    const detail=status(await request('/api/admin/content/'+document.id,{user:root}),200);assert.equal(detail.document.status,'archived');assert.equal(detail.audit.length,4);
    const row=(await sandbox.database.query('SELECT (SELECT count(*) FROM content_documents) AS documents,(SELECT count(*) FROM content_revisions) AS revisions,(SELECT count(*) FROM content_audit) AS audits')).rows[0];
    assert.equal(Number(row.documents),2);assert.equal(Number(row.revisions),6);assert.equal(Number(row.audits),6);
  });
}finally{
  const cleanup=await sandbox.stop();
  await writeFile(join(directory,'results.json'),JSON.stringify({fixture:development?'ISOLATED_DEVELOPMENT_POSTGRES_TLS':'PRODUCTION_BUILD_POSTGRES_TLS',results,counts:{pass:results.filter(value=>value.status==='PASS').length,fail:results.filter(value=>value.status==='FAIL').length},cleanup},null,2)+String.fromCharCode(10));
  if(results.some(value=>value.status==='FAIL'))process.exitCode=1;
}
