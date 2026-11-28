// Synthetic refund-before-delivery regression. No external money is sent.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control'));
  if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Loopback controller required');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const suffix = Date.now().toString(36);
  let orderId;
  let claimId;
  let heldItem;
  let remainingItem;
  let holdPassed = false;
  page.setDefaultTimeout(75000);
  async function fixtureApi(path, method, data) {
    const response = await page.request.fetch(base + path, { method, headers: { Origin: base }, data });
    assert(response.ok(), 'Synthetic fixture setup failed: ' + await response.text());
    return response.json();
  }
  try {
    await page.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
    const { product } = await fixtureApi('/api/admin/products', 'POST', { slug: 'browser-refund-hold-' + suffix, name: 'Synthetic refund hold ' + suffix, description: 'Synthetic refund-before-delivery fixture. No real product or service.', kind: 'digital', fulfillment: 'manual', price: 17000, durationDays: 0, warrantyDays: 7, active: true });
    await fixtureApi('/api/admin/products/' + product.id + '/inventory', 'POST', { payloads: ['SYNTHETIC-REFUND-HOLD-CAPACITY-' + suffix] });
    const { product: remainingProduct } = await fixtureApi('/api/admin/products', 'POST', { slug: 'browser-refund-remaining-' + suffix, name: 'Synthetic remaining manual ' + suffix, description: 'Synthetic remaining-delivery fixture. No real product or service.', kind: 'digital', fulfillment: 'manual', price: 19000, durationDays: 0, warrantyDays: 7, active: true });
    await fixtureApi('/api/admin/products/' + remainingProduct.id + '/inventory', 'POST', { payloads: ['SYNTHETIC-REMAINING-CAPACITY-' + suffix] });
    await fixtureApi('/api/cart', 'DELETE', {});
    await page.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
    for (const entry of [product, remainingProduct]) {
      await page.getByRole('searchbox', { name: 'Tìm sản phẩm' }).fill(entry.name);
      const productCard = page.locator('.product-card').filter({ has: page.getByRole('link', { name: entry.name, exact: true }) });
      const added = page.waitForResponse(response => response.url().endsWith('/api/cart') && response.request().method() === 'PUT');
      await productCard.getByRole('button', { name: 'Thêm vào giỏ', exact: true }).click();
      assert((await added).ok(), 'Synthetic manual item did not enter cart');
    }
    await page.goto(base + '/gio-hang', { waitUntil: 'domcontentloaded' });
    await page.locator('.checkout-summary input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Tạo đơn & nhận mã thanh toán', exact: true }).click();
    await page.waitForURL('**/don-hang/*');
    orderId = page.url().split('/').pop();
    const before = (await (await page.request.get(base + '/api/orders/' + orderId)).json()).order;
    heldItem = before.items.find(item => item.productId === product.id);
    remainingItem = before.items.find(item => item.productId === remainingProduct.id);
    assert(heldItem && remainingItem, 'Mixed manual fixture is missing an order item');
    const paid = await page.request.post(control + '/pay', { data: { amount: before.totalAmount, transferCode: before.transferCode } });
    assert(paid.ok(), 'Local fake payment failed');
    await page.getByRole('button', { name: 'Cập nhật trạng thái', exact: true }).click();
    const form = page.locator('form.commerce-form');
    await form.locator('[name=itemId]').selectOption(heldItem.id);
    await form.locator('[name=kind]').selectOption('refund');
    await form.locator('[name=reason]').fill('Synthetic refund approved before manual delivery; no money is transferred.');
    const created = page.waitForResponse(response => response.url().endsWith('/claims') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Gửi yêu cầu hỗ trợ', exact: true }).click();
    const response = await created; assert(response.ok(), 'Refund hold request failed');
    claimId = (await response.json()).claim.id;
    await page.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
    const claim = page.locator('#bao-hanh-hoan-tien .admin-operation-card').filter({ hasText: claimId });
    await claim.locator('[name=resolutionAction]').selectOption('approve_refund');
    await claim.locator('[name=note]').fill('Synthetic approval; await external-refund reconciliation.');
    const approved = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
    await claim.getByRole('button', { name: 'Lưu kết quả xử lý', exact: true }).click();
    assert((await approved).ok(), 'Pre-delivery refund approval failed');
    const orderCard = page.locator('#xu-ly-don .admin-operation-card').filter({ hasText: orderId });
    await orderCard.getByText('Tạm dừng bàn giao:', { exact: false }).waitFor();
    assert(await orderCard.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }).count() === 0, 'Admin still offered fulfillment while refund reconciliation was pending');
    const blocked = await page.request.post(base + '/api/admin/commerce', { headers: { Origin: base }, data: { action: 'fulfill', orderId, deliveries: [{ itemId: remainingItem.id, payloads: ['SYNTHETIC-MUST-NOT-BE-DELIVERED-' + suffix] }] } });
    assert(blocked.status() === 409, 'API allowed delivery through the hidden Admin control');
    await page.goto(base + '/don-hang/' + orderId, { waitUntil: 'domcontentloaded' });
    await page.getByText('Mục hàng đang chờ đối soát hoàn tiền. Việc bàn giao tạm dừng cho đến khi khoản hoàn được xử lý.', { exact: true }).waitFor();
    assert(await page.locator('.delivery-secret').count() === 0, 'Refund-held order exposed final delivery content');
    const after = (await (await page.request.get(base + '/api/orders/' + orderId)).json()).order;
    assert(after.status === 'paid' && after.items.every(item => !item.deliveredAt && item.deliveries.length === 0), 'Blocked fulfillment changed delivery state');
    results.push({ name: 'Approved refund before manual delivery hides Admin fulfillment and explains customer hold', status: 'PASS' });
    holdPassed = true;
  } catch (error) {
    results.push({ name: 'Approved refund before manual delivery hides Admin fulfillment and explains customer hold', status: 'FAIL', error: String(error.message) });
  }
  if (holdPassed) {
    try {
      await page.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
      const claim = page.locator('#bao-hanh-hoan-tien .admin-operation-card').filter({ hasText: claimId });
      await claim.locator('input[name=reference]').fill('SYNTHETIC-REFUND-RECONCILED-' + suffix);
      await claim.locator('input[name=amount]').fill(String(heldItem.totalAmount));
      const reconciled = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await claim.getByRole('button', { name: 'Ghi nhận hoàn tiền đã thực hiện', exact: true }).click();
      assert((await reconciled).ok(), 'Synthetic refund reconciliation failed');
      const orderCard = page.locator('#xu-ly-don .admin-operation-card').filter({ hasText: orderId });
      await orderCard.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }).waitFor();
      assert(await orderCard.locator('textarea[name="' + heldItem.id + '"]').count() === 0, 'Refunded item still requires a manual delivery payload');
      assert(await orderCard.locator('textarea').count() === 1, 'Admin did not isolate the remaining manual item');
      const delivery = 'SYNTHETIC-REMAINING-DELIVERY-' + suffix;
      await orderCard.locator('textarea[name="' + remainingItem.id + '"]').fill(delivery);
      const fulfilled = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
      await orderCard.getByRole('button', { name: 'Xác nhận bàn giao', exact: true }).click();
      const fulfilledResponse = await fulfilled;
      assert(fulfilledResponse.ok(), 'Remaining manual delivery failed after reconciliation: ' + await fulfilledResponse.text());
      const payload = fulfilledResponse.request().postDataJSON();
      assert(payload.deliveries.length === 1 && payload.deliveries[0].itemId === remainingItem.id, 'Admin sent a refunded item in the fulfillment payload');
      await page.goto(base + '/don-hang/' + orderId, { waitUntil: 'domcontentloaded' });
      await page.locator('.delivery-secret pre').filter({ hasText: delivery }).waitFor();
      const after = (await (await page.request.get(base + '/api/orders/' + orderId)).json()).order;
      assert(after.status === 'fulfilled' && after.paymentStatus === 'partially_refunded', 'Mixed order did not settle after remaining fulfillment');
      const heldAfter = after.items.find(item => item.id === heldItem.id);
      const remainingAfter = after.items.find(item => item.id === remainingItem.id);
      assert(!heldAfter.deliveredAt && heldAfter.deliveries.length === 0 && remainingAfter.deliveries[0] === delivery, 'Refunded line was delivered or remaining line is missing');
      results.push({ name: 'Reconciled refund omits its manual line while Admin delivers the remaining mixed-order item', status: 'PASS' });
    } catch (error) {
      results.push({ name: 'Reconciled refund omits its manual line while Admin delivers the remaining mixed-order item', status: 'FAIL', error: String(error.message) });
    }
  } else results.push({ name: 'Reconciled refund omits its manual line while Admin delivers the remaining mixed-order item', status: 'SKIPPED', error: 'Refund-hold fixture setup failed' });
  return { results, orderId, claimId };
}
