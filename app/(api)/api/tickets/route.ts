import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { createCustomerTicket, readCustomerTickets } from '@/lib/support/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return customerApi(request,(store,userId) => readCustomerTickets(store.tickets,userId,request.nextUrl.searchParams)); }
export async function POST(request: NextRequest) { return customerApi(request,async (store,userId,data) => ({ ticket: await createCustomerTicket(store.tickets,userId,data) }),true); }
