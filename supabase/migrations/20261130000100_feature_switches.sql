-- Feature switches (the owner's decision of Nov 29, 2026): the parts first planned for after
-- go-live are built now, each behind its own Owner switch that is OFF by default. With a
-- switch off, the app looks and behaves exactly as before. Additive only: one new column.
--
--   branches.features   {"<key>": true} for each part the Owner has turned on; absent = off.
--   set_feature(key, on)  the Owner (2-step) turns one part on or off; audit-logged.
--   private.feature_on(branch, key)  what the server checks before doing anything of a part.

alter table public.branches
  add column features jsonb not null default '{}'
    check (jsonb_typeof(features) = 'object');

create function private.feature_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['ownClockIn', 'heldSales', 'reports', 'physicalCount', 'saleCorrections',
    'credit', 'payroll'];
$$;

create function private.feature_on(p_branch text, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (b.features ->> p_key)::boolean from public.branches b where b.id = p_branch), false);
$$;

create function private.set_feature(p_key text, p_on boolean, p_device_tag text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_was boolean;
  v_features jsonb;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_key is null or not (p_key = any (private.feature_keys())) or p_on is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_was := private.feature_on(v_branch, p_key);
  if v_was = p_on then
    select b.features into v_features from public.branches b where b.id = v_branch;
    return v_features;
  end if;

  update public.branches b
  set features = case when p_on then b.features || jsonb_build_object(p_key, true)
    else b.features - p_key end
  where b.id = v_branch
  returning b.features into v_features;

  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_branch, 'branch.setFeature', v_uid, private.valid_device_tag(p_device_tag), 'branch', v_branch,
    jsonb_build_object(p_key, v_was), jsonb_build_object(p_key, p_on));
  return v_features;
end;
$$;

create function public.set_feature(p_key text, p_on boolean, p_device_tag text default null)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select private.set_feature(p_key, p_on, p_device_tag); $$;

revoke execute on function private.feature_keys() from public, anon;
grant execute on function private.feature_keys() to authenticated;
revoke execute on function private.feature_on(text, text) from public, anon;
grant execute on function private.feature_on(text, text) to authenticated;
revoke execute on function private.set_feature(text, boolean, text) from public, anon;
grant execute on function private.set_feature(text, boolean, text) to authenticated;
revoke execute on function public.set_feature(text, boolean, text) from public, anon;
grant execute on function public.set_feature(text, boolean, text) to authenticated;
