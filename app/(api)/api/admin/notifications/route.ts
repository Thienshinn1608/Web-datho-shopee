import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutateAdminNotifications,readAdminNotifications } from '@/lib/notifications/api';
export const runtime='nodejs';
export async function GET(request: NextRequest) {return adminApi(request,store=>readAdminNotifications(store.notifications,request.nextUrl.searchParams),false,'notifications.read');}
export async function POST(request: NextRequest) {return adminApi(request,(store,data,principal)=>mutateAdminNotifications(store.notifications,data,principal.id),true,'notifications.write');}
