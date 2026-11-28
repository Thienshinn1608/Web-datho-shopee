import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; return adminApi(request, async (s, d) => ({ product: (await s.commerce.addInventory(id, d.payloads as string[])) }), true, 'inventory.write');
}
