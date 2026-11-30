-- User account status controls. Status changes are admin-only and server-mediated.
create table if not exists public.studio_account_status_audit (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users(id),
  target_user_id uuid not null references auth.users(id),
  previous_status text not null check (previous_status in ('active', 'suspended')),
  new_status text not null check (new_status in ('active', 'suspended')),
  reason text not null check (length(reason) between 3 and 200),
  created_at timestamptz not null default now()
);
alter table public.studio_account_status_audit enable row level security;
revoke all on public.studio_account_status_audit from public, anon, authenticated;

alter table public.studio_profiles
  add column if not exists account_status text not null default 'active'
  check (account_status in ('active', 'suspended'));

create or replace function public.studio_check_user_active(p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.studio_profiles
    where user_id = p_user_id and account_status = 'active'
  );
$$;


create or replace function public.studio_admin_set_user_status(
  p_admin_user_id uuid,
  p_target_user_id uuid,
  p_status text,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous_status text;
begin
  if p_admin_user_id is null or p_target_user_id is null then raise exception 'USER_REQUIRED'; end if;
  if not exists (select 1 from public.studio_profiles where user_id = p_admin_user_id and role = 'admin') then
    raise exception 'ADMIN_REQUIRED';
  end if;
  if p_admin_user_id = p_target_user_id then raise exception 'SELF_STATUS_CHANGE_FORBIDDEN'; end if;
  if p_status not in ('active', 'suspended') then raise exception 'INVALID_ACCOUNT_STATUS'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 or length(trim(p_reason)) > 200 then raise exception 'INVALID_REASON'; end if;
  if not exists (select 1 from public.studio_profiles where user_id = p_target_user_id and role = 'user') then
    raise exception 'TARGET_USER_NOT_FOUND_OR_NOT_USER';
  end if;
  select account_status into v_previous_status from public.studio_profiles where user_id = p_target_user_id and role = 'user' for update;
  if not found then raise exception 'TARGET_USER_NOT_FOUND_OR_NOT_USER'; end if;
  update public.studio_profiles
    set account_status = p_status, updated_at = now()
    where user_id = p_target_user_id and role = 'user';
  insert into public.studio_account_status_audit(admin_user_id, target_user_id, previous_status, new_status, reason)
  values (p_admin_user_id, p_target_user_id, v_previous_status, p_status, trim(p_reason));
  return true;
end;
$$;


revoke all on function public.studio_check_user_active(uuid) from public, anon, authenticated;
revoke all on function public.studio_admin_set_user_status(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.studio_check_user_active(uuid) to service_role;
grant execute on function public.studio_admin_set_user_status(uuid, uuid, text, text) to service_role;
