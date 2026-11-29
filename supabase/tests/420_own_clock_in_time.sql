-- ATT-08 behind the "ownClockIn" switch (the owner's decision of Nov 29, 2026): with the switch
-- off nothing changes, even with a time saved; with it on, the Owner sets a person's own
-- latest time in, used from their next clock-in.
begin;
select * from no_plan();
select tests.fixture();

update public.branches set morning_clock_in = '08:00' where id = 'tmain';
create function pg_temp.rules(p_user text) returns jsonb language sql as $$
  select private.attendance_rules('tmain', tests.uid(p_user));
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---- Switch off: as before -----------------------------------------------------------------------
select is(tests.message('owner', format($$select public.set_own_clock_in(%L, '07:00')$$, tests.uid('sales'))),
  'feature_off', 'with the switch off, the Owner cannot set an own time');
update public.profiles set clock_in_override = '07:00' where id = tests.uid('sales');
select is(
  (select jsonb_build_object('latestIn', r -> 'latestIn', 'ownTime', r -> 'ownTime') from pg_temp.rules('sales') r),
  '{"latestIn": 480, "ownTime": false}'::jsonb,
  'switch off: a time saved earlier is ignored, the store''s 8:00 AM applies');
update public.profiles set clock_in_override = null where id = tests.uid('sales');

-- ---- Switch on -----------------------------------------------------------------------------------
select is(tests.run('owner', $$select public.set_feature('ownClockIn', true)$$), 'ok 1', 'the Owner turns own clock-in times on');

select is(tests.run(caller, format($$select public.set_own_clock_in(%L, '07:00')$$, tests.uid('sales'))), '42501',
  caller || ' cannot set an own time')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales', 'special']) as caller;

select is(tests.message('owner', format($$select public.set_own_clock_in(%L, %L)$$, tests.uid('sales'), bad)),
  'invalid_input', 'refused: ' || label)
from (values ('7am', 'not HH:MM'), ('25:00', 'not a time'), ('12:00', 'at or after the afternoon line')) as t(bad, label);
select is(tests.message('owner', format($$select public.set_own_clock_in(%L, '07:00')$$, tests.uid('owner'))),
  'invalid_input', 'not for the Owner''s own account');
select is(tests.message('owner', format($$select public.set_own_clock_in(%L, '07:00')$$, tests.uid('owner9'))),
  'user_not_found', 'not for another store''s person');

select is(tests.run('owner', format($$select public.set_own_clock_in(%L, '07:00', 'A1B2')$$, tests.uid('sales'))), 'ok 1',
  'the Owner gives Sales an own time of 7:00 AM');
select is(
  (select jsonb_build_object('latestIn', r -> 'latestIn', 'ownTime', r -> 'ownTime') from pg_temp.rules('sales') r),
  '{"latestIn": 420, "ownTime": true}'::jsonb, 'Sales'' clock-ins now use 7:00 AM');
select is(
  (select jsonb_build_object('latestIn', r -> 'latestIn', 'ownTime', r -> 'ownTime') from pg_temp.rules('special') r),
  '{"latestIn": 480, "ownTime": false}'::jsonb, 'Special Sales keeps the store''s 8:00 AM');
select is(
  (select concat_ws(' | ', action, coalesce(before ->> 'clockIn', '-'), after ->> 'clockIn', device_tag)
   from public.audit_logs where action = 'user.setOwnClockIn'),
  'user.setOwnClockIn | - | 07:00 | A1B2', 'the change is in the audit log');

select is(tests.run('owner', format('select public.set_own_clock_in(%L, null)', tests.uid('sales'))), 'ok 1',
  'the Owner clears it');
select is((pg_temp.rules('sales') ->> 'latestIn')::int, 480, 'back to the store''s time');

-- Turning the switch off again ignores a saved time.
select is(tests.run('owner', format($$select public.set_own_clock_in(%L, '07:30')$$, tests.uid('sales'))), 'ok 1', 'set 7:30 AM');
select is(tests.run('owner', $$select public.set_feature('ownClockIn', false)$$), 'ok 1', 'and turn the switch off');
select is((pg_temp.rules('sales') ->> 'latestIn')::int, 480, 'off again: the store''s 8:00 AM applies');

select * from finish();
rollback;
