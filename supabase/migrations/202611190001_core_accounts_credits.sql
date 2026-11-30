-- Farzad AI Studio: account + credit ledger foundation
-- Review before applying. All credit mutations are service-role-only RPCs.

create table if not exists public.studio_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user', 'admin')),
  account_status text not null default 'active' check (account_status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


create table if not exists public.studio_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason text not null check (length(reason) between 2 and 80),
  operation_key text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint studio_credit_ledger_operation_unique unique (user_id, operation_key)
);
create index if not exists studio_credit_ledger_user_created_idx
  on public.studio_credit_ledger (user_id, created_at desc);


create table if not exists public.studio_operations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_key text not null,
  operation_type text not null,
  status text not null default 'reserved'
    check (status in ('reserved', 'completed', 'failed', 'refunded')),
  credits_reserved integer not null check (credits_reserved > 0),
  provider text,
  provider_job_id text,
  result_path text,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, operation_key)
);


create or replace function public.studio_create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.studio_profiles (user_id, display_name)
  values (new.id, nullif(trim(coalesce(new.raw_user_meta_data->>'name', '')), ''))
  on conflict (user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists studio_auth_user_profile_insert on auth.users;
create trigger studio_auth_user_profile_insert
after insert on auth.users
for each row execute function public.studio_create_profile_for_new_user();


create or replace function public.studio_credit_balance()
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(sum(delta), 0)::integer
  from public.studio_credit_ledger
  where user_id = auth.uid();
$$;


-- Service role reserves credits for the authenticated user after JWT verification.
create or replace function public.studio_reserve_credits(
  p_user_id uuid,
  p_operation_key text,
  p_operation_type text,
  p_credits integer,
  p_provider text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_operation_id uuid;
  v_balance integer;
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  if p_operation_key is null or length(trim(p_operation_key)) < 12 or length(p_operation_key) > 120 then
    raise exception 'INVALID_OPERATION_KEY';
  end if;
  if p_operation_type is null or length(trim(p_operation_type)) not between 2 and 60 then
    raise exception 'INVALID_OPERATION_TYPE';
  end if;
  if p_credits is null or p_credits <= 0 or p_credits > 100000 then
    raise exception 'INVALID_CREDIT_AMOUNT';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  v_balance := coalesce((select sum(delta) from public.studio_credit_ledger where user_id = p_user_id), 0)::integer;
  if v_balance < p_credits then raise exception 'INSUFFICIENT_CREDITS'; end if;

  insert into public.studio_operations (user_id, operation_key, operation_type, credits_reserved, provider)
  values (p_user_id, p_operation_key, p_operation_type, p_credits, p_provider)
  returning id into v_operation_id;

  insert into public.studio_credit_ledger (user_id, delta, reason, operation_key, metadata)
  values (p_user_id, -p_credits, 'operation_reservation', p_operation_key,
          jsonb_build_object('operation_type', p_operation_type, 'provider', p_provider));
  return v_operation_id;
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
declare
  v_updated integer;
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  if p_status not in ('completed', 'failed') then raise exception 'INVALID_STATUS'; end if;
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


create or replace function public.studio_refund_failed_operation(p_user_id uuid, p_operation_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.studio_operations%rowtype;
  v_updated integer;
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select * into v_op from public.studio_operations
   where user_id = p_user_id and operation_key = p_operation_key for update;
  if not found or v_op.status <> 'failed' then return false; end if;

  update public.studio_operations set status = 'refunded', updated_at = now()
   where id = v_op.id and status = 'failed';
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then return false; end if;

  insert into public.studio_credit_ledger (user_id, delta, reason, operation_key, metadata)
  values (p_user_id, v_op.credits_reserved, 'failed_operation_refund',
          'refund:' || p_operation_key,
          jsonb_build_object('operation_key', p_operation_key, 'operation_id', v_op.id));
  return true;
end;
$$;


alter table public.studio_profiles enable row level security;
alter table public.studio_credit_ledger enable row level security;
alter table public.studio_operations enable row level security;

drop policy if exists studio_profile_select_own on public.studio_profiles;
create policy studio_profile_select_own on public.studio_profiles
for select to authenticated using (user_id = auth.uid());
drop policy if exists studio_ledger_select_own on public.studio_credit_ledger;
create policy studio_ledger_select_own on public.studio_credit_ledger
for select to authenticated using (user_id = auth.uid());
drop policy if exists studio_operations_select_own on public.studio_operations;
create policy studio_operations_select_own on public.studio_operations
for select to authenticated using (user_id = auth.uid());

revoke all on public.studio_profiles from anon, authenticated;
revoke all on public.studio_credit_ledger from anon, authenticated;
revoke all on public.studio_operations from anon, authenticated;
grant select on public.studio_profiles, public.studio_credit_ledger, public.studio_operations to authenticated;
revoke all on function public.studio_reserve_credits(uuid, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.studio_mark_operation(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.studio_refund_failed_operation(uuid, text) from public, anon, authenticated;
grant execute on function public.studio_reserve_credits(uuid, text, text, integer, text) to service_role;
grant execute on function public.studio_mark_operation(uuid, text, text, text, text, text) to service_role;
grant execute on function public.studio_refund_failed_operation(uuid, text) to service_role;
grant execute on function public.studio_credit_balance() to authenticated;
