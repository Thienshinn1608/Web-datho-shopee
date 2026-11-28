// Manual physical-shipment tracking, using only the isolated synthetic sandbox.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control'));
  if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Loopback controller required');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); return true; } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); return false; } };
  page.setDefaultTimeout(75000);
  let receipt;
  let shipment;
  const trackingNumber = 'SYNTHETIC-' + Date.now().toString(36);
  const detail = () => page.goto(base + '/admin/requests/' + receipt.id, { waitUntil: 'domcontentloaded' });
  const customerCard = () => page.locator('.customer-request').filter({ hasText: receipt.id });
  async function save(status) {
    const form = page.locator('form.admin-shipment-form');
    await form.locator('select[name=shipmentStatus]').selectOption(status);
    const response = page.waitForResponse(response => response.url().endsWith('/shipment') && response.request().method() === 'PATCH');
    await form.getByRole('button', { name: 'Lưu vận chuyển', exact: true }).click();
    const saved = await response; assert(saved.ok(), 'Shipment save failed: ' + await saved.text());
    shipment = (await saved.json()).shipment;
    await page.locator('.admin-detail-card > .shipment-summary').getByText(({ preparing: 'Đang chuẩn bị hàng', shipped: 'Đã giao đơn vị vận chuyển', delivered: 'Đã giao đến khách', returned: 'Đã hoàn về' })[status], { exact: true }).first().waitFor();
    // Wait for refreshed server props so the next action uses the current version.
    await detail();
  }
  const created = await check('Shipping form is unavailable before payment; paid Admin can record preparation', async () => {
    await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
    if (page.url().includes('/dang-nhap')) {
      await page.locator('#auth-identifier').fill('customer@example.test');
      await page.locator('#auth-password').fill('Sandbox-reset-456!');
      await Promise.all([page.waitForURL('**/khach-hang'), page.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
    }
    await page.goto(base + '/dat-ho', { waitUntil: 'domcontentloaded' });
    const form = page.locator('.service-card form.request-form');
    await form.locator('input[name=productUrl]').fill('https://shopee.vn/synthetic-shipment-fixture');
    await form.locator('textarea[name=productDetails]').fill('Synthetic shipping fixture; no merchant order or carrier request.');
    await form.locator('select[name=voucher]').selectOption('40');
    await form.locator('input[name=phone]').fill('0900000001');
    await form.locator('textarea[name=address]').fill('Synthetic loopback-only shipping address');
    await form.locator('input[name=privacyConsent]').check();
    const response = page.waitForResponse(response => response.url().endsWith('/api/requests') && response.request().method() === 'POST');
    await form.getByRole('button', { name: /^Gửi đơn/ }).click();
    const requested = await response; assert(requested.ok(), 'Synthetic request failed: ' + await requested.text());
    receipt = await requested.json();
    await detail();
    if (page.url().includes('/admin/login')) {
      await page.getByLabel('Tên đăng nhập', { exact: true }).fill('sandbox-admin');
      await page.locator('input[name=password]').fill('Sandbox-admin-789!');
      await page.getByRole('button', { name: 'Đăng nhập quản trị →', exact: true }).click();
      await page.waitForURL(url => !url.pathname.includes('/admin/login'));
      await detail();
    }
    assert(await page.locator('form.admin-shipment-form').count() === 0, 'Unpaid request exposed active shipping controls');
    await page.getByText('Chỉ cập nhật vận chuyển sau khi đã xác nhận thanh toán.', { exact: true }).waitFor();
    const paid = await page.request.post(control + '/pay', { data: { amount: receipt.payment.amount, transferCode: receipt.payment.transferCode } });
    assert(paid.ok(), 'Local fake payment failed');
    await detail();
    await save('preparing');
    assert(shipment.events.length === 1 && shipment.status === 'preparing', 'Preparation did not create exactly one event');
    assert(await page.locator('form.admin-form select[name=status]').isDisabled(), 'Generic status stayed editable after shipment creation');
  });
  if (created) {
    const sent = await check('Admin records carrier and tracking number; owner sees shipment timeline', async () => {
      const form = page.locator('form.admin-shipment-form');
      await form.locator('select[name=shipmentStatus]').selectOption('shipped');
      assert(await form.locator('input[name=carrier]').getAttribute('required') !== null, 'Carrier was not required after selecting shipped');
      await form.locator('input[name=carrier]').fill('Synthetic carrier');
      await form.locator('input[name=trackingNumber]').fill(trackingNumber);
      await save('shipped');
      assert(shipment.events.length === 2 && shipment.trackingNumber === trackingNumber, 'Shipping did not retain carrier reference and events');
      await page.setViewportSize({ width: 320, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Admin shipment has horizontal overflow at 320px');
      await page.locator('.admin-detail-card').filter({ has: page.getByRole('heading', { name: 'Vận chuyển', exact: true }) }).screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/admin-shipment-320.png' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
      const card = customerCard();
      await card.locator('.customer-shipment').getByText(trackingNumber, { exact: true }).waitFor();
      assert(await card.getByRole('list', { name: 'Lịch sử vận chuyển' }).locator('li').count() === 2, 'Owner timeline missing preparation/shipping event');
      assert((await card.textContent()).includes('Synthetic carrier'), 'Owner cannot see carrier');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Customer shipment has horizontal overflow at 390px');
      await card.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/customer-shipment-390.png' });
      const otherContext = await page.context().browser().newContext();
      const other = await otherContext.newPage();
      try {
        await other.goto(base + '/dang-nhap', { waitUntil: 'domcontentloaded' });
        await other.locator('#auth-identifier').fill('other@example.test');
        await other.locator('#auth-password').fill('Sandbox-password-123!');
        await Promise.all([other.waitForURL('**/khach-hang'), other.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
        assert(await other.locator('.customer-request').filter({ hasText: receipt.id }).count() === 0, 'Another customer saw the shipment');
        assert(!(await other.locator('body').textContent()).includes(trackingNumber), 'Tracking number leaked to another customer');
      } finally { await otherContext.close(); }
    });
    if (sent) await check('Delivered and returned shipments keep ordered history and lock generic state', async () => {
      await detail();
      await save('delivered');
      assert(shipment.events.length === 3, 'Delivery history missing or duplicated');
      await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
      await customerCard().locator('.order-completed').waitFor();
      await customerCard().locator('.shipment-summary > strong').filter({ hasText: 'Đã giao đến khách' }).waitFor();
      await detail();
      await save('returned');
      assert(shipment.events.length === 4, 'Return did not retain all prior events');
      assert(await page.locator('form.admin-shipment-form').count() === 0, 'Terminal returned shipment remained editable');
      await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
      const card = customerCard();
      await card.locator('.shipment-summary > strong').filter({ hasText: 'Đã hoàn về' }).waitFor();
      assert(await card.getByRole('list', { name: 'Lịch sử vận chuyển' }).locator('li').count() === 4, 'Customer return timeline incomplete');
      assert((await card.textContent()).includes(trackingNumber), 'Return removed carrier reference');
    });
  }
  return { results, requestId: receipt?.id, shipmentVersion: shipment?.version };
}
