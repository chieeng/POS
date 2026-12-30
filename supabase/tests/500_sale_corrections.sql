-- Sale corrections (SRS POS-11, POS-12, SHIFT-03, SHIFT-04; the owner's decisions of Dec 7, 2026):
-- behind the switch, asked by staff and decided by the Owner, the original kept and marked, the
-- difference into TODAY's drawer, one per sale, none after a return, within the return window.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 50, 40, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'RICE', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 55, 20, true),
  ('00000000-0000-4000-8000-0000000000a3', 'tmain', 'COLA', 'Cola', '00000000-0000-4000-8000-0000000000c1', 'bottle', 85, 10, true),
  ('00000000-0000-4000-8000-0000000000a4', 'tmain', 'OLD', 'Old one', '00000000-0000-4000-8000-0000000000c1', 'pc', 10, 5, false);
insert into public.product_costs (product_id, branch_id, cost_price)
values ('00000000-0000-4000-8000-0000000000a1', 'tmain', 30), ('00000000-0000-4000-8000-0000000000a3', 'tmain', 60);
insert into public.discounts (id, branch_id, name, kind, value, applies_to)
values ('00000000-0000-4000-8000-0000000000d1', 'tmain', 'Ten percent', 'percent', 10, 'all');
insert into public.deals (id, branch_id, name, kind, price, set_size, product_ids)
values ('00000000-0000-4000-8000-0000000000d2', 'tmain', '3 for 120', 'quantity', 120, 3, array['00000000-0000-4000-8000-0000000000a1']::uuid[]);

-- A drawer of 5 days ago, counted and closed, then today's.
insert into public.drawer_sessions (id, branch_id, business_date, status, opening_cash, opened_by, opened_by_name, closed_at)
values ('00000000-0000-4000-8000-0000000000e1', 'tmain', private.manila_today() - 5, 'not_counted', 500, tests.uid('sales'), 'Sales', now());
select is(tests.run('sales', $$select public.open_drawer('{"1": 1000}', null, 'A1B2')$$), 'ok 1', 'today''s drawer opens');

create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' and business_date = private.manila_today();
$$;
create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000009' || lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.sale(p_n int, p_who text, p_days int, p_goods numeric, p_rounding numeric default 0, p_discount numeric default 0) returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal, discount_total, rounding, total, created_at)
  values (pg_temp.sid(p_n), 'tmain', 'S1-20261120-A1B2-' || p_n,
    case p_days when 0 then pg_temp.drawer() when 5 then '00000000-0000-4000-8000-0000000000e1'::uuid end,
    tests.uid(p_who), initcap(p_who), 'A1B2', p_goods + p_discount, p_discount, p_rounding, p_goods + p_rounding, now() - make_interval(days => p_days));
$$;
create function pg_temp.line(p_n int, p_line int, p_product text, p_unit text, p_qty numeric, p_price numeric) returns void language sql as $$
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, line_total)
  values (pg_temp.sid(p_n), p_line, ('00000000-0000-4000-8000-0000000000' || p_product)::uuid,
    case p_product when 'a1' then 'Chips Classic' when 'a2' then 'Rice' else 'Cola' end, 'X', p_unit, p_qty, p_price,
    case p_product when 'a1' then 28 else 40 end, round(p_qty * p_price, 2));
$$;
create function pg_temp.pay(p_n int, p_line int, p_method text, p_amount numeric) returns void language sql as $$
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference)
  values (pg_temp.sid(p_n), p_line, 'tmain', p_method, p_amount, case when p_method <> 'cash' then 'REF-' || p_n || p_line || '00' end);
$$;
create function pg_temp.ask(p_n int, p_change text, p_reason text default 'Typed wrong') returns text language sql as $$
  select format('select public.request_sale_correction(%L, %L, %L, %L)', pg_temp.sid(p_n), p_change, p_reason, 'A1B2');
$$;
create function pg_temp.own(p_n int, p_change text, p_ref text default null) returns text language sql as $$
  select format('select public.correct_sale(%L, %L, %L, %L, %L)', pg_temp.sid(p_n), p_change, 'Typed wrong', p_ref, 'A1B2');
