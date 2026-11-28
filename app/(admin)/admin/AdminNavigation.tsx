'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { AdminPermission } from '@/lib/admin/rbac';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './admin-frame.module.css';

type Entry = { label: string; href: string; permission?: AdminPermission; bootstrapOnly?: boolean };
type Group = { label: string; icon: string; children: Entry[] };
const overview: Entry[] = [
  { label: 'Tổng quan', href: '/admin', permission: 'dashboard.read' },
];
const sections: { title: string; groups: Group[] }[] = [
  { title: 'Kinh doanh', groups: [
    { label: 'Đơn hàng', icon: 'orders', children: [{ label: 'Đơn đặt Shopee', href: '/admin/shopee-orders', permission: 'requests.read' }, { label: 'Quản lý mã voucher', href: '/admin/shopee-vouchers', permission: 'inventory.write' }, { label: 'Yêu cầu dịch vụ', href: '/admin/requests', permission: 'requests.read' }] },
    { label: 'Sản phẩm', icon: 'products', children: [{ label: 'Sản phẩm', href: '/admin/products', permission: 'commerce.read' }] },
    { label: 'Gói / thời hạn tài khoản', icon: 'subscriptions', children: [{ label: 'Gói / thời hạn tài khoản', href: '/admin/subscriptions', permission: 'commerce.read' }] },
    { label: 'Thanh toán & Đối soát', icon: 'payments', children: [{ label: 'Giao dịch thanh toán', href: '/admin/payments', permission: 'commerce.read' }] },
  ] },
  { title: 'Khách hàng', groups: [
    { label: 'Tài khoản khách hàng', icon: 'people', children: [{ label: 'Danh sách khách hàng', href: '/admin/customers', permission: 'customers.read' }] },
    { label: 'Bảo hành & Hoàn tiền', icon: 'shield', children: [{ label: 'Yêu cầu sau bán', href: '/admin/warranties', permission: 'commerce.read' }] },
    { label: 'Hỗ trợ khách hàng', icon: 'support', children: [{ label: 'Phiếu hỗ trợ', href: '/admin/support', permission: 'support.read' }, { label: 'Yêu cầu quyền dữ liệu', href: '/admin/privacy', permission: 'privacy.read' }] },
    { label: 'Giới thiệu bạn bè', icon: 'people', children: [{ label: 'Quản lý hoa hồng', href: '/admin/referrals', permission: 'referrals.read' }] },
  ] },
  { title: 'Vận hành', groups: [
    { label: 'Nhà vận chuyển', icon: 'shipping', children: [{ label: 'Đối tác vận chuyển', href: '/admin/shipping', permission: 'carriers.read' }] },
    { label: 'Voucher & Khuyến mãi', icon: 'tag', children: [{ label: 'Quản lý khuyến mãi', href: '/admin/promotions', permission: 'promotions.read' }] },
    { label: 'Quản lý nội dung', icon: 'document', children: [{ label: 'Nội dung cửa hàng', href: '/admin/content', permission: 'content.read' }] },
    { label: 'Thông báo hệ thống', icon: 'bell', children: [{ label: 'Quản lý thông báo', href: '/admin/notifications', permission: 'notifications.read' }] },
  ] },
  { title: 'Hệ thống', groups: [
    { label: 'Quản lý kho tri thức', icon: 'document', children: [{ label: 'Quản lý kho tri thức', href: '/admin/knowledge', permission: 'content.read' }] },
    { label: 'Nhân sự & Phân quyền', icon: 'people', children: [{ label: 'Quản lý nhân sự', href: '/admin/staff', bootstrapOnly: true }] },
    { label: 'Nhật ký hoạt động', icon: 'document', children: [{ label: 'Nhật ký vận hành', href: '/admin/audit', permission: 'audit.read' }] },
    { label: 'Sao lưu & Khôi phục', icon: 'database', children: [{ label: 'Quản lý sao lưu', href: '/admin/backups', bootstrapOnly: true }] },
    { label: 'Cài đặt hệ thống', icon: 'settings', children: [{ label: 'Thiết lập cửa hàng', href: '/admin/settings', permission: 'settings.read' }] },
  ] },
];
const allowed = (entry: Entry, permissions: readonly AdminPermission[], isBootstrap: boolean) => isBootstrap || (!entry.bootstrapOnly && (!entry.permission || permissions.includes(entry.permission)));
export function getAdminDestinations(permissions: readonly AdminPermission[], isBootstrap: boolean) {
  return [...overview, ...sections.flatMap(section => section.groups.flatMap(group => group.children.map(entry => ({ ...entry, label: group.children.length === 1 ? group.label : entry.label }))))].filter(entry => allowed(entry, permissions, isBootstrap));
}
function Icon({ name }: { name: string }) {
  const paths = name === 'home' ? <path d="m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8"/> : name === 'report' ? <path d="M4 21V11h4v10M10 21V3h4v18m2 0V7h4v14"/> : name === 'products' ? <path d="m12 3 9 5v9l-9 5-9-5V8l9-5Zm0 10v9M3 8l9 5 9-5M7 5l9 5"/> : name === 'people' ? <><circle cx="9" cy="7" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M17 4a3 3 0 0 1 0 6m1 5a5 5 0 0 1 3 4v2"/></> : name === 'shipping' ? <><path d="M3 6h11v12H3zM14 10h4l3 4v4h-7"/><circle cx="7" cy="19" r="2"/><circle cx="18" cy="19" r="2"/></> : name === 'subscriptions' ? <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 11h18m-13 5h3"/></> : name === 'payments' ? <><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M7 15h4"/></> : name === 'shield' ? <><path d="m12 3 8 3v6c0 4-3 7-8 9-5-2-8-5-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></> : name === 'bell' ? <path d="M6 9a6 6 0 0 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8m7 12h-2"/> : name === 'settings' ? <><path d="m9 3-1 3-3 1v4l-2 2 2 4 3-1 3 2v3h4l1-3 3-1v-4l2-2-2-4-3 1-3-2V3Z"/><circle cx="12" cy="12" r="3"/></> : name === 'database' ? <><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 10c0 4 16 4 16 0M4 15c0 4 16 4 16 0"/></> : name === 'tag' ? <><path d="m3 3 9 1 9 9-8 8-9-9-1-9Z"/><circle cx="8" cy="8" r="1"/></> : name === 'document' ? <path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 16h8"/> : name === 'support' ? <path d="M4 13a8 8 0 0 1 16 0M4 13v5h4v-6H4m16 1v5h-4v-6h4m-4 9h-4"/> : <><path d="M3 3h2l2 12h11l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
}
export default function AdminNavigation({ permissions = [], isBootstrap = false, collapsed = false, onNavigate }: { permissions?: readonly AdminPermission[]; isBootstrap?: boolean; collapsed?: boolean; onNavigate?: () => void }) {
  const path = usePathname(); const { t } = usePreferences();
  const visible = (entry: Entry) => allowed(entry, permissions, isBootstrap);
  const active = (entry: Entry) => path === entry.href || (entry.href === '/admin/products' && path === '/admin/inventory') || (entry.href !== '/admin' && path.startsWith(entry.href + '/'));
  return <nav className={styles.adminNav} aria-label={t('Điều hướng quản trị')}>
    <div className={styles.overviewLinks}>{overview.filter(visible).map((entry, index) => <Link className={active(entry) ? styles.activeNavLink : undefined} href={entry.href} key={entry.href} title={collapsed ? t(entry.label) : undefined} aria-label={t(entry.label)} aria-current={active(entry) ? 'page' : undefined} onClick={onNavigate}><Icon name={index ? 'report' : 'home'}/><span className={styles.navLabel}>{t(entry.label)}</span></Link>)}</div>
    {sections.map(section => ({ ...section, groups: section.groups.map(group => ({ ...group, children: group.children.filter(visible) })).filter(group => group.children.length) })).filter(section => section.groups.length).map(section => <section className={styles.navSection} key={section.title}><h2>{t(section.title)}</h2>{section.groups.map(group => {
      const selected = group.children.some(active);
      if (group.children.length === 1) return <Link key={group.label} href={group.children[0].href} className={selected ? styles.activeNavLink : undefined} aria-label={t(group.label)} title={collapsed ? t(group.label) : undefined} aria-current={selected ? 'page' : undefined} onClick={onNavigate}><Icon name={group.icon}/><span className={styles.navLabel}>{t(group.label)}</span></Link>;
      return collapsed ? <div className={styles.compactGroup} key={group.label}><Link href={group.children[0].href} title={t(group.label)} aria-label={t(group.label)} onClick={onNavigate} className={selected ? styles.activeNavLink : undefined}><Icon name={group.icon}/></Link><div className={styles.compactFlyout}><strong>{t(group.label)}</strong>{group.children.map(entry => <Link key={entry.href} href={entry.href} aria-current={active(entry) ? 'page' : undefined} onClick={onNavigate}>{t(entry.label)}</Link>)}</div></div> : <details key={group.label + ':' + selected} className={styles.navGroup} open={selected}><summary className={selected ? styles.activeGroup : undefined}><Icon name={group.icon}/><span className={styles.navLabel}>{t(group.label)}</span><span className={styles.chevron} aria-hidden="true">⌄</span></summary><div className={styles.subNav}>{group.children.map(entry => <Link href={entry.href} key={entry.href} className={active(entry) ? styles.activeNavLink : undefined} aria-current={active(entry) ? 'page' : undefined} onClick={onNavigate}>{t(entry.label)}</Link>)}</div></details>;
    })}</section>)}
  </nav>;
}
