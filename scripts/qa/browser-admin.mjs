// Run with the browser plugin's browser_run_code_unsafe filename option.
// Requires the isolated loopback acceptance sandbox and its synthetic logins.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { const started = Date.now(); try { await run(); results.push({ name, status: 'PASS', durationMs: Date.now() - started }); } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); } };
  const suffix = Date.now().toString(36);
  const fixture = { slug: 'browser-fixture-' + suffix, name: 'Browser fixture ' + suffix };
  page.setDefaultTimeout(75000);
  await page.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/admin/login')) {
    await page.getByLabel('Tên đăng nhập', { exact: true }).fill('sandbox-admin');
    await page.locator('input[name=password]').fill('Sandbox-admin-789!');
    await Promise.all([page.waitForURL('**/admin'), page.getByRole('button', { name: 'Đăng nhập quản trị →', exact: true }).click()]);
    await page.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
  }
  await page.getByRole('heading', { name: 'Quản lý sản phẩm số', exact: true }).waitFor();
  const productForm = page.locator('#san-pham-so > form');
  const card = page.locator('.admin-product-card').filter({ has: page.getByRole('heading', { name: fixture.name, exact: true }) });
  async function saveProduct() {
    const response = page.waitForResponse(response => response.url().endsWith('/api/admin/products') && response.request().method() === 'POST');
    await productForm.getByRole('button', { name: 'Lưu sản phẩm', exact: true }).click();
    const saved = await response;
    assert(saved.ok(), 'Admin product save failed: ' + await saved.text());
    fixture.product = (await saved.json()).product;
    await card.waitFor();
    await productForm.getByRole('button', { name: 'Lưu sản phẩm', exact: true }).waitFor({ state: 'visible' });
  }
  await check('Admin creates an active product through the UI', async () => {
    await productForm.locator('[name=name]').fill(fixture.name);
    await productForm.locator('[name=slug]').fill(fixture.slug);
    await productForm.locator('[name=description]').fill('Synthetic browser acceptance product. Not a real service.');
    await productForm.locator('[name=price]').fill('31000');
    await productForm.locator('[name=warrantyDays]').fill('7');
    await productForm.locator('[name=active]').check();
    await saveProduct();
    assert(fixture.product.name === fixture.name, 'Saved product name differs');
    assert(fixture.product.salesReviewStatus === 'sandbox', 'Synthetic product was presented as commercially verified');
    await page.getByRole('note', { name: 'Môi trường thử nghiệm', exact: true }).waitFor();
    await card.getByText('Dữ liệu thử nghiệm — chưa xác minh thương mại', { exact: true }).waitFor();
    assert(await card.locator('code').textContent() === fixture.product.salesReviewFingerprint && /^[a-f0-9]{64}$/.test(fixture.product.salesReviewFingerprint), 'Read-only sales review fingerprint missing');
    assert(await card.locator('input[name*=approval],input[name*=salesReview]').count() === 0, 'Client approval toggle must not exist');
  });
  if (fixture.product) {
    await check('Admin imports encrypted stock through the UI', async () => {
      await card.locator('summary').click();
      await card.locator('textarea[name=payloads]').fill(Array.from({ length: 5 }, (_, index) => 'SYNTHETIC-BROWSER-' + suffix + '-' + index).join('\n'));
      const response = page.waitForResponse(response => response.url().endsWith('/inventory') && response.request().method() === 'POST');
      await card.getByRole('button', { name: 'Nhập kho', exact: true }).click();
      const imported = await response; assert(imported.ok(), 'Inventory import failed: ' + await imported.text());
      await card.getByText('Có sẵn 5', { exact: true }).waitFor();
      assert(await card.locator('textarea[name=payloads]').inputValue() === '', 'Inventory form did not reset');
    });
    await check('Admin edits product and hides/re-enables public sales', async () => {
      await card.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
      await productForm.locator('[name=price]').fill('32000');
      await productForm.locator('[name=active]').uncheck();
      await saveProduct();
      const hidden = await (await page.request.get(base + '/api/products')).json();
      assert(!hidden.products.some(product => product.id === fixture.product.id), 'Hidden product remained public');
      await card.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
      await productForm.locator('[name=active]').check();
      await saveProduct();
      const visible = await (await page.request.get(base + '/api/products')).json();
      assert(visible.products.some(product => product.id === fixture.product.id && product.price === 32000), 'Product update did not appear publicly');
    });
  }
  await check('Admin voucher inventory regression does not fail after await/reset', async () => {
    await page.goto(base + '/admin', { waitUntil: 'domcontentloaded' });
    const form = page.locator('.inventory-column').first().locator('form');
    await form.locator('[name=voucher]').selectOption('40');
    await form.locator('[name=stockCount]').fill('8');
    const response = page.waitForResponse(response => response.url().endsWith('/api/admin/inventory') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Cập nhật kho voucher', exact: true }).click();
    const saved = await response; assert(saved.ok(), 'Legacy voucher update failed: ' + await saved.text());
    await page.getByRole('status').filter({ hasText: 'Đã cập nhật số lượng mã voucher.' }).waitFor();
    assert((await page.locator('.inventory-message').innerText()).includes('Đã cập nhật'), 'Success replaced by currentTarget error');
  });
  await check('Admin legacy account stock import regression remains functional', async () => {
    const form = page.locator('.inventory-column').nth(1).locator('form');
    await form.locator('[name=plan]').selectOption('phone_only');
    await form.locator('[name=accountsText]').fill('browser-' + suffix + '@example.test | Synthetic-stock-123!');
    const response = page.waitForResponse(response => response.url().endsWith('/api/admin/inventory') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Thêm tài khoản vào kho', exact: true }).click();
    const saved = await response; assert(saved.ok(), 'Legacy account import failed: ' + await saved.text());
    await page.getByRole('status').filter({ hasText: 'Đã thêm tài khoản vào kho.' }).waitFor();
    assert(await form.locator('[name=accountsText]').inputValue() === '', 'Legacy account form did not reset');
  });
  await page.evaluate(data => sessionStorage.setItem('qa.browser.fixture', JSON.stringify(data)), fixture);
  return { fixture: { name: fixture.name, productId: fixture.product?.id }, results };
}
