-- The Attendance role and the second store (AUTH-07, ATT-17, PAY-10; the decision of Jan 1, 2027).
-- The role clocks in and out, asks for a fix and reads its own vale. Everything else refuses it,
-- and a function, table or policy added later without a check fails here by itself.
begin;
select * from no_plan();
select tests.fixture();

-- clerk and clerk2 work in the second store, clerk3 in the main one.
insert into public.work_places (id, branch_id, name) values
  ('00000000-0000-4000-8000-00000000b002', 'tmain', 'Second store'),
  ('00000000-0000-4000-8000-00000000b009', 'tother', 'Their second store');
insert into auth.users (instance_id, id, aud, role, email)
select '00000000-0000-0000-0000-000000000000', tests.uid(n), 'authenticated', 'authenticated', n || '@tests.pos'
from unnest(array['clerk', 'clerk2', 'clerk3', 'clerk4']) as n;
insert into auth.sessions (id, user_id, created_at, updated_at)
select tests.session_id(n), tests.uid(n), now(), now() from unnest(array['clerk', 'clerk2', 'clerk3']) as n;

-- ---- The account --------------------------------------------------------------------------------
create function pg_temp.make(p_actor text, p_who text, p_role text, p_code text, p_place uuid) returns text language sql as $$
  select tests.message('service', format('select public.admin_create_profile(%L, %L, %L, %L, %L, %L, null, %L)',
    tests.uid(p_actor), tests.uid(p_who), p_who || '@tests.pos', initcap(p_who), p_role, p_code, p_place));
$$;
select isnt(pg_temp.make(actor, 'clerk', 'attendance', null, null), 'ok', actor || ' cannot add one')
from unnest(array['sales', 'special', 'viewer']) as actor;
select is(pg_temp.make('owner', 'clerk', 'attendance', 'AB', null), 'invalid_input', 'this role has no user code');
select is(pg_temp.make('owner', 'clerk', 'sales', null, null), 'invalid_input', 'the other roles need one');
select is(pg_temp.make('owner', 'clerk', 'sales', 'AB', '00000000-0000-4000-8000-00000000b002'), 'invalid_input',
  'the other roles are always in the main store');
select is(pg_temp.make('owner', 'clerk', 'attendance', null, '00000000-0000-4000-8000-00000000b009'), 'invalid_input',
  'never the store of another branch');
select is(pg_temp.make('owner', 'clerk', 'attendance', null, '00000000-0000-4000-8000-00000000b002'), 'ok', 'the Admin adds one');
select is(pg_temp.make('owner', 'clerk2', 'attendance', null, '00000000-0000-4000-8000-00000000b002'), 'ok',
  'and a second one, also without a code');
select is(pg_temp.make('owner', 'clerk3', 'attendance', null, null), 'ok', 'and one in the main store');

create function pg_temp.set_role(p_who text, p_role text) returns text language sql as $$
  select tests.message('service', format('select public.admin_set_role(%L, %L, %L)', tests.uid('owner'), tests.uid(p_who), p_role));
$$;
select is(pg_temp.set_role(who, 'attendance'), 'role_fixed', who || ' is not changed into it')
from unnest(array['sales', 'special', 'viewer']) as who;
select is(pg_temp.set_role('clerk', r), 'role_fixed', 'it is not changed into ' || r)
from unnest(array['sales', 'special_sales', 'owner', 'viewer']) as r;
select is((select count(*) from public.profiles where place_id is not null and role <> 'attendance'), 0::bigint,
  'everyone else is in the main store');

-- ---- A wrong store picked when adding the person ------------------------------------------------------
-- Only while nothing is kept about them: no day, fix request, vale or payslip.
create function pg_temp.move(p_actor text, p_who text, p_place uuid) returns text language sql as $$
  select tests.message(p_actor, format('select public.set_person_place(%L, %L, ''A1B2'')', tests.uid(p_who), p_place));
