import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const script = await readFile(new URL('../owner-staging-preflight.sh', import.meta.url), 'utf8');
const flags = { STUDIO_GENERATION_ENABLED: 'false', STUDIO_VIDEO_GENERATION_ENABLED: 'false', STUDIO_IMAGE_TO_VIDEO_ENABLED: 'false' };
const fakeJwt = (role) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signaturetoken`;
const validEnv = {
  SUPABASE_URL: 'https://project-ref.supabase.co',
  SUPABASE_ANON_KEY: fakeJwt('anon'),
  SUPABASE_SERVICE_ROLE_KEY: fakeJwt('service_role'),
  OPENAI_API_KEY: 'openai-synthetic-credential-alpha-123456789',
  FAL_KEY: 'provider-credential-beta-123456789012345678',
};

test('phase 49 preflight validates key names, URL, expected JWT roles, placeholder detection and flags', () => {
  for (const name of Object.keys(validEnv)) assert.match(script, new RegExp(name));
  assert.match(script, /placeholder/);
  assert.match(script, /service_role/);
  assert.match(script, /OWNER PREFLIGHT PASSED/);
  assert.match(script, /value hidden/);
  assert.doesNotMatch(script, /printf[^\n]*\$\{!?[A-Z_]+/);
});

test('preflight accepts structurally valid credentials without revealing them', () => {
  const run = spawnSync('bash', ['owner-staging-preflight.sh'], { encoding: 'utf8', env: { ...process.env, ...validEnv, ...flags } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /OWNER PREFLIGHT PASSED/);
  for (const secret of Object.values(validEnv)) assert.doesNotMatch(run.stdout, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('preflight rejects placeholder credentials and wrong Supabase roles', () => {
  const env = { PATH: process.env.PATH, ...validEnv, ...flags, SUPABASE_ANON_KEY: 'placeholder-not-a-real-secret', SUPABASE_SERVICE_ROLE_KEY: fakeJwt('anon') };
  const run = spawnSync('bash', ['owner-staging-preflight.sh'], { encoding: 'utf8', env });
  assert.notEqual(run.status, 0);
  assert.match(run.stdout, /appears to be a placeholder/);
  assert.match(run.stdout, /expected role \(service_role\)/);
  assert.match(run.stdout, /OWNER PREFLIGHT FAILED/);
});

test('preflight blocks malformed URL and unsafe generation flags', () => {
  const env = { PATH: process.env.PATH, ...validEnv, ...flags, SUPABASE_URL: 'http://invalid.example', STUDIO_VIDEO_GENERATION_ENABLED: 'true' };
  const run = spawnSync('bash', ['owner-staging-preflight.sh'], { encoding: 'utf8', env });
  assert.notEqual(run.status, 0);
  assert.match(run.stdout, /SUPABASE_URL must be an HTTPS/);
  assert.match(run.stdout, /STUDIO_VIDEO_GENERATION_ENABLED=true/);
});
