'use client';

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { defaultLocale, defaultTheme, localeCookie, resolveLocale, resolveTheme, themeCookie, translate, type Locale, type Theme } from '@/lib/i18n';

type Preferences = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  t: (vietnamese: string) => string;
};

const PreferencesContext = createContext<Preferences | null>(null);

function getSnapshot() {
  return `${resolveLocale(document.documentElement.lang)}:${resolveTheme(document.documentElement.dataset.theme)}`;
}

function subscribe(changed: () => void) {
  const root = document.documentElement;
  const observer = new MutationObserver(changed);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'lang'] });
  function storageChanged(event: StorageEvent) {
    if (event.key === themeCookie) root.dataset.theme = resolveTheme(event.newValue);
    if (event.key === localeCookie) root.lang = resolveLocale(event.newValue);
    changed();
  }
  window.addEventListener('storage', storageChanged);
  return () => { observer.disconnect(); window.removeEventListener('storage', storageChanged); };
}

function persist(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* Preferences still work when storage is disabled. */ }
  document.cookie = `${key}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
}

export default function PreferencesProvider({ children, initialLocale = defaultLocale, initialTheme = defaultTheme }: { children: React.ReactNode; initialLocale?: Locale; initialTheme?: Theme }) {
  const router = useRouter();
  const serverSnapshot = useCallback(() => `${initialLocale}:${initialTheme}`, [initialLocale, initialTheme]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  const [localeValue, themeValue] = snapshot.split(':');
  const locale = resolveLocale(localeValue);
  const theme = resolveTheme(themeValue);
  const setLocale = useCallback((next: Locale) => {
    const value = resolveLocale(next);
    document.documentElement.lang = value;
    persist(localeCookie, value);
    router.refresh();
  }, [router]);
  const setTheme = useCallback((next: Theme) => {
    const value = resolveTheme(next);
    document.documentElement.dataset.theme = value;
    persist(themeCookie, value);
  }, []);
  const value = useMemo<Preferences>(() => ({ locale, setLocale, theme, setTheme, t: (text) => translate(locale, text) }), [locale, setLocale, theme, setTheme]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): Preferences {
  const preferences = useContext(PreferencesContext);
  if (!preferences) throw new Error('usePreferences must be used within PreferencesProvider.');
  return preferences;
}

/** Opt-in translation for system copy rendered inside a Server Component. */
export function TranslatedText({ children }: { children: string }) {
  return usePreferences().t(children);
}