$$;
create function pg_temp.place(p_who text) returns uuid language sql as $$ select place_id from public.profiles where id = tests.uid(p_who); $$;
create temp table main_rules as select private.attendance_rules('tmain', tests.uid('sales')) as r;
select is(tests.run(caller, format('select public.set_person_place(%L, null)', tests.uid('clerk'))), '42501', caller || ' cannot move anyone')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'viewer', 'sales', 'special', 'clerk']) as caller;
select is(pg_temp.move('owner', 'clerk3', '00000000-0000-4000-8000-00000000b009'), 'invalid_input', 'not to the store of another branch');
select is(pg_temp.move('owner', 'sales', '00000000-0000-4000-8000-00000000b002'), 'invalid_input', 'only Attendance people move');
select is(pg_temp.move('owner', 'outsider_none', null), 'user_not_found', 'nobody by that id');
select is(pg_temp.move('owner', 'clerk3', '00000000-0000-4000-8000-00000000b002'), 'ok', 'a new person moves to the second store');
select is(pg_temp.place('clerk3'), '00000000-0000-4000-8000-00000000b002'::uuid, 'and works there');
select is(pg_temp.move('owner', 'clerk3', null), 'ok', 'and back to the main store');
select is(pg_temp.move('owner', 'clerk3', null), 'ok', 'the same store again changes nothing');
select is(pg_temp.place('clerk3'), null::uuid, 'they are in the main store');
select is((select string_agg(coalesce(before ->> 'store', 'main') || ' to ' || coalesce(after ->> 'store', 'main'), ', ' order by after ->> 'store' nulls last)
  from public.audit_logs where action = 'user.setPlace' and target_id = tests.uid('clerk3')::text and device_tag = 'A1B2'),
  'main to Second store, Second store to main', 'the log keeps both moves, and only those');

create function pg_temp.kept(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    execute format(p_sql, tests.uid('clerk3'));
    v := pg_temp.move('owner', 'clerk3', '00000000-0000-4000-8000-00000000b002');
    raise exception 'undo';
  exception when raise_exception then null;
  end;
  return v;
end;
$$;
select is(pg_temp.kept(s), 'has_records', 'not with ' || what)
from (values
  ('a day', $$insert into public.attendance (branch_id, user_id, user_name, work_date, kind) values ('tmain', %L, 'Clerk3', private.manila_today() - 1, 'absent')$$),
  ('a fix request', $$insert into public.approval_requests (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values ('tmain', 'attendance_fix', 'attendance', gen_random_uuid(), '{"day": {}}', '{"in": "08:00"}', 'Forgot', %L)$$),
  ('a vale', $$insert into public.cash_advances (branch_id, user_id, amount, note, given_on, created_by)
    values ('tmain', %L, 100, 'Rent', private.manila_today(), tests.uid('owner'))$$),
  ('a payslip', $$with r as (insert into public.payroll_runs (branch_id, period_start, period_end, created_by)
    values ('tmain', current_date - 9, current_date - 8, tests.uid('owner')) returning id)
    insert into public.payslips (run_id, branch_id, user_id, user_name, role) select r.id, 'tmain', %L, 'Clerk3', 'attendance' from r$$)
) as v (what, s);
select is(pg_temp.place('clerk3'), null::uuid, 'they stay where they were');
select is(private.attendance_rules('tmain', tests.uid('sales')), (select r from main_rules), 'a main store person''s rules did not change');

-- ---- Every function ------------------------------------------------------------------------------
select is(tests.rows('clerk', 'select 1 where ' || c), 0::bigint, c || ' is false for the role')
from unnest(array['private.has_access()', 'private.is_owner()', 'private.can_add_catalog()', 'private.is_viewer()']) as c;

create temp table allowed (name text primary key);
insert into allowed values
  ('attendance_today'), ('clock_in'), ('clock_out'), ('request_attendance_fix'), ('withdraw_request'),
  ('my_attendance'), ('my_vale'), ('report_unsent'), ('resolved_unsent'),
  ('record_sign_in'), ('record_account_event'), ('session_unused');
create temp table read_first (name text primary key, statement text, answer text);
insert into read_first values
  ('mark_attendance_day', $$select public.mark_attendance_day(tests.uid('sales'), current_date, 'absent', 'Reason')$$, '42501'),
  ('reopen_drawer', $$select public.reopen_drawer(gen_random_uuid(), 'Reason')$$, '42501'),
  ('attendance_first_days', 'select * from public.attendance_first_days()', 'ok 0');
create temp table calls as
select p.proname as name, format('select public.%I(%s)', p.proname, coalesce((
    select string_agg('null::' || format_type(t.type, null), ', ' order by t.n)
    from unnest(p.proargtypes::oid[]) with ordinality as t (type, n)
  ), '')) as statement
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  and has_function_privilege('authenticated', p.oid, 'execute');
select cmp_ok((select count(*) from calls), '>=', 80::bigint, 'the list of functions is the real one');
select is(tests.run('clerk', statement), answer, 'refused: ' || name) from read_first;
select is(tests.run('clerk', statement), '42501', 'refused: ' || name)
from calls where name not in (select name from allowed union select name from read_first) order by name;
select is(tests.run('clerk', replace(c.statement, 'select public.', 'select private.')), '42501', 'refused: private ' || c.name)
from calls c
where c.name not in (select name from allowed union select name from read_first) and exists (
  select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = c.name
    and has_function_privilege('authenticated', p.oid, 'execute')
) order by c.name;
select is(tests.run(caller, 'select public.' || f), '42501', caller || ' is refused ' || f)
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'viewer', 'sales', 'special', 'owner']) as caller,
  unnest(array['my_vale()', 'my_attendance(current_date, current_date)']) as f;

