-- Reports (REP-01 to REP-06) behind the "Reports" switch (the owner's decision of Dec 3, 2026):
-- the Owner only, nothing while the switch is off, and every total worked out from known sales.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Grocery');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 50, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'RICE', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 99, 10, true),
  ('00000000-0000-4000-8000-0000000000a3', 'tmain', 'GUM', 'Gum', '00000000-0000-4000-8000-0000000000c1', 'pc', 10, 5, true),
  ('00000000-0000-4000-8000-0000000000a4', 'tmain', 'OLD', 'Old item', '00000000-0000-4000-8000-0000000000c1', 'pc', 100, 7, false);
insert into public.product_costs (product_id, branch_id, cost_price)
values ('00000000-0000-4000-8000-0000000000a1', 'tmain', 30), ('00000000-0000-4000-8000-0000000000a2', 'tmain', 70),
  ('00000000-0000-4000-8000-0000000000a4', 'tmain', 80);
insert into public.deals (id, branch_id, name, kind, price, set_size, product_ids)
values ('00000000-0000-4000-8000-0000000000d1', 'tmain', 'Chips 3 for 120', 'quantity', 120, 3,
  '{00000000-0000-4000-8000-0000000000a1}');

-- Noon (Manila) of today and of yesterday.
create function pg_temp.noon(p_days_ago int) returns timestamptz language sql as $$
  select (private.manila_today() - p_days_ago)::timestamp at time zone 'Asia/Manila' + interval '12 hours';
$$;
create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000006' || lpad(p_n::text, 2, '0'))::uuid;
$$;
-- One sale of one line, paid one way.
create function pg_temp.sale(p_n int, p_who text, p_days_ago int, p_product text, p_qty numeric, p_price numeric,
  p_cost numeric, p_off numeric, p_rounding numeric, p_method text, p_status text default 'completed')
returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag,
    subtotal, discount_total, rounding, total, status, voided_at, created_at)
  values (pg_temp.sid(p_n), 'tmain', 'S1-20261203-A1B2-' || p_n, tests.uid(p_who), initcap(p_who), 'A1B2',
    round(p_qty * p_price, 2), p_off, p_rounding, round(p_qty * p_price, 2) - p_off + p_rounding, p_status,
    case when p_status = 'voided' then now() end, pg_temp.noon(p_days_ago));
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, discount,
    deal_id, deal_name, line_total)
  select pg_temp.sid(p_n), 1, p.id, p.name, p.sku, p.unit, p_qty, p_price, p_cost, p_off,
    case when p_off > 0 then '00000000-0000-4000-8000-0000000000d1'::uuid end,
    case when p_off > 0 then 'Chips 3 for 120' end, round(p_qty * p_price, 2) - p_off
  from public.products p where p.id = ('00000000-0000-4000-8000-0000000000' || p_product)::uuid;
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference)
  values (pg_temp.sid(p_n), 1, 'tmain', p_method, round(p_qty * p_price, 2) - p_off + p_rounding,
    case when p_method = 'cash' then null else 'GC-' || p_n || '0000' end);
$$;
create function pg_temp.report(p_from date, p_to date) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as('owner');
  v := public.owner_report(p_from, p_to);
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- Yesterday: Sales, 2 chips at ₱45, cash ₱90 (cost ₱30 each).
select pg_temp.sale(1, 'sales', 1, 'a1', 2, 45, 30, 0, 0, 'cash');
-- Today: Sales, 3 chips with a ₱15 deal: ₱120 by GCash.
select pg_temp.sale(2, 'sales', 0, 'a1', 3, 45, 30, 15, 0, 'gcash');
-- Today: Special, 1.25 kg of rice at ₱99 = ₱123.75, cash rounds to ₱124 (cost ₱70/kg = ₱87.50).
select pg_temp.sale(3, 'special', 0, 'a2', 1.25, 99, 70, 0, 0.25, 'cash');
-- Today: a voided sale of 1 chip: never counted.
select pg_temp.sale(4, 'sales', 0, 'a1', 1, 45, 30, 0, 0, 'cash', 'voided');
-- Today: 1 chip of sale 1 back to stock (₱45 refunded), 1 chip of sale 2 damaged (₱40 refunded).
insert into public.returns (branch_id, sale_id, items, refund_amount, refund_method, refund_reference, reason,
  created_by, created_by_name, created_at)
values
  ('tmain', pg_temp.sid(1), '[{"lineNo": 1, "productId": "00000000-0000-4000-8000-0000000000a1", "qty": 1, "refund": 45, "condition": "stock", "unitCost": 30}]',
   45, 'gcash', 'RF-0001', 'Changed mind', tests.uid('owner'), 'Owner', pg_temp.noon(0)),
  ('tmain', pg_temp.sid(2), '[{"lineNo": 1, "productId": "00000000-0000-4000-8000-0000000000a1", "qty": 1, "refund": 40, "condition": "damaged", "unitCost": 30}]',
   40, 'gcash', 'RF-0002', 'Torn pack', tests.uid('owner'), 'Owner', pg_temp.noon(0));

-- ---- Who, and the switch ---------------------------------------------------------------------------
select is(tests.message('owner', format('select public.owner_report(%L, %L)', private.manila_today(), private.manila_today())),
  'feature_off', 'with the Reports switch off, there is no report');
