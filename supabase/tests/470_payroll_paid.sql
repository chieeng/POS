-- Payroll part 4 (PAY-07, PAY-08): marking payslips paid, and staff reading their own finalized
-- payslips while Payroll is ON.
begin;
select * from no_plan();
select tests.fixture();

select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'ok 1', 'setup: the Owner''s step works');

create function pg_temp.day(p_who text, p_days_ago int)
returns void language sql as $$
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
create function pg_temp.run_id() returns uuid language sql as $$ select id from public.payroll_runs; $$;

-- Sales, ₱500.00: 3 whole days = ₱1,500.00, plus a ₱100.00 bonus = ₱1,600.00.
select pg_temp.day('sales', 5);
select pg_temp.day('sales', 4);
select pg_temp.day('sales', 3);
select is(tests.message('owner', format('select public.create_payroll_run(%L, %L)', private.manila_today() - 5,
  private.manila_today() - 1)), 'ok', 'setup: the Owner''s step works');
select is(tests.run('owner', format($$select public.add_payslip_line(%L, 'addition', 'bonus', 100, 'Christmas')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'setup: the Owner''s step works');
select is((pg_temp.slip('sales')).net, 1600.00::numeric(12, 2), 'Sales net ₱1,600.00');

-- ---- A draft ---------------------------------------------------------------------------------------
select is(tests.rows(caller, 'select * from public.' || t), 0::bigint, caller || ' reads no draft ' || t)
from unnest(array['sales', 'special']) as caller
cross join unnest(array['payroll_runs', 'payslips', 'payslip_lines']) as t;
select is(tests.message('owner', format($$select public.mark_payslip_paid(%L, %L, 'cash', null)$$,
  (pg_temp.slip('sales')).id, private.manila_today())), 'not_finalized', 'a draft payslip is not marked paid');

select is(tests.message('owner', format('select public.finalize_payroll_run(%L, %s)', pg_temp.run_id(),
  (select sum(net) from public.payslips))), 'ok', 'setup: the Owner''s step works');
select is((select status from public.payroll_runs), 'finalized', 'setup: the run is finalized');

-- ---- Staff read their own (PAY-08) --------------------------------------------------------------------
select is(tests.rows('sales', 'select * from public.payslips'), 1::bigint, 'Sales reads one payslip');
select is(tests.rows('sales', format('select * from public.payslips where user_id = %L', tests.uid('sales'))), 1::bigint,
  'their own');
select is(tests.rows('sales', 'select * from public.payslip_lines'), 1::bigint, 'with its line');
select is(tests.rows('sales', 'select * from public.payroll_runs'), 1::bigint, 'and the run''s dates');
select is(tests.rows('special', 'select * from public.payslips'), 1::bigint, 'Special reads only their own payslip');
select is(tests.rows('special', 'select * from public.payslip_lines'), 0::bigint, 'and no one else''s lines');
select is(tests.rows('owner_aal1', 'select * from public.payslips'), 0::bigint, 'the Owner without the 2-step reads none');
select is(tests.rows('sales', 'select * from public.pay_rates'), 0::bigint, 'staff still read no daily rates table');
select is(tests.run('sales', 'update public.payslips set net = 99999'), '42501', 'staff never write payslips');

select is(tests.run('owner', $$select public.set_feature('payroll', false)$$), 'ok 1', 'setup: the Owner''s step works');
select is(tests.rows('sales', 'select * from public.payslips'), 0::bigint, 'with Payroll OFF staff read nothing');
select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'setup: the Owner''s step works');

-- ---- Mark paid (PAY-07) -------------------------------------------------------------------------------
select is(tests.run(caller, format($$select public.mark_payslip_paid(%L, %L, 'cash', null)$$,
  (pg_temp.slip('sales')).id, private.manila_today())), '42501', caller || ' cannot mark a payslip paid')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.run('owner', format('select public.mark_payslip_paid(%L, %L, %L, %L)', (pg_temp.slip('sales')).id, d, m, r)),
  '22023', 'refused: ' || why)
