import test from 'node:test';
import assert from 'node:assert/strict';
import generateImage from '../netlify/functions/generate-image.mjs';
import health from '../netlify/functions/health.mjs';
import accountBalance from '../netlify/functions/account-balance.mjs';

const original = {
  enabled: process.env.STUDIO_GENERATION_ENABLED,
  key: process.env.OPENAI_API_KEY,
  model: process.env.OPENAI_IMAGE_MODEL,
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseAnon: process.env.SUPABASE_ANON_KEY,
  supabaseService: process.env.SUPABASE_SERVICE_ROLE_KEY,
  creditCost: process.env.STUDIO_IMAGE_CREDIT_COST
};

test.after(() => {
  for (const [key, value] of Object.entries({
    STUDIO_GENERATION_ENABLED: original.enabled,
    OPENAI_API_KEY: original.key,
    OPENAI_IMAGE_MODEL: original.model,
    SUPABASE_URL: original.supabaseUrl,
    SUPABASE_ANON_KEY: original.supabaseAnon,
    SUPABASE_SERVICE_ROLE_KEY: original.supabaseService,
    STUDIO_IMAGE_CREDIT_COST: original.creditCost
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function request(method = 'POST', body = undefined, contentType = 'application/json') {
  return new Request('https://example.test/.netlify/functions/generate-image', {
    method,
    headers: contentType ? { 'content-type': contentType } : {},
    body
  });
}

async function payload(response) {
  return response.json();
}

test('health endpoint reports service without revealing secrets', async () => {
  process.env.OPENAI_API_KEY = 'test-secret-value';
  process.env.FAL_KEY = 'fal-test-secret-value';
  process.env.SUPABASE_URL = 'https://project.example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-secret-value';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test-secret-value';
  process.env.STUDIO_GENERATION_ENABLED = 'false';
  process.env.STUDIO_VIDEO_GENERATION_ENABLED = 'false';
  process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED = 'false';
  const response = await health();
  const body = await payload(response);
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.configured, true);
  assert.equal(body.openaiConfigured, true);
  assert.equal(body.falConfigured, true);
  assert.equal(body.supabaseConfigured, true);
  assert.equal(body.generationEnabled, false);
  assert.equal(body.videoGenerationEnabled, false);
  assert.equal(body.imageToVideoEnabled, false);
  assert.equal(JSON.stringify(body).includes('test-secret-value'), false);
});

test('generation rejects non-POST requests', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  const response = await generateImage(request('GET'));
  assert.equal(response.status, 405);
});

test('generation stays disabled unless explicitly enabled', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'false';
  const response = await generateImage(request('POST', JSON.stringify({ prompt: 'test' })));
  assert.equal(response.status, 503);
});

test('generation rejects non-JSON requests', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  const response = await generateImage(request('POST', 'prompt=test', 'text/plain'));
  assert.equal(response.status, 415);
});

test('image generation rejects oversized streamed JSON before auth/provider calls', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  const response = await generateImage(request('POST', JSON.stringify({ prompt: 'x'.repeat(35000) })));
  assert.equal(response.status, 413);
  assert.equal((await payload(response)).error, 'درخواست بیش از اندازه بزرگ است.');
});


test('generation rejects malformed JSON', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  const response = await generateImage(request('POST', '{'));
  assert.equal(response.status, 400);
});

test('generation rejects JSON null and arrays without throwing', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  for (const body of ['null', '[]']) {
    const response = await generateImage(request('POST', body));
    assert.equal(response.status, 400);
    assert.equal((await payload(response)).error, 'ساختار درخواست معتبر نیست.');
  }
});

test('generation reports missing server key and never accepts a browser key', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  delete process.env.OPENAI_API_KEY;
  const response = await generateImage(request('POST', JSON.stringify({
    prompt: 'test', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه', apiKey: 'browser-secret',
    operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc'
  })));
  assert.equal(response.status, 503);
});

test('generation validates prompt, ratio and style before contacting provider', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  const cases = [
    [{ prompt: ' ', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه' }, 'توضیح تصویر الزامی است.'],
    [{ prompt: 'test', ratio: '2:3', style: 'سینمایی و واقع‌گرایانه' }, 'نسبت تصویر انتخاب‌شده پشتیبانی نمی‌شود.'],
    [{ prompt: 'test', ratio: '9:16', style: 'unknown' }, 'سبک تصویر انتخاب‌شده معتبر نیست.']
  ];
  for (const [body, message] of cases) {
    const response = await generateImage(request('POST', JSON.stringify(body)));
    assert.equal(response.status, 400);
    assert.equal((await payload(response)).error, message);
  }
});


test('generation requires bearer authentication before any upstream request', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
  const response = await generateImage(request('POST', JSON.stringify({
    prompt: 'test', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه',
    operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc'
  })));
  assert.equal(response.status, 401);
  assert.equal((await payload(response)).error, 'برای استفاده از این قابلیت باید وارد حساب کاربری شوید.');
});

test('generation fails closed when Supabase configuration is missing', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
  const response = await generateImage(request('POST', JSON.stringify({
    prompt: 'test', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه',
    operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc'
  })));
  assert.equal(response.status, 503);
});


