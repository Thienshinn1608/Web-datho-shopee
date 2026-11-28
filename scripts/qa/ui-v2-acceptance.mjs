import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {startSandbox,project,adminPassword,testPassword} from './sandbox.mjs';
import {privacyNoticeVersion} from '../../lib/privacy/privacy.ts';
import {commerceTermsVersion} from '../../lib/commerce/policies.ts';
// Only our synthetic loopback fixture is used. No remote target or real payment.
const preview=process.argv.includes('--preview');const development=process.argv.includes('--dev');
const control=process.env.QA_PREVIEW_CONTROL_URL;
if(preview){assert.match(control??'',/^http:\/\/127\.0\.0\.1:\d{4,5}$/);}
const sandbox=preview?{baseUrl:'http://127.0.0.1:3000',controlUrl:control}:await startSandbox({development,port:3128,rateLimitEnabled:true});
const directory=join(project,'docs/qa/thienstore-ui/master-v2-20261119',(preview?'http-source-preview':development?'http-source-isolated':'http-production')+'-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(directory,{recursive:true});
const results=[];const actor=()=>({cookies:new Map()});const admin=actor(),customer=actor(),reader=actor(),anonymous=actor();let product,userId,category;const products=[];
const snapshot=()=>({cookies:new Map(customer.cookies)});
async function request(path,{user=admin,method='GET',data,form,headers:extra,origin=method!=='GET'}={}){
 assert.ok(path.startsWith('/')&&!path.startsWith('//'));const headers=new Headers(extra);if(origin)headers.set('Origin',origin===true?sandbox.baseUrl:origin);
 if(user.cookies.size)headers.set('Cookie',[...user.cookies].map(([k,v])=>k+'='+v).join('; '));if(data!==undefined)headers.set('Content-Type','application/json');
 const response=await fetch(sandbox.baseUrl+path,{method,headers,body:form??(data===undefined?undefined:JSON.stringify(data)),redirect:'manual',signal:AbortSignal.timeout(60000)});
 for(const c of response.headers.getSetCookie()){const raw=c.split(';')[0];const at=raw.indexOf('=');if(raw.slice(at+1))user.cookies.set(raw.slice(0,at),raw.slice(at+1));else user.cookies.delete(raw.slice(0,at));}
 const bytes=new Uint8Array(await response.arrayBuffer());let body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{body=null;}
 return {status:response.status,headers:response.headers,body,bytes};
}
function status(r,expected=200){assert.equal(r.status,expected,JSON.stringify(r.body)?.slice(0,500));return r.body;}
async function check(name,run){const at=Date.now();try{await run();results.push({name,status:'PASS',durationMs:Date.now()-at});console.log('PASS '+name);}catch(e){results.push({name,status:'FAIL',error:String(e.message).slice(0,1200)});console.error('FAIL '+name+': '+e.message);throw e;}finally{await writeFile(join(directory,'results.json'),JSON.stringify({baseUrl:sandbox.baseUrl,mode:preview||development?'SOURCE_DEVELOPMENT':'PRODUCTION_LOCAL_POSTGRESQL_TLS',realPayments:false,results},null,2)+'\n');}}
const productInput={name:'Gói học tập QA',slug:'qa-study-1',description:'Dữ liệu tổng hợp chỉ trong PostgreSQL QA biệt lập.',kind:'subscription',fulfillment:'manual',price:30000,durationDays:30,warrantyDays:7,active:true,variantGroup:'qa-study',variantLabel:'1 tháng'};
const image=await sharp({create:{width:640,height:400,channels:3,background:'#d76626'}}).png().toBuffer();
function upload(bytes=image,mime='image/png',role='gallery'){const form=new FormData();form.set('file',new Blob([bytes],{type:mime}),'qa-image.png');form.set('role',role);form.set('alt','Ảnh tổng hợp QA');return form;}
try{
 await check('anonymous access fails and root authenticates',async()=>{
  status(await request('/api/admin/categories',{user:anonymous}),401);status(await request('/api/user/profile',{user:anonymous}),401);
  status(await request('/api/admin/login',{method:'POST',data:{username:'sandbox-admin',password:adminPassword}}));
 });
 await check('real OTP registers a customer through the loopback mailbox',async()=>{
  const details={name:'Khách hàng QA',email:'layout-user@example.test',password:testPassword,passwordConfirmation:testPassword,privacyConsentVersion:privacyNoticeVersion};
  status(await request('/api/user/register',{method:'POST',user:customer,data:details}));
  const code=preview?(await(await fetch(sandbox.controlUrl+'/mailbox?email='+encodeURIComponent(details.email))).json()).code:sandbox.smtp.latestCode(details.email);assert.match(code??'',/^\d{6}$/);
  status(await request('/api/user/verify',{method:'POST',user:customer,data:{...details,code}}),201);const response=await request('/api/user/profile',{user:customer});userId=status(response).profile.id;
  assert.ok(!JSON.stringify(response.body).includes('passwordHash'));
 });
 await check('profile persists validated name and cannot replace verified identifiers',async()=>{
  const updated=status(await request('/api/user/profile',{user:customer,method:'PATCH',data:{name:'Khách hàng kiểm thử',email:'forged@example.test',phone:'0909999999'}})).profile;
  assert.equal(updated.name,'Khách hàng kiểm thử');assert.equal(updated.email,'layout-user@example.test');assert.notEqual(updated.phone,'0909999999');
  status(await request('/api/user/profile',{user:customer,method:'PATCH',origin:'https://wrong.example',data:{name:'Forbidden change'}}),403);
 });
 await check('password verifies current and confirmation, reissues current session and revokes old cookies',async()=>{
  const previous=snapshot();const changed='Changed-password-456!';
  status(await request('/api/user/password',{user:customer,method:'POST',data:{currentPassword:'wrong',password:changed,passwordConfirmation:changed}}),400);
  status(await request('/api/user/password',{user:customer,method:'POST',data:{currentPassword:testPassword,password:changed,passwordConfirmation:'different'}}),400);
  const response=await request('/api/user/password',{user:customer,method:'POST',data:{currentPassword:testPassword,password:changed,passwordConfirmation:changed}});status(response);assert.match(response.headers.get('set-cookie')??'',/HttpOnly/i);assert.match(response.headers.get('set-cookie')??'',/SameSite=Strict/i);
  status(await request('/api/user/profile',{user:previous}),401);status(await request('/api/user/profile',{user:customer}));
  // Restore this synthetic user's known password so browser acceptance remains repeatable.
  status(await request('/api/user/password',{user:customer,method:'POST',data:{currentPassword:changed,password:testPassword,passwordConfirmation:testPassword}}));
 });
 await check('admin customer lock revokes sessions and unlock requires a fresh login',async()=>{
  const previous=snapshot();status(await request('/api/admin/customers/'+userId,{method:'PATCH',data:{status:'locked'}}));status(await request('/api/user/profile',{user:customer}),401);
  status(await request('/api/admin/customers/'+userId,{method:'PATCH',data:{status:'active'}}));status(await request('/api/user/profile',{user:previous}),401);
  status(await request('/api/user/login',{user:customer,method:'POST',data:{identifier:'layout-user@example.test',password:testPassword}}));status(await request('/api/user/profile',{user:customer}));
 });
 await check('category CRUD and separate 1/3/6/12 month variants persist real product IDs',async()=>{
  category=status(await request('/api/admin/categories',{method:'POST',data:{name:'Học tập QA',slug:'qa-learning',description:'Danh mục chỉ trong fixture',active:true,sortOrder:1}})).category;
  for(const[months,days,price]of[[1,30,30000],[3,90,80000],[6,180,150000],[12,365,280000]])products.push(status(await request('/api/admin/products',{method:'POST',data:{...productInput,slug:'qa-study-'+months,price,durationDays:days,variantLabel:months+' tháng',categoryId:category.id}})).product);
  [product]=products;assert.equal(new Set(products.map(p=>p.id)).size,4);assert.equal(products[3].price,280000);
  for(const selected of products)status(await request('/api/admin/products/'+selected.id+'/inventory',{method:'POST',data:{payloads:Array.from({length:4},(_,index)=>'SYNTHETIC-V2-'+selected.id+'-'+index)}}));
  const visible=status(await request('/api/products',{user:anonymous})).products;assert.equal(visible.filter(p=>p.variantGroup==='qa-study').length,4);
  assert.equal(visible.find(p=>p.id===product.id).categoryName,category.name);
 });
 let first,second,third;
 await check('real image upload assigns main, separate cover and ordered gallery',async()=>{
  let current=status(await request('/api/admin/products/'+product.id+'/media',{method:'POST',form:upload(image,'image/png','main')})).product;first=current.media.mainImage.id;
  current=status(await request('/api/admin/products/'+product.id+'/media',{method:'POST',form:upload(image,'image/png','cover')})).product;second=current.media.coverImage.id;
  current=status(await request('/api/admin/products/'+product.id+'/media',{method:'POST',form:upload()})).product;third=current.media.gallery.find(i=>i.id!==first&&i.id!==second).id;
  current=status(await request('/api/admin/products/'+product.id+'/media',{method:'PATCH',data:{mainImageId:first,coverImageId:second,galleryIds:[third,first,second],altById:{[third]:'Mặt sau QA'}}})).product;
  assert.deepEqual(current.media.gallery.map(x=>x.id),[third,first,second]);assert.notEqual(current.media.mainImage.id,current.media.coverImage.id);
  const response=await request(current.media.mainImage.url,{user:anonymous});status(response);assert.match(response.headers.get('content-type'),/image\/webp/);assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.ok(response.bytes.length>0);
 });
 await check('image ingestion rejects malformed data, MIME spoofing, oversize, partial reorder and CSRF',async()=>{
  const path='/api/admin/products/'+product.id+'/media';
  status(await request(path,{method:'POST',form:upload(Buffer.from('<svg/>'),'image/svg+xml')}),400);
  status(await request(path,{method:'POST',form:upload(Buffer.from('bad image'))}),400);
  status(await request(path,{method:'POST',form:upload(image,'image/jpeg')}),400);
  status(await request(path,{method:'POST',form:upload(new Uint8Array(5*1024*1024+1))}),413);
  status(await request(path,{method:'POST',origin:'https://wrong.example',form:upload()}),403);
  status(await request(path,{method:'PATCH',data:{galleryIds:[first]}}),400);
 });
 await check('read-only staff cannot upload, edit categories or lock customers',async()=>{
  const role=status(await request('/api/admin/staff',{method:'POST',data:{action:'saveRole',name:'QA catalog reader',description:'',permissions:['commerce.read','customers.read']}})).role;
  status(await request('/api/admin/staff',{method:'POST',data:{action:'saveStaff',username:'qa.v2.reader',name:'QA Reader',email:'reader@example.test',roleId:role.id,status:'active',password:'Reader-password-123!'}}));
  status(await request('/api/admin/login',{user:reader,method:'POST',data:{username:'qa.v2.reader',password:'Reader-password-123!'}}));
  status(await request('/api/admin/categories',{user:reader}));status(await request('/api/admin/categories',{user:reader,method:'POST',data:{name:'Forbidden'}}),403);
  status(await request('/api/admin/products/'+product.id+'/media',{user:reader,method:'POST',form:upload()}),403);
  status(await request('/api/admin/customers/'+userId,{user:reader,method:'PATCH',data:{status:'locked'}}),403);
  const journal=status(await request('/api/admin/payments',{user:reader}));assert.ok(journal.items.every(row=>row.source==='commerce'));
  // The versioned database permission allowlist must admit the newly exposed
  // action; changing the role must revoke its previous version-bound session.
  status(await request('/api/admin/staff',{method:'POST',data:{action:'saveRole',id:role.id,expectedVersion:role.version,name:role.name,description:role.description,permissions:['commerce.read','customers.read','customers.write']}}));
  status(await request('/api/admin/customers/'+userId,{user:reader,method:'PATCH',data:{name:'Khách hàng kiểm thử'}}),401);
  status(await request('/api/admin/login',{user:reader,method:'POST',data:{username:'qa.v2.reader',password:'Reader-password-123!'}}));
  status(await request('/api/admin/customers/'+userId,{user:reader,method:'PATCH',data:{name:'Khách hàng kiểm thử'}}));
 });
 await check('media visibility follows product state and removed media is no longer served',async()=>{
  status(await request('/api/admin/products',{method:'POST',data:{...productInput,id:product.id,active:false}}));status(await request('/api/media/products/'+first,{user:anonymous}),404);status(await request('/api/media/products/'+first));
  status(await request('/api/admin/products',{method:'POST',data:{...productInput,id:product.id,active:true}}));
  const current=status(await request('/api/admin/products/'+product.id+'/media/'+third,{method:'DELETE'})).product;assert.equal(current.media.gallery.length,2);status(await request('/api/media/products/'+third,{user:anonymous}),404);
 });
 await check('checkout uses the selected variant server price and exposes real pending payment journal',async()=>{
  status(await request('/api/cart',{user:customer,method:'PUT',data:{productId:products[1].id,quantity:1,price:1}}));
  const order=status(await request('/api/checkout',{user:customer,method:'POST',data:{privacyConsentVersion:privacyNoticeVersion,termsVersion:commerceTermsVersion},headers:{'Idempotency-Key':randomUUID()}})).order;
  assert.equal(order.totalAmount,80000);const journal=status(await request('/api/admin/payments?kind=pending'));assert.ok(journal.items.some(row=>row.orderId===order.id&&row.amount===80000));
 });
 if(preview)await writeFile(join(project,'.qa-private/ui-v2-browser.json'),JSON.stringify({baseUrl:sandbox.baseUrl,controlUrl:sandbox.controlUrl,userId,productIds:products.map(p=>p.id),categoryId:category.id},null,2)+'\n');
}finally{if(!preview)await sandbox.stop();console.log(JSON.stringify({pass:results.filter(x=>x.status==='PASS').length,fail:results.filter(x=>x.status==='FAIL').length,directory}));}
