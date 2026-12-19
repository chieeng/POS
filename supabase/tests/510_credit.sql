-- Utang (SRS CRED-01 to CRED-05, POS-04, POS-12, POS-13, SHIFT-03, SHIFT-04, APPR-01; the owner's
-- decisions of Dec 7, 2026): behind the switch, limits set by the Owner, over the limit with an
-- approval, part cash and part utang, payments into today's drawer (cash) or by reference, the
-- ledger always adds up to the balance, and voids, returns and corrections put it right.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 50, 100, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'RICE', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 55, 100, true);

create temp table ids (key text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(p_key text) returns uuid language sql as $$ select id from ids where key = p_key; $$;
create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000007' || lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.pid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000006' || lpad(p_n::text, 2, '0'))::uuid;
$$;
-- A call that answers with a value, as someone.
create function pg_temp.j(p_caller text, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_caller);
  execute 'select to_jsonb(' || p_sql || ')' into v;
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.new(p_caller text, p_key text, p_name text) returns void language plpgsql as $$
begin
  insert into ids values (p_key, (pg_temp.j(p_caller,
    format('public.create_customer(%L, %L, %L, 0, %L)', p_name, '0917 123 4567', 'Purok 3', 'A1B2')) #>> '{}')::uuid);
end;
$$;
create function pg_temp.limit(p_key text, p_limit numeric) returns text language sql as $$
  select format('select public.update_customer(%L, %L, %L, %L, %s, true, %L)', pg_temp.id(p_key),
    (select c.name from public.customers c where c.id = pg_temp.id(p_key)), '0917 123 4567', 'Purok 3', p_limit, 'A1B2');
$$;
-- A sale of p_qty chips at 50, paid as given.
create function pg_temp.sell(p_who text, p_n int, p_qty numeric, p_total numeric, p_pays text, p_customer text default null,
  p_more text default '{}', p_product text default 'a1', p_price numeric default 50) returns text language sql as $$
  select format('select public.complete_sale(%L, %L)', jsonb_build_object(
    'id', pg_temp.sid(p_n),
    'receipt_no', (select pr.user_code from public.profiles pr where pr.id = tests.uid(p_who))
      || '-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD') || '-A1B2-' || p_n,
    'made_at', now(), 'offline', false, 'round_cash', true, 'vat_rate', null, 'total', p_total,
    'lines', jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-0000000000' || p_product, 'qty', p_qty, 'unit_price', p_price)),
    'payments', p_pays::jsonb
  ) || case when p_customer is null then '{}'::jsonb else jsonb_build_object('customer_id', pg_temp.id(p_customer)) end
    || p_more::jsonb, 'A1B2');
$$;
create function pg_temp.pay(p_key text, p_n int, p_method text, p_amount numeric, p_ref text default null) returns text language sql as $$
  select format('select public.record_credit_payment(%L, %L, %L, %s, %L, null, %L)',
    pg_temp.pid(p_n), pg_temp.id(p_key), p_method, p_amount, p_ref, 'A1B2');
$$;
create function pg_temp.balance(p_key text) returns numeric language sql as $$
  select balance from public.customers where id = pg_temp.id(p_key);
$$;
create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' and business_date = private.manila_today();
$$;
create function pg_temp.stock() returns numeric language sql as $$
  select stock_qty from public.products where id = '00000000-0000-4000-8000-0000000000a1';
$$;
create function pg_temp.ask(p_key text, p_amount numeric) returns text language sql as $$
  select format('select public.request_credit_over_limit(%L, %s, %s, %L, %L)', pg_temp.id(p_key), p_amount, p_amount, 'Pays on Friday', 'A1B2');
$$;
create function pg_temp.decide(p_type text, p_ok boolean) returns text language sql as $$
  select format('select public.decide_approval(%L, %L, null, %L, null)', (
    select id from public.approval_requests where type = p_type and status = 'pending' order by created_at desc limit 1), p_ok, 'A1B2');
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---- OFF changes nothing ----------------------------------------------------------------------
select is(tests.run('sales', $$select public.open_drawer('{"1": 1000}', null, 'A1B2')$$), 'ok 1', 'today''s drawer opens');
insert into public.customers (id, branch_id, name, credit_limit, created_by, created_by_name)
values ('00000000-0000-4000-8000-0000000000f1', 'tmain', 'Before', 1000, tests.uid('owner'), 'Owner');
insert into ids values ('before', '00000000-0000-4000-8000-0000000000f1');
select is(tests.message(caller, q), 'feature_off', 'OFF: ' || caller || ' gets feature_off: ' || left(q, 45))
from unnest(array['owner', 'special', 'sales']) caller, unnest(array[
  $$select public.create_customer('Nena', null, null, 0, 'A1B2')$$,
  $$select public.credit_customers()$$,
  $$select public.credit_customer('00000000-0000-4000-8000-0000000000f1', null, 50)$$,
  $$select public.record_credit_payment('00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-0000000000f1', 'cash', 10, null, null, 'A1B2')$$
]) q;
select is(tests.message('owner', pg_temp.limit('before', 500)), 'feature_off', 'OFF: no limit is set');
select is(tests.message('sales', pg_temp.ask('before', 5000)), 'feature_off', 'OFF: nothing to ask');
select is(tests.message('sales', pg_temp.sell('sales', 1, 1, 50, '[{"method": "credit", "amount": 50}]', 'before')), 'invalid_input', 'OFF: an utang sale is refused, as before');
select is(tests.run('sales', pg_temp.sell('sales', 2, 1, 50, '[{"method": "cash", "amount": 100}]')), 'ok 1', 'OFF: a cash sale works as before');
select is((select (customer_id, customer_name, credit_approval_id)::text from public.sales where id = pg_temp.sid(2)), '(,,)', 'OFF: and names no customer');
select is(private.drawer_expected(pg_temp.drawer()), 1050.00::numeric(12, 2), 'OFF: expected cash as before');
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) ? 'utangPaid', false, 'OFF: the drawer report has nothing new');
select is((select count(*)::int from public.credit_ledger), 0, 'OFF: the ledger is empty');
update public.branches set features = features || '{"credit": true, "saleCorrections": true}' where id = 'tmain';

