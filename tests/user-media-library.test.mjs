import test from 'node:test';
import assert from 'node:assert/strict';
import userMediaLibrary from '../netlify/functions/user-media-library.mjs';

const originalEnv = {
  url: process.env.SUPABASE_URL,
  anon: process.env.SUPABASE_ANON_KEY,
  service: process.env.SUPABASE_SERVICE_ROLE_KEY
};
const originalFetch = globalThis.fetch;
const userId = 'e1b2c3d4-e5f6-4789-8abc-123456789abc';
const operationKey = 'a1b2c3d4-e5f6-4789-8abc-123456789abc';

test.after(() => {
  if (originalEnv.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = originalEnv.url;
  if (originalEnv.anon === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = originalEnv.anon;
  if (originalEnv.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = originalEnv.service;
  globalThis.fetch = originalFetch;
});

function setupFetch(handler) {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  globalThis.fetch = handler;
}
function req(url = 'https://example.test/.netlify/functions/user-media-library', method = 'GET', token = 'valid.token') {
  return new Request(url, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
}

test('media library rejects non-GET requests', async () => {
  setupFetch(() => { throw new Error('fetch must not run'); });
  const response = await userMediaLibrary(req(undefined, 'POST'));
  assert.equal(response.status, 405);
});

test('media library requires a verified bearer session', async () => {
  setupFetch(() => { throw new Error('fetch must not run'); });
  const response = await userMediaLibrary(req(undefined, 'GET', null));
  assert.equal(response.status, 401);
});

test('media library validates pagination before querying data', async () => {
  const calls = [];
  setupFetch(async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    throw new Error('RPC should not be called');
  });
  const response = await userMediaLibrary(req('https://example.test/.netlify/functions/user-media-library?limit=51'));
  assert.equal(response.status, 400);
  assert.equal(calls.length, 1);
});

test('media library signs only files in the verified user namespace and omits private paths', async () => {
  const calls = [];
  setupFetch(async (url, init = {}) => {
    const target = String(url);
    calls.push({ target, init });
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_list_user_media')) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_user_id, userId);
      assert.equal(body.p_limit, 21);
      assert.equal(body.p_offset, 0);
      return new Response(JSON.stringify([
        { id: 'row-1', operation_type: 'video_generation', result_path: `${userId}/${operationKey}.mp4`, created_at: '2026-11-19T10:00:00Z' },
        { id: 'row-2', operation_type: 'video_generation', result_path: `other-user/${operationKey}.mp4`, created_at: '2026-11-18T10:00:00Z' }
      ]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/studio-generated-videos/')) {
      return new Response(JSON.stringify({ signedURL: `/object/sign/studio-generated-videos/${userId}/${operationKey}.mp4?token=signed` }), { status: 200 });
    }
    throw new Error(`Unexpected request ${target}`);
  });
  const response = await userMediaLibrary(req());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].id, 'row-1');
  assert.equal(body.items[0].videoUrl, `https://example.supabase.co/storage/v1/object/sign/studio-generated-videos/${userId}/${operationKey}.mp4?token=signed`);
  assert.equal(JSON.stringify(body).includes('result_path'), false);
  assert.equal(calls.filter(x => x.target.includes('/storage/v1/object/sign/')).length, 1);
});

test('media library uses bounded page size and reports next page', async () => {
  setupFetch(async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_list_user_media')) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_limit, 3);
      assert.equal(body.p_offset, 6);
      return new Response(JSON.stringify([
        { id: 'row-7', operation_type: 'video_generation', result_path: `${userId}/${operationKey}.mp4`, created_at: '2026-11-19T10:00:00Z' },
        { id: 'row-8', operation_type: 'video_generation', result_path: `${userId}/b1b2c3d4-e5f6-4789-8abc-123456789abc.mp4`, created_at: '2026-11-18T10:00:00Z' },
        { id: 'row-9', operation_type: 'video_generation', result_path: `${userId}/c1b2c3d4-e5f6-4789-8abc-123456789abc.mp4`, created_at: '2026-11-17T10:00:00Z' }
      ]), { status: 200 });
    }
    if (target.includes('/storage/v1/object/sign/')) return new Response(JSON.stringify({ signedURL: '/object/sign/studio-generated-videos/test?token=signed' }), { status: 200 });
    throw new Error(`Unexpected request ${target}`);
  });
  const response = await userMediaLibrary(req('https://example.test/.netlify/functions/user-media-library?limit=2&offset=6'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, 2);
  assert.equal(body.hasMore, true);
  assert.equal(body.nextOffset, 8);
});
