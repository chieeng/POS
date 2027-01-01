-- AUTH-07, ATT-17, PAY-10 (the decision of Jan 1, 2027): the Attendance role and a second store.
-- The role clocks in and out, asks for a fix and reads its own vale; nothing else. The second store is
-- a work place inside the same branch: its own location, hours and late rules, and its own pay runs.
-- No work place (null) is the main store, so every person, day and pay run made before stays as it was.

-- ---- The second store ------------------------------------------------------------------------------

create table public.work_places (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  store_lat double precision check (store_lat between -90 and 90),
  store_lng double precision check (store_lng between -180 and 180),
  radius_m integer not null default 100 check (radius_m between 10 and 2000),
  morning_clock_in time not null default '08:00',
  afternoon_clock_in time not null default '13:00',
  afternoon_line time not null default '12:00',
  morning_out_line time not null default '15:00',
  earliest_out time not null default '18:00',
  grace_minutes integer not null default 15 check (grace_minutes between 0 and 120),
  late_deduction text not null default 'none' check (late_deduction in ('none', 'minutes', 'flat')),
  late_penalty numeric(12, 2) not null default 0 check (late_penalty between 0 and 10000),
  afternoon_day_credit numeric(2, 1) not null default 0.5 check (afternoon_day_credit in (0.5, 1)),
  paid_minutes_per_day integer not null default 480 check (paid_minutes_per_day between 60 and 1440),
  created_at timestamptz not null default now(),
  constraint work_places_location_complete check ((store_lat is null) = (store_lng is null)),
  constraint work_places_lines check (morning_clock_in < afternoon_line and afternoon_line <= afternoon_clock_in
    and afternoon_clock_in < morning_out_line and morning_out_line <= earliest_out)
);
create unique index work_places_branch_name on public.work_places (branch_id, lower(name));

alter table public.work_places enable row level security;
revoke all on public.work_places from anon, authenticated, service_role;
grant select on public.work_places to authenticated;
create policy work_places_select_owner on public.work_places for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));

-- ---- The role -----------------------------------------------------------------------------------------

alter table public.profiles add column place_id uuid references public.work_places (id);
alter table public.profiles alter column user_code drop not null;
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner', 'special_sales', 'sales', 'viewer', 'attendance'));
-- The code starts a receipt number, and this role never sells. Everyone else works in the main store.
alter table public.profiles add constraint profiles_attendance_code
  check ((role = 'attendance') = (user_code is null));
alter table public.profiles add constraint profiles_attendance_place
  check (place_id is null or role = 'attendance');

-- Not in has_access(): what this role may use names it, one by one.
create function private.is_attendance()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active() and coalesce(private."current_role"() = 'attendance', false);
$$;