-- ---- Every table, file and live update -----------------------------------------------------------
insert into public.attendance (branch_id, user_id, user_name, work_date, kind) values
  ('tmain', tests.uid('clerk'), 'Clerk', private.manila_today() - 25, 'rest');
insert into public.cash_advances (branch_id, user_id, amount, per_run, given_on, note, created_by, created_at) values
  ('tmain', tests.uid('clerk'), 1000, 500, private.manila_today() - 20, 'Rent', tests.uid('owner'), now()),
  ('tmain', tests.uid('clerk'), 300, null, private.manila_today() - 3, 'Medicine', tests.uid('owner'), now()),
  ('tmain', tests.uid('clerk2'), 77, null, private.manila_today() - 3, 'Phone', tests.uid('owner'), now());
insert into public.cash_advances (branch_id, user_id, amount, given_on, note, created_by, cancelled_at, cancelled_by, cancel_reason) values
  ('tmain', tests.uid('clerk'), 40, private.manila_today() - 2, 'Mistake', tests.uid('owner'), now(), tests.uid('owner'), 'Wrong person');
insert into public.pay_rates (user_id, branch_id, daily_rate, updated_by) values
  (tests.uid('clerk'), 'tmain', 500, tests.uid('owner')), (tests.uid('clerk2'), 'tmain', 612.55, tests.uid('owner')),
  (tests.uid('clerk3'), 'tmain', 500, tests.uid('owner')), (tests.uid('sales'), 'tmain', 500, tests.uid('owner'));
select is(
  tests.rows('clerk', format('select * from public.%I', c.relname)),
  case when c.relname = 'profiles' then 1
    when has_table_privilege('authenticated', c.oid, 'select') then 0 else -1 end::bigint,
  'reads nothing from ' || c.relname || case when c.relname = 'profiles' then ' but themselves' else '' end
)
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by c.relname;
select ok(
  coalesce(qual, '') || coalesce(with_check, '') ~
    'private\.(has_access|is_owner|can_add_catalog|can_read_receipt|own_finalized_run|own_finalized_payslip|photo_in_branch|can_upload_photo|can_delete_photo)\(',
  format('%s: %s asks a check that refuses the role', tablename, policyname)
)
from pg_policies
where schemaname in ('public', 'storage', 'realtime')
  and policyname not in ('profiles_select_own', 'devices_select_own', 'devices_insert_own', 'devices_update_own');
