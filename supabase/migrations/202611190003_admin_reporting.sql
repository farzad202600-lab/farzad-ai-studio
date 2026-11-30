-- Admin reporting for credit ledger and operation usage.
-- Actual provider USD cost remains NULL until verified pricing is supplied server-side.
alter table public.studio_operations
  add column if not exists provider_cost_usd numeric(12,6);

create or replace function public.studio_admin_list_transactions(
  p_admin_user_id uuid,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  transaction_id uuid,
  user_id uuid,
  email text,
  delta integer,
  reason text,
  operation_key text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_admin_user_id is null or not exists (
    select 1 from public.studio_profiles where user_id = p_admin_user_id and role = 'admin'
  ) then raise exception 'ADMIN_REQUIRED'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then raise exception 'INVALID_LIMIT'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 1000000 then raise exception 'INVALID_OFFSET'; end if;
  return query
  select l.id, l.user_id, u.email, l.delta, l.reason, l.operation_key, l.created_at
  from public.studio_credit_ledger l
  left join auth.users u on u.id = l.user_id
  order by l.created_at desc
  limit p_limit offset p_offset;
end;
$$;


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
    'provider_cost_usd', (select sum(provider_cost_usd) from public.studio_operations)
  ) into v_summary;
  return v_summary;
end;
$$;


revoke all on function public.studio_admin_list_transactions(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.studio_admin_usage_summary(uuid) from public, anon, authenticated;
grant execute on function public.studio_admin_list_transactions(uuid, integer, integer) to service_role;
grant execute on function public.studio_admin_usage_summary(uuid) to service_role;
