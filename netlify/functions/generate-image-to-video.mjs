import { callServiceRpc, getSupabaseConfig, verifySupabaseUser } from './_supabase.mjs';
import { readJsonBodyLimited } from './_request-body.mjs';

const MODEL = 'minimax/h3-max/image-to-video';
const BUCKET = 'studio-video-inputs';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' ,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'};
const json = (status, payload) => new Response(JSON.stringify(payload), { status, headers: HEADERS });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function integerEnv(name) { const value = Number(process.env[name]); return Number.isSafeInteger(value) && value > 0 && value <= 100000 ? value : null; }
function duplicateError(error) { return /23505|duplicate key|unique constraint/i.test(`${error?.code || ''} ${error?.message || ''}`); }
async function mark(config, userId, operationKey, status, errorCode = null, providerJobId = null, resultPath = null) {
  return callServiceRpc(config, 'studio_mark_operation', { p_user_id: userId, p_operation_key: operationKey, p_status: status, p_provider_job_id: providerJobId, p_result_path: resultPath, p_error_code: errorCode ? String(errorCode).slice(0, 120) : null });
}
async function failAndRefund(config, userId, operationKey, code) {
  try { await mark(config, userId, operationKey, 'failed', code); await callServiceRpc(config, 'studio_refund_failed_operation', { p_user_id: userId, p_operation_key: operationKey }); return true; } catch { return false; }
}

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'فقط درخواست POST مجاز است.' });
  if (process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED !== 'true') return json(503, { error: 'تبدیل عکس به ویدئو هنوز در محیط سرور فعال نشده است.' });
  if (!process.env.FAL_KEY) return json(503, { error: 'کلید محرمانه FAL_KEY در Netlify تنظیم نشده است.' });
  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) return json(415, { error: 'نوع درخواست باید JSON باشد.' });
  const parsedBody = await readJsonBodyLimited(request, 30000);
  if (!parsedBody.ok) return json(parsedBody.status, { error: parsedBody.status === 413 ? 'درخواست بیش از اندازه بزرگ است.' : 'بدنه درخواست JSON معتبر نیست.' });
  const body = parsedBody.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'ساختار درخواست معتبر نیست.' });
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const duration = Number(body?.duration);
  const resolution = typeof body?.resolution === 'string' ? body.resolution : '768P';
  const operationKey = typeof body?.operationKey === 'string' ? body.operationKey : '';
  const objectPath = typeof body?.objectPath === 'string' ? body.objectPath : '';
  if (!prompt || prompt.length > 20000) return json(400, { error: 'توضیح حرکت الزامی است و باید کمتر از ۲۰۰۰۰ نویسه باشد.' });
  if (!Number.isFinite(duration) || duration < 2 || duration > 15) return json(400, { error: 'مدت تبدیل باید بین ۲ تا ۱۵ ثانیه باشد.' });
  if (!['480P', '768P', '1080P'].includes(resolution)) return json(400, { error: 'وضوح تصویر انتخاب‌شده معتبر نیست.' });
  if (!uuidPattern.test(operationKey)) return json(400, { error: 'شناسه عملیات معتبر نیست.' });
  const config = getSupabaseConfig(); if (!config) return json(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config); if (!auth.ok) return json(auth.status, { error: auth.error });
  const userId = auth.user.id;
  if (!objectPath.startsWith(`${userId}/${operationKey}.`) || !new RegExp(`^${userId}/[0-9a-f-]{36}\\.(png|jpg|webp)$`, 'i').test(objectPath) || !objectPath.includes(operationKey)) return json(400, { error: 'مسیر تصویر مرجع با این حساب و عملیات تطبیق ندارد.' });
  try { if (await callServiceRpc(config, 'studio_check_user_active', { p_user_id: userId }) !== true) return json(403, { error: 'حساب کاربری شما غیرفعال است.' }); }
  catch { return json(503, { error: 'بررسی وضعیت حساب انجام نشد؛ تولید آغاز نشد.' }); }
  const maxRequestsRaw = Number(process.env.STUDIO_VIDEO_RATE_LIMIT_MAX || 2), windowRaw = Number(process.env.STUDIO_VIDEO_RATE_LIMIT_WINDOW_SECONDS || 3600);
  const maxRequests = Number.isSafeInteger(maxRequestsRaw) && maxRequestsRaw >= 1 && maxRequestsRaw <= 20 ? maxRequestsRaw : 2;
  const windowSeconds = Number.isSafeInteger(windowRaw) && windowRaw >= 60 && windowRaw <= 86400 ? windowRaw : 3600;
  try { if (await callServiceRpc(config, 'studio_check_generation_rate_limit', { p_user_id: userId, p_max_requests: maxRequests, p_window_seconds: windowSeconds }) !== true) return json(429, { error: 'سقف تعداد درخواست ویدئو در بازه اخیر تکمیل شده است.' }); }
  catch { return json(503, { error: 'بررسی محدودیت مصرف انجام نشد؛ تولید آغاز نشد.' }); }
  const creditCost = integerEnv('STUDIO_IMAGE_TO_VIDEO_CREDIT_COST') || integerEnv('STUDIO_VIDEO_CREDIT_COST');
  if (!creditCost) return json(503, { error: 'هزینه اعتبار تبدیل عکس به ویدئو در Netlify تنظیم نشده است.' });
  try { await callServiceRpc(config, 'studio_reserve_credits', { p_user_id: userId, p_operation_key: operationKey, p_operation_type: 'image_to_video_generation', p_credits: creditCost, p_provider: 'fal' }); }
  catch (error) {
    if (duplicateError(error)) return json(409, { error: 'این درخواست قبلاً ثبت شده است؛ برای تولید تازه درخواست جدید بسازید.' });
    if (/INSUFFICIENT_CREDITS/i.test(`${error?.code || ''} ${error?.message || ''}`)) return json(402, { error: 'اعتبار حساب برای تبدیل عکس به ویدئو کافی نیست.' });
    return json(503, { error: 'رزرو اعتبار انجام نشد؛ هیچ کاری به موتور ویدئو ارسال نشد.' });
  }
  // Create a short-lived signed read URL only after the account and credit checks.
  let imageUrl;
  try {
    const signed = await fetch(`${config.url}/storage/v1/object/sign/${BUCKET}/${objectPath}`, { method: 'POST', headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) });
    const data = await signed.json().catch(() => ({}));
    if (!signed.ok || typeof data.signedURL !== 'string') throw new Error('SIGNED_IMAGE_URL_FAILED');
    imageUrl = data.signedURL.startsWith('http') ? data.signedURL : `${config.url}/storage/v1${data.signedURL.startsWith('/') ? '' : '/'}${data.signedURL}`;
    const parsed = new URL(imageUrl); if (parsed.protocol !== 'https:' || parsed.origin !== new URL(config.url).origin) throw new Error('SIGNED_IMAGE_URL_INVALID');
  } catch { await failAndRefund(config, userId, operationKey, 'SUPABASE_SIGNED_IMAGE_URL_FAILED'); return json(503, { error: 'دریافت پیوند امن تصویر ناموفق بود؛ اعتبار رزروشده بازگردانده شد یا برای بررسی مدیر نگه داشته شد.' }); }
  let upstream;
  const submitController = new AbortController();
  const configuredTimeout = Number(process.env.STUDIO_FAL_SUBMIT_TIMEOUT_MS || 45000);
  const submitTimeoutMs = Number.isSafeInteger(configuredTimeout) && configuredTimeout >= 50 && configuredTimeout <= 45000 ? configuredTimeout : 45000;
  const submitTimeout = setTimeout(() => submitController.abort(), submitTimeoutMs);
  try {
    upstream = await fetch(`https://queue.fal.run/${MODEL}`, { method: 'POST', headers: { Authorization: `Key ${process.env.FAL_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json', 'X-Fal-No-Retry': '1' }, body: JSON.stringify({ image_url: imageUrl, prompt: `${prompt}\n\nVisual direction: preserve the main subject and overall composition of the reference image; cinematic, coherent natural motion, realistic lighting.`, prompt_expansion_mode: 'balanced', duration, resolution, enable_safety_checker: true, sync_mode: false }), signal: submitController.signal });
  } catch { try { await mark(config, userId, operationKey, 'review_required', submitController.signal.aborted ? 'FAL_I2V_SUBMIT_TIMEOUT_UNKNOWN' : 'FAL_I2V_SUBMIT_NETWORK_UNKNOWN'); } catch {} return json(502, { error: 'وضعیت ارسال به موتور ویدئو نامشخص است؛ اعتبار رزروشده برای بررسی محفوظ ماند.', operationKey, reviewRequired: true }); }
  finally { clearTimeout(submitTimeout); }
  const queued = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    if (upstream.status >= 500 || upstream.status === 429) { try { await mark(config, userId, operationKey, 'review_required', `FAL_I2V_SUBMIT_HTTP_${upstream.status}`); } catch {} return json(502, { error: 'موتور پاسخ قطعی نداد؛ اعتبار رزروشده برای بررسی محفوظ ماند.', operationKey, reviewRequired: true }); }
    const refunded = await failAndRefund(config, userId, operationKey, `FAL_I2V_REJECTED_${upstream.status}`);
    return json(502, { error: refunded ? 'موتور درخواست را نپذیرفت؛ اعتبار بازگردانده شد.' : 'موتور درخواست را نپذیرفت، اما بازپرداخت نیازمند بررسی مدیر است.', operationKey, reviewRequired: !refunded });
  }
  const requestId = typeof queued.request_id === 'string' && /^[0-9a-f-]{36}$/i.test(queued.request_id) ? queued.request_id : '';
  if (!requestId) { try { await mark(config, userId, operationKey, 'review_required', 'FAL_I2V_INVALID_QUEUE_RECEIPT'); } catch {} return json(502, { error: 'رسید صف موتور معتبر نیست؛ اعتبار برای بررسی محفوظ ماند.', operationKey, reviewRequired: true }); }
  try { const attached = await callServiceRpc(config, 'studio_attach_provider_job', { p_user_id: userId, p_operation_key: operationKey, p_provider: 'fal', p_provider_job_id: requestId }); if (attached !== true) throw new Error('JOB_HANDLE_NOT_ATTACHED'); }
  catch { try { await mark(config, userId, operationKey, 'review_required', 'FAL_I2V_JOB_HANDLE_PERSIST_FAILED', requestId); } catch {} return json(502, { error: 'درخواست ارسال شد اما ثبت شناسه پیگیری کامل نشد؛ عملیات نیازمند بررسی است.', operationKey, reviewRequired: true }); }
  return json(202, { status: 'processing', operationKey, requestId, creditsReserved: creditCost, message: 'درخواست تبدیل عکس به ویدئو در صف ثبت شد.' });
};
