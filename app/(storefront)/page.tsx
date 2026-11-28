import Link from 'next/link';
import { getStore } from '@/lib/storage/runtime';
import { reportServerError } from '@/lib/shared/log';
import { getServerPreferences } from '@/lib/i18n/server';
import { translator } from '@/lib/i18n';
import { voucherWarrantyFee, voucherDisplayName } from '@/lib/orders/requests';
import type { CommerceProduct } from '@/lib/commerce/types';
import ProductArtwork from '@/app/_components/commerce/ProductArtwork';
import HomeHeroArtwork from '@/app/_components/layout/HomeHeroArtwork';
import HomeSpotlight from '@/app/_components/layout/HomeSpotlight';
import HomeFeaturedShowcase from '@/app/_components/commerce/HomeFeaturedShowcase';
import HomeShopeeCalculator from '@/app/_components/orders/HomeShopeeCalculator';
import styles from './page.module.css';

const benefits = [
  ['shield', 'An toàn & minh bạch', 'Thông tin gói và chính sách rõ ràng.'],
  ['bolt', 'Theo dõi bàn giao', 'Nhận cập nhật ngay trong đơn hàng.'],
  ['percent', 'Giá & ưu đãi', 'Xem giá và điều kiện trước thanh toán.'],
  ['support', 'Hỗ trợ khách hàng', 'Gửi yêu cầu và theo dõi phản hồi.'],
] as const;

const shopeeSteps = [
  ['link', 'Gửi link sản phẩm', 'Dán liên kết sản phẩm Shopee và điền thông tin nhận hàng.'],
  ['list', 'Chọn dịch vụ & xác nhận phí', 'Chọn mức voucher, kiểm tra phí và tùy chọn bảo hành.'],
  ['card', 'Thanh toán đơn đặt hộ', 'Kiểm tra tổng phí và làm theo hướng dẫn thanh toán trong đơn.'],
  ['box', 'Theo dõi & nhận hàng', 'Theo dõi trạng thái từ trang Đơn hàng của tôi.'],
] as const;

