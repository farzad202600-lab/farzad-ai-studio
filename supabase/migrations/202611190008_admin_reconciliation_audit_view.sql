-- Read-only, paginated view of operation reconciliation decisions for admins.
create or replace function public.studio_admin_list_reconciliation_audit(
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
      'audit_id', a.id,
      'operation_id', a.operation_id,
      'operation_key', o.operation_key,
      'user_email', target.email,
      'admin_email', admin_user.email,
      'previous_status', a.previous_status,
      'new_status', a.new_status,
      'resolution', a.resolution,
      'reason', a.reason,
      'credits_reserved', o.credits_reserved,
      'created_at', a.created_at
    )
    from public.studio_operation_reconciliation_audit a
    join public.studio_operations o on o.id = a.operation_id
    join auth.users target on target.id = o.user_id
    join auth.users admin_user on admin_user.id = a.admin_user_id
    order by a.created_at desc
    limit p_limit offset p_offset;
end;
$$;
revoke all on function public.studio_admin_list_reconciliation_audit(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.studio_admin_list_reconciliation_audit(uuid, integer, integer) to service_role;
