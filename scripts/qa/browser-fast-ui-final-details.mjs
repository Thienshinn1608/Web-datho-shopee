// Only the disposable, authenticated loopback fixture is used.
async (page) => {
 const base='http://127.0.0.1:3000',dir='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 const results=[];const assert=(value,message)=>{if(!value)throw Error(message);};
 const check=async(name,run)=>{try{const evidence=await run();results.push({name,status:'PASS',...evidence});}catch(error){results.push({name,status:'FAIL',error:String(error.message).slice(0,1000)});}};
 const goto=path=>page.goto(base+path,{waitUntil:'networkidle',timeout:60000});
 await page.setViewportSize({width:1440,height:900});await goto('/');await page.locator('header .language-switcher select').selectOption('vi');if(await page.locator('html').getAttribute('data-theme')!=='dark')await page.locator('header .theme-toggle').click();
 await check('Admin Shopee detail preserves status/payment and saves internal note',async()=>{
  await goto('/admin/shopee-orders');const link=page.locator('main a[href^="/admin/requests/"]').first();assert(await link.count(),'No synthetic Shopee request available');const path=await link.getAttribute('href');await goto(path);
  const form=page.locator('form').filter({has:page.locator('textarea[name=internalNote]')});const status=await form.locator('[name=status]').first().inputValue();const payment=await form.locator('[name=paymentStatus]').inputValue();const note=form.locator('[name=internalNote]');const original=await note.inputValue();const added='Synthetic UI note '+Date.now().toString(36);await note.fill(original+(original?String.fromCharCode(10):'')+added);
  const response=page.waitForResponse(r=>r.url().includes('/api/admin/requests/')&&r.request().method()==='PATCH');await form.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();assert((await response).ok(),'Internal note update failed');await page.reload({waitUntil:'networkidle'});assert((await form.locator('[name=internalNote]').inputValue()).includes(added),'Note did not persist');assert(await form.locator('[name=status]').first().inputValue()===status,'Order status changed');assert(await form.locator('[name=paymentStatus]').inputValue()===payment,'Payment status changed');
  await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/admin-request-detail-final-1440.png',fullPage:true});await page.setViewportSize({width:390,height:844});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/admin-request-detail-final-390.png',fullPage:true});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'Detail page overflows');return{path};
 });
 for(const path of ['/admin/products','/admin/orders','/admin/staff','/admin/customers'])await check('Narrow table action access '+path,async()=>{
  await page.setViewportSize({width:390,height:844});await goto(path);const table=page.locator('main table').first();await table.waitFor();const wrapper=table.locator('..');const measure=await wrapper.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth}));
  if(measure.scroll>measure.width+1){await wrapper.evaluate(e=>{e.scrollLeft=e.scrollWidth;});assert(await wrapper.evaluate(e=>e.scrollLeft>0),'Table cannot scroll');}
  const action=table.locator('tbody tr').first().locator('button:not([disabled]),a').last();assert(await action.count(),'Fixture has no row action');await action.focus();assert(await action.evaluate(e=>e===document.activeElement),'Row action cannot receive keyboard focus');
  const box=await action.boundingBox(),bound=await wrapper.boundingBox();assert(box&&bound&&box.x>=bound.x-2&&box.x+box.width<=bound.x+bound.width+2,'Focused action remains clipped after native scrolling');await page.screenshot({path:dir+'/action-scroll-'+path.split('/').pop()+'-390.png',fullPage:true});return{path,tableWidth:measure.scroll,viewportWidth:measure.width};
 });
 await check('Product media editor real main, cover, gallery and clean top capture',async()=>{
  await page.setViewportSize({width:1440,height:900});await goto('/admin/products');await page.getByLabel('Tìm sản phẩm',{exact:true}).fill('QA UI mwnmxr0y');const row=page.locator('main table tbody tr').filter({hasText:'QA UI mwnmxr0y'});await row.getByRole('button',{name:'Chỉnh sửa',exact:true}).click();const editor=page.locator('section[aria-labelledby=product-editor-title]');await editor.waitFor();await editor.locator('img').first().waitFor();assert(await editor.locator('img').count()>=3,'Expected existing three-role gallery');await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/admin-media-editor-final-1440.png',fullPage:true});return{productId:'1ea4fc6c-5dcc-4f7f-a397-075f96ae97ba'};
 });
 await check('Final homepage/dashboard captures match original reference viewport',async()=>{
  await page.setViewportSize({width:1672,height:941});for(const [name,path] of [['home','/'],['admin','/admin']]){await goto(path);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:dir+'/'+name+'-final-1672.png',fullPage:true});}return{width:1672,height:941};
 });
 return{checkedAt:new Date().toISOString(),scope:'DISPOSABLE_POSTGRESQL_LOOPBACK_UI',results};
}
