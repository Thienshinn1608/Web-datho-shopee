import { CommerceError } from '../commerce/types.ts';

export type CarrierStatus = 'active' | 'inactive' | 'archived';
export type CarrierInput = { code: string; name: string; region: string; trackingUrl: string; baseFee: number | null; deliveryEstimate: string; status: 'active' | 'inactive'; expectedVersion?: number };
export type Carrier = Omit<CarrierInput, 'status' | 'expectedVersion'> & { id: string; status: CarrierStatus; version: number; createdAt: string; updatedAt: string };
export type CarrierAudit = { id: string; carrierId: string; actor: string; action: 'created' | 'updated' | 'archived'; version: number; createdAt: string };
export type CarrierFilters = { query?: string; status?: CarrierStatus | 'all'; region?: string };
export type CarrierPage = { items: Carrier[]; total: number; page: number; pageSize: number; pageCount: number; regions: string[]; summary: { total: number; active: number; inactive: number; archived: number; withTracking: number } };
export type CarrierRepository = { list(filters: CarrierFilters, page?: number, pageSize?: number): CarrierPage; get(id: string): Carrier | null; save(input: unknown, id?: string, actor?: string): Carrier; archive(id: string, expectedVersion: number, actor?: string): Carrier; listAudit(carrierId: string, page?: number, pageSize?: number): CarrierAudit[] };
export type AsyncCarrierRepository = { [Key in keyof CarrierRepository]: (...args: Parameters<CarrierRepository[Key]>) => ReturnType<CarrierRepository[Key]> | Promise<ReturnType<CarrierRepository[Key]>> };
export type AdminCarriersResponse = CarrierPage & { selected: Carrier | null; audit: CarrierAudit[] };

function field(input: Record<string, unknown>, key: string, max: number, required = false) {
  if (input[key] === undefined && !required) return '';
  const value = input[key];
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) || value.length > max || (required && !value.trim())) throw new CommerceError('Thông tin nhà vận chuyển không hợp lệ: ' + key + '.');
  return value.trim();
}
export function carrierVersion(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) >= Number.MAX_SAFE_INTEGER) throw new CommerceError('Phiên bản dữ liệu không hợp lệ. Vui lòng tải lại.');
  return value as number;
}
export function carrierId(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new CommerceError('Mã nhà vận chuyển không hợp lệ.');
  return value;
}
export function validateCarrier(input: unknown, update = false): CarrierInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommerceError('Thông tin nhà vận chuyển không hợp lệ.');
  const value = input as Record<string, unknown>;
  const code = field(value, 'code', 24, true).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(code)) throw new CommerceError('Mã đối tác gồm 2–24 chữ, số, gạch ngang hoặc gạch dưới.');
  const name = field(value, 'name', 80, true);
  const region = field(value, 'region', 120);
  const deliveryEstimate = field(value, 'deliveryEstimate', 80);
  const trackingUrl = field(value, 'trackingUrl', 1000);
  if (trackingUrl) {
    if ((trackingUrl.match(/\{trackingNumber\}/g) || []).length !== 1) throw new CommerceError('Link tra cứu phải chứa đúng một {trackingNumber}.');
    try {
      const parsed = new URL(trackingUrl.replace('{trackingNumber}', 'TRACKING123'));
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash || !parsed.hostname || parsed.hostname.toLowerCase().includes('tracking123') || /[{}\\]/.test(trackingUrl.replace('{trackingNumber}', ''))) throw new Error();
    } catch { throw new CommerceError('Link tra cứu phải là URL HTTPS hợp lệ, không chứa thông tin đăng nhập hoặc đoạn neo.'); }
  }
  const baseFee = value.baseFee === null || value.baseFee === undefined || value.baseFee === '' ? null : value.baseFee;
  if (baseFee !== null && (!Number.isSafeInteger(baseFee) || (baseFee as number) < 0 || (baseFee as number) > 1_000_000_000)) throw new CommerceError('Phí tham khảo phải là số nguyên từ 0 đến 1.000.000.000đ.');
  if (value.status !== 'active' && value.status !== 'inactive') throw new CommerceError('Trạng thái nhà vận chuyển không hợp lệ.');
  return { code, name, region, deliveryEstimate, trackingUrl, baseFee: baseFee as number | null, status: value.status, ...(update ? { expectedVersion: carrierVersion(value.expectedVersion) } : {}) };
}

function pageNumber(value: string | null, fallback: number, max: number) { return value && /^\d{1,7}$/.test(value) && Number(value) > 0 ? Math.min(Number(value), max) : fallback; }
function carrierReadParameters(params: URLSearchParams) {
  const query = (params.get('q') || '').trim();
  const status = params.get('status') || 'all';
  const region = (params.get('region') || '').trim();
  if (query.length > 100 || region.length > 120 || !['all', 'active', 'inactive', 'archived'].includes(status)) throw new CommerceError('Bộ lọc nhà vận chuyển không hợp lệ.');
  const selectedId = params.get('carrier');
  return { filters: { query,status: status as CarrierFilters['status'],region },page: pageNumber(params.get('page'),1,1_000_000),pageSize: pageNumber(params.get('pageSize'),8,50),selectedId: selectedId ? carrierId(selectedId) : null };
}
function selectedCarrier(selectedId: string | null, selected: Carrier | null) {
  if (selectedId && !selected) throw new CommerceError('Không tìm thấy nhà vận chuyển.',404);
  return selected;
}
export function readAdminCarriers(repository: CarrierRepository, params: URLSearchParams): AdminCarriersResponse {
  const input = carrierReadParameters(params);
  const result = repository.list(input.filters,input.page,input.pageSize);
  const selected = selectedCarrier(input.selectedId,input.selectedId ? repository.get(input.selectedId) : result.items[0] || null);
  return { ...result, selected, audit: selected ? repository.listAudit(selected.id, 1, 10) : [] };
}
export async function readAdminCarriersAsync(repository: AsyncCarrierRepository, params: URLSearchParams): Promise<AdminCarriersResponse> {
  const input = carrierReadParameters(params);
  const result = await repository.list(input.filters,input.page,input.pageSize);
  const selected = selectedCarrier(input.selectedId,input.selectedId ? await repository.get(input.selectedId) : result.items[0] || null);
  return { ...result,selected,audit: selected ? await repository.listAudit(selected.id,1,10) : [] };
}
function carrierMutation(repository: CarrierRepository, input: Record<string, unknown>, actor?: string): { carrier: Carrier };
function carrierMutation(repository: AsyncCarrierRepository, input: Record<string, unknown>, actor?: string): { carrier: Carrier | Promise<Carrier> };
function carrierMutation(repository: AsyncCarrierRepository, input: Record<string, unknown>, actor?: string) {
  if (input.action === 'archive') return { carrier: repository.archive(carrierId(input.id), carrierVersion(input.expectedVersion), actor) };
  if (input.action !== 'save') throw new CommerceError('Thao tác nhà vận chuyển không hợp lệ.');
  const id = input.id === undefined ? undefined : carrierId(input.id);
  return { carrier: repository.save(input, id, actor) };
}
export function mutateAdminCarrier(repository: CarrierRepository, input: Record<string, unknown>, actor?: string) {
  return carrierMutation(repository,input,actor);
}
export async function mutateAdminCarrierAsync(repository: AsyncCarrierRepository, input: Record<string, unknown>, actor?: string) {
  return { carrier: await carrierMutation(repository,input,actor).carrier };
}
