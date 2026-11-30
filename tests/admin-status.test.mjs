import test from 'node:test';
import assert from 'node:assert/strict';
import adminSetStatus from '../netlify/functions/admin-set-user-status.mjs';

test('admin-set-user-status rejects non-POST requests', async () => {
  const res = await adminSetStatus(new Request('https://example.test/.netlify/functions/admin-set-user-status'));
  assert.equal(res.status, 405);
});

test('admin-set-user-status validates target UUID/status/reason before RPC', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const originalFetch = globalThis.fetch;
  let rpcCalled = false;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
    rpcCalled = true;
    return new Response('true', { status: 200 });
  };
  try {
    const req = new Request('https://example.test/.netlify/functions/admin-set-user-status', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: JSON.stringify({ targetUserId: 'not-a-uuid', status: 'suspended', reason: 'test reason' })
    });
    const res = await adminSetStatus(req);
    assert.equal(res.status, 400);
    assert.equal(rpcCalled, false);
  } finally { globalThis.fetch = originalFetch; }
});

test('admin-set-user-status calls privileged RPC only after token verification and valid payload', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
    if (String(url).endsWith('/rpc/studio_admin_set_user_status')) return new Response('true', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const req = new Request('https://example.test/.netlify/functions/admin-set-user-status', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer test-token' },
      body: JSON.stringify({ targetUserId: 'a1b2c3d4-e5f6-4789-8abc-123456789abc', status: 'suspended', reason: 'policy violation' })
    });
    const res = await adminSetStatus(req);
    assert.equal(res.status, 200);
    assert.ok(calls.some(url => url.endsWith('/rpc/studio_admin_set_user_status')));
  } finally { globalThis.fetch = originalFetch; }
});
