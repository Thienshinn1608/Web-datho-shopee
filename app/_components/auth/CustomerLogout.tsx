'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export default function CustomerLogout() {
  const { t } = usePreferences();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function logout() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/user/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Chưa thể đăng xuất. Vui lòng thử lại.');
      router.replace('/'); router.refresh();
    } catch { setError('Chưa thể đăng xuất. Vui lòng thử lại.'); setBusy(false); }
  }
  return <><button type="button" className="customer-logout" disabled={busy} onClick={logout} title={t('Đăng xuất')} aria-label={t('Đăng xuất')}>{t(busy ? 'Đang đăng xuất…' : 'Đăng xuất')}</button>{error && <p role="alert">{t(error)}</p>}</>;
}
