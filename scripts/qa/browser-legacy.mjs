// Historical storefront flows against the isolated synthetic sandbox only.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control'));
  if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Loopback controller required');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); return true; } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); return false; } };
  const pay = async receipt => { const response = await page.request.post(control + '/pay', { data: { amount: receipt.payment.amount, transferCode: receipt.payment.transferCode } }); assert(response.ok(), 'Local fake payment failed'); };
  let accountReceipt;
  const bought = await check('Legacy account modal, safe fake payment and owner dashboard delivery work end to end', async () => {
    await page.goto(base + '/tai-khoan-moi', { waitUntil: 'domcontentloaded' });
    const form = page.locator('.service-card form.request-form');
    await form.locator('input[name=accountPlan][value=phone_only]').check();
    await form.locator('input[name=privacyConsent]').check();
    await form.getByRole('button', { name: /^Thanh toán/ }).click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await form.getByRole('button', { name: /^Thanh toán/ }).click();
    const response = page.waitForResponse(response => response.url().endsWith('/api/requests') && response.request().method() === 'POST');
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận & tiếp tục thanh toán', exact: true }).click();
    const created = await response; assert(created.ok(), 'Legacy account request failed: ' + await created.text());
    accountReceipt = await created.json();
    await page.locator('.receipt .payment-card img').waitFor();
    assert((await page.locator('.receipt .payment-card img').getAttribute('src')).startsWith('data:image/'), 'Legacy fixture QR is not sandbox data image');
    await pay(accountReceipt);
    await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
    const card = page.locator('.customer-request').filter({ hasText: accountReceipt.id });
    await card.locator('.customer-delivery code').first().waitFor();
    assert((await card.locator('.customer-delivery code').first().textContent()).length > 4, 'Completed account did not expose its owner delivery');
  });
  if (bought) await check('Linked legacy account lookup allows its email owner and denies other/anonymous clients', async () => {
    const owner = await page.evaluate(async id => { const response = await fetch('/api/accounts/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, phone: '' }) }); return { status: response.status, body: await response.json() }; }, accountReceipt.id);
    assert(owner.status === 200 && owner.body.accounts?.length === 1, 'Email-only owner lookup failed');
    const context = await page.context().browser().newContext();
    const other = await context.newPage();
    try {
      await other.goto(base + '/dang-nhap', { waitUntil: 'domcontentloaded' });
      const anonymous = await other.evaluate(async id => { const response = await fetch('/api/accounts/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, phone: '' }) }); return { status: response.status, body: await response.json() }; }, accountReceipt.id);
      assert(anonymous.status === 401 && !anonymous.body.accounts, 'Anonymous client saw linked legacy delivery');
      await other.locator('#auth-identifier').fill('other@example.test'); await other.locator('#auth-password').fill('Sandbox-password-123!');
      await Promise.all([other.waitForURL('**/khach-hang'), other.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
      await other.goto(base + '/tai-khoan-moi', { waitUntil: 'domcontentloaded' });
      const lookup = other.locator('#nhan-tai-khoan');
      await lookup.locator('input[name=id]').fill(accountReceipt.id); await lookup.locator('input[name=phone]').fill('0900000001');
      const response = other.waitForResponse(response => response.url().endsWith('/api/accounts/lookup') && response.request().method() === 'POST');
      await lookup.getByRole('button', { name: 'Nhận tài khoản', exact: true }).click();
      assert((await response).status() === 404, 'Other customer lookup did not return non-enumerating404');
      assert(await lookup.locator('.delivered-accounts').count() === 0, 'Other customer saw account secret');
      await other.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
      assert(await other.locator('.customer-request').filter({ hasText: accountReceipt.id }).count() === 0, 'Other customer history included owner request');
    } finally { await context.close(); }
  });
  await check('Legacy order form receives safe payment and Admin completes the request', async () => {
    await page.goto(base + '/dat-ho', { waitUntil: 'domcontentloaded' });
    const form = page.locator('.service-card form.request-form');
    await form.locator('input[name=productUrl]').fill('https://shopee.vn/synthetic-browser-order');
    await form.locator('textarea[name=productDetails]').fill('Synthetic browser fixture; no merchant purchase.');
    await form.locator('select[name=voucher]').selectOption('40');
    await form.locator('input[name=phone]').fill('0900000001');
    await form.locator('textarea[name=address]').fill('Synthetic loopback fixture address');
    await form.locator('input[name=privacyConsent]').check();
    const response = page.waitForResponse(response => response.url().endsWith('/api/requests') && response.request().method() === 'POST');
    await form.getByRole('button', { name: /^Gửi đơn/ }).click();
    const created = await response; assert(created.ok(), 'Legacy order request failed: ' + await created.text());
    const receipt = await created.json(); await pay(receipt);
    await page.goto(base + '/admin/requests/' + receipt.id, { waitUntil: 'domcontentloaded' });
    const admin = page.locator('form.admin-form');
    assert(await admin.locator('select[name=paymentStatus]').inputValue() === 'confirmed', 'Webhook did not confirm legacy order in Admin');
    await admin.locator('select[name=status]').selectOption('completed');
    await admin.locator('textarea[name=internalNote]').fill('Synthetic browser order completed; no external merchant transaction.');
    const saved = page.waitForResponse(response => response.url().endsWith('/api/admin/requests/' + receipt.id) && response.request().method() === 'PATCH');
    await admin.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click(); assert((await saved).ok(), 'Admin legacy completion failed');
    await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
    const card = page.locator('.customer-request').filter({ hasText: receipt.id });
    await card.locator('.order-completed').waitFor();
    assert((await card.textContent()).includes('Đã nhận tiền'), 'Owner history did not retain confirmed payment');
  });
  return { results, legacyAccountId: accountReceipt?.id };
}
