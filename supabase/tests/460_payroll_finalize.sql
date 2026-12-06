-- Payroll part 3 (PAY-03, PAY-05, PAY-06): the Owner's additions and deductions, the warnings,
-- finalizing, the attendance lock and reopening. Every peso below is worked out in the comments.
begin;
select * from no_plan();
select tests.fixture();

select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 600)', tests.uid('special'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 100, %L, 'Load')$$,
  tests.uid('special'), private.manila_today() - 3)), 'ok 1', 'setup: the Owner''s step works');

create function pg_temp.day(p_who text, p_days_ago int, p_late int, p_closed boolean default true)
returns void language sql as $$
  insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type,
    late_minutes, day_type, day_credit, rules)
  values ('tmain', tests.uid(p_who), initcap(p_who), private.manila_today() - p_days_ago, 'worked',
    (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '6 hours',
    case when p_closed then (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '18 hours' end,
    'morning', p_late, case when p_closed then 'whole' end, case when p_closed then 1 end,
    jsonb_build_object('lateRule', 'flat', 'lateFlat', 50, 'paidMinutesPerDay', 480));
$$;
create function pg_temp.slip(p_who text) returns public.payslips language sql as $$
  select s.* from public.payslips s join public.payroll_runs r on r.id = s.run_id
  where s.user_id = tests.uid(p_who) and r.period_end = private.manila_today() - 1;
$$;
create function pg_temp.run() returns public.payroll_runs language sql as $$
  select * from public.payroll_runs where period_end = private.manila_today() - 1;
$$;
create function pg_temp.line(p_note text) returns uuid language sql as $$
  select id from public.payslip_lines where note = p_note;
$$;

-- Sales, ₱500.00: 2 closed whole days (one 10 min late, flat ₱50.00) and 1 day still open.
select pg_temp.day('sales', 5, 0);
select pg_temp.day('sales', 4, 10);
select pg_temp.day('sales', 3, 0, false);
-- Special, ₱600.00: 1 closed whole day; a ₱100.00 vale.
select pg_temp.day('special', 4, 0);

select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 5,
  private.manila_today() - 1)), 'ok', 'the Owner starts a run for the last 5 days, today not included');
-- Sales: 2 x ₱500.00 - ₱50.00 = ₱950.00. Special: ₱600.00 - ₱100.00 = ₱500.00.
select is((select net from pg_temp.slip('sales')), 950.00::numeric(12, 2), 'Sales starts at ₱950.00');
select is((select net from pg_temp.slip('special')), 500.00::numeric(12, 2), 'Special starts at ₱500.00');

-- ---- Who ---------------------------------------------------------------------------------------------
select is(tests.run(caller, format($$select public.add_payslip_line(%L, 'addition', 'bonus', 100, 'Hi')$$,
  (pg_temp.slip('sales')).id)), '42501', caller || ' cannot add a line')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.run(caller, format('select public.payroll_pending_fixes(%L)', (pg_temp.run()).id)), '42501',
  caller || ' cannot read the warnings')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.message('other_owner', format($$select public.add_payslip_line(%L, 'addition', 'bonus', 100, 'Hi')$$,
  (pg_temp.slip('sales')).id)), 'feature_off', 'another store''s Owner (switch OFF there) cannot');

-- ---- The Owner's lines (PAY-03) --------------------------------------------------------------------------
select is(tests.run('owner', format('select public.add_payslip_line(%L, %L, %L, %s, %L)',
  (pg_temp.slip('sales')).id, k, c, a, n)), '22023', 'refused: ' || why)
from (values
  ('addition', 'shortage', '100', 'Short', 'a shortage is never an addition'),
  ('deduction', 'bonus', '100', 'Bonus', 'a bonus is never a deduction'),
  ('deduction', 'advance', '100', 'Vale', 'vale lines come from the advances, not typed'),
  ('deduction', 'holiday', '100', 'Holiday', 'holiday pay is an addition'),
  ('addition', 'bonus', '0', 'Zero', 'nothing'),
  ('addition', 'bonus', '1.005', 'Half centavo', 'less than a centavo'),
  ('addition', 'bonus', '100', '  ', 'no note')
) as t(k, c, a, n, why);

select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'addition', 'bonus', 200, ' Christmas ')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'the Owner adds a ₱200.00 bonus to Sales');
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'deduction', 'shortage', 120.25, 'Drawer short Dec 2')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'and a ₱120.25 shortage');
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'addition', 'holiday', 300.50, 'Dec 8 holiday')$$,
  (pg_temp.slip('special')).id)), 'ok 1', 'and ₱300.50 holiday pay to Special');
