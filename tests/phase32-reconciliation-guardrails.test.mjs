import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const core = await readFile(new URL('../supabase/migrations/202611190001_core_accounts_credits.sql', import.meta.url), 'utf8');
const reconciliation = await readFile(new URL('../supabase/migrations/202611190007_admin_operation_reconciliation.sql', import.meta.url), 'utf8');
const recovery = await readFile(new URL('../supabase/migrations/202611190006_operation_reconciliation.sql', import.meta.url), 'utf8');

test('ordinary failed-operation refunds require failed state and a single gated transition', () => {
  const refund = core.slice(core.indexOf('create or replace function public.studio_refund_failed_operation'));
  assert.match(refund, /select \* into v_op[\s\S]*?for update/);
  assert.match(refund, /v_op\.status <> 'failed'/);
  assert.match(refund, /where id = v_op\.id and status = 'failed'/);
  assert.match(refund, /if v_updated <> 1 then return false; end if;/);
  assert.match(refund, /'refund:' \|\| p_operation_key/);
});

test('admin reconciliation locks operation and only resolves review-required rows', () => {
  assert.match(reconciliation, /select \* into v_op from public\.studio_operations where id = p_operation_id for update/);
  assert.match(reconciliation, /if v_op\.status <> 'review_required' then raise exception 'OPERATION_ALREADY_RESOLVED'/);
  assert.match(reconciliation, /where id = v_op\.id and status = 'review_required'/);
});

test('admin refund ledger key is stable and audit records resolution reason', () => {
  assert.match(reconciliation, /'admin-refund:' \|\| v_op\.operation_key/);
  assert.match(reconciliation, /admin_reason/);
  assert.match(reconciliation, /insert into public\.studio_operation_reconciliation_audit/);
  assert.match(reconciliation, /admin_user_id, v_op\.id, v_op\.status, v_new_status, p_resolution, trim\(p_reason\)/);
});

test('ambiguous recovery states remain review-required and do not auto-refund', () => {
  assert.match(recovery, /review_required/);
  assert.match(recovery, /Preserve reserved credits when provider outcome is ambiguous/);
  assert.match(recovery, /Do not automatically refund timeouts\/network failures\/provider 5xx/);
  assert.match(recovery, /status = 'reserved'/);
});
