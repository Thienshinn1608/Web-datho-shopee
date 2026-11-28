import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { mutateCustomerNotifications,readCustomerNotifications } from '@/lib/notifications/api';
export const runtime='nodejs';
export async function GET(request: NextRequest) {return customerApi(request,(store,userId)=>readCustomerNotifications(store.notifications,userId,request.nextUrl.searchParams));}
export async function POST(request: NextRequest) {return customerApi(request,(store,userId,data)=>mutateCustomerNotifications(store.notifications,userId,data),true);}
