import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request, store => store.settings.readSettings(), false, 'settings.read'); }
export async function POST(request: NextRequest) {
  return adminApi(request, (store, data, principal) => {
    if (data.action !== 'save') throw new CommerceError('Thao tác cài đặt không hợp lệ.');
    return store.settings.saveSettings(data, data.expectedVersion, principal.id);
  }, true, 'settings.write');
}
