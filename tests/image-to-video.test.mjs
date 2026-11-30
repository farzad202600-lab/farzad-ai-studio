import test from 'node:test';
import assert from 'node:assert/strict';
import prepareUpload from '../netlify/functions/prepare-video-image-upload.mjs';
import generateImageToVideo from '../netlify/functions/generate-image-to-video.mjs';
import videoStatus from '../netlify/functions/video-status.mjs';

const userId = 'e1b2c3d4-e5f6-4789-8abc-123456789abc';
const opKey = 'a1b2c3d4-e5f6-4789-8abc-123456789abc';
const requestId = 'c1b2c3d4-e5f6-4789-8abc-123456789abc';
function setupEnv() {
  Object.assign(process.env, { STUDIO_IMAGE_TO_VIDEO_ENABLED: 'true', FAL_KEY: 'test-fal-key', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'test-anon', SUPABASE_SERVICE_ROLE_KEY: 'test-service-role', STUDIO_IMAGE_TO_VIDEO_CREDIT_COST: '30', STUDIO_VIDEO_RATE_LIMIT_MAX: '3' });
}
function req(path, body) { return new Request(`https://example.test/.netlify/functions/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' }, body: JSON.stringify(body) }); }

test('image upload preparation authenticates, checks active account and returns scoped private upload URL', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init = {}) => { const u = String(url); calls.push(u); if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 }); if (u.endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 }); if (u.includes('/storage/v1/object/upload/sign/studio-video-inputs/')) return new Response(JSON.stringify({ url: '/object/upload/sign/studio-video-inputs/test.png?token=signed', token: 'signed' }), { status: 200 }); return new Response('{}', { status: 404 }); };
  try { const response = await prepareUpload(req('prepare-video-image-upload', { operationKey: opKey, fileName: 'source.png', mimeType: 'image/png', fileSize: 1200 })); assert.equal(response.status, 200); const data = await response.json(); assert.match(data.objectPath, new RegExp(`^${userId}/${opKey}\\.png$`)); assert.match(data.uploadUrl, /storage\/v1\/object\/upload\/sign/); assert.equal(calls.some(x => x.endsWith('/rpc/studio_check_user_active')), true); }
  finally { globalThis.fetch = originalFetch; }
});

test('image-to-video stays disabled unless explicitly enabled', async () => {
  setupEnv(); const old = process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED; process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED = 'false';
  try { const response = await generateImageToVideo(req('generate-image-to-video', { prompt: 'slow camera movement', duration: 5, operationKey: opKey, objectPath: `${userId}/${opKey}.png` })); assert.equal(response.status, 503); }
  finally { process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED = old; }
});

test('image-to-video validates duration before any external request', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; return new Response('{}'); };
  try { const response = await generateImageToVideo(req('generate-image-to-video', { prompt: 'move gently', duration: 30, operationKey: opKey, objectPath: `${userId}/${opKey}.png` })); assert.equal(response.status, 400); assert.equal(calls, 0); }
  finally { globalThis.fetch = originalFetch; }
});


test('image-to-video rejects oversized payloads before any external request', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}'); };
  try {
    const response = await generateImageToVideo(req('generate-image-to-video', { prompt: 'x'.repeat(40000), duration: 5, operationKey: opKey, objectPath: `${userId}/${opKey}.png` }));
    assert.equal(response.status, 413); assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});


test('image-to-video enforces the byte limit while streaming a request without content-length', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; let calls = 0; let cancelled = false;
  globalThis.fetch = async () => { calls++; return new Response('{}'); };
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"prompt":"' + 'x'.repeat(32000))); controller.enqueue(new TextEncoder().encode('"}')); },
    cancel() { cancelled = true; }
  });
  const request = new Request('https://example.test/.netlify/functions/generate-image-to-video', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer valid.token' }, body: stream, duplex: 'half'
  });
  try {
    const response = await generateImageToVideo(request);
    assert.equal(response.status, 413);
    assert.equal(calls, 0);
    assert.equal(cancelled, true);
  } finally { globalThis.fetch = originalFetch; }
});

test('image-to-video reserves internal credits and submits fixed H3 Max image-to-video model', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init = {}) => { const u = String(url); calls.push({ url: u, init });
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (u.endsWith('/rpc/studio_check_user_active') || u.endsWith('/rpc/studio_check_generation_rate_limit') || u.endsWith('/rpc/studio_attach_provider_job')) return new Response('true', { status: 200 });
    if (u.endsWith('/rpc/studio_reserve_credits')) return new Response('"operation-id"', { status: 200 });
    if (u.includes('/storage/v1/object/sign/studio-video-inputs/')) return new Response(JSON.stringify({ signedURL: '/object/sign/studio-video-inputs/source.png?token=read' }), { status: 200 });
    if (u === 'https://queue.fal.run/minimax/h3-max/image-to-video') return new Response(JSON.stringify({ status: 'IN_QUEUE', request_id: requestId }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try { const response = await generateImageToVideo(req('generate-image-to-video', { prompt: 'Animate gently', duration: 5, resolution: '768P', operationKey: opKey, objectPath: `${userId}/${opKey}.png` })); assert.equal(response.status, 202); const queue = calls.find(x => x.url === 'https://queue.fal.run/minimax/h3-max/image-to-video'); assert.equal(queue.init.headers.Authorization, 'Key test-fal-key'); const input = JSON.parse(queue.init.body); assert.equal(input.duration, 5); assert.equal(input.resolution, '768P'); assert.match(input.image_url, /storage\/v1\/object\/sign/); assert.ok(calls.some(x => x.url.endsWith('/rpc/studio_reserve_credits'))); }
  finally { globalThis.fetch = originalFetch; }
});

test('status polling archives image-to-video output and removes the temporary source image', async () => {
  setupEnv(); const originalFetch = globalThis.fetch; const calls = []; const videoUrl = 'https://v3.fal.media/files/test-i2v.mp4';
  const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/studio-generated-videos/result.mp4?token=signed';
  globalThis.fetch = async (url, init = {}) => { const u = String(url); calls.push({ url: u, init });
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (u.endsWith('/rpc/studio_get_user_operation')) return new Response(JSON.stringify({ status: 'reserved', provider: 'fal', provider_job_id: requestId, result_path: null, operation_type: 'image_to_video_generation', credits_reserved: 30 }), { status: 200 });
    if (u.endsWith(`/minimax/h3-max/image-to-video/requests/${requestId}/status`)) return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 });
    if (u.endsWith(`/minimax/h3-max/image-to-video/requests/${requestId}`)) return new Response(JSON.stringify({ video: { url: videoUrl } }), { status: 200 });
    if (u === videoUrl) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '8' } });
    if (u.includes('/storage/v1/object/studio-generated-videos/')) return new Response('{}', { status: 200 });
    if (u.includes('/storage/v1/object/sign/studio-generated-videos/')) return new Response(JSON.stringify({ signedURL: signedUrl }), { status: 200 });
    if (u.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
    if (u.endsWith('/storage/v1/object/studio-video-inputs')) return new Response('{}', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try { const response = await videoStatus(req('video-status', { operationKey: opKey })); assert.equal(response.status, 200); const data = await response.json(); assert.equal(data.status, 'completed'); assert.equal(data.videoUrl, signedUrl); assert.equal(data.stored, true); assert.ok(calls.some(x => x.url.includes('/minimax/h3-max/image-to-video/requests/'))); assert.ok(calls.some(x => x.url.endsWith('/storage/v1/object/studio-video-inputs') && x.init.method === 'DELETE')); }
  finally { globalThis.fetch = originalFetch; }
});

test('image-to-video queue submission timeout is marked review-required without automatic refund', async () => {
  setupEnv(); process.env.STUDIO_FAL_SUBMIT_TIMEOUT_MS = '50';
  const originalFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push({ url: u, init });
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }), { status: 200 });
    if (u.endsWith('/rpc/studio_check_user_active') || u.endsWith('/rpc/studio_check_generation_rate_limit') || u.endsWith('/rpc/studio_attach_provider_job')) return new Response('true', { status: 200 });
    if (u.endsWith('/rpc/studio_reserve_credits')) return new Response('"operation-id"', { status: 200 });
    if (u.includes('/storage/v1/object/sign/studio-video-inputs/')) return new Response(JSON.stringify({ signedURL: '/object/sign/studio-video-inputs/source.png?token=read' }), { status: 200 });
    if (u === 'https://queue.fal.run/minimax/h3-max/image-to-video') return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }));
    if (u.endsWith('/rpc/studio_mark_operation')) return new Response('true', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await generateImageToVideo(req('generate-image-to-video', { prompt: 'slow camera movement', duration: 5, resolution: '768P', operationKey: opKey, objectPath: `${userId}/${opKey}.png` }));
    const data = await response.json(); assert.equal(response.status, 502, JSON.stringify(data)); assert.equal(data.reviewRequired, true); assert.equal(data.operationKey, opKey);
    const markCall = calls.find(x => x.url.endsWith('/rpc/studio_mark_operation'));
    assert.ok(markCall); assert.equal(JSON.parse(markCall.init.body).p_status, 'review_required'); assert.equal(JSON.parse(markCall.init.body).p_error_code, 'FAL_I2V_SUBMIT_TIMEOUT_UNKNOWN');
    assert.equal(calls.some(x => x.url.endsWith('/rpc/studio_refund_failed_operation')), false);
  } finally { globalThis.fetch = originalFetch; delete process.env.STUDIO_FAL_SUBMIT_TIMEOUT_MS; }
});
