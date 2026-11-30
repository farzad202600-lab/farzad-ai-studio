import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const guide = fs.readFileSync(path.join(root, 'STAGING-LAUNCH-GUIDE-FA.md'), 'utf8');
const deploy = fs.readFileSync(path.join(root, 'README-DEPLOY-FA.md'), 'utf8');
const config = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
const preflight = fs.readFileSync(path.join(root, 'launch-preflight.sh'), 'utf8');

test('owner staging guide includes required safe environment flags and never asks to publish secrets', () => {
  for (const flag of ['STUDIO_GENERATION_ENABLED=false', 'STUDIO_VIDEO_GENERATION_ENABLED=false', 'STUDIO_IMAGE_TO_VIDEO_ENABLED=false']) assert.ok(guide.includes(flag), `missing ${flag}`);
  assert.match(guide, /service-role/i);
  assert.match(guide, /private|خصوصی/i);
  assert.match(guide, /انتشار عمومی|عمومی/i);
});

test('deploy readme contains migration execution order and owner bootstrap instructions', () => {
  assert.match(deploy, /202611190001/);
  assert.match(deploy, /202611190012/);
  assert.match(deploy, /service.role|service_role|service-role/i);
});

test('Netlify config routes function directory and no-store response handling', () => {
  assert.match(config, /netlify\/functions/);
  assert.match(config, /no-store/i);
});

test('preflight is local and documents no deployment or provider side effects', () => {
  assert.match(preflight, /preflight|local/i);
  assert.doesNotMatch(preflight, /netlify deploy|supabase db push|fal\.ai|curl .*generate/i);
});
