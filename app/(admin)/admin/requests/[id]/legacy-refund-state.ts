export function legacyRefundPayload(claimId: string, version: number, rawAmount: string, remaining: number, reference: string, acknowledged: boolean) {
  if (!/^[1-9]\d*$/.test(rawAmount) || !Number.isSafeInteger(Number(rawAmount)) || Number(rawAmount) > remaining || !Number.isSafeInteger(remaining) || remaining < 1) throw new Error('Nhập số tiền nguyên dương không vượt khoản hoàn còn lại.');
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('Phiên bản hồ sơ không hợp lệ. Vui lòng tải lại.');
  const normalized = reference.trim();
  if (normalized.length < 3 || normalized.length > 128 || /[\u0000-\u001f\u007f]/.test(reference)) throw new Error('Mã tham chiếu cần từ 3 đến 128 ký tự và không chứa ký tự điều khiển.');
  if (!acknowledged) throw new Error('Xác nhận khoản hoàn bên ngoài đã được đối soát trước khi ghi nhận.');
  return { action: 'record_refund' as const, claimId, expectedVersion: version, reference: normalized, amount: Number(rawAmount) };
}
