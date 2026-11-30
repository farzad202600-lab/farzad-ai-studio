import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';
import { readJsonBodyLimited } from './_request-body.mjs';

const allowedRatios = new Map([
  ['9:16', '1024x1536'], ['16:9', '1536x1024'], ['1:1', '1024x1024'],
  ['4:5', '1024x1280'], ['A4', '1024x1440']
]);
const allowedModels = new Set([
  'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
  'gpt-image-2', 'gpt-image-1.5', 'gpt-image-1-mini'
]);
const allowedStyles = new Set([
  'سینمایی و واقع‌گرایانه', 'تبلیغاتی و تجاری', 'مینیمال و مدرن', 'سه‌بعدی', 'هنری و فانتزی', 'مستند و طبیعی'
]);

const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'};
function json(status, payload) { return new Response(JSON.stringify(payload), { status, headers }); }
function getImageCreditCost() {
  const value = Number(process.env.STUDIO_IMAGE_CREDIT_COST);
  return Number.isSafeInteger(value) && value > 0 && value <= 100000 ? value : null;
}
function isDuplicateOperationError(error) {
  const value = `${error?.code || ''} ${error?.message || ''}`;
  return value.includes('23505') || /duplicate key|unique constraint/i.test(value);
}
async function markFailedAndRefund(config, userId, operationKey, errorCode) {
  try {
    await callServiceRpc(config, 'studio_mark_operation', {
      p_user_id: userId, p_operation_key: operationKey, p_status: 'failed',
      p_provider_job_id: null, p_result_path: null, p_error_code: String(errorCode || 'PROVIDER_ERROR').slice(0, 120)
    });
  } catch { /* best effort; do not expose provider or database details */ }
  try {
    await callServiceRpc(config, 'studio_refund_failed_operation', { p_user_id: userId, p_operation_key: operationKey });
  } catch { /* manual reconciliation may be required if the database is unavailable */ }
}


