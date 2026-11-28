// Never reads passwords: copies existing synthetic browser sessions into disposable contexts.
async(page)=>{
 const base='http://127.0.0.1:3000',directory='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 const results=[],browser=page.context().browser();const assert=(v,m)=>{if(!v)throw Error(m);};
 const check=async(name,run)=>{try{await run();results.push({name,status:'PASS'});}catch(e){results.push({name,status:'FAIL',error:String(e.message).slice(0,800)});}};
 const anonymous=await browser.newContext({viewport:{width:1440,height:900}}),anon=await anonymous.newPage();
 try{for(const path of ['/dang-nhap','/dang-ky','/quen-mat-khau','/admin/login'])await check('Anonymous auth page '+path,async()=>{
  const response=await anon.goto(base+path,{waitUntil:'networkidle'});await anon.locator('h1').first().waitFor();assert(response.status()===200,'Auth page not200');const form=anon.locator('form').last();assert(await form.count()>0,'Missing real auth form');assert(await anon.locator('main').count()===1,'Invalid main landmark');await anon.screenshot({path:directory+'/auth-'+path.split('/').filter(Boolean).join('-')+'-1440.png',fullPage:true});
 });}finally{await anonymous.close();}
 for(const role of ['user','admin']){const isolated=await browser.newContext({viewport:{width:1440,height:900}});await isolated.addCookies(await page.context().cookies());const p=await isolated.newPage();try{await check('Real '+role+' logout revokes protected session',async()=>{
  await p.goto(base+(role==='admin'?'/admin':'/thong-tin-tai-khoan'),{waitUntil:'networkidle'});await p.locator('header .language-switcher select').selectOption('vi');
  if(role==='user')await p.locator('summary[aria-label="Mở menu tài khoản"]').click();const expected='/api/'+(role==='admin'?'admin':'user')+'/logout';const response=p.waitForResponse(r=>r.url().endsWith(expected)&&r.request().method()==='POST');await p.locator('header').getByRole('button',{name:'Đăng xuất',exact:true}).click();assert((await response).ok(),'Logout failed');await p.waitForURL(role==='admin'?'**/admin/login':base+'/');
  const r=await p.request.get(base+(role==='admin'?'/api/admin/products':'/api/orders'));assert(r.status()===401,'Logged-out session still authorized: '+r.status());await p.goto(base+(role==='admin'?'/admin':'/thong-tin-tai-khoan'),{waitUntil:'networkidle'});assert(new URL(p.url()).pathname===(role==='admin'?'/admin/login':'/dang-nhap'),'Protected route did not redirect');
 });}finally{await isolated.close();}}
 return {checkedAt:new Date().toISOString(),scope:'DISPOSABLE_SYNTHETIC_AUTH',passwordsRead:false,results};
}
