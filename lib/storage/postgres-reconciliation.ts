import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { vouchers, type PaymentStatus, type Status } from '../orders/requests.ts';
import { InventoryUnavailableError } from './errors.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresIso as iso, postgresNumber as numeric, postgresUuid as uuid } from './postgres-values.ts';

export function createPostgresReconciliationStore(pool: Pool, options: { clock?: () => number } = {}) {
  const clock = options.clock ?? Date.now;
  return {
    async getLegacyCredentialQuarantines(): Promise<{ sourceKind: string; sourceId: string; requestId: string | null; reason: string; createdAt: string }[]> {
      return (await pool.query('SELECT source_kind,source_id,request_id,reason,min(created_at) AS created_at FROM legacy_credential_quarantines GROUP BY source_kind,source_id,request_id,reason ORDER BY created_at,source_kind,source_id')).rows.map(row => ({ sourceKind: row.source_kind,sourceId: row.source_id,requestId: row.request_id,reason: row.reason,createdAt: iso(row.created_at) }));
    },
    async getLegacyReconciliations(): Promise<{ voucher: string; heldCount: number; candidates: { id: string; createdAt: string; status: Status; paymentStatus: PaymentStatus }[] }[]> {
      return withPostgresTransaction(pool,async client => {
        const rows = (await client.query('SELECT voucher,held_count FROM legacy_voucher_quarantines WHERE resolved_at IS NULL ORDER BY voucher')).rows;
        const result = [];
        for (const row of rows) {
          const candidates = (await client.query('SELECT r.id,r.created_at,r.status,r.payment_status FROM legacy_voucher_candidates c JOIN requests r ON r.id=c.request_id WHERE c.voucher=$1 ORDER BY r.created_at,r.id',[row.voucher])).rows.map(candidate => ({ id: String(candidate.id),createdAt: iso(candidate.created_at),status: candidate.status as Status,paymentStatus: candidate.payment_status as PaymentStatus }));
          result.push({ voucher: String(row.voucher),heldCount: numeric(row.held_count),candidates });
        }
        return result;
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async reconcileLegacyVoucher(voucher: string, requestIds: string[], reason: string): Promise<{ voucher: string; mappedCount: number; releasedCount: number }> {
      if (!vouchers.includes(voucher as typeof vouchers[number]) || !Array.isArray(requestIds) || requestIds.length > 100_000 || requestIds.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(requestIds).size !== requestIds.length) throw new InventoryUnavailableError('Danh sách đơn đối soát không hợp lệ.');
      const note = typeof reason === 'string' ? reason.trim() : '';
      if (!note || note.length > 2000 || note.includes('\u0000')) throw new InventoryUnavailableError('Vui lòng ghi rõ lý do đối soát, tối đa 2000 ký tự.');
      const selectedIds = [...requestIds].sort(); const serialized = JSON.stringify(selectedIds);
      return withPostgresTransaction(pool,async client => {
        const quarantine = (await client.query('SELECT held_count,resolved_at FROM legacy_voucher_quarantines WHERE voucher=$1 FOR UPDATE',[voucher])).rows[0];
        if (!quarantine) throw new InventoryUnavailableError('Voucher không có giữ chỗ cũ cần đối soát.');
        if (quarantine.resolved_at) {
          const previous = (await client.query('SELECT request_ids,reason,mapped_count,released_count FROM legacy_voucher_reconciliation_audit WHERE voucher=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[voucher])).rows[0];
          if (!previous || JSON.stringify(previous.request_ids) !== serialized || previous.reason !== note) throw new InventoryUnavailableError('Giữ chỗ cũ đã được đối soát bằng nội dung khác.');
          return { voucher,mappedCount: numeric(previous.mapped_count),releasedCount: numeric(previous.released_count) };
        }
        const held = numeric(quarantine.held_count);
        if (selectedIds.length > held) throw new InventoryUnavailableError('Số đơn được gắn vượt số giữ chỗ đang khóa.');
        if (selectedIds.length) {
          const candidates = await client.query("SELECT r.id FROM legacy_voucher_candidates c JOIN requests r ON r.id=c.request_id WHERE c.voucher=$1 AND r.id=ANY($2::uuid[]) AND r.type='order' AND r.voucher=$1 AND r.status IN ('new','processing') AND NOT EXISTS(SELECT 1 FROM request_reservations h WHERE h.request_id=r.id) ORDER BY r.id FOR UPDATE OF r",[voucher,selectedIds]);
          if (candidates.rows.length !== selectedIds.length) throw new InventoryUnavailableError('Đơn được chọn không còn đủ điều kiện đối soát.');
        }
        const inventory = (await client.query('SELECT stock_count,reserved_count FROM voucher_inventory WHERE voucher=$1 AND tracked FOR UPDATE',[voucher])).rows[0];
        const newReserved = numeric(inventory?.reserved_count ?? 0) - held + selectedIds.length;
        if (!inventory || numeric(inventory.reserved_count) < held || newReserved < 0 || newReserved > numeric(inventory.stock_count)) throw new InventoryUnavailableError('Tồn kho hiện tại không đủ hoặc không khớp để gắn các đơn được chọn.');
        const at = new Date(clock()); const expires = new Date(clock() + 30 * 60_000);
        for (const id of selectedIds) await client.query("INSERT INTO request_reservations(request_id,kind,resource,quantity,state,expires_at) VALUES($1,'voucher',$2,1,'reserved',$3)",[id,voucher,expires]);
        const mappedCount = selectedIds.length; const releasedCount = held - mappedCount;
        await client.query('UPDATE voucher_inventory SET reserved_count=$1,updated_at=$2 WHERE voucher=$3',[newReserved,at,voucher]);
        await client.query('UPDATE legacy_voucher_quarantines SET resolved_at=$1 WHERE voucher=$2 AND resolved_at IS NULL',[at,voucher]);
        await client.query('INSERT INTO legacy_voucher_reconciliation_audit(id,voucher,held_count,mapped_count,released_count,request_ids,reason,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),voucher,held,mappedCount,releasedCount,serialized,note,at]);
        await client.query('INSERT INTO commerce_audit(id,action,target_id,details,created_at) VALUES($1,$2,$3,$4,$5)',[randomUUID(),'legacy.reservation_reconciled',voucher,JSON.stringify({ heldCount: held,mappedCount,releasedCount }),at]);
        return { voucher,mappedCount,releasedCount };
      });
    },
  };
}

export type PostgresReconciliationStore = ReturnType<typeof createPostgresReconciliationStore>;
