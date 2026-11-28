export const shipmentStatuses = ['preparing', 'shipped', 'delivered', 'returned'] as const;
export type ShipmentStatus = typeof shipmentStatuses[number];
export type ShipmentUpdateInput = {
  status: ShipmentStatus;
  carrier: string;
  trackingNumber: string;
  expectedVersion: number;
};
export type RequestShipment = {
  requestId: string;
  status: ShipmentStatus;
  carrier: string;
  trackingNumber: string;
  version: number;
  updatedAt: string;
  events: { status: ShipmentStatus; createdAt: string }[];
};
export class ShippingError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = 'ShippingError';
    this.status = status;
  }
}

export function validateShipmentUpdate(input: unknown): ShipmentUpdateInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ShippingError('Dữ liệu vận chuyển không hợp lệ.', 400);
  const value = input as Record<string, unknown>;
  if (!shipmentStatuses.includes(value.status as ShipmentStatus)) throw new ShippingError('Trạng thái vận chuyển không hợp lệ.', 400);
  if (!Number.isSafeInteger(value.expectedVersion) || (value.expectedVersion as number) < 0 || (value.expectedVersion as number) >= Number.MAX_SAFE_INTEGER) throw new ShippingError('Phiên bản vận chuyển không hợp lệ.', 400);
  if (typeof value.carrier !== 'string' || typeof value.trackingNumber !== 'string') throw new ShippingError('Thông tin vận chuyển không hợp lệ.', 400);
  // Check before trimming so hidden control characters cannot become valid input.
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value.carrier + value.trackingNumber)) throw new ShippingError('Thông tin vận chuyển chứa ký tự không hợp lệ.', 400);
  const carrier = value.carrier.trim();
  const trackingNumber = value.trackingNumber.trim();
  if (carrier.length > 80 || trackingNumber.length > 120 || (trackingNumber && !/^[A-Za-z0-9_-]+$/.test(trackingNumber))) throw new ShippingError('Hãng vận chuyển tối đa 80 ký tự; mã vận đơn tối đa 120 chữ, số, gạch ngang hoặc gạch dưới.', 400);
  if (value.status !== 'preparing' && (!carrier || !trackingNumber)) throw new ShippingError('Vui lòng nhập hãng vận chuyển và mã vận đơn.', 400);
  return { status: value.status as ShipmentStatus, carrier, trackingNumber, expectedVersion: value.expectedVersion as number };
}
