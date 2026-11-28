async (page) => {
  const base = 'http://127.0.0.1:3100'; const results = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => localStorage.setItem('site-theme', 'light'));
  const fixture = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa.browser.fixture') || 'null'));
  if (!fixture?.product?.id) throw new Error('A designated synthetic product fixture is required');
  const routes = ['/', '/san-pham', '/san-pham/' + fixture.product.id, '/gio-hang', '/don-hang', '/don-hang/' + fixture.orderId, '/thue-bao', '/chinh-sach', '/khach-hang', '/dat-ho', '/tai-khoan-moi', '/quyen-rieng-tu', '/admin', '/admin/commerce', '/admin/privacy'];
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      try {
        await page.goto(base + route, { waitUntil: 'domcontentloaded' }); await page.locator('h1').first().waitFor();
        if (route === '/san-pham' || route.startsWith('/san-pham/')) await page.locator('.product-card').first().waitFor();
        if (route === '/admin/commerce') await page.locator('.commerce-stats').waitFor();
        if (route === '/don-hang/' + fixture.orderId) await page.locator('.order-delivery').first().waitFor();
        await page.waitForFunction(() => { const header = document.querySelector('.site-header'); return !header || Number(getComputedStyle(header).opacity) > .99; });
        const measurements = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, overflow: [...document.querySelectorAll('main *,header *,aside *')].filter(element => element.getBoundingClientRect().right > innerWidth + 2 && getComputedStyle(element).position !== 'fixed').slice(0, 6).map(element => ({ tag: element.tagName, className: String(element.className).slice(0, 90), right: Math.round(element.getBoundingClientRect().right) })) }));
        if (measurements.scroll > width + 2) throw new Error(JSON.stringify(measurements));
        results.push({ name: route + ' @ ' + width, status: 'PASS' });
        if ((([390, 1440].includes(width) || (width === 320 && route === '/admin/commerce')) && ['/san-pham', '/san-pham/' + fixture.product.id, '/gio-hang', '/admin/commerce', '/don-hang/' + fixture.orderId].includes(route)) || ([320, 390].includes(width) && route === '/dat-ho')) {
          const name = route.startsWith('/don-hang/') ? 'order' : route.startsWith('/san-pham/') ? 'product-detail' : route === '/admin/commerce' ? 'admin-commerce' : route.slice(1);
          await page.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/' + name + '-' + width + '.png', fullPage: route !== '/admin/commerce' });
        }
      } catch (error) { results.push({ name: route + ' @ ' + width, status: 'FAIL', error: String(error.message) }); }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
  const theme = page.getByRole('button', { name: /Chuyển sang giao diện/ });
  if ((await theme.getAttribute('aria-pressed')) !== 'true') await theme.click();
  await page.waitForFunction(() => { const header = document.querySelector('.site-header'); return !header || Number(getComputedStyle(header).opacity) > .99; });
  await page.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/catalog-dark-390.png', fullPage: true });
  results.push({ name: 'Theme toggle and dark catalog render', status: (await page.locator('html').getAttribute('data-theme')) === 'dark' ? 'PASS' : 'FAIL' });
  for (const [route, name] of [['/gio-hang', 'cart'], ['/don-hang/' + fixture.orderId, 'order'], ['/admin/commerce', 'admin-commerce']]) {
    try {
      await page.goto(base + route, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark');
      if (route === '/admin/commerce') await page.locator('.commerce-stats').waitFor();
      await page.waitForFunction(() => { const header = document.querySelector('.site-header'); return !header || Number(getComputedStyle(header).opacity) > .99; });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2)) throw new Error('Dark page has horizontal overflow');
      await page.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/' + name + '-dark-390.png', fullPage: route !== '/admin/commerce' });
      results.push({ name: 'Dark mobile ' + route, status: 'PASS' });
    } catch (error) { results.push({ name: 'Dark mobile ' + route, status: 'FAIL', error: String(error.message) }); }
  }
  const anonymousContext = await page.context().browser().newContext({ colorScheme: 'light', reducedMotion: 'reduce' });
  const anonymous = await anonymousContext.newPage();
  try {
    for (const width of [320, 390, 768, 1440]) {
      await anonymous.setViewportSize({ width, height: 900 });
      for (const route of ['/dang-nhap', '/dang-ky', '/quen-mat-khau', '/admin/login']) {
        try {
          await anonymous.goto(base + route, { waitUntil: 'domcontentloaded' });
          await anonymous.locator('h1').first().waitFor();
          const actual = await anonymous.evaluate(() => document.documentElement.scrollWidth);
          if (actual > width + 2) throw new Error('Anonymous auth page width ' + actual + ' exceeds ' + width);
          if (!anonymous.url().endsWith(route)) throw new Error('Auth route was unexpectedly redirected: ' + anonymous.url());
          results.push({ name: 'Anonymous ' + route + ' @ ' + width, status: 'PASS' });
        } catch (error) { results.push({ name: 'Anonymous ' + route + ' @ ' + width, status: 'FAIL', error: String(error.message) }); }
      }
    }
  } finally { await anonymousContext.close(); }
  return { results };
}
