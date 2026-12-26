-- NFR-04 (the owner's decision of Dec 26, 2026): a limit per person per day on the records a
-- signed-in person can add. Far above normal work, and nothing is lost when it is reached.
begin;
select * from no_plan();
select tests.fixture();
-- Counted at commit; this test never commits, so count at once.
set constraints all immediate;

select is(
  (select count(*) from private.daily_counts),
  0::bigint,
  'work without a signed-in person is not counted'
);
select is(
  (select string_agg(tgrelid::regclass || ' ' || encode(tgargs, 'escape'), ', ' order by tgrelid::regclass::text)
   from pg_trigger where tgfoid = 'private.limit_per_day'::regproc),
  'approval_requests 500\000, audit_logs 5000\000, devices 50\000, sales 2000\000, stock_count_items 20000\000, stock_movements 20000\000, stock_receipt_items 20000\000',
  'the limits'
);

create function pg_temp.device(n integer) returns text language sql as $$
  select format('insert into public.devices (user_id, device_tag, label) values (%L, %L, %L)',
    tests.uid('sales'), 'D' || lpad(n::text, 3, '0'), 'x');
$$;
select is(
  (select count(*) from generate_series(1, 50) n where tests.run('sales', pg_temp.device(n)) = 'ok 1'),
  50::bigint,
  '50 devices in a day'
);
select is(tests.run('sales', pg_temp.device(51)), 'PT429', 'the 51st is refused with HTTP 429');
select is(tests.message('sales', pg_temp.device(51)), 'daily_limit', 'as daily_limit');
select is(
  (select count(*) from public.devices where user_id = tests.uid('sales') and device_tag ~ '^D'),
  50::bigint,
  'and not saved'
);
select is(
  tests.run('sales', $$update public.devices set label = 'y' where device_tag = 'D001'$$),
  'ok 1',
  'a known device goes on: only new records count'
);
select is(
  tests.run('special', format('insert into public.devices (user_id, device_tag) values (%L, %L)', tests.uid('special'), 'E001')),
  'ok 1',
  'another person has their own count'
);

update private.daily_counts set day = day - 1 where user_id = tests.uid('sales');
select is(tests.run('sales', pg_temp.device(51)), 'ok 1', 'the next day starts again');
select is(
  (select count from private.daily_counts where user_id = tests.uid('sales') and kind = 'devices'),
  1,
  'at one'
);

-- Refused entries carry the whole entry, so they have their own, lower limit.
insert into private.daily_counts (user_id, kind, day, count)
values (tests.uid('sales'), 'unsent', private.manila_today(), 199);
create function pg_temp.report(n integer) returns text language sql as $$
  select format('select public.report_unsent(%L, %L, %L, now(), %L, %L)',
    md5('unsent-' || n)::uuid, 'sale', 'No', '{"a": 1}', 'S1S1');
$$;
select is(tests.run('sales', pg_temp.report(1)), 'ok 1', 'the 200th refused entry is reported');
select is(tests.run('sales', pg_temp.report(2)), 'PT429', 'the 201st is not');
select is(tests.run('sales', $$select public.record_sign_in('S1S1')$$), 'ok 1', 'other audit entries go on');

select is(
  (select bool_and(tgdeferrable and tginitdeferred) from pg_trigger where tgfoid = 'private.limit_per_day'::regproc),
  true,
  'normally counted at commit, so that two jobs of one person never block each other'
);
select is(tests.run(caller, 'select * from private.daily_counts'), '42501', caller || ' cannot read the counts')
from unnest(tests.everyone()) as caller;
select is(tests.run(caller, 'delete from private.daily_counts'), '42501', caller || ' cannot reset the counts')
from unnest(tests.everyone()) as caller;

select * from finish();
rollback;
