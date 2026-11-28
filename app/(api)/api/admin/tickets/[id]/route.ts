import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutateAdminTicket, readAdminTicket } from '@/lib/support/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest,{ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return adminApi(request,async store => ({ ticket: await readAdminTicket(store.tickets,id,request.nextUrl.searchParams) }),false,'support.read'); }
export async function POST(request: NextRequest,{ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return adminApi(request,async (store,data,principal) => ({ ticket: await mutateAdminTicket(store.tickets,id,data,principal.id) }),true,'support.write'); }
