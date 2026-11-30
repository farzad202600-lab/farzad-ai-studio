-- Paginated list of a user's permanently archived video outputs.
-- The caller must verify the Supabase JWT and pass that verified user id.
create or replace function public.studio_list_user_media(
  p_user_id uuid,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(items) order by items.created_at desc, items.id desc), '[]'::jsonb)
  from (
    select o.id, o.operation_key, o.operation_type, o.status,
           o.result_path, o.created_at, o.updated_at
      from public.studio_operations o
     where o.user_id = p_user_id
       and o.status = 'completed'
       and o.operation_type in ('video_generation', 'image_to_video_generation')
       and o.result_path is not null
       and o.result_path not like 'https://%'
       and o.result_path like p_user_id::text || '/%'
     order by o.created_at desc, o.id desc
     limit least(greatest(coalesce(p_limit, 20), 1), 51)
     offset greatest(coalesce(p_offset, 0), 0)
  ) items;
$$;
revoke all on function public.studio_list_user_media(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.studio_list_user_media(uuid, integer, integer) to service_role;
