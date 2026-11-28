'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { usePreferences } from './PreferencesProvider';
import { useHeaderCount } from './useHeaderCount';
import { notificationsChangedEvent } from './notification-count';
const readCount = (data: { unread: number }) => data.unread;

export default function NotificationIndicator({ signedIn, className, badgeClassName, children }: { signedIn: boolean; className: string; badgeClassName: string; children: ReactNode }) {
  const { t } = usePreferences();
  const unread = useHeaderCount(signedIn, { url: '/api/notifications?pageSize=1', eventName: notificationsChangedEvent, storageKey: 'thienstore.notifications.updated', read: readCount, refreshMs: 60_000 });
  return <Link className={className} href="/thong-bao" aria-label={t('Thông báo và cập nhật đơn hàng') + (unread ? ': ' + unread + ' ' + t('thông báo chưa đọc') : '')} title={t('Thông báo')}>{children}{unread > 0 && <span className={badgeClassName} aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}</Link>;
}