select is(tests.run('clerk', $$insert into storage.objects (bucket_id, name, owner_id)
  values ('product-images', 'products/00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-0000000000f2-200.jpg', tests.uid('clerk')::text)$$),
  '42501', 'adds no photo');
select is(tests.run('clerk', $$insert into public.devices (user_id, device_tag, label) values (tests.uid('clerk'), 'K1K1', 'Android')$$),
  'ok 1', 'their own phone is registered');
select is(tests.rows('clerk', 'select 1 from public.devices'), 1::bigint, 'and is the only one they see');
select is(tests.run('clerk', $$select public.record_sign_in('K1K1')$$), 'ok 1', 'their sign-in is recorded');
select is(tests.run('clerk', $$select public.record_account_event('auth.passwordSet', 'K1K1')$$), 'ok 1', 'and their new password');

-- ---- The second store's own settings -----------------------------------------------------------------
create function pg_temp.as_json(p_caller text, p_statement text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_caller);
  execute p_statement into v;
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.save(p_caller text, p_id uuid, p_changes jsonb) returns text language sql as $$
  select tests.message(p_caller, format('select public.save_work_place(%L, %L::jsonb, null)', p_id, p_changes));
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
update public.branches set late_deduction = 'flat', late_penalty = 50, store_lat = 14.6, store_lng = 121.0, radius_m = 100
where id = 'tmain';

select is(tests.run(caller, $$select public.save_work_place(null, '{"name":"X"}'::jsonb, null)$$), '42501', caller || ' cannot add a store')
from unnest(array['anon', 'deactivated', 'viewer', 'sales', 'special', 'owner_aal1']) as caller;
select is(pg_temp.save('owner', null, '{"name":"Third store"}'), 'ok', 'the Admin adds a store by its name');
select is((select row(w.late_deduction, w.late_penalty, w.morning_clock_in, w.grace_minutes, w.store_lat)::text from public.work_places w where name = 'Third store'),
  (select row(b.late_deduction, b.late_penalty, b.morning_clock_in, b.grace_minutes, null::double precision)::text from public.branches b where id = 'tmain'),
  'it starts with the main store''s hours and late rules, and no location');
select is(pg_temp.save('owner', null, '{"name":"third STORE"}'), 'name_taken', 'two stores never share a name');
select is(pg_temp.save('owner', null, c::jsonb), 'invalid_input', 'refused: ' || c)
from unnest(array['{}', '[]', '{"name":"  "}', '{"name":null}', '{"radius_m":50}', '{"name":"A","branch_id":"tother"}',
  '{"name":"A","id":"00000000-0000-4000-8000-00000000b002"}', '{"name":"A","radius_m":5}', '{"name":"A","store_lat":14}',
  '{"name":"A","morning_clock_in":"13:30"}', '{"name":"A","morning_clock_in":"8am"}', '{"name":"A","grace_minutes":null}',
  '{"name":"A","grace_minutes":1.5}', '{"name":"A","late_penalty":1.555}', '{"name":"A","late_penalty":"5"}',
  '{"name":"A","late_deduction":"double"}']) as c;
select is(pg_temp.save('owner', '00000000-0000-4000-8000-00000000b009', '{"name":"Mine"}'), 'not_found', 'never another branch''s store');
select is(pg_temp.save('owner', '00000000-0000-4000-8000-00000000b002',
  '{"morning_clock_in":"09:00","grace_minutes":5,"late_deduction":"flat","late_penalty":25,"store_lat":15.1,"store_lng":120.5,"radius_m":50}'),
  'ok', 'the Admin sets the second store''s hours and place');
