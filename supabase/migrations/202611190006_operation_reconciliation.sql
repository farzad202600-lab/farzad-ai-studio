-- Preserve reserved credits when provider outcome is ambiguous.
-- Do not automatically refund timeouts/network failures/provider 5xx: the provider may have processed the request.

do $$
begin
  alter table public.studio_operations drop constraint if exists studio_operations_status_check;
  alter table public.studio_operations
    add constraint studio_operations_status_check
    check (status in ('reserved', 'completed', 'failed', 'refunded', 'review_required'));
end;
$$;

create or replace function public.studio_mark_operation(
  p_user_id uuid,
  p_operation_key text,
  p_status text,
  p_provider_job_id text default null,
  p_result_path text default null,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_updated integer;
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  if p_status not in ('completed', 'failed', 'review_required') then raise exception 'INVALID_STATUS'; end if;
  update public.studio_operations
     set status = p_status,
         provider_job_id = coalesce(p_provider_job_id, provider_job_id),
         result_path = coalesce(p_result_path, result_path),
         error_code = p_error_code,
         updated_at = now()
   where user_id = p_user_id and operation_key = p_operation_key and status = 'reserved';
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;
revoke all on function public.studio_mark_operation(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.studio_mark_operation(uuid, text, text, text, text, text) to service_role;

create or replace function public.studio_admin_usage_summary(p_admin_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_summary jsonb;
begin
  if p_admin_user_id is null or not exists (
    select 1 from public.studio_profiles where user_id = p_admin_user_id and role = 'admin'
  ) then raise exception 'ADMIN_REQUIRED'; end if;
  select jsonb_build_object(
    'user_count', (select count(*) from auth.users),
    'credits_issued', coalesce((select sum(delta) from public.studio_credit_ledger where delta > 0),0),
    'credits_consumed', coalesce((select sum(credits_reserved) from public.studio_operations where status = 'completed'),0),
    'operation_count', (select count(*) from public.studio_operations),
    'completed_count', (select count(*) from public.studio_operations where status = 'completed'),
    'failed_count', (select count(*) from public.studio_operations where status in ('failed','refunded')),
    'reserved_count', (select count(*) from public.studio_operations where status = 'reserved'),
    'review_required_count', (select count(*) from public.studio_operations where status = 'review_required'),
    'provider_cost_usd', (select sum(provider_cost_usd) from public.studio_operations)
  ) into v_summary;
  return v_summary;
end;
$$;
revoke all on function public.studio_admin_usage_summary(uuid) from public, anon, authenticated;
grant execute on function public.studio_admin_usage_summary(uuid) to service_role;
