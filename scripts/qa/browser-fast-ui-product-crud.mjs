// CRUD only in the disposable synthetic preview. Created records remain inactive.
async(page)=>{
 const base='http://127.0.0.1:3000',dir='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(60000);await page.setViewportSize({width:1440,height:900});
 const results=[];page.__fastCrudResults=results;
 const assert=(v,m)=>{if(!v)throw Error(m);};
 const check=async(name,run)=>{try{await run();results.push({name,status:'PASS'});return true;}catch(e){results.push({name,status:'FAIL',error:String(e.message).slice(0,1000)});return false;}};
 const tag=Date.now().toString(36),slug='ui-qa-'+tag,name='QA UI '+tag;let productId;
 await page.goto(base+'/admin/products',{waitUntil:'networkidle'});await page.locator('header .language-switcher select').selectOption('vi');
 const root=page.locator('#san-pham-so'),editor=page.locator('section[aria-labelledby="product-editor-title"]');
 const save=async()=>{const response=page.waitForResponse(r=>r.url().endsWith('/api/admin/products')&&r.request().method()==='POST');await editor.getByRole('button',{name:'Lưu sản phẩm',exact:true}).click();const r=await response;assert(r.ok(),'Save status '+r.status());productId=(await r.json()).product.id;};
 const created=await check('Product create validation and inactive save through UI',async()=>{
  await root.getByRole('button',{name:'Thêm sản phẩm',exact:true}).click();await editor.waitFor();assert(!await editor.locator('form').first().evaluate(e=>e.checkValidity()),'Empty form unexpectedly valid');
  await editor.locator('[name=name]').fill(name);await editor.locator('[name=slug]').fill(slug);await editor.locator('[name=description]').fill('Synthetic UI acceptance record in disposable PostgreSQL.');
  const category=await editor.locator('[name=categoryId] option').evaluateAll(es=>es.find(e=>e.value)?.value);if(category)await editor.locator('[name=categoryId]').selectOption(category);await editor.locator('[name=price]').fill('31000');await editor.locator('[name=warrantyDays]').fill('7');await editor.locator('[name=active]').uncheck();await save();
  assert(Boolean(productId),'Missing saved product ID');assert(!(await (await page.request.get(base+'/api/products')).json()).products.some(p=>p.id===productId),'Inactive product became public');
 });
 if(created){
  const media=editor.locator('section').filter({has:page.getByRole('heading',{name:'Hình ảnh sản phẩm',exact:true})});
  const idle=()=>page.waitForFunction(()=>document.querySelector('section[aria-labelledby="product-editor-title"] section[aria-busy]')?.getAttribute('aria-busy')==='false');
  const upload=async(role,alt)=>{await idle();const uploadForm=media.locator('form').last();await uploadForm.locator('select').selectOption(role);await page.waitForFunction(expected=>document.querySelector('section[aria-labelledby="product-editor-title"] input[type=file]')?.multiple===(expected==='gallery'),role);await uploadForm.locator('input[name=alt]').fill(alt);await uploadForm.locator('input[type=file][name=files]').setInputFiles('C:/Users/Administrator/Downloads/webshopee/.qa-private/fast-ui-media.png');const response=page.waitForResponse(r=>r.url().includes('/media')&&r.request().method()==='POST',{timeout:60000});await uploadForm.getByRole('button',{name:'Tải ảnh lên',exact:true}).click();assert((await response).ok(),'Image upload failed');await idle();await media.locator('img[alt="'+alt+'"]').waitFor();};
  await check('Main image, separate cover and gallery uploads through UI',async()=>{
   await upload('main','QA main '+tag);await upload('cover','QA cover '+tag);await upload('gallery','QA gallery '+tag);assert(await media.locator('article').count()===3,'Expected main+cover+gallery');await page.screenshot({path:dir+'/admin-media-editor-1440.png',fullPage:true});
  });
  await check('Image primary/cover replacement, gallery order and confirmed removal',async()=>{
   const gallery=media.locator('article').filter({has:page.locator('img[alt="QA gallery '+tag+'"]')});
   await gallery.getByRole('button',{name:'Đặt làm ảnh chính',exact:true}).click();await media.getByRole('status').filter({hasText:'Đã cập nhật hình ảnh.'}).waitFor();
   await gallery.getByRole('button',{name:'Đặt làm ảnh bìa',exact:true}).click();await media.getByRole('status').filter({hasText:'Đã cập nhật hình ảnh.'}).waitFor();
   await gallery.getByRole('button',{name:'Đưa ảnh lên trước',exact:true}).click();await media.getByRole('status').filter({hasText:'Đã cập nhật hình ảnh.'}).waitFor();
   const original=media.locator('article').filter({has:page.locator('img[alt="QA main '+tag+'"]')});await original.getByRole('button',{name:'Xóa ảnh',exact:true}).click();await original.getByRole('group',{name:'Xác nhận xóa ảnh',exact:true}).getByRole('button',{name:'Xác nhận xóa',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('section[aria-labelledby="product-editor-title"] article').length===2);assert(await media.locator('article').count()===2,'Image was not removed');
  });
  await check('Edit product keeps media, persists price and remains inactive',async()=>{
   await editor.locator('[name=price]').fill('32000');await save();const r=await page.request.get(base+'/api/admin/products');const p=(await r.json()).products.find(p=>p.id===productId);assert(p?.price===32000&&!p.active,'Edited record not persisted');assert(p.media.gallery.length===2,'Product edit lost media');
  });
 }
 await check('Category create/edit/archive through UI uses real route and confirmation',async()=>{
  await page.goto(base+'/admin/products?tab=categories',{waitUntil:'networkidle'});await page.getByRole('button',{name:'Thêm danh mục',exact:true}).click();
  const form=page.locator('form').filter({has:page.locator('input[name=sortOrder]')});await form.locator('[name=name]').fill(name);await form.locator('[name=slug]').fill(slug);await form.locator('[name=description]').fill('Synthetic category UI test.');await form.locator('[name=sortOrder]').fill('99');
  const saveCategory=async()=>{const response=page.waitForResponse(r=>r.url().includes('/api/admin/categories')&&r.request().method()==='POST');await form.getByRole('button',{name:'Lưu danh mục',exact:true}).click();assert((await response).ok(),'Category save failed');};await saveCategory();
  const row=page.locator('tbody tr').filter({hasText:slug});await row.waitFor();await row.getByRole('button',{name:'Chỉnh sửa',exact:true}).click();await form.locator('[name=name]').fill(name+' edited');await saveCategory();
  await row.getByRole('button',{name:'Lưu trữ',exact:true}).click();const archive=page.waitForResponse(r=>r.url().includes('/api/admin/categories')&&r.request().method()==='POST');await row.getByRole('button',{name:'Xác nhận lưu trữ',exact:true}).click();assert((await archive).ok(),'Category archive failed');await row.getByText('Đã lưu trữ',{exact:true}).waitFor();
 });
 return {checkedAt:new Date().toISOString(),scope:'DISPOSABLE_POSTGRESQL_LOOPBACK_UI',createdProduct:productId||null,publiclyActive:false,results};
}