select is((select after ->> 'morning_clock_in' from public.audit_logs where action = 'place.update'), '09:00:00', 'and the audit log keeps it');
select is((select late_penalty from public.branches where id = 'tmain'), 50.00, 'the main store keeps its own');
select is(tests.rows('owner', 'select 1 from public.work_places'), 2::bigint, 'the Admin reads the stores of the branch');
select is(tests.rows(caller, 'select 1 from public.work_places'), 0::bigint, caller || ' reads none')
from unnest(array['sales', 'special', 'viewer', 'other_owner', 'owner_aal1']) as caller
where caller <> 'other_owner';
select is(tests.rows('other_owner', 'select 1 from public.work_places'), 1::bigint, 'another Admin reads only their own');

select is((private.attendance_rules('tmain', tests.uid('clerk')) ->> 'latestIn')::int, 540, 'the second store starts at 9:00');
select is((private.attendance_rules('tmain', tests.uid('clerk')) ->> 'lateFlat')::numeric, 25::numeric, 'with its own late fine');
select is((private.attendance_rules('tmain', tests.uid(who)) ->> 'latestIn')::int, 480, who || ' starts at 8:00')
from unnest(array['clerk3', 'sales']) as who;

-- ---- Clocking: where, and no pay in any answer -------------------------------------------------------
create function pg_temp.tap(p_who text, p_fn text, p_lat float8, p_lng float8) returns text language sql as $$
  select tests.message(p_who, format('select public.%s(%L::jsonb, null)', p_fn,
    jsonb_build_object('clientId', md5(p_who || p_fn)::uuid, 'lat', p_lat, 'lng', p_lng, 'accuracy', 10)));
$$;
select is(pg_temp.tap('clerk', 'clock_in', 14.6, 121.0), 'outside_radius', 'the main store is not their store');
select is(pg_temp.tap('clerk3', 'clock_in', 15.1, 120.5), 'outside_radius', 'nor the second one for main store staff');
select is(pg_temp.tap('sales', 'clock_in', 15.1, 120.5), 'outside_radius', 'nor for Sales');
select is(pg_temp.tap('clerk', 'clock_in', 15.1, 120.5), 'ok', 'they clock in at their own store');
select is(pg_temp.tap('clerk3', 'clock_in', 14.6, 121.0), 'ok', 'and main store staff at the main store');
select is((select in_location from public.attendance where user_id = tests.uid('clerk') and work_date = private.manila_today()), 'ok',
  'the location is checked against their store');
select is((select (rules ->> 'lateFlat')::numeric from public.attendance where user_id = tests.uid('clerk') and work_date = private.manila_today()), 25::numeric,
  'the day keeps their store''s late rule for payroll');

create function pg_temp.pay_words(p jsonb) returns text language sql as $$
  select coalesce(string_agg(distinct m[1], ' '), '') from regexp_matches(p::text,
    '(lateRule|lateFlat|paidMinutes|dailyRate|daily_rate|gross|net|late_deduction|late_penalty|deduction)', 'g') m;
$$;
select is(pg_temp.pay_words(pg_temp.as_json('clerk', s)), '', 'no pay in: ' || s)
from unnest(array[
  'select public.attendance_today()',
  format('select public.clock_in(%L::jsonb, null)', jsonb_build_object('clientId', md5('clerkclock_in')::uuid)),
  format('select public.my_attendance(%L, %L)', private.manila_today() - 30, private.manila_today()),
  'select public.my_vale()'
]) as s;
select is(pg_temp.as_json('clerk', 'select public.attendance_today()') ->> 'store', 'Second store', 'their screen knows the store');
select is(pg_temp.as_json('clerk', 'select public.attendance_today()') ->> 'canClock', 'true', 'and that they clock in');
select isnt(pg_temp.pay_words(pg_temp.as_json('sales', 'select public.attendance_today()')), '', 'the other roles'' answers are as before');
select is(pg_temp.as_json('sales', 'select public.attendance_today()') ->> 'store', null, 'the main store has no name here');

