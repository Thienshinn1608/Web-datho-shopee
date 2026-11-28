import { hasValidSePayWebhookAuth } from './sepay.ts';

export type PaymentDetails = {
  amount: number;
  transferCode: string;
  qrUrl: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  provider: 'SePay' | 'VietQR';
  sandbox?: boolean;
};

const fallbackBankBin = '970418';
const fallbackAccountNumber = '6460530993';
const fallbackAccountName = 'DINH TAN PHUONG';

export function createTransferCode(id: string) {
  return `DATHO${id.replaceAll('-', '').slice(0, 12).toUpperCase()}`;
}

function config(name: string, fallback: string) {
  return process.env[name]?.trim() || fallback;
}

/**
 * SePay uses the transfer reference to match the bank transaction. The QR is
 * still a standard VietQR image, so it remains scannable in banking apps and
 * does not expose a secret to the browser.
 */
export function createPaymentDetails(id: string, amount: number): PaymentDetails {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Invalid payment amount');
  const transferCode = createTransferCode(id);
  const bankBin = config('SEPAY_BANK_BIN', fallbackBankBin);
  const accountNumber = config('SEPAY_ACCOUNT_NUMBER', fallbackAccountNumber);
  const accountName = config('SEPAY_ACCOUNT_NAME', fallbackAccountName);
  const bankName = config('SEPAY_BANK_NAME', 'BIDV');
  const url = new URL(`https://img.vietqr.io/image/${bankBin}-${accountNumber}-compact2.svg`);
  url.searchParams.set('amount', String(amount));
  url.searchParams.set('addInfo', transferCode);
  url.searchParams.set('accountName', accountName);
  return {
    amount,
    transferCode,
    qrUrl: url.toString(),
    bankName,
    accountNumber,
    accountName,
    provider: process.env.SEPAY_ENABLED === 'false' ? 'VietQR' : 'SePay',
  };
}

export class PaymentConfigurationError extends Error {}

/** Application entrypoint: never silently send a customer to a fallback account. */
export function getPaymentDetails(id: string, amount: number): PaymentDetails {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid payment amount');
  const sandbox = process.env.PAYMENT_SANDBOX === 'true';
  if (sandbox) {
    // Local acceptance mode never constructs a bank-scannable URL, even when
    // real receiver environment variables happen to be present.
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="280" height="180" viewBox="0 0 280 180"><rect width="280" height="180" fill="#f3f4f6"/><text x="140" y="75" text-anchor="middle" font-size="26">SANDBOX</text><text x="140" y="110" text-anchor="middle" font-size="15">NO REAL PAYMENT</text></svg>';
    return { amount, transferCode: createTransferCode(id), qrUrl: 'data:image/svg+xml,' + encodeURIComponent(svg), bankName: 'SANDBOX', accountNumber: 'TEST-ONLY', accountName: 'TEST ONLY - DO NOT TRANSFER', provider: 'SePay', sandbox: true };
  }
  const value = (name: string) => process.env[name]?.trim() || '';
  const label = (text: string, max: number) => Boolean(text && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text));
  const validWebhook = hasValidSePayWebhookAuth({ webhookSecret: value('SEPAY_WEBHOOK_SECRET'), apiKey: value('SEPAY_API_KEY') });
  if (!/^\d{6}$/.test(value('SEPAY_BANK_BIN')) || !/^\d{6,19}$/.test(value('SEPAY_ACCOUNT_NUMBER')) ||
      !label(value('SEPAY_BANK_NAME'), 64) || !label(value('SEPAY_ACCOUNT_NAME'), 128) ||
      !validWebhook) {
    throw new PaymentConfigurationError('Thanh toán chưa được cấu hình. Vui lòng liên hệ quản trị viên.');
  }
  const details = createPaymentDetails(id, amount);
  // VietQR quick-link supports png/jpg. Keep the legacy helper's shape intact
  // while application callers use an explicitly supported provider format.
  const qr = new URL(details.qrUrl);
  qr.pathname = qr.pathname.slice(0, -4) + '.png';
  return { ...details, qrUrl: qr.toString() };
}
