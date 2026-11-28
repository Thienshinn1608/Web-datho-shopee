'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from '@/app/(storefront)/page.module.css';

export type HomeVoucherOffer = {
  voucher: string;
  label: string;
  serviceFee: number;
  availableCount: number | null;
};

export default function HomeShopeeCalculator({
  offers,
  warrantyFee,
}: {
  offers: HomeVoucherOffer[];
  warrantyFee: number;
}) {
  const { locale, t } = usePreferences();
  const [selectedVoucher, setSelectedVoucher] = useState<string>(offers[0]?.voucher ?? '');
  const [warranty, setWarranty] = useState(false);

  const money = (amount: number) =>
    new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 0,
    }).format(amount);

  const activeOffer = offers.find(o => o.voucher === selectedVoucher) ?? offers[0] ?? null;
  const totalFee = activeOffer ? activeOffer.serviceFee + (warranty ? warrantyFee : 0) : 0;

  return (
    <div className={styles.calcCard}>
      <div className={styles.calcHeader}>
        <div>
          <span className={styles.calcEyebrow}>{t('Bảng giá tương tác')}</span>
          <h3>{t('Ước tính phí đặt hộ Shopee')}</h3>
        </div>
        {activeOffer && (
          <span className={styles.calcSelectedPill}>{activeOffer.voucher}</span>
        )}
      </div>

      {offers.length > 0 ? (
        <>
          <div className={styles.calcColumns} aria-hidden="true">
            <span>{t('Gói dịch vụ')}</span>
            <span>{t('Số lượng đơn')}</span>
            <span>{t('Phí dịch vụ')}</span>
          </div>
          <div className={styles.calcList} role="radiogroup" aria-label={t('Chọn gói dịch vụ đặt hộ')}>
            {offers.map(item => {
              const selected = activeOffer?.voucher === item.voucher;
              const qtyLabel =
                item.availableCount === null
                  ? t('Sẵn sàng')
                  : item.availableCount === 0
                    ? t('Hết mã')
                    : `${item.availableCount.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')} ${t('mã')}`;
              return (
                <button
                  key={item.voucher}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={styles.calcOption + (selected ? ' ' + styles.calcOptionActive : '')}
                  onClick={() => setSelectedVoucher(item.voucher)}
                >
                  <span className={styles.calcRadio} aria-hidden="true" />
                  <span className={styles.calcOptionInfo}>
                    <strong>{item.label}</strong>
                  </span>
                  <span
                    className={styles.calcOptionQty + (item.availableCount === 0 ? ' ' + styles.calcOptionQtyEmpty : '')}
                    title={item.availableCount === null ? t('Chưa thiết lập số lượng đơn') : undefined}
                  >
                    {qtyLabel}
                  </span>
                  <span className={styles.calcOptionFee}>{money(item.serviceFee)}</span>
                </button>
              );
            })}
          </div>

          <label className={styles.warrantyToggle}>
            <span className={styles.warrantyToggleCopy}>
              <strong>{t('Thêm bảo hành đơn hàng')}</strong>
              <small>+{money(warrantyFee)} {t('(không bắt buộc)')}</small>
            </span>
            <input
              type="checkbox"
              checked={warranty}
              onChange={event => setWarranty(event.target.checked)}
              className={styles.warrantyCheckbox}
            />
            <span className={styles.toggleTrack} aria-hidden="true">
              <span className={styles.toggleThumb} />
            </span>
          </label>

          <div className={styles.calcSummary}>
            <div>
              <span>{t('Tổng phí dịch vụ')}</span>
              <strong key={`${activeOffer?.voucher ?? ''}-${warranty ? '1' : '0'}`} className={styles.calcTotal}>{money(totalFee)}</strong>
            </div>
            <Link className={styles.primary} data-ui-press href="/dat-ho">
              {t('Đặt hộ ngay')}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 12h15m-5-5 5 5-5 5" />
              </svg>
            </Link>
          </div>
        </>
      ) : (
        <div className={styles.calcEmpty}>
          <p>{t('Bảng phí đang được cập nhật.')}</p>
          <Link className={styles.primary} data-ui-press href="/dat-ho">{t('Mở trang đặt hộ Shopee')} →</Link>
        </div>
      )}
    </div>
  );
}
