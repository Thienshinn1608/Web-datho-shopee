'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePreferences } from './PreferencesProvider';
import type { StorefrontUser } from './StorefrontFrame';
import styles from './CustomerSidebar.module.css';

function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    home: <><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/></>,
    accounts: <><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M6 16c0-3 6-3 6 0m3-7h3m-3 4h3"/></>,
    bag: <><path d="M4 8h16l1 13H3L4 8Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/></>,
    box: <><path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5m-9 5v8"/></>,
    shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></>,
    support: <><path d="M4 13a8 8 0 0 1 16 0M4 13v7h4v-8H5m15 1v7h-4v-8h3M16 22h-4"/></>,
    users: <><circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 2 4v2"/></>,
    close: <path d="m6 6 12 12M6 18 18 6"/>,
    chevron: <path d="m9 5 7 7-7 7"/>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function CustomerSidebar({ user, collapsed, mobileOpen, onMobileClose, returnFocus, desktopVisible = true }: {
  desktopVisible?: boolean;
  user: StorefrontUser | null; collapsed: boolean;
  mobileOpen: boolean; onMobileClose: () => void; returnFocus: () => void;
}) {
  const { t } = usePreferences();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const orderType = searchParams.get('type');
  const [ordersOpen, setOrdersOpen] = useState(pathname !== '/');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (mobileOpen && !dialog.current?.open) dialog.current?.showModal();
    else if (!mobileOpen && dialog.current?.open) dialog.current.close();
  }, [mobileOpen]);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [mobileOpen]);
  function brand(rail = false) {
    return <Link href="/" className={styles.brand} aria-label={t('ThienStore - trang chủ')} onClick={onMobileClose}>
      <svg viewBox="0 0 36 40" aria-hidden="true"><path d="M6 13h24l3 23H3l3-23Z" fill="currentColor"/><path d="M11 14V9a7 7 0 0 1 14 0v5" fill="none" stroke="currentColor" strokeWidth="3"/><text x="18" y="29" textAnchor="middle" fill="#fff" fontFamily="system-ui,sans-serif" fontWeight="800" fontSize="13.5" letterSpacing="-0.5">TS</text></svg>
      {!rail && <span>Thien<em>Store</em></span>}
    </Link>;
  }
  function item(href: string, label: string, icon: string, active: boolean, rail: boolean) {
    const current = active && (rail || href !== '/don-hang' || !orderType);
    return <Link href={href} className={styles.item + (active ? ' ' + styles.active : '')} aria-current={current ? 'page' : undefined} aria-label={t(label)} title={rail ? t(label) : undefined} onClick={onMobileClose}><Icon name={icon}/><span className={styles.label}>{t(label)}</span></Link>;
  }
  function content(rail = false, suffix = '-desktop') {
    return <>
      <nav className={styles.nav} aria-label={t('Điều hướng chính')}>
        {!rail && <span className={styles.sectionLabel}>{t('Cửa hàng')}</span>}
        {item('/', 'Trang chủ', 'home', pathname === '/', rail)}
        {item('/san-pham', 'Mua tài khoản', 'accounts', pathname.startsWith('/san-pham') || pathname === '/tai-khoan-moi', rail)}
        {item('/dat-ho', 'Đặt hộ Shopee', 'bag', pathname === '/dat-ho', rail)}
        {rail ? <span className={styles.railDivider} aria-hidden="true" /> : <span className={styles.sectionLabel}>{t('Đơn hàng & tài khoản')}</span>}
        {item('/thue-bao', 'Tài khoản đang sử dụng', 'accounts', pathname === '/thue-bao', rail)}
        <div className={styles.group}>
          {rail ? item('/don-hang', 'Đơn hàng của tôi', 'box', pathname.startsWith('/don-hang') && orderType !== 'warranty', rail) : <button className={styles.item + ' ' + styles.groupToggle + (pathname.startsWith('/don-hang') && orderType !== 'warranty' ? ' ' + styles.active : '')} type="button" aria-expanded={ordersOpen} aria-controls={'order-navigation' + suffix} onClick={() => setOrdersOpen(open => !open)}><Icon name="box"/><span className={styles.label}>{t('Đơn hàng của tôi')}</span><span className={styles.groupChevron + (ordersOpen ? ' ' + styles.expanded : '')}><Icon name="chevron"/></span></button>}
          {!rail && ordersOpen && <div className={styles.children} id={'order-navigation' + suffix}><Link href="/don-hang" aria-current={pathname === '/don-hang' && !orderType ? 'page' : undefined} onClick={onMobileClose}>{t('Tất cả đơn hàng')}</Link><Link href="/don-hang?type=acc" aria-current={pathname === '/don-hang' && orderType === 'acc' ? 'page' : undefined} onClick={onMobileClose}>{t('Đơn tài khoản')}</Link><Link href="/don-hang?type=shopee" aria-current={pathname === '/don-hang' && orderType === 'shopee' ? 'page' : undefined} onClick={onMobileClose}>{t('Đơn Shopee')}</Link><Link href="/don-hang?type=tracking" aria-current={pathname === '/don-hang' && orderType === 'tracking' ? 'page' : undefined} onClick={onMobileClose}>{t('Theo dõi vận chuyển')}</Link></div>}
        </div>
        {item('/don-hang?type=warranty', 'Bảo hành & hoàn tiền', 'shield', pathname === '/don-hang' && orderType === 'warranty', rail)}
        {rail ? <span className={styles.railDivider} aria-hidden="true" /> : <span className={styles.sectionLabel}>{t('Tiện ích')}</span>}
        {item('/gioi-thieu', 'Giới thiệu bạn bè', 'users', pathname === '/gioi-thieu', rail)}
        {item('/ho-tro', 'Hỗ trợ', 'support', pathname === '/ho-tro', rail)}
      </nav>
      <div className={styles.bottom}>
        {user ? <Link href="/khach-hang" className={styles.userPanel} title={rail ? user.name : undefined} onClick={onMobileClose}><span className={styles.userIcon}><Icon name="user"/></span><span className={styles.userCopy}><strong>{user.name}</strong><small>{t('Tài khoản của bạn')}</small></span>{!rail && <span className={styles.userArrow} aria-hidden="true"><Icon name="chevron"/></span>}</Link> : <div className={styles.signInPanel}>{!rail && <><strong>{t('Chào mừng bạn!')}</strong><p>{t('Đăng nhập để xem đơn và nhận hỗ trợ.')}</p></>}<Link href="/dang-nhap" onClick={onMobileClose} aria-label={t('Đăng nhập')} title={rail ? t('Đăng nhập') : undefined}>{rail ? <Icon name="user"/> : t('Đăng nhập')}</Link>{!rail && <Link className={styles.register} href="/dang-ky" onClick={onMobileClose}>{t('Tạo tài khoản')}</Link>}</div>}
        {!rail && <p className={styles.railNote}>ThienStore · {t('Tài khoản & Shopee')}</p>}
      </div>
    </>;
  }
  return <>
    {desktopVisible && <aside id="storefront-desktop-navigation" className={styles.desktop + (collapsed ? ' ' + styles.collapsed : '')} aria-label={t('Điều hướng chính')}>
      <div className={styles.top}>{brand(collapsed)}</div>
      {content(collapsed)}
    </aside>}
    <dialog id="storefront-navigation" ref={dialog} className={styles.drawer} aria-label={t('Điều hướng chính')} onCancel={onMobileClose} onClose={() => { onMobileClose(); returnFocus(); }} onClick={event => { if (event.target === event.currentTarget) onMobileClose(); }}>
      <div className={styles.drawerTop}>{brand()}<button type="button" autoFocus onClick={onMobileClose} aria-label={t('Đóng menu')}><Icon name="close"/></button></div>{content(false, '-mobile')}
    </dialog>
  </>;
}
