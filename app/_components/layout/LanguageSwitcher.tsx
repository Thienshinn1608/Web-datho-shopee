'use client';

import { usePreferences } from './PreferencesProvider';

export default function LanguageSwitcher() {
  const { locale, setLocale, t } = usePreferences();
  return <label className="language-switcher">
    <span className="language-switcher-content" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18Z"/></svg>
      <span>{locale.toUpperCase()}</span>
      <svg className="language-switcher-caret" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4"/></svg>
    </span>
    <select aria-label={t('Chọn ngôn ngữ')} value={locale} onChange={event => setLocale(event.target.value === 'en' ? 'en' : 'vi')}>
      <option value="vi">VI</option><option value="en">EN</option>
    </select>
  </label>;
}