-- ---- Customers (CRED-01) ------------------------------------------------------------------------
select is(tests.run(caller, $$select public.create_customer('Nena', null, null, 0, 'A1B2')$$), '42501', caller || ' cannot add a customer')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1']) caller;
select pg_temp.new('sales', 'nena', '  Aling   Nena ');
select pg_temp.new('special', 'ben', 'Kuya Ben');
select pg_temp.new('owner', 'joy', 'Ate Joy');
select is((select (name, phone, address, credit_limit, balance, active)::text from public.customers where id = pg_temp.id('nena')),
  '("Aling Nena","0917 123 4567","Purok 3",0.00,0.00,t)', 'all three roles add customers; the limit starts at 0');
select is(tests.message('sales', $$select public.create_customer('aling nena', null, null, 0, 'A1B2')$$), 'name_taken', 'the same name twice is refused');
select is(tests.message('sales', $$select public.create_customer('', null, null, 0, 'A1B2')$$), 'invalid_input', 'a name is needed');
select is(tests.message('sales', $$select public.create_customer('X', 'not a phone', null, 0, 'A1B2')$$), 'invalid_input', 'a phone number looks like one');
select is(tests.run('sales', $$select public.create_customer('Rich', null, null, 500, 'A1B2')$$), '42501', 'staff never set a limit');
select is(tests.run(caller, pg_temp.limit('nena', 500)), '42501', caller || ' cannot change a customer')
from unnest(array['anon', 'deactivated', 'sales', 'special', 'owner_aal1']) caller;
select is(tests.run('owner', pg_temp.limit('nena', 500)), 'ok 1', 'the Owner sets the limit');
select is(tests.run('owner', pg_temp.limit('ben', 1000)), 'ok 1', 'and another');
select is(tests.message('owner', pg_temp.limit('ben', -1)), 'invalid_input', 'never below 0');
select is((select string_agg(action, ' ' order by action, created_at) from public.audit_logs where target_type = 'customer'),
  'customer.create customer.create customer.create customer.edit customer.edit', 'each is in the audit log');
select is(tests.run('sales', 'select * from public.customers'), '42501', 'customers are read only through the app''s calls');
select is(tests.run('owner', 'select * from public.credit_ledger'), '42501', 'and the ledger too');
select is(tests.run('owner', $$update public.credit_ledger set amount = 1$$), '42501', 'nobody changes it');

