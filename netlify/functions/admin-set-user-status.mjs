import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';
export default async (request) => {
  if (request.method !== 'POST') return response(405, { error: 'فقط درخواست POST مجاز است.' });
  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 5000) return response(413, { error: 'درخواست بیش از اندازه بزرگ است.' });
    body = JSON.parse(raw);
  } catch { return response(400, { error: 'بدنه JSON معتبر نیست.' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return response(400, { error: 'ساختار درخواست معتبر نیست.' });
  const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const status = body.status;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUserId)) return response(400, { error: 'شناسه کاربر معتبر نیست.' });
  if (!['active', 'suspended'].includes(status)) return response(400, { error: 'وضعیت حساب معتبر نیست.' });
  if (reason.length < 3 || reason.length > 200) return response(400, { error: 'دلیل باید بین ۳ تا ۲۰۰ کاراکتر باشد.' });
  try {
    const result = await callServiceRpc(config, 'studio_admin_set_user_status', {
      p_admin_user_id: auth.user.id, p_target_user_id: targetUserId, p_status: status, p_reason: reason
    });
    if (result !== true) return response(409, { error: 'وضعیت حساب تغییر نکرد.' });
    return response(200, { ok: true, status, message: status === 'suspended' ? 'حساب کاربر مسدود شد.' : 'حساب کاربر فعال شد.' });
  } catch (error) {
    const code = String(error?.code || error?.message || '');
    if (/ADMIN_REQUIRED/i.test(code)) return response(403, { error: 'دسترسی مدیر لازم است.' });
    if (/SELF_STATUS_CHANGE_FORBIDDEN/i.test(code)) return response(400, { error: 'امکان تغییر وضعیت حساب خود مدیر وجود ندارد.' });
    if (/TARGET_USER_NOT_FOUND_OR_NOT_USER/i.test(code)) return response(404, { error: 'کاربر هدف پیدا نشد یا حساب مدیر است.' });
    return response(503, { error: 'تغییر وضعیت حساب انجام نشد.' });
  }
};
