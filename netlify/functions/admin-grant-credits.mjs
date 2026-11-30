import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async (request) => {
  if (request.method !== 'POST') return response(405, { error: 'فقط درخواست POST مجاز است.' });
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) return response(415, { error: 'نوع درخواست باید JSON باشد.' });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 8000) return response(413, { error: 'درخواست بیش از اندازه بزرگ است.' });
    body = JSON.parse(raw);
  } catch { return response(400, { error: 'بدنه درخواست JSON معتبر نیست.' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return response(400, { error: 'ساختار درخواست معتبر نیست.' });
  const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const credits = body.credits;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const operationKey = typeof body.operationKey === 'string' ? body.operationKey.trim() : '';
  if (!uuid.test(targetUserId)) return response(400, { error: 'شناسه کاربر مقصد معتبر نیست.' });
  if (!Number.isSafeInteger(credits) || credits < 1 || credits > 1000000) return response(400, { error: 'مقدار اعتبار باید عدد صحیح بین ۱ تا ۱۰۰۰۰۰۰ باشد.' });
  if (reason.length < 3 || reason.length > 200) return response(400, { error: 'دلیل شارژ باید بین ۳ تا ۲۰۰ کاراکتر باشد.' });
  if (!uuid.test(operationKey)) return response(400, { error: 'شناسه عملیات معتبر نیست.' });

  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  try {
    const inserted = await callServiceRpc(config, 'studio_admin_grant_credits', {
      p_admin_user_id: auth.user.id,
      p_target_user_id: targetUserId,
      p_credits: credits,
      p_reason: reason,
      p_operation_key: operationKey
    });
    return response(200, { ok: true, inserted: inserted === true, message: inserted === true ? 'اعتبار با موفقیت ثبت شد.' : 'این عملیات قبلاً ثبت شده و تکرار نشد.' });
  } catch (error) {
    const code = String(error?.code || error?.message || '');
    if (/ADMIN_REQUIRED/i.test(code)) return response(403, { error: 'دسترسی مدیر برای این عملیات لازم است.' });
    if (/INVALID_CREDIT_AMOUNT/i.test(code)) return response(400, { error: 'مقدار اعتبار نامعتبر است.' });
    if (/INVALID_REASON/i.test(code)) return response(400, { error: 'دلیل شارژ نامعتبر است.' });
    if (/INVALID_OPERATION_KEY/i.test(code)) return response(400, { error: 'شناسه عملیات نامعتبر است.' });
    return response(503, { error: 'ثبت اعتبار انجام نشد؛ وضعیت حساب تغییر داده نشد.' });
  }
};
