'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useState } from 'react';

export default function ClaimRequest() {
  const { t } = usePreferences();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const id = new FormData(event.currentTarget).get('id');
    try {
      const response = await fetch('/api/user/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      window.location.reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không thể liên kết yêu cầu."); setBusy(false); }
  }
  return <form className="claim-form" onSubmit={submit}><label>{t("Mã yêu cầu cũ")}{" "}<input name="id" placeholder={t("Nhập mã nhận khi gửi yêu cầu")} required /></label><button disabled={busy}>{busy ? t("Đang kiểm tra...") : t("Thêm vào lịch sử")}</button><p role="alert" className="form-message">{t(message)}</p></form>;
}
