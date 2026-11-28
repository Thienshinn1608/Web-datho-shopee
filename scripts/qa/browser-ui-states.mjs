// Run only against the isolated loopback browser sandbox. These checks do not
// create payments, contact email providers, or change application records.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const check = async (name, run) => { try { await run(); results.push({ name, status: 'PASS' }); } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message) }); } };
  await check('Catalog keyboard navigation exposes visible focus and filter controls', async () => {
    await page.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
    await page.locator('.product-card').first().waitFor();
    const search = page.getByRole('searchbox');
    await search.focus();
    await page.keyboard.press('Tab');
    assert(await page.locator('.commerce-toolbar select').evaluate(element => element === document.activeElement), 'Tab did not reach product type filter');
    const outline = await page.locator('.commerce-toolbar select').evaluate(element => ({ width: getComputedStyle(element).outlineWidth, style: getComputedStyle(element).outlineStyle }));
    assert(parseFloat(outline.width) >= 2 && outline.style !== 'none', 'Focused filter has no visible focus indicator');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert(await page.locator('.commerce-toolbar select').inputValue() === 'digital', 'Keyboard filter selection did not update');
    await page.locator('.commerce-toolbar select').selectOption('');
  });
  await check('Catalog fetch error presents retry and recovers without page reload', async () => {
    const route = '**/api/products';
    await page.route(route, handler => handler.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic offline fixture' }) }));
    try {
      await page.goto(base + '/san-pham', { waitUntil: 'domcontentloaded' });
      const alert = page.getByRole('alert').filter({ hasText: 'Synthetic offline fixture' });
      await alert.waitFor();
      await page.unroute(route);
      await alert.getByRole('button').click();
      await alert.waitFor({ state: 'detached' });
      await page.locator('.product-card').first().waitFor();
      assert(await alert.count() === 0, 'Fetch error remained after successful retry');
    } finally { await page.unroute(route); }
  });
  await check('Commerce and admin form controls have accessible labels and named buttons', async () => {
    for (const path of ['/san-pham', '/gio-hang', '/thue-bao', '/admin/commerce']) {
      await page.goto(base + path, { waitUntil: 'domcontentloaded' });
      if (path === '/admin/commerce') await page.locator('.commerce-stats').waitFor();
      const missing = await page.locator('main input:not([type=hidden]),main select,main textarea,main button').evaluateAll(elements => elements.filter(element => {
        if (element.tagName === 'BUTTON') return !element.textContent.trim() && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby');
        return !element.labels?.length && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby');
      }).map(element => ({ tag: element.tagName, name: element.getAttribute('name'), id: element.id })));
      assert(missing.length === 0, path + ': ' + JSON.stringify(missing));
    }
  });
  return { results };
}