-- The time out is later than the time in, so the time in is moved back first.
update public.attendance set in_at = now() - interval '1 second' where user_id = tests.uid('clerk') and in_at is not null;
select is(pg_temp.pay_words(pg_temp.as_json('clerk', format('select public.clock_out(%L::jsonb, null)',
  jsonb_build_object('clientId', md5('clerkout')::uuid, 'lat', 15.1, 'lng', 120.5, 'accuracy', 10)))), '', 'no pay in the time out');
select is(pg_temp.pay_words(pg_temp.as_json('clerk', format('select public.clock_out(%L::jsonb, null)',
  jsonb_build_object('clientId', md5('clerkout')::uuid)))), '', 'nor when it is sent twice');

-- Own days only.
select is(jsonb_array_length(pg_temp.as_json('clerk', format('select public.my_attendance(%L, %L)',
  private.manila_today() - 30, private.manila_today())) -> 'days'), 2, 'their own two days, nobody else''s');
select is(tests.message('clerk', format('select public.my_attendance(%L, %L)', f, t)), 'invalid_input', 'refused range: ' || why)
from (values (null::date, private.manila_today(), 'no start'), (private.manila_today(), private.manila_today() - 1, 'backwards'),
  (private.manila_today() - 100, private.manila_today(), 'too long')) as v (f, t, why);

-- ---- Asking for a fix ---------------------------------------------------------------------------------
select is(tests.message('clerk', format($$select public.request_attendance_fix(%L, '09:00', '18:00', 'Forgot', null)$$,
  private.manila_today() - 5)), 'ok', 'they ask for a fix');
select is((select after ->> 'store' from public.approval_requests where requested_by = tests.uid('clerk')), 'Second store',
  'the Admin sees which store');
select is(pg_temp.as_json('clerk', format('select public.my_attendance(%L, %L)', private.manila_today() - 30, private.manila_today()))
  -> 'requests' -> 0 ->> 'status', 'pending', 'their screen shows it waiting');
select is(tests.message('clerk2', format('select public.withdraw_request(%L)', (select id from public.approval_requests where requested_by = tests.uid('clerk')))),
  'not_found', 'nobody else takes it back');
select is(tests.message('clerk', format('select public.withdraw_request(%L)', (select id from public.approval_requests where requested_by = tests.uid('clerk')))),
  'ok', 'they take it back');
select is(tests.message('clerk', format($$select public.request_attendance_fix(%L, '09:20', '18:00', 'Forgot', null)$$,
  private.manila_today() - 5)), 'ok', 'and ask again');
select is(tests.message('owner', format('select public.decide_approval(%L, true)', (select id from public.approval_requests
  where requested_by = tests.uid('clerk') and status = 'pending'))), 'ok', 'the Admin approves');
select is((select row(late_minutes, rules ->> 'lateFlat')::text from public.attendance where user_id = tests.uid('clerk') and work_date = private.manila_today() - 5),
  '(20,25.00)', 'the day is worked out with the second store''s hours: 20 minutes late');

-- What waited on the phone and was refused: clock taps only.
select is(tests.message('clerk', format($$select public.report_unsent(gen_random_uuid(), %L, 'tap_too_old', now(), '{}'::jsonb, null)$$, k)), answer,
  'report of ' || k)
from (values ('clock_in', 'ok'), ('clock_out', 'ok'), ('sale', 'This account has no access.')) as v (k, answer);

-- ---- Own vale ------------------------------------------------------------------------------------------
select is((pg_temp.as_json('clerk', 'select public.my_vale()') ->> 'left')::numeric, 1300::numeric, 'left to pay: 1,000 + 300');
select is((select string_agg(x ->> 'note', ', ') from jsonb_array_elements(pg_temp.as_json('clerk', 'select public.my_vale()') -> 'items') x),
  'Medicine, Rent', 'newest first; not a cancelled one, not anyone else''s');