from (values
  (private.manila_today(), 'gcash', null, 'GCash without a reference'),
  (private.manila_today(), 'gcash', '  ', 'GCash with a blank reference'),
  (private.manila_today(), 'maya', 'M1', 'a method other than cash or GCash'),
  (private.manila_today() + 1, 'cash', null, 'a day in the future'),
  (private.manila_today() - 6, 'cash', null, 'a day before the run starts')
) as t(d, m, r, why);
select is(tests.message('owner', format($$select public.mark_payslip_paid(%L, %L, 'cash', null)$$,
  (pg_temp.slip('gone')).id, private.manila_today())), 'nothing_to_pay', 'a ₱0.00 payslip is not marked paid');

select is(tests.run('owner', format($$select public.mark_payslip_paid(%L, %L, 'gcash', ' GC-123 ')$$,
  (pg_temp.slip('sales')).id, private.manila_today())), 'ok 1', 'the Owner marks Sales paid by GCash');
select is((select row(paid_on = private.manila_today(), paid_method, paid_reference, paid_by = tests.uid('owner'))::text
  from pg_temp.slip('sales')), '(t,gcash,GC-123,t)', 'the day, method and reference are kept');
select is((select after ->> 'net' from public.audit_logs where action = 'payroll.paid'), '1600.00',
  'marking paid is audit-logged with the net');
select is(tests.message('owner', format($$select public.mark_payslip_paid(%L, %L, 'cash', null)$$,
  (pg_temp.slip('sales')).id, private.manila_today())), 'already_paid', 'a payslip is marked paid once');
select is(tests.rows('sales', $$select * from public.payslips where paid_method = 'gcash'$$), 1::bigint,
  'Sales sees that it was paid');

-- ---- Reopen and undo ------------------------------------------------------------------------------------
select is(tests.message('owner', format($$select public.reopen_payroll_run(%L, 'Wrong bonus')$$, pg_temp.run_id())),
  'has_paid', 'a run with a paid payslip is not reopened');
select is(tests.run(caller, format($$select public.undo_payslip_paid(%L, 'Wrong')$$, (pg_temp.slip('sales')).id)),
  '42501', caller || ' cannot undo it')
from unnest(array['sales', 'special', 'owner_aal1', 'anon']) as caller;
select is(tests.run('owner', format($$select public.undo_payslip_paid(%L, ' ')$$, (pg_temp.slip('sales')).id)),
  '22023', 'undoing needs a reason');
select is(tests.run('owner', format($$select public.undo_payslip_paid(%L, 'Sent to the wrong number')$$,
  (pg_temp.slip('sales')).id)), 'ok 1', 'the Owner undoes the mark');
select is((select paid_at is null and paid_method is null and paid_reference is null from pg_temp.slip('sales')), true,
  'the payslip is not paid any more');
select is((select reason || ' / ' || (before ->> 'reference') from public.audit_logs where action = 'payroll.paidUndo'),
  'Sent to the wrong number / GC-123', 'undoing is audit-logged with the reason and what was undone');
select is(tests.message('owner', format($$select public.undo_payslip_paid(%L, 'Again')$$, (pg_temp.slip('sales')).id)),
  'not_paid', 'an unpaid payslip has nothing to undo');

select is(tests.run('owner', format($$select public.mark_payslip_paid(%L, %L, 'cash', null)$$,
  (pg_temp.slip('sales')).id, private.manila_today() - 1)), 'ok 1', 'cash needs no reference');
select is(tests.run('owner', format($$select public.undo_payslip_paid(%L, 'Test')$$, (pg_temp.slip('sales')).id)),
  'ok 1', 'setup: the Owner''s step works');
select is(tests.message('owner', format($$select public.reopen_payroll_run(%L, 'Wrong bonus')$$, pg_temp.run_id())),
  'ok', 'with no paid payslip the run reopens');
select is(tests.rows('sales', 'select * from public.payslips'), 0::bigint, 'a reopened run is hidden from staff again');

select * from finish();
rollback;
