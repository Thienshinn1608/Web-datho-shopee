import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {allocatePostgresSandbox} from '../../scripts/qa/postgres-sandbox.mjs';
import {createPostgresCommerceStore} from '../../lib/storage/postgres-commerce.ts';
import {createPostgresTranslationStore,translationTextHash} from '../../lib/storage/postgres-translations.ts';
import {TranslationProviderError,splitTranslationText} from '../../lib/commerce/translation-provider.ts';

test('automatic name/description translation in isolated PostgreSQL',{timeout:120000},async t=>{
  const sandbox=await allocatePostgresSandbox();const {pool}=sandbox;t.after(()=>sandbox.close());
  const commerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
  const translations=createPostgresTranslationStore(pool);
  const fixture=(overrides={})=>commerce.saveProduct({name:'Tài khoản thử nghiệm',slug:'translation-qa-'+randomUUID(),description:'Mô tả tiếng Việt',variantLabel:'1 tháng',kind:'subscription',fulfillment:'manual',price:35000,durationDays:30,warrantyDays:7,active:true,...overrides});
  const provider=async text=>'English: '+text;
  const field=(state,key)=>state.translations.find(row=>row.field===key);
  const manual=(state,fields)=>({locale:'en',fields:Object.fromEntries(Object.entries(fields).map(([key,text])=>[key,{text,sourceHash:state.source.hashes[key],expectedVersion:field(state,key)?.version??0}]))});
  function heldProvider(){let announce,release;const started=new Promise(resolve=>{announce=resolve;});const gate=new Promise(resolve=>{release=resolve;});return {started,release,translate:async text=>{announce(text);await gate;return provider(text);}};}
  t.beforeEach(async()=>{
    await pool.query('TRUNCATE commerce_product_translation_fields,commerce_translation_segments');
    await pool.query("UPDATE commerce_translation_limits SET usage_day=(clock_timestamp() AT TIME ZONE 'UTC')::date,used_characters=0,next_request_at=clock_timestamp(),blocked_until=NULL");
  });

  await t.test('migration is applied and a source save queues exactly name/description with Vietnamese fallback',async()=>{
    assert.equal((await pool.query('SELECT version FROM schema_migrations WHERE version=22')).rowCount,1);
    const product=await fixture();const state=await translations.list('product',product.id);
    assert.deepEqual(state.translations.map(row=>row.field),['description','name']);
    assert.ok(state.translations.every(row=>row.status==='queued'));assert.equal(state.source.hash.length,64);
    assert.deepEqual(await translations.localizeProducts([product],'en'),[product]);
    assert.deepEqual(await translations.localizeProducts([product],'vi'),[product]);
    assert.deepEqual(await translations.localizeProducts([product],'other'),[product]);
    assert.deepEqual(await translations.processQueue(2,provider),{processed:2,succeeded:2,failed:0,discarded:0});
    const localized=(await translations.localizeProducts([product],'en'))[0];
    assert.deepEqual(localized,{...product,name:await provider(product.name),description:await provider(product.description)});
    assert.deepEqual(await commerce.getProduct(product.id),product);assert.equal((await commerce.getProduct(product.slug)).id,product.id);
  });

  await t.test('only changed source fields are retranslated; unchanged manual description survives',async()=>{
    const product=await fixture();await translations.processQueue(2,provider);
    await translations.saveManual('product',product.id,manual(await translations.list('product',product.id),{description:'Carefully edited English'}));
    const before=await translations.list('product',product.id);
    const updated=await commerce.saveProduct({...product,name:'Tên mới'},product.id);const calls=[];
    await translations.processQueue(2,async text=>{calls.push(text);return provider(text);});
    assert.deepEqual(calls,['Tên mới']);const after=await translations.list('product',product.id);
    assert.deepEqual(field(after,'description'),field(before,'description'));
    assert.equal((await translations.localizeProducts([updated],'en'))[0].description,'Carefully edited English');
  });

  await t.test('price-only updates and unchanged source never requeue or send duplicate requests',async()=>{
    const product=await fixture();await translations.processQueue(2,provider);
    const before=await translations.list('product',product.id);
    await commerce.saveProduct({...product,price:45000},product.id);
    assert.deepEqual((await translations.list('product',product.id)).translations,before.translations);
    let calls=0;assert.equal((await translations.processQueue(2,async text=>{calls++;return provider(text);})).processed,0);assert.equal(calls,0);
  });

  await t.test('manual changes need explicit save; stale versions and invalid extra fields are rejected',async()=>{
    const product=await fixture();const state=await translations.list('product',product.id);const draft=manual(state,{name:'Reviewed account'});
    const outcomes=await Promise.allSettled([translations.saveManual('product',product.id,draft),translations.saveManual('product',product.id,draft)]);
    assert.equal(outcomes.filter(item=>item.status==='fulfilled').length,1);assert.equal(outcomes.find(item=>item.status==='rejected').reason.status,409);
    for(const fields of [{name:''},{name:'a'.repeat(301)},{description:'\u0000'},{policy:'Not allowed'}])await assert.rejects(translations.saveManual('product',product.id,manual(await translations.list('product',product.id),fields)));
    await assert.rejects(translations.list('category',product.id));
  });

  await t.test('retry preserves manual fields and does not reset pending rows on repeated clicks',async()=>{
    const product=await fixture();await translations.processQueue(2,provider);
    await translations.saveManual('product',product.id,manual(await translations.list('product',product.id),{name:'Manual account'}));
    let state=await translations.list('product',product.id);
    await translations.queue('product',product.id,{locale:'en',sourceHash:state.source.hash});
    state=await translations.list('product',product.id);assert.equal(field(state,'name').origin,'manual');assert.equal(field(state,'name').status,'ready');
    await translations.queue('product',product.id,{locale:'en',sourceHash:state.source.hash});
    assert.deepEqual((await translations.list('product',product.id)).translations,state.translations);
    await translations.processQueue(2,provider);assert.equal(field(await translations.list('product',product.id),'name').text,'Manual account');
  });

  await t.test('concurrent workers claim each source field once',async()=>{
    await fixture();let calls=0;
    const results=await Promise.all([translations.processQueue(2,async text=>{calls++;return provider(text);}),translations.processQueue(2,async text=>{calls++;return provider(text);})]);
    assert.equal(calls,2);assert.equal(results.reduce((sum,item)=>sum+item.succeeded,0),2);
  });

  await t.test('pending worker cannot overwrite a manual edit',async()=>{
    const product=await fixture();const held=heldProvider();const work=translations.processQueue(1,held.translate);await held.started;
    await translations.saveManual('product',product.id,manual(await translations.list('product',product.id),{name:'Manual wins'}));
    held.release();assert.equal((await work).discarded,1);assert.equal(field(await translations.list('product',product.id),'name').text,'Manual wins');
  });

  await t.test('source edits during translation discard obsolete output and retain fresh queued work',async()=>{
    const product=await fixture();const held=heldProvider();const work=translations.processQueue(1,held.translate);await held.started;
    const before=await translations.list('product',product.id);
    const updated=await commerce.saveProduct({...product,name:'Tên mới'},product.id);held.release();assert.equal((await work).discarded,1);
    const state=await translations.list('product',product.id);assert.equal(field(state,'name').status,'queued');
    await assert.rejects(translations.saveManual('product',product.id,manual(before,{name:'Old source'})),error=>error.status===409);
    assert.deepEqual(await translations.localizeProducts([updated],'en'),[updated]);
    await translations.processQueue(2,provider);assert.equal((await translations.list('product',product.id)).status,'ready');
  });

  await t.test('provider failure is sanitized and bounded; Vietnamese product save remains successful',async()=>{
    const product=await fixture();let calls=0;
    await translations.processQueue(1,async()=>{calls++;throw new TranslationProviderError('rate_limited',true);});
    assert.equal(calls,2);const state=await translations.list('product',product.id);
    assert.equal(field(state,'name').status,'failed');assert.equal(field(state,'name').errorCode,'rate_limited');
    assert.equal((await commerce.getProduct(product.id)).name,product.name);
    assert.deepEqual(await translations.localizeProducts([product],'en'),[product]);
  });

  await t.test('quota failure records errors without further requests or changes to commercial data',async()=>{
    const product=await fixture();let calls=0;await translations.processQueue(2,async()=>{calls++;throw new TranslationProviderError('quota_exceeded');});
    assert.equal(calls,1);assert.ok((await translations.list('product',product.id)).translations.every(row=>row.status==='failed'&&row.errorCode==='quota_exceeded'));
    assert.deepEqual(await commerce.getProduct(product.id),product);
  });

  await t.test('long paragraphs retain whitespace; saved segments are cached across retries',async()=>{
    const description='Dòng đầu tiên. '.repeat(65)+'\n\n  Đoạn cuối cùng. '.repeat(35);
    const product=await fixture({description});let calls=0;const expected=new Set(splitTranslationText(description).filter(item=>item.translate).map(item=>item.text)).size;
    await translations.processQueue(2,async text=>{assert.ok(Buffer.byteLength(text)<=500);calls++;return text;});
    assert.equal(calls,expected+1);assert.equal((await translations.localizeProducts([product],'en'))[0].description,product.description);
    const state=await translations.list('product',product.id);await translations.queue('product',product.id,{locale:'en',sourceHash:state.source.hash});
    await translations.processQueue(2,async()=>{throw new Error('Cached translations should not call provider');});
    assert.equal((await translations.list('product',product.id)).status,'ready');
  });

  await t.test('sensitive product copy never reaches provider; non-content fields are never sent',async()=>{
    const product=await fixture({description:'username: synthetic-user\npassword: synthetic-password'});const calls=[];
    await translations.processQueue(2,async text=>{calls.push(text);return provider(text);});
    assert.deepEqual(calls,[product.name]);assert.equal(field(await translations.list('product',product.id),'description').errorCode,'sensitive_content');
  });

  await t.test('daily character limit is reserved in PostgreSQL before a request',async()=>{
    const previous=process.env.MYMEMORY_DAILY_CHARACTER_LIMIT;process.env.MYMEMORY_DAILY_CHARACTER_LIMIT='6';
    try{await fixture({name:'tiny',description:'hello'});let calls=0;await translations.processQueue(2,async text=>{calls++;return text;},{enforceLimits:true});
      assert.equal(calls,1);const state=(await pool.query('SELECT used_characters,blocked_until FROM commerce_translation_limits')).rows[0];assert.equal(state.used_characters,4);assert.ok(state.blocked_until);
    }finally{if(previous===undefined)delete process.env.MYMEMORY_DAILY_CHARACTER_LIMIT;else process.env.MYMEMORY_DAILY_CHARACTER_LIMIT=previous;}
  });

  await t.test('provider requests respect the shared minimum interval',async()=>{
    const previous=process.env.MYMEMORY_MIN_INTERVAL_MS;process.env.MYMEMORY_MIN_INTERVAL_MS='1000';
    try{await fixture();const calls=[];await translations.processQueue(2,async text=>{calls.push(Date.now());return text;},{enforceLimits:true});assert.equal(calls.length,2);assert.ok(calls[1]-calls[0]>=950);
    }finally{if(previous===undefined)delete process.env.MYMEMORY_MIN_INTERVAL_MS;else process.env.MYMEMORY_MIN_INTERVAL_MS=previous;}
  });

  await t.test('empty descriptions are ready without HTTP and unrelated rich-content rows are ignored',async()=>{
    const product=await fixture({description:''});await pool.query("INSERT INTO commerce_product_translation_fields(product_id,field,source_hash) VALUES($1,'policy',$2)",[product.id,translationTextHash('Policy')]);
    let calls=0;await translations.processQueue(6,async text=>{calls++;return provider(text);});assert.equal(calls,1);
    assert.equal((await translations.list('product',product.id)).translations.length,2);assert.equal((await pool.query("SELECT status FROM commerce_product_translation_fields WHERE field='policy'")).rows[0].status,'queued');
  });

  await t.test('expired locks recover and database constraints reject orphan or invalid states',async()=>{
    const product=await fixture();await pool.query("UPDATE commerce_product_translation_fields SET status='processing',attempts=3,lock_token=$1,locked_at=clock_timestamp()-interval '4 minutes' WHERE field='description'",[randomUUID()]);
    assert.equal((await translations.processQueue(2,provider)).succeeded,1);assert.equal(field(await translations.list('product',product.id),'description').errorCode,'worker_interrupted');
    await assert.rejects(pool.query("INSERT INTO commerce_product_translation_fields(product_id,field,source_hash) VALUES($1,'name',$2)",[randomUUID(),translationTextHash('x')]),error=>error.code==='23503');
    await assert.rejects(pool.query("UPDATE commerce_product_translation_fields SET status='processing',lock_token=NULL"),error=>error.code==='23514');
  });
});
