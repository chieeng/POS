-- Utang money given back (CRED-03; Ritchie's decision of Dec 23, 2026): staff ask and the Owner
-- approves, or the Owner gives it back directly; cash out of today's open drawer, GCash and Maya
-- with the reference; the credit stays usable until then, and nothing is given back twice.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 50, 100, true);
update public.branches set round_cash = true where id = 'tmain';

-- Customers the store owes: they paid utang that was taken off afterwards.
insert into public.customers (id, branch_id, name, credit_limit, balance, created_by, created_by_name)
select ('00000000-0000-4000-8000-0000000000f' || n)::uuid, 'tmain', name, 0, -owed, tests.uid('owner'), 'Owner'
from (values (1, 'Nena', 150.50), (2, 'Ben', 20), (3, 'Joy', 30), (4, 'Kim', 10), (5, 'Paid Up', 0)) v (n, name, owed);
insert into public.credit_ledger (branch_id, customer_id, type, amount, balance_after, method, reference, user_id, user_name)
select 'tmain', id, 'payment', balance, balance, 'gcash', 'PAID' || upper(left(name, 3)), tests.uid('sales'), 'Sales'
from public.customers where balance < 0;

create function pg_temp.c(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000000f' || p_n)::uuid;
$$;
create function pg_temp.j(p_caller text, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_caller);
  execute 'select to_jsonb(' || p_sql || ')' into v;
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.ask(p_n int, p_method text) returns text language sql as $$
  select format('select public.request_credit_refund(%L, %L, %L, %L)', pg_temp.c(p_n), p_method, 'The sale was voided', 'A1B2');
$$;
create function pg_temp.give(p_id int, p_n int, p_method text, p_amount numeric, p_ref text default null) returns text language sql as $$
  select format('select public.give_credit_refund(%L, %L, %L, %s, %L, %L)',
    ('00000000-0000-4000-8000-0000000008' || lpad(p_id::text, 2, '0'))::uuid, pg_temp.c(p_n), p_method, p_amount, p_ref, 'A1B2');
$$;
create function pg_temp.decide(p_ok boolean, p_ref text default null) returns text language sql as $$
  select format('select public.decide_approval(%L, %L, null, %L, %L)', (
    select id from public.approval_requests where type = 'credit_refund' and status = 'pending' order by created_at desc limit 1), p_ok, 'A1B2', p_ref);
$$;
create function pg_temp.balance(p_n int) returns numeric language sql as $$
  select balance from public.customers where id = pg_temp.c(p_n);
$$;
create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' and business_date = private.manila_today();
$$;
create function pg_temp.sell(p_n int, p_customer int, p_qty int) returns text language sql as $$
  select format('select public.complete_sale(%L, %L)', jsonb_build_object(
    'id', ('00000000-0000-4000-8000-0000000007' || lpad(p_n::text, 2, '0'))::uuid,
    'receipt_no', (select pr.user_code from public.profiles pr where pr.id = tests.uid('sales'))
      || '-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD') || '-A1B2-' || p_n,
    'made_at', now(), 'offline', false, 'round_cash', true, 'vat_rate', null, 'total', p_qty * 50,
    'lines', jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-0000000000a1', 'qty', p_qty, 'unit_price', 50)),
    'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount', p_qty * 50)),
    'customer_id', pg_temp.c(p_customer)), 'A1B2');
$$;
grant execute on all functions in schema pg_temp to authenticated;

select is(tests.run('sales', $$select public.open_drawer('{"1": 1000}', null, 'A1B2')$$), 'ok 1', 'today''s drawer opens with 1,000');

-- ---- Switch OFF: nothing --------------------------------------------------------------------------
select is(tests.message('sales', pg_temp.ask(1, 'cash')), 'feature_off', 'OFF: staff can''t ask');
select is(tests.message('owner', pg_temp.give(1, 1, 'cash', 150.50)), 'feature_off', 'OFF: the Owner can''t give it back');
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) ? 'utangBack', false, 'OFF: the drawer report has nothing new');
update public.branches set features = features || '{"credit": true}' where id = 'tmain';

