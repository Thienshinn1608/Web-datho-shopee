import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { currentAuditActor } from '../admin/audit-context.ts';
import { privacyNoticeVersion } from '../privacy/privacy.ts';
import { commerceTermsVersion } from '../commerce/policies.ts';
import { isSalesFingerprintApproved, reviewProductSales, type SalesReviewConfiguration } from '../commerce/sales-policy.ts';
import { CommerceError, refundWindowDays, reservationMinutes, type CommerceAudit, type CommerceCart, type CommerceClaim, type CommerceDashboard, type CommerceDeliveryInput, type CommerceOrder, type CommerceOrderItem, type CommerceProduct, type CommerceSubscription } from '../commerce/types.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresIso as iso, postgresLock, postgresNumber as numeric, postgresUuid as uuid } from './postgres-values.ts';
import { checkoutProducts, couponCode as normalizeCouponCode, type PromotionQuote } from '../promotions/types.ts';
import { lockPromotionForOrder,preparePromotionQuote,reservePromotion,transitionPromotion } from './postgres-promotions.ts';
import { accrueReferralOrder,allocateWallet,applyReferralRefund,lockReferralOrderWallets,quoteReferralWallet,referralRefundSplit,reserveReferralWallet,snapshotReferralOrder,transitionReferralWallet } from './postgres-referrals.ts';
import { walletAmount,type WalletQuote } from '../referrals/types.ts';
import { productMediaFor } from './postgres-media.ts';
import { enqueueCatalogTranslations } from './postgres-translations.ts';

type Row = Record<string, unknown>;
type Queryable = Pick<PoolClient,'query'>;
const day = 86_400_000; const maxMoney = 1_000_000_000;
const ownerNamespace = 1_414_021_720;
function object(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommerceError('Dữ liệu không hợp lệ.');
  return value as Record<string,unknown>;
}
function text(value: unknown, label: string, maximum: number, required = true): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > maximum || result.includes('\u0000')) throw new CommerceError(label + ' không hợp lệ.');
  return result;
}
function integer(value: unknown, label: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) throw new CommerceError(label + ' không hợp lệ.');
  return Number(value);
}
function secretKey(): Buffer {
  const secret = process.env.SESSION_SECRET ?? '';
  if (secret.length < 32) throw new CommerceError('Chưa cấu hình khóa mã hóa sản phẩm số.',503);
  return createHash('sha256').update('commerce-payload-v1:' + secret).digest();
}
function encrypt(value: string): string {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm',secretKey(),iv);
  const ciphertext = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return [iv,cipher.getAuthTag(),ciphertext].map(part => part.toString('base64url')).join('.');
}
function decrypt(value: string): string {
  const parts = value.split('.');
  if (parts.length !== 3) throw new CommerceError('Dữ liệu giao hàng không hợp lệ.',500);
  const decipher = createDecipheriv('aes-256-gcm',secretKey(),Buffer.from(parts[0],'base64url'));
  decipher.setAuthTag(Buffer.from(parts[1],'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(parts[2],'base64url')),decipher.final()]).toString('utf8');
}
const digest = (value: string) => createHmac('sha256',secretKey()).update(value).digest('hex');
function checkConsent(value: string): string {
  let consent: Record<string,unknown>;
  try { consent = object(JSON.parse(value)); } catch { throw new CommerceError('Vui lòng đồng ý chính sách và điều khoản hiện hành.'); }
  if (consent.privacy !== privacyNoticeVersion || consent.terms !== commerceTermsVersion) throw new CommerceError('Vui lòng đồng ý chính sách và điều khoản hiện hành.');
  return value;
}
function payloadValues(value: unknown, count?: number): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 500 || (count !== undefined && value.length !== count)) throw new CommerceError('Số lượng nội dung giao hàng không hợp lệ.');
  const values = value.map(item => text(item,'Nội dung giao hàng',16_000));
  if (new Set(values).size !== values.length) throw new CommerceError('Nội dung giao hàng bị trùng.',409);
  return values;
}
function fingerprint(items: CommerceCart['items'], renewalId = ''): string {
  return createHash('sha256').update(JSON.stringify({ renewalId,items: items.map(item => ({ productId: item.productId,quantity: item.quantity,price: item.product.price,kind: item.product.kind,fulfillment: item.product.fulfillment,durationDays: item.product.durationDays,warrantyDays: item.product.warrantyDays })).sort((a,b) => a.productId.localeCompare(b.productId)) })).digest('hex');
}
function offset(page: number, pageSize: number, fallback = 50) {
  const size = Number.isSafeInteger(pageSize) ? Math.min(100,Math.max(1,pageSize)) : fallback;
  return { size,skip: ((Number.isSafeInteger(page) ? Math.min(1_000_000,Math.max(1,page)) : 1) - 1) * size };
}

