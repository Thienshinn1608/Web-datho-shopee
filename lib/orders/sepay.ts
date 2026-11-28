import { createHmac, timingSafeEqual } from 'node:crypto';

const maxWebhookBytes = 20_000;
type SePayWebhookConfig = { webhookSecret?: string; apiKey?: string };

export function hasValidSePayWebhookAuth(config: SePayWebhookConfig): boolean {
  const token = (value: string, minimum: number) => new RegExp(`^[!-~]{${minimum},1024}$`).test(value);
  const secret = config.webhookSecret?.trim() || '';
  return secret ? token(secret, 32) : token(config.apiKey?.trim() || '', 16);
}

/** Application boundary: weak or malformed configured credentials fail closed. */
export function verifyConfiguredSePayWebhook(headers: Headers, rawBody: string, config: SePayWebhookConfig, nowSeconds = Math.floor(Date.now() / 1000)) {
  return hasValidSePayWebhookAuth(config) && verifySePayWebhook(headers, rawBody, config, nowSeconds);
}

function sameSecret(actual: string, expected: string) {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export function verifySePayWebhook(
  headers: Headers,
  rawBody: string,
  config: SePayWebhookConfig,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const secret = config.webhookSecret?.trim();
  if (secret) {
    const timestamp = headers.get('x-sepay-timestamp') || '';
    const signature = headers.get('x-sepay-signature') || '';
    const timestampNumber = Number(timestamp);
    if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(timestampNumber) || Math.abs(nowSeconds - timestampNumber) > 300) return false;
    const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
    return sameSecret(signature, expected);
  }
  const apiKey = config.apiKey?.trim();
  return Boolean(apiKey && sameSecret(headers.get('authorization') || '', `Apikey ${apiKey}`));
}

function exactCodes(value: string) {
  return [...value.toUpperCase().matchAll(/(?:^|[^A-Z0-9])(DATHO[A-F0-9]{12})(?=$|[^A-Z0-9])/g)].map((match) => match[1]);
}

export function parseSePayTransaction(payload: unknown, config: { accountNumber: string; bankName?: string }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const value = payload as Record<string, unknown>;
  const receiver = config.accountNumber.trim();
  if (!receiver || typeof value.accountNumber !== 'string' || value.accountNumber.trim() !== receiver) return null;
  if (typeof value.transferType !== 'string' || value.transferType.trim().toLowerCase() !== 'in') return null;
  if (typeof value.transferAmount !== 'number' || !Number.isSafeInteger(value.transferAmount) || value.transferAmount <= 0) return null;
  if ((typeof value.id !== 'number' && typeof value.id !== 'string') || !/^[1-9]\d*$/.test(String(value.id)) || !Number.isSafeInteger(Number(value.id))) return null;
  if (config.bankName?.trim() && (typeof value.gateway !== 'string' || value.gateway.trim().toUpperCase() !== config.bankName.trim().toUpperCase())) return null;
  if (value.content !== undefined && value.content !== null && typeof value.content !== 'string') return null;
  const codes = exactCodes(typeof value.content === 'string' ? value.content : '');
  if (value.code !== undefined && value.code !== null && value.code !== '') {
    if (typeof value.code !== 'string' || !/^DATHO[A-F0-9]{12}$/.test(value.code.trim().toUpperCase())) return null;
    codes.push(value.code.trim().toUpperCase());
  }
  const uniqueCodes = [...new Set(codes)];
  if (uniqueCodes.length !== 1) return null;
  return { transactionId: String(value.id), amount: value.transferAmount, transferCode: uniqueCodes[0], accountNumber: receiver };
}

export class SePayBodyError extends Error {
  status: 400 | 413;

  constructor(status: 400 | 413) {
    super(status === 413 ? 'Webhook payload is too large.' : 'Invalid webhook payload.');
    this.name = 'SePayBodyError';
    this.status = status;
  }
}

/** Enforce the byte limit before buffering, including chunked request bodies. */
export async function readSePayBody(request: Request): Promise<string> {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) throw new SePayBodyError(400);
  if (length !== null && Number(length) > maxWebhookBytes) throw new SePayBodyError(413);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const parts: string[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxWebhookBytes) throw new SePayBodyError(413);
      parts.push(decoder.decode(next.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof SePayBodyError) throw error;
    throw new SePayBodyError(400);
  } finally {
    reader.releaseLock();
  }
}
