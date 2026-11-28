'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './InventoryManager.module.css';
import AdminVoucherInventory from '@/app/_components/commerce/AdminVoucherInventory';
import type {VoucherStock} from '@/lib/orders/requests';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';

type AccountStock = { value: string; label: string; fee: number; totalCount: number; availableCount: number; reservedCount: number; soldCount: number; managed: boolean };

export default function InventoryManager({ vouchers, accounts, canWrite = false, mode = 'all' }: { vouchers: VoucherStock[]; accounts: AccountStock[]; canWrite?:boolean; mode?: 'all' | 'vouchers' | 'accounts' }) {
  const router = useRouter(); const {t}=usePreferences();
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<'success' | 'error' | ''>('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>, type: 'account') {
    event.preventDefault();
    if (busy || !canWrite) return;
    const form = event.currentTarget;
    setBusy(true);
    setMessage('');
    setOutcome('');
    const fields = new FormData(form);
    const payload = { type, plan: fields.get('plan'), accountsText: fields.get('accountsText') };
    try {
      const response = await fetch('/api/admin/inventory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t("Không thể cập nhật kho."));
      setMessage("Đã thêm tài khoản vào kho.");
      setOutcome('success');
      form.reset();
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("Không thể cập nhật kho."));
      setOutcome('error');
    } finally { setBusy(false); }
  }

  return <section className={'admin-panel inventory-manager ' + styles.root} id="kho-hang" aria-busy={busy}>
    <div className="admin-panel-head"><div><span className="eyebrow">{t(mode === 'vouchers' ? 'ĐƠN ĐẶT HỘ' : 'KHO HÀNG')}</span><h2>{t(mode === 'vouchers' ? 'Kho mã voucher Shopee' : mode === 'accounts' ? 'Kho tài khoản đặt sẵn' : 'Voucher và tài khoản đang có')}</h2><p className="inventory-intro">{t("Cập nhật mã, số lượng và phí dịch vụ. Trang chủ và trang Đặt hộ sử dụng cùng dữ liệu đã lưu.")}</p></div></div>
    <div className="inventory-manager-grid" data-single={mode !== 'all'}>
      {mode !== 'accounts' && <AdminVoucherInventory vouchers={vouchers} canWrite={canWrite}/>}
      {mode !== 'vouchers' && <div className="inventory-column">
        <div className="inventory-subhead"><h3>{t("Tài khoản có sẵn")}</h3><span>{t("Tự giao sau thanh toán")}</span></div>
        <div className="inventory-stock-list">{accounts.map(item => <div className="inventory-stock-row" key={item.value}><span><strong>{t(item.label)}</strong><small>{item.totalCount ? t('{0} tài khoản đã nhập · {1} đã bán').replace('{0}', String(item.totalCount)).replace('{1}', String(item.soldCount)) : t("Chưa có tài khoản trong kho")}</small></span><b>{item.availableCount} {t("tài khoản sẵn sàng")}</b></div>)}</div>
        {canWrite && <form className="admin-form inventory-form" onSubmit={event => submit(event, 'account')}>
          <label>{t("Gói tài khoản")}<select name="plan" defaultValue={accounts[0]?.value}><option value="email_phone_voucher">{t("Email + SĐT · Voucher 100.000đ")}</option><option value="phone_only">{t("Chỉ có SĐT")}</option></select></label>
          <label>{t("Danh sách tài khoản")}<textarea name="accountsText" rows={5} maxLength={15000} placeholder={t("email@example.com | mật khẩu\nemail2@example.com | mật khẩu")} required /><small>{t("Mỗi dòng một tài khoản. Thông tin được mã hóa; khách chỉ nhận sau khi SePay xác nhận đủ tiền.")}</small></label>
          <button className="primary-button" disabled={busy}>{busy ? t("Đang lưu...") : t("Thêm tài khoản vào kho")}</button>
        </form>}
      </div>}
    </div>
    {message && <p className={styles.message} data-outcome={outcome} role={outcome === 'error' ? 'alert' : 'status'}>{t(message)}</p>}
  </section>;
}
