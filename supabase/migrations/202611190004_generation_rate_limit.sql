-- Server-side generation throttling: atomic fixed-window counters per user.
create table if not exists public.studio_generation_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now()
);
alter table public.studio_generation_rate_limits enable row level security;
revoke all on public.studio_generation_rate_limits from anon, authenticated;

create or replace function public.studio_check_generation_rate_limit(
  p_user_id uuid,
  p_max_requests integer default 5,
  p_window_seconds integer default 900
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_row public.studio_generation_rate_limits%rowtype;
 v_now timestamptz := now();
begin
  if p_user_id is null then raise exception 'USER_REQUIRED'; end if;
  if p_max_requests is null or p_max_requests < 1 or p_max_requests > 100 then raise exception 'INVALID_RATE_LIMIT'; end if;
  if p_window_seconds is null or p_window_seconds < 10 or p_window_seconds > 86400 then raise exception 'INVALID_RATE_WINDOW'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 7));
  select * into v_row from public.studio_generation_rate_limits where user_id = p_user_id for update;
  if not found then
    insert into public.studio_generation_rate_limits(user_id, window_started_at, request_count, updated_at)
    values (p_user_id, v_now, 1, v_now);
    return true;
  end if;
  if v_row.window_started_at + make_interval(secs => p_window_seconds) <= v_now then
    update public.studio_generation_rate_limits set window_started_at = v_now, request_count = 1, updated_at = v_now where user_id = p_user_id;
    return true;
  end if;
  if v_row.request_count >= p_max_requests then return false; end if;
  update public.studio_generation_rate_limits set request_count = request_count + 1, updated_at = v_now where user_id = p_user_id;
  return true;
end;
$$;
revoke all on function public.studio_check_generation_rate_limit(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.studio_check_generation_rate_limit(uuid, integer, integer) to service_role;