async function markNeedsReview(config, userId, operationKey, errorCode) {
  try {
    await callServiceRpc(config, 'studio_mark_operation', {
      p_user_id: userId, p_operation_key: operationKey, p_status: 'review_required',
      p_provider_job_id: null, p_result_path: null, p_error_code: String(errorCode || 'OUTCOME_UNKNOWN').slice(0, 120)
    });
  } catch { /* keep the reservation visible for manual reconciliation */ }
}

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'فقط درخواست POST مجاز است.' });
  if (process.env.STUDIO_GENERATION_ENABLED !== 'true') {
    return json(503, { error: 'تولید عمومی فعلاً غیرفعال است. ابتدا احراز هویت و محدودیت مصرف را فعال کنید.' });
  }


  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) return json(415, { error: 'نوع درخواست باید JSON باشد.' });
  const parsedBody = await readJsonBodyLimited(request, 30000);
  if (!parsedBody.ok) return json(parsedBody.status, { error: parsedBody.status === 413 ? 'درخواست بیش از اندازه بزرگ است.' : 'بدنه درخواست JSON معتبر نیست.' });
  const body = parsedBody.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'ساختار درخواست معتبر نیست.' });

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const ratio = typeof body.ratio === 'string' ? body.ratio : '9:16';
  const style = typeof body.style === 'string' ? body.style : '';
  const operationKey = typeof body.operationKey === 'string' ? body.operationKey : '';
  if (!prompt) return json(400, { error: 'توضیح تصویر الزامی است.' });
  if (prompt.length > 20000) return json(400, { error: 'متن توضیح تصویر بیش از حد طولانی است.' });
  if (!allowedRatios.has(ratio)) return json(400, { error: 'نسبت تصویر انتخاب‌شده پشتیبانی نمی‌شود.' });
  if (!allowedStyles.has(style)) return json(400, { error: 'سبک تصویر انتخاب‌شده معتبر نیست.' });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationKey)) {
    return json(400, { error: 'شناسه درخواست معتبر نیست؛ درخواست جدید ایجاد کنید.' });
  }

  if (!process.env.OPENAI_API_KEY) return json(503, { error: 'کلید OPENAI_API_KEY در متغیرهای محرمانه Netlify تنظیم نشده است.' });
  const config = getSupabaseConfig();
  if (!config) return json(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست؛ تولید تا تکمیل تنظیمات غیرفعال می‌ماند.' });
  const creditCost = getImageCreditCost();
  if (!creditCost) return json(503, { error: 'STUDIO_IMAGE_CREDIT_COST باید یک عدد صحیح مثبت در تنظیمات سرور باشد.' });


  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return json(auth.status, { error: auth.error });
  const userId = auth.user.id;
  try {
    const accountActive = await callServiceRpc(config, 'studio_check_user_active', { p_user_id: userId });
    if (accountActive !== true) return json(403, { error: 'حساب کاربری شما غیرفعال است؛ برای پیگیری با مدیریت تماس بگیرید.' });
  } catch {
    return json(503, { error: 'بررسی وضعیت حساب انجام نشد؛ تولید برای حفظ امنیت آغاز نشده است.' });
  }
  const maxRequestsRaw = Number(process.env.STUDIO_IMAGE_RATE_LIMIT_MAX || 5);
  const windowSecondsRaw = Number(process.env.STUDIO_IMAGE_RATE_LIMIT_WINDOW_SECONDS || 900);
  const maxRequests = Number.isSafeInteger(maxRequestsRaw) && maxRequestsRaw >= 1 && maxRequestsRaw <= 100 ? maxRequestsRaw : 5;
  const windowSeconds = Number.isSafeInteger(windowSecondsRaw) && windowSecondsRaw >= 10 && windowSecondsRaw <= 86400 ? windowSecondsRaw : 900;
  try {
    const rateAllowed = await callServiceRpc(config, 'studio_check_generation_rate_limit', {
      p_user_id: userId, p_max_requests: maxRequests, p_window_seconds: windowSeconds
    });
    if (rateAllowed !== true) return json(429, { error: 'تعداد درخواست‌های تولید شما در بازه زمانی اخیر بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.' });
  } catch {
    return json(503, { error: 'بررسی محدودیت درخواست انجام نشد؛ تولید برای حفظ امنیت آغاز نشده است.' });
  }
  const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare';
  if (!allowedModels.has(model)) return json(500, { error: 'مدل تصویر در تنظیمات سرور مجاز نیست؛ مقدار OPENAI_IMAGE_MODEL را بررسی کنید.' });

  try {
    await callServiceRpc(config, 'studio_reserve_credits', {
      p_user_id: userId, p_operation_key: operationKey, p_operation_type: 'image_generation',
      p_credits: creditCost, p_provider: 'openai'
    });
  } catch (error) {
    if (isDuplicateOperationError(error)) return json(409, { error: 'این درخواست قبلاً ثبت شده است. برای تولید جدید، درخواست تازه ایجاد کنید.' });
    if (/INSUFFICIENT_CREDITS/i.test(`${error?.code} ${error?.message}`)) return json(402, { error: 'اعتبار حساب برای این تولید کافی نیست.' });
    return json(503, { error: 'رزرو اعتبار انجام نشد؛ تولید شروع نشده است.' });
  }


  const fullPrompt = `${prompt}\n\nVisual style: ${style}. Create a polished, coherent image with careful composition and rich detail.`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 50000);
  try {
    const upstream = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model, prompt: fullPrompt, size: allowedRatios.get(ratio), quality: 'medium', output_format: 'png', n: 1 }),
      signal: controller.signal
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      if (upstream.status >= 500) {
        await markNeedsReview(config, userId, operationKey, `UPSTREAM_HTTP_${upstream.status}`);
        return json(502, { error: 'وضعیت پاسخ موتور تصویر نامشخص است؛ اعتبار رزروشده تا بررسی مدیر محفوظ می‌ماند.', operationKey, reviewRequired: true });
      }
      await markFailedAndRefund(config, userId, operationKey, `UPSTREAM_HTTP_${upstream.status}`);
      return json(upstream.status === 429 ? 429 : 502, { error: 'سرویس تولید تصویر درخواست را نپذیرفت؛ اعتبار رزروشده پس از ثبت شکست بازگردانده می‌شود.' });
    }
    const image = result?.data?.[0]?.b64_json;
    if (typeof image !== 'string' || image.length < 100) {
      await markFailedAndRefund(config, userId, operationKey, 'INVALID_IMAGE_RESPONSE');
      return json(502, { error: 'موتور تصویر خروجی معتبر برنگرداند؛ اعتبار رزروشده در صورت ثبت شکست بازگردانده می‌شود.' });
    }
    try {
      await callServiceRpc(config, 'studio_mark_operation', {
        p_user_id: userId, p_operation_key: operationKey, p_status: 'completed',
        p_provider_job_id: null, p_result_path: null, p_error_code: null
      });
    } catch {
      // Generation succeeded but recording completion failed; keep result and avoid a false refund.
      return json(502, { error: 'تصویر تولید شد، اما ثبت وضعیت عملیات در حساب انجام نشد. برای پیگیری، شناسه درخواست را نگه دارید.', operationKey });
    }
    return json(200, { image, model, creditsUsed: creditCost, operationKey });
  } catch (error) {
    const code = error?.name === 'AbortError' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_CONNECTION_ERROR';
    await markNeedsReview(config, userId, operationKey, code);
    return json(502, { error: 'نتیجه درخواست از موتور تصویر قطعی نیست؛ اعتبار رزروشده تا بررسی وضعیت عملیات محفوظ می‌ماند.', operationKey, reviewRequired: true });
  } finally { clearTimeout(timeout); }
};