-- ---- Who ------------------------------------------------------------------------------------------
select is(tests.run(caller, pg_temp.ask(1, 'cash')), '42501', caller || ' cannot ask')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner']) caller;
select is(tests.run(caller, pg_temp.give(1, 1, 'cash', 150.50)), '42501', caller || ' cannot give money back')
from unnest(array['anon', 'deactivated', 'sales', 'special', 'owner_aal1']) caller;

-- ---- Asking ---------------------------------------------------------------------------------------
select is(tests.message('sales', pg_temp.ask(5, 'cash')), 'nothing_owed', 'nothing to give back when the store owes nothing');
select is(tests.message('sales', pg_temp.ask(1, 'card')), 'invalid_input', 'cash, GCash or Maya only');
select is(tests.run('sales', pg_temp.ask(1, 'cash')), 'ok 1', 'Sales asks to give Nena her 150.50 back in cash');
select is(tests.message('sales', pg_temp.ask(1, 'gcash')), 'request_pending', 'one at a time');
select is((select (before ->> 'balance', after ->> 'customer', after ->> 'amount', after ->> 'method', reason)::text
  from public.approval_requests where type = 'credit_refund'),
  '(-150.50,Nena,150.50,cash,"The sale was voided")', 'the request has what the store owes, the method and the reason');
select is(pg_temp.j('sales', format('public.credit_customer(%L, null, 50)', pg_temp.c(1))) -> 'refundPending',
  '{"mine": true, "amount": 150.50, "method": "cash"}'::jsonb, 'the customer page shows it waiting');
select is(pg_temp.j('special', format('public.credit_customer(%L, null, 50)', pg_temp.c(1))) -> 'refundPending' ->> 'mine',
  'false', 'to everyone; it says whose it is');
select is(pg_temp.j('sales', format('public.credit_customer(%L, null, 50)', pg_temp.c(2))) -> 'refundPending',
  'null'::jsonb, 'nothing waiting for another customer');
select is((select count(*)::int from public.audit_logs where action = 'approval.request' and after ->> 'type' = 'credit_refund'), 1, 'the request is in the audit log');

-- ---- The credit stays usable until it is given back -------------------------------------------------
select is(tests.run('sales', pg_temp.sell(1, 1, 1)), 'ok 1', 'Nena buys 50 on utang: it comes off what the store owes');
select is(pg_temp.balance(1), -100.50, 'the store owes her 100.50 now');
select is(tests.message('owner', pg_temp.decide(true)), 'request_outdated', 'so 150.50 can''t be given back any more');
select is(pg_temp.balance(1), -100.50, 'and nothing moved');
select is(tests.run('owner', pg_temp.decide(false)), 'ok 1', 'the Owner rejects it');
select is(tests.run('sales', pg_temp.ask(1, 'cash')), 'ok 1', 'Sales asks again, for 100.50');

-- ---- Approving gives it back: cash out of today's drawer ------------------------------------------
select is(tests.run('owner', pg_temp.decide(true)), 'ok 1', 'the Owner approves: handed back now');
select is(pg_temp.balance(1), 0.00, 'Nena is owed nothing');
select is((select (type, amount, balance_after, method, cash_amount, session_id = pg_temp.drawer(), user_name)::text
  from public.credit_ledger where customer_id = pg_temp.c(1) order by seq desc limit 1),
  '(refund,100.50,0.00,cash,101.00,t,Owner)', 'the ledger line: 100.50 off what the store owes, 101 cash in pesos, by the Owner who approved');
select is(private.drawer_expected(pg_temp.drawer()), 899.00::numeric(12, 2), '1,000 − 101 cash given back');
select is((select (after ->> 'amount', after ->> 'cash', after ->> 'balanceBefore', after ->> 'balanceAfter', (after ->> 'request') is not null)::text
  from public.audit_logs where action = 'credit.refund'), '(100.50,101.00,-100.50,0.00,t)', 'in the audit log, with the request');
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) -> 'utangBack' -> 'cash', '101.00'::jsonb, 'the drawer report has the cash given back');
select is((pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) -> 'utangBack' -> 'list' -> 0) - 'id' - 'at',
  '{"by": "Owner", "amount": 101.00, "method": "cash", "customer": "Nena", "reference": null}'::jsonb, 'and lists it');
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) ? 'count', true, 'the rest of the report is as before');
select is(tests.message('sales', pg_temp.ask(1, 'cash')), 'nothing_owed', 'nothing is given back twice');

