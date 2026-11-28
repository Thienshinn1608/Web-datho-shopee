import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getStore } from '@/lib/storage/runtime';
import { CommerceError } from '@/lib/commerce/types';
import { LegacySalesPolicyError } from '@/lib/orders/sales-policy';
import { parseSePayTransaction, readSePayBody, SePayBodyError, verifyConfiguredSePayWebhook } from '@/lib/orders/sepay';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  let rawBody: string;
  try { rawBody = await readSePayBody(request); }
  catch (error) {
    if (error instanceof SePayBodyError) return NextResponse.json({ success: false }, { status: error.status });
    throw error;
  }
  if (!verifyConfiguredSePayWebhook(request.headers, rawBody, {
    webhookSecret: process.env.SEPAY_WEBHOOK_SECRET,
    apiKey: process.env.SEPAY_API_KEY,
  })) return NextResponse.json({ success: false }, { status: 401 });

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid payload');
    payload = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false }, { status: 400 });
  }

  const accountNumber = process.env.SEPAY_ACCOUNT_NUMBER?.trim() || '';
  if (!accountNumber) return NextResponse.json({ success: false }, { status: 503 });
  const transaction = parseSePayTransaction(payload, { accountNumber, bankName: process.env.SEPAY_BANK_NAME });
  if (!transaction) return NextResponse.json({ success: true });

  // Both checkout domains share an atomic transaction registry in the store.
  const receipt = JSON.stringify({ transactionId: transaction.transactionId, transferCode: transaction.transferCode, amount: transaction.amount, rawBodySha256: createHash('sha256').update(rawBody).digest('hex') });
  try { (await getStore().confirmIncomingPayment(transaction.transactionId, transaction.transferCode, transaction.amount, receipt)); }
  catch (error) {
    if (error instanceof CommerceError || error instanceof LegacySalesPolicyError) return NextResponse.json({ success: false }, { status: error.status });
    throw error;
  }
  return NextResponse.json({ success: true });
}
