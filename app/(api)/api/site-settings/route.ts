import { json, failure } from '@/lib/commerce/api';
import { getStore } from '@/lib/storage/runtime';
export const runtime = 'nodejs';
export async function GET() {
  try { return json(await getStore().settings.getPublicSettings()); }
  catch (error) { return failure(error); }
}
