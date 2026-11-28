import type { Pool } from 'pg';
import { reportRange, type AdminReport } from '../admin/reports.ts';

// Payment and refund journals are independent of order creation dates. Wallet
// credit is reported separately, never counted again as an external receipt.
const source = `WITH bounds AS (SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS start_at, (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS end_at),
flows AS (
 SELECT created_at AS at, amount AS received, 0::bigint AS refunded, 0::bigint AS wallet_applied, 0::bigint AS wallet_refunded FROM sepay_transactions
 UNION ALL SELECT created_at, amount, 0, 0, 0 FROM commerce_payments
 UNION ALL SELECT created_at, 0, amount, 0, 0 FROM legacy_support_refunds
 UNION ALL SELECT created_at, 0, external_amount, 0, 0 FROM commerce_refunds
 UNION ALL SELECT created_at, 0, 0, -available_delta, 0 FROM referral_credit_ledger WHERE kind='spend'
 UNION ALL SELECT created_at, 0, 0, 0, available_delta FROM referral_credit_ledger WHERE kind='spend_refund'
), order_rows AS (
 SELECT id, 'request' AS domain, type, created_at, fee_amount AS amount, status, payment_status, payment_status='confirmed' AS paid FROM requests
 UNION ALL SELECT id, 'commerce', 'digital', created_at, total_amount, status, payment_status, payment_status IN ('confirmed','partially_refunded','refunded') FROM commerce_orders
) `;
function number(value: unknown): number { const result = Number(value); if (!Number.isSafeInteger(result)) throw new Error('Report amount exceeds safe integer range'); return result; }
function iso(value: Date | string): string { return new Date(value).toISOString(); }

export function createPostgresReportStore(pool: Pool) {
  return { async getReport(input: { from?: string; to?: string } = {}): Promise<AdminReport> {
    const range = reportRange(input);
    const values = [range.from, range.to];
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query("SET LOCAL statement_timeout = '10000ms'");
      const totals = (await client.query(source + `SELECT
        COALESCE((SELECT sum(received) FROM flows,bounds WHERE at>=start_at AND at<end_at),0) AS external_received,
        COALESCE((SELECT sum(refunded) FROM flows,bounds WHERE at>=start_at AND at<end_at),0) AS external_refunded,
        COALESCE((SELECT sum(wallet_applied) FROM flows,bounds WHERE at>=start_at AND at<end_at),0) AS wallet_applied,
        COALESCE((SELECT sum(wallet_refunded) FROM flows,bounds WHERE at>=start_at AND at<end_at),0) AS wallet_refunded,
        (SELECT count(*) FROM order_rows,bounds WHERE created_at>=start_at AND created_at<end_at) AS order_count,
        (SELECT count(*) FROM order_rows,bounds WHERE created_at>=start_at AND created_at<end_at AND paid) AS paid_order_count,
        (SELECT count(*) FROM users,bounds WHERE created_at>=start_at AND created_at<end_at) AS customer_count,
        (SELECT count(DISTINCT inventory_id) FROM commerce_deliveries,bounds WHERE created_at>=start_at AND created_at<end_at) AS delivered_units,
        ((SELECT count(*) FROM commerce_claims WHERE status IN ('open','refund_approved')) + (SELECT count(*) FROM legacy_support_claims WHERE status IN ('open','refund_approved'))) AS open_claims,
        (SELECT count(*) FROM commerce_subscriptions WHERE status='active' AND starts_at<=transaction_timestamp() AND ends_at>transaction_timestamp()) AS active_subscriptions`, values)).rows[0];
      const days = (await client.query(source + `, cash_daily AS (
        SELECT (at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,sum(received) AS received,sum(refunded) AS refunded FROM flows,bounds WHERE at>=start_at AND at<end_at GROUP BY 1
      ), order_daily AS (SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,count(*) AS orders,count(*) FILTER (WHERE paid) AS paid FROM order_rows,bounds WHERE created_at>=start_at AND created_at<end_at GROUP BY 1)
      SELECT to_char(d.day,'YYYY-MM-DD') AS date,COALESCE(c.received,0) AS received,COALESCE(c.refunded,0) AS refunded,COALESCE(o.orders,0) AS orders,COALESCE(o.paid,0) AS paid FROM generate_series($1::date::timestamp,$2::date::timestamp,interval '1 day') AS d(day) LEFT JOIN cash_daily c ON c.day=d.day::date LEFT JOIN order_daily o ON o.day=d.day::date ORDER BY d.day`, values)).rows;
      const statuses = (await client.query(source + 'SELECT domain,status,count(*) AS count FROM order_rows,bounds WHERE created_at>=start_at AND created_at<end_at GROUP BY domain,status ORDER BY domain,status', values)).rows;
      const recent = (await client.query(source + 'SELECT id,domain,type,created_at,amount,status,payment_status FROM order_rows,bounds WHERE created_at>=start_at AND created_at<end_at ORDER BY created_at DESC,id DESC LIMIT 8', values)).rows;
      const products = (await client.query(source + `SELECT p.id,p.name,sum(i.quantity) AS quantity,sum(i.total_amount) AS amount FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.order_id JOIN commerce_products p ON p.id=i.product_id CROSS JOIN bounds WHERE o.created_at>=start_at AND o.created_at<end_at AND o.payment_status IN ('confirmed','partially_refunded','refunded') GROUP BY p.id,p.name ORDER BY sum(i.total_amount) DESC,p.id LIMIT 10`, values)).rows;
      const generatedAt = (await client.query('SELECT transaction_timestamp() AS at')).rows[0].at;
      await client.query('COMMIT');
      const received = number(totals.external_received), refunded = number(totals.external_refunded);
      return { range, generatedAt: iso(generatedAt), summary: { externalReceived: received, externalRefunded: refunded, netExternalReceived: number(received-refunded), walletApplied: number(totals.wallet_applied), walletRefunded: number(totals.wallet_refunded), orderCount: number(totals.order_count), paidOrderCount: number(totals.paid_order_count), customerCount: number(totals.customer_count), deliveredUnits: number(totals.delivered_units), openClaims: number(totals.open_claims), activeSubscriptions: number(totals.active_subscriptions) },
        daily: days.map(row => ({ date: row.date, externalReceived: number(row.received), externalRefunded: number(row.refunded), netExternalReceived: number(number(row.received)-number(row.refunded)), orderCount: number(row.orders), paidOrderCount: number(row.paid) })),
        orderStatuses: statuses.map(row => ({ domain: row.domain, status: row.status, count: number(row.count) })),
        recentOrders: recent.map(row => ({ id: row.id, domain: row.domain, type: row.type, createdAt: iso(row.created_at), totalAmount: number(row.amount), status: row.status, paymentStatus: row.payment_status, href: row.domain === 'request' ? '/admin/requests/'+encodeURIComponent(row.id) : '/admin/orders?order='+encodeURIComponent(row.id) })),
        topProducts: products.map(row => ({ id: row.id, name: row.name, quantity: number(row.quantity), totalAmount: number(row.amount) })) };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  } };
}
export type PostgresReportStore = ReturnType<typeof createPostgresReportStore>;
