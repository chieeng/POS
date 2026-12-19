-- Payroll, found in the Dec 19, 2026 review (PAY-04, PAY-06): a vale never takes more than the pay,
-- so nothing of it is lost; a reopened run keeps the rates it was finished with; attendance and
-- marking paid wait for a finalize or reopen that is under way.
begin;
select * from no_plan();
select tests.fixture();

select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 600, %L, 'First')$$,
  tests.uid('sales'), private.manila_today() - 9)), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 700, %L, 'Second', 300)$$,
  tests.uid('sales'), private.manila_today() - 8)), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 1000, %L, 'Special vale')$$,
  tests.uid('special'), private.manila_today() - 8)), 'ok 1', 'setup: the Owner''s step works');

create function pg_temp.day(p_who text, p_days_ago int) returns void language sql as $$
  insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type,
    late_minutes, day_type, day_credit, rules)
  values ('tmain', tests.uid(p_who), initcap(p_who), private.manila_today() - p_days_ago, 'worked',
    (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '6 hours',
    (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '18 hours',
    'morning', 0, 'whole', 1, jsonb_build_object('lateRule', 'none', 'lateFlat', 0, 'paidMinutesPerDay', 480));
$$;
create function pg_temp.slip(p_who text) returns public.payslips language sql as $$
  select * from public.payslips where user_id = tests.uid(p_who);
$$;
create function pg_temp.vales(p_who text) returns text language sql as $$
  select string_agg(l.note || ' ' || l.amount, ', ' order by l.note) from public.payslip_lines l
  where l.payslip_id = (pg_temp.slip(p_who)).id and l.category = 'advance';
$$;
create function pg_temp.left_of(p_note text) returns numeric language sql as $$
  select private.advance_left(id) from public.cash_advances where note = p_note;
$$;

-- Sales, ₱500.00: 1 day. Vale: 600 (all at once) and 700 (300 a run), given in that order.
select pg_temp.day('sales', 5);
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 5,
  private.manila_today() - 1)), 'ok', 'setup: the Owner''s step works');
select is(pg_temp.vales('sales'), 'First 500.00', 'the vale takes only the ₱500.00 there is, the oldest first');
select is((pg_temp.slip('sales')).net, 0.00::numeric(12, 2), 'net ₱0.00, never below zero because of a vale');
select is(pg_temp.vales('special'), null, 'nothing comes off a payslip that pays nothing');

-- + ₱250.00 bonus: 750 to take from: First 600, Second 150 (of its 300).
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'addition', 'bonus', 250, 'Bonus')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'a bonus is added');
select is(pg_temp.vales('sales'), 'First 600.00, Second 150.00', 'with more pay, more of the vales comes off');
select is((pg_temp.slip('sales')).net, 0.00::numeric(12, 2), 'net ₱0.00');
-- A ₱200.00 shortage: 750 - 200 = 550 left for the vales.
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'deduction', 'shortage', 200, 'Short')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'a shortage is added');
select is(pg_temp.vales('sales'), 'First 550.00', 'the Owner''s deduction goes first, the vale takes what is left');
-- A ₱600.00 deduction is more than the pay: that is still below zero, with a warning (PAY-05).
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'deduction', 'other', 600, 'Uniform')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'a deduction bigger than the pay');
select is((pg_temp.slip('sales')).net, -50.00::numeric(12, 2), 'net −₱50.00 (500 + 250 − 200 − 600), and no vale');
select is(pg_temp.vales('sales'), null, 'no vale line');
select is(tests.run('owner', format('select public.remove_payslip_line(%L)',
  (select id from public.payslip_lines where note = 'Uniform'))), 'ok 1', 'taken off again');
select is(pg_temp.vales('sales'), 'First 550.00', 'the vale comes back');

select is(tests.message('owner', format('select public.finalize_payroll_run(%L, 0)',
  (select id from public.payroll_runs))), 'ok', 'the Owner finalizes');
select is((select status from public.payroll_runs), 'finalized', 'finalized');
select is(array[pg_temp.left_of('First'), pg_temp.left_of('Second'), pg_temp.left_of('Special vale')],
  array[50.00, 700.00, 1000.00], 'what was not taken is still owed: ₱50.00, ₱700.00 and ₱1,000.00');

select is(tests.rows('owner', 'select * from public.advance_balances() where left_amount in (50, 700, 1000)'), 3::bigint,
  'the Owner reads what is still owed');
select is(tests.run(caller, 'select * from public.advance_balances()'), '42501', caller || ' does not')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;

-- ---- A reopened run keeps its rates ----------------------------------------------------------------
select is(tests.run('owner', format('select public.set_daily_rate(%L, 600)', tests.uid('sales'))), 'ok 1', 'the rate goes up to ₱600.00');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 400)', tests.uid('special'))), 'ok 1', 'Special gets a first rate');
select is(tests.run('owner', format($$select public.reopen_payroll_run(%L, 'A missed day')$$,
  (select id from public.payroll_runs))), 'ok 1', 'the Owner reopens the run');
select pg_temp.day('sales', 4);
select pg_temp.day('special', 4);
select is(tests.run('owner', format('select public.recalculate_payroll_run(%L)', (select id from public.payroll_runs))),
  'ok 1', 'and recalculates it');
select is((select row(daily_rate, gross)::text from pg_temp.slip('sales')), '(500.00,1000.00)',
  'the day added is paid at ₱500.00, the rate this run was finished with, not ₱600.00');
select is((select row(daily_rate, gross)::text from pg_temp.slip('special')), '(400.00,400.00)',
  'someone who had no rate gets today''s');
select isnt((select reopened_at from public.payroll_runs), null, 'the run says it was reopened');
-- Throwing the draft away and starting again uses today's rates.
select is(tests.run('owner', format('select public.delete_payroll_draft(%L)', (select id from public.payroll_runs))),
  'ok 1', 'the Owner deletes the reopened draft');
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 5,
  private.manila_today() - 1)), 'ok', 'and starts it again');
select is((pg_temp.slip('sales')).daily_rate, 600.00::numeric(12, 2), 'a new run uses today''s rate');

-- ---- The locks, as written (two sessions can't be run inside one test) -------------------------------
select ok(pg_get_functiondef('private.attendance_payroll_lock()'::regprocedure) ~* 'for share',
  'an attendance change waits for a finalize under way');
select ok(pg_get_functiondef(f::regprocedure) ~* 'payroll_runs[^;]*for update', f || ' waits for a reopen under way')
from unnest(array['private.mark_payslip_paid(uuid, date, text, text, text)',
  'private.undo_payslip_paid(uuid, text, text)']) as f;

select * from finish();
rollback;
