// Browser plugin snippet. Only the isolated 127.0.0.1 acceptance app and its
// loopback fake-payment controller are used; no bank is contacted.
async (page) => {
  const base = await page.evaluate(() => sessionStorage.getItem('qa.browser.base')) || 'http://127.0.0.1:3100';
  if (new URL(base).hostname !== '127.0.0.1' || new URL(base).protocol !== 'http:') throw new Error('Browser commerce QA is restricted to the isolated loopback fixture');
  const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control')); if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Set qa.browser.control to the isolated loopback control URL first');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { const started = Date.now(); try { await run(); results.push({ name, status: 'PASS', durationMs: Date.now() - started }); return true; } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); return false; } };
  const fixture = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa.browser.fixture') || 'null'));
  assert(fixture?.product, 'Run browser-admin.mjs first');
  fixture.name ||= fixture.product.name;
  assert(!await page.evaluate(() => sessionStorage.getItem('commerce.checkout.pending')), 'A pending checkout must be reviewed before resetting the synthetic cart');
  page.setDefaultTimeout(75000);
  async function goto(path) { await page.goto(base + path, { waitUntil: 'domcontentloaded' }); }
  async function orderDetail(id) { const response = await page.request.get(base + '/api/orders/' + id); assert(response.ok(), 'Order detail API failed'); return (await response.json()).order; }
  async function pay(order) { const response = await page.request.post(control + '/pay', { data: { amount: order.totalAmount, transferCode: order.transferCode } }); assert(response.ok(), 'Local fake-payment controller failed'); }
  async function add(name) {
    await goto('/san-pham');
    await page.getByRole('searchbox', { name: 'Tìm sản phẩm' }).fill(name);
    const card = page.locator('article').filter({ has: page.getByRole('link', { name: 'Xem ' + name, exact: true }) });
    const response = page.waitForResponse(response => response.url().endsWith('/api/cart') && response.request().method() === 'PUT');
    await card.getByRole('button', { name: 'Thêm vào giỏ', exact: true }).click();
    assert((await response).ok(), 'Add-to-cart UI failed');
    await page.getByRole('status').filter({ hasText: 'Đã thêm ' + name }).waitFor();
  }
  await goto('/gio-hang');
  if (page.url().includes('/dang-nhap')) {
    await page.locator('#auth-identifier').fill('customer@example.test');
    await page.locator('#auth-password').fill('Sandbox-reset-456!');
    await Promise.all([page.waitForURL('**/gio-hang'), page.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
  }
  await page.getByRole('heading', { name: 'Tóm tắt đơn hàng', exact: true }).waitFor();
  const cartItems = () => page.locator('section[aria-labelledby="cart-products-heading"] article');
  if (await cartItems().count()) {
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Xóa tất cả', exact: true }).click();
    await page.getByRole('heading', { name: 'Giỏ hàng đang trống', exact: true }).waitFor();
  }
  await check('Catalog search, product detail and cart quantity/remove work through UI', async () => {
    await goto('/san-pham'); await page.getByRole('searchbox', { name: 'Tìm sản phẩm' }).fill(fixture.name);
    await page.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).getByText('Danh mục thử nghiệm — chưa xác nhận thương mại hoặc quyền phân phối.', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Xem ' + fixture.name, exact: true }).click();
    await page.getByRole('heading', { name: fixture.name, exact: true }).waitFor();
    const added = page.waitForResponse(response => response.url().endsWith('/api/cart') && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Thêm vào giỏ hàng', exact: true }).click();
    assert((await added).ok(), 'Product detail add-to-cart UI failed');
    await goto('/gio-hang');
    const row = cartItems().filter({ has: page.getByRole('heading', { name: fixture.name, exact: true }) });
    const changed = page.waitForResponse(response => response.url().endsWith('/api/cart') && response.request().method() === 'PUT');
    await row.getByRole('spinbutton', { name: 'Số lượng ' + fixture.name, exact: true }).fill('2');
    assert((await changed).ok(), 'Cart quantity update failed');
    assert((await (await page.request.get(base + '/api/cart')).json()).cart.items[0].quantity === 2, 'Quantity not updated');
    await row.getByRole('button', { name: 'Xóa ' + fixture.name + ' khỏi giỏ hàng', exact: true }).click();
    await page.getByRole('heading', { name: 'Giỏ hàng đang trống', exact: true }).waitFor();
  });
  let order;
  const checkoutOK = await check('Checkout consent and lost-response retry create exactly one order', async () => {
    await goto('/san-pham');
    await add(fixture.name); await add('Synthetic manual-fixture'); await add('Synthetic subscription-fixture');
    await goto('/gio-hang'); await cartItems().nth(2).waitFor();
    const before = (await (await page.request.get(base + '/api/orders')).json()).orders.length;
    assert(await page.getByRole('button', { name: 'Tạo đơn & nhận mã thanh toán', exact: true }).isDisabled(), 'Checkout did not require consent');
    await page.getByRole('complementary', { name: 'Tóm tắt đơn hàng', exact: true }).getByRole('checkbox').check();
    let first;
    await page.route('**/api/checkout', async route => { const response = await route.fetch(); first = await response.json(); await route.abort('failed'); }, { times: 1 });
    await page.getByRole('button', { name: 'Tạo đơn & nhận mã thanh toán', exact: true }).click();
    await page.getByRole('button', { name: 'Thử lại đơn đang tạo', exact: true }).click();
    await page.waitForURL('**/don-hang/*');
    assert(first?.order && page.url().endsWith(first.order.id), 'Retry did not return the original order');
    order = await orderDetail(first.order.id);
    assert((await (await page.request.get(base + '/api/orders')).json()).orders.length === before + 1, 'Retry duplicated the order');
    await page.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).first().waitFor();
    assert((await page.locator('.payment-qr').getAttribute('src')).startsWith('data:image/svg+xml,'), 'QR must be a non-payable sandbox image');
    assert(await page.locator('.delivery-secret').count() === 0, 'Unpaid order exposed delivered content');
    fixture.orderId = order.id;
  });
  if (checkoutOK) {
    await check('SePay fake callback updates payment and instant digital delivery in browser', async () => {
      await pay(order);
      await page.getByRole('button', { name: 'Cập nhật trạng thái', exact: true }).click();
      await page.getByText('Đã nhận thanh toán. Đơn đang được chuẩn bị bàn giao;', { exact: false }).waitFor();
      const current = await orderDetail(order.id);
      assert(current.status === 'paid' && current.items.filter(item => item.deliveredAt).length === 2, 'Instant lines were not fulfilled correctly');
      await page.locator('.delivery-secret').nth(1).waitFor();
      assert(await page.locator('.payment-qr').count() === 0, 'Paid order still displayed payable QR');
    });
    await check('Admin manual delivery reaches only the owning customer order', async () => {
      order = await orderDetail(order.id); const item = order.items.find(item => item.fulfillment === 'manual');
      await goto('/admin/commerce');
      const card = page.locator('#xu-ly-don .admin-operation-card').filter({ hasText: order.id });
      await card.locator('textarea').fill('SYNTHETIC-BROWSER-MANUAL-DELIVERY');
      const response = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await card.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }).click();
      assert((await response).ok(), 'Admin manual fulfillment failed');
      await goto('/don-hang/' + order.id);
      await page.getByText('SYNTHETIC-BROWSER-MANUAL-DELIVERY', { exact: true }).waitFor();
      order = await orderDetail(order.id); assert(order.status === 'fulfilled', 'Order did not finish fulfillment');
      assert(order.items.find(line => line.id === item.id).deliveries[0] === 'SYNTHETIC-BROWSER-MANUAL-DELIVERY', 'Manual capacity token was incorrectly delivered');
    });
    await check('Customer warranty and Admin manual replacement complete through UI', async () => {
      const manual = order.items.find(item => item.fulfillment === 'manual');
      const form = page.locator('form.commerce-form');
      await form.locator('[name=itemId]').selectOption(manual.id); await form.locator('[name=kind]').selectOption('warranty');
      await form.locator('[name=reason]').fill('Synthetic browser warranty replacement request.');
      const created = page.waitForResponse(response => response.url().endsWith('/claims') && response.request().method() === 'POST');
      await form.getByRole('button', { name: 'Gửi yêu cầu hỗ trợ', exact: true }).click();
      const response = await created; assert(response.ok(), 'Warranty request failed'); const claim = (await response.json()).claim;
      await goto('/admin/commerce');
      const card = page.locator('#bao-hanh-hoan-tien .admin-operation-card').filter({ hasText: claim.id });
      await card.locator('[name=resolutionAction]').selectOption('replace');
      await card.locator('[name=note]').fill('Synthetic issue verified; replacement provided.');
      await card.locator('[name=replacementPayloads]').fill('SYNTHETIC-BROWSER-MANUAL-REPLACEMENT');
      const resolved = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await card.getByRole('button', { name: 'Lưu kết quả xử lý', exact: true }).click();
      assert((await resolved).ok(), 'Manual replacement failed');
      await goto('/don-hang/' + order.id);
      await page.getByText('SYNTHETIC-BROWSER-MANUAL-REPLACEMENT', { exact: true }).waitFor();
      assert(await page.getByText('SYNTHETIC-BROWSER-MANUAL-DELIVERY', { exact: true }).count() === 0, 'Retired original delivery remained visible');
    });
    await check('Customer refund, Admin approval and external-refund ledger work through UI', async () => {
      const item = order.items.find(item => item.productId === fixture.product.id);
      const form = page.locator('form.commerce-form');
      await form.locator('[name=itemId]').selectOption(item.id); await form.locator('[name=kind]').selectOption('refund');
      await form.locator('[name=reason]').fill('Synthetic browser refund request for acceptance only.');
      const created = page.waitForResponse(response => response.url().endsWith('/claims') && response.request().method() === 'POST');
      await form.getByRole('button', { name: 'Gửi yêu cầu hỗ trợ', exact: true }).click();
      const response = await created; assert(response.ok(), 'Refund request failed'); const claim = (await response.json()).claim;
      await goto('/admin/commerce');
      const card = page.locator('#bao-hanh-hoan-tien .admin-operation-card').filter({ hasText: claim.id });
      await card.locator('[name=resolutionAction]').selectOption('approve_refund'); await card.locator('[name=note]').fill('Synthetic refund approved; no real money moved.');
      const approved = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await card.getByRole('button', { name: 'Lưu kết quả xử lý', exact: true }).click(); assert((await approved).ok(), 'Refund approval failed');
      await card.locator('[name=reference]').fill('BROWSER-SYNTHETIC-' + Date.now());
      await card.locator('[name=amount]').fill(String(item.totalAmount));
      const refunded = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await card.getByRole('button', { name: 'Ghi nhận hoàn tiền đã thực hiện', exact: true }).click(); assert((await refunded).ok(), 'Refund ledger recording failed');
      await goto('/don-hang/' + order.id);
      await page.locator('.claim-card').filter({ hasText: 'Đã hoàn tiền' }).waitFor();
      const current = await orderDetail(order.id);
      assert(current.items.find(line => line.id === item.id).deliveries.length === 0, 'Refunded item secrets remained visible');
    });
  }
  await page.evaluate(data => sessionStorage.setItem('qa.browser.fixture', JSON.stringify(data)), fixture);
  return { fixture: { orderId: fixture.orderId, productId: fixture.product.id }, results };
}
