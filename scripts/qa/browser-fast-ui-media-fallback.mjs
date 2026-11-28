// Intentional browser-only failures; never deletes or rewrites media on the server.
async (page) => {
 const base='http://127.0.0.1:3000',dir='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 const results=[],failedRequests=[];const assert=(value,message)=>{if(!value)throw Error(message);};
 const goto=path=>page.goto(base+path,{waitUntil:'networkidle',timeout:60000});
 await page.setViewportSize({width:1440,height:900});await goto('/admin/products');await page.locator('header .language-switcher select').selectOption('vi');
 const pattern='**/api/media/products/**';const handler=async route=>{if(route.request().resourceType()==='image'){failedRequests.push(route.request().url());await route.abort('failed');}else await route.continue();};
 try {
  await page.route(pattern,handler);await page.reload({waitUntil:'networkidle'});await page.getByLabel('Tìm sản phẩm',{exact:true}).fill('QA UI mwnmxr0y');
  const row=page.locator('main table tbody tr').filter({hasText:'QA UI mwnmxr0y'});const editor=page.locator('section[aria-labelledby=product-editor-title]');
  await row.getByRole('button',{name:'Chỉnh sửa',exact:true}).click();await editor.locator('article [role=img]').first().waitFor();
  assert(failedRequests.length>0,'Fault injection did not intercept an image');assert(await editor.locator('article [role=img]').count()>=3,'Media placeholders missing');
  assert(await page.evaluate(()=>[...document.images].every(image=>!image.complete||image.naturalWidth>0)),'Broken image remains after onError');
  const firstPass=failedRequests.length;await editor.getByRole('button',{name:'Đóng',exact:true}).click();await row.getByRole('button',{name:'Chỉnh sửa',exact:true}).click();await editor.locator('article [role=img]').first().waitFor();
  assert(failedRequests.length===firstPass,'Failed URLs were requested again on editor remount');
  for(const [width,height] of [[1440,900],[390,844]]){await page.setViewportSize({width,height});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/admin-media-injected-failure-'+width+'.png',fullPage:true});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'Fallback causes horizontal overflow');}
  results.push({name:'Injected media failure renders placeholders and avoids retry on remount',status:'PASS',intercepted:failedRequests.length,uniqueUrls:new Set(failedRequests).size,backendMutations:0,expectedNetworkErrors:true});
 } catch(error) {results.push({name:'Injected media failure renders placeholders and avoids retry on remount',status:'FAIL',error:String(error.message).slice(0,1000)});}
 finally {await page.unroute(pattern,handler);await page.setViewportSize({width:1440,height:900});await goto('/admin/products');}
 try {
  await page.getByLabel('Tìm sản phẩm',{exact:true}).fill('QA UI mwnmxr0y');await page.locator('main table tbody tr').filter({hasText:'QA UI mwnmxr0y'}).getByRole('button',{name:'Chỉnh sửa',exact:true}).click();
  const editor=page.locator('section[aria-labelledby=product-editor-title]');await editor.locator('article img').first().waitFor();
  assert(await editor.locator('article img').count()>=3,'Normal media did not recover after removing browser interception');
  assert(await editor.locator('img').evaluateAll(images=>images.every(image=>image.complete&&image.naturalWidth>0)),'Restored media did not load');
  results.push({name:'Normal image requests recover after fault injection is removed',status:'PASS',backendMutations:0});
 }catch(error){results.push({name:'Normal image requests recover after fault injection is removed',status:'FAIL',error:String(error.message).slice(0,1000)});}
 return {checkedAt:new Date().toISOString(),scope:'DISPOSABLE_POSTGRESQL_LOOPBACK_UI_BROWSER_FAULT_INJECTION',results};
}