$$;
create function pg_temp.decide(p_n int, p_ok boolean, p_ref text default null) returns text language sql as $$
  select format('select public.decide_approval(%L, %L, null, %L, %L)', (
    select id from public.approval_requests where type = 'sale_correction' and target_id = pg_temp.sid(p_n)
    order by (status = 'pending') desc, created_at desc limit 1), p_ok, 'A1B2', p_ref);
$$;
create function pg_temp.fixed(p_n int) returns public.sales language sql as $$
  select * from public.sales where correction_of = pg_temp.sid(p_n);
$$;
create function pg_temp.stock(p_product text) returns numeric language sql as $$
  select stock_qty from public.products where id = ('00000000-0000-4000-8000-0000000000' || p_product)::uuid;
$$;
create function pg_temp.preview(p_caller text, p_n int, p_change text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_caller);
  v := public.preview_sale_correction(pg_temp.sid(p_n), p_change::jsonb);
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.report(p_session uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as('owner');
  v := public.drawer_sales(p_session);
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.detail(p_caller text, p_id uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_caller);
  v := public.sale_detail(p_id);
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1 (Sales, today, cash): 2 chips at 45 (today's price is 50).
select pg_temp.sale(1, 'sales', 0, 90), pg_temp.line(1, 1, 'a1', 'pack', 2, 45), pg_temp.pay(1, 1, 'cash', 90);
-- 2 (Sales, 5 days ago, its drawer is closed, GCash): 2 chips.
select pg_temp.sale(2, 'sales', 5, 90), pg_temp.line(2, 1, 'a1', 'pack', 2, 45), pg_temp.pay(2, 1, 'gcash', 90);
-- 3 (Special, today, cash): 1 cola; really paid by GCash.
select pg_temp.sale(3, 'special', 0, 85), pg_temp.line(3, 1, 'a3', 'bottle', 1, 85), pg_temp.pay(3, 1, 'cash', 85);
-- 4 (Sales): 40 days ago, past the window.
select pg_temp.sale(4, 'sales', 40, 45), pg_temp.line(4, 1, 'a1', 'pack', 1, 45), pg_temp.pay(4, 1, 'cash', 45);
update public.sales set session_id = '00000000-0000-4000-8000-0000000000e1' where id = pg_temp.sid(4);
-- 5 (Sales, 5 days ago, closed drawer): 1.25 kg rice, 68.75, cash 69 (rounded).
select pg_temp.sale(5, 'sales', 5, 68.75, 0.25), pg_temp.line(5, 1, 'a2', 'kg', 1.25, 55), pg_temp.pay(5, 1, 'cash', 69);
-- 6 (Sales, today): 3 chips, cash 45 + GCash 90.
select pg_temp.sale(6, 'sales', 0, 135), pg_temp.line(6, 1, 'a1', 'pack', 3, 45), pg_temp.pay(6, 1, 'cash', 45), pg_temp.pay(6, 2, 'gcash', 90);
-- 7 (Sales, today): waits for a drawer. 8: has a return.
select pg_temp.sale(7, 'sales', 0, 45), pg_temp.line(7, 1, 'a1', 'pack', 1, 45), pg_temp.pay(7, 1, 'cash', 45);
update public.sales set session_id = null where id = pg_temp.sid(7);
select pg_temp.sale(8, 'sales', 0, 90), pg_temp.line(8, 1, 'a1', 'pack', 2, 45), pg_temp.pay(8, 1, 'cash', 90);

select is(private.drawer_expected(pg_temp.drawer()), 1310.00::numeric(12, 2), 'the drawer expects 1,000 + 90 + 85 + 45 + 90');

-- ---- OFF changes nothing ----------------------------------------------------------------------
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'feature_off', 'OFF: staff can''t ask');
select is(tests.message('owner', pg_temp.own(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'feature_off', 'OFF: the Owner can''t correct');
select is(tests.message('sales', format('select public.preview_sale_correction(%L, %L)', pg_temp.sid(1), '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'feature_off', 'OFF: no preview');
select is(pg_temp.detail('sales', pg_temp.sid(1)) ->> 'correctable', 'feature_off', 'OFF: the sale page says so');
select is((select count(*) from public.sales where correction_of is not null)::int + (select count(*) from public.sale_corrections)::int, 0, 'OFF: nothing written');
update public.branches set features = features || '{"saleCorrections": true}' where id = 'tmain';

-- ---- Who may ----------------------------------------------------------------------------------
select is(tests.run(caller, pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), '42501', caller || ' cannot ask')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner']) caller;
select is(tests.run(caller, pg_temp.own(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), '42501', caller || ' cannot correct directly')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'sales', 'special', 'owner_aal1']) caller;
select is(tests.message('special', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'not_found', 'staff ask for their own sales only');

-- ---- What is refused --------------------------------------------------------------------------
select is(tests.message('sales', pg_temp.ask(4, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'correction_window_passed', 'past the return window');
select is(tests.message('sales', pg_temp.ask(7, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'drawer_waiting', 'a sale still waiting for a drawer');
select is(tests.run('owner', format($$select public.return_sale(%L, '[{"lineNo": 1, "qty": 1, "condition": "stock"}]', 'cash', 'x')$$, pg_temp.sid(8))), 'ok 1', 'one unit of sale 8 is returned');
select is(tests.message('sales', pg_temp.ask(8, '{"lines": [{"lineNo": 1, "qty": 1}]}')), 'sale_has_returns', 'never after a return');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 2}]}')), 'correction_same', 'nothing changed');
select is(tests.message('sales', pg_temp.ask(1, change)), 'invalid_input', why)
from (values
  ('{"lines": []}', 'a sale keeps at least one item (void it instead)'),
  ('{"lines": [{"lineNo": 9, "qty": 1}]}', 'a line that is not on the sale'),
  ('{"lines": [{"lineNo": 1, "qty": 1}, {"lineNo": 1, "qty": 1}]}', 'the same line twice'),
  ('{"lines": [{"lineNo": 1, "qty": 0}]}', 'zero'),
  ('{"lines": [{"lineNo": 1, "qty": 2, "discount": 5}]}', 'a typed discount'),
  ('{"lines": [{"lineNo": 1, "qty": 3}], "paid": {"method": "gcash"}}', 'GCash without its reference'),
  ('{"lines": [{"lineNo": 1, "qty": 3}], "difference": {"method": "gcash"}}', 'a GCash difference without its reference'),
  ('[]', 'not an object')
) t(change, why);
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 2}, {"productId": "00000000-0000-4000-8000-0000000000a4", "qty": 1}]}')), 'product_inactive', 'a product no longer sold can''t be added');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 2, "discountId": "00000000-0000-4000-8000-0000000000d1", "discount": 20}]}')), 'discount_changed', 'a discount that doesn''t add up');
select isnt(tests.run('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 1.5}]}')), 'ok 1', 'half a pack is refused');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3, "dealId": "00000000-0000-4000-8000-0000000000d2", "discount": 20}]}')), 'deal_changed', 'a deal that doesn''t add up');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 1}], "difference": {"method": "gcash", "reference": "GC-1111"}}')), 'refund_too_large', 'money goes back the way it was paid');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}], "total": 150}')), 'total_changed', 'the total on the phone must be the server''s');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 2}], "paid": {"method": "gcash", "reference": "REF-2100"}}')), 'duplicate_reference', 'a reference already on another sale (POS-13)');

