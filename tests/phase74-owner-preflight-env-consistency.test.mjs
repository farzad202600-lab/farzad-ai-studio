import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const preflight = fs.readFileSync(new URL('../owner-connect-preflight-phase73.sh', import.meta.url), 'utf8');
const deployGuide = fs.readFileSync(new URL('../README-DEPLOY-FA.md', import.meta.url), 'utf8');

test('phase74 preflight lists canonical server generation flags', () => {
  for (const name of [
    'STUDIO_GENERATION_ENABLED',
    'STUDIO_VIDEO_GENERATION_ENABLED',
    'STUDIO_IMAGE_TO_VIDEO_ENABLED',
  ]) {
    assert.ok(preflight.includes(name), `preflight missing ${name}`);
    assert.ok(deployGuide.includes(name), `deployment guide missing ${name}`);
  }
});

test('phase74 preflight does not list obsolete generation flag names', () => {
  for (const obsolete of [
    'ENABLE_IMAGE_GENERATION',
    'ENABLE_VIDEO_GENERATION',
    'ENABLE_IMAGE_TO_VIDEO',
  ]) {
    assert.ok(!preflight.includes(obsolete), `obsolete flag remains: ${obsolete}`);
  }
});
