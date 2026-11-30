import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';
export default async (request) => {
  if (request.method !== 'GET') return response(405, { error: 'فقط درخواست GET مجاز است.' });
  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  try {
    const summary = await callServiceRpc(config, 'studio_admin_usage_summary', { p_admin_user_id: auth.user.id });
    if (!summary || typeof summary !== 'object') return response(502, { error: 'گزارش مصرف معتبر نیست.' });
    return response(200, { summary });
  } catch (error) {
    if (/ADMIN_REQUIRED/i.test(String(error?.code || error?.message || ''))) return response(403, { error: 'دسترسی مدیر برای مشاهده گزارش لازم است.' });
    return response(503, { error: 'گزارش مصرف دریافت نشد.' });
  }
};
