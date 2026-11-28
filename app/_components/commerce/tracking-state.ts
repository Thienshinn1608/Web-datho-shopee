export type TrackingHistory = { batch: number; batchSize: number; hasPrevious: boolean; hasNext: boolean; selectedOutsideBatch: boolean };
export type TrackingView = 'all' | 'acc' | 'shopee' | 'tracking' | 'warranty';

export function trackingView(value: unknown): TrackingView {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === 'acc' || raw === 'shopee' || raw === 'tracking' || raw === 'warranty' ? raw : 'all';
}

export function matchesTrackingView(item: { source: 'shopee' | 'digital' | 'subscription'; shipment?: unknown }, view: TrackingView) {
  if (view === 'acc') return item.source !== 'shopee';
  if (view === 'shopee') return item.source === 'shopee';
  if (view === 'tracking') return item.source === 'shopee' && Boolean(item.shipment);
  return true;
}

/** Each URL batch advances both sources independently, rather than claiming a global page. */
export function trackingBatch(value: unknown) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && /^[1-9][0-9]{0,3}$/.test(raw) ? Number(raw) : 1;
}

export function selectedTrackingItem<T extends { id: string }>(items: readonly T[], selectedId?: string) {
  return selectedId ? items.find(item => item.id === selectedId) ?? null : items[0] ?? null;
}
