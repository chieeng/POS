-- SEC-14, the owner's decision of Nov 29, 2026: a "Needs a look" card on the Owner home, read
-- from the audit log and the approval requests of the last 7 days. Read-only; the Owner only.
--
--   owner_needs_a_look() returns a list, newest first, of at most 50 items:
--     roleChange    {kind, at, name, before, after, by}       a user's role was changed
--     newDevice     {kind, at, name, deviceTag}                an Owner signed in on a device
--                                                              never seen on that Owner before
--     manyRequests  {kind, at, name, day, count}               3 or more void or return requests
--                                                              by one person on one Manila day
--
--   Failed sign-ins are not here: Supabase Auth keeps them only in its own logs, which the
--   database can't read on the Free plan (see the pull request).

create function private.owner_needs_a_look()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
  v_since timestamptz := now() - interval '7 days';
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(x.item order by x.at desc)
    from (
      select items.at, items.item
      from (
        -- A role change (AUTH-03).
        select a.created_at as at, jsonb_build_object(
            'kind', 'roleChange', 'at', a.created_at,
            'name', coalesce(target.display_name, 'A user'),
            'before', a.before ->> 'role', 'after', a.after ->> 'role',
            'by', coalesce(actor.display_name, '')) as item
        from public.audit_logs a
        left join public.profiles target on target.id::text = a.target_id
        left join public.profiles actor on actor.id = a.actor_id
        where a.branch_id = v_branch and a.action = 'user.setRole' and a.created_at >= v_since

        union all

        -- An Owner's sign-in on a device that Owner never signed in on before (SYS-02).
        select a.created_at, jsonb_build_object(
            'kind', 'newDevice', 'at', a.created_at,
            'name', p.display_name, 'deviceTag', a.device_tag)
        from public.audit_logs a
        join public.profiles p on p.id = a.actor_id and p.role = 'owner'
        where a.branch_id = v_branch and a.action = 'auth.signIn' and a.created_at >= v_since
          and a.device_tag is not null
          and not exists (
            select 1 from public.audit_logs e
            where e.action = 'auth.signIn' and e.actor_id = a.actor_id
              and e.device_tag = a.device_tag and e.created_at < a.created_at
          )

        union all

        -- 3 or more void or return requests by one person in one day (POS-10).
        select max(r.created_at), jsonb_build_object(
            'kind', 'manyRequests', 'at', max(r.created_at),
            'name', min(p.display_name),
            'day', (r.created_at at time zone 'Asia/Manila')::date,
            'count', count(*))
        from public.approval_requests r
        join public.profiles p on p.id = r.requested_by
        where r.branch_id = v_branch and r.type in ('sale_void', 'sale_return')
          and r.created_at >= v_since
        group by r.requested_by, (r.created_at at time zone 'Asia/Manila')::date
        having count(*) >= 3
      ) items
      order by items.at desc
      limit 50
    ) x
  ), '[]'::jsonb);
end;
$$;

create function public.owner_needs_a_look()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select private.owner_needs_a_look(); $$;

revoke execute on function private.owner_needs_a_look() from public, anon;
grant execute on function private.owner_needs_a_look() to authenticated;
revoke execute on function public.owner_needs_a_look() from public, anon;
grant execute on function public.owner_needs_a_look() to authenticated;
