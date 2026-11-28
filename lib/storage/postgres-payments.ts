import type {Pool} from 'pg';
import {paymentFilter,type PaymentPage,type PaymentSource,type PaymentEntry} from '../admin/payments.ts';
import {withPostgresTransaction} from './postgres.ts';
import {postgresNumber as number,postgresIso as iso,postgresBounds} from './postgres-values.ts';
const source=[
 "SELECT 'legacy:receipt:'||p.transaction_id AS id,'receipt' AS kind,'legacy' AS source,r.id AS order_id,r.user_id,p.amount,'SePay' AS method,'confirmed' AS status,p.transaction_id AS reference,p.created_at FROM sepay_transactions p JOIN requests r ON r.id=p.request_id",
 "SELECT 'commerce:receipt:'||p.transaction_id,'receipt','commerce',o.id,o.user_id,p.amount,'SePay','confirmed',p.transaction_id,p.created_at FROM commerce_payments p JOIN commerce_orders o ON o.id=p.order_id",
 "SELECT 'legacy:refund:'||f.id::text,'refund','legacy',r.id,r.user_id,f.amount,'external_refund','refunded',f.reference,f.created_at FROM legacy_support_refunds f JOIN requests r ON r.id=f.request_id",
 "SELECT 'commerce:refund:'||f.id::text,'refund','commerce',o.id,o.user_id,f.external_amount,'external_refund','refunded',f.reference,f.created_at FROM commerce_refunds f JOIN commerce_claims c ON c.id=f.claim_id JOIN commerce_orders o ON o.id=c.order_id WHERE f.external_amount>0",
 "SELECT 'legacy:pending:'||r.id::text,'pending','legacy',r.id,r.user_id,r.fee_amount,'bank_transfer','pending','DATHO'||upper(substr(replace(r.id::text,'-',''),1,12)),r.created_at FROM requests r WHERE r.payment_status='pending' AND r.status<>'cancelled' AND r.fee_amount>0",
 "SELECT 'commerce:pending:'||o.id::text,'pending','commerce',o.id,o.user_id,(o.total_amount-o.wallet_amount),'bank_transfer','pending',o.transfer_code,o.created_at FROM commerce_orders o WHERE o.payment_status='pending' AND o.status='pending_payment' AND o.expires_at>clock_timestamp() AND (o.total_amount-o.wallet_amount)>0",
].join(' UNION ALL ');
export function createPostgresPaymentStore(pool:Pool){return{
 async list(params:URLSearchParams,allowed:readonly PaymentSource[]):Promise<PaymentPage>{
  const input=paymentFilter(params);const domains=[...new Set(allowed.filter(value=>value==='legacy'||value==='commerce'))];
  const sql='WITH journal AS ('+source+"), filtered AS (SELECT j.*,u.name AS customer_name,u.email AS customer_email FROM journal j LEFT JOIN users u ON u.id=j.user_id WHERE j.source=ANY($1::text[]) AND ($2::text='all' OR j.kind=$2) AND ($3::text='all' OR j.status=$3) AND ($4::text='' OR strpos(lower(j.id),lower($4))>0 OR strpos(lower(j.reference),lower($4))>0 OR strpos(lower(j.order_id::text),lower($4))>0)) ";
  const values=[domains,input.kind,input.status,input.q];
  return withPostgresTransaction(pool,async client=>{
   const summary=(await client.query(sql+"SELECT count(*) AS count,coalesce(sum(amount) FILTER(WHERE kind='receipt'),0) AS received,coalesce(sum(amount) FILTER(WHERE kind='refund'),0) AS refunded,coalesce(sum(amount) FILTER(WHERE kind='pending'),0) AS pending FROM filtered",values)).rows[0];
   const total=number(summary.count);const bounds=postgresBounds(total,input.page,input.pageSize,50);
   const rows=(await client.query(sql+'SELECT * FROM filtered ORDER BY created_at DESC,id DESC LIMIT $5 OFFSET $6',[...values,bounds.pageSize,bounds.offset])).rows;
   const items:PaymentEntry[]=rows.map(row=>({id:row.id,kind:row.kind,source:row.source,orderId:row.order_id,customerName:row.customer_name??null,customerEmail:row.customer_email??null,amount:number(row.amount),method:row.method,status:row.status,reference:row.reference,createdAt:iso(row.created_at),href:row.source==='legacy'?'/admin/requests/'+row.order_id:'/admin/orders?order='+row.order_id}));
   return{items,total,page:bounds.page,pageSize:bounds.pageSize,pageCount:bounds.pageCount,summary:{received:number(summary.received),refunded:number(summary.refunded),pending:number(summary.pending),count:total}};
  },{isolation:'repeatable read',readOnly:true});
 },
};}
export type PostgresPaymentStore=ReturnType<typeof createPostgresPaymentStore>;
