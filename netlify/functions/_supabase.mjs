const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
,
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'};


export function response(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: jsonHeaders });
}


export function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !anonKey || !serviceRoleKey) return null;
  try {
    const parsed = new URL(url);
    if (!['https:'].includes(parsed.protocol)) return null;
  } catch {
    return null;
  }
  return { url, anonKey, serviceRoleKey };
}


export async function verifySupabaseUser(request, config) {
  const authorization = request.headers.get('authorization') || '';
  // Some hosting/proxy paths may omit Authorization; accept the same short-lived user JWT via a dedicated HTTPS header.
  const fallbackToken = request.headers.get('x-studio-user-token') || '';
  const match = authorization.match(/^Bearer\s+([\w.-]+)$/i) || (fallbackToken ? fallbackToken.match(/^([\w.-]+)$/) : null);
  if (!match) return { ok: false, status: 401, error: 'برای استفاده از این قابلیت باید وارد حساب کاربری شوید.' };
  try {
    const upstream = await fetch(`${config.url}/auth/v1/user`, {
      method: 'GET',
      headers: { apikey: config.anonKey, Authorization: `Bearer ${match[1]}`, Accept: 'application/json' }
    });
    if (!upstream.ok) return { ok: false, status: 401, error: 'نشست کاربری معتبر نیست؛ دوباره وارد شوید.' };
    const user = await upstream.json();
    if (!user || typeof user.id !== 'string' || !user.id) {
      return { ok: false, status: 401, error: 'اطلاعات حساب کاربری معتبر نیست.' };
    }
    return { ok: true, user };
  } catch {
    return { ok: false, status: 503, error: 'امکان بررسی حساب کاربری وجود ندارد؛ بعداً دوباره تلاش کنید.' };
  }
}


export async function callServiceRpc(config, functionName, args) {
  const upstream = await fetch(`${config.url}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(args)
  });
  const text = await upstream.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!upstream.ok) {
    const error = new Error(typeof data?.message === 'string' ? data.message : `Supabase RPC HTTP ${upstream.status}`);
    error.status = upstream.status;
    error.code = data?.code || data?.message || '';
    throw error;
  }
  return data;
}
