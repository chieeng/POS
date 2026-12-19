-- Payroll part 2 (PAY-01, PAY-02, PAY-04, ATT-10): the pay run and its draft payslips, worked out
-- on the server from attendance. Every peso below is worked out by hand in the comments.
begin;
select * from no_plan();
select tests.fixture();

select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 612.55)', tests.uid('special'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 1000, %L, 'Rent', 500)$$,
  tests.uid('sales'), private.manila_today() - 20)), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 250.75, %L, 'Medicine')$$,
  tests.uid('special'), private.manila_today() - 5)), 'ok 1', 'setup: the Owner''s step works');

-- One attendance day, as the clock and the Owner's settings would have kept it.
create function pg_temp.day(p_who text, p_days_ago int, p_type text, p_late int, p_rule text,
  p_overtime int default 0, p_closed boolean default true)
returns void language sql as $$
  insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type,
    late_minutes, day_type, day_credit, overtime_minutes, rules)
  values ('tmain', tests.uid(p_who), initcap(p_who), private.manila_today() - p_days_ago, 'worked',
    (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '6 hours',
    case when p_closed then (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '18 hours' end,
    case when p_type = 'afternoon_half' then 'afternoon' else 'morning' end,
    p_late, case when p_closed then p_type end,
    case when p_closed then (case when p_type = 'whole' then 1 else 0.5 end) end,
    p_overtime,
    jsonb_build_object('lateRule', p_rule, 'lateFlat', 50, 'paidMinutesPerDay', 480));
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- Sales, ₱500.00 a day, flat ₱50 per late day:
--   2 whole days (one 10 min late), 1 morning half day, 1 day still open (20 min late, not counted).
select pg_temp.day('sales', 10, 'whole', 10, 'flat');
select pg_temp.day('sales', 9, 'whole', 0, 'flat');
select pg_temp.day('sales', 8, 'morning_half', 0, 'flat');
select pg_temp.day('sales', 7, 'whole', 20, 'flat', 0, false);
-- Special Sales, ₱612.55 a day, late by the minute (480 paid minutes a day):
--   1 afternoon half day 30 min late, 1 whole day with 45 min overtime.
select pg_temp.day('special', 6, 'afternoon_half', 30, 'minutes');
select pg_temp.day('special', 5, 'whole', 0, 'minutes', 45);
-- A former Sales member (deactivated, no rate) who still worked one whole day in the range.
select pg_temp.day('former', 4, 'whole', 0, 'none');
-- Outside the range (12 days ago): never counted.
select pg_temp.day('sales', 12, 'whole', 0, 'flat');

create function pg_temp.slip(p_who text) returns public.payslips language sql as $$
  select s.* from public.payslips s join public.payroll_runs r on r.id = s.run_id
  where s.user_id = tests.uid(p_who) and r.status = 'draft';
$$;
create function pg_temp.draft() returns uuid language sql as $$
  select id from public.payroll_runs where status = 'draft';
$$;

-- ---- Who, and the switch -------------------------------------------------------------------------
select is(tests.run(caller, format('select public.create_payroll_run(%L, %L)', private.manila_today() - 10,
  private.manila_today() - 1)), '42501', caller || ' cannot start a pay run')
from unnest(array['sales', 'special', 'owner_aal1', 'deactivated', 'anon']) as caller;
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 10,
  private.manila_today())), 'ok', 'the Owner starts a run for the last 10 days and today');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today(),
  private.manila_today())), 'draft_exists', 'only one draft at a time');

select is((select string_agg(user_name, ', ' order by user_name) from public.payslips),
  'Former, Gone, Sales, Special',
  'one payslip each: active staff (Gone has no days: ₱0.00), and the former member who worked a day (never the Owner)');

-- ---- The pay ---------------------------------------------------------------------------------------
-- Sales: 2 whole + 1 half day = 2.5 days x ₱500.00 = ₱1,250.00; late: one closed late day, flat ₱50.00;
-- vale: ₱500.00 of the ₱1,000.00 (per-run amount); net 1,250.00 - 50.00 - 500.00 = ₱700.00.
select is((select row(whole_days, half_days, day_credit, open_days, late_days, late_minutes)::text from pg_temp.slip('sales')),
  '(2,1,2.5,1,1,10)', 'Sales: 2 whole days, 1 half day, 1 day still open (not paid), 1 closed late day of 10 min');
select is((select gross from pg_temp.slip('sales')), 1250.00::numeric(12, 2), 'Sales gross ₱1,250.00 (2.5 x ₱500.00)');
select is((select late_deduction from pg_temp.slip('sales')), 50.00::numeric(12, 2), 'late ₱50.00 (the open day is not counted)');
select is((select string_agg(category || ' ' || amount || ' ' || note, '; ') from public.payslip_lines
  where payslip_id = (pg_temp.slip('sales')).id), 'advance 500.00 Rent', 'vale ₱500.00 of ₱1,000.00');
select is((select net from pg_temp.slip('sales')), 700.00::numeric(12, 2), 'Sales net ₱700.00');

