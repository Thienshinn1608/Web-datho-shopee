import {requireAdminPage} from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import AdminLegacyRedirect from '../AdminLegacyRedirect';
import { TranslatedText } from '@/app/_components/layout/PreferencesProvider';
export default async function LegacyCommercePage(){await requireAdminPage('commerce.read');return <AdminFrame title="Vận hành tài khoản" subtitle="Mở phân hệ quản trị theo đường dẫn đã lưu."><AdminLegacyRedirect commerce/><p><a href="/admin/products"><TranslatedText>Tài khoản</TranslatedText></a> · <a href="/admin/inventory"><TranslatedText>Kho</TranslatedText></a> · <a href="/admin/orders"><TranslatedText>Đơn hàng</TranslatedText></a> · <a href="/admin/warranties"><TranslatedText>Bảo hành & hoàn tiền</TranslatedText></a> · <a href="/admin/subscriptions"><TranslatedText>Gói / thời hạn tài khoản</TranslatedText></a></p></AdminFrame>;}
