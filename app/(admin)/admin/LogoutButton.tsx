'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
export default function LogoutButton() {
  const router = useRouter(); const { t } = usePreferences();
  const [pending, setPending] = useState(false); const [error, setError] = useState('');
  async function logout() {
    if (pending) return;
    setPending(true); setError('');
    try {
      const response = await fetch('/api/admin/logout', { method: 'POST' });
      if (!response.ok) throw new Error(t('Không thể đăng xuất. Vui lòng thử lại.'));
      router.replace('/admin/login'); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : t('Không thể đăng xuất.')); setPending(false); }
  }
  return <><button type="button" disabled={pending} onClick={() => void logout()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5H4v14h5m5-12 5 5-5 5m-6-5h11"/></svg><span>{pending ? t('Đang đăng xuất…') : t('Đăng xuất')}</span></button>{error && <p role="alert">{t(error)}</p>}</>;
}
