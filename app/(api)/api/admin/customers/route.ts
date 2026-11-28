import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { readAdminCustomersAsync as readAdminCustomers } from '@/lib/admin/customers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  return adminApi(request, store => readAdminCustomers(store, request.nextUrl.searchParams), false, 'customers.read');
}
