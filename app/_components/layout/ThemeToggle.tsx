'use client';

import { usePreferences } from './PreferencesProvider';

export default function ThemeToggle() {
  const { theme, setTheme, t } = usePreferences();

  function toggleTheme() {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }

  return <button
    type="button"
    className="theme-toggle"
    aria-label={t(theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối')}
    title={t(theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối')}
    aria-pressed={theme === 'dark'}
    onClick={toggleTheme}
  >
    {theme === 'dark' ? <svg className="theme-toggle-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></svg> : <svg className="theme-toggle-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 15.3A8.7 8.7 0 1 1 8.7 3.3 6.8 6.8 0 0 0 20.7 15.3Z" /></svg>}
  </button>;
}
