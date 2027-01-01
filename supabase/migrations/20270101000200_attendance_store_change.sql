-- ATT-17, AUTH-07: the Admin corrects a wrong store for a new person, and My vale says how much was given.

-- A wrong store picked when adding someone: changed only while nothing is kept about them, because days,
-- requests, vale and payslips belong to the store they were made in. The role is never changed.
create function private.set_person_place(p_user uuid, p_place uuid, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_person public.profiles;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  -- Locked, so a clock-in on its way is either seen below or waits for the new store.
  select * into v_person from public.profiles p where p.id = p_user and p.branch_id = v_branch for update;
  if v_person.id is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if v_person.role <> 'attendance' or (p_place is not null and not exists (
    select 1 from public.work_places w where w.id = p_place and w.branch_id = v_branch
  )) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_person.place_id is not distinct from p_place then
    return;
  end if;
  if exists (select 1 from public.attendance a where a.user_id = p_user)
    or exists (select 1 from public.approval_requests r where r.requested_by = p_user)
    or exists (select 1 from public.cash_advances c where c.user_id = p_user)
    or exists (select 1 from public.payslips s where s.user_id = p_user)
  then
    raise exception 'has_records' using errcode = 'P0001';
  end if;

  update public.profiles p set place_id = p_place where p.id = p_user;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_branch, 'user.setPlace', v_uid, private.valid_device_tag(p_device_tag), 'user', p_user::text,
    jsonb_build_object('store', (select w.name from public.work_places w where w.id = v_person.place_id)),
    jsonb_build_object('store', (select w.name from public.work_places w where w.id = p_place)));
end;
$$;

create function public.set_person_place(p_user uuid, p_place uuid, p_device_tag text default null)
returns void language sql set search_path = ''
as $$ select private.set_person_place(p_user, p_place, p_device_tag); $$;

revoke execute on function private.set_person_place(uuid, uuid, text), public.set_person_place(uuid, uuid, text)
  from public, anon;
grant execute on function private.set_person_place(uuid, uuid, text), public.set_person_place(uuid, uuid, text)
  to authenticated;

-- What they still owe, newest first: the date, the note, the amount given, what is left, and how it is taken off.
create or replace function private.my_vale()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not private.is_attendance() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'left', coalesce(sum(v.left_amount), 0),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'note', v.note, 'givenOn', v.given_on, 'amount', v.amount, 'left', v.left_amount, 'perRun', v.per_run
      ) order by v.given_on desc, v.created_at desc, v.id), '[]'::jsonb)
    )
    from (
      select a.*, private.advance_left(a.id) as left_amount
      from public.cash_advances a where a.user_id = v_uid and a.cancelled_at is null
    ) v
    where v.left_amount > 0
  );
end;
$$;
