'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import Link from 'next/link';
import type { ReactNode } from 'react';
import RequestForm from '@/app/_components/orders/RequestForm';
import { commerceText } from '@/app/_components/commerce/commerce-text';
import { voucherWarrantyFee, voucherDisplayName, type VoucherDefinition } from '@/lib/orders/requests';
import styles from '@/app/(storefront)/dat-ho/order-page.module.css';

function ShoppingIllustration() {
  const { t } = usePreferences();
  return <div className={styles.illustration} aria-hidden="true">
    <div className={styles.glow} />
    <div className={styles.phone}><span /><b>{t("S")}</b><i>{t("SHOPEE")}</i></div>
    <div className={styles.bag}><div className={styles.handle} /><span>{t("S")}</span></div>
    <div className={styles.cart}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4h2l2.1 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.4L21 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg></div>
    <div className={styles.discount}>%</div>
    <div className={styles.orbit} />
  </div>;
}

export default function ShopeeOrderContent({ user, voucherInventory, allowed, unavailable }: { user: { id: string; name: string; phone: string | null; email: string }; voucherInventory: (VoucherDefinition & { tracked: boolean; availableCount: number | null })[]; allowed: boolean; unavailable: ReactNode }) {
  const { t, locale } = usePreferences();
  const numberLocale = locale === 'en' ? 'en-US' : 'vi-VN';
  const trackedVouchers = voucherInventory.filter(item => item.tracked && item.availableCount !== null);
  const totalAvailableCodes = trackedVouchers.reduce((sum, item) => sum + Math.max(0, item.availableCount ?? 0), 0);
  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label={t("Điều hướng vị trí")}><Link href="/">{t("Trang chủ")}</Link><span aria-hidden="true">›</span><span aria-current="page">{t("Đặt hộ Shopee")}</span></nav>
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>{t("DỊCH VỤ ĐẶT HỘ")}</span>
          <h1>{t("Đặt hộ")}{' '}<em>{t("Shopee")}</em></h1>
          <p>{t("Gửi link sản phẩm, chọn voucher và điền thông tin nhận hàng. ThienStore tiếp nhận yêu cầu để hỗ trợ bạn đặt hàng.")}</p>
          <div className={styles.heroActions}><Link className={styles.primaryAction} href="#tao-don"><span aria-hidden="true">＋</span> {t("Tạo đơn đặt hộ ngay")}</Link><Link className={styles.secondaryAction} href="#quy-trinh"><span aria-hidden="true">▷</span> {t("Xem quy trình")}</Link></div>
        </div>
        <ShoppingIllustration />
      </section>

      <section className={styles.benefits} aria-label={t("Thông tin dịch vụ")}>
        <div><span aria-hidden="true">{t("ϟ")}</span><p><strong>{t("Gửi yêu cầu nhanh")}</strong><small>{t("Điền link và thông tin nhận hàng")}</small></p></div>
        <div><span aria-hidden="true">♢</span><p><strong>{t("Phí dịch vụ minh bạch")}</strong><small>{t("Hiển thị trước khi gửi yêu cầu")}</small></p></div>
        <div><span aria-hidden="true">▱</span><p><strong>{t("Theo dõi trạng thái")}</strong><small>{t("Xem cập nhật trong tài khoản")}</small></p></div>
        <div><span aria-hidden="true">♧</span><p><strong>{t("Hỗ trợ khi cần")}</strong><small>{t("Gửi yêu cầu hỗ trợ từ tài khoản")}</small></p></div>
      </section>

      {!allowed && <div className={styles.unavailable}>{unavailable}</div>}
      <div className={`${styles.contentGrid} ${allowed ? '' : styles.disabledGrid}`}>
        {allowed && <article id="tao-don" className={styles.formCard}>
          <header className={styles.cardHeading}><span className={styles.cardIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4h2l2.1 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.4L21 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg></span><div><h2>{t("Tạo đơn đặt hộ")}</h2><p>{t("Điền thông tin sản phẩm và địa chỉ nhận hàng.")}</p></div></header>
          <div className={styles.accountHint}>{t("Đang đặt hàng bằng tài khoản")}{' '}<strong>{user.email || user.phone}</strong></div>
          <RequestForm type="order" user={user} voucherInventory={voucherInventory} />
        </article>}

        <aside className={styles.aside}>
          {allowed && <section className={`${styles.infoCard} ${styles.feeCard}`}>
            <header className={styles.feeHeader}>
              <div className={styles.feeTitleGroup}>
                <span className={styles.cardIcon} aria-hidden="true">◇</span>
                <div>
                  <h2>{t("Bảng phí dịch vụ")}</h2>
                  <p className={styles.feeSubtitle}>{t("Hiển thị tồn mã trực tiếp theo từng mức voucher")}</p>
                </div>
              </div>
              {trackedVouchers.length > 0 && (
                <span className={styles.feeTotalBadge + (totalAvailableCodes === 0 ? ' ' + styles.feeTotalBadgeEmpty : '')}>
                  {totalAvailableCodes > 0
                    ? commerceText(t, "Còn {0} mã", totalAvailableCodes.toLocaleString(numberLocale))
                    : t("Tạm hết mã")}
                </span>
              )}
            </header>
            <div className={styles.feeList}>
              {voucherInventory.map(item => {
                const count = item.tracked ? Math.max(0, item.availableCount ?? 0) : null;
                const soldOut = item.tracked && count === 0;
                const lowStock = item.tracked && count !== null && count > 0 && count <= 5;
                const stockLabel = !item.tracked
                  ? t("Sẵn sàng")
                  : soldOut
                    ? t("Hết mã")
                    : commerceText(t, "Còn {0} mã", (count ?? 0).toLocaleString(numberLocale));
                return (
                  <div className={`${styles.feeRow} ${soldOut ? styles.feeRowSoldOut : ''}`} key={item.voucher}>
                    <div className={styles.feeRowMain}>
                      <span className={`${styles.feeDot} ${soldOut ? styles.feeDotEmpty : lowStock ? styles.feeDotLow : ''}`} aria-hidden="true" />
                      <div className={styles.feeRowMeta}>
                        <strong>{voucherDisplayName(item.voucher, numberLocale)}</strong>
                        <span className={`${styles.feeStock} ${soldOut ? styles.feeStockEmpty : lowStock ? styles.feeStockLow : !item.tracked ? styles.feeStockOpen : ''}`}>
                          {stockLabel}
                        </span>
                      </div>
                    </div>
                    <b className={styles.feePrice}>
                      {item.serviceFee.toLocaleString(numberLocale)}{t("đ")}
                      <small>{t("/ đơn")}</small>
                    </b>
                  </div>
                );
              })}
            </div>

            <div className={`${styles.feeRow} ${styles.warrantyRow}`}>
              <div className={styles.feeRowMain}>
                <span className={styles.warrantyMark} aria-hidden="true">♢</span>
                <div className={styles.feeRowMeta}>
                  <strong>{t("Bảo hành (tùy chọn)")}</strong>
                  <span className={styles.warrantySub}>{t("Hỗ trợ xử lý sự cố đơn hàng")}</span>
                </div>
              </div>
              <b className={styles.feePrice}>
                +{voucherWarrantyFee.toLocaleString(numberLocale)}{t("đ")}
                <small>{t("/ đơn")}</small>
              </b>
            </div>
            <p className={styles.feeNote}>{t("Phí dịch vụ chưa gồm giá sản phẩm và phí vận chuyển trên Shopee. Phí tính theo yêu cầu đặt hộ; số lượng sản phẩm không nhân thêm phí.")}</p>
          </section>}

          <section id="quy-trinh" className={`${styles.infoCard} ${styles.processCard}`}>
            <header><span className={styles.cardIcon} aria-hidden="true">◷</span><h2>{t("Quy trình đặt hộ")}</h2></header>
            <ol>
              <li><span>1</span><p><strong>{t("Gửi thông tin")}</strong><small>{t("Điền link sản phẩm, voucher và địa chỉ.")}</small></p></li>
              <li><span>2</span><p><strong>{t("Thanh toán phí dịch vụ")}</strong><small>{t("Chuyển đúng số tiền và nội dung SePay trên trang xác nhận.")}</small></p></li>
              <li><span>3</span><p><strong>{t("Xử lý yêu cầu")}</strong><small>{t("Nhân viên kiểm tra thanh toán và cập nhật trạng thái.")}</small></p></li>
              <li><span>4</span><p><strong>{t("Theo dõi đơn")}</strong><small>{t("Xem tiến độ trong mục đơn hàng của tài khoản.")}</small></p></li>
            </ol>
          </section>

          <section className={`${styles.infoCard} ${styles.notesCard}`}>
            <header><span className={styles.cardIcon} aria-hidden="true">ⓘ</span><h2>{t("Lưu ý quan trọng")}</h2></header>
            <ul>
              <li>{t("Phí áp dụng theo mã voucher được chọn và hiển thị trước khi gửi đơn.")}</li>

              <li>{t("Bảo hành 5.000đ là tùy chọn; phạm vi thực hiện theo điều khoản dịch vụ.")}</li>
              <li>{t("Phí dịch vụ chưa gồm giá sản phẩm và phí vận chuyển Shopee.")}</li>
            </ul>
          </section>

          <section className={`${styles.infoCard} ${styles.supportCard}`}>
            <header><span className={styles.cardIcon} aria-hidden="true">♧</span><h2>{t("Cần hỗ trợ?")}</h2></header>
            <p>{t("Mở mục yêu cầu hỗ trợ trong tài khoản để gửi nội dung cần trợ giúp.")}</p>
            <Link href="/khach-hang">{t("Yêu cầu hỗ trợ")}{' '}<span aria-hidden="true">→</span></Link>
          </section>
        </aside>
      </div>

    </div>
  );
}
