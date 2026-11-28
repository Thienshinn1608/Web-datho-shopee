import type { PoolClient } from 'pg';

export const postgresUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function postgresIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}
export function postgresNumber(value: unknown): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0) throw new Error('Giá trị dữ liệu vượt giới hạn hỗ trợ.');
  return result;
}
export function postgresBounds(total: number, page: number, pageSize: number, maximum = 100) {
  const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(maximum,pageSize)) : 25;
  const pageCount = Math.max(1,Math.ceil(total / size));
  const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(pageCount,page)) : 1;
  return { page: current,pageSize: size,pageCount,offset: (current - 1) * size };
}
export async function postgresLock(client: PoolClient, namespace: number, key: string): Promise<void> {
  await client.query("SELECT pg_catalog.pg_advisory_xact_lock($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text))",[namespace,key]);
}
