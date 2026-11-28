import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import type { PostgresCustomer } from '@/lib/storage/postgres-auth';
import { createCustomerSession, customerCookie } from '@/lib/auth/customer-auth';
export const runtime = 'nodejs';
function publicProfile(user: Pick<PostgresCustomer,'id'|'name'|'email'|'phone'|'createdAt'> | null) {
  if (!user) return null;
  return {id:user.id,name:user.name,email:user.email,phone:user.phone,createdAt:user.createdAt};
}
export async function GET(request: NextRequest) {
  return customerApi(request, async (store,id) => ({profile:publicProfile(await store.getCustomer(id))}));
}
export async function PATCH(request: NextRequest) {
  let nextSession: string | undefined;
  const response = await customerApi(request, async (store,id,data) => {
    const user = await store.updateCustomerProfile(id,data.name,data.phone);
    const issuedAt = Math.max(Date.now(),user.sessionsRevokedAt ? Date.parse(user.sessionsRevokedAt) + 1 : 0);
    nextSession = createCustomerSession(id,issuedAt,user.passwordHash);
    return {profile:publicProfile(user)};
  },true);
  if (nextSession && response.ok) response.cookies.set(customerCookie,nextSession,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:30*24*60*60});
  return response;
}
