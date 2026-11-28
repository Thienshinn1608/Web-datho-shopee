import test from 'node:test';
import assert from 'node:assert/strict';
import {containsSensitiveTranslationText,splitTranslationText,translateProductSegment,translationOptions,TranslationProviderError} from '../../lib/commerce/translation-provider.ts';
import {productText,productTextFields,resolveCatalogLocale} from '../../lib/commerce/translations.ts';

const fakeFetch=(handler:(url:string|URL|Request,init?:RequestInit)=>Response|Promise<Response>)=>handler as typeof fetch;
const rejection=(code:string)=>(error:unknown)=>error instanceof TranslationProviderError&&error.code===code&&error.message==='Translation provider unavailable.';

test('MyMemory needs no key, supports only vi/en, and can be explicitly disabled',async()=>{
  assert.equal(translationOptions({}).configured,true);
  assert.equal(translationOptions({TRANSLATION_ENABLED:'false'}).configured,false);
  assert.deepEqual(translationOptions({}).targets,['en']);
  assert.equal(translationOptions({MYMEMORY_DAILY_CHARACTER_LIMIT:'9000'}).dailyLimit,4500);
  assert.equal(resolveCatalogLocale('en'),'en');assert.equal(resolveCatalogLocale('ja'),'vi');
  assert.deepEqual(productTextFields.map(field=>field.key),['name','description']);
  assert.deepEqual(productText({name:'Tên',description:'Mô tả'}),{name:'Tên',description:'Mô tả'});
  let calls=0;
  await assert.rejects(translateProductSegment('Sản phẩm',{environment:{TRANSLATION_ENABLED:'false'},fetch:fakeFetch(()=>{calls++;throw new Error('Unexpected');})}),rejection('not_configured'));
  assert.equal(calls,0);
});

test('chunking uses UTF-8 bytes and losslessly preserves paragraphs and whitespace',()=>{
  for(const text of ['','  Nội dung\r\n\r\nĐoạn hai\n  Cuối \t','Sản phẩm tiếng Việt. '.repeat(90),'😀'.repeat(300),'a'.repeat(1400),' \n\t ']){
    const chunks=splitTranslationText(text);
    assert.equal(chunks.map(chunk=>chunk.text).join(''),text);
    for(const chunk of chunks.filter(chunk=>chunk.translate)){
      assert.ok(Buffer.byteLength(chunk.text,'utf8')<=480);
      assert.ok(chunk.text.trim());assert.equal(chunk.text.includes('\n'),false);
      assert.equal(chunk.text.includes('\r'),false);assert.equal(chunk.text.includes('\uFFFD'),false);
    }
  }
  assert.throws(()=>splitTranslationText('text',501),rejection('invalid_configuration'));
});

test('provider sends one public text segment to the fixed backend endpoint with timeout',async()=>{
  const source='Mô tả sản phẩm';let calls=0;
  const translated=await translateProductSegment(source,{environment:{},fetch:fakeFetch((url,init)=>{
    calls++;const target=new URL(String(url));
    assert.equal(target.origin,'https://api.mymemory.translated.net');assert.equal(target.pathname,'/get');
    assert.deepEqual([...target.searchParams.keys()].sort(),['langpair','q']);
    assert.equal(target.searchParams.get('q'),source);assert.equal(target.searchParams.get('langpair'),'vi|en');
    assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(init?.cache,'no-store');
    assert.ok(init?.signal instanceof AbortSignal);assert.equal(init?.body,undefined);
    return Response.json({responseStatus:200,quotaFinished:false,responseData:{translatedText:'Product &amp; service'}});
  })});
  assert.equal(calls,1);assert.equal(translated,'Product & service');
});

test('oversized or sensitive input is never sent to MyMemory',async()=>{
  let calls=0;const fetch=fakeFetch(()=>{calls++;throw new Error('Unexpected');});
  for(const input of ['email: synthetic@example.test','password: synthetic-password','OTP: 123456','tên đăng nhập: fixture','Liên hệ +84 912 345 678']){
    assert.equal(containsSensitiveTranslationText(input),true);
    await assert.rejects(translateProductSegment(input,{fetch}),rejection('sensitive_content'));
  }
  await assert.rejects(translateProductSegment('ắ'.repeat(170),{fetch}),rejection('segment_too_long'));
  assert.equal(containsSensitiveTranslationText('Gói 30/90/180/365 ngày, giá 20.000đ'),false);
  assert.equal(calls,0);
});

test('provider rejects quota, throttling, invalid JSON and empty results without exposing response details',async()=>{
  const cases:[Response,string][]=[
    [Response.json({responseStatus:403,quotaFinished:true,responseData:{translatedText:'private response'}}),'quota_exceeded'],
    [new Response('private response',{status:429}),'rate_limited'],
    [new Response('private response',{status:503}),'provider_unavailable'],
    [new Response('private response',{status:401}),'provider_unavailable'],
    [new Response('not json'),'invalid_response'],
    [Response.json({responseStatus:200,responseData:{translatedText:''}}),'invalid_response'],
    [Response.json({responseStatus:200,responseData:{translatedText:'MYMEMORY WARNING: quota'}}),'invalid_response'],
    [Response.json({responseStatus:500}),'provider_rejected'],
  ];
  for(const [response,code] of cases)await assert.rejects(translateProductSegment('Sản phẩm',{fetch:fakeFetch(()=>response)}),rejection(code));
  await assert.rejects(translateProductSegment('Sản phẩm',{fetch:fakeFetch(()=>{throw new DOMException('private details','TimeoutError');})}),rejection('provider_unavailable'));
});
