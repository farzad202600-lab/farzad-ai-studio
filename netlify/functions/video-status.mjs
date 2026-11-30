import { callServiceRpc, getSupabaseConfig, verifySupabaseUser } from './_supabase.mjs';

const MODELS = { video_generation: 'minimax/h3-max/text-to-video', image_to_video_generation: 'minimax/h3-max/image-to-video' };
const OUTPUT_BUCKET = 'studio-generated-videos';
const INPUT_BUCKET = 'studio-video-inputs';
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' ,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'};
const json = (status, payload) => new Response(JSON.stringify(payload), { status, headers: HEADERS });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function storageHeaders(config, extra = {}) {
  return { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, ...extra };
}

async function cleanupImageToVideoInput(config, userId, operationKey) {
  const paths = ['png', 'jpg', 'webp'].map(ext => `${userId}/${operationKey}.${ext}`);
  try {
    await fetch(`${config.url}/storage/v1/object/${INPUT_BUCKET}`, {
      method: 'DELETE', headers: storageHeaders(config, { 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify({ prefixes: paths })
    });
  } catch { /* best effort; never change generation accounting */ }
}

function trustedFalUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const trustedHost = host === 'storage.googleapis.com' || host === 'fal.media' || host.endsWith('.fal.media');
    return url.protocol === 'https:' && trustedHost && !url.username && !url.password ? url : null;
  } catch { return null; }
}

async function storeFalVideo(config, userId, operationKey, sourceUrl) {
  const safeUrl = trustedFalUrl(sourceUrl);
  if (!safeUrl) throw new Error('FAL_RESULT_HOST_NOT_ALLOWED');
  const downloaded = await fetch(safeUrl, { method: 'GET', redirect: 'manual', headers: { Accept: 'video/mp4,application/octet-stream' } });
  if (downloaded.status >= 300 && downloaded.status < 400) throw new Error('FAL_RESULT_REDIRECT_NOT_ALLOWED');
  if (!downloaded.ok) throw new Error(`FAL_VIDEO_DOWNLOAD_HTTP_${downloaded.status}`);
  const contentType = (downloaded.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['video/mp4', 'application/octet-stream'].includes(contentType)) throw new Error('FAL_RESULT_NOT_MP4');
  const declaredLength = Number(downloaded.headers.get('content-length') || 0);
  if (declaredLength > MAX_VIDEO_BYTES) throw new Error('FAL_RESULT_TOO_LARGE');
  const bytes = new Uint8Array(await downloaded.arrayBuffer());
  if (!bytes.length || bytes.byteLength > MAX_VIDEO_BYTES) throw new Error('FAL_RESULT_SIZE_INVALID');
  const objectPath = `${userId}/${operationKey}.mp4`;
  const uploaded = await fetch(`${config.url}/storage/v1/object/${OUTPUT_BUCKET}/${objectPath}`, {
    method: 'POST', redirect: 'manual',
    headers: storageHeaders(config, { 'Content-Type': 'video/mp4', 'x-upsert': 'true', Accept: 'application/json' }),
    body: bytes
  });
  if (!uploaded.ok) throw new Error(`SUPABASE_VIDEO_UPLOAD_HTTP_${uploaded.status}`);
  return objectPath;
}

