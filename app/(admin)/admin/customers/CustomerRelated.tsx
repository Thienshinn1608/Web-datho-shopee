'use client';

import { useEffect, useState } from 'react';
import type { CommerceClaim, CommerceSubscription } from '@/lib/commerce/types';
import type { TicketAdminPage } from '@/lib/support/types';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './customers.module.css';

export default function CustomerRelated({ userId, view, canReadCommerce, canReadSupport }: { userId: string; view: 'subscriptions' | 'warranties' | 'support'; canReadCommerce: boolean; canReadSupport: boolean }) {
  const { t, locale } = usePreferences();
  const [commerce, setCommerce] = useState<{ claims: CommerceClaim[]; subscriptions: CommerceSubscription[] } | null>(null);
  const [tickets, setTickets] = useState<TicketAdminPage | null>(null);
  const [revision, setRevision] = useState(0), [settled, setSettled] = useState(''), [error, setError] = useState('');
  const allowed = view === 'support' ? canReadSupport : canReadCommerce;
  const key = [userId, view, revision].join(':');
  const loading = allowed && key !== settled;
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    const url = view === 'support' ? '/api/admin/tickets?' + new URLSearchParams({ userId, pageSize: '10' }) : '/api/admin/commerce';
    void fetch(url, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Không thể tải lịch sử khách hàng.');
      if (!controller.signal.aborted) { if (view === 'support') setTickets(result); else setCommerce(result); setError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Không thể tải lịch sử khách hàng.'); }).finally(() => { if (!controller.signal.aborted) setSettled(key); });
    return () => controller.abort();
  }, [userId, view, revision, key, allowed]);
  if (!allowed) return <div className={styles.overview}><p className={styles.notice}>{t('Cần quyền xem phân hệ tương ứng để mở lịch sử này.')}</p></div>;
  if (loading) return <p role="status">{t('Đang tải lịch sử khách hàng…')}</p>;
  if (error) return <div className={styles.error} role="alert">{t(error)}<button onClick={() => setRevision(value => value + 1)}>{t('Thử lại')}</button></div>;
  const subscriptions = commerce?.subscriptions.filter(item => item.userId === userId) || [];
  const claims = commerce?.claims.filter(item => item.userId === userId) || [];
  const date = (value: string) => new Date(value).toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN');
  return <div className={styles.orderHistory}>
    {view === 'subscriptions' && <><h3>{t('Thuê bao của khách hàng')}</h3>{subscriptions.length ? <ul>{subscriptions.map(item => <li key={item.id}><strong>{item.productName}</strong><p>{t(item.status === 'active' ? 'Đang hoạt động' : item.status === 'expired' ? 'Đã hết hạn' : 'Đã hủy')}</p><span>{date(item.startsAt)} – {date(item.endsAt)}</span><a className={styles.relatedLink} href={'/admin/subscriptions?customer=' + encodeURIComponent(userId)}>{t('Mở quản lý thuê bao')}</a></li>)}</ul> : <p>{t('Khách hàng chưa có thuê bao.')}</p>}</>}
    {view === 'warranties' && <><h3>{t('Bảo hành & hoàn tiền sản phẩm số')}</h3>{claims.length ? <ul>{claims.map(item => <li key={item.id}><strong>{t(item.kind === 'warranty' ? 'Bảo hành' : 'Hoàn tiền')} · #{item.orderId.slice(0, 8)}</strong><p>{item.reason}</p><span>{t(({ open: 'Mới tiếp nhận', rejected: 'Đã từ chối', replaced: 'Đã thay thế', refund_approved: 'Đã duyệt, chờ ghi nhận hoàn', refunded: 'Đã ghi nhận hoàn tiền' })[item.status])}</span><small>{date(item.createdAt)}</small></li>)}</ul> : <p>{t('Chưa có yêu cầu cho sản phẩm số.')}</p>}<a className={styles.relatedLink} href={'/admin/warranties?customer=' + encodeURIComponent(userId)}>{t('Xem tất cả hồ sơ, gồm đơn đặt hộ')}</a></>}
    {view === 'support' && <><h3>{t('Yêu cầu hỗ trợ của khách hàng')}</h3>{tickets?.items.length ? <><ul>{tickets.items.map(item => <li key={item.id}><strong>{item.subject}</strong><p>{t(({ open: 'Mới tiếp nhận', in_progress: 'Đang xử lý', waiting_customer: 'Chờ khách phản hồi', resolved: 'Đã giải quyết', closed: 'Đã đóng' })[item.status])}</p><span>{date(item.updatedAt)}</span><a className={styles.relatedLink} href={'/admin/support?ticket=' + encodeURIComponent(item.id)}>{t('Mở hội thoại hỗ trợ')}</a></li>)}</ul>{tickets.total > tickets.items.length && <p className={styles.notice}>{t('Đang hiển thị 10 yêu cầu gần nhất.')}</p>}</> : <p>{t('Khách hàng chưa gửi yêu cầu hỗ trợ.')}</p>}</>}
  </div>;
}
