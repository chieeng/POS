-- SEC-13 (the owner's decision of Dec 26, 2026): a phone not used for 7 days is signed out, by
-- the database, and can't renew its own sign-in.
begin;
select * from no_plan();
select tests.fixture();

create function pg_temp.age(p_name text, p_sign_in interval, p_use interval) returns void language sql as $$
  update auth.sessions set created_at = now() - p_sign_in where id = tests.session_id(p_name);
  delete from private.session_use where session_id = tests.session_id(p_name);
  insert into private.session_use (session_id, user_id, last_used_at)
  select tests.session_id(p_name), tests.uid(p_name), now() - p_use where p_use is not null;
$$;
create function pg_temp.stamp(p_name text) returns text language sql as $$
  select tests.run(p_name, format(
    'insert into public.devices (user_id, device_tag) values (%L, %L) on conflict (user_id, device_tag) do update set label = %L',
    tests.uid(p_name), 'A1B2', 'z'));
$$;

select is(tests.rows('sales', 'select * from public.branches'), 1::bigint, 'a new sign-in works before the first stamp');
select is(pg_temp.stamp('sales'), 'ok 1', 'opening the app stamps the device');
select is(
  (select last_used_at from private.session_use where session_id = tests.session_id('sales')),
  now(),
  'and the session''s last use'
);

-- Signed in long ago, used 6 days ago: goes on, and the stamp starts the 7 days again.
select pg_temp.age('sales', '90 days', '6 days 23 hours');
select is(tests.rows('sales', 'select * from public.branches'), 1::bigint, 'used in the last 7 days: goes on');
select is(pg_temp.stamp('sales'), 'ok 1', 'and stamps');
select is(
  (select last_used_at from private.session_use where session_id = tests.session_id('sales')),
  now(),
  'which starts the 7 days again'
);

-- Not used for 7 days, even when Supabase Auth renewed the token just now.
select pg_temp.age('sales', '90 days', '7 days 1 minute');
update auth.sessions set refreshed_at = now(), updated_at = now() where id = tests.session_id('sales');
select is(tests.rows('sales', 'select * from public.' || t), 0::bigint, 'not used for 7 days: reads no ' || t)
from unnest(array['branches', 'products', 'devices', 'profiles']) as t;
select is(pg_temp.stamp('sales'), '42501', 'it can''t stamp itself back in');
select is(tests.run('sales', $$update public.devices set label = 'q'$$), 'ok 0', 'nor through a device it knows');
select is(
  (select last_used_at from private.session_use where session_id = tests.session_id('sales')),
  now() - interval '7 days 1 minute',
  'its last use stays'
);
select is(tests.run('sales', $$select public.record_sign_in('A1B2')$$), '42501', 'and it can''t call the server''s functions');
select tests.as('sales');
select is(public.session_unused(), true, 'the app can ask why');
select tests.as('special');
select is(public.session_unused(), false, 'someone else''s phone is not affected');
select tests.as('signed_out');
select is(public.session_unused(), false, 'a session that was ended is not "unused"');
select tests.as('deactivated');
select is(public.session_unused(), false, 'nor is a deactivated user''s');
select tests.as_admin();
select is(tests.rows('deactivated', 'select * from public.profiles'), 1::bigint, 'who still reads their own row');

-- No stamp at all: the sign-in's own time counts.
select pg_temp.age('special', '8 days', null);
select is(tests.rows('special', 'select * from public.branches'), 0::bigint, 'signed in 8 days ago and never used: out');

-- The Owner, also for user administration.
select pg_temp.age('owner', '30 days', '8 days');
select is(tests.rows('owner', 'select * from public.branches'), 0::bigint, 'the Owner''s phone too');
select tests.as('service');
select is(public.admin_session_in_use(tests.uid('owner'), tests.session_id('owner')), false, 'admin-users refuses it');
select is(public.admin_session_in_use(tests.uid('owner9'), tests.session_id('owner9')), true, 'and accepts one in use');
select is(public.admin_session_in_use(tests.uid('owner'), tests.session_id('owner9')), false, 'not another person''s');
select is(public.admin_session_in_use(tests.uid('gone'), tests.session_id('gone')), false, 'nor one that was ended');
select tests.as_admin();

-- Signing in again: a new session, and the other old rows are tidied after 30 days.
delete from auth.sessions where id = tests.session_id('sales');
insert into auth.sessions (id, user_id, created_at, updated_at) values (tests.session_id('sales'), tests.uid('sales'), now(), now());
delete from private.session_use where session_id = tests.session_id('sales');
insert into private.session_use (session_id, user_id, last_used_at) values (gen_random_uuid(), tests.uid('sales'), now() - interval '31 days');
select is(pg_temp.stamp('sales'), 'ok 1', 'signed in again: works');
select is((select count(*) from private.session_use where last_used_at < now() - interval '30 days'), 0::bigint, 'old rows are gone');

select is(tests.run(caller, 'select * from private.session_use'), '42501', caller || ' cannot read the uses')
from unnest(tests.everyone()) as caller;
select is(tests.run(caller, 'update private.session_use set last_used_at = now()'), '42501', caller || ' cannot change them')
from unnest(tests.everyone()) as caller;

select * from finish();
rollback;
