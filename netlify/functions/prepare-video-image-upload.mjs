import { getSupabaseConfig, verifySupabaseUser } from './_supabase.mjs';

const BUCKET = 'studio-video-inputs';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' ,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'};
const json = (status, payload) => new Response(JSON.stringify(payload), { status, headers: HEADERS });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'فقط درخواست POST مجاز است.' });
  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) return json(415, { error: 'نوع درخواست باید JSON باشد.' });
  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'درخواست JSON معتبر نیست.' }); }
  const operationKey = typeof body?.operationKey === 'string' ? body.operationKey : '';
  const fileName = typeof body?.fileName === 'string' ? body.fileName : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.toLowerCase() : '';
  const fileSize = Number(body?.fileSize);
  if (!uuidPattern.test(operationKey)) return json(400, { error: 'شناسه عملیات معتبر نیست.' });
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) return json(400, { error: 'فقط تصویر PNG، JPG یا WEBP مجاز است.' });
  if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > 15 * 1024 * 1024) return json(400, { error: 'حجم تصویر باید حداکثر ۱۵ مگابایت باشد.' });
  if (!fileName || fileName.length > 180 || /[\\/\0]/.test(fileName)) return json(400, { error: 'نام فایل معتبر نیست.' });
  const config = getSupabaseConfig();
  if (!config) return json(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return json(auth.status, { error: auth.error });
  const userId = auth.user.id;
  try {
    const active = await fetch(`${config.url}/rest/v1/rpc/studio_check_user_active`, {
      method: 'POST', headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ p_user_id: userId })
    });
    if (!active.ok || await active.json().catch(() => false) !== true) return json(active.ok ? 403 : 503, { error: 'حساب کاربری فعال نیست یا امکان بررسی آن وجود ندارد.' });
  } catch { return json(503, { error: 'بررسی وضعیت حساب انجام نشد.' }); }
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  const objectPath = `${userId}/${operationKey}.${ext}`;
  try {
    const signed = await fetch(`${config.url}/storage/v1/object/upload/sign/${BUCKET}/${objectPath}`, {
      method: 'POST', headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({})
    });
    const data = await signed.json().catch(() => ({}));
    if (!signed.ok || typeof data.token !== 'string' || typeof data.url !== 'string') return json(503, { error: 'ساخت پیوند امن بارگذاری تصویر انجام نشد؛ تنظیم مخزن ذخیره‌سازی را بررسی کنید.' });
    const uploadUrl = data.url.startsWith('http') ? data.url : `${config.url}/storage/v1${data.url.startsWith('/') ? '' : '/'}${data.url}`;
    return json(200, { uploadUrl, token: data.token, bucket: BUCKET, objectPath, mimeType, fileSize });
  } catch { return json(503, { error: 'ارتباط با فضای ذخیره‌سازی برقرار نشد.' }); }
};
