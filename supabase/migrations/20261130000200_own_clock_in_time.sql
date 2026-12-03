-- ATT-08, behind the "ownClockIn" switch (the owner's decision of Nov 29, 2026): the Owner
-- gives a staff member their own latest time in, which replaces the store's morning time for
-- that person only. With the switch off, every clock-in uses the store's time as before, even
-- if a time was saved earlier. Additive: profiles.clock_in_override already exists.

create or replace function private.attendance_rules(p_branch text, p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'latestIn', private.minutes_of(case when private.feature_on(p_branch, 'ownClockIn')
      then coalesce(pr.clock_in_override, b.morning_clock_in) else b.morning_clock_in end),
    'ownTime', private.feature_on(p_branch, 'ownClockIn') and pr.clock_in_override is not null,
    'afternoonStart', private.minutes_of(b.afternoon_clock_in),
    'graceMinutes', b.grace_minutes,
    'afternoonLine', private.minutes_of(b.afternoon_line),
    'morningOutLine', private.minutes_of(b.morning_out_line),
    'earliestOut', private.minutes_of(b.earliest_out),
    'afternoonCredit', b.afternoon_day_credit,
    'lateRule', b.late_deduction,
    'lateFlat', b.late_penalty,
    'paidMinutesPerDay', b.paid_minutes_per_day
  )
  from public.branches b
  join public.profiles pr on pr.id = p_user
  where b.id = p_branch;
$$;

-- p_time "HH:MM", or null to go back to the store's time. Applies from the next clock-in
-- (ATT-09): days already recorded keep the rules they were made with.
create function private.set_own_clock_in(p_user uuid, p_time text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_person public.profiles;
  v_time time;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(v_branch, 'ownClockIn') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  select * into v_person from public.profiles p where p.id = p_user and p.branch_id = v_branch;
  if v_person.id is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if v_person.role = 'owner' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_time is not null then
    if p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_time := p_time::time;
    -- A morning time: before the afternoon line, like the store's own (branches_attendance_lines).
    if v_time >= (select b.afternoon_line from public.branches b where b.id = v_branch) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end if;
  if v_person.clock_in_override is not distinct from v_time then
    return;
  end if;

  update public.profiles p set clock_in_override = v_time where p.id = p_user;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_branch, 'user.setOwnClockIn', v_uid, private.valid_device_tag(p_device_tag), 'user', p_user::text,
    jsonb_build_object('clockIn', to_char(v_person.clock_in_override, 'HH24:MI')),
    jsonb_build_object('clockIn', to_char(v_time, 'HH24:MI')));
end;
$$;

create function public.set_own_clock_in(p_user uuid, p_time text, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.set_own_clock_in(p_user, p_time, p_device_tag); $$;

revoke execute on function private.set_own_clock_in(uuid, text, text) from public, anon;
grant execute on function private.set_own_clock_in(uuid, text, text) to authenticated;
revoke execute on function public.set_own_clock_in(uuid, text, text) from public, anon;
grant execute on function public.set_own_clock_in(uuid, text, text) to authenticated;
