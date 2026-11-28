import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test,{type TestContext} from 'node:test';
import {ContentError,validateContent,type ContentInput} from '../../lib/content/types.ts';
import {readAdminContent,mutateContent} from '../../lib/content/api.ts';
import {createPostgresContentStore} from '../../lib/storage/postgres-content.ts';
import {createPostgresStaffStore} from '../../lib/storage/postgres-operational.ts';
import {createPostgresPool,migratePostgres,postgresIdentifier} from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
const input: ContentInput = {slug:'synthetic-guide',kind:'page',title:'Synthetic content guide',summary:'Synthetic QA only',body:'Synthetic plain text for testing only.',status:'draft',target:'support',linkLabel:'Open support',position:0};
const code = (expected: number) => (error: unknown) => error instanceof ContentError && error.status === expected;
async function fixture(t: TestContext) {
  const url = new URL(target!);
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
  assert.ok(url.pathname.includes('test') || url.pathname.includes('fixture'));
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({DATABASE_URL:target!,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'8'});
  t.after(async()=>{try{await pool.query('DROP SCHEMA IF EXISTS '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();}});
  await migratePostgres(pool,{schema});
  return {pool,store:createPostgresContentStore(pool),staff:createPostgresStaffStore(pool)};
}
test('CMS validation rejects external links, dangerous controls and invalid publication metadata',()=>{
  assert.deepEqual(validateContent(input),input);
  for(const value of [null,{...input,slug:'../escape'},{...input,target:'https://untrusted.example'},{...input,title:'bad'},{...input,body:'x'.repeat(50001)},{...input,title:'bad'+String.fromCharCode(0)+'title'},{...input,position:-1},{...input,linkLabel:''},{...input,slug:'homepage-hero',kind:'page'}]) assert.throws(()=>validateContent(value),ContentError);
});
test('PostgreSQL CMS publication, history, permissions and concurrency', {skip:!target?'Set TEST_POSTGRES_URL for isolated PostgreSQL tests.':false,timeout:120000},async t=>{
  await t.test('draft is private, public reads expose published body without admin audit',async t=>{
    const {store} = await fixture(t); const created = await store.saveDocument(input,'bootstrap');
    assert.equal(created.document.version,1);assert.equal(created.audit.length,1);
    assert.equal(await store.getPublished(input.slug),null);assert.equal((await store.listPublished()).total,0);
    const published = await store.saveDocument({...input,status:'published'},'bootstrap',created.document.id,1);
    assert.equal(published.document.version,2);assert.ok(published.document.publishedAt);
    const visible=await store.getPublished(input.slug);assert.equal(visible?.body,input.body);assert.equal(Object.hasOwn(visible!,'audit'),false);
    assert.equal((await store.listPublished('page')).total,1);assert.equal((await store.listPublished('faq')).total,0);
    await assert.rejects(store.saveDocument({...input,status:'published',slug:'renamed-guide'},'bootstrap',created.document.id,2),code(400));
  });
  await t.test('search/sort/pagination are bounded and SQL injection remains literal text',async t=>{
    const {store} = await fixture(t);
    for(let index=0;index<3;index++)await store.saveDocument({...input,slug:'synthetic-'+index,position:index,status:'published'},'bootstrap');
    const data=await readAdminContent(store,new URLSearchParams({page:'2',pageSize:'2'}));assert.equal(data.items.length,1);assert.equal(data.page,2);assert.equal(data.total,3);
    assert.equal((await store.listPublished('page',999,2)).page,2);assert.equal((await store.listDocuments({search:"' OR 1=1 --"})).total,0);
    await assert.rejects(store.listDocuments({status:'wrong' as 'draft'}),code(400));
    assert.throws(()=>readAdminContent(store,new URLSearchParams({page:'-1'})),ContentError);
    assert.equal((await store.listDocuments({},1,10000)).pageSize,50);
  });
  await t.test('concurrent same-version edits have exactly one winner and immutable history',async t=>{
    const {store,pool}=await fixture(t);const original=await store.saveDocument(input,'bootstrap');
    const results=await Promise.allSettled(['First title','Second title'].map(title=>store.saveDocument({...input,title},'bootstrap',original.document.id,1)));
    assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    const failed=results.find(result=>result.status==='rejected');assert.ok(failed?.status==='rejected'&&code(409)(failed.reason));
    const result=await store.getDocument(original.document.id);assert.equal(result.document.version,2);assert.equal(result.audit.length,2);
    assert.equal(Number((await pool.query('SELECT count(*) AS count FROM content_revisions')).rows[0].count),2);
    const stored=(await pool.query('SELECT snapshot FROM content_revisions WHERE document_id=$1 AND version=1',[original.document.id])).rows[0].snapshot;
    assert.equal(stored.body,input.body);assert.equal(stored.title,input.title);
    await assert.rejects(pool.query('UPDATE content_revisions SET actor=$1 WHERE document_id=$2',['tamper',original.document.id]),/immutable/);
    await assert.rejects(pool.query('DELETE FROM content_audit WHERE document_id=$1',[original.document.id]),/immutable/);
    await assert.rejects(pool.query('DELETE FROM content_documents WHERE id=$1',[original.document.id]));
  });
  await t.test('bulk archive is atomic and withdraws published content without deleting records',async t=>{
    const {store}=await fixture(t);const a=(await store.saveDocument({...input,status:'published'},'bootstrap')).document;
    const b=(await store.saveDocument({...input,slug:'synthetic-second',status:'published'},'bootstrap')).document;
    await assert.rejects(store.archiveDocuments([{id:a.id,expectedVersion:1},{id:b.id,expectedVersion:2}],'bootstrap'),code(409));
    assert.equal((await store.listPublished()).total,2);assert.equal((await store.getDocument(a.id)).document.version,1);
    await store.archiveDocuments([{id:a.id,expectedVersion:1},{id:b.id,expectedVersion:1}],'bootstrap');
    assert.equal((await store.listPublished()).total,0);assert.equal((await store.listDocuments({status:'archived'})).total,2);
    await assert.rejects(store.saveDocument({...input,status:'published'},'bootstrap',a.id,2),code(400));
    const draft=await store.saveDocument(input,'bootstrap',a.id,2);assert.equal(draft.document.status,'draft');
    await assert.rejects(store.archiveDocuments([{id:a.id,expectedVersion:3},{id:a.id,expectedVersion:3}],'bootstrap'),code(400));
    await assert.rejects(mutateContent(store,{action:'archive',items:[null]},'bootstrap'),code(400));
  });
  await t.test('unique slugs and invalid IDs do not create accidental duplicate documents',async t=>{
    const {store}=await fixture(t);await store.saveDocument(input,'bootstrap');
    await assert.rejects(store.saveDocument(input,'bootstrap'),code(409));
    await assert.rejects(store.saveDocument(input,'bootstrap','',1),code(404));
    assert.equal((await store.listDocuments()).total,1);assert.equal(await store.getPublished("' OR 1=1 --"),null);
  });
  await t.test('mutation rechecks active staff permission under shared configuration lock',async t=>{
    const {store,staff}=await fixture(t);
    let role=await staff.saveRole({name:'Synthetic CMS editor',description:'',permissions:['content.read','content.write']},undefined,'bootstrap');
    const user=await staff.saveStaff({username:'synthetic.cms',name:'Synthetic editor',email:'cms@example.test',roleId:role.id,status:'active',password:'Synthetic-Staff!123'},undefined,'bootstrap');
    const result=await store.saveDocument(input,user.id);assert.equal(result.audit[0].actor,user.id);
    role=await staff.saveRole({name:role.name,description:'',permissions:['content.read'],expectedVersion:role.version},role.id,'bootstrap');
    await assert.rejects(store.saveDocument({...input,title:'Forbidden edit'},user.id,result.document.id,1),code(403));
    await assert.rejects(store.archiveDocuments([{id:result.document.id,expectedVersion:1}],user.id),code(403));
    assert.equal((await store.getDocument(result.document.id)).document.version,1);
  });
  await t.test('raw markup remains plaintext data and archived content stays unavailable',async t=>{
    const {store}=await fixture(t);const body='<img src=x onerror=alert(1)> Synthetic text';
    const result=await store.saveDocument({...input,status:'published',body},'bootstrap');assert.equal((await store.getPublished(input.slug))?.body,body);
    await store.archiveDocuments([{id:result.document.id,expectedVersion:1}],'bootstrap');assert.equal(await store.getPublished(input.slug),null);
  });
});
