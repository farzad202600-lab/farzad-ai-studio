import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';
export default async (request) => {
  if (request.method !== 'GET') return response(405, { error: 'فقط درخواست GET مجاز است.' });
  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  const url = new URL(request.url);
  const limitRaw = url.searchParams.get('limit') ?? '50';
  const offsetRaw = url.searchParams.get('offset') ?? '0';
  if (!/^\d{1,3}$/.test(limitRaw) || !/^\d{1,7}$/.test(offsetRaw)) return response(400, { error: 'پارامتر صفحه‌بندی معتبر نیست.' });
  const limit = Number(limitRaw), offset = Number(offsetRaw);
  if (limit < 1 || limit > 100 || offset > 1000000) return response(400, { error: 'محدوده پارامترهای درخواست معتبر نیست.' });
  try {
    const transactions = await callServiceRpc(config, 'studio_admin_list_transactions', { p_admin_user_id: auth.user.id, p_limit: limit, p_offset: offset });
    if (!Array.isArray(transactions)) return response(502, { error: 'پاسخ تراکنش‌ها معتبر نیست.' });
    return response(200, { transactions });
  } catch (error) {
    if (/ADMIN_REQUIRED/i.test(String(error?.code || error?.message || ''))) return response(403, { error: 'دسترسی مدیر برای مشاهده تراکنش‌ها لازم است.' });
    return response(503, { error: 'دریافت تراکنش‌ها انجام نشد.' });
  }
};