select is((pg_temp.as_json('clerk', 'select public.my_vale()') -> 'items' -> 1 ->> 'perRun')::numeric, 500::numeric, 'and how much each pay run takes');
select is((pg_temp.as_json('clerk', 'select public.my_vale()') -> 'items' -> 1 ->> 'amount')::numeric, (select amount from public.cash_advances where user_id = tests.uid('clerk') and note = 'Rent'), 'and how much was given');
select is(pg_temp.as_json('clerk3', 'select public.my_vale()'), '{"left": 0, "items": []}'::jsonb, 'nothing owed reads as zero');

-- ---- The pay run of each store ----------------------------------------------------------------------------
update public.branches set features = features || '{"payroll": true, "ownClockIn": true}' where id = 'tmain';
create function pg_temp.worked(p_who text, p_ago int, p_late int default 0) returns void language sql as $$
  insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type, late_minutes, day_type, day_credit, rules)
  values ('tmain', tests.uid(p_who), initcap(p_who), private.manila_today() - p_ago, 'worked',
    (private.manila_today() - p_ago + time '08:00') at time zone 'Asia/Manila',
    (private.manila_today() - p_ago + time '18:00') at time zone 'Asia/Manila', 'morning', p_late, 'whole', 1,
    private.attendance_rules('tmain', tests.uid(p_who)));
$$;
select pg_temp.worked('clerk', 4);
select pg_temp.worked('clerk2', 4);
select pg_temp.worked('clerk3', 4);
select pg_temp.worked('sales', 4);
create function pg_temp.start_run(p_from int, p_to int, p_place uuid) returns text language sql as $$
  select tests.message('owner', format('select public.create_payroll_run(%L, %L, null, %L)',
    private.manila_today() - p_from, private.manila_today() - p_to, p_place));
$$;
create function pg_temp.people(p_place uuid) returns text language sql as $$
  select string_agg(s.user_name, ', ' order by s.user_name) from public.payslips s join public.payroll_runs r on r.id = s.run_id
  where r.place_id is not distinct from p_place and r.status = 'draft';
$$;
select is(pg_temp.start_run(6, 2, '00000000-0000-4000-8000-00000000b009'), 'invalid_input', 'no run for another branch''s store');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 6, private.manila_today() - 2)),
  'ok', 'a run without a store is the main store''s, as before');
select is(pg_temp.people(null), 'Clerk3, Gone, Sales, Special', 'with the main store''s people only');
select is(pg_temp.start_run(6, 2, '00000000-0000-4000-8000-00000000b002'), 'ok', 'the second store has its own draft at the same time');
select is(pg_temp.people('00000000-0000-4000-8000-00000000b002'), 'Clerk, Clerk2', 'with its own people only');
select is(pg_temp.start_run(1, 1, '00000000-0000-4000-8000-00000000b002'), 'draft_exists', 'one draft per store');
-- Clerk: 2 whole days at 500 = 1,000, less the late fine of 25, less vale 500 (half of Rent) and 300 is not all:
-- 1,000 - 25 = 975 left to take from: Rent 500, Medicine 300. Net 175.
select is((select row(s.gross, s.late_deduction, s.deductions, s.net, s.role)::text from public.payslips s where s.user_id = tests.uid('clerk')),
  '(1000.00,25.00,800.00,175.00,attendance)', 'the payslip is worked out to the centavo');
-- Clerk2: 1 day at 612.55, less vale 77.
select is((select s.net from public.payslips s where s.user_id = tests.uid('clerk2')), 535.55, 'and the other one');

-- A fix waiting in one store does not hold up the other.
select is(tests.message('clerk2', format($$select public.request_attendance_fix(%L, '09:00', '18:00', 'Forgot', null)$$,
  private.manila_today() - 3)), 'ok', 'a fix waits in the second store');
create function pg_temp.finish(p_place uuid) returns text language sql as $$
  select tests.message('owner', format('select public.finalize_payroll_run(%L, %L)', r.id,
    (select sum(net) from public.payslips s where s.run_id = r.id)))
  from public.payroll_runs r where r.place_id is not distinct from p_place;
