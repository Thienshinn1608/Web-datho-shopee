import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { requestAdmin, failure } from '@/lib/commerce/api';
import { getStore } from '@/lib/storage/runtime';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import type { PrivacyRequestStatus } from '@/lib/privacy/privacy';

export const runtime = 'nodejs';
const statuses: PrivacyRequestStatus[] = ['new', 'processing', 'completed', 'rejected'];

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { (await requestAdmin(request, 'privacy.write')); } catch (error) { return failure(error); }
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  let data: Record<string, unknown>;
  try {
    const parsed = await readJsonLimited(request, 2500);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NextResponse.json({ error: 'Dữ liệu không hợp lệ.' }, { status: 400 });
    data = parsed as Record<string, unknown>;
  } catch (error) { return NextResponse.json({ error: error instanceof JsonBodyError ? error.message : 'Dữ liệu không hợp lệ.' }, { status: error instanceof JsonBodyError ? error.status : 400 }); }
  if (!statuses.includes(data.status as PrivacyRequestStatus) || typeof data.internalNote !== 'string' || data.internalNote.length > 2000 || (data.erase !== undefined && typeof data.erase !== 'boolean')) return NextResponse.json({ error: 'Trạng thái hoặc ghi chú không hợp lệ.' }, { status: 400 });
  const id = (await params).id;
  if (!(await getStore().getPrivacyRequest(id))) return NextResponse.json({ error: 'Không tìm thấy yêu cầu quyền dữ liệu.' }, { status: 404 });
  try {
    const saved = (await getStore().updatePrivacyRequest(id, data.status as PrivacyRequestStatus, data.internalNote.trim(), data.erase === true));
    return saved ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Không tìm thấy yêu cầu quyền dữ liệu.' }, { status: 404 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Không thể cập nhật yêu cầu.' }, { status: 400 }); }
}
