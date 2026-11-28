export const stockImportLimit = 500;
type StockImportError = 'empty' | 'limit' | 'length' | 'duplicate';

export function stockImportQuantity(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= stockImportLimit ? quantity : null;
}

export function stockImportDraft(value: string) {
  const payloads = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const error: StockImportError | null = !payloads.length ? 'empty' : payloads.length > stockImportLimit ? 'limit' : payloads.some(line => line.length > 16_000) ? 'length' : new Set(payloads).size !== payloads.length ? 'duplicate' : null;
  return { payloads, count: payloads.length, error };
}

/** Manual fulfillment stores capacity codes; customer credentials are supplied at handover. */
export function manualStockPayloads(productId: string, quantity: number, nextId: () => string = () => crypto.randomUUID()): string[] {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > stockImportLimit) throw new RangeError('Invalid inventory quantity');
  return Array.from({ length: quantity }, () => 'manual-stock:' + productId + ':' + nextId());
}