-- Where a person works: null is the main store.
create function private.place_of(p_user uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select pr.place_id from public.profiles pr where pr.id = p_user;
$$;

create or replace function private.can_clock()
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.is_attendance() or (private.has_access() and (
    not private.is_owner()
    or exists (select 1 from public.branches b where b.id = private.current_branch() and b.owner_clocks_in)
  ));
$$;

create or replace function private.record_sign_in(p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text;
begin
  if v_uid is null or not (private.has_access() or private.is_viewer() or private.is_attendance()) then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select p.branch_id into v_branch from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id)
  values (
    v_branch, 'auth.signIn', v_uid, private.valid_device_tag(p_device_tag), 'user', v_uid::text
  );
end;
$$;

alter policy devices_select_own on public.devices
  using (((select private.has_access()) or (select private.is_viewer()) or (select private.is_attendance()))
    and user_id = (select auth.uid()));
alter policy devices_insert_own on public.devices
  with check (((select private.has_access()) or (select private.is_viewer()) or (select private.is_attendance()))
    and user_id = (select auth.uid()));
alter policy devices_update_own on public.devices
  using (((select private.has_access()) or (select private.is_viewer()) or (select private.is_attendance()))
    and user_id = (select auth.uid()))
  with check (((select private.has_access()) or (select private.is_viewer()) or (select private.is_attendance()))
    and user_id = (select auth.uid()));

-- ---- The account: made by the Admin, and never changed into or out of ---------------------------------

create or replace function public.admin_set_role(p_actor uuid, p_user_id uuid, p_role text, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.owner_branch(p_actor);
  v_user public.profiles;
begin
  -- The store must never lose its only Admin by accident.
  if p_actor = p_user_id then
    raise exception 'self_forbidden' using errcode = 'P0001';
  end if;
  if p_role is null or p_role not in ('owner', 'special_sales', 'sales', 'viewer', 'attendance') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into v_user from public.profiles p
  where p.id = p_user_id and p.branch_id = v_branch
  for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if not v_user.active then
    raise exception 'account_off' using errcode = 'P0001';
  end if;
  if v_user.role = p_role then
    return;
  end if;
  if 'viewer' in (v_user.role, p_role) or 'attendance' in (v_user.role, p_role) then
    raise exception 'role_fixed' using errcode = 'P0001';
  end if;

  update public.profiles p set role = p_role where p.id = p_user_id;
  perform private.end_sessions(p_user_id);

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (
    v_branch, 'user.setRole', p_actor, private.valid_device_tag(p_device_tag), 'user',
    p_user_id::text,
    jsonb_build_object('role', v_user.role), jsonb_build_object('role', p_role)
  );
end;
$$;

drop function public.admin_create_profile(uuid, uuid, text, text, text, text, text);
create function public.admin_create_profile(p_actor uuid, p_user_id uuid, p_email text, p_display_name text, p_role text, p_user_code text, p_device_tag text default null, p_place_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.owner_branch(p_actor);
begin
  if p_place_id is not null and not exists (
    select 1 from public.work_places w where w.id = p_place_id and w.branch_id = v_branch
  ) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  begin
    insert into public.profiles (id, display_name, email, role, user_code, branch_id, active, place_id)
    values (p_user_id, p_display_name, p_email, p_role, p_user_code, v_branch, true, p_place_id);
  exception
    when unique_violation then
      raise exception 'user_code_taken' using errcode = '23505';
    when check_violation then
      raise exception 'invalid_input' using errcode = '22023';
  end;

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (
    v_branch, 'user.create', p_actor, private.valid_device_tag(p_device_tag), 'user',
    p_user_id::text,
    jsonb_build_object(
      'email', p_email, 'displayName', p_display_name, 'role', p_role, 'userCode', p_user_code
    ) || case when p_place_id is null then '{}'::jsonb
      else jsonb_build_object('store', (select w.name from public.work_places w where w.id = p_place_id)) end
  );
end;
$$;

revoke execute on function public.admin_create_profile(uuid, uuid, text, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.admin_create_profile(uuid, uuid, text, text, text, text, text, uuid) to service_role;

-- ---- The Admin sets the second store ---------------------------------------------------------------------

-- Adds a store (p_id null) or changes one. A new one starts with the main store's hours and late rules.
create function private.save_work_place(p_id uuid, p_changes jsonb, p_device_tag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_times constant text[] := array['morning_clock_in', 'afternoon_clock_in', 'afternoon_line', 'morning_out_line', 'earliest_out'];
  v_whole constant text[] := array['radius_m', 'grace_minutes', 'paid_minutes_per_day'];
  v_numbers constant text[] := array['store_lat', 'store_lng', 'late_penalty', 'afternoon_day_credit'];
  v_allowed constant text[] := array['name', 'late_deduction'] || v_times || v_whole || v_numbers;
  v_old public.work_places;
  v_new public.work_places;
  v_before jsonb := '{}';
  v_after jsonb := '{}';
  v_key text;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_changes) c
    where c.key <> all (v_allowed)
      -- Only the location may be emptied.
      or (c.value = 'null' and c.key not in ('store_lat', 'store_lng'))
      or (c.key in ('name', 'late_deduction') and jsonb_typeof(c.value) <> 'string')
      or (c.key = any (v_times) and (c.value #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      or (c.key = any (v_whole || v_numbers) and jsonb_typeof(c.value) not in ('number', 'null'))
      or (c.key = any (v_whole) and (c.value #>> '{}') !~ '^[0-9]{1,6}$')
      or (c.key = 'late_penalty' and (c.value #>> '{}') !~ '^[0-9]{1,6}([.][0-9]{1,2})?$')
  ) or (p_changes ? 'name' and btrim(p_changes ->> 'name') = '') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_id is null then
    select gen_random_uuid(), b.id, null, null, null, 100, b.morning_clock_in, b.afternoon_clock_in, b.afternoon_line,
      b.morning_out_line, b.earliest_out, b.grace_minutes, b.late_deduction, b.late_penalty,
      b.afternoon_day_credit, b.paid_minutes_per_day, now()
    into v_old from public.branches b where b.id = v_branch;
  else
    select * into v_old from public.work_places w where w.id = p_id and w.branch_id = v_branch for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
  end if;
  v_new := jsonb_populate_record(v_old, p_changes);
  v_new.name := btrim(v_new.name);

  if p_id is null then
    insert into public.work_places select v_new.*;
  else
    update public.work_places w set
      name = v_new.name, store_lat = v_new.store_lat, store_lng = v_new.store_lng, radius_m = v_new.radius_m,
      morning_clock_in = v_new.morning_clock_in, afternoon_clock_in = v_new.afternoon_clock_in,
      afternoon_line = v_new.afternoon_line, morning_out_line = v_new.morning_out_line,
      earliest_out = v_new.earliest_out, grace_minutes = v_new.grace_minutes,
      late_deduction = v_new.late_deduction, late_penalty = v_new.late_penalty,
      afternoon_day_credit = v_new.afternoon_day_credit, paid_minutes_per_day = v_new.paid_minutes_per_day
    where w.id = p_id;
  end if;

  foreach v_key in array v_allowed loop
    if p_id is null or (to_jsonb(v_old) -> v_key) is distinct from (to_jsonb(v_new) -> v_key) then
      v_before := v_before || jsonb_build_object(v_key, to_jsonb(v_old) -> v_key);
      v_after := v_after || jsonb_build_object(v_key, to_jsonb(v_new) -> v_key);
    end if;
  end loop;
  if v_after <> '{}' then
    insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
    values (v_branch, case when p_id is null then 'place.create' else 'place.update' end, v_uid,
      private.valid_device_tag(p_device_tag), 'work_place', v_new.id::text,
      case when p_id is not null then v_before end, v_after || jsonb_build_object('store', v_new.name));
  end if;
  return v_new.id;
exception
  when unique_violation then
    raise exception 'name_taken' using errcode = '23505';
  when invalid_text_representation or numeric_value_out_of_range or check_violation
    or not_null_violation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

create function public.save_work_place(p_id uuid, p_changes jsonb, p_device_tag text default null)
returns uuid language sql set search_path = ''
as $$ select private.save_work_place(p_id, p_changes, p_device_tag); $$;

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

-- ---- A day follows the store the person works in ----------------------------------------------------------

create or replace function private.attendance_rules(p_branch text, p_user uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'latestIn', private.minutes_of(case when private.feature_on(p_branch, 'ownClockIn')
      then coalesce(pr.clock_in_override, s.morning_clock_in) else s.morning_clock_in end),
    'ownTime', private.feature_on(p_branch, 'ownClockIn') and pr.clock_in_override is not null,
    'afternoonStart', private.minutes_of(s.afternoon_clock_in),
    'graceMinutes', s.grace_minutes,
    'afternoonLine', private.minutes_of(s.afternoon_line),
    'morningOutLine', private.minutes_of(s.morning_out_line),
    'earliestOut', private.minutes_of(s.earliest_out),
    'afternoonCredit', s.afternoon_day_credit,
    'lateRule', s.late_deduction,
    'lateFlat', s.late_penalty,
    'paidMinutesPerDay', s.paid_minutes_per_day
  )
  from public.profiles pr
  join lateral (
    select b.morning_clock_in, b.afternoon_clock_in, b.grace_minutes, b.afternoon_line, b.morning_out_line,
      b.earliest_out, b.afternoon_day_credit, b.late_deduction, b.late_penalty, b.paid_minutes_per_day
    from public.branches b where b.id = p_branch and pr.place_id is null
    union all
    select w.morning_clock_in, w.afternoon_clock_in, w.grace_minutes, w.afternoon_line, w.morning_out_line,
      w.earliest_out, w.afternoon_day_credit, w.late_deduction, w.late_penalty, w.paid_minutes_per_day
    from public.work_places w where w.id = pr.place_id and w.branch_id = p_branch
  ) s on true
  where pr.id = p_user;
$$;

drop function private.check_location(text, double precision, double precision, double precision);
create function private.check_location(p_branch text, p_lat double precision, p_lng double precision, p_accuracy double precision,
  p_user uuid default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_place uuid := private.place_of(p_user);
  v_b record;
  v_distance integer;
begin
  if v_place is null then
    select b.store_lat, b.store_lng, b.radius_m into v_b from public.branches b where b.id = p_branch;
  else
    select w.store_lat, w.store_lng, w.radius_m into v_b from public.work_places w where w.id = v_place;
  end if;
  if v_b.store_lat is null then
    return jsonb_build_object('location', 'not_set', 'distance', null, 'flag', 'store_location_not_set');
  end if;
  if p_lat is null or p_lng is null then
    return jsonb_build_object('location', 'not_verified', 'distance', null, 'flag', 'location_not_read');
  end if;
  v_distance := private.distance_m(v_b.store_lat, v_b.store_lng, p_lat, p_lng);
  -- Certainly outside, however poor the reading.
  if p_accuracy is not null and v_distance - p_accuracy > v_b.radius_m then
    raise exception 'outside_radius' using errcode = 'P0001', detail = v_distance::text;
  end if;
  if p_accuracy is null or p_accuracy > v_b.radius_m then
    return jsonb_build_object('location', 'not_verified', 'distance', v_distance, 'flag', 'location_not_verified');
  end if;
  if v_distance > v_b.radius_m then
    raise exception 'outside_radius' using errcode = 'P0001', detail = v_distance::text;
  end if;
  return jsonb_build_object('location', 'ok', 'distance', v_distance, 'flag', null);
end;
$$;

-- The Attendance role is never told what a late day costs: these leave every answer it gets. The day
-- itself keeps them for payroll.
create function private.attendance_reply(p_row public.attendance)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when private.is_attendance()
    then to_jsonb(p_row) || jsonb_build_object('rules', p_row.rules - 'lateRule' - 'lateFlat' - 'paidMinutesPerDay')
    else to_jsonb(p_row) end;
$$;

create or replace function private.clock_in(p jsonb, p_device_tag text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_client uuid;
  v_time jsonb;
  v_at timestamptz;
  v_day date;
  v_loc jsonb;
  v_rules jsonb;
  v_result jsonb;
  v_flags text[] := '{}';
  v_row public.attendance;
  v_mark public.attendance;
begin
  if v_uid is null or not private.can_clock() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  begin
    v_client := (p ->> 'clientId')::uuid;
  exception when others then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_client is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- The same clock-in sent twice (outbox retry): the record as it is.
  select * into v_row from public.attendance a where a.user_id = v_uid and a.in_client_id = v_client;
  if found then
    return private.attendance_reply(v_row);
  end if;

  v_time := private.event_time(nullif(p ->> 'deviceAt', '')::timestamptz);
  v_at := (v_time ->> 'at')::timestamptz;
  v_day := (v_at at time zone 'Asia/Manila')::date;
  select * into v_mark from public.attendance a
  where a.user_id = v_uid and a.work_date = v_day
  for update;
  if found and v_mark.kind = 'worked' then
    raise exception 'already_clocked_in' using errcode = '23505';
  end if;
  v_loc := private.check_location(v_branch, (p ->> 'lat')::double precision,
    (p ->> 'lng')::double precision, (p ->> 'accuracy')::double precision, v_uid);
  v_rules := private.attendance_rules(v_branch, v_uid);
  v_result := private.attendance_day(v_rules, private.minutes_on(v_at, v_day), null);
  if v_loc ->> 'flag' is not null then v_flags := v_flags || (v_loc ->> 'flag'); end if;
  if v_time ->> 'flag' is not null then v_flags := v_flags || (v_time ->> 'flag'); end if;

  if v_mark.id is not null then
    -- Marked Absent or Rest day: the time in replaces the mark, which stays in the audit log.
    insert into public.audit_logs
      (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
    values (
      v_branch, 'attendance.mark', v_uid, private.valid_device_tag(p_device_tag), 'attendance',
      private.day_key(v_uid, v_day)::text,
      jsonb_build_object('kind', v_mark.kind),
      jsonb_build_object('name', v_mark.user_name, 'day', v_day, 'kind', 'replaced', 'was', v_mark.kind),
      v_mark.note
    );
    delete from public.attendance a where a.id = v_mark.id;
  end if;

  insert into public.attendance
    (branch_id, user_id, user_name, work_date, in_at, in_device_at, in_server_at, in_client_id,
     in_lat, in_lng, in_accuracy_m, in_distance_m, in_location, start_type, late_minutes,
     flags, rules)
  values (
    v_branch, v_uid, (select pr.display_name from public.profiles pr where pr.id = v_uid), v_day,
    v_at, nullif(p ->> 'deviceAt', '')::timestamptz, now(), v_client,
    (p ->> 'lat')::double precision, (p ->> 'lng')::double precision,
    (p ->> 'accuracy')::double precision, (v_loc ->> 'distance')::integer, v_loc ->> 'location',
    v_result ->> 'startType', (v_result ->> 'lateMinutes')::integer, v_flags, v_rules
  )
  returning * into v_row;
  return private.attendance_reply(v_row);
end;
$$;

create or replace function private.clock_out(p jsonb, p_device_tag text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_client uuid;
  v_time jsonb;
  v_at timestamptz;
  v_loc jsonb;
  v_result jsonb;
  v_flags text[];
  v_row public.attendance;
begin
  if v_uid is null or not private.can_clock() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  begin
    v_client := (p ->> 'clientId')::uuid;
  exception when others then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_client is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.attendance a where a.user_id = v_uid and a.out_client_id = v_client;
  if found then
    return private.attendance_reply(v_row);
  end if;

  v_time := private.event_time(nullif(p ->> 'deviceAt', '')::timestamptz);
  v_at := (v_time ->> 'at')::timestamptz;
  select * into v_row from public.attendance a
  where a.user_id = v_uid and a.work_date = private.day_to_close(v_uid, v_at)
  for update;
  if not found then
    raise exception 'not_clocked_in' using errcode = 'P0002';
  end if;
  if v_row.out_at is not null then
    raise exception 'already_clocked_out' using errcode = '23505';
  end if;
  if v_at <= v_row.in_at then
    raise exception 'out_before_in' using errcode = '22023';
  end if;
  v_loc := private.check_location(v_branch, (p ->> 'lat')::double precision,
    (p ->> 'lng')::double precision, (p ->> 'accuracy')::double precision, v_uid);
  v_result := private.attendance_day(v_row.rules,
    private.minutes_on(v_row.in_at, v_row.work_date), private.minutes_on(v_at, v_row.work_date));
  v_flags := v_row.flags;
  if v_loc ->> 'flag' is not null and not (v_loc ->> 'flag' = any (v_flags)) then
    v_flags := v_flags || (v_loc ->> 'flag');
  end if;
  if v_time ->> 'flag' is not null and not (v_time ->> 'flag' = any (v_flags)) then
    v_flags := v_flags || (v_time ->> 'flag');
  end if;

  update public.attendance a set
    out_at = v_at, out_device_at = nullif(p ->> 'deviceAt', '')::timestamptz,
    out_server_at = now(), out_client_id = v_client,
    out_lat = (p ->> 'lat')::double precision, out_lng = (p ->> 'lng')::double precision,
    out_accuracy_m = (p ->> 'accuracy')::double precision,
    out_distance_m = (v_loc ->> 'distance')::integer, out_location = v_loc ->> 'location',
    day_type = v_result ->> 'dayType', day_credit = (v_result ->> 'dayCredit')::numeric,
    early_minutes = (v_result ->> 'earlyMinutes')::integer,
    overtime_minutes = (v_result ->> 'overtimeMinutes')::integer,
    flags = v_flags, updated_at = now()
  where a.id = v_row.id
  returning * into v_row;
  return private.attendance_reply(v_row);
end;
$$;

create or replace function private.attendance_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_today date := private.manila_today();
  v_place public.work_places;
  v_rules jsonb := private.attendance_rules(v_branch, v_uid);
begin
  if v_uid is null or not (private.has_access() or private.is_attendance()) then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select w.* into v_place from public.work_places w where w.id = private.place_of(v_uid);
  if private.is_attendance() then
    v_rules := v_rules - 'lateRule' - 'lateFlat' - 'paidMinutesPerDay';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'canClock', private.can_clock(),
    'record', (select private.attendance_reply(a) from public.attendance a where a.user_id = v_uid and a.work_date = v_today),
    'rules', v_rules,
    -- The second store's name; null in the main store.
    'store', v_place.name,
    'idleLockMinutes', (select b.idle_lock_minutes from public.branches b where b.id = v_branch),
    'storeLocationSet', case when v_place.id is not null then v_place.store_lat is not null
      else exists (select 1 from public.branches b where b.id = v_branch and b.store_lat is not null) end,
    -- The person's own first worked day: no day before it is their "absent".
    'firstIn', (select min(a.work_date) from public.attendance a where a.user_id = v_uid and a.kind = 'worked'),
    'restWeekday', (select pr.rest_weekday from public.profiles pr where pr.id = v_uid),
    'since', (select (pr.created_at at time zone 'Asia/Manila')::date from public.profiles pr where pr.id = v_uid)
  );
end;
$$;

create or replace function private.request_attendance_fix(p_day date, p_in time without time zone, p_out time without time zone, p_reason text, p_device_tag text DEFAULT NULL::text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.approval_requests;
  v_now jsonb;
  v_in timestamptz;
  v_out timestamptz;
begin
  if v_uid is null or not private.can_clock() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_day is null or p_day > private.manila_today() or (p_in is null and p_out is null) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_day < private.manila_today() - 30 then
    raise exception 'too_old' using errcode = '22023';
  end if;
  if private.is_future(p_day, p_in) or private.is_future(p_day, p_out) then
    raise exception 'future_time' using errcode = '22023';
  end if;
  v_now := private.day_now(v_uid, p_day);
  v_in := coalesce(private.at_on(p_day, p_in), (v_now ->> 'in')::timestamptz);
  v_out := coalesce(private.at_on(p_day, p_out), (v_now ->> 'out')::timestamptz);
  if v_in is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_out is not null and v_out <= v_in then
    raise exception 'out_before_in' using errcode = '22023';
  end if;
  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (
      private.current_branch(), 'attendance_fix', 'attendance', private.day_key(v_uid, p_day),
      jsonb_build_object('day', v_now),
      jsonb_build_object(
        'workDate', p_day, 'in', p_in, 'out', p_out,
        'label', (select pr.display_name from public.profiles pr where pr.id = v_uid) || ', '
          || to_char(p_day, 'Mon FMDD')
      ) || coalesce((
        -- The Admin sees which store; the main store has no name here.
        select jsonb_build_object('store', w.name) from public.work_places w where w.id = private.place_of(v_uid)
      ), '{}'),
      private.catalog_text(p_reason, 200, true), v_uid
    )
    returning * into v_row;
  exception
    when unique_violation then
      raise exception 'request_pending' using errcode = '23505';
  end;
  perform private.log_approval('approval.request', v_row, p_device_tag);
  return v_row.id;
end;
$$;

create or replace function private.withdraw_request(p_id uuid, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.approval_requests;
begin
  if v_uid is null or not (private.has_access() or private.is_attendance()) then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select * into v_row from public.approval_requests r
  where r.id = p_id and r.requested_by = v_uid
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'request_closed' using errcode = '22023';
  end if;

  update public.approval_requests r
  set status = 'withdrawn', decided_by = v_uid, decided_at = now()
  where r.id = p_id
  returning * into v_row;
  perform private.log_approval('approval.withdraw', v_row, p_device_tag);
end;
$$;

create or replace function private.report_unsent(p_item_id uuid, p_kind text, p_error text, p_made_at timestamp with time zone, p_payload jsonb, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text;
begin
  if v_uid is null or not coalesce(
    private.has_access() or (private.is_attendance() and p_kind in ('clock_in', 'clock_out')), false
  ) then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_item_id is null
    or p_kind is null or p_kind not in ('sale', 'clock_in', 'clock_out')
    or p_error is null or char_length(p_error) not between 1 and 200
    or p_made_at is null or p_made_at > now() + interval '1 day'
    or p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or octet_length(p_payload::text) > 20000
  then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_branch := private.current_branch();

  -- Logged once per item, whoever sends the report again.
  if exists (
    select 1 from public.audit_logs a
    where a.branch_id = v_branch and a.action = 'outbox.rejected'
      and a.target_id = p_item_id::text
  ) then
    return;
  end if;

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_branch,
    'outbox.rejected',
    v_uid,
    private.valid_device_tag(p_device_tag),
    p_kind,
    p_item_id::text,
    jsonb_build_object('kind', p_kind, 'madeAt', p_made_at, 'entry', p_payload),
    p_error
  );
end;
$$;

create or replace function private.resolved_unsent(p_item_ids uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (private.has_access() or private.is_attendance()) then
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

create or replace function private.set_own_clock_in(p_user uuid, p_time text, p_device_tag text DEFAULT NULL::text)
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
  if v_person.role in ('owner', 'viewer') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_time is not null then
    if p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_time := p_time::time;
    -- A morning time: before the afternoon line, like the store's own (branches_attendance_lines).
    if v_time >= coalesce(
      (select w.afternoon_line from public.work_places w where w.id = v_person.place_id),
      (select b.afternoon_line from public.branches b where b.id = v_branch)
    ) then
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

-- ---- What the role reads: its own days and its own vale -------------------------------------------------

-- Their days from..to and their fix requests for those days. The tables themselves stay closed to them.
create function private.my_attendance(p_from date, p_to date)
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
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 62 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'days', coalesce((
      select jsonb_agg(private.attendance_reply(a) order by a.work_date)
      from public.attendance a where a.user_id = v_uid and a.work_date between p_from and p_to
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(to_jsonb(r) - 'branch_id' order by r.created_at desc)
      from public.approval_requests r
      where r.requested_by = v_uid and r.type = 'attendance_fix'
        and (r.after ->> 'workDate')::date between p_from and p_to
    ), '[]'::jsonb)
  );
end;
$$;

-- What they still owe, newest first: the date, the note, what is left, and how it is taken off.
create function private.my_vale()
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
        'id', v.id, 'note', v.note, 'givenOn', v.given_on, 'left', v.left_amount, 'perRun', v.per_run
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

create function public.my_attendance(p_from date, p_to date)
returns jsonb language sql stable set search_path = ''
as $$ select private.my_attendance(p_from, p_to); $$;

create function public.my_vale()
returns jsonb language sql stable set search_path = ''
as $$ select private.my_vale(); $$;

-- ---- The view-only Owner's Staff page: the main store only -------------------------------------------------

create or replace function private.staff_days(p_branch text, p_from date, p_to date, p_user uuid DEFAULT NULL::uuid)
returns TABLE(user_id uuid, name text, day date, state text, in_at timestamp with time zone, out_at timestamp with time zone, late_minutes integer)
language sql
stable
set search_path = ''
as $$
  with people as (
    select pr.id, pr.display_name, pr.rest_weekday,
      pr.active and pr.role in ('sales', 'special_sales', 'attendance') as staff,
      (pr.created_at at time zone 'Asia/Manila')::date as since,
      (select min(a.work_date) from public.attendance a where a.user_id = pr.id and a.kind = 'worked') as first_in
    from public.profiles pr
    where pr.branch_id = p_branch and pr.role <> 'viewer' and pr.place_id is null
      and (p_user is null or pr.id = p_user)
  )
  select p.id, p.display_name, d.day::date,
    case
      when a.kind <> 'worked' then a.kind
      when a.out_at is not null then 'done'
      when a.id is not null then case when d.day < private.manila_today() then 'no_out' else 'in' end
      when not p.staff or d.day > private.manila_today() or d.day < p.since then 'none'
      when d.day < private.manila_today() and (p.first_in is null or d.day < p.first_in) then 'none'
      when p.rest_weekday = extract(dow from d.day) then 'rest'
      when d.day = private.manila_today() then 'not_in'
      else 'absent'
    end,
    a.in_at, a.out_at, coalesce(a.late_minutes, 0)
  from people p
  cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d (day)
  left join public.attendance a on a.user_id = p.id and a.work_date = d.day::date;
$$;

create or replace function private.viewer_person(p_user uuid, p_range text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
  v_from date := private.viewer_from(p_range);
  v_today date := private.manila_today();
  v_name text;
begin
  select pr.display_name into v_name from public.profiles pr
  where pr.id = p_user and pr.branch_id = v_branch and pr.role <> 'viewer' and pr.place_id is null;
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return (
    with days as (
      select d.day, d.state, d.in_at, d.out_at, d.late_minutes, n.count, n.amount
      from private.staff_days(v_branch, v_from, v_today, p_user) d
      left join (
        select x.day, sum(x.sales) as count, sum(x.amount) as amount
        from private.net_sales(v_branch, v_from::timestamp at time zone 'Asia/Manila',
          (v_today + 1)::timestamp at time zone 'Asia/Manila') x
        where x.user_id = p_user
        group by x.day
      ) n on n.day = d.day
    )
    select jsonb_build_object(
      'today', v_today, 'from', v_from, 'to', v_today, 'name', v_name,
      'sales', coalesce(sum(d.amount), 0), 'count', coalesce(sum(d.count), 0),
      'daysIn', count(*) filter (where d.state in ('in', 'done', 'no_out')),
      'late', count(*) filter (where d.late_minutes > 0),
      'absent', count(*) filter (where d.state = 'absent'),
      'days', coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day, 'state', d.state, 'in', d.in_at, 'out', d.out_at, 'lateMinutes', d.late_minutes,
        'sales', coalesce(d.amount, 0)
      ) order by d.day desc) filter (where d.state <> 'none' or d.amount is not null), '[]'::jsonb)
    )
    from days d
  );
end;
$$;

-- ---- Pay runs: one store each -----------------------------------------------------------------------------------

alter table public.payslips drop constraint payslips_role_check;
alter table public.payslips add constraint payslips_role_check check (role in ('sales', 'special_sales', 'attendance'));
alter table public.payroll_runs add column place_id uuid references public.work_places (id);
drop index public.payroll_runs_one_draft;
create unique index payroll_runs_one_draft on public.payroll_runs (branch_id, place_id) nulls not distinct
  where status = 'draft';

create or replace function private.payroll_staff_name(p_branch text, p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select pr.display_name into v_name from public.profiles pr
  where pr.id = p_user and pr.branch_id = p_branch and pr.role in ('sales', 'special_sales', 'attendance');
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_name;
end;
$$;

create or replace function private.draft_payslips(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_person record;
  v_slip uuid;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run for update;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;

  for v_person in
    select pr.id, pr.display_name, pr.role, rate.daily_rate,
      coalesce(d.whole_days, 0) as whole_days, coalesce(d.half_days, 0) as half_days,
      coalesce(d.day_credit, 0) as day_credit, coalesce(d.open_days, 0) as open_days,
      coalesce(d.late_days, 0) as late_days, coalesce(d.late_minutes, 0) as late_minutes,
      coalesce(d.overtime_minutes, 0) as overtime_minutes,
      coalesce(d.late_flat, 0) as late_flat, coalesce(d.late_by_minutes, 0) as late_by_minutes
    from public.profiles pr
    left join public.pay_rates rt on rt.user_id = pr.id
    left join public.payslips old on old.run_id = p_run and old.user_id = pr.id
    cross join lateral (select case when v_run.reopened_at is not null
      then coalesce(old.daily_rate, rt.daily_rate) else rt.daily_rate end as daily_rate) rate
    left join lateral (
      select
        count(*) filter (where a.out_at is not null and a.day_credit = 1) as whole_days,
        count(*) filter (where a.out_at is not null and a.day_credit = 0.5) as half_days,
        coalesce(sum(a.day_credit) filter (where a.out_at is not null), 0) as day_credit,
        count(*) filter (where a.out_at is null) as open_days,
        count(*) filter (where a.out_at is not null and a.late_minutes > 0) as late_days,
        coalesce(sum(a.late_minutes) filter (where a.out_at is not null), 0) as late_minutes,
        coalesce(sum(a.overtime_minutes) filter (where a.out_at is not null), 0) as overtime_minutes,
        coalesce(sum((a.rules ->> 'lateFlat')::numeric) filter (where a.out_at is not null
          and a.late_minutes > 0 and a.rules ->> 'lateRule' = 'flat'), 0) as late_flat,
        coalesce(sum(round(rate.daily_rate / nullif((a.rules ->> 'paidMinutesPerDay')::numeric, 0)
          * a.late_minutes, 2)) filter (where a.out_at is not null and a.late_minutes > 0
          and a.rules ->> 'lateRule' = 'minutes'), 0) as late_by_minutes
      from public.attendance a
      where a.user_id = pr.id and a.kind = 'worked'
        and a.work_date between v_run.period_start and v_run.period_end
    ) d on true
    where pr.branch_id = v_run.branch_id and pr.role in ('sales', 'special_sales', 'attendance')
      and pr.place_id is not distinct from v_run.place_id
      and (pr.active or coalesce(d.day_credit, 0) > 0 or coalesce(d.open_days, 0) > 0)
  loop
    insert into public.payslips (run_id, branch_id, user_id, user_name, role, daily_rate, whole_days,
      half_days, day_credit, open_days, late_days, late_minutes, overtime_minutes, gross, late_deduction)
    values (p_run, v_run.branch_id, v_person.id, v_person.display_name, v_person.role, v_person.daily_rate,
      v_person.whole_days, v_person.half_days, v_person.day_credit, v_person.open_days, v_person.late_days,
      v_person.late_minutes, v_person.overtime_minutes,
      coalesce(round(v_person.daily_rate * v_person.day_credit, 2), 0),
      v_person.late_flat + v_person.late_by_minutes)
    on conflict (run_id, user_id) do update
      set user_name = excluded.user_name, role = excluded.role, daily_rate = excluded.daily_rate,
        whole_days = excluded.whole_days, half_days = excluded.half_days, day_credit = excluded.day_credit,
        open_days = excluded.open_days, late_days = excluded.late_days, late_minutes = excluded.late_minutes,
        overtime_minutes = excluded.overtime_minutes, gross = excluded.gross,
        late_deduction = excluded.late_deduction
    returning id into v_slip;

    perform private.payslip_totals(v_slip);
  end loop;

  -- Someone no longer in the run (role changed, nothing worked, inactive): their draft payslip
  -- goes, unless the Owner added lines to it (part 3).
  delete from public.payslips s
  where s.run_id = p_run
    and not exists (
      select 1 from public.profiles pr where pr.id = s.user_id and pr.branch_id = v_run.branch_id
        and pr.role in ('sales', 'special_sales', 'attendance')
        and pr.place_id is not distinct from v_run.place_id
        and (pr.active or exists (select 1 from public.attendance a where a.user_id = pr.id and a.kind = 'worked'
          and a.work_date between v_run.period_start and v_run.period_end))
    )
    and not exists (select 1 from public.payslip_lines l where l.payslip_id = s.id and l.category <> 'advance');

  update public.payroll_runs r set calculated_at = now() where r.id = p_run;
end;
$$;

drop function public.create_payroll_run(date, date, text);
drop function private.create_payroll_run(date, date, text);
create function private.create_payroll_run(p_start date, p_end date, p_device_tag text default null,
  p_place uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_id uuid;
begin
  if p_start is null or p_end is null or p_start > p_end or p_end - p_start > 62
    or p_end > private.manila_today() then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_place is not null and not exists (
    select 1 from public.work_places w where w.id = p_place and w.branch_id = v_branch
  ) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch
      and r.place_id is not distinct from p_place and r.status = 'draft') then
    raise exception 'draft_exists' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch
      and r.place_id is not distinct from p_place and r.status = 'finalized'
      and r.period_start <= p_end and r.period_end >= p_start) then
    raise exception 'overlaps_finalized' using errcode = 'P0001';
  end if;
  insert into public.payroll_runs (branch_id, period_start, period_end, created_by, place_id)
  values (v_branch, p_start, p_end, (select auth.uid()), p_place)
  returning id into v_id;
  perform private.draft_payslips(v_id);
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.runCreate', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', v_id::text, jsonb_build_object('start', p_start, 'end', p_end,
      'people', (select count(*) from public.payslips s where s.run_id = v_id),
      'net', (select coalesce(sum(s.net), 0) from public.payslips s where s.run_id = v_id))
      || case when p_place is null then '{}'::jsonb
        else jsonb_build_object('store', (select w.name from public.work_places w where w.id = p_place)) end);
  return v_id;
end;
$$;

create function public.create_payroll_run(p_start date, p_end date, p_device_tag text default null,
  p_place uuid default null)
returns uuid language sql set search_path = ''
as $$ select private.create_payroll_run(p_start, p_end, p_device_tag, p_place); $$;

create or replace function private.reopen_payroll_run(p_run uuid, p_reason text, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_run public.payroll_runs;
begin
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch for update;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'finalized' then
    raise exception 'not_finalized' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch
      and r.place_id is not distinct from v_run.place_id and r.status = 'draft') then
    raise exception 'draft_exists' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payslips s where s.run_id = p_run and s.paid_at is not null) then
    raise exception 'has_paid' using errcode = 'P0001';
  end if;
  update public.payroll_runs r set status = 'draft', finalized_at = null, finalized_by = null,
    reopened_at = now()
  where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.runReopen', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text,
    jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end, 'finalizedAt', v_run.finalized_at),
    jsonb_build_object('status', 'draft'), v_reason);
end;
$$;

create or replace function private.payroll_pending_fixes(p_run uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_run public.payroll_runs;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return (select count(*)::integer from public.approval_requests q
    where q.branch_id = v_branch and q.type = 'attendance_fix' and q.status = 'pending'
      and private.place_of(q.requested_by) is not distinct from v_run.place_id
      and (q.after ->> 'workDate')::date between v_run.period_start and v_run.period_end);
end;
$$;

create or replace function private.attendance_payroll_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run record;
  -- A finished run locks the days of its own store only.
  v_place uuid := private.place_of(case when tg_op = 'DELETE' then old.user_id else new.user_id end);
begin
  for v_run in
    select r.status from public.payroll_runs r
    where r.place_id is not distinct from v_place and ((tg_op in ('UPDATE', 'DELETE') and r.branch_id = old.branch_id
        and old.work_date between r.period_start and r.period_end)
      or (tg_op in ('INSERT', 'UPDATE') and r.branch_id = new.branch_id
        and new.work_date between r.period_start and r.period_end))
    for share
  loop
    if v_run.status = 'finalized' then
      raise exception 'payroll_locked' using errcode = 'P0001';
    end if;
  end loop;
  return coalesce(new, old);
end;
$$;

-- ---- Who may call what ---------------------------------------------------------------------------------------------

revoke execute on function
  private.is_attendance(), private.place_of(uuid), private.attendance_reply(public.attendance),
  private.check_location(text, double precision, double precision, double precision, uuid),
  private.save_work_place(uuid, jsonb, text), private.set_person_place(uuid, uuid, text),
  private.my_attendance(date, date), private.my_vale(),
  private.create_payroll_run(date, date, text, uuid),
  public.save_work_place(uuid, jsonb, text), public.set_person_place(uuid, uuid, text),
  public.my_attendance(date, date), public.my_vale(),
  public.create_payroll_run(date, date, text, uuid)
from public, anon;
grant execute on function
  private.is_attendance(),
  private.save_work_place(uuid, jsonb, text), private.set_person_place(uuid, uuid, text),
  private.my_attendance(date, date), private.my_vale(),
  private.create_payroll_run(date, date, text, uuid),
  public.save_work_place(uuid, jsonb, text), public.set_person_place(uuid, uuid, text),
  public.my_attendance(date, date), public.my_vale(),
  public.create_payroll_run(date, date, text, uuid)
to authenticated;