$$;
select is(pg_temp.finish('00000000-0000-4000-8000-00000000b002'), 'pending_fixes', 'the second store''s run waits for it');
select is(pg_temp.finish(null), 'ok', 'the main store''s run does not');
select is((select status from public.payroll_runs where place_id is null), 'finalized', 'it is finished');
select is(tests.message('owner', format($$select public.fix_attendance(%L, %L, '08:00', '18:00', 'Fix')$$, tests.uid('sales'), private.manila_today() - 4)),
  'payroll_locked', 'its days are locked');
select is(tests.message('owner', format($$select public.fix_attendance(%L, %L, '09:00', '18:00', 'Fix')$$, tests.uid('clerk2'), private.manila_today() - 4)),
  'ok', 'the second store''s days are not');
select is(pg_temp.start_run(5, 3, null), 'overlaps_finalized', 'days already paid are not paid twice');
select is(tests.message('owner', format('select public.decide_approval(%L, false)', (select id from public.approval_requests
  where requested_by = tests.uid('clerk2') and status = 'pending'))), 'ok', 'the Admin rejects the fix');
select is(tests.message('owner', format('select public.recalculate_payroll_run(%L)', (select id from public.payroll_runs where place_id is not null))), 'ok', 'works it out again');
select is(pg_temp.finish('00000000-0000-4000-8000-00000000b002'), 'ok', 'and finishes the second store''s run');
select is((select status from public.payroll_runs where place_id is not null), 'finalized', 'it is finished too');
select is((pg_temp.as_json('clerk', 'select public.my_vale()') ->> 'left')::numeric, 500::numeric, 'their vale goes down: 1,300 - 800');
select is(tests.rows('clerk', 'select 1 from public.payslips') + tests.rows('clerk', 'select 1 from public.payroll_runs')
  + tests.rows('clerk', 'select 1 from public.payslip_lines'), 0::bigint, 'a finished payslip is still not shown to them');
select is(pg_temp.start_run(5, 3, '00000000-0000-4000-8000-00000000b002'), 'overlaps_finalized', 'the second store checks its own runs');

-- Their own clock-in time follows their store's afternoon line.
select is(tests.message('owner', format($$select public.set_own_clock_in(%L, '10:00')$$, tests.uid('clerk'))), 'ok', 'the Admin gives an own time');
select is((private.attendance_rules('tmain', tests.uid('clerk')) ->> 'latestIn')::int, 600, 'and it is used');

-- ---- The view-only Owner's Staff page ------------------------------------------------------------------------
create function pg_temp.staff_names() returns text language sql as $$
  select string_agg(x ->> 'name', ', ' order by x ->> 'name') from jsonb_array_elements(pg_temp.as_json('viewer', $q$select public.viewer_staff('month')$q$) -> 'people') x;
$$;
select ok(pg_temp.staff_names() not like '%Clerk,%' and pg_temp.staff_names() not like '%Clerk2%', 'the second store''s people are not on it');
select ok(pg_temp.staff_names() like '%Clerk3%' and pg_temp.staff_names() like '%Sales%', 'the main store''s are');
select is((pg_temp.as_json('viewer', $$select public.viewer_staff('today')$$) ->> 'here')::int, 1, 'nor in "who is in": only Clerk3');
select is(tests.message('viewer', format($$select public.viewer_person(%L, 'today')$$, tests.uid('clerk'))), 'not_found', 'nor opened by id');

-- ---- Turned off ------------------------------------------------------------------------------------------------
update public.profiles set active = false where id = tests.uid('clerk');
select is(tests.run('clerk', s), '42501', 'turned off: ' || s)
from unnest(array['select public.attendance_today()', 'select public.my_vale()', 'select public.my_attendance(current_date, current_date)',
  'select public.clock_in(''{}''::jsonb)']) as s;

select * from finish();
rollback;
