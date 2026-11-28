import { CommerceError } from '../commerce/types.ts';

export type PostgresBackupStatus = 'creating' | 'verified' | 'failed';
export type PostgresBackupJob = { id: string; fileName: string; status: PostgresBackupStatus; migrationVersion: number; sizeBytes: number; sha256: string | null; createdBy: string; createdAt: string; verifiedAt: string | null; errorCode: string | null };
export type PostgresBackupAudit = { id: string; jobId: string; actor: string; action: string; createdAt: string };
export type PostgresBackupCapabilities = { available: boolean; dumpMajor: number | null; restoreMajor: number | null; reason: 'ready' | 'tools_unavailable' | 'tools_incompatible'; restoreMode: 'offline_fresh_database' };
export type PostgresBackupList = { items: PostgresBackupJob[]; total: number; page: number; pageSize: number; pageCount: number; audit: PostgresBackupAudit[]; capabilities: PostgresBackupCapabilities };
export type PostgresBackupFilters = { page?: number; pageSize?: number; status?: PostgresBackupStatus | 'all' };
export class PostgresBackupError extends CommerceError {
  readonly code: string;
  constructor(message: string,status = 500,code = 'operation_failed') { super(message,status); this.name = 'PostgresBackupError'; this.code = code; }
}

export type PostgresBackupRepository = {
  listBackups(filters?: PostgresBackupFilters): Promise<PostgresBackupList>;
  createBackup(actor: string): Promise<PostgresBackupJob>;
  verifyBackup(id: string,actor: string): Promise<PostgresBackupJob>;
};
function page(value: string | null,fallback: number,maximum: number) {
  if (value === null || value === '') return fallback;
  if (!/^\d{1,7}$/.test(value) || Number(value) < 1 || Number(value) > maximum) throw new PostgresBackupError('Phân trang sao lưu không hợp lệ.',400,'invalid_filter');
  return Number(value);
}
export function readAdminBackups(repository: PostgresBackupRepository,params: URLSearchParams) {
  const status = params.get('status') || 'all';
  if (!['all','creating','verified','failed'].includes(status)) throw new PostgresBackupError('Bộ lọc sao lưu không hợp lệ.',400,'invalid_filter');
  return repository.listBackups({ page: page(params.get('page'),1,1_000_000),pageSize: page(params.get('pageSize'),10,100),status: status as PostgresBackupFilters['status'] });
}
export function mutateAdminBackups(repository: PostgresBackupRepository,data: Record<string,unknown>,actor: string) {
  if (data.action === 'create') {
    if (data.confirmation !== 'CREATE_POSTGRES_BACKUP') throw new PostgresBackupError('Vui lòng xác nhận tạo bản sao lưu.',400,'confirmation_required');
    return repository.createBackup(actor);
  }
  if (data.action === 'verify' && typeof data.id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(data.id)) return repository.verifyBackup(data.id,actor);
  throw new PostgresBackupError('Thao tác sao lưu không hợp lệ. Phục hồi chỉ thực hiện bằng CLI vào database mới, trống.',400,'invalid_action');
}
