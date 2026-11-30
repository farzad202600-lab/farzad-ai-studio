-- Admin-only, audited resolution of ambiguous provider operations.
-- A refund is possible only after an administrator verifies provider failure.

create table if not exists public.studio_operation_reconciliation_audit (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users(id),
  operation_id uuid not null references public.studio_operations(id),
  previous_status text not null,
  new_status text not null check (new_status in ('completed', 'refunded')),
  resolution text not null check (resolution in ('confirm_completed', 'refund_verified_failure')),
  reason text not null check (length(reason) between 3 and 500),
  created_at timestamptz not null default now()
);
create index if not exists studio_operation_reconciliation_audit_created_idx
  on public.studio_operation_reconciliation_audit(created_at desc);
alter table public.studio_operation_reconciliation_audit enable row level security;
revoke all on public.studio_operation_reconciliation_audit from public, anon, authenticated;

create or replace function public.studio_admin_list_review_operations(
  p_admin_user_id uuid,
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_admin_user_id is null or not exists (
    select 1 from public.studio_profiles where user_id = p_admin_user_id and role = 'admin'
  ) then raise exception 'ADMIN_REQUIRED'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 or p_offset > 1000000 then
    raise exception 'INVALID_PAGINATION';
  end if;
  return query
    select jsonb_build_object(
      'id', o.id,
      'user_id', o.user_id,
      'email', u.email,
      'operation_key', o.operation_key,
      'operation_type', o.operation_type,
      'status', o.status,
      'credits_reserved', o.credits_reserved,
      'provider', o.provider,
      'provider_job_id', o.provider_job_id,
      'error_code', o.error_code,
      'created_at', o.created_at,
      'updated_at', o.updated_at
    )
    from public.studio_operations o
    join auth.users u on u.id = o.user_id
    where o.status = 'review_required'
    order by o.updated_at asc
    limit p_limit offset p_offset;
end;
$$;

create or replace function public.studio_admin_resolve_operation(
  p_admin_user_id uuid,
  p_operation_id uuid,
  p_resolution text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.studio_operations%rowtype;
  v_new_status text;
begin
  if p_admin_user_id is null or not exists (
    select 1 from public.studio_profiles where user_id = p_admin_user_id and role = 'admin'
  ) then raise exception 'ADMIN_REQUIRED'; end if;
  if p_operation_id is null then raise exception 'OPERATION_REQUIRED'; end if;
  if p_resolution is null or p_resolution not in ('confirm_completed', 'refund_verified_failure') then raise exception 'INVALID_RESOLUTION'; end if;
  if p_reason is null or length(trim(p_reason)) not between 3 and 500 then raise exception 'INVALID_REASON'; end if;

  select * into v_op from public.studio_operations where id = p_operation_id for update;
  if not found then raise exception 'OPERATION_NOT_FOUND'; end if;
  if v_op.status <> 'review_required' then raise exception 'OPERATION_ALREADY_RESOLVED'; end if;

  v_new_status := case when p_resolution = 'confirm_completed' then 'completed' else 'refunded' end;
  update public.studio_operations
     set status = v_new_status, updated_at = now(),
         error_code = case when p_resolution = 'refund_verified_failure' then coalesce(error_code, 'ADMIN_VERIFIED_PROVIDER_FAILURE') else error_code end
   where id = v_op.id and status = 'review_required';
  if not found then raise exception 'OPERATION_ALREADY_RESOLVED'; end if;

  if p_resolution = 'refund_verified_failure' then
    insert into public.studio_credit_ledger(user_id, delta, reason, operation_key, metadata)
    values (
      v_op.user_id,
      v_op.credits_reserved,
      'admin_verified_operation_refund',
      'admin-refund:' || v_op.operation_key,
      jsonb_build_object('operation_id', v_op.id, 'operation_key', v_op.operation_key,
                         'admin_user_id', p_admin_user_id, 'admin_reason', trim(p_reason))
    );
  end if;

  insert into public.studio_operation_reconciliation_audit(
    admin_user_id, operation_id, previous_status, new_status, resolution, reason
  ) values (
    p_admin_user_id, v_op.id, v_op.status, v_new_status, p_resolution, trim(p_reason)
  );

  return jsonb_build_object('operation_id', v_op.id, 'status', v_new_status,
    'credits_refunded', case when p_resolution = 'refund_verified_failure' then v_op.credits_reserved else 0 end);
end;
$$;

revoke all on function public.studio_admin_list_review_operations(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.studio_admin_resolve_operation(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.studio_admin_list_review_operations(uuid, integer, integer) to service_role;
grant execute on function public.studio_admin_resolve_operation(uuid, uuid, text, text) to service_role;
