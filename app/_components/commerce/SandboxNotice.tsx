import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
export default async function SandboxNotice() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  if (process.env.PAYMENT_SANDBOX !== 'true') return null;
  return <aside className="commerce-notice" role="note" aria-label={t("Môi trường thử nghiệm")}>
    <strong><CommerceText>Danh mục thử nghiệm — chưa xác nhận thương mại hoặc quyền phân phối.</CommerceText></strong>
    <p><CommerceText>Giá, quyền cung cấp và chính sách của sản phẩm chưa được xác minh. Chỉ dùng dữ liệu giả lập để kiểm thử; không thanh toán thật hoặc dùng thông tin tài khoản thật.</CommerceText></p>
  </aside>;
}
import CommerceText from './CommerceText';

