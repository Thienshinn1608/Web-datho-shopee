import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { preferencesBootstrapScript } from '../../lib/i18n/bootstrap.ts';
import { resolveLocale, resolveTheme, translate } from '../../lib/i18n/index.ts';
import { english } from '../../lib/i18n/messages.ts';

test('registered customer UI copy has explicit English entries including errors and validation', () => {
  const sourceCopy: string[] = JSON.parse(readFileSync(new URL('./customer-copy.json', import.meta.url), 'utf8'));
  const missing = sourceCopy.filter(text => !Object.hasOwn(english, text));
  assert.deepEqual(missing, []);
  assert.equal(translate('en', 'Vui lòng nhập mã OTP 6 chữ số.'), 'Enter the 6-digit verification code.');
  assert.equal(translate('en', 'Không thể lưu thay đổi. Vui lòng thử lại.'), 'Could not save your changes. Please try again.');
});

for (const moduleName of ['shopping', 'admin-ops', 'admin-commerce', 'backend', 'storefront']) {
  test('registered ' + moduleName + ' system copy has explicit English entries', () => {
    const sourceCopy: string[] = JSON.parse(readFileSync(new URL('./' + moduleName + '-copy.json', import.meta.url), 'utf8'));
    assert.ok(sourceCopy.length > 0);
    assert.equal(new Set(sourceCopy).size, sourceCopy.length);
    const missing = sourceCopy.filter(text => !Object.hasOwn(english, text));
    assert.deepEqual(missing, []);
  });
}

test('system translations preserve interpolation tokens and sentence fragment spacing', () => {
  for (const [source, translation] of Object.entries(english)) {
    const tokens = (text: string) => (text.match(/\{[^{}]+\}/g) ?? []).sort();
    assert.deepEqual(tokens(translation), tokens(source), 'Interpolation tokens differ: ' + source);
    assert.equal(translation.match(/^\s*/)?.[0], source.match(/^\s*/)?.[0], 'Leading whitespace differs: ' + source);
    assert.equal(translation.match(/\s*$/)?.[0], source.match(/\s*$/)?.[0], 'Trailing whitespace differs: ' + source);
    assert.ok(!translation.includes('\uFFFD'), 'Replacement character in translation: ' + source);
  }
  assert.equal(translate('en', 'Chương trình hoạt động') + ' ' + translate('en', 'như thế nào?'), 'How does the program work?');
  assert.equal(translate('en', 'Lấy lại quyền') + ' ' + translate('en', 'truy cập dễ dàng.'), 'Regain access with ease.');
  assert.equal(translate('en', 'Đang tạo bản sao lưu…'), 'Creating backup…');
  assert.equal(translate('en', 'https://…?code={trackingNumber}'), 'https://…?code={trackingNumber}');
  assert.equal(translate('en', 'Trong ứng dụng · Email chưa bật'), 'In app · Email not enabled');
});

test('shared system dictionary translates navigation and leaves authored text untouched', () => {
  assert.equal(translate('en', 'Trang chủ'), 'Home');
  assert.equal(translate('en', 'Đặt hộ Shopee'), 'Shopee ordering');
  assert.equal(translate('en', 'Tài khoản của tôi'), 'My account');
  assert.equal(translate('vi', 'Trang chủ'), 'Trang chủ');
  for (const text of ['Sản phẩm do khách hàng đặt tên', '<script>new content</script>', 'constructor', '__proto__', '']) {
    assert.equal(translate('en', text), text);
  }
  for (const [key, text] of Object.entries(english)) {
    assert.ok(key.trim().length > 0);
    assert.ok(text.trim().length > 0);
  }
});

test('preferences validate supported locale and theme without trusting stored values', () => {
  assert.equal(resolveLocale('en'), 'en');
  assert.equal(resolveLocale('vi'), 'vi');
  assert.equal(resolveLocale('en-US'), 'vi');
  assert.equal(resolveLocale(undefined), 'vi');
  assert.equal(resolveTheme('light'), 'light');
  assert.equal(resolveTheme('dark'), 'dark');
  assert.equal(resolveTheme('javascript:alert(1)'), 'dark');
});

function bootstrap(cookie: string, stored: string | null, failStorage = false) {
  const root = { dataset: { theme: 'dark' } };
  const document = { documentElement: root, cookie };
  runInNewContext(preferencesBootstrapScript, {
    document, location: { protocol: 'https:' },
    window: { localStorage: { getItem: () => { if (failStorage) throw Error('blocked'); return stored; } } },
  });
  return { root, cookie: document.cookie };
}

test('head bootstrap honors SSR cookie over stale local storage before hydration', () => {
  assert.equal(bootstrap('site-theme=light', 'dark').root.dataset.theme, 'light');
  assert.equal(bootstrap('another=value; site-theme=dark; site-locale=en', 'light').root.dataset.theme, 'dark');
  assert.equal(bootstrap('site-theme=light', null, true).root.dataset.theme, 'light');
});

test('head bootstrap migrates a legacy saved preference and tolerates blocked storage', () => {
  const saved = bootstrap('', 'light');
  assert.equal(saved.root.dataset.theme, 'light');
  assert.ok(saved.cookie.startsWith('site-theme=light; Path=/;'));
  assert.match(saved.cookie, /SameSite=Lax; Secure$/);
  assert.equal(bootstrap('', 'unexpected').root.dataset.theme, 'dark');
  assert.equal(bootstrap('', null, true).root.dataset.theme, 'dark');
});
