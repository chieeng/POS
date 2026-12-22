-- A way out for what a phone made offline and the server refused (NFR-02; the review of Dec 19,
-- 2026, A4). Until now such an item stayed on the phone for ever.
--   resolve_unsent: the Owner says it was dealt with, with a reason. It goes in the audit log
--     beside the report it answers; nothing is deleted here.
--   resolved_unsent: the phone asks which of its items the Owner resolved, and forgets them.
-- Dated before the payroll migrations on purpose, like 20261204000100.

create function private.resolve_unsent(p_item_id uuid, p_reason text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_report public.audit_logs;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  -- One answer per item, also when two taps arrive together.
  perform pg_advisory_xact_lock(hashtextextended('resolve_unsent:' || p_item_id::text, 0));
  select * into v_report from public.audit_logs a
  where a.branch_id = v_branch and a.action = 'outbox.rejected' and a.target_id = p_item_id::text
  order by a.created_at desc limit 1;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- Staff tried again and it worked: there is nothing left to enter by hand.
  if exists (select 1 from public.sales s where s.id = p_item_id and s.branch_id = v_branch) then
    raise exception 'already_saved' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.audit_logs a
    where a.branch_id = v_branch and a.action = 'outbox.resolved' and a.target_id = p_item_id::text
  ) then
    return;
  end if;
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_branch, 'outbox.resolved', v_uid, private.valid_device_tag(p_device_tag),
    v_report.target_type, v_report.target_id,
    jsonb_build_object(
      'kind', v_report.after ->> 'kind', 'madeAt', v_report.after ->> 'madeAt',
      'madeBy', v_report.actor_id
    ),
    private.catalog_text(p_reason, 200, true)
  );
end;
$$;

-- Only ids the caller already holds come back, and nothing about them.
create function private.resolved_unsent(p_item_ids uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_item_ids is null or cardinality(p_item_ids) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return coalesce((
    select array_agg(distinct a.target_id::uuid) from public.audit_logs a
    where a.branch_id = private.current_branch() and a.action = 'outbox.resolved'
      and a.target_id in (select i::text from unnest(p_item_ids) i)
  ), '{}');
end;
$$;

create function public.resolve_unsent(p_item_id uuid, p_reason text, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.resolve_unsent(p_item_id, p_reason, p_device_tag);
$$;

create function public.resolved_unsent(p_item_ids uuid[])
returns uuid[]
language sql
stable
security invoker
set search_path = ''
as $$
  select private.resolved_unsent(p_item_ids);
$$;

revoke execute on function
  private.resolve_unsent(uuid, text, text), private.resolved_unsent(uuid[]),
  public.resolve_unsent(uuid, text, text), public.resolved_unsent(uuid[])
  from public, anon;
grant execute on function
  private.resolve_unsent(uuid, text, text), private.resolved_unsent(uuid[]),
  public.resolve_unsent(uuid, text, text), public.resolved_unsent(uuid[])
  to authenticated;
