import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import generateImage from '../netlify/functions/generate-image.mjs';

const envNames = ['STUDIO_GENERATION_ENABLED','OPENAI_API_KEY','OPENAI_IMAGE_MODEL','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','STUDIO_IMAGE_CREDIT_COST'];
const savedEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
test.after(() => { for (const name of envNames) { if (savedEnv[name] === undefined) delete process.env[name]; else process.env[name] = savedEnv[name]; } });


function configure() {
  process.env.STUDIO_GENERATION_ENABLED = 'true';
  process.env.OPENAI_API_KEY = 'test-openai-key';
  process.env.OPENAI_IMAGE_MODEL = 'gpt-image-2';
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.STUDIO_IMAGE_CREDIT_COST = '3';
}
function makeRequest() {
  return new Request('https://example.test/.netlify/functions/generate-image', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test.token' },
    body: JSON.stringify({ prompt: 'test prompt', ratio: '9:16', style: 'سینمایی و واقع‌گرایانه', operationKey: 'a1b2c3d4-e5f6-4789-8abc-123456789abc' })
  });
}

test('duplicate reservation key is rejected before provider generation', async () => {
  configure();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push(u);
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'e1b2c3d4-e5f6-4789-8abc-123456789abc' }), { status: 200 });
    if (u.endsWith('/rpc/studio_check_user_active')) return new Response('true', { status: 200 });
    if (u.endsWith('/rpc/studio_check_generation_rate_limit')) return new Response('true', { status: 200 });
    if (u.endsWith('/rpc/studio_reserve_credits')) return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), { status: 409 });
    return new Response('{}', { status: 404 });
  };
  try {
    const response = await generateImage(makeRequest());
    assert.equal(response.status, 409);
    assert.equal(calls.some(url => url.includes('api.openai.com')), false, 'duplicate operation must never reach image provider');
    assert.equal(calls.some(url => url.endsWith('/rpc/studio_refund_failed_operation')), false, 'duplicate reservation must not trigger a refund');
  } finally { globalThis.fetch = originalFetch; }
});

test('credit reservation SQL serializes per-user balance and enforces unique operation key', async () => {
  const sql = await readFile(new URL('../supabase/migrations/202611190001_core_accounts_credits.sql', import.meta.url), 'utf8');
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\(p_user_id::text, 0\)\)/, 'reservation uses per-user transaction lock');
  assert.match(sql, /unique \(user_id, operation_key\)/, 'operations cannot duplicate an idempotency key for a user');
  assert.match(sql, /v_balance := coalesce\(\(select sum\(delta\).*?if v_balance < p_credits then raise exception 'INSUFFICIENT_CREDITS'/s, 'balance is checked while lock is held');
});

test('refund RPC is transaction-locked and status-gated for one-time refunds', async () => {
  const sql = await readFile(new URL('../supabase/migrations/202611190001_core_accounts_credits.sql', import.meta.url), 'utf8');
  const refund = sql.slice(sql.indexOf('create or replace function public.studio_refund_failed_operation'));
  assert.match(refund, /pg_advisory_xact_lock\(hashtextextended\(p_user_id::text, 0\)\)/);
  assert.match(refund, /v_op\.status <> 'failed'/, 'only failed operations may be refunded');
  assert.match(refund, /where id = v_op\.id and status = 'failed'/, 'status update gates the refund');
  assert.match(refund, /if v_updated <> 1 then return false; end if;/, 'zero or duplicate state transitions abort refund');
  assert.match(refund, /'refund:' \|\| p_operation_key/, 'refund ledger key is stable/idempotent');
});
