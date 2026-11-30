import test from 'node:test';
import assert from 'node:assert/strict';
import generateVideo from '../netlify/functions/generate-video.mjs';
import videoStatus from '../netlify/functions/video-status.mjs';

const userId = 'e1b2c3d4-e5f6-4789-8abc-123456789abc';
const opKey = 'a1b2c3d4-e5f6-4789-8abc-123456789abc';
function setupEnv() {
  Object.assign(process.env, {
    STUDIO_VIDEO_GENERATION_ENABLED: 'true', FAL_KEY: 'test-fal-key',
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'test-anon',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role', STUDIO_VIDEO_CREDIT_COST: '20'
  });
}
function req(path, body, method = 'POST') {
  return new Request(`https://example.test/.netlify/functions/${path}`, {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' },
    body: method === 'POST' ? JSON.stringify(body) : undefined
  });
}

test('video generation stays disabled unless explicitly enabled in server environment', async () => {
  const previous = process.env.STUDIO_VIDEO_GENERATION_ENABLED;
  process.env.STUDIO_VIDEO_GENERATION_ENABLED = 'false';
  const response = await generateVideo(req('generate-video', { prompt: 'test', duration: 5, operationKey: opKey }));
  assert.equal(response.status, 503);
  if (previous === undefined) delete process.env.STUDIO_VIDEO_GENERATION_ENABLED;
  else process.env.STUDIO_VIDEO_GENERATION_ENABLED = previous;
});

