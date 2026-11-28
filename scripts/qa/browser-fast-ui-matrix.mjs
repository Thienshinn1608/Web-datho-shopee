// Run only with the disposable loopback fixture and authenticated synthetic actors.
async (page) => {
 const base='http://127.0.0.1:3000';
 const directory='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 const targetTheme='dark';
 const targetLocale='vi';
 await page.goto(base+'/',{waitUntil:'networkidle'});
 if(await page.locator('html').getAttribute('data-theme')!==targetTheme)await page.locator('header .theme-toggle').click();
 await page.locator('header .language-switcher select').selectOption(targetLocale);
 const productResponse=await page.request.get(base+'/api/products');
 const products=(await productResponse.json()).products||[];
 const first=products[0];
 if(!first)throw new Error('Synthetic catalog fixture is required');
 const detail='/san-pham/'+first.id;
 const routes=[
  ['home','/'],['catalog','/san-pham'],['detail',detail],['cart','/gio-hang'],['shopee','/dat-ho'],
  ['orders','/don-hang'],['orders-acc','/don-hang?type=acc'],['orders-shopee','/don-hang?type=shopee'],['tracking','/don-hang?type=tracking'],['warranty','/don-hang?type=warranty'],
  ['customer-dashboard','/khach-hang'],['account','/thong-tin-tai-khoan'],['support','/ho-tro'],['notifications','/thong-bao'],['referral','/gioi-thieu'],['terms','/thue-bao'],
  ['policy','/chinh-sach'],['privacy','/quyen-rieng-tu'],['content','/noi-dung'],['legacy-account','/tai-khoan-moi'],
  ['admin-dashboard','/admin'],['admin-reports','/admin/reports'],['admin-requests','/admin/requests'],['admin-shopee','/admin/shopee-orders'],['admin-products','/admin/products'],['admin-categories','/admin/products?tab=categories'],
  ['admin-inventory','/admin/inventory'],['admin-orders','/admin/orders'],['admin-terms','/admin/subscriptions'],['admin-payments','/admin/payments'],
  ['admin-customers','/admin/customers'],['admin-warranty','/admin/warranties'],['admin-support','/admin/support'],['admin-referral','/admin/referrals'],
  ['admin-shipping','/admin/shipping'],['admin-promotions','/admin/promotions'],['admin-content','/admin/content'],['admin-notifications','/admin/notifications'],
  ['admin-staff','/admin/staff'],['admin-audit','/admin/audit'],['admin-backups','/admin/backups'],['admin-settings','/admin/settings'],['admin-privacy','/admin/privacy'],['admin-compatibility','/admin/commerce']
 ];
 const ownOrders=(await(await page.request.get(base+'/api/orders')).json()).orders||[];
 if(ownOrders[0])routes.push(['order-detail','/don-hang/'+ownOrders[0].id]);
 const content=(await(await page.request.get(base+'/api/content')).json()).items||[];
 if(content[0])routes.push(['content-detail','/noi-dung/'+content[0].slug]);
 const representative=new Set(['home','catalog','detail','cart','shopee','orders','account','support','notifications','referral','admin-dashboard','admin-products','admin-orders','admin-staff','admin-customers','admin-settings']);
 const results=[];page.__thienstoreQaResults=results;page.__thienstoreQaComplete=false;
 for(const [width,height] of [[1440,900],[1920,1080],[768,1024],[390,844]]){
  await page.setViewportSize({width,height});
  for(const [name,path] of routes){
   if(width!==1440&&!representative.has(name))continue;
   const errors=[],consoleErrors=[];const handler=error=>errors.push(String(error.message).slice(0,300));const consoleHandler=message=>{if(message.type()==='error')consoleErrors.push(message.text().slice(0,500));};page.on('pageerror',handler);page.on('console',consoleHandler);
   const start=Date.now();
   try{
    const response=await page.goto(base+path,{waitUntil:'networkidle',timeout:60000});
    await page.locator('h1').first().waitFor({timeout:20000});
    const inspection=await page.evaluate(()=>({
     clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,
     headings:[...document.querySelectorAll('h1')].map(e=>e.textContent),
     headers:document.querySelectorAll('header').length,globalHeaders:document.querySelectorAll('header[class*="SiteHeader_header"],header[class*="admin-frame_topbar"]').length,footers:document.querySelectorAll('footer').length,
     mainLandmarks:document.querySelectorAll('main').length,theme:document.documentElement.dataset.theme,locale:document.documentElement.lang,
     brokenImages:[...document.images].filter(i=>i.complete&&i.naturalWidth===0).map(i=>i.getAttribute('src')),
     alerts:[...document.querySelectorAll('[role=alert]')].filter(e=>e.textContent.trim()).map(e=>e.textContent.trim().slice(0,200))
    }));
    await page.screenshot({path:directory+'/'+name+(targetLocale==='en'?'-en':'')+(targetTheme==='light'?'-light':'')+'-'+width+'.png',fullPage:true});
    const issues=[];
    if(response.status()!==200)issues.push('HTTP '+response.status());
    if(new URL(page.url()).pathname!==(name==='admin-compatibility'?'/admin/products':new URL(base+path).pathname))issues.push('Unexpected redirect '+page.url());
    if(inspection.scrollWidth>inspection.clientWidth+1)issues.push('Document horizontal overflow');
    if(inspection.globalHeaders!==1)issues.push('Global header count '+inspection.globalHeaders);
    if(inspection.mainLandmarks!==1)issues.push('Main landmark count '+inspection.mainLandmarks);
    if(inspection.theme!==targetTheme)issues.push('Unexpected theme '+inspection.theme);
    if(inspection.locale!==targetLocale)issues.push('Unexpected locale '+inspection.locale);
    if(inspection.brokenImages.length)issues.push('Broken image');
    if(errors.length)issues.push('JavaScript exception');
    if(consoleErrors.length)issues.push('Browser console error');
    results.push({name,path,width,height,status:issues.length?'FAIL':'PASS',issues,...inspection,errors,consoleErrors,durationMs:Date.now()-start});
   }catch(error){results.push({name,path,width,height,status:'FAIL',issues:[String(error.message).slice(0,700)],errors,consoleErrors});}
   finally{page.off('pageerror',handler);page.off('console',consoleHandler);}
  }
 }
 page.__thienstoreQaComplete=true;
 return {mode:'DEVELOPMENT_SOURCE_POSTGRESQL_SYNTHETIC',checkedAt:new Date().toISOString(),baseUrl:base,realPayments:false,results};
}