-- Sales: 950.00 + 200.00 - 120.25 = ₱1,029.75. Special: 500.00 + 300.50 = ₱800.50.
select is((select row(additions, deductions, net)::text from pg_temp.slip('sales')), '(200.00,120.25,1029.75)',
  'Sales net ₱1,029.75');
select is((select net from pg_temp.slip('special')), 800.50::numeric(12, 2), 'Special net ₱800.50');
select is((select note from public.payslip_lines where amount = 200), 'Christmas', 'the note is kept, trimmed');
select is((select after ->> 'amount' from public.audit_logs where action = 'payroll.lineAdd' and after ->> 'category' = 'shortage'),
  '120.25', 'each line is audit-logged');

select is(tests.message('owner', format('select public.remove_payslip_line(%L)',
  (select id from public.payslip_lines where category = 'advance'))), 'advance_line',
  'a vale line is not removed here (the advance is cancelled instead)');
select is(tests.run('owner', format('select public.remove_payslip_line(%L)', pg_temp.line('Drawer short Dec 2'))), 'ok 1',
  'the Owner removes the shortage');
select is((select net from pg_temp.slip('sales')), 1150.00::numeric(12, 2), 'Sales net back up to ₱1,150.00');
select is((select before ->> 'amount' from public.audit_logs where action = 'payroll.lineRemove'), '120.25',
  'the removal is audit-logged');

select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', (pg_temp.run()).id)), 'ok 1',
  'setup: the Owner''s step works');
select is((select net from pg_temp.slip('sales')), 1150.00::numeric(12, 2), 'a recalculation keeps the Owner''s lines');

-- ---- Warnings and finalizing (PAY-05, PAY-06) ----------------------------------------------------------------
select is(tests.run('sales', format($$select public.request_attendance_fix(%L, null, '18:00', 'Forgot to clock out')$$,
  private.manila_today() - 3)), 'ok 1', 'setup: Sales asks for a fix of the open day');
select is(tests.message('owner', format('select public.payroll_pending_fixes(%L)', (pg_temp.run()).id)), 'ok',
  'the Owner reads the warnings');
select tests.as('owner');
select is(public.payroll_pending_fixes((select id from public.payroll_runs where status = 'draft')), 1,
  'one fix waits for a day in the run');
select tests.as_admin();

-- Today is not over: a run ending today can't be finalized.
update public.payroll_runs set period_end = private.manila_today() where id = (pg_temp.run()).id;
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 1950.50)',
  (select id from public.payroll_runs))), 'period_not_over', 'a run ending today is not finalized');
update public.payroll_runs set period_end = private.manila_today() - 1;

-- Shown total: 1,150.00 + 800.50 + Gone 0.00 = ₱1,950.50.
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 1900)', (pg_temp.run()).id)), 'ok',
  'setup: the Owner''s step works');
select is((pg_temp.run()).status, 'draft', 'a total that is not what the server has: not finalized (changed)');
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 1950.50)', (pg_temp.run()).id)),
  'open_days', 'refused while a day in the run has no time out');

-- The day is fixed (as the approved request would): the third whole day.
update public.attendance set out_at = in_at + interval '12 hours', day_type = 'whole', day_credit = 1
where user_id = tests.uid('sales') and out_at is null;
-- Sales: 3 x ₱500.00 - ₱50.00 + ₱200.00 = ₱1,650.00; the total is now ₱2,450.50.
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 1950.50)', (pg_temp.run()).id)), 'ok',
  'setup: the Owner''s step works');
select is((pg_temp.run()).status, 'draft', 'the attendance changed since the Owner looked: not finalized');
select is((select net from pg_temp.slip('sales')), 1650.00::numeric(12, 2), 'the draft now shows ₱1,650.00 for Sales');
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 2450.50)', (pg_temp.run()).id)),
  'pending_fixes', 'refused while a fix request waits');
update public.approval_requests set status = 'rejected', decided_at = now(), decided_by = tests.uid('owner')
where type = 'attendance_fix';

delete from public.pay_rates where user_id = tests.uid('special');
select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', (pg_temp.run()).id)), 'ok 1',
  'setup: the Owner''s step works');
