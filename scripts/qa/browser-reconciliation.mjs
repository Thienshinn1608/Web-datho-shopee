// The exact voucher/request ownership must come from the synthetic migration
// fixture, never from guessing which legacy request owns a held inventory unit.
async (page) => {
  const base = 'http://127.0.0.1:3100';
  const fixture = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qa.browser.reconciliation') || 'null'));
  if (!fixture?.voucher || !Array.isArray(fixture.requestIds)) throw new Error('Set qa.browser.reconciliation from the isolated migration fixture first');
  const results = [];
  const assert = (value, message) => { if (!value) throw new Error(message); };
  try {
    await page.goto(base + '/admin/commerce', { waitUntil: 'domcontentloaded' });
    const form = page.locator('#doi-chieu-kho-cu form').filter({ hasText: 'Voucher ' + fixture.voucher });
    await form.waitFor();
    const response = await page.request.get(base + '/api/admin/commerce');
    const reconciliation = (await response.json()).reconciliations.find(item => item.voucher === fixture.voucher);
    assert(reconciliation && reconciliation.heldCount > fixture.requestIds.length, 'Fixture must exercise both explicit mapping and orphan release');
    for (const candidate of reconciliation.candidates) {
      const checkbox = form.locator('input[name=requestIds][value="' + candidate.id + '"]');
      if (!['new', 'processing'].includes(candidate.status)) assert(await checkbox.isDisabled(), 'Inactive request remained selectable');
    }
    for (const id of fixture.requestIds) await form.locator('input[name=requestIds][value="' + id + '"]').check();
    await form.locator('textarea[name=reason]').fill(fixture.reason || 'Synthetic fixture ownership confirmed; remaining orphan capacity explicitly released.');
    await form.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'C:/Users/Administrator/Downloads/webshopee/docs/qa/browser-credential-support-2026-11-18/admin-reconciliation.png' });
    const saved = page.waitForResponse(response => response.url().endsWith('/api/admin/commerce') && response.request().method() === 'POST');
    await form.getByRole('button', { name: /Xác nhận gán/ }).click();
    const result = await saved; assert(result.ok(), 'Admin reconciliation submission failed: ' + await result.text());
    await page.waitForFunction(voucher => ![...document.querySelectorAll('#doi-chieu-kho-cu h3')].some(element => element.textContent.includes('Voucher ' + voucher)), fixture.voucher);
    const refreshed = await page.request.get(base + '/api/admin/commerce');
    assert(!(await refreshed.json()).reconciliations.some(item => item.voucher === fixture.voucher), 'Resolved quarantine remained pending');
    results.push({ name: 'Admin explicitly maps fixture legacy owner and releases orphan capacity', status: 'PASS', voucher: fixture.voucher, mappedCount: fixture.requestIds.length, releasedCount: reconciliation.heldCount - fixture.requestIds.length });
  } catch (error) { results.push({ name: 'Admin explicitly maps fixture legacy owner and releases orphan capacity', status: 'FAIL', error: String(error.message) }); }
  return { results };
}
