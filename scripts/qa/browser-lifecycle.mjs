async (page) => {
  const base = 'http://127.0.0.1:3100'; const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control')); if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Set qa.browser.control to the isolated loopback control URL first');
  const results = []; const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); } };
  const fixture = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa.browser.fixture') || 'null'));
  assert(fixture?.orderId, 'Run browser-commerce.mjs first'); page.setDefaultTimeout(75000);
  const getSubscriptions = async () => (await (await page.request.get(base + '/api/subscriptions')).json()).subscriptions;
  let subscription = (await getSubscriptions()).find(item => item.orderId === fixture.orderId);
  assert(subscription, 'Purchased subscription missing');
  await check('Subscription manual renewal extends the same term without re-delivering a secret', async () => {
    const previousEnd = subscription.endsAt;
    await page.goto(base + '/thue-bao', { waitUntil: 'domcontentloaded' });
    const card = page.locator('article.commerce-panel').filter({ has: page.locator('a[href="/don-hang/' + fixture.orderId + '"]') });
    assert(await card.getByRole('button', { name: 'Tạo đơn gia hạn', exact: true }).isDisabled(), 'Renewal did not require consent');
    await card.locator('input[type=checkbox]').check();
    await card.getByRole('button', { name: 'Tạo đơn gia hạn', exact: true }).click();
    await page.waitForURL('**/don-hang/*');
    const renewalId = page.url().split('/').pop();
    const order = (await (await page.request.get(base + '/api/orders/' + renewalId)).json()).order;
    assert(order.id !== fixture.orderId && order.status === 'pending_payment', 'Renewal must create a pending payment order');
    const response = await page.request.post(control + '/pay', { data: { amount: order.totalAmount, transferCode: order.transferCode } }); assert(response.ok(), 'Fake renewal payment failed');
    await page.getByRole('button', { name: 'Cập nhật trạng thái', exact: true }).click();
    const current = (await (await page.request.get(base + '/api/orders/' + renewalId)).json()).order;
    assert(current.status === 'fulfilled' && current.items.every(item => item.deliveries.length === 0), 'Renewal delivered a stock token or remained incomplete');
    subscription = (await getSubscriptions()).find(item => item.id === subscription.id);
    assert(Date.parse(subscription.endsAt) > Date.parse(previousEnd), 'Paid renewal did not extend end date');
  });
  await check('Cancelling renewal preserves the already purchased end date', async () => {
    await page.goto(base + '/thue-bao', { waitUntil: 'domcontentloaded' });
    const card = page.locator('article.commerce-panel').filter({ has: page.locator('a[href="/don-hang/' + fixture.orderId + '"]') });
    const previousEnd = subscription.endsAt;
    const response = page.waitForResponse(response => response.url().endsWith('/cancel') && response.request().method() === 'POST');
    await card.getByRole('button', { name: /^Hủy (thuê bao|gia hạn)$/ }).click(); assert((await response).ok(), 'Subscription cancel failed');
    const updated = (await getSubscriptions()).find(item => item.id === subscription.id);
    assert(updated.status === 'cancelled' && updated.endsAt === previousEnd, 'Cancellation removed purchased time');
  });
  await check('Customer cancels an unpaid order and stock is returned', async () => {
    await page.goto(base + '/san-pham/' + fixture.product.id, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Thêm vào giỏ', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Đã thêm ' + fixture.name }).waitFor();
    await page.goto(base + '/gio-hang', { waitUntil: 'domcontentloaded' });
    await page.locator('.checkout-summary input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Tạo đơn & nhận mã thanh toán', exact: true }).click(); await page.waitForURL('**/don-hang/*');
    const id = page.url().split('/').pop();
    const before = (await (await page.request.get(base + '/api/products/' + fixture.product.id)).json()).product.availableCount;
    const response = page.waitForResponse(response => response.url().endsWith('/cancel') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Hủy đơn chưa thanh toán', exact: true }).click(); assert((await response).ok(), 'Unpaid cancellation failed');
    const order = (await (await page.request.get(base + '/api/orders/' + id)).json()).order;
    assert(order.status === 'cancelled', 'Order remained pending');
    const after = (await (await page.request.get(base + '/api/products/' + fixture.product.id)).json()).product.availableCount;
    assert(after === before + 1, 'Cancellation did not release reserved stock');
    assert(await page.locator('.payment-qr').count() === 0, 'Cancelled order still displayed QR');
  });
  await check('Anonymous page guards and another customer cannot view owner deliveries', async () => {
    const context = await page.context().browser().newContext(); const other = await context.newPage();
    try {
      await other.goto(base + '/gio-hang', { waitUntil: 'domcontentloaded' });
      assert(other.url().includes('/dang-nhap?next='), 'Anonymous cart did not redirect to login');
      await other.locator('#auth-identifier').fill('other@example.test'); await other.locator('#auth-password').fill('Sandbox-password-123!');
      await Promise.all([other.waitForURL('**/gio-hang'), other.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
      await other.goto(base + '/don-hang/' + fixture.orderId, { waitUntil: 'domcontentloaded' });
      await other.getByRole('alert').filter({ hasText: 'Không tìm thấy đơn hàng' }).waitFor();
      assert(await other.locator('.delivery-secret').count() === 0, 'Another customer saw delivery content');
    } finally { await context.close(); }
  });
  return { results };
}