-- ---- A higher total, cash: asked, seen side by side, approved -------------------------------
select is(
  pg_temp.preview('sales', 1, '{"lines": [{"lineNo": 1, "qty": 3}, {"productId": "00000000-0000-4000-8000-0000000000a3", "qty": 1}]}')
    - 'lines' - 'payments',
  '{"subtotal": 220.00, "discountTotal": 0, "rounding": 0.00, "total": 220.00, "cashChange": 130.00, "ewallet": [], "ewalletBack": 0, "vatAmount": null}'::jsonb,
  'the original line keeps 45, the added cola takes today''s 85: 3 x 45 + 85 = 220, collect 130');
select is((select count(*) from public.sales where correction_of is not null)::int, 0, 'a preview writes nothing');
select is(tests.run('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}, {"productId": "00000000-0000-4000-8000-0000000000a3", "qty": 1}], "total": 220}')), 'ok 1', 'Sales asks');
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 4}]}')), 'request_pending', 'one request at a time');
select is((select before -> 'total' from public.approval_requests where type = 'sale_correction'), '90.00'::jsonb, 'the request holds the original');
select ok((select before::text || after::text not ilike '%cost%' from public.approval_requests where type = 'sale_correction'), 'and never the cost (staff can read their request)');
select is(pg_temp.stock('a1'), 41::numeric, 'nothing changes before the Owner decides (41 after the return of sale 8)');
update public.products set sell_price = 99 where id = '00000000-0000-4000-8000-0000000000a3';
select is(tests.run('owner', pg_temp.decide(1, true)), 'ok 1', 'the Owner approves');
select is((select status from public.sales where id = pg_temp.sid(1)), 'corrected', 'the original is marked corrected');
select is((select total from public.sales where id = pg_temp.sid(1)), 90.00::numeric(12, 2), 'and keeps its total');
select is((select (total, status, receipt_no, salesperson_name) from pg_temp.fixed(1)), (select (220.00::numeric(12, 2), 'completed'::text, 'S1-20261120-A1B2-1-C'::text, 'Sales'::text)), 'the new sale: 220, linked, same salesperson');
select is((select created_at from pg_temp.fixed(1)), (select created_at from public.sales where id = pg_temp.sid(1)), 'on the day it was sold');
select results_eq(
  $$select name, qty, unit_price, unit_cost, line_total from public.sale_items where sale_id = (pg_temp.fixed(1)).id order by line_no$$,
  $$values ('Chips Classic'::text, 3::numeric, 45.00::numeric(12, 2), 28.0000::numeric(12, 4), 135.00::numeric(12, 2)), ('Cola', 1, 85.00, 60.0000, 85.00)$$,
  'exactly as asked, with the cost kept for the report');
