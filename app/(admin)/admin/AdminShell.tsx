'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AdminPermission } from '@/lib/admin/rbac';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import LanguageSwitcher from '@/app/_components/layout/LanguageSwitcher';
import ThemeToggle from '@/app/_components/layout/ThemeToggle';
import { useRouteMotion } from '@/app/_components/layout/use-route-motion';
import AdminNavigation, { getAdminDestinations } from './AdminNavigation';
import LogoutButton from './LogoutButton';
import styles from './admin-frame.module.css';

function subscribeCollapse(change: () => void) { window.addEventListener('storage', change); window.addEventListener('admin-sidebar-change', change); return () => { window.removeEventListener('storage', change); window.removeEventListener('admin-sidebar-change', change); }; }
function collapsedSnapshot() { try { return window.localStorage.getItem('admin-sidebar-collapsed') === 'true'; } catch { return false; } }
function subscribeMobile(change: () => void) { const media = window.matchMedia('(max-width: 960px)'); media.addEventListener('change', change); return () => media.removeEventListener('change', change); }
function mobileSnapshot() { return window.matchMedia('(max-width: 960px)').matches; }
function Icon({ kind }: { kind: 'menu' | 'close' | 'collapse' | 'bell' | 'store' | 'search' | 'grid' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === 'menu' ? <path d="M4 6h16M4 12h16M4 18h16"/> : kind === 'close' ? <path d="m6 6 12 12M18 6 6 18"/> : kind === 'collapse' ? <><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18m7-13-4 4 4 4"/></> : kind === 'bell' ? <path d="M6 9a6 6 0 0 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8m7 12h-2"/> : kind === 'search' ? <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></> : kind === 'grid' ? <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></> : <><path d="m4 8 2 13h12l2-13H4Z"/><path d="M8 9V7a4 4 0 0 1 8 0v2"/></>}</svg>;
}
const normalized = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().replaceAll('đ', 'd');
export default function AdminShell({ children, title, subtitle, name, permissions, isBootstrap }: { children: ReactNode; title: string; subtitle: string; name: string; permissions: readonly AdminPermission[]; isBootstrap: boolean }) {
  const { t } = usePreferences(); const router = useRouter();
  const displayName = isBootstrap && name === 'Quản trị viên gốc' ? t('Quản trị viên gốc') : name || t('Quản trị viên');
  const collapsed = useSyncExternalStore(subscribeCollapse, collapsedSnapshot, () => false);
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState(''); const [searchOpen, setSearchOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null); const menuButton = useRef<HTMLButtonElement>(null);
  const profileMenu = useRef<HTMLDetailsElement>(null);
  const routeContent = useRouteMotion<HTMLElement>();
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !profileMenu.current?.contains(event.target)) profileMenu.current?.removeAttribute('open');
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && profileMenu.current?.open) {
        profileMenu.current.removeAttribute('open');
        profileMenu.current.querySelector('summary')?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, []);
  const compact = collapsed && !mobile;
  const destinations = getAdminDestinations(permissions, isBootstrap);
  const results = (search.trim() ? destinations.filter(entry => normalized(t(entry.label)).includes(normalized(search)) || normalized(entry.label).includes(normalized(search))) : destinations).slice(0, 7);
  useEffect(() => {
    if (!mobile || !mobileOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : menuButton.current;
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const focusables = () => Array.from(sidebar.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),summary,[tabindex="0"]') || []).filter(element => element.getClientRects().length > 0);
    focusables()[0]?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { setMobileOpen(false); event.preventDefault(); }
      if (event.key !== 'Tab') return;
      const elements = focusables(); const first = elements[0]; const last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [mobile, mobileOpen]);
  function toggleCollapsed() { try { window.localStorage.setItem('admin-sidebar-collapsed', String(!collapsed)); window.dispatchEvent(new Event('admin-sidebar-change')); } catch { /* Navigation remains available without browser storage. */ } }
  return <div className={'admin-layout ' + styles.adminFrame} data-collapsed={compact} data-drawer-open={mobileOpen}>
    <a className={styles.skipLink} href="#admin-content">{t('Chuyển đến nội dung')}</a>
    {mobile && mobileOpen && <button className={styles.backdrop} type="button" onClick={() => setMobileOpen(false)} aria-label={t('Đóng điều hướng quản trị')}/>}
    <aside ref={sidebar} className={'admin-sidebar ' + styles.sidebar} id="admin-sidebar" role={mobile ? 'dialog' : undefined} aria-modal={mobile && mobileOpen ? true : undefined} aria-label={t('Điều hướng quản trị')} inert={mobile && !mobileOpen}>
      <div className={styles.brandRow}><Link className={styles.adminBrand} href="/admin" title={compact ? 'ThienStore Admin' : undefined} onClick={() => setMobileOpen(false)}><span className={styles.brandMark}><Icon kind="store"/></span><span className={styles.brandName}>ThienStore <b>Admin</b></span></Link><button className={styles.mobileClose} type="button" onClick={() => setMobileOpen(false)} aria-label={t('Đóng điều hướng quản trị')}><Icon kind="close"/></button></div>
      <AdminNavigation permissions={permissions} isBootstrap={isBootstrap} collapsed={compact} onNavigate={() => setMobileOpen(false)}/>
      <div className={styles.sidebarBottom}><Link href="/" target="_blank" rel="noopener noreferrer" title={compact ? t('Mở cửa hàng') : undefined} aria-label={t('Mở cửa hàng')}><Icon kind="store"/><span>{t('Mở cửa hàng')}</span></Link></div>
    </aside>
    <main ref={routeContent} className="admin-main" id="admin-content" tabIndex={-1} data-ui-page data-ui-route-motion>
      <header className={styles.topbar}><div className={styles.topbarStart}><button ref={menuButton} className={styles.menuButton} type="button" onClick={() => mobile ? setMobileOpen(true) : toggleCollapsed()} aria-label={t(mobile ? 'Mở điều hướng quản trị' : compact ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng')} aria-expanded={mobile ? mobileOpen : !compact} aria-controls="admin-sidebar"><Icon kind="menu"/></button><form className={styles.headerSearch} role="search" aria-label={t('Tìm chức năng quản trị')} onSubmit={event => { event.preventDefault(); if (results[0]) { router.push(results[0].href); setSearchOpen(false); setSearch(''); } }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }} onKeyDown={event => { if (event.key === 'Escape') setSearchOpen(false); }}><Icon kind="search"/><input type="search" aria-controls={searchOpen ? 'admin-module-results' : undefined} value={search} maxLength={120} placeholder={t('Tìm chức năng quản trị…')} aria-label={t('Tìm chức năng quản trị')} onChange={event => { setSearch(event.target.value); setSearchOpen(true); }} onFocus={() => setSearchOpen(true)}/>{searchOpen && <nav id="admin-module-results" className={styles.searchResults} data-ui-overlay aria-label={t('Kết quả tìm chức năng')}>{results.length ? results.map(entry => <Link key={entry.href} href={entry.href} onClick={() => { setSearchOpen(false); setSearch(''); }}>{t(entry.label)}<span aria-hidden="true">↗</span></Link>) : <p>{t('Không có chức năng phù hợp.')}</p>}</nav>}</form></div><div className={styles.topbarActions}><LanguageSwitcher/><ThemeToggle/>{(isBootstrap || permissions.includes('notifications.read')) && <Link className={styles.iconButton} href="/admin/notifications" aria-label={t('Thông báo hệ thống')} title={t('Thông báo hệ thống')}><Icon kind="bell"/></Link>}<details ref={profileMenu} className={styles.identityMenu}><summary aria-label={t('Tài khoản quản trị')}><span className={styles.adminAvatar} aria-hidden="true">{name.trim().charAt(0).toLocaleUpperCase() || 'A'}</span><span className={styles.identityName}>{displayName}</span><span aria-hidden="true">⌄</span></summary><div className={styles.identityDropdown} data-ui-menu><strong>{displayName}</strong>{(isBootstrap || permissions.includes('settings.read')) && <Link href="/admin/settings">{t('Cài đặt hệ thống')}</Link>}<Link href="/">{t('Mở cửa hàng')}</Link><div className={styles.profileLogout}><LogoutButton/></div></div></details></div></header>
      <div className="admin-main-head"><div className={styles.pageHeading}><span className={styles.pageHeadingIcon}><Icon kind="grid"/></span><div><h1>{t(title)}</h1><p>{t(subtitle)}</p></div></div></div>{children}
    </main>
  </div>;
}
