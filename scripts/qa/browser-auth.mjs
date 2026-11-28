async (page) => {
  const base = 'http://127.0.0.1:3100'; const control = await page.evaluate(() => sessionStorage.getItem('qa.browser.control')); if (!control || new URL(control).hostname !== '127.0.0.1' || new URL(control).protocol !== 'http:') throw new Error('Set qa.browser.control to the isolated loopback control URL first');
  const results = []; const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); return true; } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); return false; } };
  const context = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } }); const auth = await context.newPage(); auth.setDefaultTimeout(75000);
  const email = 'browser-' + Date.now().toString(36) + '@example.test';
  const oldPassword = 'Browser-password-123!'; const newPassword = 'Browser-reset-456!'; let staleCookies;
  async function code() { const response = await auth.request.get(control + '/mailbox?email=' + encodeURIComponent(email)); const body = await response.json(); assert(/^\d{6}$/.test(body.code), 'Local SMTP sink has no synthetic OTP'); return body.code; }
  try {
    const registered = await check('Mobile registration sends local SMTP OTP, rejects wrong code and preserves next path', async () => {
      await auth.goto(base + '/dang-ky?next=%2Fgio-hang', { waitUntil: 'domcontentloaded' });
      await auth.locator('#auth-name').fill('Synthetic Browser Customer'); await auth.locator('#auth-email').fill(email);
      await auth.locator('#auth-password').fill(oldPassword); await auth.locator('#auth-password-confirmation').fill(oldPassword); await auth.locator('[name=privacyConsent]').check();
      await auth.getByRole('button', { name: 'Gửi mã OTP', exact: true }).click(); await auth.locator('#verification-code:enabled').waitFor();
      const otp = await code();
      await auth.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/register-390.png', fullPage: true });
      await auth.locator('#verification-code').fill(otp === '000000' ? '000001' : '000000');
      const wrong = auth.waitForResponse(response => response.url().endsWith('/api/user/verify') && response.request().method() === 'POST');
      await auth.getByRole('button', { name: 'Xác nhận đăng ký →', exact: true }).click(); assert((await wrong).status() === 400, 'Wrong registration OTP was not rejected');
      await auth.locator('#verification-code').fill(otp);
      await Promise.all([auth.waitForURL('**/gio-hang'), auth.getByRole('button', { name: 'Xác nhận đăng ký →', exact: true }).click()]);
      assert((await auth.request.get(base + '/api/cart')).ok(), 'Registered user not authenticated'); staleCookies = await context.cookies(base);
    });
    if (registered) {
      await check('Password-reset UI uses SMTP OTP and old authenticated browser is revoked', async () => {
        await auth.getByRole('button', { name: 'Đăng xuất', exact: true }).click(); await auth.waitForURL(base + '/');
        await auth.goto(base + '/quen-mat-khau?next=%2Fdon-hang', { waitUntil: 'domcontentloaded' });
        await auth.locator('#reset-email').fill(email); await auth.getByRole('button', { name: 'Gửi mã OTP', exact: true }).click(); await auth.locator('#reset-code').waitFor();
        const otp = await code();
        await auth.locator('#reset-code').fill(otp); await auth.locator('#reset-password').fill(newPassword); await auth.locator('#reset-password-confirmation').fill(newPassword);
        await auth.getByRole('button', { name: 'Xác nhận đổi mật khẩu →', exact: true }).click(); await auth.getByRole('heading', { name: 'Đổi mật khẩu thành công', exact: true }).waitFor();
        const stale = await page.context().browser().newContext();
        try { await stale.addCookies(staleCookies); const tab = await stale.newPage(); await tab.goto(base + '/khach-hang', { waitUntil: 'domcontentloaded' }); assert(tab.url().includes('/dang-nhap'), 'Old cookie survived a password reset'); } finally { await stale.close(); }
        await auth.getByRole('link', { name: 'Đăng nhập ngay →', exact: true }).click(); await auth.locator('#auth-identifier').fill(email); await auth.locator('#auth-password').fill(newPassword);
        await Promise.all([auth.waitForURL('**/don-hang'), auth.getByRole('button', { name: 'Đăng nhập →', exact: true }).click()]);
        assert((await auth.request.get(base + '/api/orders')).ok(), 'New password did not restore login');
      });
    }
  } finally { await context.close(); }
  return { emailDomain: 'example.test', smtp: 'loopback only', results };
}
