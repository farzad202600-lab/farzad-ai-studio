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
export default async (request) => {
  if (request.method !== 'GET') return json(405, { error: 'فقط درخواست GET مجاز است.' });
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  if (!url || !anonKey) return json(503, { error: 'تنظیمات Supabase سمت سرور کامل نیست.' });
  const authorization = request.headers.get('authorization') || '';
  if (!/^Bearer\s+[\w.-]+$/i.test(authorization)) return json(401, { error: 'برای مشاهده اعتبار باید وارد حساب شوید.' });
  try {
    const authResponse = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: authorization, Accept: 'application/json' } });
    if (!authResponse.ok) return json(401, { error: 'نشست کاربری معتبر نیست؛ دوباره وارد شوید.' });
    const user = await authResponse.json();
    if (!user?.id) return json(401, { error: 'حساب کاربری معتبر نیست.' });
    const balanceResponse = await fetch(`${url}/rest/v1/rpc/studio_credit_balance`, { method: 'POST', headers: { apikey: anonKey, Authorization: authorization, 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' });
    if (!balanceResponse.ok) return json(503, { error: 'دریافت اعتبار حساب فعلاً ممکن نیست.' });
    const balance = await balanceResponse.json();
    if (!Number.isSafeInteger(balance) || balance < 0) return json(502, { error: 'پاسخ موجودی حساب معتبر نیست.' });
    return json(200, { balance });
  } catch {
    return json(503, { error: 'ارتباط با سرویس حساب برقرار نشد.' });
  }
};
