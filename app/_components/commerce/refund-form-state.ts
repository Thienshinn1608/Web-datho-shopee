export type RefundQuote = { amount: number; walletAmount: number; externalAmount: number };

export function refundAmount(raw: string, remaining: number): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) && Number.isSafeInteger(remaining) && amount <= remaining ? amount : null;
}

export function parseRefundQuote(value: unknown, amount: number): RefundQuote {
  if (!value || typeof value !== 'object') throw new Error('Báo giá hoàn tiền không hợp lệ. Vui lòng lấy lại báo giá.');
  const quote = value as Partial<RefundQuote>;
  if (!Number.isSafeInteger(amount) || amount < 1 || quote.amount !== amount
    || !Number.isSafeInteger(quote.walletAmount) || !Number.isSafeInteger(quote.externalAmount)
    || (quote.walletAmount as number) < 0 || (quote.externalAmount as number) < 0
    || (quote.walletAmount as number) > amount || (quote.externalAmount as number) > amount
    || (quote.walletAmount as number) + (quote.externalAmount as number) !== amount) {
    throw new Error('Phân bổ hoàn tiền không khớp. Vui lòng lấy lại báo giá.');
  }
  return { amount, walletAmount: quote.walletAmount as number, externalAmount: quote.externalAmount as number };
}

export function refundRecordPayload(claimId: string, amount: number | null, quote: RefundQuote | null, reference: string, confirmed: boolean) {
  if (amount === null || quote === null) throw new Error('Vui lòng nhập số tiền hợp lệ và chờ báo giá từ hệ thống.');
  const current = parseRefundQuote(quote, amount);
  const normalized = reference.trim();
  if (normalized.length < 3 || normalized.length > 128 || Array.from(reference).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new Error('Mã tham chiếu cần từ 3 đến 128 ký tự và không chứa ký tự điều khiển.');
  }
  if (!confirmed) throw new Error('Vui lòng xác nhận chính xác các khoản hoàn trước khi tiếp tục.');
  return { action: 'record_refund' as const, claimId, reference: normalized, ...current };
}