test('account balance rejects non-GET methods', async () => {
  const response = await accountBalance(new Request('https://example.test/.netlify/functions/account-balance', { method: 'POST' }));
  assert.equal(response.status, 405);
});

test('account balance requires bearer authentication', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  const response = await accountBalance(new Request('https://example.test/.netlify/functions/account-balance', { method: 'GET' }));
  assert.equal(response.status, 401);
  assert.equal((await payload(response)).error, 'برای مشاهده اعتبار باید وارد حساب شوید.');
});

import adminGrantCredits from '../netlify/functions/admin-grant-credits.mjs';

test('admin credit grant rejects non-POST methods', async () => {
  const response = await adminGrantCredits(new Request('https://example.test/.netlify/functions/admin-grant-credits', { method: 'GET' }));
  assert.equal(response.status, 405);
});

test('admin credit grant rejects malformed payload and invalid amount before auth', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const cases = [
    [{ targetUserId: 'bad-id', credits: 10, reason: 'gift', operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc' }, 400],
    [{ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', credits: 0, reason: 'gift', operationKey: 'b1b2c3d4-e5f6-4789-8abc-123456789abc' }, 400],
    [{ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', credits: 1.5, reason: 'gift', operationKey: 'c1b2c3d4-e5f6-4789-8abc-123456789abc' }, 400],
    [{ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', credits: 10, reason: 'x', operationKey: 'd1b2c3d4-e5f6-4789-8abc-123456789abc' }, 400]
  ];
  for (const [body, status] of cases) {
    const response = await adminGrantCredits(new Request('https://example.test/.netlify/functions/admin-grant-credits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    assert.equal(response.status, status);
  }
});

test('admin credit grant requires authenticated bearer token', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const response = await adminGrantCredits(new Request('https://example.test/.netlify/functions/admin-grant-credits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', credits: 10, reason: 'gift', operationKey: 'b1b2c3d4-e5f6-4789-8abc-123456789abc' }) }));
  assert.equal(response.status, 401);
});

test('admin credit grant forwards verified admin identity to service RPC', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc', email: 'admin@example.test' }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).endsWith('/rest/v1/rpc/studio_admin_grant_credits')) return new Response('true', { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await adminGrantCredits(new Request('https://example.test/.netlify/functions/admin-grant-credits', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: JSON.stringify({ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', credits: 25, reason: 'welcome bonus', operationKey: 'b1b2c3d4-e5f6-4789-8abc-123456789abc' })
    }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).inserted, true);
    assert.equal(calls.length, 2);
    const rpcPayload = JSON.parse(calls[1].init.body);
    assert.equal(rpcPayload.p_admin_user_id, 'e1b2c3d4-e5f6-4789-8abc-123456789abc');
    assert.equal(rpcPayload.p_target_user_id, 'a1b2c3d4-e5f6-4789-8abc-123456789abc');
    assert.equal(rpcPayload.p_credits, 25);
  } finally { globalThis.fetch = originalFetch; }
});

import adminUsers from '../netlify/functions/admin-users.mjs';

test('admin users endpoint rejects non-GET methods', async () => {
  const response = await adminUsers(new Request('https://example.test/.netlify/functions/admin-users', { method: 'POST' }));
  assert.equal(response.status, 405);
});

test('admin users endpoint requires authentication', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const response = await adminUsers(new Request('https://example.test/.netlify/functions/admin-users'));
  assert.equal(response.status, 401);
});

test('admin users endpoint validates paging query before RPC', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).endsWith('/auth/v1/user')
    ? new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 })
    : new Response('{}', { status: 404 });
  try {
    const response = await adminUsers(new Request('https://example.test/.netlify/functions/admin-users?limit=999', { headers: { authorization: 'Bearer test-token' } }));
    assert.equal(response.status, 400);
  } finally { globalThis.fetch = originalFetch; }
});

test('generation is blocked by server-side rate limit before reserving credits or calling provider', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.OPENAI_IMAGE_MODEL = 'gpt-image-2';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
    if (String(url).endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
    if (String(url).endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('false', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const req = new Request('https://example.test/.netlify/functions/generate-image', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' },
      body: JSON.stringify({ prompt: 'test image', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه', operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc' })
    });
    const response = await generateImage(req);
    assert.equal(response.status, 429);
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_reserve_credits')), false);
    assert.equal(calls.some(url => url.includes('api.openai.com')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('generation is blocked for suspended accounts before rate limit, credit reservation, or provider calls', async () => {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.OPENAI_IMAGE_MODEL = 'gpt-image-2';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
    if (String(url).endsWith('/rpc/studio_check_user_active')) return new Response('false', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const req = new Request('https://example.test/.netlify/functions/generate-image', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' },
      body: JSON.stringify({ prompt: 'test image', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه', operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc' })
    });
    const res = await generateImage(req);
    assert.equal(res.status, 403);
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_check_generation_rate_limit')), false);
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_reserve_credits')), false);
    assert.equal(calls.some(url => url.includes('api.openai.com')), false);
  } finally { globalThis.fetch = originalFetch; }
});
