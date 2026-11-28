import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { getStore } from '@/lib/storage/runtime';
import type { PrivacyRequestStatus, PrivacyRequestType } from '@/lib/privacy/privacy';
import { translator } from '@/lib/i18n';
import { getServerPreferences } from '@/lib/i18n/server';
import AdminFrame from '../AdminFrame';
import PrivacyUpdateForm from './PrivacyUpdateForm';

const typeLabels: Record<PrivacyRequestType, string> = { access: 'Xem dữ liệu', correction: 'Sửa dữ liệu', deletion: 'Xóa dữ liệu', withdrawal: 'Rút lại sự đồng ý' };
const statusLabels: Record<PrivacyRequestStatus, string> = { new: 'Mới', processing: 'Đang xử lý', completed: 'Đã xử lý', rejected: 'Từ chối' };

export default async function PrivacyRequestsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const principal = await requireAdminPage('privacy.read');
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const formatLocale = locale === 'en' ? 'en-US' : 'vi-VN';
  const query = await searchParams;
  const requestedPage = Number(query.page);
  const page = (await getStore().listPrivacyRequestsPage(Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1, 20));
  const requests = page.items;
  return <AdminFrame title={t('Quyền riêng tư')} subtitle={t('Xem và xử lý yêu cầu khách gửi về dữ liệu cá nhân.')}>
    <a className="admin-back" href="/admin">{t('← Về đơn hàng')}</a>
    <div className="privacy-admin-list">{requests.map(item => <article className="admin-panel privacy-admin-card" key={item.id}>
      <div className="admin-panel-head"><div><span className="eyebrow">{t(typeLabels[item.type])}</span><h2>{t('Yêu cầu #')}{item.id.slice(0, 8).toUpperCase()}</h2></div><span className={`admin-badge ${item.status === 'new' ? 'order-new' : item.status === 'processing' ? 'order-processing' : item.status === 'completed' ? 'order-completed' : 'order-cancelled'}`}>{t(statusLabels[item.status])}</span></div>
      <dl className="admin-detail-list"><div><dt>{t('Gửi lúc')}</dt><dd>{new Date(item.createdAt).toLocaleString(formatLocale)}</dd></div>{item.phone && <div><dt>{t('Số điện thoại')}</dt><dd>{item.phone}</dd></div>}{item.requestId && <div><dt>{t('Mã yêu cầu')}</dt><dd>{item.requestId}</dd></div>}{item.message && <div><dt>{t('Nội dung khách gửi')}</dt><dd>{item.message}</dd></div>}</dl>
      {hasAdminPermission(principal, 'privacy.write') ? <PrivacyUpdateForm id={item.id} type={item.type} status={item.status} internalNote={item.internalNote} updatedAt={item.updatedAt} /> : <p>{t('Quyền hiện tại cho phép xem yêu cầu. Liên hệ người phụ trách để cập nhật.')}</p>}
    </article>)}{requests.length === 0 && <div className="admin-empty">{t('Chưa có yêu cầu quyền dữ liệu.')}</div>}</div>
    <nav className="admin-pagination" aria-label={t('Phân trang yêu cầu quyền riêng tư')}><span>{t('Trang')} {page.page.toLocaleString(formatLocale)} / {page.pageCount.toLocaleString(formatLocale)} · {page.total.toLocaleString(formatLocale)} {t('yêu cầu')}</span>{page.page > 1 && <a href={`/admin/privacy?page=${page.page - 1}`}>{t('← Mới hơn')}</a>}{page.page < page.pageCount && <a href={`/admin/privacy?page=${page.page + 1}`}>{t('Cũ hơn →')}</a>}</nav>
  </AdminFrame>;
}