test('video generation rejects oversized streamed JSON before any external call', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 200 }); };
  try {
    const response = await generateVideo(req('generate-video', { prompt: 'x'.repeat(35000), duration: 5, ratio: '9:16', operationKey: opKey }));
    assert.equal(response.status, 413);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('video generation validates duration before authentication, reservation, or provider calls', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 200 }); };
  try {
    const response = await generateVideo(req('generate-video', { prompt: 'test', duration: 30, operationKey: opKey }));
    assert.equal(response.status, 400);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('video generation stops before reservation when user rate limit is reached', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (String(url).endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
    if (String(url).endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('false', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await generateVideo(req('generate-video', { prompt: 'A cinematic mountain sunrise', duration: 5, ratio: '9:16', operationKey: opKey }));
    assert.equal(response.status, 429);
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_reserve_credits')), false);
    assert.equal(calls.some(url => url.includes('queue.fal.run')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('video status does not query Fal for an operation not owned by the authenticated user', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (String(url).endsWith('/rpc/studio_get_user_operation')) return new Response('null', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    assert.equal(response.status, 404);
    assert.equal(calls.some(url => url.includes('queue.fal.run')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('video generation reserves credits and submits one fixed H3 Max queue job', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const requestId = 'c1b2c3d4-e5f6-4789-8abc-123456789abc';
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url); calls.push({ url: target, init });
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
    if (target.endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('true', { status: 200 });
    if (target.endsWith('/rpc/studio_reserve_credits')) return new Response(JSON.stringify('operation-id'), { status: 200 });
    if (target.endsWith('/rpc/studio_attach_provider_job')) return new Response('true', { status: 200 });
    if (target === 'https://queue.fal.run/minimax/h3-max/text-to-video') {
      return new Response(JSON.stringify({ status: 'IN_QUEUE', request_id: requestId }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await generateVideo(req('generate-video', { prompt: 'A cinematic sunrise over a forest', duration: 5, ratio: '9:16', operationKey: opKey }));
    assert.equal(response.status, 202);
    const payload = await response.json();
    assert.equal(payload.requestId, requestId);
    const providerCall = calls.find(call => call.url.includes('queue.fal.run'));
    assert.equal(providerCall.init.headers.Authorization, 'Key test-fal-key');
    const providerBody = JSON.parse(providerCall.init.body);
    assert.equal(providerBody.duration, 5);
    assert.equal(providerBody.aspect_ratio, '9:16');
    assert.equal(providerBody.resolution, '768P');
    assert.equal(calls.some(call => call.url.endsWith('/rpc/studio_reserve_credits')), true);
  } finally { globalThis.fetch = originalFetch; }
});

test('video status archives completed Fal result in private Supabase storage and returns a signed URL', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const videoUrl = 'https://v3.fal.media/files/test-video.mp4';
  const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/studio-generated-videos/test.mp4?token=signed';
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url); calls.push({ target, init });
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({
      status: 'reserved', provider: 'fal', provider_job_id: 'c1b2c3d4-e5f6-4789-8abc-123456789abc',
      result_path: null, operation_type: 'video_generation', credits_reserved: 20
    }), { status: 200 });
    if (target.endsWith('/requests/c1b2c3d4-e5f6-4789-8abc-123456789abc/status')) return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 });
    if (target.endsWith('/requests/c1b2c3d4-e5f6-4789-8abc-123456789abc')) return new Response(JSON.stringify({ video: { url: videoUrl } }), { status: 200 });
    if (target === videoUrl) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '8' } });
    if (target.includes('/storage/v1/object/studio-generated-videos/')) return new Response('{}', { status: 200 });
    if (target.includes('/storage/v1/object/sign/studio-generated-videos/')) return new Response(JSON.stringify({ signedURL: signedUrl }), { status: 200 });
    if (target.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.status, 'completed');
    assert.equal(payload.videoUrl, signedUrl);
    assert.equal(payload.stored, true);
    const upload = calls.find(call => call.target.includes('/storage/v1/object/studio-generated-videos/'));
    assert.equal(upload.init.method, 'POST');
    assert.equal(upload.init.headers['Content-Type'], 'video/mp4');
    const markCall = calls.find(call => call.target.endsWith('/rpc/studio_mark_operation'));
    assert.equal(JSON.parse(markCall.init.body).p_result_path, `${userId}/${opKey}.mp4`);
  } finally { globalThis.fetch = originalFetch; }
});

test('video status rejects an untrusted provider result host without fetching it', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url); calls.push(target);
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({ status: 'reserved', provider: 'fal', provider_job_id: 'c1b2c3d4-e5f6-4789-8abc-123456789abc', result_path: null, operation_type: 'video_generation', credits_reserved: 20 }), { status: 200 });
    if (target.endsWith('/requests/c1b2c3d4-e5f6-4789-8abc-123456789abc/status')) return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 });
    if (target.endsWith('/requests/c1b2c3d4-e5f6-4789-8abc-123456789abc')) return new Response(JSON.stringify({ video: { url: 'https://attacker.invalid/video.mp4' } }), { status: 200 });
    if (target.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    const payload = await response.json();
    assert.equal(payload.status, 'review_required');
    assert.equal(calls.includes('https://attacker.invalid/video.mp4'), false);
    assert.equal(calls.some(url => url.includes('/storage/v1/object/studio-generated-videos/')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('completed archived video is re-signed for its owner without polling Fal again', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/studio-generated-videos/archived.mp4?token=fresh';
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url); calls.push(target);
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({ status: 'completed', provider: 'fal', provider_job_id: 'c1b2c3d4-e5f6-4789-8abc-123456789abc', result_path: `${userId}/${opKey}.mp4`, operation_type: 'video_generation', credits_reserved: 20 }), { status: 200 });
    if (target.includes('/storage/v1/object/sign/studio-generated-videos/')) return new Response(JSON.stringify({ signedURL: signedUrl }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    const payload = await response.json();
    assert.equal(payload.status, 'completed');
    assert.equal(payload.videoUrl, signedUrl);
    assert.equal(payload.stored, true);
    assert.equal(calls.some(url => url.includes('queue.fal.run')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('video queue submission timeout or network ambiguity is marked review-required and not refunded', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url); calls.push({ target, init });
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
    if (target.endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('true', { status: 200 });
    if (target.endsWith('/rpc/studio_reserve_credits')) return new Response(JSON.stringify('operation-id'), { status: 200 });
    if (target === 'https://queue.fal.run/minimax/h3-max/text-to-video') {
      assert.ok(init.signal instanceof AbortSignal, 'provider submission should have a timeout signal');
      const error = new Error('simulated network timeout'); error.name = 'AbortError'; throw error;
    }
    if (target.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await generateVideo(req('generate-video', { prompt: 'A test scene', duration: 5, ratio: '9:16', operationKey: opKey }));
    assert.equal(response.status, 502);
    const payload = await response.json();
    assert.equal(payload.reviewRequired, true);
    assert.equal(payload.operationKey, opKey);
    const markCall = calls.find(c => c.target.endsWith('/rpc/studio_mark_operation'));
    assert.ok(markCall, 'uncertain provider outcome must be marked for reconciliation');
    assert.equal(JSON.parse(markCall.init.body).p_status, 'review_required');
    assert.equal(JSON.parse(markCall.init.body).p_error_code, 'FAL_SUBMIT_NETWORK_UNKNOWN');
    assert.equal(calls.some(c => c.target.endsWith('/rpc/studio_refund_failed_operation')), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('transient provider status failure keeps operation pending without refund or status mutation', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const providerJobId = 'c1b2c3d4-e5f6-4789-8abc-123456789abc';
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url); calls.push({ target, init });
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({ status: 'reserved', provider: 'fal', provider_job_id: providerJobId, result_path: null, operation_type: 'video_generation', credits_reserved: 20 }), { status: 200 });
    if (target.endsWith(`/requests/${providerJobId}/status`)) return new Response('provider temporarily unavailable', { status: 503 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.status, 'processing');
    assert.equal(calls.some(c => c.target.endsWith('/rpc/studio_mark_operation')), false, 'transient polling failure must not mutate operation state');
    assert.equal(calls.some(c => c.target.endsWith('/rpc/studio_refund_failed_operation')), false, 'transient polling failure must never trigger refund');
  } finally { globalThis.fetch = originalFetch; }
});

test('reserved operation without provider job id remains processing and does not refund', async () => {
  setupEnv();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url); calls.push(target);
    if (target.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (target.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({ status: 'reserved', provider: 'fal', provider_job_id: null, result_path: null, operation_type: 'video_generation', credits_reserved: 20 }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await videoStatus(req('video-status', { operationKey: opKey }));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.status, 'processing');
    assert.equal(calls.some(url => url.includes('queue.fal.run')), false, 'no provider request is made without a queue job id');
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_refund_failed_operation')), false);
  } finally { globalThis.fetch = originalFetch; }
});
