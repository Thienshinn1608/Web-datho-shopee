'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useState } from 'react';
import type { DeliveredAccount } from '@/lib/orders/account-delivery';

export default function AccountLookup() {
  const { t } = usePreferences();
  const [accounts, setAccounts] = useState<DeliveredAccount[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setAccounts(null);
    setMessage('');
    const fields = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/accounts/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ id: fields.get('id'), phone: fields.get('phone') }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setAccounts(data.accounts);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không thể tra cứu."); }
    finally { setBusy(false); }
  }
  return <div className="account-lookup" id="nhan-tai-khoan"><span className="eyebrow">{t("NHẬN TÀI KHOẢN")}</span><h4>{t("Xem tài khoản đã được cấp")}</h4><p><a href="/dang-nhap">{t("Đăng nhập")}</a> {t("bằng tài khoản sở hữu yêu cầu rồi nhập mã để xem thông tin bàn giao. Đơn cũ chưa liên kết cần được xác minh và liên kết trước; liên hệ")}{" "}<a href="/ho-tro">{t("hỗ trợ")}</a> {t("nếu cần kiểm tra quyền sở hữu. Bạn cũng có thể mở")}{" "}<a href="/khach-hang">{t("lịch sử tài khoản")}</a> {t("để xem các đơn của mình.")}</p>
    <form className="request-form" onSubmit={submit}><label>{t("Mã yêu cầu")}{" "}<input name="id" placeholder={t("Mã nhận sau khi gửi yêu cầu")} required /></label><label>{t("Số điện thoại (không bắt buộc)")}{" "}<input name="phone" type="tel" autoComplete="tel" /></label><button disabled={busy}>{busy ? t("Đang kiểm tra...") : t("Nhận tài khoản")}</button><p role="alert" className="form-message">{t(message)}</p></form>
    {accounts && <div className="delivered-accounts" role="status">{accounts.map((account, index) => <div key={index}><strong>{t("Tài khoản")}{" "}{index + 1}</strong><p>Email: <code>{account.email}</code></p><p>{t("Mật khẩu:")}{" "}<code>{account.password}</code></p></div>)}<small>{t("Hãy lưu lại thông tin và đổi mật khẩu sau khi đăng nhập.")}</small></div>}
  </div>;
}
