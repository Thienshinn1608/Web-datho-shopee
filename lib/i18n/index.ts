import { english } from './messages.ts';

export type Locale = 'vi' | 'en';
export type Theme = 'dark' | 'light';
export const localeCookie = 'site-locale';
export const themeCookie = 'site-theme';
export const defaultLocale: Locale = 'vi';
export const defaultTheme: Theme = 'dark';

export function resolveLocale(value: unknown): Locale {
  return value === 'en' ? 'en' : defaultLocale;
}

export function resolveTheme(value: unknown): Theme {
  return value === 'light' ? 'light' : defaultTheme;
}

/** Translate only explicitly registered interface text. Never transform CMS/user data. */
export function translate(locale: Locale, vietnamese: string): string {
  return locale === 'en' && Object.hasOwn(english, vietnamese)
    ? english[vietnamese as keyof typeof english]
    : vietnamese;
}

export function translator(locale: Locale) {
  return (vietnamese: string) => translate(locale, vietnamese);
}