async function signedVideoUrl(config, objectPath) {
  const signed = await fetch(`${config.url}/storage/v1/object/sign/${OUTPUT_BUCKET}/${objectPath}`, {
    method: 'POST', headers: storageHeaders(config, { 'Content-Type': 'application/json', Accept: 'application/json' }),
    body: JSON.stringify({ expiresIn: 3600 })
  });
  const data = await signed.json().catch(() => ({}));
  if (!signed.ok || typeof data.signedURL !== 'string') throw new Error('VIDEO_SIGNED_URL_FAILED');
  const value = data.signedURL.startsWith('http') ? data.signedURL : `${config.url}/storage/v1${data.signedURL.startsWith('/') ? '' : '/'}${data.signedURL}`;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== new URL(config.url).origin) throw new Error('VIDEO_SIGNED_URL_INVALID');
  return value;
}

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'فقط درخواست POST مجاز است.' });
  if (!process.env.FAL_KEY) return json(503, { error: 'اتصال موتور ویدئو در سرور پیکربندی نشده است.' });
  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'درخواست JSON معتبر نیست.' }); }
  const operationKey = typeof body?.operationKey === 'string' ? body.operationKey : '';
  if (!uuidPattern.test(operationKey)) return json(400, { error: 'شناسه عملیات معتبر نیست.' });
  const config = getSupabaseConfig();
  if (!config) return json(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return json(auth.status, { error: auth.error });

  let operation;
  try { operation = await callServiceRpc(config, 'studio_get_user_operation', { p_user_id: auth.user.id, p_operation_key: operationKey }); }
  catch { return json(503, { error: 'وضعیت عملیات از پایگاه داده دریافت نشد.' }); }
  if (!operation) return json(404, { error: 'عملیات متعلق به این حساب پیدا نشد.' });
  const MODEL = MODELS[operation.operation_type];
  if (!MODEL || operation.provider !== 'fal') return json(404, { error: 'عملیات ویدئویی معتبر پیدا نشد.' });

  if (operation.status === 'completed' && operation.result_path) {
    try {
      const videoUrl = /^https:\/\//i.test(operation.result_path)
        ? operation.result_path // Backward compatibility for completed jobs created before permanent storage.
        : await signedVideoUrl(config, operation.result_path);
      if (operation.operation_type === 'image_to_video_generation') await cleanupImageToVideoInput(config, auth.user.id, operationKey);
      return json(200, { status: 'completed', videoUrl, expiresIn: 3600, stored: !/^https:\/\//i.test(operation.result_path) });
    } catch { return json(503, { status: 'completed', error: 'ویدئو ذخیره شده اما ساخت لینک امن دانلود موقتاً ناموفق بود؛ دوباره وضعیت را بررسی کنید.' }); }
  }
  if (['failed', 'refunded', 'review_required'].includes(operation.status)) {
    if (operation.operation_type === 'image_to_video_generation' && operation.status !== 'review_required') await cleanupImageToVideoInput(config, auth.user.id, operationKey);
    return json(200, { status: operation.status, reviewRequired: operation.status === 'review_required', error: operation.status === 'review_required' ? 'این عملیات نیازمند بررسی مدیر است.' : 'تولید ویدئو انجام نشد و وضعیت اعتبار ثبت شده است.' });
  }
  const requestId = operation.provider_job_id;
  if (!requestId || !/^[0-9a-f-]{36}$/i.test(requestId)) return json(200, { status: 'processing', message: 'در انتظار ثبت شناسه صف؛ در صورت طولانی شدن، مدیر بررسی می‌کند.' });

  let statusResponse;
  try { statusResponse = await fetch(`https://queue.fal.run/${MODEL}/requests/${requestId}/status`, { headers: { Authorization: `Key ${process.env.FAL_KEY}`, Accept: 'application/json' } }); }
  catch { return json(200, { status: 'processing', message: 'ارتباط با صف موقتاً برقرار نشد؛ دوباره بررسی می‌شود.' }); }
  if (!statusResponse.ok) return json(200, { status: 'processing', message: 'وضعیت صف هنوز در دسترس نیست؛ بعداً دوباره بررسی می‌شود.' });
  const queueStatus = await statusResponse.json().catch(() => ({}));
  if (queueStatus.status !== 'COMPLETED') return json(200, { status: 'processing', queueStatus: queueStatus.status || 'IN_PROGRESS' });

  if (queueStatus.error || queueStatus.error_type) {
    let refunded = false;
    try {
      await callServiceRpc(config, 'studio_mark_operation', { p_user_id: auth.user.id, p_operation_key: operationKey, p_status: 'failed', p_provider_job_id: requestId, p_result_path: null, p_error_code: String(queueStatus.error_type || 'FAL_JOB_FAILED').slice(0, 120) });
      refunded = await callServiceRpc(config, 'studio_refund_failed_operation', { p_user_id: auth.user.id, p_operation_key: operationKey });
    } catch {}
    if (operation.operation_type === 'image_to_video_generation') await cleanupImageToVideoInput(config, auth.user.id, operationKey);
    return json(200, { status: refunded ? 'refunded' : 'review_required', reviewRequired: !refunded, error: refunded ? 'تولید ناموفق بود؛ اعتبار رزروشده بازگردانده شد.' : 'تولید ناموفق گزارش شد، اما بازپرداخت نیازمند بررسی مدیر است.' });
  }

  let resultResponse;
  try { resultResponse = await fetch(`https://queue.fal.run/${MODEL}/requests/${requestId}`, { headers: { Authorization: `Key ${process.env.FAL_KEY}`, Accept: 'application/json' } }); }
  catch { return json(200, { status: 'processing', message: 'دریافت نتیجه موقتاً ناموفق بود؛ دوباره بررسی می‌شود.' }); }
  if (!resultResponse.ok) return json(200, { status: 'processing', message: 'نتیجه هنوز قابل دریافت نیست؛ دوباره بررسی می‌شود.' });
  const result = await resultResponse.json().catch(() => ({}));
  const videoUrl = typeof result?.video?.url === 'string' ? result.video.url : '';
  if (!trustedFalUrl(videoUrl)) {
    try { await callServiceRpc(config, 'studio_mark_operation', { p_user_id: auth.user.id, p_operation_key: operationKey, p_status: 'review_required', p_provider_job_id: requestId, p_result_path: null, p_error_code: 'FAL_RESULT_URL_INVALID' }); } catch {}
    return json(200, { status: 'review_required', reviewRequired: true, error: 'موتور نتیجه‌ای با نشانی معتبر برنگرداند؛ عملیات برای بررسی مدیر نگه داشته شد.' });
  }

  let objectPath;
  try { objectPath = await storeFalVideo(config, auth.user.id, operationKey, videoUrl); }
  catch (error) {
    const message = String(error?.message || 'VIDEO_ARCHIVE_FAILED');
    if (/NOT_ALLOWED|NOT_MP4|TOO_LARGE|SIZE_INVALID|REDIRECT_NOT_ALLOWED/.test(message)) {
      try { await callServiceRpc(config, 'studio_mark_operation', { p_user_id: auth.user.id, p_operation_key: operationKey, p_status: 'review_required', p_provider_job_id: requestId, p_result_path: null, p_error_code: message.slice(0, 120) }); } catch {}
      return json(200, { status: 'review_required', reviewRequired: true, error: 'خروجی موتور با شرایط امنیتی ذخیره‌سازی سازگار نبود؛ عملیات برای بررسی مدیر نگه داشته شد.' });
    }
    return json(200, { status: 'processing', message: 'ویدئو تولید شده؛ انتقال آن به فضای دائمی موقتاً ناموفق بود و دوباره تلاش می‌شود.' });
  }

  try {
    const marked = await callServiceRpc(config, 'studio_mark_operation', { p_user_id: auth.user.id, p_operation_key: operationKey, p_status: 'completed', p_provider_job_id: requestId, p_result_path: objectPath, p_error_code: null });
    if (marked !== true) throw new Error('OPERATION_COMPLETION_NOT_RECORDED');
  } catch { return json(200, { status: 'processing', message: 'ویدئو در فضای دائمی ذخیره شد؛ ثبت نهایی عملیات دوباره انجام خواهد شد.' }); }

  if (operation.operation_type === 'image_to_video_generation') await cleanupImageToVideoInput(config, auth.user.id, operationKey);
  try { return json(200, { status: 'completed', videoUrl: await signedVideoUrl(config, objectPath), expiresIn: 3600, stored: true }); }
  catch { return json(503, { status: 'completed', error: 'ویدئو ذخیره شد اما لینک دانلود موقتاً ساخته نشد؛ دوباره وضعیت را بررسی کنید.' }); }
};
