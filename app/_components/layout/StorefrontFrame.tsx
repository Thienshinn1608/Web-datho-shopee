'use client';

import { Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import CustomerSidebar from './CustomerSidebar';
import SiteHeader from './SiteHeader';
import { usePreferences } from './PreferencesProvider';
import { toggleSidebar, useSidebarCollapsed } from './sidebar-state';
import { useRouteMotion } from './use-route-motion';
import styles from './StorefrontFrame.module.css';

export type StorefrontUser = { name: string };
const subscribeMobile = (change: () => void) => { const media = window.matchMedia('(max-width: 900px)'); media.addEventListener('change', change); return () => media.removeEventListener('change', change); };
const mobileSnapshot = () => window.matchMedia('(max-width: 900px)').matches;

export default function StorefrontFrame({ user, children, footer, support }: {
  user: StorefrontUser | null;
  children: React.ReactNode;
  footer: React.ReactNode;
  support: React.ReactNode;
}) {
  const { t } = usePreferences();
  const pathname = usePathname();
  const home = pathname === '/';
  const authPage = ['/dang-nhap', '/dang-ky', '/quen-mat-khau'].includes(pathname);
  const collapsed = useSidebarCollapsed();
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const routeContent = useRouteMotion<HTMLDivElement>();
  if (authPage) return <>{children}{support}</>;
  return <div className={styles.frame + (home ? ' ' + styles.homeFrame : '') + (collapsed ? ' ' + styles.collapsed : '')}>
    <a href="#storefront-content" className={styles.skipLink}>{t('Chuyển đến nội dung')}</a>
    <div className={styles.workspace}>
    <Suspense fallback={null}><CustomerSidebar desktopVisible={!home} user={user} collapsed={collapsed} mobileOpen={navigationOpen} onMobileClose={() => setNavigationOpen(false)} returnFocus={() => navigationTrigger.current?.focus()} /></Suspense>
    <div className={styles.stage}>
      <SiteHeader home={home} signedIn={Boolean(user)} userName={user?.name} navigationMode={!home && !mobile ? 'sidebar' : 'drawer'} navigationOpen={!home && !mobile ? !collapsed : navigationOpen} onOpenNavigation={() => !home && !mobile ? toggleSidebar() : setNavigationOpen(true)} navigationButtonRef={navigationTrigger} />
      <div ref={routeContent} id="storefront-content" tabIndex={-1} className={styles.content} data-ui-page data-ui-route-motion>{children}</div>
    </div>
    </div>
    {footer}
    {support}
  </div>;
}
