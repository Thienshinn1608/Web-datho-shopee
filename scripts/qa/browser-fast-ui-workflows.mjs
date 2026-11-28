// Only authenticated synthetic accounts in the disposable loopback preview.
async(page)=>{
 const base='http://127.0.0.1:3000',dir='C:/Users/Administrator/Downloads/webshopee/docs/qa/thienstore-ui/fast-ui-20261119/after';
 page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(60000);await page.setViewportSize({width:1440,height:900});
 const results=[];page.__fastWorkflows=results;const tag=Date.now().toString(36);const assert=(v,m)=>{if(!v)throw Error(m);};
 const goto=path=>page.goto(base+path,{waitUntil:'networkidle'});
 const check=async(name,run)=>{try{await run();results.push({name,status:'PASS'});}catch(e){results.push({name,status:'FAIL',error:String(e.message).slice(0,1100)});}};
 const post=async(path,click,method='POST')=>{const [r]=await Promise.all([page.waitForResponse(r=>r.url().includes(path)&&r.request().method()===method,{timeout:60000}),click()]);const j=await r.json();assert(r.ok(),'HTTP '+r.status()+': '+JSON.stringify(j).slice(0,180));return j;};
 await goto('/san-pham');await page.locator('header .language-switcher select').selectOption('vi');
 await check('CMS editor saves and publishes real content; public detail keeps authored text',async()=>{
  await goto('/admin/content');const editor=page.getByRole('region',{name:'Biên tập nội dung',exact:true});await page.getByRole('button',{name:'+ Thêm nội dung',exact:true}).click();
  await editor.getByLabel('Tiêu đề',{exact:true}).fill('UI QA content '+tag);await editor.getByLabel('Đường dẫn',{exact:true}).fill('ui-qa-'+tag);await editor.getByLabel('Mô tả ngắn',{exact:true}).fill('Synthetic CMS acceptance in disposable PostgreSQL.');await editor.getByLabel('Nội dung',{exact:true}).fill('Synthetic authored content for real public CMS route acceptance.');await editor.locator('select').nth(2).selectOption('published');
  await post('/api/admin/content',()=>editor.getByRole('button',{name:'Lưu & xuất bản',exact:true}).click());await goto('/noi-dung/ui-qa-'+tag);await page.getByRole('heading',{name:'UI QA content '+tag,exact:true}).waitFor();assert(await page.getByText('Synthetic authored content for real public CMS route acceptance.',{exact:true}).isVisible(),'Authored CMS body missing');
 });
 await check('Product gallery, real duration route and add-to-cart',async()=>{
  const products=(await(await page.request.get(base+'/api/products')).json()).products;const product=products[0],variant=products.find(p=>p.variantGroup===product.variantGroup&&p.id!==product.id);assert(variant,'Duration fixture missing');await goto('/san-pham/'+product.id);
  const gallery=page.getByRole('button',{name:'Ảnh tiếp theo',exact:true});if(await gallery.count()){await gallery.click();assert(await page.getByRole('group',{name:'Chọn hình ảnh sản phẩm',exact:true}).locator('[aria-pressed=true]').count()===1,'Gallery selection invalid');}
  await page.locator('[class*=variantOptions] a[href="/san-pham/'+variant.id+'"]').click();await page.waitForURL('**/san-pham/'+variant.id);await page.reload({waitUntil:'networkidle'});assert(await page.locator('#product-quantity').isDisabled(),'Duration ACC allowed multiple quantity');await post('/api/cart',()=>page.getByRole('button',{name:'Thêm vào giỏ hàng',exact:true}).click(),'PUT');
 });
 await check('Cart selection, invalid voucher feedback, consent and real checkout',async()=>{
  await goto('/gio-hang');const consent=page.locator('main input[type=checkbox]').last();const submit=page.getByRole('button',{name:'Tạo đơn & nhận mã thanh toán',exact:true});assert(await submit.isDisabled(),'Checkout permitted without consent');
  const all=page.getByRole('checkbox',{name:/Chọn tất cả/});await all.uncheck();assert(await submit.isDisabled(),'Empty selection enabled checkout');await all.check();
  await page.locator('#cart-coupon').fill('UI-QA-INVALID-'+tag);const quote=page.waitForResponse(r=>r.url().includes('/api/')&&r.request().method()==='POST'&&r.status()>=400);await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await quote;await page.locator('#cart-coupon').fill('');await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await consent.check();
  await post('/api/checkout',()=>submit.click());await page.waitForURL('**/don-hang/**');await page.locator('h1').waitFor();await page.screenshot({path:dir+'/checkout-order-detail-1440.png',fullPage:true});
 });
 await check('Customer ticket create, reply and route reload persistence',async()=>{
  await goto('/ho-tro');await page.getByRole('button',{name:'Tạo yêu cầu mới',exact:true}).click();await page.locator('#ticket-subject').fill('UI QA support '+tag);await page.locator('#ticket-body').fill('Synthetic support request only in disposable loopback database.');await post('/api/tickets',()=>page.locator('#support-create-region form').getByRole('button',{name:'Gửi yêu cầu',exact:true}).click());
  await page.locator('#ticket-reply').fill('Synthetic customer follow-up for UI acceptance.');await post('/api/tickets',()=>page.getByRole('button',{name:'Gửi phản hồi',exact:true}).click());await page.getByText('Synthetic customer follow-up for UI acceptance.',{exact:true}).waitFor();await page.reload({waitUntil:'networkidle'});await page.getByText('Synthetic customer follow-up for UI acceptance.',{exact:true}).waitFor();await page.screenshot({path:dir+'/support-thread-1440.png',fullPage:true});
 });
 await check('Admin in-app notification draft, confirmation, dispatch and customer mark-read',async()=>{
  await goto('/admin/notifications');await page.getByRole('button',{name:'Gửi thông báo',exact:true}).click();const form=page.locator('form').filter({has:page.locator('textarea')});await form.getByLabel('Tiêu đề',{exact:true}).fill('UI QA notification '+tag);await form.locator('textarea').fill('Synthetic in-app notification only. No email or external message.');await post('/api/admin/notifications',()=>form.getByRole('button',{name:'Lưu bản nháp',exact:true}).click());
  await page.getByRole('button',{name:'Xác nhận gửi bản đã lưu',exact:true}).click();await post('/api/admin/notifications',()=>page.getByRole('dialog').getByRole('button',{name:'Xác nhận',exact:true}).click());await page.getByRole('button',{name:'Xử lý hàng đợi',exact:true}).click();await post('/api/admin/notifications',()=>page.getByRole('dialog').getByRole('button',{name:'Xác nhận',exact:true}).click());
  await goto('/thong-bao');const notification=page.locator('article').filter({has:page.getByRole('heading',{name:'UI QA notification '+tag,exact:true})});await notification.waitFor();await post('/api/notifications',()=>notification.getByRole('button',{name:'Đánh dấu đã đọc',exact:true}).click());await page.locator('main select').nth(1).selectOption('read');await notification.waitFor();await page.screenshot({path:dir+'/notifications-read-1440.png',fullPage:true});
 });
 return {checkedAt:new Date().toISOString(),scope:'DISPOSABLE_POSTGRESQL_LOOPBACK_UI',realPayments:false,externalMessages:false,results};
}
