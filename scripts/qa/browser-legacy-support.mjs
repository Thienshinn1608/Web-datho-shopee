// UI acceptance against the disposable loopback fixture only. No bank transfer,
// external OTP, merchant order or real support request is created.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control'));
  if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Loopback fixture controller required');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); return true; } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); return false; } };
  const suffix = Date.now().toString(36);
  let physicalReceipt;
  let accountReceipt;
  let refundClaim;
  page.setDefaultTimeout(75000);
  const support = id => page.locator('.legacy-support[data-request-id="' + id + '"]');
  const manager = () => page.locator('.legacy-support-manager');
  async function api(path, method = 'GET', data) {
    const headers = { Origin: base };
    if (path === '/api/requests' && method === 'POST') headers['Idempotency-Key'] = await page.evaluate(() => crypto.randomUUID());
    const response = await page.request.fetch(base + path, { method, headers, ...(data === undefined ? {} : { data }) });
    assert(response.ok(), 'Synthetic setup/API failed (' + response.status() + '): ' + await response.text());
    return response.json();
  }
  async function pay(receipt) {
    assert(receipt.payment?.sandbox === true && receipt.payment.qrUrl.startsWith('data:image/'), 'Only a non-payable synthetic receipt is allowed');
    const response = await page.request.post(control + '/pay', { data: { amount: receipt.payment.amount, transferCode: receipt.payment.transferCode } });
    assert(response.ok(), 'Loopback fake-payment callback failed');
  }
  async function customerPage(id) {
    await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
    await support(id).getByRole('heading', { name: 'Hỗ trợ & hoàn phí dịch vụ', exact: true }).waitFor();
    await support(id).waitFor({ state: 'visible' });
  }
  async function claim(id, kind, reason) {
    await customerPage(id);
    const form = support(id).locator('.legacy-support-form');
    await form.locator('[name=kind]').selectOption(kind);
    await form.locator('[name=reason]').fill(reason);
    const created = page.waitForResponse(response => response.url().endsWith('/api/requests/' + id + '/support') && response.request().method() === 'POST');
    await form.getByRole('button', { name: 'Gửi đề nghị xem xét', exact: true }).click();
    const response = await created; assert(response.ok(), 'Owner support request failed: ' + await response.text());
    assert(new URL(page.url()).pathname === '/khach-hang', 'Support submission unexpectedly navigated away from owner history');
    const selected = (await response.json()).claim;
    await support(id).locator('[data-claim-id="' + selected.id + '"]').waitFor();
    assert(await support(id).locator('.legacy-support-form').count() === 0, 'A second active support form stayed available');
    return selected;
  }
  async function adminPage(id) {
    await page.goto(base + '/admin/requests/' + id, { waitUntil: 'domcontentloaded' });
    await manager().waitFor();
  }
  async function saveReview(id, claimId, action, note, amount) {
    await adminPage(id);
    const card = manager().locator('[data-claim-id="' + claimId + '"]');
    const form = card.locator('.legacy-support-review-form');
    await form.locator('[name=action]').selectOption(action);
    await form.locator('[name=note]').fill(note);
    if (amount !== undefined) await form.locator('[name=amount]').fill(String(amount));
    const saved = page.waitForResponse(response => response.url().endsWith('/api/admin/requests/' + id + '/support') && response.request().method() === 'PATCH');
    await form.getByRole('button', { name: 'Lưu kết quả xem xét', exact: true }).click();
    const response = await saved; assert(response.ok(), 'Admin review failed: ' + await response.text());
    assert(new URL(page.url()).pathname === '/admin/requests/' + id, 'Admin review unexpectedly navigated away');
    return (await response.json()).claim;
  }
  async function recordRefund(id, claimId, amount, reference) {
    const form = manager().locator('[data-claim-id="' + claimId + '"] .legacy-support-refund-form');
    await form.locator('[name=reference]').fill(reference); await form.locator('[name=amount]').fill(String(amount));
    const saved = page.waitForResponse(response => response.url().endsWith('/api/admin/requests/' + id + '/support') && response.request().method() === 'PATCH');
    await form.getByRole('button', { name: 'Ghi nhận hoàn phí đã thực hiện', exact: true }).click();
    const response = await saved; assert(response.ok(), 'Synthetic external-refund ledger failed: ' + await response.text());
    return (await response.json()).claim;
  }
  await page.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/dang-nhap')) {
    await page.locator('#auth-identifier').fill('customer@example.test'); await page.locator('#auth-password').fill('Sandbox-reset-456!');
    await Promise.all([page.waitForURL('**/khach-hang'), page.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
  }
  await page.goto(base + '/admin', { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/admin/login')) {
    await page.getByLabel('Tên đăng nhập', { exact: true }).fill('sandbox-admin'); await page.locator('input[name=password]').fill('Sandbox-admin-789!');
    await page.getByRole('button', { name: 'Đăng nhập quản trị →', exact: true }).click(); await page.waitForURL(url => !url.pathname.includes('/admin/login'));
  }
  await check('Admin displays designated historical credential quarantines as read-only metadata', async () => {
    const warning = page.locator('.legacy-quarantine');
    await warning.getByRole('heading', { name: 'Tài khoản được cách ly', exact: true }).waitFor();
    assert(await warning.locator('tbody tr').count() >= 2, 'Designated duplicate legacy fixture metadata was missing');
    assert((await warning.textContent()).includes('Trùng định danh đăng nhập'), 'Duplicate-identity reconciliation reason was missing');
    assert(await warning.locator('input,textarea,select,button,form').count() === 0, 'Read-only quarantine warning exposed a mutation control');
    await page.setViewportSize({ width: 320, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Admin quarantine metadata overflowed at 320px');
    await warning.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/legacy-quarantine-admin-320.png' });
  });
  const warrantyOK = await check('Legacy owner submits warranty for a completed paid service and Admin resolves it without navigation', async () => {
    await api('/api/admin/inventory', 'POST', { type: 'voucher', voucher: '80', stockCount: 4 });
    physicalReceipt = await api('/api/requests', 'POST', { type: 'order', quantity: 1, name: 'Synthetic Browser Customer', phone: '0900000001', email: '', productUrl: 'https://shopee.vn/synthetic-legacy-support', productDetails: 'Synthetic warranty support fixture; no merchant order.', voucher: '80', address: 'Synthetic loopback support address', warranty: true, note: '', privacyConsentVersion: '2026-11-18' });
    await customerPage(physicalReceipt.id);
    assert(await support(physicalReceipt.id).locator('.legacy-support-form').count() === 0, 'Unpaid legacy service displayed an eligible support form');
    await pay(physicalReceipt);
    await api('/api/admin/requests/' + physicalReceipt.id, 'PATCH', { status: 'completed', paymentStatus: 'confirmed', internalNote: 'Synthetic service completed; no external merchant operation.' });
    const selected = await claim(physicalReceipt.id, 'warranty', 'Synthetic request to review the paid warranty service.');
    await saveReview(physicalReceipt.id, selected.id, 'resolve', 'Synthetic warranty review completed and explained to the customer.');
    await customerPage(physicalReceipt.id);
    await support(physicalReceipt.id).locator('[data-claim-id="' + selected.id + '"]').getByText('Đã xử lý', { exact: true }).waitFor();
  });
  if (warrantyOK) await check('Legacy refund approval and an external-refund ledger remain separate and bounded in UI', async () => {
    refundClaim = await claim(physicalReceipt.id, 'refund', 'Synthetic request to review a partial service-fee refund.');
    const amount = Math.floor(physicalReceipt.payment.amount / 2);
    const approved = await saveReview(physicalReceipt.id, refundClaim.id, 'approve_refund', 'Synthetic partial service-fee approval; no money moved.', amount);
    assert(approved.approvedAmount === amount && approved.refundedAmount === 0 && approved.status === 'refund_approved', 'Approval falsely recorded a completed refund');
    const ledger = manager().locator('[data-claim-id="' + refundClaim.id + '"] .legacy-support-refund-form');
    await ledger.getByText('Website không thực hiện chuyển tiền.', { exact: false }).waitFor();
    assert(Number(await ledger.locator('[name=amount]').getAttribute('max')) === amount, 'Refund field was not bounded by the approved remaining fee');
    const recorded = await recordRefund(physicalReceipt.id, refundClaim.id, amount, 'SYNTHETIC-LEGACY-PARTIAL-' + suffix);
    assert(recorded.refundedAmount === amount && recorded.status === 'refunded', 'Ledger did not record the synthetic amount');
    await customerPage(physicalReceipt.id);
    await support(physicalReceipt.id).locator('[data-claim-id="' + refundClaim.id + '"]').getByText('Đã ghi nhận hoàn phí', { exact: true }).waitFor();
    assert((await support(physicalReceipt.id).textContent()).includes('không phải giá hàng mua trên Shopee'), 'Customer fee scope was missing');
    await page.setViewportSize({ width: 320, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Legacy support owner page overflowed at 320px');
    await support(physicalReceipt.id).screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/legacy-support-customer-320.png' });
  });
  else results.push({ name: 'Legacy refund approval and an external-refund ledger remain separate and bounded in UI', status: 'SKIPPED', error: 'Warranty fixture setup did not complete' });
  await check('Legacy account refund records no transfer and revokes owner credential views', async () => {
    await api('/api/admin/inventory', 'POST', { type: 'account', plan: 'phone_only', accountsText: 'support-' + suffix + '@example.test | SYNTHETIC-SUPPORT-SECRET-' + suffix });
    accountReceipt = await api('/api/requests', 'POST', { type: 'account', accountPlan: 'phone_only', quantity: 1, name: '', phone: '', email: '', productUrl: '', productDetails: '', voucher: '', address: '', warranty: false, note: '', privacyConsentVersion: '2026-11-18' });
    await pay(accountReceipt); await customerPage(accountReceipt.id);
    const ownerCard = page.locator('.customer-request').filter({ hasText: accountReceipt.id });
    await ownerCard.locator('.customer-delivery code').first().waitFor();
    assert(await support(accountReceipt.id).locator('option[value=warranty]').count() === 0, 'Account offer invented a warranty entitlement');
    const selected = await claim(accountReceipt.id, 'refund', 'Synthetic refund review for an already delivered account fixture.');
    await saveReview(accountReceipt.id, selected.id, 'approve_refund', 'Synthetic full service-fee approval; no external transfer.', accountReceipt.payment.amount);
    await page.waitForFunction(() => document.querySelector('.admin-form select[name=status]')?.disabled === true);
    assert(await page.locator('.admin-form select[name=paymentStatus]').isDisabled(), 'Approved refund left the manual payment state editable');
    assert(await page.locator('.admin-form textarea[name=accountsText]').count() === 0, 'Approved refund still exposed an account-delivery editor');
    await page.setViewportSize({ width: 320, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Legacy Admin support overflowed at 320px');
    await manager().screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/legacy-support-admin-320.png' });
    await recordRefund(accountReceipt.id, selected.id, accountReceipt.payment.amount, 'SYNTHETIC-LEGACY-ACCOUNT-' + suffix);
    await customerPage(accountReceipt.id);
    assert(await ownerCard.locator('.customer-delivery code').count() === 0, 'Refunded legacy account credential remained rendered');
    await support(accountReceipt.id).getByText('Quyền xem thông tin tài khoản được cấp trên website bị thu hồi', { exact: false }).waitFor();
    const lookup = await page.request.post(base + '/api/accounts/lookup', { headers: { Origin: base }, data: { id: accountReceipt.id, phone: '' } });
    const body = await lookup.json();
    assert(!body.accounts?.length, 'Refunded legacy account was still exposed through lookup');
  });
  return { results, physicalRequestId: physicalReceipt?.id, accountRequestId: accountReceipt?.id };
}
