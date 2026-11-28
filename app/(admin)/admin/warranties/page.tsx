import {localizeMetadata} from '@/lib/i18n/server';
import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { getStore } from '@/lib/storage/runtime';
import AdminFrame from '../AdminFrame';
import WarrantyManager from './WarrantyManager';

export async function generateMetadata() {
  return localizeMetadata({ title: 'Bảo hành & hoàn tiền | ThienStore Admin' });
}

export default async function WarrantiesPage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const principal = await requireAdminPage(['commerce.read', 'requests.read']);
  const customer = (await searchParams).customer || '';
  const legacyClaims = hasAdminPermission(principal, 'requests.read') ? await getStore().legacySupport.listClaims() : [];
  const requestIds = [...new Set(legacyClaims.map(claim => claim.requestId))];
  const requests = await Promise.all(requestIds.map(id => getStore().getRequest(id)));
  const legacyRequests = requests.filter(request => request !== null).map(request => ({ id: request.id, feeAmount: request.feeAmount, status: request.status }));
  return <AdminFrame title="Bảo hành & hoàn tiền" subtitle="Tiếp nhận, xét duyệt và đối soát các yêu cầu sau bán."><WarrantyManager legacyClaims={legacyClaims} legacyRequests={legacyRequests} canReadCommerce={hasAdminPermission(principal, 'commerce.read')} canWrite={hasAdminPermission(principal, 'claims.write')} initialCustomer={customer} /></AdminFrame>;
}
