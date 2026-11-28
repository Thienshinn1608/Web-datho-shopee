// Authenticated synthetic preview only. No real payment or external mail call.
async (page) => {
 const base='http://127.0.0.1:3000',dir='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 const results=[];page.__fastUiInteractions=results;page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(60000);
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const goto=async path=>{await page.goto(base+path,{waitUntil:'networkidle'});};
 const check=async(name,run)=>{try{await run();results.push({name,status:'PASS'});}catch(e){results.push({name,status:'FAIL',error:String(e.message).slice(0,900)});}};
 const rail=()=>page.locator('aside[class*=CustomerSidebar_desktop]');
 await page.setViewportSize({width:1440,height:900});await goto('/san-pham');
 await page.locator('header .language-switcher select').selectOption('vi');
 if(await page.locator('html').getAttribute('data-theme')!=='dark')await page.locator('header .theme-toggle').click();
 await check('User collapse and route/F5/Back/Forward persistence',async()=>{
  if(await rail().getByRole('button',{name:'Mở rộng menu',exact:true}).count())await rail().getByRole('button',{name:'Mở rộng menu',exact:true}).click();
  const wide=(await rail().boundingBox()).width;
  await rail().getByRole('button',{name:'Thu gọn menu',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('aside[class*=CustomerSidebar_desktop]').getBoundingClientRect().width<90);
  assert((await rail().boundingBox()).width<wide-100,'Sidebar did not collapse');
  await rail().getByRole('link',{name:'Đặt hộ Shopee',exact:true}).click();await page.waitForURL('**/dat-ho');await page.reload({waitUntil:'networkidle'});
  assert((await rail().boundingBox()).width<90,'Collapse state lost on F5');
  await page.goBack({waitUntil:'networkidle'});assert(new URL(page.url()).pathname==='/san-pham','Back route mismatch');
  await page.goForward({waitUntil:'networkidle'});assert(new URL(page.url()).pathname==='/dat-ho','Forward route mismatch');
  await page.screenshot({path:dir+'/user-collapsed-1440.png'});await rail().getByRole('button',{name:'Mở rộng menu',exact:true}).click();
 });
 await check('Official menu, dynamic categories, avatar/password and bell',async()=>{
  await goto('/san-pham');const links=await rail().locator('nav a').allTextContents();
  assert(!links.some(x=>/Bảo mật|Thông tin tài khoản|Thuê bao|Sản phẩm số/.test(x)),'Obsolete User menu');
  assert(await rail().locator('a[href*=category]').count()>0,'Real category link absent');
  await page.locator('header summary').click();await page.locator('header').getByRole('link',{name:'Đổi mật khẩu',exact:true}).click();
  await page.waitForURL('**/thong-tin-tai-khoan#password');await page.locator('#profile-currentPassword').waitFor();
  await page.locator('header a[href="/thong-bao"]').click();await page.waitForURL('**/thong-bao');await page.getByRole('heading',{name:'Thông báo của bạn',exact:true}).waitFor();
 });
 await check('Password reveal, mismatch validation and rejected-current-password UI',async()=>{
  await goto('/thong-tin-tai-khoan#password');await page.getByRole('button',{name:'Hiện mật khẩu',exact:true}).click();
  assert(await page.locator('#profile-password').getAttribute('type')==='text','Password reveal ineffective');await page.getByRole('button',{name:'Ẩn mật khẩu',exact:true}).click();
  await page.locator('#profile-currentPassword').fill('Synthetic-wrong-current-123!');await page.locator('#profile-password').fill('Synthetic-ui-next-456!');await page.locator('#profile-passwordConfirmation').fill('Synthetic-ui-mismatch-456!');
  await page.locator('#password').getByRole('button',{name:'Đổi mật khẩu',exact:true}).click();await page.getByRole('alert').filter({hasText:'Mật khẩu nhập lại không khớp.'}).waitFor();
  await page.locator('#profile-passwordConfirmation').fill('Synthetic-ui-next-456!');const response=page.waitForResponse(r=>r.url().endsWith('/api/user/password')&&r.request().method()==='POST');
  await page.locator('#password').getByRole('button',{name:'Đổi mật khẩu',exact:true}).click();assert((await response).status()===400,'Wrong current password was not rejected');await page.getByRole('alert').filter({hasText:'Mật khẩu hiện tại không đúng.'}).waitFor();
  for(const id of ['#profile-currentPassword','#profile-password','#profile-passwordConfirmation'])await page.locator(id).fill('');
 });
 await check('Theme and English locale persist between User/Admin and F5',async()=>{
  await goto('/');await page.locator('header .theme-toggle').click();await page.locator('header .language-switcher select').selectOption('en');
  await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.documentElement.dataset.theme==='light');await page.reload({waitUntil:'networkidle'});
  assert(await page.locator('html').getAttribute('lang')==='en','Locale lost after F5');await page.screenshot({path:dir+'/home-en-light-1440.png',fullPage:true});
  await goto('/admin');assert(await page.locator('html').getAttribute('data-theme')==='light','Theme lost on Admin');assert(await page.locator('h1').innerText()==='System overview','Admin heading untranslated');
  await page.screenshot({path:dir+'/admin-en-light-1440.png',fullPage:true});await page.locator('header .language-switcher select').selectOption('vi');await page.locator('header .theme-toggle').click();
 });
 await check('Admin collapse/reload and module search',async()=>{
  await goto('/admin');const side=page.locator('#admin-sidebar');if(await side.getByRole('button',{name:'Mở rộng thanh điều hướng',exact:true}).count())await side.getByRole('button',{name:'Mở rộng thanh điều hướng',exact:true}).click();
  await side.getByRole('button',{name:'Thu gọn thanh điều hướng',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[data-collapsed=true]'));await page.reload({waitUntil:'networkidle'});
  assert(await page.locator('[data-collapsed=true]').count()===1,'Admin collapse lost on F5');await page.screenshot({path:dir+'/admin-collapsed-1440.png'});
  await side.getByRole('button',{name:'Mở rộng thanh điều hướng',exact:true}).click();await page.getByRole('searchbox',{name:'Tìm chức năng quản trị',exact:true}).fill('Sản phẩm');await page.locator('#admin-module-results a[href="/admin/products"]').click();await page.waitForURL('**/admin/products');
 });
 await check('Mobile User drawer focus/Escape and route close',async()=>{
  await page.setViewportSize({width:390,height:844});await goto('/');const trigger=page.getByRole('button',{name:'Mở điều hướng',exact:true});await trigger.click();const dialog=page.locator('#storefront-navigation');await dialog.waitFor({state:'visible'});await page.screenshot({path:dir+'/user-drawer-390.png'});
  await page.keyboard.press('Shift+Tab');assert(await dialog.evaluate(e=>e.contains(document.activeElement)),'Focus escaped User drawer');await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert(await trigger.evaluate(e=>e===document.activeElement),'User trigger focus not restored');
  await trigger.click();await dialog.getByRole('link',{name:'Đặt hộ Shopee',exact:true}).click();await page.waitForURL('**/dat-ho');await dialog.waitFor({state:'hidden'});
 });
 await check('Mobile Admin drawer focus/Escape and route close',async()=>{
  await goto('/admin');const trigger=page.getByRole('button',{name:'Mở điều hướng quản trị',exact:true});await trigger.click();const dialog=page.locator('#admin-sidebar');assert(await dialog.getAttribute('aria-modal')==='true','Admin drawer not modal');await page.screenshot({path:dir+'/admin-drawer-390.png'});
  await page.keyboard.press('Shift+Tab');assert(await dialog.evaluate(e=>e.contains(document.activeElement)),'Focus escaped Admin drawer');await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelector('#admin-sidebar').hasAttribute('inert'));assert(await trigger.evaluate(e=>e===document.activeElement),'Admin trigger focus not restored');
  await trigger.click();await dialog.locator('summary').filter({hasText:'Sản phẩm & Kho ACC'}).click();await dialog.locator('a[href="/admin/products"]').click();await page.waitForURL('**/admin/products');assert(await dialog.getAttribute('inert')!==null,'Admin drawer stayed open');
 });
 await check('320px utility controls stay inside User/Admin header',async()=>{
  await page.setViewportSize({width:320,height:844});for(const route of ['/','/admin']){await goto(route);const bad=await page.locator('header').first().evaluate(e=>[...e.querySelectorAll('button,summary,select,input')].filter(el=>el.getClientRects().length&&!el.closest('details:not([open]) div')).map(el=>({label:el.getAttribute('aria-label')||el.tagName,r:el.getBoundingClientRect()})).filter(x=>x.r.left<0||x.r.right>document.documentElement.clientWidth+1).map(x=>x.label));assert(!bad.length,route+' clipped controls: '+JSON.stringify(bad));await page.screenshot({path:dir+(route==='/admin'?'/admin':'/home')+'-320.png'});}
 });
 await page.setViewportSize({width:1440,height:900});await goto('/');return {checkedAt:new Date().toISOString(),scope:'DISPOSABLE_POSTGRESQL_LOOPBACK_UI',results};
}
