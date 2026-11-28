import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { mutateCustomerTicket, readCustomerTicket } from '@/lib/support/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest,{ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return customerApi(request,async (store,userId) => ({ ticket: await readCustomerTicket(store.tickets,id,userId,request.nextUrl.searchParams) })); }
export async function POST(request: NextRequest,{ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return customerApi(request,async (store,userId,data) => ({ ticket: await mutateCustomerTicket(store.tickets,id,userId,data) }),true); }