-- Special without a rate: 0.00 + 300.50 - 100.00 = ₱200.50; total ₱1,850.50.
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 1850.50)', (pg_temp.run()).id)),
  'missing_rate', 'refused while someone who worked has no daily rate');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 600)', tests.uid('special'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', (pg_temp.run()).id)), 'ok 1',
  'setup: the Owner''s step works');

select is(tests.run(caller, format('select public.finalize_payroll_run(%L, 2450.50)', (pg_temp.run()).id)), '42501',
  caller || ' cannot finalize')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 2450.50)', (pg_temp.run()).id)), 'ok',
  'the Owner finalizes at ₱2,450.50');
select is((pg_temp.run()).status, 'finalized', 'the run is finalized');
select is((select after ->> 'net' from public.audit_logs where action = 'payroll.runFinalize'), '2450.50',
  'finalizing is audit-logged with the total');
select is(private.advance_left((select id from public.cash_advances where user_id = tests.uid('special'))), 0.00::numeric,
  'Special''s vale is paid back');

-- ---- Locked -----------------------------------------------------------------------------------------------
select is(tests.message('owner', format($$select public.add_payslip_line(%L, 'addition', 'bonus', 5, 'Late')$$,
  (pg_temp.slip('sales')).id)), 'run_finalized', 'no line is added to a finalized run');
select is(tests.message('owner', format('select public.remove_payslip_line(%L)', pg_temp.line('Christmas'))),
  'run_finalized', 'nor removed');
select is(tests.message('owner', format($$select public.fix_attendance(%L, %L, '07:00', '17:00', 'Wrong time')$$,
  tests.uid('sales'), private.manila_today() - 5)), 'payroll_locked', 'a day in the finalized run can''t be fixed');
select is(tests.message('owner', format($$select public.mark_attendance_day(%L, %L, 'absent', 'Sick')$$,
  tests.uid('sales'), private.manila_today() - 2)), 'payroll_locked', 'nor marked');
select throws_ok(format($$delete from public.attendance where user_id = %L$$, tests.uid('special')),
  'P0001', 'payroll_locked', 'nor deleted');
select lives_ok($$select pg_temp.day('special', 0, 0)$$, 'a day outside the run (today) is recorded as usual');

-- ---- Reopen (PAY-06) -------------------------------------------------------------------------------------
select is(tests.run(caller, format($$select public.reopen_payroll_run(%L, 'Wrong bonus')$$, (pg_temp.run()).id)), '42501',
  caller || ' cannot reopen')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.run('owner', format($$select public.reopen_payroll_run(%L, '  ')$$, (pg_temp.run()).id)), '22023',
  'a reason is required');
select is(tests.run('owner', format($$select public.reopen_payroll_run(%L, 'Wrong bonus')$$, (pg_temp.run()).id)), 'ok 1',
  'the Owner reopens with a reason');
select is((select row(status, finalized_at is null)::text from pg_temp.run()), '(draft,t)', 'the run is a draft again');
select is((select reason from public.audit_logs where action = 'payroll.runReopen'), 'Wrong bonus',
  'reopening is audit-logged with the reason');
select is(tests.message('owner', format($$select public.reopen_payroll_run(%L, 'Again')$$, (pg_temp.run()).id)),
  'not_finalized', 'a draft is not reopened');
select is(tests.message('owner', format($$select public.fix_attendance(%L, %L, '06:00', '18:00', 'Same')$$,
  tests.uid('sales'), private.manila_today() - 5)), 'ok', 'its days can be fixed again');
select is(private.advance_left((select id from public.cash_advances where user_id = tests.uid('special'))), 100.00::numeric,
  'the vale counts as not paid back while the run is a draft');

select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', (pg_temp.run()).id)), 'ok 1',
  'setup: the Owner''s step works');
select is(tests.message('owner', format('select public.finalize_payroll_run(%L, (select sum(net) from public.payslips))',
  (pg_temp.run()).id)), 'ok', 'setup: the Owner''s step works');
select is((pg_temp.run()).status, 'finalized', 'finalized again');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today(),
  private.manila_today())), 'ok', 'setup: the Owner''s step works');
select is(tests.message('owner', format($$select public.reopen_payroll_run(%L, 'Again')$$, (pg_temp.run()).id)),
  'draft_exists', 'not reopened while another draft is open');

-- ---- The switch -------------------------------------------------------------------------------------------
select is(tests.run('owner', $$select public.set_feature('payroll', false)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.message('owner', format('select public.payroll_pending_fixes(%L)', (pg_temp.run()).id)),
  'feature_off', 'with the switch OFF nothing of payroll answers');

select * from finish();
rollback;