-- Aging: the money given back undoes the payment, so a new utang sale is owed again.
update public.customers set credit_limit = 500 where id = pg_temp.c(1);
select is(tests.run('sales', pg_temp.sell(2, 1, 1)), 'ok 1', 'Nena buys 50 more on utang');
select is((select c -> 'aging' from jsonb_array_elements(pg_temp.j('sales', 'public.credit_customers()') -> 'customers') c where c ->> 'name' = 'Nena'),
  '{"d30": 50.00, "d60": 0, "d90": 0, "over": 0}'::jsonb, 'and owes it in 0-30 days');

-- ---- The Owner gives it back directly, by GCash -----------------------------------------------------
select is(tests.message('owner', pg_temp.give(1, 2, 'gcash', 20)), 'invalid_input', 'GCash needs the reference of the money sent');
select is(tests.message('owner', pg_temp.give(1, 2, 'gcash', 15, 'GC2020')), 'balance_changed', 'only what the Owner saw owed');
select is(pg_temp.j('owner', replace(pg_temp.give(1, 2, 'gcash', 20, 'gc 2020'), 'select ', '')) - 'id' - 'at',
  '{"by": "Owner", "cash": null, "after": 0.00, "amount": 20.00, "before": -20.00, "method": "gcash", "customer": "Ben", "reference": "GC2020"}'::jsonb,
  'the Owner sends Ben 20 by GCash: the note shows before and after');
select is(tests.run('owner', pg_temp.give(1, 2, 'gcash', 20, 'GC2020')), 'ok 1', 'sent again after a lost answer');
select is((select count(*)::int from public.credit_ledger where customer_id = pg_temp.c(2) and type = 'refund'), 1, 'given back once');
select is(private.drawer_expected(pg_temp.drawer()), 899.00::numeric(12, 2), 'GCash is not in the drawer');
select is(tests.message('owner', pg_temp.give(2, 2, 'gcash', 0, 'GC3030')), 'nothing_owed', 'nothing more to give Ben');

-- ---- A Maya request: the Owner types the reference when approving -------------------------------------
select is(tests.run('special', pg_temp.ask(3, 'maya')), 'ok 1', 'Special Sales asks for Joy, by Maya');
select is(tests.message('owner', pg_temp.decide(true)), 'invalid_input', 'approving needs the reference');
select is(tests.run('owner', pg_temp.decide(true, 'MY3030')), 'ok 1', 'approved with it');
select is(pg_temp.balance(3), 0.00, 'Joy is owed nothing');
select is(private.drawer_expected(pg_temp.drawer()), 899.00::numeric(12, 2), 'the drawer did not change');

-- ---- No open drawer: no cash back ------------------------------------------------------------------
select is(tests.run('sales', pg_temp.ask(4, 'cash')), 'ok 1', 'Sales asks for Kim, in cash');
update public.drawer_sessions set status = 'not_counted', closed_at = now() where id = pg_temp.drawer();
select is(tests.message('owner', pg_temp.decide(true)), 'drawer_not_open', 'no cash back without today''s open drawer');
select is(tests.message('owner', pg_temp.give(3, 4, 'cash', 10)), 'drawer_not_open', 'directly neither');
select is(tests.message('owner', pg_temp.give(3, 4, 'maya', 10, 'MY3030')), 'duplicate_reference', 'a reference is used once');
select is(tests.run('owner', pg_temp.give(3, 4, 'maya', 10, 'MY1010')), 'ok 1', 'Maya works anytime');
select is(tests.message('owner', pg_temp.decide(true)), 'request_outdated', 'and the cash request is outdated now');
select is(tests.run('owner', pg_temp.decide(false)), 'ok 1', 'so the Owner rejects it');

-- ---- Switched off with a request waiting ----------------------------------------------------------
update public.customers set balance = -5 where id = pg_temp.c(5);
select is(tests.run('sales', pg_temp.ask(5, 'gcash')), 'ok 1', 'a request waiting');
update public.branches set features = features - 'credit' where id = 'tmain';
select is(tests.message('owner', pg_temp.decide(true, 'GC5050')), 'request_outdated', 'OFF: it can''t be approved');
select is(tests.run('owner', 'select * from public.credit_ledger'), '42501', 'the ledger is still read only through the app''s calls');

select * from finish();
rollback;