/** Async commerce repository. Every workflow retains one PostgreSQL transaction. */
export function createPostgresCommerceStore(pool: Pool, options: { clock?: () => number; salesConfiguration?: () => SalesReviewConfiguration } = {}) {
  const clock = options.clock ?? Date.now; const now = () => new Date(clock());
  const sales = options.salesConfiguration ?? (() => ({ paymentSandbox: process.env.PAYMENT_SANDBOX,approvedProductHashes: process.env.COMMERCE_APPROVED_PRODUCT_HASHES }));
  async function audit(client: PoolClient, action: string, targetId: string, details: Record<string,unknown> = {}) {
    const actor = currentAuditActor();
    await client.query('INSERT INTO commerce_audit(id,action,target_id,details,created_at) VALUES($1,$2,$3,$4,$5)',[randomUUID(),action,targetId,JSON.stringify({ ...details,...(actor === undefined ? {} : { actor }) }),now()]);
  }
  async function requireUser(client: PoolClient, userId: string): Promise<void> {
    if (!uuid.test(userId)) throw new CommerceError('Vui lòng đăng nhập.',401);
    await postgresLock(client,ownerNamespace,userId);
    if (!(await client.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE',[userId])).rowCount) throw new CommerceError('Vui lòng đăng nhập.',401);
  }
  async function lockOrderOwner(client: PoolClient, id: string): Promise<void> {
    if (!uuid.test(id)) return;
    const initial = (await client.query('SELECT user_id FROM commerce_orders WHERE id=$1',[id])).rows[0];
    if (initial?.user_id) await requireUser(client,initial.user_id);
    else await postgresLock(client,ownerNamespace,'order:' + id);
  }
  async function expireInside(client: PoolClient, userId?: string): Promise<void> {
    const at = now();
    const rows = (await client.query("SELECT id,user_id FROM commerce_orders WHERE status='pending_payment' AND expires_at<=$1" + (userId === undefined ? '' : ' AND user_id=$2') + ' ORDER BY id LIMIT 500',[at,...(userId === undefined ? [] : [userId])])).rows;
    for (const row of rows) {
      const key = row.user_id ?? 'order:' + row.id;
      const acquired = (await client.query("SELECT pg_catalog.pg_try_advisory_xact_lock($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text)) AS acquired",[ownerNamespace,key])).rows[0].acquired;
      if (!acquired) continue;
      const expired = (await client.query("SELECT id FROM commerce_orders WHERE id=$1 AND status='pending_payment' AND expires_at<=$2 FOR UPDATE SKIP LOCKED",[row.id,at])).rows[0];
      if (!expired) continue;
      await client.query("UPDATE commerce_inventory SET status='available',item_id=NULL,updated_at=$1 WHERE status='reserved' AND item_id IN (SELECT id FROM commerce_order_items WHERE order_id=$2)",[at,row.id]);
      await client.query("UPDATE commerce_orders SET status='expired',updated_at=$1 WHERE id=$2",[at,row.id]);
      await transitionPromotion(client,String(row.id),'released',at);
      await transitionReferralWallet(client,String(row.id),'released',at);
      await audit(client,'order.expired',row.id);
    }
    // Do not wait on another customer's entitlement lock during a read cleanup.
    const subscriptions = (await client.query("SELECT id,user_id FROM commerce_subscriptions WHERE status IN ('active','cancelled') AND ends_at<=$1" + (userId === undefined ? '' : ' AND user_id=$2') + ' ORDER BY id LIMIT 500',[at,...(userId === undefined ? [] : [userId])])).rows;
    for (const row of subscriptions) {
      const acquired = (await client.query("SELECT pg_catalog.pg_try_advisory_xact_lock($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text)) AS acquired",[ownerNamespace,row.user_id ?? 'subscription:' + row.id])).rows[0].acquired;
      if (acquired) await client.query("UPDATE commerce_subscriptions SET status='expired' WHERE id IN (SELECT id FROM commerce_subscriptions WHERE id=$1 AND status IN ('active','cancelled') AND ends_at<=$2 FOR UPDATE SKIP LOCKED)",[row.id,at]);
    }
  }
  async function expire() { await withPostgresTransaction(pool,client => expireInside(client)); }
  async function productRow(client: Queryable, id: string, locked = false, includeRemoved = false): Promise<Row | undefined> {
    const row = (await client.query('SELECT p.*,c.name AS category_name FROM commerce_products p LEFT JOIN commerce_categories c ON c.id=p.category_id WHERE '+(includeRemoved?'':'p.deleted_at IS NULL AND ')+'(p.id::text=$1 OR p.slug=$1) ORDER BY CASE WHEN p.id::text=$1 THEN 0 ELSE 1 END LIMIT 1' + (locked ? ' FOR UPDATE OF p' : ''),[id])).rows[0];
    if (!row) return undefined;
    const counts = (await client.query("SELECT count(*) FILTER(WHERE status='available') AS available_count,count(*) FILTER(WHERE status='reserved') AS reserved_count,count(*) FILTER(WHERE status='sold') AS sold_count FROM commerce_inventory WHERE product_id=$1",[row.id])).rows[0];
    const media=(await productMediaFor(client,[String(row.id)])).get(String(row.id));
    return { ...row,...counts,media };
  }
  function product(row: Row): CommerceProduct {
    const current = { id: String(row.id),slug: String(row.slug),name: String(row.name),description: String(row.description),kind: row.kind as CommerceProduct['kind'],fulfillment: row.fulfillment as CommerceProduct['fulfillment'],price: numeric(row.price),durationDays: numeric(row.duration_days),warrantyDays: numeric(row.warranty_days),active: Boolean(row.active),availableCount: numeric(row.available_count),reservedCount: numeric(row.reserved_count),soldCount: numeric(row.sold_count),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at) };
    const review = reviewProductSales(current,sales());
    return { ...current,categoryId:row.category_id?String(row.category_id):null,categoryName:String(row.category_name??''),variantGroup:String(row.variant_group??''),variantLabel:String(row.variant_label??''),media:row.media as CommerceProduct['media'],active: current.active && review.allowed,salesReviewStatus: review.salesReviewStatus,salesReviewFingerprint: review.salesReviewFingerprint };
  }
  async function listProductsInside(client: Queryable, admin = false): Promise<CommerceProduct[]> {
    const rows = (await client.query("SELECT p.*,c.name AS category_name,count(i.id) FILTER(WHERE i.status='available') AS available_count,count(i.id) FILTER(WHERE i.status='reserved') AS reserved_count,count(i.id) FILTER(WHERE i.status='sold') AS sold_count FROM commerce_products p LEFT JOIN commerce_categories c ON c.id=p.category_id LEFT JOIN commerce_inventory i ON i.product_id=p.id WHERE p.deleted_at IS NULL" + (admin ? '' : ' AND p.active') + ' GROUP BY p.id,c.id ORDER BY p.created_at,p.id')).rows.map(product);
    const media=await productMediaFor(client,rows.map(row=>row.id));
    return rows.filter(row => admin || row.active).map(row=>({...row,media:media.get(row.id)}));
  }
  async function orderRow(client: Queryable, id: string, userId?: string, locked = false): Promise<Row | undefined> {
    if (!uuid.test(id) || (userId !== undefined && !uuid.test(userId))) return undefined;
    return (await client.query('SELECT * FROM commerce_orders WHERE id=$1' + (userId === undefined ? '' : ' AND user_id=$2') + (locked ? ' FOR UPDATE' : ''),[id,...(userId === undefined ? [] : [userId])])).rows[0];
  }
  async function isOrderSaleApprovedInside(client: Queryable, id: string): Promise<boolean> {
    const selected = await orderRow(client,id); if (!selected) return false;
    if (selected.payment_status !== 'pending') return true;
    const items = (await client.query('SELECT sales_review_fingerprint FROM commerce_order_items WHERE order_id=$1',[id])).rows;
    return items.length > 0 && items.every(item => isSalesFingerprintApproved(item.sales_review_fingerprint,sales()));
  }
  async function order(client: Queryable, row: Row, reveal = false): Promise<CommerceOrder> {
    const lines = (await client.query('SELECT i.*,(SELECT coalesce(sum(c.refunded_amount),0) FROM commerce_claims c WHERE c.item_id=i.id) AS refunded FROM commerce_order_items i WHERE i.order_id=$1 ORDER BY i.id',[row.id])).rows;
    const items: CommerceOrderItem[] = [];
    for (const item of lines) {
      const deliveries = reveal && item.delivered_at && row.payment_status !== 'pending' && numeric(item.refunded) === 0
        ? (await client.query("SELECT d.encrypted FROM commerce_deliveries d JOIN commerce_inventory i ON i.id=d.inventory_id AND i.item_id=d.item_id WHERE d.item_id=$1 AND i.status='sold' ORDER BY d.created_at,d.id",[item.id])).rows.map(delivery => decrypt(delivery.encrypted)) : [];
      items.push({ id: item.id,productId: item.product_id,productName: item.product_name,kind: item.kind,fulfillment: item.fulfillment,quantity: numeric(item.quantity),unitPrice: numeric(item.unit_price),subtotalAmount: numeric(item.subtotal_amount),discountAmount: numeric(item.discount_amount),totalAmount: numeric(item.total_amount),walletAmount:numeric(item.wallet_amount),durationDays: numeric(item.duration_days),warrantyDays: numeric(item.warranty_days),deliveredAt: item.delivered_at ? iso(item.delivered_at) : null,deliveries });
    }
    return { id: String(row.id),userId: row.user_id === null ? null : String(row.user_id),subtotalAmount: numeric(row.subtotal_amount),discountAmount: numeric(row.discount_amount),couponCode: String(row.coupon_code),totalAmount: numeric(row.total_amount),walletAmount:numeric(row.wallet_amount),externalAmount:numeric(row.total_amount)-numeric(row.wallet_amount),transferCode: String(row.transfer_code),status: row.status as CommerceOrder['status'],paymentStatus: row.payment_status as CommerceOrder['paymentStatus'],consentVersion: String(row.consent_version),expiresAt: iso(row.expires_at),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at),items };
  }
  async function getProduct(id: string, admin = false): Promise<CommerceProduct | null> {
    await expire(); const row = await productRow(pool,id); const selected = row ? product(row) : null;
    return selected && (admin || selected.active) ? selected : null;
  }
  async function listProducts(admin = false) { await expire(); return listProductsInside(pool,admin); }
  async function deleteProduct(id:string,expectedUpdatedAt:unknown){
    if(!uuid.test(id)||typeof expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(expectedUpdatedAt)))throw new CommerceError('Sản phẩm hoặc phiên bản không hợp lệ.');
    await withPostgresTransaction(pool,async client=>{
      const row=await productRow(client,id,true);
      if(!row)throw new CommerceError('Không tìm thấy sản phẩm.',404);
      if(iso(row.updated_at)!==expectedUpdatedAt)throw new CommerceError('Sản phẩm đã thay đổi. Vui lòng tải lại trước khi xóa.',409);
      await client.query('UPDATE commerce_products SET active=false,deleted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1',[id]);
      await client.query("UPDATE commerce_product_translation_fields SET status='failed',error_code='product_removed',lock_token=NULL,locked_at=NULL,version=version+1 WHERE product_id=$1 AND status IN('queued','processing')",[id]);
      await audit(client,'product.deleted',id);
    });
  }
  async function getOrder(id: string, userId?: string): Promise<CommerceOrder | null> {
    await expire(); return withPostgresTransaction(pool,async client => { const row = await orderRow(client,id,userId); return row ? order(client,row,true) : null; },{ isolation: 'repeatable read',readOnly: true });
  }
  async function listOrdersInside(client: Queryable, userId?: string, page = 1, pageSize = 50): Promise<CommerceOrder[]> {
    if (userId !== undefined && !uuid.test(userId)) return [];
    const bounds = offset(page,pageSize); const values = userId === undefined ? [] : [userId];
    const rows = (await client.query('SELECT * FROM commerce_orders' + (userId === undefined ? '' : ' WHERE user_id=$1') + ' ORDER BY created_at DESC,id DESC LIMIT $' + (values.length + 1) + ' OFFSET $' + (values.length + 2),[...values,bounds.size,bounds.skip])).rows;
    const result = []; for (const row of rows) result.push(await order(client,row)); return result;
  }
  async function listOrders(userId?: string, page = 1, pageSize = 50) { await expire(); return withPostgresTransaction(pool,client => listOrdersInside(client,userId,page,pageSize),{ isolation: 'repeatable read',readOnly: true }); }
  async function saveProduct(input: unknown, id?: string): Promise<CommerceProduct> {
    const data = object(input); const name = text(data.name,'Tên sản phẩm',150); const slug = text(data.slug,'Đường dẫn sản phẩm',100);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new CommerceError('Đường dẫn chỉ gồm chữ thường, số và dấu gạch nối.');
    const description = text(data.description,'Mô tả',5000,false);
    if (data.kind !== 'digital' && data.kind !== 'subscription') throw new CommerceError('Loại sản phẩm không hợp lệ.');
    if (data.fulfillment !== 'instant' && data.fulfillment !== 'manual') throw new CommerceError('Cách giao hàng không hợp lệ.');
    const price = integer(data.price,'Giá bán',1,maxMoney); const durationDays = integer(data.durationDays ?? 0,'Thời hạn',data.kind === 'subscription' ? 1 : 0,3650); const warrantyDays = integer(data.warrantyDays ?? 0,'Thời gian bảo hành',0,3650);
    if (data.kind === 'digital' && durationDays !== 0) throw new CommerceError('Sản phẩm số không phải thuê bao phải có thời hạn bằng 0.');
    if (data.active !== undefined && typeof data.active !== 'boolean') throw new CommerceError('Trạng thái sản phẩm không hợp lệ.');
    const review = reviewProductSales({ name,slug,description,kind: data.kind,fulfillment: data.fulfillment,price,durationDays,warrantyDays },sales());
    const active = data.active !== false && review.allowed;
    try {
      return await withPostgresTransaction(pool,async client => {
        const previous = id ? await productRow(client,id,true) : undefined;
        if (id && !previous) throw new CommerceError('Không tìm thấy sản phẩm.',404);
        const categoryId=data.categoryId===undefined?(previous?.category_id??null):data.categoryId;
        if(categoryId!==null&&(typeof categoryId!=='string'||!uuid.test(categoryId)))throw new CommerceError('Danh mục sản phẩm không hợp lệ.');
        const variantGroup=data.variantGroup===undefined?String(previous?.variant_group??''):text(data.variantGroup,'Nhóm biến thể',80,false);
        const variantLabel=data.variantLabel===undefined?String(previous?.variant_label??''):text(data.variantLabel,'Tên biến thể',80,false);
        if(variantGroup&&!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(variantGroup))throw new CommerceError('Nhóm biến thể chỉ gồm chữ thường, số và dấu gạch nối.');
        if(/[\u0000-\u001f\u007f]/.test(variantLabel))throw new CommerceError('Tên biến thể không hợp lệ.');
        if(categoryId){const category=(await client.query('SELECT active,deleted_at FROM commerce_categories WHERE id=$1 FOR KEY SHARE',[categoryId])).rows[0];if(!category||category.deleted_at||(!category.active&&categoryId!==previous?.category_id))throw new CommerceError('Danh mục không tồn tại hoặc đã ngừng sử dụng.',409);}
        if (previous && previous.kind !== data.kind && (await client.query('SELECT 1 FROM commerce_order_items WHERE product_id=$1 LIMIT 1',[previous.id])).rowCount) throw new CommerceError('Không thể đổi loại sản phẩm đã có đơn hàng.',409);
        if (previous && previous.fulfillment !== data.fulfillment && (await client.query('SELECT 1 FROM commerce_inventory WHERE product_id=$1 UNION ALL SELECT 1 FROM commerce_order_items WHERE product_id=$1 LIMIT 1',[previous.id])).rowCount) throw new CommerceError('Không thể đổi cách giao hàng sau khi sản phẩm đã có tồn kho hoặc đơn hàng. Vui lòng tạo sản phẩm mới.',409);
        const productId = previous ? String(previous.id) : randomUUID(); const at = now();
        if (previous) await client.query('UPDATE commerce_products SET slug=$1,name=$2,description=$3,kind=$4,fulfillment=$5,price=$6,duration_days=$7,warranty_days=$8,active=$9,updated_at=$10,category_id=$11,variant_group=$12,variant_label=$13 WHERE id=$14',[slug,name,description,data.kind,data.fulfillment,price,durationDays,warrantyDays,active,at,categoryId,variantGroup,variantLabel,productId]);
        else await client.query('INSERT INTO commerce_products(id,slug,name,description,kind,fulfillment,price,duration_days,warranty_days,active,created_at,updated_at,category_id,variant_group,variant_label) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13,$14)',[productId,slug,name,description,data.kind,data.fulfillment,price,durationDays,warrantyDays,active,at,categoryId,variantGroup,variantLabel]);
        await enqueueCatalogTranslations(client,'product',productId);
        await audit(client,previous ? 'product.updated' : 'product.created',productId); return product((await productRow(client,productId))!);
      });
    } catch (error) {
      const failure=error as {code?:string;constraint?:string};
      if(failure.code==='23505')throw new CommerceError(failure.constraint==='commerce_product_variant_term_idx'?'Nhóm biến thể đã có sản phẩm cùng thời hạn.':'Đường dẫn sản phẩm đã tồn tại.',409);
      if(failure.code==='23514'&&String((error as Error).message).includes('variants must share'))throw new CommerceError('Các biến thể phải có cùng loại sản phẩm và danh mục.',409);
      throw error;
    }
  }
  async function addInventory(productId: string, input: string[]): Promise<CommerceProduct> {
    const values = payloadValues(input);
    try {
      return await withPostgresTransaction(pool,async client => {
        const selected = await productRow(client,productId,true); if (!selected) throw new CommerceError('Không tìm thấy sản phẩm.',404);
        const hashes = values.map(digest);
        if ((await client.query('SELECT 1 FROM commerce_inventory WHERE product_id=$1 AND digest=ANY($2::text[]) LIMIT 1',[selected.id,hashes])).rowCount) throw new CommerceError('Nội dung này đã được nhập kho.',409);
        const at = now();
        await client.query("INSERT INTO commerce_inventory(id,product_id,encrypted,digest,status,created_at,updated_at) SELECT imported.id,$1,imported.encrypted,imported.digest,'available',$5,$5 FROM unnest($2::uuid[],$3::text[],$4::text[]) AS imported(id,encrypted,digest)",[selected.id,values.map(() => randomUUID()),values.map(encrypt),hashes,at]);
        await audit(client,'inventory.imported',String(selected.id),{ quantity: values.length }); return product((await productRow(client,String(selected.id)))!);
      });
    } catch (error) { if ((error as { code?: string }).code === '23505') throw new CommerceError('Nội dung này đã được nhập kho.',409); throw error; }
  }
  async function cartInside(client: Queryable, userId: string): Promise<CommerceCart> {
    const rows = (await client.query('SELECT product_id,quantity FROM commerce_cart_items WHERE user_id=$1 ORDER BY product_id',[userId])).rows;
    const items: CommerceCart['items'] = [];
    for (const row of rows) { const selected = product((await productRow(client,row.product_id,false,true))!); items.push({ productId: selected.id,quantity: numeric(row.quantity),product: selected,lineTotal: selected.price * numeric(row.quantity) }); }
    return { items,totalAmount: items.reduce((sum,item) => sum + item.lineTotal,0) };
  }
  async function getCart(userId: string): Promise<CommerceCart> { return withPostgresTransaction(pool,async client => { await requireUser(client,userId); await expireInside(client,userId); return cartInside(client,userId); }); }
  async function setCartItem(userId: string, productId: string, quantity: number): Promise<CommerceCart> {
    integer(quantity,'Số lượng',0,20);
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      if (quantity === 0) { if (uuid.test(productId)) await client.query('DELETE FROM commerce_cart_items WHERE user_id=$1 AND product_id=$2',[userId,productId]); return cartInside(client,userId); }
      const row = await productRow(client,productId); const selected = row ? product(row) : null;
      if (!selected?.active) throw new CommerceError('Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.',404);
      if (selected.kind === 'subscription' && quantity !== 1) throw new CommerceError('Mỗi thuê bao được mua riêng để quản lý thời hạn.');
      if (selected.availableCount < quantity) throw new CommerceError('Sản phẩm không đủ tồn kho.',409);
      if (!(await client.query('SELECT 1 FROM commerce_cart_items WHERE user_id=$1 AND product_id=$2',[userId,selected.id])).rowCount && numeric((await client.query('SELECT count(*) AS count FROM commerce_cart_items WHERE user_id=$1',[userId])).rows[0].count) >= 50) throw new CommerceError('Giỏ hàng tối đa 50 sản phẩm.');
      await client.query('INSERT INTO commerce_cart_items(user_id,product_id,quantity) VALUES($1,$2,$3) ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=excluded.quantity',[userId,selected.id,quantity]);
      return cartInside(client,userId);
    });
  }
  async function clearCart(userId: string): Promise<CommerceCart> { return withPostgresTransaction(pool,async client => { await requireUser(client,userId); await client.query('DELETE FROM commerce_cart_items WHERE user_id=$1',[userId]); return cartInside(client,userId); }); }
  async function uniqueIdentity(client: PoolClient): Promise<{ id: string; code: string }> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = randomUUID(); const part = id.replaceAll('-','').slice(0,12).toUpperCase(); const code = 'DATHO' + part;
      await postgresLock(client,1_414_021_721,code);
      if ((await client.query('SELECT 1 FROM payment_code_registry WHERE code=$1',[code])).rowCount) continue;
      return { id,code };
    }
    throw new CommerceError('Chưa tạo được mã thanh toán. Vui lòng thử lại.',503);
  }
  async function createOrderInside(client: PoolClient, userId: string, key: string, consentVersion: string, cart: CommerceCart, renewalId = '', selection = 'all',coupon = '',credit = 0): Promise<CommerceOrder> {
    checkConsent(consentVersion);
    if (!cart.items.length || !Number.isSafeInteger(cart.totalAmount) || cart.totalAmount < 1 || cart.totalAmount > 50 * 20 * maxMoney) throw new CommerceError('Giỏ hàng không hợp lệ.');
    // Lock catalog rows in canonical order before inventory selection, and
    // re-read their prices; a concurrent catalog edit cannot alter a snapshot.
    for (const line of [...cart.items].sort((a,b) => a.productId.localeCompare(b.productId))) {
      const row = await productRow(client,line.productId,true); const selected = row ? product(row) : null;
      if (!selected?.active) throw new CommerceError('Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.',409);
      if (fingerprint([{ ...line,product: selected }],renewalId) !== fingerprint([line],renewalId)) throw new CommerceError('Sản phẩm vừa thay đổi. Vui lòng kiểm tra lại giỏ hàng.',409);
      line.product = selected;
    }
    const at = now(); const quote = await preparePromotionQuote(client,userId,cart,coupon,at,true);
    const tender=await quoteReferralWallet(client,userId,quote.totalAmount,credit);const allocated=allocateWallet(quote.items,credit);
    const identity = await uniqueIdentity(client); const expires = new Date(clock()+reservationMinutes*60_000);
    await client.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,renewal_subscription_id,expires_at,created_at,updated_at,checkout_selection,subtotal_amount,discount_amount,coupon_code,promotion_id,wallet_amount) VALUES($1,$2,$3,$4,'pending_payment','pending',$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16)",[identity.id,userId,quote.totalAmount,identity.code,key,fingerprint(cart.items,renewalId),consentVersion,renewalId || null,expires,at,selection,quote.subtotalAmount,quote.discountAmount,quote.coupon?.code ?? '',quote.coupon?.id ?? null,tender.walletAmount]);
    for (const line of cart.items) {
      const p = line.product; if (p.kind === 'subscription' && line.quantity !== 1) throw new CommerceError('Mỗi thuê bao được mua riêng để quản lý thời hạn.');
      const units = renewalId ? [] : (await client.query("SELECT id FROM commerce_inventory WHERE product_id=$1 AND status='available' ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED",[p.id,line.quantity])).rows;
      if (!renewalId && units.length !== line.quantity) throw new CommerceError('Sản phẩm không đủ tồn kho.',409);
      const itemId = randomUUID();
      const priced = quote.items.find(item => item.productId===p.id)!;
      const wallet=allocated[quote.items.findIndex(item=>item.productId===p.id)];
      await client.query('INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days,sales_review_fingerprint,subtotal_amount,discount_amount,wallet_amount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',[itemId,identity.id,p.id,p.name,p.kind,renewalId ? 'instant' : p.fulfillment,line.quantity,p.price,priced.totalAmount,p.durationDays,p.warrantyDays,p.salesReviewFingerprint,priced.subtotalAmount,priced.discountAmount,wallet]);
      for (const unit of units) await client.query("UPDATE commerce_inventory SET status='reserved',item_id=$1,updated_at=$2 WHERE id=$3 AND status='available'",[itemId,at,unit.id]);
    }
    await reservePromotion(client,userId,identity.id,quote,expires,at);
    await reserveReferralWallet(client,userId,identity.id,tender.walletAmount,expires,at);await snapshotReferralOrder(client,identity.id,at);
    await audit(client,'order.created',identity.id,{ totalAmount: quote.totalAmount,renewal: Boolean(renewalId) }); return order(client,(await orderRow(client,identity.id))!);
  }
  async function quoteCart(userId: string,productIds?: unknown,rawCouponCode: unknown = '',credit:unknown=0): Promise<PromotionQuote & WalletQuote> {
    const selected = checkoutProducts(productIds); const code = normalizeCouponCode(rawCouponCode);
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const cart = await cartInside(client,userId); const items = selected===null ? cart.items : cart.items.filter(item => selected.includes(item.productId));
      if (selected!==null && items.length!==selected.length) throw new CommerceError('Sản phẩm được chọn không còn trong giỏ hàng của bạn.',409);
      if (items.some(item => !item.product.active)) throw new CommerceError('Có sản phẩm hiện không còn mở bán.',409);
      const quote=await preparePromotionQuote(client,userId,{ items,totalAmount: items.reduce((sum,item)=>sum+item.lineTotal,0) },code,now());return {...quote,...await quoteReferralWallet(client,userId,quote.totalAmount,credit)};
    });
  }
  async function checkout(userId: string, idempotencyKey: string, consentVersion: string, productIds?: unknown,rawCouponCode: unknown = '',requestedCredit:unknown=0): Promise<CommerceOrder> {
    const key = text(idempotencyKey,'Khóa chống tạo lặp',128);
    const code = normalizeCouponCode(rawCouponCode);
    const credit=walletAmount(requestedCredit);
    if (productIds !== undefined && (!Array.isArray(productIds) || productIds.length < 1 || productIds.length > 50 || productIds.some(id => typeof id !== 'string' || !id || id.length > 128 || id.includes('\u0000')) || new Set(productIds).size !== productIds.length)) throw new CommerceError('Vui lòng chọn từ 1 đến 50 sản phẩm khác nhau trong giỏ.');
    const selected = productIds === undefined ? null : [...productIds as string[]].sort(); const selection = selected === null ? 'all' : JSON.stringify(selected);
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const fullCart = await cartInside(client,userId); const items = selected === null ? fullCart.items : fullCart.items.filter(item => selected.includes(item.productId));
      const cart = { items,totalAmount: items.reduce((sum,item) => sum + item.lineTotal,0) };
      const existing = (await client.query('SELECT * FROM commerce_orders WHERE user_id=$1 AND idempotency_key=$2',[userId,key])).rows[0];
      if (existing) {
        if (existing.renewal_subscription_id || existing.checkout_selection !== selection || existing.coupon_code!==code || numeric(existing.wallet_amount)!==credit || (cart.items.length && existing.fingerprint !== fingerprint(cart.items))) throw new CommerceError('Khóa này đã dùng cho giỏ hàng, mã giảm giá hoặc số dư khác.',409);
        if (existing.payment_status === 'pending' && !await isOrderSaleApprovedInside(client,String(existing.id))) throw new CommerceError('Đơn hàng chưa được xác minh để nhận thanh toán.',409);
        return order(client,existing);
      }
      if (selected !== null && cart.items.length !== selected.length) throw new CommerceError('Sản phẩm được chọn không còn trong giỏ hàng của bạn.',409);
      const result = await createOrderInside(client,userId,key,consentVersion,cart,'',selection,code,credit);
      if (selected === null) await client.query('DELETE FROM commerce_cart_items WHERE user_id=$1',[userId]);
      else await client.query('DELETE FROM commerce_cart_items WHERE user_id=$1 AND product_id=ANY($2::uuid[])',[userId,selected]);
      return result;
    });
  }

  async function cancelOrder(id: string, userId: string): Promise<CommerceOrder> {
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const existing = await orderRow(client,id,userId,true); if (!existing) throw new CommerceError('Không tìm thấy đơn hàng.',404);
      if (['cancelled','expired'].includes(String(existing.status))) return order(client,existing);
      if (existing.status !== 'pending_payment') throw new CommerceError('Đơn đã thanh toán phải được xử lý qua yêu cầu hoàn tiền.',409);
      await client.query("UPDATE commerce_inventory SET status='available',item_id=NULL,updated_at=$1 WHERE status='reserved' AND item_id IN (SELECT id FROM commerce_order_items WHERE order_id=$2)",[now(),id]);
      await client.query("UPDATE commerce_orders SET status='cancelled',updated_at=$1 WHERE id=$2",[now(),id]);
      await transitionPromotion(client,id,'released',now());
      await transitionReferralWallet(client,id,'released',now());
      await audit(client,'order.cancelled',id); return order(client,(await orderRow(client,id))!);
    });
  }
  async function findOrderByTransferCode(code: string): Promise<CommerceOrder | null> {
    if (!/^DATHO[A-F0-9]{12}$/.test(code)) return null;
    await expire();
    return withPostgresTransaction(pool,async client => { const row = (await client.query('SELECT * FROM commerce_orders WHERE transfer_code=$1',[code])).rows[0]; return row ? order(client,row) : null; },{ isolation: 'repeatable read',readOnly: true });
  }
  async function requireRenewable(client: Queryable, selected: Row): Promise<void> {
    if ((await client.query("SELECT 1 FROM commerce_claims WHERE item_id=$1 AND (refunded_amount>0 OR status='refund_approved')",[selected.item_id])).rowCount || !(await client.query("SELECT 1 FROM commerce_inventory WHERE item_id=$1 AND status='sold'",[selected.item_id])).rowCount) throw new CommerceError('Thuê bao gốc đã bị thu hồi hoặc đang chờ hoàn tiền; vui lòng mua mới để nhận thông tin sử dụng mới.',409);
    if ((await client.query("SELECT 1 FROM commerce_claims c JOIN commerce_subscription_periods p ON p.item_id=c.item_id WHERE p.subscription_id=$1 AND c.status='refund_approved'",[selected.id])).rowCount) throw new CommerceError('Thuê bao có kỳ đang chờ hoàn tiền; vui lòng hoàn tất đối soát trước khi gia hạn.',409);
  }
  async function activateSubscription(client: PoolClient, item: Row, parent: Row): Promise<void> {
    if (item.kind !== 'subscription') return;
    const at = now();
    if (parent.renewal_subscription_id) {
      const selected = (await client.query('SELECT * FROM commerce_subscriptions WHERE id=$1 AND user_id=$2 FOR UPDATE',[parent.renewal_subscription_id,parent.user_id])).rows[0];
      if (!selected) throw new CommerceError('Không tìm thấy thuê bao cần gia hạn.',409);
      await requireRenewable(client,selected);
      const start = new Date(Math.max(clock(),new Date(iso(selected.ends_at)).getTime())); const end = new Date(start.getTime() + numeric(item.duration_days) * day);
      await client.query("UPDATE commerce_subscriptions SET status='active',ends_at=$1,cancelled_at=NULL WHERE id=$2",[end,selected.id]);
      await client.query('INSERT INTO commerce_subscription_periods(item_id,subscription_id,duration_days,starts_at,ends_at,revoked) VALUES($1,$2,$3,$4,$5,false)',[item.id,selected.id,item.duration_days,start,end]);
      await audit(client,'subscription.renewed',String(selected.id),{ orderId: parent.id,endsAt: end.toISOString() });
    } else {
      const id = randomUUID(); const end = new Date(clock() + numeric(item.duration_days) * day);
      await client.query("INSERT INTO commerce_subscriptions(id,user_id,order_id,item_id,product_id,product_name,status,starts_at,ends_at,created_at) VALUES($1,$2,$3,$4,$5,$6,'active',$7,$8,$7)",[id,parent.user_id,parent.id,item.id,item.product_id,item.product_name,at,end]);
      await client.query('INSERT INTO commerce_subscription_periods(item_id,subscription_id,duration_days,starts_at,ends_at) VALUES($1,$2,$3,$4,$5)',[item.id,id,item.duration_days,at,end]);
      await audit(client,'subscription.started',id,{ orderId: parent.id });
    }
  }
  async function deliverItem(client: PoolClient, item: Row, parent: Row, supplied?: string[]): Promise<void> {
    if (item.delivered_at) return;
    if (!parent.renewal_subscription_id) {
      const units = (await client.query("SELECT * FROM commerce_inventory WHERE item_id=$1 AND status='reserved' ORDER BY created_at,id FOR UPDATE",[item.id])).rows;
      if (units.length !== numeric(item.quantity)) throw new CommerceError('Tồn kho giữ chỗ không đủ để giao hàng.',409);
      if (item.fulfillment === 'manual' && supplied === undefined) throw new CommerceError('Vui lòng nhập nội dung bàn giao thực tế cho sản phẩm thủ công.');
      const values = supplied === undefined ? units.map(unit => decrypt(unit.encrypted)) : payloadValues(supplied,numeric(item.quantity));
      for (let index = 0; index < units.length; index++) {
        const unit = units[index]; const value = values[index]; const hash = digest(value);
        if ((await client.query('SELECT 1 FROM commerce_inventory WHERE product_id=$1 AND digest=$2 AND id<>$3',[item.product_id,hash,unit.id])).rowCount) throw new CommerceError('Nội dung giao hàng đã có trong kho hoặc đã được bán.',409);
        const encrypted = supplied === undefined ? unit.encrypted : encrypt(value);
        await client.query("UPDATE commerce_inventory SET status='sold',encrypted=$1,digest=$2,updated_at=$3 WHERE id=$4",[encrypted,hash,now(),unit.id]);
        await client.query('INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted,created_at) VALUES($1,$2,$3,$4,$5)',[randomUUID(),item.id,unit.id,encrypted,now()]);
      }
    } else if (supplied?.length) throw new CommerceError('Gia hạn không yêu cầu giao lại thông tin đăng nhập.');
    await client.query('UPDATE commerce_order_items SET delivered_at=$1 WHERE id=$2',[now(),item.id]);
    await activateSubscription(client,item,parent); await audit(client,'item.delivered',String(item.id),{ orderId: parent.id,quantity: item.quantity });
  }
  async function settleOrder(client: PoolClient, id: string): Promise<void> {
    if (!(await client.query('SELECT 1 FROM commerce_order_items i WHERE i.order_id=$1 AND i.delivered_at IS NULL AND NOT EXISTS(SELECT 1 FROM commerce_claims c WHERE c.item_id=i.id AND c.refunded_amount>0)',[id])).rowCount) await client.query("UPDATE commerce_orders SET status='fulfilled',updated_at=$1 WHERE id=$2 AND status='paid'",[now(),id]);
    await accrueReferralOrder(client,id,now());
  }
  async function confirmPayment(txId: string, orderId: string, amount: number, payload: string): Promise<'confirmed' | 'duplicate' | 'ignored'> {
    if (typeof txId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(txId) || !uuid.test(orderId) || !Number.isSafeInteger(amount) || amount < 1 || typeof payload !== 'string' || payload.length > 64_000) return 'ignored';
    let parsed: unknown; try { parsed = JSON.parse(payload); } catch { return 'ignored'; }
    return withPostgresTransaction(pool,async client => {
      await postgresLock(client,1_414_021_716,txId);
      if ((await client.query('SELECT 1 FROM payment_transaction_registry WHERE transaction_id=$1',[txId])).rowCount) return 'duplicate';
      await lockOrderOwner(client,orderId);
      const initial = await orderRow(client,orderId); if (initial?.user_id) await expireInside(client,String(initial.user_id));
      await lockPromotionForOrder(client,orderId);
      const selected = await orderRow(client,orderId,undefined,true);
      if (!selected || !selected.user_id || selected.status !== 'pending_payment' || selected.payment_status !== 'pending' || numeric(selected.total_amount)-numeric(selected.wallet_amount) !== amount || new Date(iso(selected.expires_at)).getTime() <= clock()) return 'ignored';
      if (!await isOrderSaleApprovedInside(client,orderId)) throw new CommerceError('Đơn hàng chưa được xác minh để nhận thanh toán.',409);
      await lockReferralOrderWallets(client,orderId);
      await client.query("INSERT INTO payment_transaction_registry(transaction_id,domain,commerce_order_id,created_at) VALUES($1,'commerce',$2,$3)",[txId,orderId,now()]);
      await client.query('INSERT INTO commerce_payments(transaction_id,order_id,amount,payload,created_at) VALUES($1,$2,$3,$4,$5)',[txId,orderId,amount,JSON.stringify(parsed),now()]);
      await client.query("UPDATE commerce_orders SET status='paid',payment_status='confirmed',updated_at=$1 WHERE id=$2",[now(),orderId]);
      await transitionPromotion(client,orderId,'consumed',now());
      await transitionReferralWallet(client,orderId,'captured',now());
      const paid = (await orderRow(client,orderId))!;
      const items = (await client.query("SELECT * FROM commerce_order_items WHERE order_id=$1 AND fulfillment='instant' AND delivered_at IS NULL ORDER BY id",[orderId])).rows;
      for (const item of items) await deliverItem(client,item,paid);
      await settleOrder(client,orderId); await audit(client,'payment.confirmed',orderId,{ transactionId: txId,amount }); return 'confirmed';
    });
  }
  async function fulfillOrder(orderId: string, deliveries: CommerceDeliveryInput[] = []): Promise<CommerceOrder> {
    if (!Array.isArray(deliveries) || deliveries.length > 50) throw new CommerceError('Danh sách giao hàng không hợp lệ.');
    return withPostgresTransaction(pool,async client => {
      await lockOrderOwner(client,orderId); const initial = await orderRow(client,orderId); if (initial?.user_id) await expireInside(client,String(initial.user_id));
      const selected = await orderRow(client,orderId,undefined,true); if (!selected) throw new CommerceError('Không tìm thấy đơn hàng.',404);
      if (selected.status === 'fulfilled' && deliveries.length === 0) return order(client,selected,true);
      if (selected.status !== 'paid' || !['confirmed','partially_refunded'].includes(String(selected.payment_status))) throw new CommerceError('Chỉ được giao đơn đã xác nhận thanh toán.',409);
      const items = (await client.query('SELECT * FROM commerce_order_items WHERE order_id=$1 ORDER BY id',[orderId])).rows;
      if ((await client.query("SELECT 1 FROM commerce_claims c JOIN commerce_order_items i ON i.id=c.item_id WHERE i.order_id=$1 AND i.delivered_at IS NULL AND c.status='refund_approved' LIMIT 1",[orderId])).rowCount) throw new CommerceError('Đơn hàng có sản phẩm đang chờ đối soát hoàn tiền; chưa thể bàn giao thêm.',409);
      const supplied = new Map<string,string[]>();
      for (const raw of deliveries) {
        const value = object(raw); const itemId = text(value.itemId,'Mã dòng hàng',100); const item = items.find(line => line.id === itemId);
        if (!item || item.delivered_at || item.fulfillment !== 'manual' || supplied.has(itemId) || (await client.query('SELECT 1 FROM commerce_claims WHERE item_id=$1 AND refunded_amount>0',[itemId])).rowCount) throw new CommerceError('Dòng hàng giao thủ công không hợp lệ.',409);
        if (!Array.isArray(value.payloads)) throw new CommerceError('Nội dung giao hàng không hợp lệ.'); supplied.set(itemId,value.payloads as string[]);
      }
      for (const id of [...new Set(items.map(item => String(item.product_id)))].sort()) await productRow(client,id,true);
      for (const item of items) if (!item.delivered_at && !(await client.query('SELECT 1 FROM commerce_claims WHERE item_id=$1 AND refunded_amount>0',[item.id])).rowCount) await deliverItem(client,item,selected,supplied.get(String(item.id)));
      await settleOrder(client,orderId); await audit(client,'order.fulfilled',orderId); return order(client,(await orderRow(client,orderId))!,true);
    });
  }
  function subscription(row: Row): CommerceSubscription {
    return { id: String(row.id),userId: row.user_id === null ? null : String(row.user_id),orderId: String(row.order_id),itemId: String(row.item_id),productId: String(row.product_id),productName: String(row.product_name),status: row.status as CommerceSubscription['status'],startsAt: iso(row.starts_at),endsAt: iso(row.ends_at),cancelledAt: row.cancelled_at === null ? null : iso(row.cancelled_at),createdAt: iso(row.created_at) };
  }
  async function listSubscriptions(userId?: string): Promise<CommerceSubscription[]> {
    if (userId !== undefined && !uuid.test(userId)) return [];
    await expire(); return (await pool.query('SELECT * FROM commerce_subscriptions' + (userId === undefined ? '' : ' WHERE user_id=$1') + ' ORDER BY created_at DESC,id DESC',userId === undefined ? [] : [userId])).rows.map(subscription);
  }
  async function cancelSubscription(id: string, userId: string): Promise<CommerceSubscription> {
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const selected = uuid.test(id) ? (await client.query('SELECT * FROM commerce_subscriptions WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId])).rows[0] : undefined;
      if (!selected) throw new CommerceError('Không tìm thấy thuê bao.',404);
      if (selected.status !== 'active') return subscription(selected);
      const result = (await client.query("UPDATE commerce_subscriptions SET status='cancelled',cancelled_at=$1 WHERE id=$2 RETURNING *",[now(),id])).rows[0];
      await audit(client,'subscription.cancelled',id); return subscription(result);
    });
  }
  async function renewSubscription(id: string, userId: string, idempotencyKey: string, consentVersion: string): Promise<CommerceOrder> {
    const key = text(idempotencyKey,'Khóa chống tạo lặp',128);
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const selected = uuid.test(id) ? (await client.query('SELECT * FROM commerce_subscriptions WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId])).rows[0] : undefined;
      if (!selected) throw new CommerceError('Không tìm thấy thuê bao.',404);
      const existing = (await client.query('SELECT * FROM commerce_orders WHERE user_id=$1 AND idempotency_key=$2',[userId,key])).rows[0];
      if (existing) {
        if (existing.renewal_subscription_id !== id) throw new CommerceError('Khóa này đã dùng cho đơn hàng khác.',409);
        if (existing.payment_status === 'pending' && !await isOrderSaleApprovedInside(client,String(existing.id))) throw new CommerceError('Đơn gia hạn chưa được xác minh để nhận thanh toán.',409);
        return order(client,existing);
      }
      await requireRenewable(client,selected);
      const row = await productRow(client,String(selected.product_id)); const current = row ? product(row) : null;
      if (!current?.active || current.kind !== 'subscription') throw new CommerceError('Thuê bao này hiện không hỗ trợ gia hạn hoặc chưa được xác minh mở bán.',409);
      return createOrderInside(client,userId,key,consentVersion,{ items: [{ productId: current.id,quantity: 1,product: current,lineTotal: current.price }],totalAmount: current.price },id);
    });
  }
  async function cancelPendingRenewals(client: PoolClient, id: string) {
    const rows = (await client.query("UPDATE commerce_orders SET status='cancelled',updated_at=$1 WHERE renewal_subscription_id=$2 AND status='pending_payment' RETURNING id",[now(),id])).rows;
    for (const row of rows) { await transitionReferralWallet(client,String(row.id),'released',now());await audit(client,'renewal.cancelled_source_refund',row.id); }
  }
  function claim(row: Row): CommerceClaim {
    return { id: String(row.id),userId: row.user_id === null ? null : String(row.user_id),orderId: String(row.order_id),itemId: String(row.item_id),kind: row.kind as CommerceClaim['kind'],reason: String(row.reason),status: row.status as CommerceClaim['status'],note: String(row.note),approvedAmount: numeric(row.approved_amount),refundedAmount: numeric(row.refunded_amount),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at) };
  }
  async function listClaims(userId?: string): Promise<CommerceClaim[]> {
    if (userId !== undefined && !uuid.test(userId)) return [];
    return (await pool.query('SELECT * FROM commerce_claims' + (userId === undefined ? '' : ' WHERE user_id=$1') + ' ORDER BY created_at DESC,id DESC',userId === undefined ? [] : [userId])).rows.map(claim);
  }
  async function createClaim(userId: string, orderId: string, input: { itemId: string; kind: 'warranty' | 'refund'; reason: string }): Promise<CommerceClaim> {
    const data = object(input); const itemId = text(data.itemId,'Mã dòng hàng',100); const reason = text(data.reason,'Lý do',2000);
    if (data.kind !== 'warranty' && data.kind !== 'refund') throw new CommerceError('Loại yêu cầu không hợp lệ.');
    return withPostgresTransaction(pool,async client => {
      await requireUser(client,userId); await expireInside(client,userId);
      const parent = await orderRow(client,orderId,userId,true); if (!parent) throw new CommerceError('Không tìm thấy đơn hàng.',404);
      const item = uuid.test(itemId) ? (await client.query('SELECT * FROM commerce_order_items WHERE id=$1 AND order_id=$2',[itemId,orderId])).rows[0] : undefined;
      if (!item) throw new CommerceError('Không tìm thấy sản phẩm trong đơn.',404);
      if (parent.payment_status === 'pending' || ['refunded','cancelled','expired'].includes(String(parent.status))) throw new CommerceError('Đơn hàng chưa đủ điều kiện yêu cầu hỗ trợ.',409);
      const returned = numeric((await client.query('SELECT coalesce(sum(refunded_amount),0) AS amount FROM commerce_claims WHERE item_id=$1',[itemId])).rows[0].amount);
      if (returned >= numeric(item.total_amount) || (data.kind === 'warranty' && returned > 0)) throw new CommerceError('Sản phẩm đã được xử lý hoàn tiền.',409);
      if ((await client.query("SELECT 1 FROM commerce_claims WHERE item_id=$1 AND status IN ('open','refund_approved')",[itemId])).rowCount) throw new CommerceError('Sản phẩm đang có yêu cầu chờ xử lý.',409);
      if (data.kind === 'warranty') {
        if (!item.delivered_at || numeric(item.warranty_days) <= 0 || clock() > new Date(item.delivered_at).getTime() + numeric(item.warranty_days) * day) throw new CommerceError('Sản phẩm đã hết thời hạn hoặc chưa đủ điều kiện bảo hành.',409);
        if (parent.renewal_subscription_id) throw new CommerceError('Vui lòng tạo bảo hành từ đơn mua thuê bao ban đầu.',409);
      } else if (item.delivered_at && clock() > new Date(item.delivered_at).getTime() + refundWindowDays * day) throw new CommerceError('Sản phẩm đã hết thời hạn yêu cầu hoàn tiền.',409);
      // A settlement holds only wallet rows; claims take the same locks after
      // their order locks so a newly open claim cannot race reward release.
      await lockReferralOrderWallets(client,orderId);
      const at = now(); const id = randomUUID();
      const result = claim((await client.query("INSERT INTO commerce_claims(id,user_id,order_id,item_id,kind,reason,status,note,approved_amount,refunded_amount,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'open','',0,0,$7,$7) RETURNING *",[id,userId,orderId,itemId,data.kind,reason,at])).rows[0]);
      await audit(client,'claim.created',id,{ kind: data.kind,orderId }); return result;
    });
  }
  async function claimContext(client: PoolClient, id: string): Promise<{ selected: Row; item: Row; parent: Row }> {
    const initial = uuid.test(id) ? (await client.query('SELECT order_id FROM commerce_claims WHERE id=$1',[id])).rows[0] : undefined;
    if (!initial) throw new CommerceError('Không tìm thấy yêu cầu hỗ trợ.',404);
    await lockOrderOwner(client,initial.order_id); const parent = (await orderRow(client,initial.order_id,undefined,true))!;
    const selected = (await client.query('SELECT * FROM commerce_claims WHERE id=$1 FOR UPDATE',[id])).rows[0];
    const item = (await client.query('SELECT * FROM commerce_order_items WHERE id=$1 FOR UPDATE',[selected.item_id])).rows[0];
    return { selected,item,parent };
  }
  async function resolveClaim(id: string, input: { action: 'reject' | 'replace' | 'approve_refund'; note: string; payloads?: string[] }): Promise<CommerceClaim> {
    const data = object(input); const note = text(data.note,'Ghi chú xử lý',2000,false);
    if (!['reject','replace','approve_refund'].includes(String(data.action))) throw new CommerceError('Thao tác xử lý không hợp lệ.');
    return withPostgresTransaction(pool,async client => {
      const { selected,item } = await claimContext(client,id);
      if (selected.status !== 'open') throw new CommerceError('Yêu cầu này đã được xử lý.',409);
      if (data.action === 'reject') await client.query("UPDATE commerce_claims SET status='rejected',note=$1,updated_at=$2 WHERE id=$3",[note,now(),id]);
      else if (data.action === 'approve_refund') {
        if (selected.kind !== 'refund') throw new CommerceError('Chỉ yêu cầu hoàn tiền mới được duyệt hoàn tiền.',409);
        const period = (await client.query('SELECT subscription_id,ends_at FROM commerce_subscription_periods WHERE item_id=$1',[item.id])).rows[0];
        if (period) {
          if ((await client.query("SELECT 1 FROM commerce_subscription_periods p JOIN commerce_order_items i ON i.id=p.item_id JOIN commerce_orders o ON o.id=i.order_id WHERE p.subscription_id=$1 AND p.ends_at>$2 AND o.payment_status IN ('confirmed','partially_refunded')",[period.subscription_id,period.ends_at])).rowCount) throw new CommerceError('Vui lòng hoàn tiền các kỳ gia hạn mới hơn trước khi hoàn kỳ này hoặc thu hồi thuê bao gốc.',409);
          await cancelPendingRenewals(client,period.subscription_id);
        }
        const returned = numeric((await client.query('SELECT coalesce(sum(refunded_amount),0) AS amount FROM commerce_claims WHERE item_id=$1',[item.id])).rows[0].amount); const amount = numeric(item.total_amount) - returned;
        if (amount <= 0) throw new CommerceError('Sản phẩm đã được hoàn tiền đầy đủ.',409);
        await client.query("UPDATE commerce_claims SET status='refund_approved',note=$1,approved_amount=$2,updated_at=$3 WHERE id=$4",[note,amount,now(),id]);
      } else {
        if (selected.kind !== 'warranty' || !item.delivered_at) throw new CommerceError('Chỉ yêu cầu bảo hành đã giao hàng mới được đổi sản phẩm.',409);
        if ((await client.query('SELECT 1 FROM commerce_claims WHERE item_id=$1 AND refunded_amount>0',[item.id])).rowCount) throw new CommerceError('Không thể đổi sản phẩm đã hoàn tiền.',409);
        await productRow(client,String(item.product_id),true);
        const units = (await client.query("SELECT * FROM commerce_inventory WHERE product_id=$1 AND status='available' ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED",[item.product_id,item.quantity])).rows;
        if (units.length !== numeric(item.quantity)) throw new CommerceError('Chưa đủ tồn kho thay thế. Yêu cầu vẫn chờ xử lý.',409);
        const values = item.fulfillment === 'manual' ? payloadValues(data.payloads,numeric(item.quantity)) : units.map(unit => decrypt(unit.encrypted));
        for (let index = 0; index < units.length; index++) if ((await client.query('SELECT 1 FROM commerce_inventory WHERE product_id=$1 AND digest=$2 AND id<>$3',[item.product_id,digest(values[index]),units[index].id])).rowCount) throw new CommerceError('Nội dung thay thế đã có trong kho hoặc đã được bán.',409);
        await client.query("UPDATE commerce_inventory SET status='retired',updated_at=$1 WHERE item_id=$2 AND status='sold'",[now(),item.id]);
        for (let index = 0; index < units.length; index++) {
          const unit = units[index]; const encrypted = item.fulfillment === 'manual' ? encrypt(values[index]) : unit.encrypted;
          await client.query("UPDATE commerce_inventory SET status='sold',item_id=$1,encrypted=$2,digest=$3,updated_at=$4 WHERE id=$5 AND status='available'",[item.id,encrypted,digest(values[index]),now(),unit.id]);
          await client.query('INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted,claim_id,created_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),item.id,unit.id,encrypted,id,now()]);
        }
        await client.query("UPDATE commerce_claims SET status='replaced',note=$1,updated_at=$2 WHERE id=$3",[note,now(),id]);
      }
      await audit(client,'claim.' + String(data.action),id); return claim((await client.query('SELECT * FROM commerce_claims WHERE id=$1',[id])).rows[0]);
    });
  }
  /** Records an already performed refund; never initiates a transfer. */
  async function quoteRefund(claimId:string,requested:unknown){const amount=integer(requested,'Số tiền hoàn',1,maxMoney*20);return withPostgresTransaction(pool,async client=>{const selected=(await client.query('SELECT item_id,status,approved_amount,refunded_amount FROM commerce_claims WHERE id::text=$1',[claimId])).rows[0];if(!selected)throw new CommerceError('Không tìm thấy yêu cầu.',404);if(selected.status!=='refund_approved'||numeric(selected.refunded_amount)+amount>numeric(selected.approved_amount))throw new CommerceError('Yêu cầu chưa được duyệt hoặc vượt hạn mức.',409);return {amount,...await referralRefundSplit(client,String(selected.item_id),amount)};},{isolation:'repeatable read',readOnly:true});}
  async function recordRefund(claimId: string, input: { reference: string; amount: number; walletAmount?:number;externalAmount?:number }): Promise<CommerceClaim> {
    const data = object(input); const reference = text(data.reference,'Mã đối soát hoàn tiền',128); const amount = integer(data.amount,'Số tiền hoàn',1,maxMoney * 20);
    return withPostgresTransaction(pool,async client => {
      await postgresLock(client,1_414_021_718,reference);
      const { selected,item,parent } = await claimContext(client,claimId);
      const prior = (await client.query('SELECT domain,commerce_claim_id FROM refund_reference_registry WHERE reference=$1',[reference])).rows[0];
      if (prior) {
        const ledger = (await client.query('SELECT amount,wallet_amount,external_amount FROM commerce_refunds WHERE reference=$1 AND claim_id=$2',[reference,claimId])).rows[0];
        if (prior.domain !== 'commerce' || prior.commerce_claim_id !== claimId || !ledger || numeric(ledger.amount) !== amount || (data.walletAmount!==undefined&&data.walletAmount!==numeric(ledger.wallet_amount)) || (data.externalAmount!==undefined&&data.externalAmount!==numeric(ledger.external_amount))) throw new CommerceError('Mã đối soát đã dùng cho lần hoàn tiền khác.',409);
        return claim(selected);
      }
      if (selected.status !== 'refund_approved' || selected.kind !== 'refund') throw new CommerceError('Yêu cầu chưa được phê duyệt hoàn tiền.',409);
      const returned = numeric(selected.refunded_amount) + amount;
      if (returned > numeric(selected.approved_amount)) throw new CommerceError('Số tiền vượt hạn mức được duyệt.',409);
      await lockReferralOrderWallets(client,String(parent.id));
      const split=await referralRefundSplit(client,String(item.id),amount);
      if(numeric(item.wallet_amount)>0&&(data.walletAmount!==split.walletAmount||data.externalAmount!==split.externalAmount))throw new CommerceError('Đơn dùng số dư cần đối soát đúng phần tiền chuyển khoản và số dư. Vui lòng lấy lại bảng phân bổ hoàn tiền.',409);
      if(numeric(item.wallet_amount)===0&&((data.walletAmount!==undefined&&data.walletAmount!==0)||(data.externalAmount!==undefined&&data.externalAmount!==amount)))throw new CommerceError('Phân bổ nguồn hoàn tiền không hợp lệ.',409);
      await client.query("INSERT INTO refund_reference_registry(reference,domain,commerce_claim_id,created_at) VALUES($1,'commerce',$2,$3)",[reference,claimId,now()]);
      const refundId=randomUUID();
      await client.query('INSERT INTO commerce_refunds(id,claim_id,reference,amount,created_at,wallet_amount,external_amount) VALUES($1,$2,$3,$4,$5,$6,$7)',[refundId,claimId,reference,amount,now(),split.walletAmount,split.externalAmount]);
      await applyReferralRefund(client,refundId,now());
      await client.query('UPDATE commerce_claims SET refunded_amount=$1,status=$2,updated_at=$3 WHERE id=$4',[returned,returned === numeric(selected.approved_amount) ? 'refunded' : 'refund_approved',now(),claimId]);
      await client.query("UPDATE commerce_inventory SET status='retired',updated_at=$1 WHERE item_id=$2 AND status IN ('sold','reserved')",[now(),item.id]);
      const period = (await client.query('SELECT * FROM commerce_subscription_periods WHERE item_id=$1',[item.id])).rows[0];
      if (period) {
        const sub = (await client.query('SELECT * FROM commerce_subscriptions WHERE id=$1 FOR UPDATE',[period.subscription_id])).rows[0];
        if (item.id === sub.item_id) {
          await client.query('UPDATE commerce_subscription_periods SET revoked=true WHERE subscription_id=$1',[period.subscription_id]); await cancelPendingRenewals(client,period.subscription_id);
        } else await client.query('UPDATE commerce_subscription_periods SET revoked=true WHERE item_id=$1',[item.id]);
        const remaining = (await client.query('SELECT max(ends_at) AS ends_at FROM commerce_subscription_periods WHERE subscription_id=$1 AND NOT revoked',[period.subscription_id])).rows[0];
        const end = remaining.ends_at ? new Date(remaining.ends_at) : now();
        await client.query('UPDATE commerce_subscriptions SET ends_at=$1,status=$2 WHERE id=$3',[end,end.getTime() <= clock() ? 'expired' : sub.status,period.subscription_id]);
      }
      const total = numeric((await client.query('SELECT coalesce(sum(refunded_amount),0) AS amount FROM commerce_claims WHERE order_id=$1',[parent.id])).rows[0].amount);
      if (total > numeric(parent.total_amount)) throw new CommerceError('Tổng tiền hoàn vượt giá trị đơn hàng.',409);
      const full = total === numeric(parent.total_amount);
      await client.query('UPDATE commerce_orders SET payment_status=$1,status=$2,updated_at=$3 WHERE id=$4',[full ? 'refunded' : 'partially_refunded',full ? 'refunded' : parent.status,now(),parent.id]);
      if (!full) await settleOrder(client,String(parent.id));
      await audit(client,'refund.recorded',claimId,{ amount,reference }); return claim((await client.query('SELECT * FROM commerce_claims WHERE id=$1',[claimId])).rows[0]);
    });
  }
  async function dashboard(): Promise<CommerceDashboard> {
    await expire(); return withPostgresTransaction(pool,async client => {
      const scalar = async (sql: string, values: unknown[] = []) => numeric(Object.values((await client.query(sql,values)).rows[0] ?? { value: 0 })[0]);
      const grossRevenue = await scalar('SELECT coalesce(sum(total_amount),0) FROM commerce_orders WHERE payment_status<>\'pending\''); const refundedAmount = await scalar('SELECT coalesce(sum(amount),0) FROM commerce_refunds');
      const products = await listProductsInside(client,true);
      return { products: products.length,activeProducts: products.filter(row => row.active).length,orders: await scalar('SELECT count(*) FROM commerce_orders'),pendingOrders: await scalar("SELECT count(*) FROM commerce_orders WHERE status='pending_payment'"),paidOrders: await scalar("SELECT count(*) FROM commerce_orders WHERE status='paid'"),fulfilledOrders: await scalar("SELECT count(*) FROM commerce_orders WHERE status='fulfilled'"),grossRevenue,refundedAmount,netRevenue: grossRevenue - refundedAmount,availableUnits: await scalar("SELECT count(*) FROM commerce_inventory WHERE status='available'"),reservedUnits: await scalar("SELECT count(*) FROM commerce_inventory WHERE status='reserved'"),openClaims: await scalar("SELECT count(*) FROM commerce_claims WHERE status IN ('open','refund_approved')"),activeSubscriptions: await scalar("SELECT count(*) FROM commerce_subscriptions WHERE status IN ('active','cancelled') AND ends_at>$1",[now()]),recentOrders: await listOrdersInside(client,undefined,1,10),lowStockProducts: products.filter(row => row.active && row.availableCount <= 3) };
    },{ isolation: 'repeatable read',readOnly: true });
  }
  async function listAudit(page = 1, pageSize = 50): Promise<CommerceAudit[]> {
    const bounds = offset(page,pageSize); const keys = new Set(['quantity','totalAmount','renewal','orderId','endsAt','transactionId','amount','kind','reference','heldCount','mappedCount','releasedCount']);
    return (await pool.query('SELECT * FROM commerce_audit ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2',[bounds.size,bounds.skip])).rows.map(row => {
      const details: CommerceAudit['details'] = {};
      if (row.details && typeof row.details === 'object' && !Array.isArray(row.details)) for (const [key,value] of Object.entries(row.details)) if (keys.has(key) && (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) details[key] = value;
      return { id: row.id,action: row.action,targetId: row.target_id,details,createdAt: iso(row.created_at) };
    });
  }
  async function isOrderSaleApproved(id: string): Promise<boolean> { return isOrderSaleApprovedInside(pool,id); }
  return { listProducts,getProduct,saveProduct,deleteProduct,addInventory,getCart,setCartItem,clearCart,quoteCart,checkout,getOrder,isOrderSaleApproved,listOrders,cancelOrder,findOrderByTransferCode,confirmPayment,fulfillOrder,listSubscriptions,cancelSubscription,renewSubscription,createClaim,resolveClaim,quoteRefund,recordRefund,listClaims,dashboard,listAudit };
}

export type PostgresCommerceStore = ReturnType<typeof createPostgresCommerceStore>;
