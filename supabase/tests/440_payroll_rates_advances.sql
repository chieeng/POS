-- Payroll part 1 (PAY-04, ATT-10): daily rates and cash advances, behind the "Payroll" switch.
-- The Owner (2-step) only; staff read nothing, their own rate included; every change is
-- audit-logged; amounts are pesos to the centavo.
begin;
select * from no_plan();
select tests.fixture();

-- ---- The switch ------------------------------------------------------------------------------------
select is(tests.message('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))),
  'feature_off', 'with the Payroll switch off, no rate can be set');
select is(tests.message('owner', format($$select public.add_cash_advance(%L, 1000, %L, 'Rent')$$,
  tests.uid('sales'), private.manila_today())), 'feature_off', 'nor an advance recorded');
select is(tests.run('owner', $$select public.set_feature('payroll', true)$$), 'ok 1', 'the Owner turns Payroll on');

-- ---- Daily rates ------------------------------------------------------------------------------------
select is(tests.run(caller, format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), '42501',
  caller || ' cannot set a daily rate')
from unnest(array['sales', 'special', 'owner_aal1', 'deactivated', 'no_profile', 'anon']) as caller;
select is(tests.message('other_owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'feature_off',
  'another store''s Owner is refused too (Payroll is off there, and the person is not theirs)');

select is(tests.run('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales'))), 'ok 1',
  'the Owner sets Sales'' daily rate to ₱500.00');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 612.5)', tests.uid('special'))), 'ok 1',
  'and Special Sales'' to ₱612.50');
select is(tests.run('owner', format('select public.set_daily_rate(%L, 520)', tests.uid('sales'))), 'ok 1',
  'and changes Sales'' rate to ₱520.00');
select is((select daily_rate from public.pay_rates where user_id = tests.uid('sales')), 520.00::numeric(12, 2),
  'the new rate is kept');

select is(tests.run('owner', format('select public.set_daily_rate(%L, %s)', tests.uid('sales'), rate)), '22023',
  'a daily rate of ' || rate || ' is refused')