-- Special: 0.5 + 1 = 1.5 days x ₱612.55 = ₱918.825, ₱918.83; late 612.55 / 480 x 30 = ₱38.284..., ₱38.28;
-- vale all of ₱250.75; net 918.83 - 38.28 - 250.75 = ₱629.80. Overtime 45 min, shown only.
select is((select gross from pg_temp.slip('special')), 918.83::numeric(12, 2), 'Special gross ₱918.83 (to the centavo)');
select is((select late_deduction from pg_temp.slip('special')), 38.28::numeric(12, 2), 'late by the minute ₱38.28');
select is((select deductions from pg_temp.slip('special')), 250.75::numeric(12, 2), 'the whole ₱250.75 vale');
select is((select net from pg_temp.slip('special')), 629.80::numeric(12, 2), 'Special net ₱629.80');
select is((select overtime_minutes from pg_temp.slip('special')), 45, 'overtime minutes are kept, for information');

-- Former: no rate yet, so nothing is paid until the Owner sets one.
select is((select row(daily_rate, day_credit, gross, net)::text from pg_temp.slip('former')), '(,1.0,0.00,0.00)',
  'no daily rate: the day counts, the pay waits for the rate');

-- ---- Reading -------------------------------------------------------------------------------------
select is(tests.rows('owner', 'select * from public.payslips'), 4::bigint, 'the Owner reads the payslips');
select is(tests.rows(caller, 'select * from public.' || t), 0::bigint, caller || ' reads nothing from ' || t)
from unnest(array['sales', 'special', 'owner_aal1', 'other_owner']) as caller
cross join unnest(array['payroll_runs', 'payslips', 'payslip_lines']) as t;
select is(tests.run('owner', 'delete from public.payslips'), '42501', 'nobody writes payslips directly');

-- ---- Recalculate after a new rate, and a cancelled advance -----------------------------------------
select is(tests.run('owner', format('select public.set_daily_rate(%L, 520)', tests.uid('sales'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 400)', tests.uid('former'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', pg_temp.draft())), 'ok 1',
  'the Owner recalculates the draft');
-- Sales: 2.5 x ₱520.00 = ₱1,300.00; net 1,300.00 - 50.00 - 500.00 = ₱750.00. Former: 1 x ₱400.00.
select is((select net from pg_temp.slip('sales')), 750.00::numeric(12, 2), 'Sales net ₱750.00 at the new rate');
select is((select net from pg_temp.slip('former')), 400.00::numeric(12, 2), 'Former net ₱400.00');

select is(tests.run('owner', format($$select public.cancel_cash_advance(%L, 'Paid back in cash')$$,
  (select id from public.cash_advances where user_id = tests.uid('special')))), 'ok 1', 'the Owner cancels Special''s advance');
-- 918.83 - 38.28 = ₱880.55
select is((select net from pg_temp.slip('special')), 880.55::numeric(12, 2), 'its line leaves the draft: Special net ₱880.55');

-- ---- After a finalized run (finalizing itself is part 3; set here directly) ------------------------
update public.payroll_runs set status = 'finalized', finalized_at = now(), finalized_by = tests.uid('owner');
select is(private.advance_left((select id from public.cash_advances where user_id = tests.uid('sales'))),
  500.00::numeric, '₱500.00 of Sales'' vale is left after the finalized run');
select is(tests.message('owner', format($$select public.cancel_cash_advance(%L, 'Oops')$$,
  (select id from public.cash_advances where user_id = tests.uid('sales')))), 'already_deducted',
  'an advance partly paid back can''t be cancelled');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 3,
  private.manila_today())), 'overlaps_finalized', 'a range overlapping a finalized run is refused');
select is(tests.message('owner', format('select public.recalculate_payroll_run(%L)',
  (select id from public.payroll_runs))), 'run_finalized', 'a finalized run is not recalculated');
select is(tests.message('owner', format('select public.delete_payroll_draft(%L)',
  (select id from public.payroll_runs))), 'run_finalized', 'nor deleted');

-- A next run (tomorrow on): no days yet, so nothing to take the last ₱500.00 of the vale from; it
-- stays owed (changed Dec 19, 2026: before, it went to −₱500.00 and the vale was lost).
update public.payroll_runs set period_end = private.manila_today() - 1, period_start = private.manila_today() - 10;
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today(),
  private.manila_today())), 'ok', 'a run for today only, after the finalized one');
select is((select row(gross, deductions, net)::text from pg_temp.slip('sales')), '(0.00,0.00,0.00)',
  'no pay, no vale: net ₱0.00');

-- ---- Ranges ---------------------------------------------------------------------------------------
select is(tests.run('owner', format('select public.delete_payroll_draft(%L)', pg_temp.draft())), 'ok 1',
  'the Owner deletes the draft');
select is((select count(*) from public.payslips s join public.payroll_runs r on r.id = s.run_id where r.status = 'draft'),
  0::bigint, 'and its payslips go with it');
select is(tests.run('owner', format('select public.create_payroll_run(%L, %L)', s, e)), '22023', 'refused: ' || why)
from (values
  (private.manila_today(), private.manila_today() + 1, 'a range ending in the future'),
  (private.manila_today(), private.manila_today() - 1, 'the end before the start'),
  (private.manila_today() - 70, private.manila_today() - 5, 'more than 63 days')
) as t (s, e, why);
select is((select string_agg(action, ' ' order by action) from public.audit_logs where action like 'payroll.run%'),
  'payroll.runCreate payroll.runCreate payroll.runDelete', 'runs created and deleted are audit-logged');

select is(tests.message('owner', $$select public.set_feature('payroll', false)$$), 'ok', 'Payroll off');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today(),
  private.manila_today())), 'feature_off', 'no run with the switch off');

select * from finish();
rollback;