select is(tests.message('owner', 'select public.owner_stock_value()'), 'feature_off', 'nor a stock value');
select is(tests.run('owner', $$select public.set_feature('reports', true)$$), 'ok 1', 'the Owner turns Reports on');
select is(tests.run(caller, format('select public.owner_report(%L, %L)', private.manila_today(), private.manila_today())), '42501',
  caller || ' cannot read reports')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales', 'special']) as caller;
select is(tests.message('owner', format('select public.owner_report(%L, %L)', private.manila_today(), private.manila_today() - 1)),
  'invalid_input', 'a range that ends before it starts is refused');
select is(tests.message('owner', format('select public.owner_report(%L, %L)', private.manila_today() - 400, private.manila_today())),
  'invalid_input', 'more than a year is refused');

-- ---- Yesterday and today ----------------------------------------------------------------------------
select is(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'totals',
  '{"count": 3, "sales": 334.00, "discounts": 15.00, "refunds": 85.00, "net": 249.00}'::jsonb,
  'totals: ₱90 + ₱120 + ₱124 = ₱334 sold, ₱15 discounts, ₱45 + ₱40 refunded, ₱249 net; the void is left out');
select is(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'profit',
  '{"goods": 333.75, "cost": 237.50, "linesWithoutCost": 0, "returnedRefunds": 85, "returnedCost": 30.00, "gross": 41.25}'::jsonb,
  'profit: ₱333.75 goods - ₱237.50 cost - ₱85 refunded + ₱30 back in stock = ₱41.25');
select is(
  (select jsonb_agg(jsonb_build_object('ago', private.manila_today() - (d ->> 'day')::date, 'count', d -> 'count', 'sales', d -> 'sales')) from jsonb_array_elements(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'byDay') d),
  '[{"ago": 1, "count": 1, "sales": 90.00}, {"ago": 0, "count": 2, "sales": 244.00}]'::jsonb,
  'by day: yesterday ₱90, today ₱244');
select is(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'byMethod',
  '[{"method": "cash", "count": 2, "amount": 214.00}, {"method": "gcash", "count": 1, "amount": 120.00}]'::jsonb,
  'by method: cash ₱90 + ₱124 = ₱214, GCash ₱120');
select is(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'byPerson',
  '[{"name": "Sales", "count": 2, "sales": 210.00}, {"name": "Special", "count": 1, "sales": 124.00}]'::jsonb,
  'by person: Sales ₱210, Special ₱124');
select is(
  (select jsonb_agg(i - 'productId') from jsonb_array_elements(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'items') i),
  '[{"name": "Chips", "unit": "pack", "qty": 5, "amount": 210.00, "cost": 150.00}, {"name": "Rice", "unit": "kg", "qty": 1.25, "amount": 123.75, "cost": 87.50}]'::jsonb,
  'items, best first: 5 chips ₱210 (cost ₱150), 1.25 kg rice ₱123.75 (cost ₱87.50)');

-- ---- Today only -------------------------------------------------------------------------------------
select is(pg_temp.report(private.manila_today(), private.manila_today()) -> 'totals',
  '{"count": 2, "sales": 244.00, "discounts": 15.00, "refunds": 85.00, "net": 159.00}'::jsonb,
  'today: 2 sales, ₱244; both refunds were made today, ₱159 net');

-- ---- A renamed product, a changed unit, a renamed staff member ---------------------------------------
update public.products set name = 'Zesty chips', unit = 'pc' where id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set display_name = 'Zed' where id = tests.uid('sales');
select pg_temp.sale(5, 'sales', 0, 'a1', 1, 45, 30, 0, 0, 'cash');
update public.sales set salesperson_name = 'Zed' where id = pg_temp.sid(5);
select is(
  (select jsonb_agg(i - 'productId') from jsonb_array_elements(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'items') i),
  '[{"name": "Zesty chips", "unit": "pc", "qty": 6, "amount": 255.00, "cost": 180.00}, {"name": "Rice", "unit": "kg", "qty": 1.25, "amount": 123.75, "cost": 87.50}]'::jsonb,
  'a renamed product is one row under its name and unit now, its sales before and after together');
select is(pg_temp.report(private.manila_today() - 1, private.manila_today()) -> 'byPerson',
  '[{"name": "Zed", "count": 3, "sales": 255.00}, {"name": "Special", "count": 1, "sales": 124.00}]'::jsonb,
  'a renamed staff member is one row under their name now');
select is((select string_agg(i.name || '/' || i.unit || '/' || s.salesperson_name, ', ' order by i.name) from public.sale_items i join public.sales s on s.id = i.sale_id where s.id in (pg_temp.sid(1), pg_temp.sid(5))),
  'Chips/pack/Sales, Zesty chips/pc/Zed', 'the slips keep the names and the unit they were sold under');

-- ---- Stock value (REP-05) ---------------------------------------------------------------------------
select tests.as('owner');
select is(public.owner_stock_value(),
  '{"products": 3, "atCost": 2200.00, "atPrice": 3290.00, "withoutCost": 1}'::jsonb,
  'stock value: 50 chips x ₱30 + 10 kg rice x ₱70 = ₱2,200 at cost; x ₱45, ₱99, and 5 gum x ₱10 = ₱3,290 at price; gum has no cost; the inactive item is left out');
select tests.as_admin();

select is(tests.message('other_owner', format('select public.owner_report(%L, %L)', private.manila_today(), private.manila_today())),
  'feature_off', 'another store''s Owner: its own switch is off');

select * from finish();
rollback;