export default async function HomePage() {
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const store = getStore();
  const [catalog, taxonomy, voucherResult] = await Promise.allSettled([
    store.commerce.listProducts().then(products => store.translations.localizeProducts(products, locale)),
    store.categories.listCategories(),
    store.getVoucherCatalog(),
  ]);
  if (catalog.status === 'rejected') reportServerError('Homepage catalog unavailable', catalog.reason);
  if (taxonomy.status === 'rejected') reportServerError('Homepage categories unavailable', taxonomy.reason);
  if (voucherResult.status === 'rejected') reportServerError('Homepage voucher pricing unavailable', voucherResult.reason);

  const voucherOffers = voucherResult.status === 'fulfilled'
    ? voucherResult.value.filter(item => !item.deleted).map(item => ({
        voucher: item.voucher,
        label: voucherDisplayName(item.voucher, locale === 'en' ? 'en-US' : 'vi-VN'),
        serviceFee: item.serviceFee,
        availableCount: item.availableCount,
      }))
    : [];
  const products: CommerceProduct[] = catalog.status === 'fulfilled' ? catalog.value.filter(product => product.active) : [];
  const categories = taxonomy.status === 'fulfilled'
    ? [...new Map(taxonomy.value.filter(category => category.active).map(category => [category.id, category])).values()].slice(0, 6)
    : [];
  const money = (amount: number) =>
    new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
  const warrantyFee = voucherWarrantyFee;

  return (
    <main className={styles.home}>
      <HomeSpotlight />

      {/* 1. Flagship Studio Hero */}
      <section className={styles.hero} data-spotlight aria-labelledby="home-title">
        <HomeHeroArtwork />
        <div className={styles.heroContent}>
          <p className={styles.eyebrow}>
            <span className={styles.eyebrowDot} aria-hidden="true" />
            {t('Tài khoản số & đặt hộ Shopee')}
          </p>
          <h1 id="home-title">
            {t('Mua tài khoản và')}<br />
            {t('đặt hộ Shopee tại')}<br />
            <span>ThienStore</span>
          </h1>
          <p className={styles.heroDescription}>
            {t('Chọn tài khoản phù hợp, đặt hộ Shopee và theo dõi đơn hàng trong cùng một nơi.')}
          </p>
          <div className={styles.heroActions}>
            <Link className={styles.primary} data-ui-press href="/san-pham">
              {t('Khám phá tài khoản')}
              <HomeIcon name="arrow" />
            </Link>
            <Link className={styles.secondary} data-ui-press href="/dat-ho">
              <HomeIcon name="bag" />
              {t('Đặt hộ Shopee')}
            </Link>
          </div>
          <ul className={styles.heroProof} aria-label={t('Điểm nổi bật')}>
            <li>{t('Bàn giao nhanh trong đơn')}</li>
            <li>{t('Phí đặt hộ minh bạch')}</li>
            <li>{t('Hỗ trợ trực tiếp')}</li>
          </ul>
        </div>
      </section>

      {/* Precision Spec Bar */}
      <ul className={styles.benefits} aria-label={t('Dịch vụ ThienStore')}>
        {benefits.map(([icon, title, description]) => (
          <li key={icon}>
            <span className={styles.benefitIcon}><HomeIcon name={icon} /></span>
            <div>
              <strong>{t(title)}</strong>
              <p>{t(description)}</p>
            </div>
          </li>
        ))}
      </ul>

      {/* 2. Sleek Category Discovery Strip */}
      <section className={styles.categories} aria-labelledby="categories-title">
        <header className={styles.sectionHeading}>
          <div>
            <h2 id="categories-title">{t('Danh mục dịch vụ')}</h2>
          </div>
          <Link href="/san-pham">{t('Xem tất cả danh mục')}<HomeIcon name="arrow" /></Link>
        </header>
        <nav className={styles.categoryGrid} aria-label={t('Danh mục tài khoản')}>
          {categories.length ? categories.map(category => {
            const matching = products.filter(item => item.categoryId === category.id);
            const product = matching.find(item => item.media?.mainImage) || matching[0];
            return (
              <Link href={'/san-pham?category=' + encodeURIComponent(category.id)} key={category.id} data-ui-card="interactive">
                <span className={styles.categoryIcon}>
                  {product ? <ProductArtwork product={product} fit="contain" /> : <HomeIcon name="layers" />}
                </span>
                <span className={styles.categoryCopy}>
                  <strong>{category.name}</strong>
                  <small>{matching.length > 0 ? `${matching.length} ${t('sản phẩm')}` : t('Khám phá danh mục')}</small>
                </span>
                <span className={styles.categoryArrow} aria-hidden="true"><HomeIcon name="arrow" /></span>
              </Link>
            );
          }) : (
            <Link href="/san-pham" data-ui-card="interactive">
              <span className={styles.categoryIcon}><HomeIcon name="layers" /></span>
              <span className={styles.categoryCopy}>
                <strong>{t('Mua tài khoản')}</strong>
                <small>{t('Xem toàn bộ danh mục')}</small>
              </span>
              <span className={styles.categoryArrow} aria-hidden="true"><HomeIcon name="arrow" /></span>
            </Link>
          )}
          <Link href="/dat-ho" data-ui-card="interactive">
            <span className={styles.categoryIcon + ' ' + styles.shopeeIcon}><HomeIcon name="bag" /></span>
            <span className={styles.categoryCopy}>
              <strong>{t('Đặt hộ Shopee')}</strong>
              <small>{t('Áp voucher, tối ưu chi phí')}</small>
            </span>
            <span className={styles.categoryArrow} aria-hidden="true"><HomeIcon name="arrow" /></span>
          </Link>
        </nav>
      </section>

      {/* 3. Bento Editorial Product Showcase + Instant Category Filter */}
      <section className={styles.featured} aria-labelledby="featured-title">
        <header className={styles.sectionHeading}>
          <h2 id="featured-title">{t('Tài khoản nổi bật')}</h2>
          <Link href="/san-pham">{t('Xem tất cả tài khoản')}<HomeIcon name="arrow" /></Link>
        </header>
        <HomeFeaturedShowcase
          products={products}
          categories={categories.map(c => ({ id: c.id, name: c.name }))}
          catalogRejected={catalog.status === 'rejected'}
        />
      </section>

      {/* 4. Interactive Shopee Split Studio */}
      <section className={styles.shopee} aria-labelledby="shopee-title">
        <div className={styles.shopeeFlow}>
          <header className={styles.shopeeHeading}>
            <span className={styles.benefitIcon}><HomeIcon name="gift" /></span>
            <div>
              <h2 id="shopee-title">{t('Đặt hộ Shopee')}</h2>
              <p>{t('Đặt hàng trên Shopee, phí dịch vụ minh bạch và theo dõi trong từng đơn.')}</p>
            </div>
          </header>
          <ol className={styles.stepRail}>
            {shopeeSteps.map(([icon, title, description], index) => (
              <li key={icon}>
                <span className={styles.stepIndex}>0{index + 1}</span>
                <div className={styles.stepBody}>
                  <strong>{t(title)}</strong>
                  <p>{t(description)}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className={styles.shopeeNotes}>
            <div className={styles.shopeeNotesHead}>
              <strong>{t('Cam kết & lưu ý dịch vụ')}</strong>
              <Link href="/don-hang">{t('Đơn hàng của tôi')} →</Link>
            </div>
            <ul>
              <li><strong>{t('Phí minh bạch trước khi đặt')}:</strong> {t('Tổng phí hiển thị rõ theo từng gói voucher, không phát sinh chi phí ẩn.')}</li>
              <li><strong>{t('Tùy chọn bảo hành linh hoạt')}:</strong> {t('Thêm bảo hành đơn hàng chỉ với')} <span>+{money(warrantyFee)}</span> {t('ngay khi chọn gói.')}</li>
              <li><strong>{t('Theo dõi xuyên suốt')}:</strong> {t('Cập nhật tiến độ đặt hộ và bàn giao trực tiếp trong mục Đơn hàng.')}</li>
            </ul>
          </div>
        </div>
        <HomeShopeeCalculator offers={voucherOffers} warrantyFee={warrantyFee} />
      </section>

      {/* 5. Customer Care & Direct Support Strip */}
      <section className={styles.care} aria-labelledby="care-title">
        <div className={styles.careCopy}>
          <span className={styles.careIcon} aria-hidden="true"><HomeIcon name="support" /></span>
          <div>
            <p className={styles.careEyebrow}>{t('Chăm sóc khách hàng')}</p>
            <h2 id="care-title">{t('Cần tư vấn chọn gói hoặc hỗ trợ đơn hàng?')}</h2>
            <p>{t('Đội ngũ ThienStore hỗ trợ giải đáp về tài khoản, chính sách bảo hành và đặt hộ Shopee qua các kênh chính thức.')}</p>
          </div>
        </div>
        <div className={styles.careActions}>
          <Link className={styles.primary} data-ui-press href="/ho-tro">
            {t('Trung tâm hỗ trợ')}
            <HomeIcon name="arrow" />
          </Link>
          <div className={styles.careChannels}>
            <a href="https://zalo.me/0327256842" target="_blank" rel="noopener noreferrer">Zalo</a>
            <a href="https://t.me/ThienShin1608" target="_blank" rel="noopener noreferrer">Telegram</a>
            <a href="https://www.facebook.com/user.ngolongthien/" target="_blank" rel="noopener noreferrer">Facebook</a>
          </div>
        </div>
      </section>
    </main>
  );
}

function HomeIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    arrow: <path d="M4 12h15m-5-5 5 5-5 5" />,
    bag: <><path d="M5 8h14l2 13H3L5 8Z" /><path d="M8 8V6a4 4 0 0 1 8 0v2" /></>,
    cart: <><path d="M3 3h2l3 13h11l2-10H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
    shield: <><path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z" /><path d="m8 12 3 3 5-6" /></>,
    bolt: <path d="m14 2-9 12h7l-2 8 9-12h-7l2-8Z" />,
    percent: <><path d="m5 20 14-16" /><circle cx="7" cy="7" r="3" /><circle cx="17" cy="17" r="3" /></>,
    support: <><path d="M4 13a8 8 0 0 1 16 0M4 13v6H2v-6h5v7H4m16-7v6h2v-6h-5v7h3m-3 0c0 2-3 2-5 2" /></>,
    layers: <path d="m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5M3 17l9 5 9-5" />,
    gift: <><path d="M20 12v9H4v-9M2 7h20v5H2V7Zm10 0v14" /><path d="M12 7H8a2.5 2.5 0 0 1 0-5c3 0 4 5 4 5Zm0 0h4a2.5 2.5 0 0 0 0-5c-3 0-4 5-4 5Z" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
