-- Persist Fal queue handles and expose only the caller's own operation to status polling.
-- All functions are service-role-only; Netlify verifies the Supabase JWT first.

create or replace function public.studio_attach_provider_job(
  p_user_id uuid,
  p_operation_key text,
  p_provider text,
  p_provider_job_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_updated integer;
begin
  if p_user_id is null or p_operation_key is null or p_provider_job_id is null then
    raise exception 'JOB_FIELDS_REQUIRED';
  end if;
  if length(p_provider_job_id) > 200 or length(p_operation_key) > 120 then
    raise exception 'JOB_FIELDS_INVALID';
  end if;
  update public.studio_operations
     set provider = p_provider,
         provider_job_id = p_provider_job_id,
         updated_at = now()
   where user_id = p_user_id
     and operation_key = p_operation_key
     and status = 'reserved'
     and provider_job_id is null;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function public.studio_get_user_operation(
  p_user_id uuid,
  p_operation_key text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status', o.status,
    'provider', o.provider,
    'provider_job_id', o.provider_job_id,
    'result_path', o.result_path,
    'credits_reserved', o.credits_reserved,
    'operation_type', o.operation_type
  )
  from public.studio_operations o
  where o.user_id = p_user_id and o.operation_key = p_operation_key
  limit 1;
$$;

revoke all on function public.studio_attach_provider_job(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.studio_get_user_operation(uuid, text) from public, anon, authenticated;
grant execute on function public.studio_attach_provider_job(uuid, text, text, text) to service_role;
grant execute on function public.studio_get_user_operation(uuid, text) to service_role;