select is((select amount from public.sale_payments where sale_id = (pg_temp.fixed(1)).id), 220.00::numeric(12, 2), 'paid in cash, 220');
select is(array[pg_temp.stock('a1'), pg_temp.stock('a3')], array[40, 9]::numeric[], 'stock moves by the difference: 1 more chips, 1 cola');
select results_eq(
  $$select type, qty_change, ref_id from public.stock_movements where type = 'correction' order by qty_change, product_id$$,
  $$select 'correction'::text, -1::numeric, (pg_temp.fixed(1)).id::text from generate_series(1, 2)$$, 'one movement per product');
select is((select (after ->> 'receiptNo', after ->> 'totalBefore', after ->> 'totalAfter', after ->> 'cash', reason) from public.audit_logs where action = 'sale.correct'), (select ('S1-20261120-A1B2-1'::text, '90.00'::text, '220.00'::text, '130.00'::text, 'Typed wrong'::text)), 'audit-logged');
-- 1,310 - 45 (the return) + 130.
select is(private.drawer_expected(pg_temp.drawer()), 1395.00::numeric(12, 2), 'today''s drawer: 130 more');

-- ---- One per sale, and what the new sale allows -----------------------------------------------
select is(tests.message('sales', pg_temp.ask(1, '{"lines": [{"lineNo": 1, "qty": 3}]}')), 'sale_not_completed', 'the original can''t be corrected again');
select is(tests.message('owner', format('select public.correct_sale(%L, %L, %L)', (pg_temp.fixed(1)).id, '{"lines": [{"lineNo": 1, "qty": 1}]}', 'x')), 'sale_corrected', 'nor can the corrected one');
select is(tests.message('owner', format('select public.void_sale(%L, %L)', (pg_temp.fixed(1)).id, 'x')), 'sale_is_correction', 'a corrected sale isn''t voided');
select is(tests.run('owner', format($$select public.return_sale(%L, '[{"lineNo": 2, "qty": 1, "condition": "stock"}]', 'cash', 'x')$$, (pg_temp.fixed(1)).id)), 'ok 1', 'but its items can be returned');
select is(private.drawer_expected(pg_temp.drawer()), 1310.00::numeric(12, 2), 'giving 85 back');
select is(pg_temp.detail('sales', pg_temp.sid(1)) #>> '{correctedTo,receiptNo}', 'S1-20261120-A1B2-1-C', 'the original links to the new one');
select is(pg_temp.detail('sales', (pg_temp.fixed(1)).id) #>> '{correctionOf,receiptNo}', 'S1-20261120-A1B2-1', 'and back');

-- ---- A lower total, GCash, from a closed drawer --------------------------------------------
create temp table closed_before as select pg_temp.report('00000000-0000-4000-8000-0000000000e1') as r, private.drawer_expected('00000000-0000-4000-8000-0000000000e1') as e;
select is(tests.run('sales', pg_temp.ask(2, '{"lines": [{"lineNo": 1, "qty": 1}], "difference": {"method": "gcash"}}')), 'ok 1', 'asks: 1 pack, not 2');
select is(tests.message('owner', pg_temp.decide(2, true)), 'refund_reference_required', 'the Owner types the refund''s reference');
select is(tests.run('owner', pg_temp.decide(2, true, 'gc-back 1')), 'ok 1', 'then it is approved');
select is((select (method, amount, reference) from public.sale_payments where sale_id = (pg_temp.fixed(2)).id), (select ('gcash'::text, 45.00::numeric(12, 2), 'REF-2100'::text)), 'the new sale holds 45 by GCash');
select is((select (session_id is null, cash_change, ewallet_changes) from public.sale_corrections where sale_id = pg_temp.sid(2)), (select (true, 0.00::numeric(12, 2), '[{"method": "gcash", "amount": -45.00, "reference": "GC-BACK1"}]'::jsonb)), '45 sent back by GCash, no cash moved');
select is(private.drawer_expected(pg_temp.drawer()), 1310.00::numeric(12, 2), 'today''s cash is unchanged');
select is(tests.run('owner', pg_temp.own(5, '{"lines": [{"lineNo": 1, "qty": 1.5}]}')), 'ok 1', 'the Owner corrects directly: 1.5 kg, 82.50');
select is((select (total, rounding) from pg_temp.fixed(5)), (select (83.00::numeric(12, 2), 0.50::numeric(4, 2))), 'cash rounds to 83');
select is(private.drawer_expected(pg_temp.drawer()), 1324.00::numeric(12, 2), 'and 14 goes into today''s drawer (83 - 69)');
select is(private.drawer_expected('00000000-0000-4000-8000-0000000000e1'), (select e from closed_before), 'the closed drawer''s cash never changes');
select is(pg_temp.report('00000000-0000-4000-8000-0000000000e1'), (select r from closed_before), 'nor does its report');

-- ---- The wrong payment method ---------------------------------------------------------------
select is(tests.run('special', pg_temp.ask(3, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "gcash", "reference": "gc 7777"}}')), 'ok 1', 'Special asks: it was GCash');
select is(tests.run('owner', pg_temp.decide(3, true)), 'ok 1', 'no refund reference is needed: the customer gets nothing back');
select is((select (method, amount, reference) from public.sale_payments where sale_id = (pg_temp.fixed(3)).id), (select ('gcash'::text, 85.00::numeric(12, 2), 'GC7777'::text)), 'paid by GCash');
select is(private.drawer_expected(pg_temp.drawer()), 1239.00::numeric(12, 2), 'and 85 leaves today''s expected cash');
select is((select count(*) from public.stock_movements where type = 'correction' and product_id = '00000000-0000-4000-8000-0000000000a3')::int, 1, 'no stock moves');

-- ---- A split sale, a discount and a deal ------------------------------------------------------
select is(pg_temp.preview('sales', 6, '{"lines": [{"lineNo": 1, "qty": 3, "discountId": "00000000-0000-4000-8000-0000000000d1", "discount": 13.5}]}') -> 'cashChange', '-13.00'::jsonb, '10% off 135: the cash part 31.50 rounds to 32, so 13 goes back');
select is(pg_temp.preview('sales', 6, '{"lines": [{"lineNo": 1, "qty": 3, "dealId": "00000000-0000-4000-8000-0000000000d2", "discount": 15}], "difference": {"method": "gcash"}}') -> 'ewallet', '[{"amount": -15.00, "method": "gcash", "reference": null}]'::jsonb, 'the deal forgotten: 15 back by GCash');
select is(tests.run('sales', pg_temp.ask(6, '{"lines": [{"lineNo": 1, "qty": 3, "dealId": "00000000-0000-4000-8000-0000000000d2", "discount": 15}]}')), 'ok 1', 'asks for the deal, 15 back in cash');
select is(tests.run('owner', format('select public.void_sale(%L, %L, %L)', pg_temp.sid(6), 'gone', 'REFUND-1')), 'ok 1', 'meanwhile the sale is voided');
select is(tests.message('owner', pg_temp.decide(6, true)), 'request_outdated', 'the request can only be rejected');
select is(tests.run('owner', pg_temp.decide(6, false)), 'ok 1', 'rejected');

-- ---- The drawer report ------------------------------------------------------------------------
select is(pg_temp.report(pg_temp.drawer()) -> 'cashCorrections', '59.00'::jsonb, '130 + 14 - 85');
select is(
  (select jsonb_agg(c - 'id' - 'at' - 'items' - 'by' order by c ->> 'receiptNo') from jsonb_array_elements(pg_temp.report(pg_temp.drawer()) -> 'corrections') c),
  '[{"cash": 130.00, "reason": "Typed wrong", "ewallet": [], "receiptNo": "S1-20261120-A1B2-1", "salesperson": "Sales", "totalAfter": 220.00, "totalBefore": 90.00},
    {"cash": 0.00, "reason": "Typed wrong", "ewallet": [{"amount": -45.00, "method": "gcash", "reference": "GC-BACK1"}], "receiptNo": "S1-20261120-A1B2-2", "salesperson": "Sales", "totalAfter": 45.00, "totalBefore": 90.00},
    {"cash": -85.00, "reason": "Typed wrong", "ewallet": [{"amount": 85.00, "method": "gcash", "reference": "GC7777"}], "receiptNo": "S1-20261120-A1B2-3", "salesperson": "Special", "totalAfter": 85.00, "totalBefore": 85.00},
    {"cash": 14.00, "reason": "Typed wrong", "ewallet": [], "receiptNo": "S1-20261120-A1B2-5", "salesperson": "Sales", "totalAfter": 83.00, "totalBefore": 69.00}]'::jsonb,
  'each correction names the original sale');
select is(pg_temp.report(pg_temp.drawer()) -> 'total', '265.00'::jsonb, 'the drawer''s sales are the sales as first entered (90 + 85 + 90), never counted twice');

-- ---- Stock below zero, and a reference freed by a correction ------------------------------------
update public.products set stock_qty = 0 where id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.sale(71, 'sales', 0, 45), pg_temp.line(71, 1, 'a1', 'pack', 1, 45), pg_temp.pay(71, 1, 'gcash', 45);
select pg_temp.sale(72, 'sales', 0, 45), pg_temp.line(72, 1, 'a1', 'pack', 1, 45), pg_temp.pay(72, 1, 'cash', 45);
select is(tests.message('owner', pg_temp.own(72, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "gcash", "reference": "REF-71100"}}')), 'duplicate_reference', 'sale 71 holds this reference');
select is(tests.run('owner', pg_temp.own(71, '{"lines": [{"lineNo": 1, "qty": 2}], "paid": {"method": "cash"}}')), 'ok 1', 'sale 71 was really cash, and two packs');
select is(tests.run('owner', pg_temp.own(72, '{"lines": [{"lineNo": 1, "qty": 1}], "paid": {"method": "gcash", "reference": "REF-71100"}}')), 'ok 1', 'so the reference can go to the sale it belongs to');
select is(
  (select jsonb_agg(jsonb_build_array(f -> 'receiptNo', f -> 'flags')) from jsonb_array_elements(pg_temp.report(pg_temp.drawer()) -> 'flagged') f),
  '[["S1-20261120-A1B2-71-C", ["stock_negative"]]]'::jsonb, 'stock below zero after a correction is among the sales to check');

-- ---- No drawer, no cash -----------------------------------------------------------------------
select pg_temp.sale(9, 'sales', 0, 45), pg_temp.line(9, 1, 'a1', 'pack', 1, 45), pg_temp.pay(9, 1, 'cash', 45);
update public.drawer_sessions set status = 'not_counted', closed_at = now() where id = pg_temp.drawer();
select is(tests.message('owner', pg_temp.own(9, '{"lines": [{"lineNo": 1, "qty": 2}]}')), 'drawer_not_open', 'a cash difference needs today''s drawer');

-- ---- Who reads corrections --------------------------------------------------------------------
select is(tests.rows('owner', 'select * from public.sale_corrections'), 6::bigint, 'the Owner reads them');
select is(tests.rows('sales', 'select * from public.sale_corrections'), 0::bigint, 'staff see them on their sale page only');
select is(tests.run('owner', $$delete from public.sale_corrections$$), '42501', 'nobody deletes them');

select * from finish();
rollback;
