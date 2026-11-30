import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default async (request) => {
  if (request.method !== 'POST') return response(405, { error: 'فقط درخواست POST مجاز است.' });
  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  let body;
  try { body = await request.json(); } catch { return response(400, { error: 'بدنه درخواست معتبر نیست.' }); }
  const operationId = typeof body?.operationId === 'string' ? body.operationId.trim() : '';
  const resolution = body?.resolution;
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!UUID.test(operationId) || !['confirm_completed', 'refund_verified_failure'].includes(resolution) || reason.length < 3 || reason.length > 500) {
    return response(400, { error: 'شناسه عملیات، نوع تعیین تکلیف یا دلیل معتبر نیست.' });
  }
  try {
    const result = await callServiceRpc(config, 'studio_admin_resolve_operation', {
      p_admin_user_id: auth.user.id, p_operation_id: operationId,
      p_resolution: resolution, p_reason: reason
    });
    if (!result || typeof result !== 'object') return response(502, { error: 'پاسخ تعیین تکلیف معتبر نیست.' });
    return response(200, { result, message: resolution === 'confirm_completed' ? 'عملیات تکمیل‌شده ثبت شد.' : 'بازپرداخت اعتبار ثبت شد.' });
  } catch (error) {
    const code = String(error?.code || error?.message || '');
    if (/ADMIN_REQUIRED/i.test(code)) return response(403, { error: 'دسترسی مدیر لازم است.' });
    if (/OPERATION_ALREADY_RESOLVED/i.test(code)) return response(409, { error: 'این عملیات قبلاً تعیین تکلیف شده است.' });
    if (/OPERATION_NOT_FOUND/i.test(code)) return response(404, { error: 'عملیات پیدا نشد.' });
    if (/INVALID_REASON|INVALID_RESOLUTION|OPERATION_REQUIRED/i.test(code)) return response(400, { error: 'اطلاعات تعیین تکلیف معتبر نیست.' });
    return response(503, { error: 'تعیین تکلیف عملیات انجام نشد.' });
  }
};
