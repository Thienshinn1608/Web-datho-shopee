import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';
import { passwordChange } from '@/lib/auth/profile';
import { createCustomerSession,customerCookie,hashCustomerPassword,verifyCustomerPassword } from '@/lib/auth/customer-auth';
import { createLimiter } from '@/lib/shared/limit';
export const runtime = 'nodejs';
const allow = createLimiter(5,60_000);
export async function POST(request: NextRequest) {
  let nextSession: string | undefined;
  const response = await customerApi(request,async (store,id,data) => {
    if (!allow(id)) throw new CommerceError('Vui lòng thử lại sau một phút.',429);
    const checked = passwordChange(data);
    const user = await store.getCustomer(id);
    if (!user || !verifyCustomerPassword(checked.currentPassword,user.passwordHash)) throw new CommerceError('Mật khẩu hiện tại không đúng.');
    if (verifyCustomerPassword(checked.password,user.passwordHash)) throw new CommerceError('Mật khẩu mới phải khác mật khẩu hiện tại.');
    const hash = hashCustomerPassword(checked.password);
    await store.changeCustomerPassword(id,user.passwordHash,hash);
    nextSession = createCustomerSession(id,Date.now(),hash);
    return {ok:true};
  },true);
  if (nextSession && response.ok) response.cookies.set(customerCookie,nextSession,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:30*24*60*60});
  return response;
}
