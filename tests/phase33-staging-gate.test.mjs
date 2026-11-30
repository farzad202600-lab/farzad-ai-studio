import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('staging preflight keeps generation flags visible and staging-safe', async () => {
  const script = await read('../launch-preflight.sh');
  for (const flag of ['STUDIO_GENERATION_ENABLED', 'STUDIO_VIDEO_GENERATION_ENABLED', 'STUDIO_IMAGE_TO_VIDEO_ENABLED']) {
    assert.ok(script.includes(flag), `missing staging safety flag ${flag}`);
  }
  assert.match(script, /Safety flags must be exactly false during staging/);
  assert.match(script, /Preflight is local-only/);
});

test('live staging smoke script remains HTTPS-only and read-only', async () => {
  const script = await read('../check-live-staging.sh');
  assert.match(script, /BASE_URL.*https:\/\//);
  assert.match(script, /--proto '=https'/);
  assert.match(script, /flags=\('generationEnabled', 'videoGenerationEnabled', 'imageToVideoEnabled'\)/);
  assert.match(script, /any\(data\.get\(flag\) is True for flag in flags\)/);
  assert.match(script, /No auth, database, image\/video generation, credit, or provider requests were made/);
  assert.doesNotMatch(script, /curl[^\n]*-X\s+(POST|PUT|PATCH|DELETE)/i);
});

test('deployment config keeps functions separated and no-store on function routes', async () => {
  const config = await read('../netlify.toml');
  assert.match(config, /functions\s*=\s*"netlify\/functions"/);
  assert.match(config, /for\s*=\s*"\/\.netlify\/functions\/\*"/);
  assert.match(config, /Cache-Control\s*=\s*"no-store"/);
});
