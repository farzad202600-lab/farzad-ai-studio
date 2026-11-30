import test from 'node:test';
import assert from 'node:assert/strict';
import generateImage from '../netlify/functions/generate-image.mjs';

const envKeys = ['STUDIO_GENERATION_ENABLED','OPENAI_API_KEY','OPENAI_IMAGE_MODEL','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','STUDIO_IMAGE_CREDIT_COST'];
const saved = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
test.after(() => { for (const k of envKeys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

function setup() {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.OPENAI_IMAGE_MODEL = 'gpt-image-2';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
}
function makeRequest() {
  return new Request('https://example.test/.netlify/functions/generate-image', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' },
    body: JSON.stringify({ prompt: 'test image', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه', operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc' })
  });
}
function rpcName(url) { return String(url).split('/rpc/')[1] || ''; }

for (const scenario of [
  { name: 'network failure', provider: async () => { throw new TypeError('simulated connection reset'); } },
  { name: 'provider 5xx', provider: async () => new Response(JSON.stringify({ error: 'temporary failure' }), { status: 503, headers: { 'content-type': 'application/json' } }) }
]) {
  test(`ambiguous ${scenario.name} requires review and never auto-refunds`, async () => {
    setup();
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const value = String(url); calls.push({ url: value, init });
      if (value.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
      if (value.endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
      if (value.endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('true', { status: 200 });
      if (value.endsWith('/rpc/studio_reserve_credits')) return new Response('"operation-id"', { status: 200 });
      if (value.includes('api.openai.com')) return scenario.provider();
      if (value.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
      if (value.endsWith('/rpc/studio_refund_failed_operation')) return new Response('true', { status: 200 });
      return new Response('{}', { status: 404 });
    };
    try {
      const response = await generateImage(makeRequest());
      const body = await response.json();
      assert.equal(response.status, 502);
      assert.equal(body.reviewRequired, true);
      const markCall = calls.find(c => c.url.endsWith('/rpc/studio_mark_operation'));
      assert.ok(markCall, 'operation status should be recorded');
      assert.equal(JSON.parse(markCall.init.body).p_status, 'review_required');
      assert.equal(calls.some(c => c.url.endsWith('/rpc/studio_refund_failed_operation')), false);
    } finally { globalThis.fetch = originalFetch; }
  });
}