from unnest(array['0', '-1', '100000.01', '500.005', 'null']) as rate;
select is(tests.message('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('owner'))), 'not_found',
  'the Owner has no daily rate (payroll is for Sales and Special Sales)');
select is(tests.message('owner', format('select public.set_daily_rate(%L, 500)', tests.uid('sales9'))), 'not_found',
  'nor does someone of another store');

select is(
  (select string_agg(coalesce(before ->> 'dailyRate', '-') || '>' || (after ->> 'dailyRate'), ' ' order by before ->> 'dailyRate' nulls first)
   from public.audit_logs where action = 'payroll.rate' and target_id = tests.uid('sales')::text),
  '->500 500.00>520',
  'each rate change is audit-logged with the old and new rate'
);
select is(tests.run('owner', format('select public.set_daily_rate(%L, 520)', tests.uid('sales'))), 'ok 1',
  'setting the same rate again is accepted');
select is((select count(*) from public.audit_logs where action = 'payroll.rate'), 3::bigint,
  'but writes no audit line');

-- Only the Owner of the branch reads rates; staff see none, their own included.
select is(tests.rows('owner', 'select * from public.pay_rates'), 2::bigint, 'the Owner reads both rates');
select is(tests.rows(caller, 'select * from public.pay_rates'), 0::bigint, caller || ' reads no rate')
from unnest(array['sales', 'special', 'owner_aal1', 'deactivated', 'no_profile', 'other_owner']) as caller;
select is(tests.rows('anon', 'select * from public.pay_rates'), -1::bigint, 'anon is refused outright');
select is(tests.run(caller, format('update public.pay_rates set daily_rate = 9999 where user_id = %L', tests.uid('sales'))),
  '42501', caller || ' cannot write a rate directly')
from unnest(array['sales', 'owner']) as caller;
select is(tests.run('owner', format('insert into public.pay_rates (user_id, branch_id, daily_rate, updated_by) values (%L, %L, 1, %L)',
  tests.uid('former'), 'tmain', tests.uid('owner'))), '42501', 'nor insert one');

-- ---- Cash advances (vale) ---------------------------------------------------------------------------
select is(tests.run(caller, format($$select public.add_cash_advance(%L, 1000, %L, 'Rent')$$,
  tests.uid('sales'), private.manila_today())), '42501', caller || ' cannot record an advance')
from unnest(array['sales', 'special', 'owner_aal1']) as caller;

select is(tests.run('owner', format($$select public.add_cash_advance(%L, 1000, %L, 'Rent', 500)$$,
  tests.uid('sales'), private.manila_today() - 3)), 'ok 1', 'the Owner records a ₱1,000.00 advance for Sales, ₱500.00 per run');
select is(tests.run('owner', format($$select public.add_cash_advance(%L, 250.75, %L, '  Medicine  ')$$,
  tests.uid('special'), private.manila_today())), 'ok 1', 'and a ₱250.75 advance for Special Sales, all in the next run');
select is((select note || ' ' || amount || ' ' || coalesce(per_run::text, 'all') from public.cash_advances
  where user_id = tests.uid('special')), 'Medicine 250.75 all', 'the note is trimmed; no per-run amount means all at once');

select is(tests.run('owner', format('select public.add_cash_advance(%L, %s, %L, %L, %s)', tests.uid('sales'),
  amount, private.manila_today() + days, note, per_run)), '22023', 'refused: ' || why)
from (values
  ('0', 0, 'Rent', 'null', 'a zero amount'),
  ('100.001', 0, 'Rent', 'null', 'a part of a centavo'),
  ('1000000.01', 0, 'Rent', 'null', 'more than ₱1,000,000'),
  ('100', 1, 'Rent', 'null', 'a day in the future'),
  ('100', -367, 'Rent', 'null', 'more than a year ago'),
  ('100', 0, '   ', 'null', 'no note'),
  ('100', 0, 'Rent', '150', 'more per run than the advance'),
  ('100', 0, 'Rent', '0', 'a zero per-run amount')
) as t (amount, days, note, per_run, why);
select is(tests.message('owner', format($$select public.add_cash_advance(%L, 100, %L, 'Rent')$$,
  tests.uid('owner'), private.manila_today())), 'not_found', 'the Owner gets no advance through payroll');

select is(tests.rows('owner', 'select * from public.cash_advances'), 2::bigint, 'the Owner reads both advances');
select is(tests.rows(caller, 'select * from public.cash_advances'), 0::bigint, caller || ' reads no advance')
from unnest(array['sales', 'special', 'owner_aal1', 'other_owner']) as caller;
select is((select count(*) from public.audit_logs where action = 'payroll.advance'), 2::bigint,
  'each advance is audit-logged');

-- Cancelling: a reason, once, logged; the row stays.
select is(tests.run('sales', format($$select public.cancel_cash_advance(id, 'Wrong') from public.cash_advances$$)), 'ok 0',
  'Sales sees no advance to cancel');
select is(tests.message('sales', format($$select public.cancel_cash_advance(%L, 'Wrong')$$,
  (select id from public.cash_advances where user_id = tests.uid('special')))), 'This account has no access.',
  'and cannot cancel one by its id');
select is(tests.run('owner', format($$select public.cancel_cash_advance(%L, '  ')$$,
  (select id from public.cash_advances where user_id = tests.uid('special')))), '22023', 'a cancel needs a reason');
select is(tests.run('owner', format($$select public.cancel_cash_advance(%L, 'Typed twice')$$,
  (select id from public.cash_advances where user_id = tests.uid('special')))), 'ok 1', 'the Owner cancels it with a reason');
select is(tests.message('owner', format($$select public.cancel_cash_advance(%L, 'Again')$$,
  (select id from public.cash_advances where user_id = tests.uid('special')))), 'already_cancelled', 'only once');
select is((select cancel_reason from public.cash_advances where user_id = tests.uid('special')), 'Typed twice',
  'the cancelled advance stays, with its reason');
select is((select reason || ' ' || (before ->> 'amount') from public.audit_logs where action = 'payroll.advanceCancel'),
  'Typed twice 250.75', 'the cancel is audit-logged with the amount and reason');

-- ---- Switch off again: nothing changes, nothing is lost -------------------------------------------
select is(tests.run('owner', $$select public.set_feature('payroll', false)$$), 'ok 1', 'the Owner turns Payroll off');
select is(tests.message('owner', format('select public.set_daily_rate(%L, 600)', tests.uid('sales'))), 'feature_off',
  'rates can no longer be changed');
select is(tests.rows('owner', 'select * from public.pay_rates'), 2::bigint, 'and the rates are kept');

select * from finish();
rollback;
