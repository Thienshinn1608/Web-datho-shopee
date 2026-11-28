export const refundWindowDays = 7;
export const reservationMinutes = 30;
const commerceErrorBrand=Symbol.for('thienstore.commerce.error');

export class CommerceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CommerceError';
    this.status = status;
    // Next route bundles and hot reload can construct the repository in a
    // different module instance from the request handler's error boundary.
    Object.defineProperty(this,commerceErrorBrand,{value:true});
  }
}
export function isCommerceError(error:unknown):error is CommerceError {
  return error instanceof Error&&(error as unknown as Record<symbol,unknown>)[commerceErrorBrand]===true&&Number.isInteger((error as CommerceError).status)&&(error as CommerceError).status>=400&&(error as CommerceError).status<=599;
}

export type CommerceProduct = {
  categoryId?:string|null; categoryName?:string; variantGroup?:string; variantLabel?:string;
  media?: ProductMediaSet;
  id: string; slug: string; name: string; description: string;
  kind: 'digital' | 'subscription'; fulfillment: 'instant' | 'manual';
  price: number; durationDays: number; warrantyDays: number; active: boolean;
  salesReviewStatus: 'approved' | 'unverified' | 'sandbox'; salesReviewFingerprint: string;
  availableCount: number; reservedCount: number; soldCount: number;
  createdAt: string; updatedAt: string;
};
export type ProductMedia={id:string;url:string;width:number;height:number;alt:string;sortOrder:number};
export type ProductMediaSet={mainImage:ProductMedia|null;coverImage:ProductMedia|null;gallery:ProductMedia[]};
export type CommerceCart = {
  items: { productId: string; quantity: number; product: CommerceProduct; lineTotal: number }[];
  totalAmount: number;
};
export type CommerceOrderItem = {
  id: string; productId: string; productName: string;
  kind: 'digital' | 'subscription'; fulfillment: 'instant' | 'manual';
  quantity: number; unitPrice: number; totalAmount: number;
  subtotalAmount?: number; discountAmount?: number;
  walletAmount?: number;
  durationDays: number; warrantyDays: number;
  deliveredAt: string | null; deliveries: string[];
};
export type CommerceOrder = {
  id: string; userId: string | null; totalAmount: number; transferCode: string;
  subtotalAmount?: number; discountAmount?: number; couponCode?: string;
  walletAmount?: number; externalAmount?: number;
  status: 'pending_payment' | 'paid' | 'fulfilled' | 'cancelled' | 'expired' | 'refunded';
  paymentStatus: 'pending' | 'confirmed' | 'partially_refunded' | 'refunded';
  consentVersion: string; expiresAt: string; createdAt: string; updatedAt: string;
  items: CommerceOrderItem[];
};
export type CommerceSubscription = {
  id: string; userId: string | null; orderId: string; itemId: string;
  productId: string; productName: string;
  status: 'active' | 'cancelled' | 'expired';
  startsAt: string; endsAt: string; cancelledAt: string | null; createdAt: string;
};
export type CommerceClaim = {
  id: string; userId: string | null; orderId: string; itemId: string;
  kind: 'warranty' | 'refund'; reason: string;
  status: 'open' | 'rejected' | 'replaced' | 'refund_approved' | 'refunded';
  note: string; approvedAmount: number; refundedAmount: number;
  createdAt: string; updatedAt: string;
};
export type CommerceDeliveryInput = { itemId: string; payloads: string[] };
export type CommerceAudit = {
  id: string; action: string; targetId: string;
  details: Record<string, string | number | boolean | null>; createdAt: string;
};
export type CommerceDashboard = {
  products: number; activeProducts: number; orders: number; pendingOrders: number;
  paidOrders: number; fulfilledOrders: number; grossRevenue: number;
  refundedAmount: number; netRevenue: number; availableUnits: number;
  reservedUnits: number; openClaims: number; activeSubscriptions: number;
  recentOrders: CommerceOrder[]; lowStockProducts: CommerceProduct[];
};
