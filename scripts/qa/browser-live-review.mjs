// Read-only UI assertions for the retained synthetic LIVE sales-review fixture.
// The fixture has no approved product hashes and no payable receiver settings.
async (page) => {
  const base = 'http://127.0.0.1:3104';
  if (await page.evaluate(() => sessionStorage.getItem('qa.browser.liveSalesBase')) !== base) throw new Error('Set qa.browser.liveSalesBase from the retained isolated sales-review fixture first');
  const fixture = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa.browser.liveSalesFixture') || '{}'));
  if (!fixture.legacyOrderId) throw new Error('Set qa.browser.liveSalesFixture from the fresh retained fixture metadata first');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const context = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
  const live = await context.newPage();
  const errors = [];
  live.on('pageerror', error => errors.push(error.message));
  live.setDefaultTimeout(75000);
  try {
    await live.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
    await live.getByRole('heading', { name: 'Chưa có sản phẩm phù hợp', exact: true }).waitFor();
    assert(await live.locator('.product-card').count() === 0, 'Unverified LIVE product appeared in the public catalogue');
    for (const width of [320, 390]) {
      await live.setViewportSize({ width, height: 844 });
      await live.goto(base + '/chinh-sach', { waitUntil: 'domcontentloaded' });
      const notice = live.getByRole('note', { name: 'Bản chính sách chờ phê duyệt', exact: true });
      await notice.waitFor();
      const noticeCopy = await notice.innerText();
      assert(noticeCopy.includes('Bản dự thảo chờ đơn vị vận hành phê duyệt') && noticeCopy.includes('chưa phải điều khoản thương mại đã được duyệt') && noticeCopy.includes('Chào bán liên quan vẫn đóng'), 'LIVE policy notice must clearly identify draft status and closed sales');
      assert(await live.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).count() === 0, 'LIVE policy must not be labeled as a payment sandbox');
      assert(await live.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'LIVE policy notice overflows its viewport at ' + width + 'px');
      const policy = live.locator('.commerce-policy');
      assert((await policy.innerText()).includes('Dịch vụ đặt hộ Shopee hiện chưa mở nhận đơn mới; trang đặt hộ chỉ hỗ trợ theo dõi các yêu cầu đã tồn tại.'), 'LIVE policy must say new Shopee orders are closed while existing requests remain trackable');
      assert(await policy.getByText('Dịch vụ đặt hộ Shopee vẫn thực hiện', { exact: false }).count() === 0, 'LIVE policy still claims the unverified Shopee service is operating');
      assert(await live.getByText('Áp dụng cho sản phẩm số và thuê bao', { exact: false }).count() === 0, 'LIVE policy description still reads as approved terms');
      assert(await live.getByText('Bản dự thảo quy trình thương mại', { exact: false }).count() === 1, 'LIVE policy description must be labeled as a draft');
      if (width === 390) await live.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/commerce-policy-draft-live-390.png', fullPage: true });
    }
    assert(await live.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).count() === 0, 'LIVE mode incorrectly presented as payment sandbox');
    await live.goto(base + '/dang-nhap', { waitUntil: 'domcontentloaded' });
    await live.locator('#auth-identifier').fill('sales-review@example.test');
    await live.locator('#auth-password').fill('Sandbox-password-123!');
    await Promise.all([live.waitForURL('**/khach-hang'), live.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
    for (const [path, width, screenshot] of [['/dat-ho', 320, 'legacy-live-unverified-order-320.png'], ['/tai-khoan-moi', 390, 'legacy-live-unverified-account-390.png']]) {
      await live.setViewportSize({ width, height: 844 });
      await live.goto(base + path, { waitUntil: 'domcontentloaded' });
      await live.getByRole('status', { name: 'Dịch vụ chưa mở bán', exact: true }).waitFor();
      assert(await live.locator('.service-card form.request-form').count() === 0, 'Unverified LIVE legacy service still accepts purchase input');
      assert(await live.locator('.aside-fee,input[name=accountPlan],select[name=voucher]').count() === 0, 'Unverified LIVE legacy service advertised a purchasable offer or fixed price');
      assert(await live.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).count() === 0, 'LIVE legacy service was mislabeled as sandbox');
      if (path === '/tai-khoan-moi') assert(await live.locator('#nhan-tai-khoan').count() === 1, 'Existing-request account lookup disappeared behind the sales gate');
      assert(await live.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'LIVE legacy service overflows its mobile viewport');
      await live.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/' + screenshot, fullPage: true });
    }
    await live.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
    await live.getByLabel('Tên đăng nhập', { exact: true }).fill('sandbox-admin');
    await live.locator('input[name=password]').fill('Sandbox-admin-789!');
    await Promise.all([live.waitForURL(url => !url.pathname.includes('/admin/login')), live.getByRole('button', { name: 'Đăng nhập quản trị →', exact: true }).click()]);
    await live.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
    await live.getByRole('heading', { name: 'Quản lý sản phẩm số', exact: true }).waitFor();
    const legacyReview = live.getByRole('region', { name: 'Duyệt bán dịch vụ cũ', exact: true });
    await legacyReview.getByText('Chưa xác minh — không mở bán', { exact: true }).waitFor();
    assert(/^[a-f0-9]{64}$/.test(await legacyReview.locator('code').textContent()), 'Admin legacy sales review is missing its read-only server fingerprint');
    assert(await legacyReview.locator('input,select,button,textarea').count() === 0, 'Legacy sales review exposed a client-side approval control');
    const form = live.locator('#san-pham-so > form');
    assert(await form.locator('input[name=active]').isDisabled() && !(await form.locator('input[name=active]').isChecked()), 'LIVE new-product activation was enabled or checked');
    const response = await live.request.get(base + '/api/admin/products');
    assert(response.ok(), 'Synthetic Admin product list unavailable');
    const products = (await response.json()).products;
    const product = products.find(item => item.salesReviewStatus === 'unverified');
    assert(product && product.active === false, 'Retained fixture must contain an inactive unverified product');
    const card = live.locator('.admin-product-card').filter({ has: live.getByRole('heading', { name: product.name, exact: true }) });
    await card.getByText('Chưa xác minh — không mở bán', { exact: true }).waitFor();
    assert(await card.locator('code').textContent() === product.salesReviewFingerprint, 'LIVE Admin is missing its read-only review fingerprint');
    await card.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    assert(await form.locator('input[name=active]').isDisabled() && !(await form.locator('input[name=active]').isChecked()), 'Editing unverified LIVE product enabled activation');
    assert(await form.locator('input[name*=salesReview],input[name*=approval]').count() === 0, 'Client-side approval control must not exist');
    assert(await live.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'LIVE Admin review has horizontal overflow at 390px');
    await card.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/admin-live-unverified-390.png' });
    await live.goto(base + '/admin/requests/' + fixture.legacyOrderId, { waitUntil: 'domcontentloaded' });
    await live.getByText('Chào bán chưa được xác minh; chưa mở nhận thanh toán cho yêu cầu này.', { exact: true }).waitFor();
    assert(await live.getByText('Nội dung chuyển khoản', { exact: true }).count() === 0, 'Unverified pending legacy request exposed payable transfer details');
    assert(errors.length === 0, 'LIVE review has uncaught client error: ' + errors.join('; '));
    results.push({ name: 'LIVE unverified products stay hidden and Admin cannot approve sales through the form', status: 'PASS' });
  } catch (error) {
    results.push({ name: 'LIVE unverified products stay hidden and Admin cannot approve sales through the form', status: 'FAIL', error: String(error.message) });
  } finally { await context.close(); }
  return { results, uncaughtErrors: errors };
}
