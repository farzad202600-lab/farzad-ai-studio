import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const guide = await readFile(new URL('../START-HERE-FA.md', import.meta.url), 'utf8');
test('owner quick-start documents staging safety, required secrets and live smoke check', () => {
  for (const marker of ['STUDIO_GENERATION_ENABLED=false', 'STUDIO_VIDEO_GENERATION_ENABLED=false', 'STUDIO_IMAGE_TO_VIDEO_ENABLED=false', 'SUPABASE_SERVICE_ROLE_KEY', 'FAL_KEY', 'check-live-staging.sh', 'README-DEPLOY-FA.md']) {
    assert.ok(guide.includes(marker), `quick-start missing ${marker}`);
  }
  assert.match(guide, /کلیدها را.*قرار ندهید/);
});
test('quick-start does not imply Netlify Drop deploys server functions', () => {
  assert.match(guide, /Netlify Drop فقط فایل‌های static/);
  assert.match(guide, /Git متصل به Netlify یا Netlify CLI/);
});
