import { callServiceRpc, getSupabaseConfig, response, verifySupabaseUser } from './_supabase.mjs';

const BUCKET = 'studio-generated-videos';
const MAX_LIMIT = 50;
const MAX_OFFSET = 100000;

function storageHeaders(config) {
  return { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };
}

async function createSignedUrl(config, objectPath) {
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const upstream = await fetch(`${config.url}/storage/v1/object/sign/${BUCKET}/${encodedPath}`, {
    method: 'POST', headers: storageHeaders(config), body: JSON.stringify({ expiresIn: 3600 })
  });
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok || typeof data.signedURL !== 'string') throw new Error('SIGNED_URL_FAILED');
  const value = data.signedURL.startsWith('http') ? data.signedURL : `${config.url}/storage/v1${data.signedURL.startsWith('/') ? '' : '/'}${data.signedURL}`;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== new URL(config.url).origin) throw new Error('SIGNED_URL_INVALID');
  return value;
}

export default async (request) => {
  if (request.method !== 'GET') return response(405, { error: 'فقط درخواست GET مجاز است.' });
  const config = getSupabaseConfig();
  if (!config) return response(503, { error: 'تنظیمات محرمانه Supabase در Netlify کامل نیست؛ SUPABASE_URL، SUPABASE_ANON_KEY و SUPABASE_SERVICE_ROLE_KEY باید در محیط سرور تنظیم شوند.' });
  const auth = await verifySupabaseUser(request, config);
  if (!auth.ok) return response(auth.status, { error: auth.error });
  const url = new URL(request.url);
  const rawLimit = url.searchParams.get('limit') ?? '20';
  const rawOffset = url.searchParams.get('offset') ?? '0';
  if (!/^[0-9]{1,3}$/.test(rawLimit) || !/^[0-9]{1,6}$/.test(rawOffset)) return response(400, { error: 'صفحه‌بندی معتبر نیست.' });
  const limit = Number(rawLimit);
  const offset = Number(rawOffset);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT || !Number.isSafeInteger(offset) || offset > MAX_OFFSET) {
    return response(400, { error: 'محدوده صفحه‌بندی مجاز نیست.' });
  }
  let rows;
  try {
    rows = await callServiceRpc(config, 'studio_list_user_media', { p_user_id: auth.user.id, p_limit: limit + 1, p_offset: offset });
  } catch (error) {
    const code = String(error?.code || '');
    const status = Number(error?.status || 0);
    if (status === 404 || code === 'PGRST202' || code === '42883') {
      return response(503, { error: 'تابع کتابخانه رسانه در Supabase نصب نشده است. مهاجرت 202611190012_user_media_library.sql باید در SQL Editor اجرا شود.', code: 'MEDIA_LIBRARY_MIGRATION_MISSING' });
    }
    const safeCode = /^[A-Z0-9_]{3,40}$/.test(code) ? code : 'UNKNOWN';
    return response(503, { error: `ارتباط با پایگاه داده کتابخانه رسانه برقرار نشد (HTTP ${status || 'نامشخص'}؛ ${safeCode}). متغیرهای محرمانه Supabase و دسترسی تابع را بررسی کنید.`, code: 'MEDIA_LIBRARY_DATABASE_UNAVAILABLE', upstreamStatus: status || null, upstreamCode: safeCode });
  }
  if (!Array.isArray(rows)) return response(503, { error: 'ساختار فهرست رسانه‌ها معتبر نیست.', code: 'MEDIA_LIBRARY_INVALID_RESPONSE' });
  const hasMore = rows.length > limit;
  const items = [];
  for (const row of rows.slice(0, limit)) {
    const path = typeof row?.result_path === 'string' ? row.result_path : '';
    const prefix = auth.user.id + '/';
    const fileName = path.startsWith(prefix) ? path.slice(prefix.length) : '';
    if (!/^[0-9a-f-]{36}[.]mp4$/i.test(fileName)) continue;
    try {
      const videoUrl = await createSignedUrl(config, path);
      items.push({ id: row.id, operationType: row.operation_type, createdAt: row.created_at, updatedAt: row.updated_at, videoUrl, expiresIn: 3600 });
    } catch {
      items.push({ id: row.id, operationType: row.operation_type, createdAt: row.created_at, unavailable: true });
    }
  }
  return response(200, { items, limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null });
};
