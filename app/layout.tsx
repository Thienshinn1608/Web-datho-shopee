import {localizeMetadata} from '@/lib/i18n/server';
import './_styles/globals.css';
import './_styles/mobile-polish.css';
import './_styles/commerce.css';
import './_styles/thienstore.css';
import './_styles/preferences.css';
import './_styles/interactions.css';
import localFont from 'next/font/local';
import MotionEffects from './_components/layout/MotionEffects';
import PreferencesProvider from './_components/layout/PreferencesProvider';
import { getServerPreferences } from '@/lib/i18n/server';
import { preferencesBootstrapScript } from '@/lib/i18n/bootstrap';

const sourceSans = localFont({
  src: [
    { path: '../public/fonts/source-sans-3/SourceSans3VF-Upright.woff2', weight: '200 900', style: 'normal' },
    { path: '../public/fonts/source-sans-3/SourceSans3VF-Italic.woff2', weight: '200 900', style: 'italic' },
  ],
  variable: '--font-source-sans',
  display: 'swap',
  fallback: ['Segoe UI', 'Arial'],
});

export async function generateMetadata() {
  return localizeMetadata({
  title: 'ThienStore',
  description: 'Mua tài khoản và theo dõi dịch vụ đặt hộ Shopee tại ThienStore.',
  icons: { icon: '/brand-logo-icon.png' },
});
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { locale, theme } = await getServerPreferences();
  return <html lang={locale} data-theme={theme} className={sourceSans.variable} suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: preferencesBootstrapScript }} />
    </head>
    <body><PreferencesProvider initialLocale={locale} initialTheme={theme}><MotionEffects />{children}</PreferencesProvider></body>
  </html>;
}
