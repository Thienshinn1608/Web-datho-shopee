import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { CommerceCart } from '../commerce/types.ts';
import { allocateDiscount,couponCode,PromotionError,promotionObject,promotionText,promotionVersion,validatePromotion,type Promotion,type PromotionDetail,type PromotionFilters,type PromotionPage,type PromotionQuote } from '../promotions/types.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresBounds,postgresIso as iso,postgresLock,postgresNumber as numeric,postgresUuid as uuid } from './postgres-values.ts';
type Row = Record<string,unknown>;
type Queryable = Pick<PoolClient,'query'>;
const quotas = `(r.status='consumed' OR (r.status='reserved' AND r.expires_at>$2))`;
async function usage(client: Queryable,id: string,at: Date,userId?: string) { return (await client.query(`SELECT count(*) AS total,count(*) FILTER(WHERE r.status='reserved') AS reserved,count(*) FILTER(WHERE r.status='consumed') AS consumed,count(*) FILTER(WHERE r.user_id=$3) AS personal FROM promotion_redemptions r WHERE r.promotion_id=$1 AND ${quotas}`,[id,at,userId ?? null])).rows[0]; }
export async function promotionAudit(client: Queryable,id: string,actor: string,action: string,version: number,details: Record<string,unknown>,at: Date) { await client.query('INSERT INTO promotion_audit(id,promotion_id,actor,action,version,details,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),id,actor,action,version,JSON.stringify(details),at]); }

/** Called inside the commerce transaction after owner/catalog locks. A quote does not reserve usage. */
export async function preparePromotionQuote(client: Queryable,userId: string,cart: CommerceCart,rawCode: unknown,at: Date,lock = false): Promise<PromotionQuote> {
  const code = couponCode(rawCode);
  const lines = cart.items.map(item => ({ productId: item.productId,quantity: item.quantity,subtotalAmount: item.lineTotal,discountAmount: 0,totalAmount: item.lineTotal }));
  const empty: PromotionQuote = { items: lines,subtotalAmount: cart.totalAmount,discountAmount: 0,totalAmount: cart.totalAmount,coupon: null };
  if (!code) return empty;
  if (!lines.length) throw new PromotionError('Vui lòng chọn sản phẩm trước khi áp dụng mã giảm giá.');
  const selected = (await client.query('SELECT * FROM promotions WHERE code=$1' + (lock ? ' FOR NO KEY UPDATE' : ''),[code])).rows[0];
  if (!selected || selected.status!=='active' || new Date(iso(selected.starts_at)).getTime()>at.getTime() || new Date(iso(selected.ends_at)).getTime()<=at.getTime()) throw new PromotionError('Mã giảm giá không khả dụng hoặc đã hết hạn.');
  const count = await usage(client,selected.id,at,userId);
  if ((selected.total_limit !== null && numeric(count.total)>=numeric(selected.total_limit)) || numeric(count.personal)>=numeric(selected.per_user_limit)) throw new PromotionError('Mã giảm giá đã hết lượt sử dụng cho đơn hàng này.',409);
  const scope = (await client.query('SELECT product_id FROM promotion_products WHERE promotion_id=$1',[selected.id])).rows.map(row => String(row.product_id));
  const weighted = cart.items.map(item => ({ productId: item.productId,subtotalAmount: item.lineTotal,eligible: (selected.product_kind==='all' || selected.product_kind===item.product.kind) && (!scope.length || scope.includes(item.productId)) }));
  const eligible = weighted.filter(item => item.eligible).reduce((sum,item) => sum+item.subtotalAmount,0);
  if (!eligible || eligible<numeric(selected.min_subtotal)) throw new PromotionError('Sản phẩm áp dụng chưa đạt giá trị tối thiểu của mã giảm giá.');
  let amount = selected.discount_type==='fixed' ? numeric(selected.discount_value) : Number(BigInt(eligible)*BigInt(numeric(selected.discount_value))/100n);
  if (selected.max_discount!==null) amount=Math.min(amount,numeric(selected.max_discount));
  if (amount<1 || amount>eligible || amount>=cart.totalAmount) throw new PromotionError('Mức giảm không phù hợp với giỏ hàng; đơn hàng cần còn ít nhất 1đ để thanh toán.');
  const allocated = allocateDiscount(weighted,amount);
  if (lines.some((line,index) => line.subtotalAmount-allocated[index]<1)) throw new PromotionError('Mỗi dòng hàng sau giảm cần còn ít nhất 1đ; mã này chưa phù hợp với sản phẩm đã chọn.');
  return { items: lines.map((line,index) => ({ ...line,discountAmount: allocated[index],totalAmount: line.subtotalAmount-allocated[index] })),subtotalAmount: cart.totalAmount,discountAmount: amount,totalAmount: cart.totalAmount-amount,coupon: { id: selected.id,code: selected.code,name: selected.name } };
}
export async function reservePromotion(client: Queryable,userId: string,orderId: string,quote: PromotionQuote,expires: Date,at: Date) {
  if (!quote.coupon) return;
  const row = (await client.query('SELECT version FROM promotions WHERE id=$1',[quote.coupon.id])).rows[0];
  await client.query("INSERT INTO promotion_redemptions(order_id,promotion_id,user_id,status,discount_amount,expires_at,created_at) VALUES($1,$2,$3,'reserved',$4,$5,$6)",[orderId,quote.coupon.id,userId,quote.discountAmount,expires,at]);
  await promotionAudit(client,quote.coupon.id,'customer','reserved',numeric(row.version),{ orderId,discountAmount: quote.discountAmount },at);
}
export async function transitionPromotion(client: Queryable,orderId: string,status: 'consumed' | 'released',at: Date) {
  const initial = (await client.query('SELECT promotion_id FROM promotion_redemptions WHERE order_id=$1',[orderId])).rows[0]; if (!initial) return;
  // Releasing can only decrease quota. Avoid retaining exclusive locks on
  // multiple coupons during expiry; FK KEY SHARE remains compatible with the
  // NO KEY UPDATE lock used by checkout and payment quota arbitration.
  const promotion = (await client.query('SELECT version FROM promotions WHERE id=$1' + (status==='consumed' ? ' FOR NO KEY UPDATE' : ''),[initial.promotion_id])).rows[0];
  const result = (await client.query("UPDATE promotion_redemptions SET status=$1,consumed_at=CASE WHEN $1='consumed' THEN $2::timestamptz ELSE NULL END,released_at=CASE WHEN $1='released' THEN $2::timestamptz ELSE NULL END WHERE order_id=$3 AND status='reserved' RETURNING discount_amount",[status,at,orderId])).rows[0];
  if (result) await promotionAudit(client,initial.promotion_id,'commerce',status,numeric(promotion.version),{ orderId,discountAmount: numeric(result.discount_amount) },at);
}
export async function lockPromotionForOrder(client: Queryable,orderId: string) { await client.query('SELECT p.id FROM promotions p JOIN promotion_redemptions r ON r.promotion_id=p.id WHERE r.order_id=$1 FOR NO KEY UPDATE OF p',[orderId]); }

export function createPostgresPromotionStore(pool: Pool,options: { clock?: () => number } = {}) {
  const now = () => new Date((options.clock??Date.now)());
  async function actor(client: PoolClient,id: string) {
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock_shared($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text))",[1_414_021_717,'staff-configuration']);
    if (id==='bootstrap') return;
    if (!uuid.test(id) || !(await client.query("SELECT 1 FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1 AND s.status='active' AND r.status='active' AND r.permissions @> '[\"promotions.write\"]'::jsonb",[id])).rowCount) throw new PromotionError('Không có quyền thay đổi khuyến mãi.',403);
  }
  async function row(client: Queryable,id: string,lock = false): Promise<Row> { if (!uuid.test(id)) throw new PromotionError('Không tìm thấy khuyến mãi.',404); const value = (await client.query('SELECT * FROM promotions WHERE id=$1' + (lock ? ' FOR NO KEY UPDATE' : ''),[id])).rows[0]; if (!value) throw new PromotionError('Không tìm thấy khuyến mãi.',404); return value; }
  async function dto(client: Queryable,selected: Row,at: Date): Promise<Promotion> {
    const count = await usage(client,String(selected.id),at); const totalLimit = selected.total_limit===null ? null : numeric(selected.total_limit);
    const productIds = (await client.query('SELECT product_id FROM promotion_products WHERE promotion_id=$1 ORDER BY product_id',[selected.id])).rows.map(item => String(item.product_id));
    return { id: String(selected.id),code: String(selected.code),name: String(selected.name),discountType: selected.discount_type as Promotion['discountType'],discountValue: numeric(selected.discount_value),maxDiscount: selected.max_discount===null ? null : numeric(selected.max_discount),minSubtotal: numeric(selected.min_subtotal),totalLimit,perUserLimit: numeric(selected.per_user_limit),startsAt: iso(selected.starts_at),endsAt: iso(selected.ends_at),productKind: selected.product_kind as Promotion['productKind'],productIds,status: selected.status as Promotion['status'],version: numeric(selected.version),createdAt: iso(selected.created_at),updatedAt: iso(selected.updated_at),reservedCount: numeric(count.reserved),consumedCount: numeric(count.consumed),availableCount: totalLimit===null ? null : Math.max(0,totalLimit-numeric(count.total)) };
  }
  async function detail(client: Queryable,selected: Row,at: Date): Promise<PromotionDetail> { const audit = (await client.query('SELECT * FROM promotion_audit WHERE promotion_id=$1 ORDER BY sequence DESC LIMIT 100',[selected.id])).rows.map(item => ({ id: String(item.id),actor: String(item.actor),action: String(item.action),version: numeric(item.version),details: item.details as Record<string,unknown>,createdAt: iso(item.created_at) })); return { ...await dto(client,selected,at),audit }; }
  return {
    async listPromotions(input: PromotionFilters = {},page = 1,pageSize = 20): Promise<PromotionPage> {
      const data = promotionObject(input); if (data.status!==undefined && !['all','active','inactive','archived'].includes(String(data.status))) throw new PromotionError('Bộ lọc khuyến mãi không hợp lệ.'); const search = data.search===undefined ? '' : promotionText(data.search,'Từ khóa',120,false);
      return withPostgresTransaction(pool,async client => {
        const at = now(); const clauses: string[] = []; const values: unknown[] = [];
        if (data.status && data.status!=='all') { values.push(data.status); clauses.push('status=$'+values.length); }
        if (search) { values.push(search); clauses.push('position(lower($'+values.length+'::text) in lower(code || chr(32) || name))>0'); }
        const where = clauses.length ? ' WHERE '+clauses.join(' AND ') : ''; const total = numeric((await client.query('SELECT count(*) AS count FROM promotions'+where,values)).rows[0].count); const bounds=postgresBounds(total,page,pageSize,100);
        const rows = (await client.query('SELECT * FROM promotions'+where+' ORDER BY created_at DESC,id DESC LIMIT $'+(values.length+1)+' OFFSET $'+(values.length+2),[...values,bounds.pageSize,bounds.offset])).rows;
        const counts = (await client.query("SELECT count(*) AS total,count(*) FILTER(WHERE status='active') AS active,count(*) FILTER(WHERE status='inactive') AS inactive,count(*) FILTER(WHERE status='archived') AS archived FROM promotions")).rows[0];
        const used = (await client.query("SELECT count(*) FILTER(WHERE status='reserved' AND expires_at>$1) AS reserved,count(*) FILTER(WHERE status='consumed') AS consumed FROM promotion_redemptions",[at])).rows[0];
        const items: Promotion[] = []; for (const selected of rows) items.push(await dto(client,selected,at));
        return { items,total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount,summary: { total: numeric(counts.total),active: numeric(counts.active),inactive: numeric(counts.inactive),archived: numeric(counts.archived),reserved: numeric(used.reserved),consumed: numeric(used.consumed) } };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async getPromotion(id: string): Promise<PromotionDetail> { return withPostgresTransaction(pool,async client => detail(client,await row(client,id),now()),{ isolation: 'repeatable read',readOnly: true }); },
    async savePromotion(input: unknown,id: string | undefined,actorId: string): Promise<PromotionDetail> {
      const value = validatePromotion(input,id!==undefined);
      try { return await withPostgresTransaction(pool,async client => {
        await actor(client,actorId); await postgresLock(client,1_414_021_723,'promotion-configuration');
        if (value.productIds.length && (await client.query('SELECT id FROM commerce_products WHERE id=ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',[value.productIds])).rowCount!==value.productIds.length) throw new PromotionError('Có sản phẩm áp dụng không tồn tại.');
        const at = now(); let selected: Row;
        if (id) {
          selected = await row(client,id,true); if (numeric(selected.version)!==value.expectedVersion) throw new PromotionError('Khuyến mãi đã thay đổi. Vui lòng tải lại.',409); if (selected.status==='archived') throw new PromotionError('Khuyến mãi đã lưu trữ; hãy tạo mã mới.',409);
          if (selected.code!==value.code && (await client.query('SELECT 1 FROM promotion_redemptions WHERE promotion_id=$1 LIMIT 1',[id])).rowCount) throw new PromotionError('Mã đã có lịch sử sử dụng không thể đổi tên mã.',409);
          const count = await usage(client,id,at); const personal = numeric((await client.query(`SELECT coalesce(max(used),0) AS count FROM (SELECT count(*) AS used FROM promotion_redemptions r WHERE r.promotion_id=$1 AND ${quotas} AND r.user_id IS NOT NULL GROUP BY r.user_id) counts`,[id,at])).rows[0].count);
          if ((value.totalLimit!==null && value.totalLimit<numeric(count.total)) || value.perUserLimit<personal) throw new PromotionError('Giới hạn mới thấp hơn số lượt đã dùng hoặc đang giữ.',409);
          await client.query('UPDATE promotions SET code=$1,name=$2,discount_type=$3,discount_value=$4,max_discount=$5,min_subtotal=$6,total_limit=$7,per_user_limit=$8,starts_at=$9,ends_at=$10,product_kind=$11,status=$12,version=version+1,updated_at=$13 WHERE id=$14',[value.code,value.name,value.discountType,value.discountValue,value.maxDiscount,value.minSubtotal,value.totalLimit,value.perUserLimit,value.startsAt,value.endsAt,value.productKind,value.status,at,id]);
          await client.query('DELETE FROM promotion_products WHERE promotion_id=$1',[id]);
        } else {
          if (numeric((await client.query('SELECT count(*) AS count FROM promotions')).rows[0].count)>=10_000) throw new PromotionError('Đã đạt giới hạn 10.000 chương trình khuyến mãi.',409); id=randomUUID();
          await client.query('INSERT INTO promotions(id,code,name,discount_type,discount_value,max_discount,min_subtotal,total_limit,per_user_limit,starts_at,ends_at,product_kind,status,version,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$14)',[id,value.code,value.name,value.discountType,value.discountValue,value.maxDiscount,value.minSubtotal,value.totalLimit,value.perUserLimit,value.startsAt,value.endsAt,value.productKind,value.status,at]);
          selected = { version: 0 };
        }
        if (value.productIds.length) await client.query('INSERT INTO promotion_products(promotion_id,product_id) SELECT $1,unnest($2::uuid[])',[id,value.productIds]);
        await promotionAudit(client,id!,actorId,numeric(selected.version)===0 ? 'created' : 'updated',numeric(selected.version)+1,{ code: value.code,discountType: value.discountType,discountValue: value.discountValue },at);
        return detail(client,await row(client,id!),at);
      }); } catch (error) { if ((error as {code?:string}).code==='23505') throw new PromotionError('Mã giảm giá đã tồn tại.',409); throw error; }
    },
    async archivePromotion(id: string,expectedVersion: number,actorId: string): Promise<PromotionDetail> {
      promotionVersion(expectedVersion); return withPostgresTransaction(pool,async client => {
        await actor(client,actorId); const selected = await row(client,id,true); if (numeric(selected.version)!==expectedVersion) throw new PromotionError('Khuyến mãi đã thay đổi. Vui lòng tải lại.',409); const at=now();
        if (selected.status!=='archived') { await client.query("UPDATE promotions SET status='archived',version=version+1,updated_at=$1 WHERE id=$2",[at,id]); await promotionAudit(client,id,actorId,'archived',expectedVersion+1,{},at); }
        return detail(client,await row(client,id),at);
      });
    },
  };
}
export type PostgresPromotionStore = ReturnType<typeof createPostgresPromotionStore>;
