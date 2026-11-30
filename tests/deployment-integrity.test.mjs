import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('deployment docs keep generation disabled until staging is complete', async () => {
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(readme, /STUDIO_GENERATION_ENABLED`\s*\|\s*`false`/);
  assert.match(readme, /تولید به‌صورت پیش‌فرض خاموش است/);
  assert.match(readme, /بدون دسترسی و تأیید مالک حساب قابل انجام نیست/);
});

test('all twelve migrations are documented in execution order', async () => {
  const readme = await read('../README-DEPLOY-FA.md');
  const names = [...readme.matchAll(/2026111900[0-9][0-9]_[a-z_]+\.sql/g)].map((m) => m[0]);
  assert.deepEqual(names.slice(0, 8), [
    '202611190001_core_accounts_credits.sql',
    '202611190002_admin_credit_grants.sql',
    '202611190003_admin_reporting.sql',
    '202611190004_generation_rate_limit.sql',
    '202611190005_user_account_status.sql',
    '202611190006_operation_reconciliation.sql',
    '202611190007_admin_operation_reconciliation.sql',
    '202611190008_admin_reconciliation_audit_view.sql'
  ]);
  assert.equal(names.length, 12);
  assert.equal(names[8], '202611190009_fal_video_jobs.sql');
  assert.equal(names[9], '202611190010_video_input_storage.sql');
  assert.equal(names[10], '202611190011_generated_video_storage.sql');
  assert.equal(names[11], '202611190012_user_media_library.sql');
});

test('public HTML contains no server-side secret variable values', async () => {
  const html = await read('../index.html');
  assert.doesNotMatch(html, /sk-[A-Za-z0-9_-]{20,}/);
  assert.doesNotMatch(html, /SUPABASE_SERVICE_ROLE_KEY\s*[:=]/);
  assert.doesNotMatch(html, /OPENAI_API_KEY\s*[:=]/);
});

test('ninth migration remains documented after the original eight migrations', async () => {
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(readme, /202611190009_fal_video_jobs\.sql/);
});

test('video backend remains opt-in and never embeds Fal credentials in public HTML', async () => {
  const html = await read('../index.html');
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(readme, /STUDIO_VIDEO_GENERATION_ENABLED.*false/);
  assert.match(readme, /FAL_KEY/);
  assert.doesNotMatch(html, /FAL_KEY\s*[:=]/);
});

test('video queue endpoints use a fixed allowlisted model and private provider calls', async () => {
  const source = await read('../netlify/functions/generate-video.mjs');
  const status = await read('../netlify/functions/video-status.mjs');
  assert.match(source, /const MODEL = 'minimax\/h3-max\/text-to-video'/);
  assert.match(source, /Authorization: `Key \$\{process\.env\.FAL_KEY\}`/);
  assert.match(status, /video_generation: 'minimax\/h3-max\/text-to-video'/);
  assert.match(status, /image_to_video_generation: 'minimax\/h3-max\/image-to-video'/);
  assert.match(status, /studio_get_user_operation/);
  assert.doesNotMatch(source + status, /body\.model|body\.endpoint/);
});

test('image-to-video is opt-in, uses private upload storage and fixed server-side model', async () => {
  const html = await read('../index.html');
  const source = await read('../netlify/functions/generate-image-to-video.mjs');
  const upload = await read('../netlify/functions/prepare-video-image-upload.mjs');
  const migration = await read('../supabase/migrations/202611190010_video_input_storage.sql');
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(source, /STUDIO_IMAGE_TO_VIDEO_ENABLED/);
  assert.match(source, /minimax\/h3-max\/image-to-video/);
  assert.match(source, /studio_reserve_credits/);
  assert.match(upload, /studio-video-inputs/);
  assert.match(migration, /public = false/);
  assert.match(readme, /STUDIO_IMAGE_TO_VIDEO_ENABLED.*false/);
  assert.doesNotMatch(html, /FAL_KEY\s*[:=]/);
});


test('generated video archive is private, server-only and uses signed download URLs', async () => {
  const status = await read('../netlify/functions/video-status.mjs');
  const migration = await read('../supabase/migrations/202611190011_generated_video_storage.sql');
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(status, /studio-generated-videos/);
  assert.match(status, /redirect: 'manual'/);
  assert.match(status, /signedVideoUrl/);
  assert.match(migration, /public = false/);
  assert.match(migration, /video\/mp4/);
  assert.match(readme, /202611190011_generated_video_storage\.sql/);
});


test('user media library migration is service-role-only and scoped to completed private video objects', async () => {
  const migration = await read('../supabase/migrations/202611190012_user_media_library.sql');
  const readme = await read('../README-DEPLOY-FA.md');
  assert.match(migration, /studio_list_user_media/);
  assert.match(migration, /o\.user_id = p_user_id/);
  assert.match(migration, /o\.status = 'completed'/);
  assert.match(migration, /o\.result_path like p_user_id::text/);
  assert.match(migration, /to service_role/);
  assert.match(readme, /202611190012_user_media_library\.sql/);
});

test('staging smoke check enforces HTTPS redirects and read-only generation-off guard', async () => {
  const smoke = await read('../check-live-staging.sh');
  assert.match(smoke, /--proto-redir '=https'/);
  assert.match(smoke, /generationEnabled/);
  assert.match(smoke, /one or more generation features are enabled/);
  assert.match(smoke, /videoGenerationEnabled/);
  assert.match(smoke, /imageToVideoEnabled/);
  assert.match(smoke, /No auth, database, image\/video generation, credit, or provider requests were made/);
  assert.match(smoke, /x-frame-options: deny/);
});



test('live staging smoke guard checks all three media generation flags', async () => {
  const script = await read('../check-live-staging.sh');
  assert.match(script, /flags=\('generationEnabled', 'videoGenerationEnabled', 'imageToVideoEnabled'\)/);
  assert.match(script, /any\(data\.get\(flag\) is True for flag in flags\)/);
  assert.match(script, /Fal configured flag/);
  assert.match(script, /Supabase configured flag/);
});

test('all JSON function response header sets include baseline security headers', async () => {
  const functionFiles = [
    '../netlify/functions/_supabase.mjs',
    '../netlify/functions/health.mjs',
    '../netlify/functions/account-balance.mjs',
    '../netlify/functions/generate-image.mjs',
    '../netlify/functions/generate-video.mjs',
    '../netlify/functions/generate-image-to-video.mjs',
    '../netlify/functions/prepare-video-image-upload.mjs',
    '../netlify/functions/video-status.mjs'
  ];
  const required = [
    "'X-Frame-Options': 'DENY'",
    "'Referrer-Policy': 'strict-origin-when-cross-origin'",
    "'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'",
    "'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'"
  ];
  for (const file of functionFiles) {
    const source = await read(file);
    for (const header of required) assert.ok(source.includes(header), `${file} missing ${header}`);
  }
});
