-- Admin credit grants: authenticated admin identity is verified by the function itself.
-- The Netlify function uses service role to call this RPC, but the RPC checks the
-- supplied admin UUID against studio_profiles before inserting anything.
create or replace function public.studio_admin_grant_credits(
  p_admin_user_id uuid,
  p_target_user_id uuid,
  p_credits integer,
  p_reason text,
  p_operation_key text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_admin_user_id is null or p_target_user_id is null then
    raise exception 'USER_REQUIRED';
  end if;
  if not exists (
    select 1 from public.studio_profiles
    where user_id = p_admin_user_id and role = 'admin'
  ) then
    raise exception 'ADMIN_REQUIRED';
  end if;
  if p_credits is null or p_credits < 1 or p_credits > 1000000 then
    raise exception 'INVALID_CREDIT_AMOUNT';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 or length(trim(p_reason)) > 200 then
    raise exception 'INVALID_REASON';
  end if;
  if p_operation_key is null or length(trim(p_operation_key)) < 12 or length(p_operation_key) > 120 then
    raise exception 'INVALID_OPERATION_KEY';
  end if;

  insert into public.studio_credit_ledger (user_id, delta, reason, operation_key, metadata)
  values (
    p_target_user_id,
    p_credits,
    'admin_credit_grant',
    p_operation_key,
    jsonb_build_object('admin_user_id', p_admin_user_id, 'admin_reason', trim(p_reason))
  )
  on conflict (user_id, operation_key) do nothing;

  return found;
end;
$$;


revoke all on function public.studio_admin_grant_credits(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.studio_admin_grant_credits(uuid, uuid, integer, text, text) to service_role;

-- Admin-only user listing with pagination and optional email search.
create or replace function public.studio_admin_list_users(
  p_admin_user_id uuid,
  p_limit integer default 50,
  p_offset integer default 0,
  p_search text default null
)
returns table (
  user_id uuid,
  email text,
  role text,
  balance integer,
  created_at timestamptz,
  account_status text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_admin_user_id is null or not exists (
    select 1 from public.studio_profiles
    where studio_profiles.user_id = p_admin_user_id and studio_profiles.role = 'admin'
  ) then
    raise exception 'ADMIN_REQUIRED';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then raise exception 'INVALID_LIMIT'; end if;
  if p_offset is null or p_offset < 0 or p_offset > 1000000 then raise exception 'INVALID_OFFSET'; end if;
  if p_search is not null and length(p_search) > 120 then raise exception 'INVALID_SEARCH'; end if;

  return query
  select u.id, u.email, coalesce(p.role, 'user'), coalesce(sum(l.delta), 0)::integer, u.created_at, coalesce(p.account_status, 'active')
  from auth.users u
  left join public.studio_profiles p on p.user_id = u.id
  left join public.studio_credit_ledger l on l.user_id = u.id
  where p_search is null or u.email ilike '%' || trim(p_search) || '%'
  group by u.id, u.email, p.role, p.account_status, u.created_at
  order by u.created_at desc
  limit p_limit offset p_offset;
end;
$$;

revoke all on function public.studio_admin_list_users(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.studio_admin_list_users(uuid, integer, integer, text) to service_role;
