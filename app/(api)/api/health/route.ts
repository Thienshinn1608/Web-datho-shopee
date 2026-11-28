import { NextResponse } from 'next/server';
import { getStore } from '@/lib/storage/runtime';

export const runtime = 'nodejs';

export async function GET() {
  try {
    if (!(await getStore().checkHealth())) throw new Error('Database unavailable');
    return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ status: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
