import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { requestAdmin, failure } from '@/lib/commerce/api';
import { getStore } from '@/lib/storage/runtime';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { ShippingError, shipmentStatuses, type ShipmentStatus } from '@/lib/orders/shipping';

export const runtime = 'nodejs';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store, private' } });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { (await requestAdmin(request, 'requests.write')); } catch (error) { return failure(error); }
  if (!sameOrigin(request)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
  try {
    const data = await readJsonLimited(request, 2000);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'Dữ liệu giao hàng không hợp lệ.' }, 400);
    const input = data as Record<string, unknown>;
    if (!shipmentStatuses.includes(input.status as ShipmentStatus) || typeof input.carrier !== 'string' || typeof input.trackingNumber !== 'string' || !Number.isSafeInteger(input.expectedVersion) || Number(input.expectedVersion) < 0) return json({ error: 'Dữ liệu giao hàng không hợp lệ.' }, 400);
    const { id } = await params;
    const shipment = (await getStore().updateShipment(id, { status: input.status as ShipmentStatus, carrier: input.carrier, trackingNumber: input.trackingNumber, expectedVersion: input.expectedVersion as number }));
    return shipment ? json({ shipment }) : json({ error: 'Không tìm thấy yêu cầu.' }, 404);
  } catch (error) {
    if (error instanceof JsonBodyError || error instanceof ShippingError) return json({ error: error.message }, error.status);
    console.error('Shipment update failed', error instanceof Error ? error.name : 'UnknownError');
    return json({ error: 'Không thể cập nhật giao hàng. Vui lòng thử lại.' }, 500);
  }
}
