'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import type { ReactNode } from 'react';
import type { ReferralLedgerEntry, ReferralMember } from '@/lib/referrals/types';
import { dateTime, money } from '@/app/_components/commerce/client';
import styles from './referrals.module.css';

export function ReferralIcon({ name }: { name: 'people' | 'wallet' | 'coins' | 'percent' | 'copy' | 'share' | 'cart' | 'refresh' | 'policy' }) {
  const paths: Record<typeof name, ReactNode> = {
    people: <><circle cx="9" cy="7" r="3" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5v2" /></>,
    wallet: <><path d="M20 8V5H6a3 3 0 0 0 0 6h15v10H6a3 3 0 0 1-3-3V8" /><path d="M21 14h-5v4h5" /></>,
    coins: <><ellipse cx="10" cy="5" rx="7" ry="3" /><path d="M3 5v4c0 4 14 4 14 0V5M3 9v4c0 2 5 4 10 3m4-4c3 0 5 1 5 3s-2 3-5 3-5-1-5-3 2-3 5-3Zm-5 3v4c0 4 10 4 10 0v-4" /></>,
    percent: <><path d="m5 20 14-16" /><circle cx="6" cy="6" r="3" /><circle cx="18" cy="18" r="3" /></>,
    copy: <><rect x="8" y="7" width="12" height="15" rx="2" /><path d="M16 3H4v15" /></>,
    share: <><circle cx="18" cy="4" r="3" /><circle cx="5" cy="12" r="3" /><circle cx="18" cy="20" r="3" /><path d="m8 10 7-4M8 14l7 4" /></>,
    cart: <><path d="M2 3h3l3 13h11l3-10H6M9 21h.01M18 21h.01" /></>,
    refresh: <><path d="M20 7a9 9 0 1 0 1 9M20 2v6h-6" /></>,
    policy: <><path d="m12 2 9 4v6c0 6-9 10-9 10S3 18 3 12V6l9-4Z" /><path d="m8 12 3 3 5-6" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function ReferralStat({ icon, label, value, help, accent = false }: { icon: Parameters<typeof ReferralIcon>[0]['name']; label: string; value: ReactNode; help?: string; accent?: boolean }) {
  const { t } = usePreferences();
  return <div className={styles.stat} data-accent={accent}><span className={styles.icon}><ReferralIcon name={icon} /></span><div><span>{t(label)}</span><strong>{value}</strong>{help && <small>{help}</small>}</div></div>;
}

export function MemberStatus({ status }: { status: ReferralMember['status'] }) {
  const { t } = usePreferences();
  return <span className={styles.badge} data-status={status}>{({ active: t("Đang hoạt động"), suspended: t("Tạm khóa"), closed: t("Đã đóng") })[status]}</span>;
}

export function ReferralPagination({ page, pages, loading, onChange, label }: { page: number; pages: number; loading: boolean; onChange(page: number): void; label: string }) {
  const { t } = usePreferences();
  return <nav className={styles.pagination} aria-label={t(label)}><button type="button" disabled={loading || page <= 1} onClick={() => onChange(page - 1)}>{t("Trước")}</button><span>{t("Trang")} {page} / {Math.max(1, pages)}</span><button type="button" disabled={loading || page >= pages} onClick={() => onChange(page + 1)}>{t("Sau")}</button></nav>;
}

const ledgerLabels: Record<ReferralLedgerEntry['kind'], string> = { pending: 'Hoa hồng chờ đối soát', release: 'Hoa hồng được sử dụng', reverse_pending: 'Đảo hoa hồng chờ', reverse_available: 'Đảo hoa hồng khả dụng', spend: 'Dùng cho đơn hàng', spend_refund: 'Hoàn vào số dư' };
export function ReferralLedger({ items }: { items: ReferralLedgerEntry[] }) {
  const { t, locale } = usePreferences();
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={t("Sổ giao dịch hoa hồng")}><table className={styles.table}><thead><tr><th>{t("Thời gian")}</th><th>{t("Nội dung")}</th><th>{t("Chờ đối soát")}</th><th>{t("Số dư khả dụng")}</th></tr></thead><tbody>{items.map(item => <tr key={item.id}><td><time dateTime={item.createdAt}>{dateTime(item.createdAt, locale)}</time></td><td>{t(ledgerLabels[item.kind])}</td><td className={item.pendingAmount > 0 ? styles.positive : undefined}>{item.pendingAmount > 0 ? '+' : ''}{money(item.pendingAmount, locale)}</td><td className={item.availableAmount > 0 ? styles.positive : undefined}>{item.availableAmount > 0 ? '+' : ''}{money(item.availableAmount, locale)}</td></tr>)}</tbody></table></div>;
}

export async function referralRequest<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) window.location.assign(url.startsWith('/api/admin/') ? '/admin/login' : '/dang-nhap?next=' + encodeURIComponent(window.location.pathname));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Chưa thể xử lý chương trình giới thiệu. Vui lòng thử lại.'), { status: response.status });
  return data as T;
}

export function percent(bps: number, locale: 'vi' | 'en' = 'vi') { return (bps / 100).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN', { maximumFractionDigits: 2 }) + '%'; }