-- ---- Utang sales (POS-04, CRED-02) ------------------------------------------------------------
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "credit", "amount": 50}]')), 'invalid_input', 'a customer is needed');
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "cash", "amount": 50}]', 'nena')), 'invalid_input', 'and only for utang');
select is(tests.message('sales', pg_temp.sell('sales', 3, 2, 100, '[{"method": "credit", "amount": 50}, {"method": "credit", "amount": 50}]', 'nena')), 'invalid_input', 'one utang line');
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "credit", "amount": 60}]', 'nena')), 'invalid_input', 'never more than the goods');
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "credit", "amount": 50, "reference": "1234"}]', 'nena')), 'invalid_input', 'utang has no reference');
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena', '{"offline": true}')), 'credit_offline', 'utang needs the internet: the limit can''t be checked offline');
select is(tests.message('sales', pg_temp.sell('sales', 3, 1, 50, '[{"method": "credit", "amount": 50}]', 'joy')), 'over_limit', 'a limit of 0 sells nothing on utang');
select is(pg_temp.stock(), 99::numeric, 'a refused sale takes no stock');

select is(tests.run('sales', pg_temp.sell('sales', 3, 6, 300, '[{"method": "credit", "amount": 300}]', 'nena')), 'ok 1', '300 on utang, within 500');
select is(tests.run('sales', pg_temp.sell('sales', 3, 6, 300, '[{"method": "credit", "amount": 300}]', 'nena')), 'ok 1', 'sent again: the same answer');
select is(pg_temp.balance('nena'), 300.00, 'and charged once');
select is((select (total, rounding, change, customer_name)::text from public.sales where id = pg_temp.sid(3)), '(300.00,0.00,0.00,"Aling Nena")', 'the sale names the customer');
select is(private.drawer_expected(pg_temp.drawer()), 1050.00::numeric(12, 2), 'no cash came in');
-- 2.35 kg of rice = 129.25: 100 utang, the cash part 29.25 is rounded to 29.
select is(tests.run('special', pg_temp.sell('special', 4, 2.35, 129, '[{"method": "cash", "amount": 50}, {"method": "credit", "amount": 100}]', 'nena', '{}', 'a2', 55)), 'ok 1', 'part cash, part utang');
select is((select string_agg(method || ' ' || amount, ', ' order by line_no) from public.sale_payments where sale_id = pg_temp.sid(4)), 'cash 29.00, credit 100.00', 'the cash part rounded, the utang exact');
select is(pg_temp.balance('nena'), 400.00, 'only the utang part is owed');
select is(private.drawer_expected(pg_temp.drawer()), 1079.00::numeric(12, 2), 'only the cash part is in the drawer');
select is(tests.run('sales', pg_temp.sell('sales', 5, 2, 100, '[{"method": "credit", "amount": 100}]', 'nena')), 'ok 1', 'exactly up to the limit');
select is(tests.message('sales', pg_temp.sell('sales', 6, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'over_limit', 'one more is over it');

-- ---- Over the limit (APPR-01) -----------------------------------------------------------------
select is(tests.run(caller, pg_temp.ask('nena', 50)), '42501', caller || ' cannot ask')
from unnest(array['anon', 'deactivated', 'signed_out', 'owner']) caller;
select is(tests.message('sales', pg_temp.ask('ben', 50)), 'within_limit', 'nothing to ask within the limit');
select is(tests.run('sales', pg_temp.ask('nena', 50)), 'ok 1', 'staff ask, with a reason');
select is(tests.message('sales', pg_temp.ask('nena', 60)), 'request_pending', 'one at a time');
select is((select (before ->> 'balance', before ->> 'creditLimit', after ->> 'customer', after ->> 'amount')::text from public.approval_requests where type = 'credit_over_limit'),
  '(500.00,500.00,"Aling Nena",50)', 'the request shows the balance, the limit and the amount');
select is(tests.message('sales', pg_temp.sell('sales', 6, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'over_limit', 'asking is not enough');
select is(tests.run('owner', pg_temp.decide('credit_over_limit', true)), 'ok 1', 'the Owner approves');
select is(tests.message('special', pg_temp.sell('special', 7, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'over_limit', 'only for who asked');
select is(tests.message('sales', pg_temp.sell('sales', 6, 2, 100, '[{"method": "credit", "amount": 100}]', 'nena')), 'over_limit', 'and not for more than was approved');
select is(tests.run('sales', pg_temp.sell('sales', 6, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'ok 1', 'the approved sale goes through');
select is(tests.message('sales', pg_temp.sell('sales', 7, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'over_limit', 'an approval is used once');
select is(tests.run('sales', pg_temp.ask('nena', 50)), 'ok 1', 'asked again');
select is(tests.run('owner', pg_temp.decide('credit_over_limit', true)), 'ok 1', 'approved');
update public.approval_requests set decided_at = now() - interval '25 hours' where type = 'credit_over_limit' and decided_at is not null;
select is(tests.message('sales', pg_temp.sell('sales', 7, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'over_limit', 'an approval lasts a day');
select is(tests.run('owner', pg_temp.sell('owner', 8, 1, 50, '[{"method": "credit", "amount": 50}]', 'nena')), 'ok 1', 'the Owner may go over the limit');
select is(pg_temp.balance('nena'), 600.00, '300 + 100 + 100 + 50 + 50');

-- ---- Payments (CRED-03, SHIFT-03, POS-13) -------------------------------------------------------
select is(tests.run(caller, pg_temp.pay('nena', 1, 'cash', 100)), '42501', caller || ' cannot record a payment')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1']) caller;
select is(pg_temp.j('sales', replace(pg_temp.pay('nena', 1, 'cash', 100), 'select ', '')) - 'at' - 'id',
  '{"by": "Sales", "cash": 100, "paid": 100.00, "after": 500.00, "before": 600.00, "method": "cash", "customer": "Aling Nena", "reference": null}'::jsonb,
  'Sales records 100 cash: the acknowledgment shows before and after');
select is(tests.run('sales', pg_temp.pay('nena', 1, 'cash', 100)), 'ok 1', 'sent again');
select is(pg_temp.balance('nena'), 500.00, 'but taken once');
select is(private.drawer_expected(pg_temp.drawer()), 1179.00::numeric(12, 2), 'cash goes into today''s drawer');
select is(tests.message('sales', pg_temp.pay('nena', 2, 'cash', 50.5)), 'whole_pesos', 'cash is whole pesos when the store rounds cash');
select is(tests.message('sales', pg_temp.pay('nena', 2, 'cash', 501)), 'payment_too_large', 'never more than is owed');
select is(tests.message('sales', pg_temp.pay('nena', 2, 'cash', 0)), 'invalid_input', 'never 0');
select is(tests.message('special', pg_temp.pay('nena', 2, 'gcash', 100)), 'invalid_input', 'GCash needs its reference');
select is(tests.run('special', pg_temp.pay('nena', 2, 'gcash', 100.25, 'ab 1234')), 'ok 1', 'GCash, exact');
select is(tests.message('special', pg_temp.pay('nena', 3, 'gcash', 10, 'AB1234')), 'duplicate_reference', 'that reference was used for utang');
select is(tests.message('sales', pg_temp.sell('sales', 9, 1, 50, '[{"method": "gcash", "amount": 50, "reference": "AB1234"}]')), 'duplicate_reference', 'and can''t pay a sale');
select is(tests.run('sales', pg_temp.sell('sales', 9, 1, 50, '[{"method": "gcash", "amount": 50, "reference": "CD5678"}]')), 'ok 1', 'another one can');
select is(tests.message('sales', pg_temp.pay('nena', 3, 'gcash', 10, 'CD5678')), 'duplicate_reference', 'a sale''s reference can''t pay utang');
select is(private.drawer_expected(pg_temp.drawer()), 1179.00::numeric(12, 2), 'GCash is not in the drawer');
select is(pg_temp.balance('nena'), 399.75, 'the balance keeps the centavos');
select is(pg_temp.j('sales', replace(pg_temp.pay('nena', 4, 'cash', 400), 'select ', '')) ->> 'after', '0.00', 'paying it all in cash: 399.75 is 400 in pesos');
select is(private.drawer_expected(pg_temp.drawer()), 1579.00::numeric(12, 2), 'the drawer has the 400 handed over');
select is(tests.message('sales', pg_temp.pay('nena', 5, 'cash', 1)), 'payment_too_large', 'nothing is owed any more');

-- ---- The ledger (CRED-04) -----------------------------------------------------------------------
select is((select string_agg(e ->> 'type' || ' ' || (e ->> 'amount') || ' = ' || (e ->> 'balanceAfter'), ', ')
  from jsonb_array_elements(pg_temp.j('sales', format('public.credit_customer(%L, null, 50)', pg_temp.id('nena'))) -> 'entries') e),
  'payment -399.75 = 0.00, payment -100.25 = 399.75, payment -100.00 = 500.00, charge 50.00 = 600.00, charge 50.00 = 550.00, charge 100.00 = 500.00, charge 100.00 = 400.00, charge 300.00 = 300.00',
  'newest first, with the running balance');
select is((select count(*)::int from jsonb_array_elements(pg_temp.j('special', format('public.credit_customer(%L, null, 50)', pg_temp.id('nena'))) -> 'entries') e where e ->> 'saleId' is not null),
  1, 'staff can open their own sales only');
select is(jsonb_array_length(pg_temp.j('owner', format('public.credit_customer(%L, null, 3)', pg_temp.id('nena'))) -> 'entries'), 3, 'a page at a time');
select is(pg_temp.j('owner', format('public.credit_customer(%L, null, 3)', pg_temp.id('nena'))) ->> 'hasMore', 'true', 'and says there is more');
select is(tests.run(caller, format('select public.credit_customer(%L, null, 50)', pg_temp.id('nena'))), '42501', caller || ' cannot read a ledger')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1']) caller;

-- ---- Voids, returns and corrections (POS-10, POS-12) ---------------------------------------------
select is(tests.run('sales', pg_temp.sell('sales', 10, 4, 200, '[{"method": "cash", "amount": 50}, {"method": "credit", "amount": 150}]', 'ben')), 'ok 1', 'Ben: 50 cash, 150 utang');
select is(tests.run('sales', format($$select public.request_sale_void(%L, 'Wrong person', 'A1B2')$$, pg_temp.sid(10))), 'ok 1', 'staff ask to void it');
select is((select (after ->> 'cash', after ->> 'ewallet', after ->> 'credit')::text from public.approval_requests where type = 'sale_void'), '(50.00,0,150.00)', 'utang is not GCash or Maya to send back');
select is(tests.run('owner', pg_temp.decide('sale_void', true)), 'ok 1', 'approved without a reference');
select is(pg_temp.balance('ben'), 0.00, 'the utang is taken off');
select is(private.drawer_expected(pg_temp.drawer()), 1579.00::numeric(12, 2), 'and the cash');

select is(tests.run('sales', pg_temp.sell('sales', 11, 4, 200, '[{"method": "credit", "amount": 200}]', 'ben')), 'ok 1', 'Ben: 200 utang');
select is(tests.message('owner', format($$select public.return_sale(%L, '[{"lineNo": 1, "qty": 1, "condition": "stock"}]', 'cash', 'Broken')$$, pg_temp.sid(11))), 'refund_method_invalid', 'no cash back on utang');
select is(tests.run('sales', format($$select public.request_sale_return(%L, '[{"lineNo": 1, "qty": 1, "condition": "stock"}]', 'credit', 'Broken', false, 'A1B2')$$, pg_temp.sid(11))), 'ok 1', 'a return off the utang');
select is(tests.run('owner', pg_temp.decide('sale_return', true)), 'ok 1', 'approved');
select is(pg_temp.balance('ben'), 150.00, 'one pack less is owed');
select is((select (refund_method, refund_amount, cash_refund, refund_reference, session_id)::text from public.returns where sale_id = pg_temp.sid(11)), '(credit,50.00,,,)', 'no cash and no reference on it');

-- A correction: fewer items on utang.
select is(tests.run('sales', pg_temp.sell('sales', 12, 4, 200, '[{"method": "credit", "amount": 200}]', 'ben')), 'ok 1', 'Ben: 200 more');
create function pg_temp.fix(p_n int, p_change text) returns text language sql as $$
  select format('select public.correct_sale(%L, %L, %L, null, %L)', pg_temp.sid(p_n), p_change, 'Typed wrong', 'A1B2');
$$;
select is(tests.message('owner', pg_temp.fix(12, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'refund_too_large', 'no cash was paid, so none goes back');
-- With the switch off again an old utang sale can shrink, never grow: also a request made while on.
select is(tests.run('sales', format($$select public.request_sale_correction(%L, '{"lines": [{"lineNo": 1, "qty": 5}], "difference": {"method": "credit"}}', 'One more')$$, pg_temp.sid(12))), 'ok 1', 'ON: staff ask for one pack more on utang');
update public.branches set features = features || '{"credit": false}' where id = 'tmain';
select is(tests.message('owner', pg_temp.decide('sale_correction', true)), 'feature_off', 'OFF: approving it adds no utang');
select is(tests.message('sales', format($$select public.preview_sale_correction(%L, '{"lines": [{"lineNo": 1, "qty": 5}], "difference": {"method": "credit"}}')$$, pg_temp.sid(12))), 'feature_off', 'OFF: nor can it be asked');
select is(tests.run('sales', format($$select public.preview_sale_correction(%L, '{"lines": [{"lineNo": 1, "qty": 3}], "difference": {"method": "credit"}}')$$, pg_temp.sid(12))), 'ok 1', 'OFF: less utang is fine');
select is(pg_temp.balance('ben'), 350.00, 'OFF: what Ben owes did not move');
update public.branches set features = features || '{"credit": true}' where id = 'tmain';
select is(tests.run('owner', pg_temp.decide('sale_correction', false)), 'ok 1', 'ON again: the Owner says no to it');
select is(tests.run('owner', pg_temp.fix(12, '{"lines": [{"lineNo": 1, "qty": 3}], "difference": {"method": "credit"}}')), 'ok 1', '3 packs, not 4');
select is(pg_temp.balance('ben'), 300.00, '50 less is owed');
select is((select (total, customer_name)::text from public.sales where correction_of = pg_temp.sid(12)), '(150.00,"Kuya Ben")', 'the corrected sale keeps the customer');
-- C5: it was another customer.
select is(tests.run('sales', pg_temp.sell('sales', 13, 2, 100, '[{"method": "credit", "amount": 100}]', 'ben')), 'ok 1', 'Ben: 100, but it was Joy');
select is(tests.message('owner', pg_temp.fix(13, '{"lines": [{"lineNo": 1, "qty": 2}]}')), 'correction_same', 'nothing changed');
select is(pg_temp.j('sales', format('public.preview_sale_correction(%L, %L)', pg_temp.sid(13), jsonb_build_object('lines', '[{"lineNo": 1, "qty": 2}]'::jsonb, 'customerId', pg_temp.id('joy')))) -> 'credit',
  jsonb_build_object('before', 100.00, 'after', 100.00, 'customerBefore', 'Kuya Ben', 'customerAfter', 'Ate Joy', 'customerId', pg_temp.id('joy'), 'overLimit', 100.00), 'the preview says whose it was, whose it is, and that it is over the limit');
select is(tests.run('owner', pg_temp.fix(13, jsonb_build_object('lines', '[{"lineNo": 1, "qty": 2}]'::jsonb, 'customerId', pg_temp.id('joy'))::text)), 'ok 1', 'the customer is changed');
select is((pg_temp.balance('ben'), pg_temp.balance('joy'))::text, '(300.00,100.00)', 'Ben owes 100 less, Joy 100 more');
-- It was cash, not utang; and utang, not cash.
select is(tests.run('owner', pg_temp.fix(6, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "cash"}}')), 'ok 1', 'Nena''s 50 was paid in cash');
select is(pg_temp.balance('nena'), -50.00, 'she paid it all before, so the store owes her 50');
select is((select customer_id from public.sales where correction_of = pg_temp.sid(6)), null, 'a sale without utang names no customer');
select is(private.drawer_expected(pg_temp.drawer()), 1629.00::numeric(12, 2), 'the 50 is in the drawer');
select is(tests.message('owner', pg_temp.fix(2, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "credit"}}')), 'customer_required', 'whose utang?');
select is(tests.run('owner', pg_temp.fix(2, jsonb_build_object('lines', '[{"lineNo": 1, "qty": 1}]'::jsonb, 'paid', '{"method": "credit"}'::jsonb, 'customerId', pg_temp.id('joy'))::text)), 'ok 1', 'a cash sale was Joy''s utang');
select is((pg_temp.balance('joy'), private.drawer_expected(pg_temp.drawer()))::text, '(150.00,1579.00)', 'she owes it, and the drawer has 50 less');
select is((select count(*)::int from public.customers c where c.balance <> coalesce((select sum(l.amount) from public.credit_ledger l where l.customer_id = c.id), 0)), 0,
  'every balance is the sum of its ledger');

-- A corrected sale's reference is free for its real use (POS-13).
select is(tests.run('owner', pg_temp.fix(9, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "cash"}}')), 'ok 1', 'sale 9 was cash, not GCash');
select is(tests.run('sales', pg_temp.sell('sales', 14, 1, 50, '[{"method": "gcash", "amount": 50, "reference": "CD5678"}]')), 'ok 1', 'its reference pays the sale it belongs to');

-- ---- Deactivated customers ----------------------------------------------------------------------
select is(tests.run('owner', format('select public.update_customer(%L, %L, null, null, 1000, false, %L)', pg_temp.id('ben'), 'Kuya Ben', 'A1B2')), 'ok 1', 'Ben is switched off');
select is(tests.message('sales', pg_temp.sell('sales', 15, 1, 50, '[{"method": "credit", "amount": 50}]', 'ben')), 'customer_inactive', 'no more utang');
select is(tests.run('sales', pg_temp.pay('ben', 6, 'cash', 50)), 'ok 1', 'but he still pays what he owes');

-- ---- Aging (CRED-05): payments cover the oldest first --------------------------------------------
insert into public.customers (id, branch_id, name, credit_limit, balance, created_by, created_by_name)
values ('00000000-0000-4000-8000-0000000000f2', 'tmain', 'Old Utang', 5000, 900, tests.uid('owner'), 'Owner');
insert into ids values ('old', '00000000-0000-4000-8000-0000000000f2');
insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at, customer_id, customer_name)
select pg_temp.sid(20 + n), 'tmain', 'S1-20260101-A1B2-' || n, tests.uid('sales'), 'Sales', 'A1B2', amount, amount, now() - make_interval(days => days), pg_temp.id('old'), 'Old Utang'
from (values (1, 400, 100), (2, 300, 90), (3, 200, 31), (4, 100, 30)) t(n, amount, days);
insert into public.credit_ledger (branch_id, customer_id, type, amount, balance_after, sale_id, user_id, user_name)
select 'tmain', pg_temp.id('old'), 'charge', amount, 0, pg_temp.sid(20 + n), tests.uid('sales'), 'Sales'
from (values (1, 400), (2, 300), (3, 200), (4, 100)) t(n, amount);
insert into public.credit_ledger (branch_id, customer_id, type, amount, balance_after, method, reference, user_id, user_name, created_at)
values ('tmain', pg_temp.id('old'), 'payment', -100, 900, 'gcash', 'OLD100', tests.uid('sales'), 'Sales', now() - interval '10 days');
select is((select c -> 'aging' from jsonb_array_elements(pg_temp.j('sales', 'public.credit_customers()') -> 'customers') c where c ->> 'name' = 'Old Utang'),
  '{"d30": 100.00, "d60": 200.00, "d90": 300.00, "over": 300.00}'::jsonb, '0-30, 31-60, 61-90 and over 90 days; the 100 paid the oldest');
select is(pg_temp.j('owner', 'public.credit_summary()'), '{"total": 1300.00, "customers": 3, "over90": 300.00}'::jsonb, 'outstanding: 900 + Ben 250 + Joy 150; what the store owes is not taken off');
select is(tests.run(caller, 'select public.credit_summary()'), '42501', caller || ' cannot read the summary')
from unnest(array['anon', 'sales', 'special', 'owner_aal1']) caller;

-- ---- The drawer report (SHIFT-04) ------------------------------------------------------------------
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) -> 'utangPaid' -> 'cash', '550.00'::jsonb, 'cash collected for utang: 100 + 400 + 50');
select is(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) -> 'utangPaid' -> 'methods', '[{"count": 1, "amount": 100.25, "method": "gcash"}]'::jsonb, 'and by GCash the same day');
select is(jsonb_array_length(pg_temp.j('owner', format('public.drawer_sales(%L)', pg_temp.drawer())) -> 'utangPaid' -> 'list'), 4, 'each payment is listed');
select is(private.drawer_expected(pg_temp.drawer()), 1679.00::numeric(12, 2), '1,579 + 50 from Ben + 50 from sale 9');
select is(tests.run('sales', $$select public.drawer_expected_cash()$$), '42501', 'staff never see the expected cash (blind count)') where to_regprocedure('public.drawer_expected_cash()') is not null;
update public.drawer_sessions set status = 'not_counted', closed_at = now() where id = pg_temp.drawer();
select is(tests.message('sales', pg_temp.pay('joy', 7, 'cash', 10)), 'drawer_not_open', 'cash needs today''s open drawer');
select is(tests.run('sales', pg_temp.pay('joy', 7, 'maya', 10, 'MAYA10')), 'ok 1', 'Maya does not');

select * from finish();
rollback;
