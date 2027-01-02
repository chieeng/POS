-- The Google Sheet copy (SYS-05): the long lists are kept by month. Every month starts with one
-- line, its name and totals, and a late line goes to the end of its own month.
begin;
select * from no_plan();
select tests.fixture();

update public.profiles set created_at = '2026-01-01';
update public.branches set features = features || '{"reports": true}' where id = 'tmain';
insert into public.categories (id, branch_id, name) values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Drinks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, reorder_level) values
  ('00000000-0000-4000-8000-00000000a001', 'tmain', 'C1', 'Cola', '00000000-0000-4000-8000-0000000000c1', 'bottle', 75, 43, 10),
  ('00000000-0000-4000-8000-00000000a002', 'tmain', 'C2', 'Chips', '00000000-0000-4000-8000-0000000000c1', 'pack', 26, 5, 12);
insert into public.drawer_sessions (id, branch_id, business_date, status, opened_by, opened_by_name, opened_at, open_device_tag, opening_cash)
values ('00000000-0000-4000-8000-0000000000e1', 'tmain', '2026-12-02', 'open', tests.uid('sales'), 'Sales', '2026-12-02 08:00+08', 'S1S1', 1000);
insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, start_type, late_minutes, flags, rules, note)
values ('tmain', tests.uid('sales'), 'Sales', '2026-11-30', 'worked', '2026-11-30 07:52+08', 'morning', 0, '{}', '{"lateRule": "flat", "lateFlat": 50}', null);

create function pg_temp.sale(p_no int, p_at timestamptz, p_who text, p_product text, p_qty numeric, p_price numeric, p_cost numeric, p_cash numeric)
returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at, synced_at, session_id)
  values (('00000000-0000-4000-8000-0000000f000' || p_no)::uuid, 'tmain', 'S1-20261130-S1S1-' || p_no, tests.uid(p_who), initcap(p_who), 'S1S1', p_qty * p_price, p_qty * p_price,
    p_at, p_at, '00000000-0000-4000-8000-0000000000e1');
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, line_total, unit_cost)
  values (('00000000-0000-4000-8000-0000000f000' || p_no)::uuid, 1, ('00000000-0000-4000-8000-00000000' || p_product)::uuid, 'X', 'X', 'pc', p_qty, p_price, p_qty * p_price, p_cost);
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference)
  select ('00000000-0000-4000-8000-0000000f000' || p_no)::uuid, x.n, 'tmain', x.m, x.a, x.r
  from (values (1, 'cash', p_cash, null), (2, 'gcash', p_qty * p_price - p_cash, 'GC000' || p_no)) x (n, m, a, r) where x.a > 0;
$$;
select pg_temp.sale(1, '2026-11-30 08:00+08', 'sales', 'a001', 2, 75, 60, 150);
select pg_temp.sale(2, '2026-11-30 23:59+08', 'special', 'a001', 4, 75, 60, 100);
select pg_temp.sale(3, '2026-12-01 00:00+08', 'sales', 'a002', 1, 26, null, 26);
select pg_temp.sale(4, '2026-12-02 09:00+08', 'sales', 'a001', 1, 75, 60, 75);

select private.sheet_connect('tmain', 2026, 'STORE-file_00000000000000', 'PRIVATE-file_000000000000');
create function pg_temp.fill() returns void language plpgsql as $$
begin
  update private.sheet_files set checked_on = null;
  while exists (select 1 from private.sheet_files where checked_on is null) loop perform private.sheet_refresh('2027-01-15'); end loop;
end $$;
-- A tab's month lines: their number in the sheet and their cells.
create function pg_temp.months(p_tab text) returns table (row_no int, cells jsonb) language sql as $$
  select r.row_no, r.cells from private.sheet_rows r join private.sheet_layout() l using (tab)
  where l.name = p_tab and r.row_no >= 1000000 and r.row_no % 1000000 = 0 order by 1;
$$;
create function pg_temp.receipts() returns jsonb language sql as $$
  select jsonb_object_agg('R-' || right(r.cells ->> 0, 1), r.row_no) from private.sheet_rows r where r.tab = 6 and r.row_no % 1000000 <> 0 and r.cells is not null;
$$;
create function pg_temp.report(p_from date, p_to date) returns jsonb language plpgsql as $$
declare v jsonb;
begin perform tests.as('owner'); v := public.owner_report(p_from, p_to); perform tests.as_admin(); return v; end $$;
select pg_temp.fill();

-- ---- Every line under its month -----------------------------------------------------------------------
select is(pg_temp.receipts(), '{"R-1": 11000001, "R-2": 11000002, "R-3": 12000001, "R-4": 12000002}'::jsonb,
  'the month, then the order in it: 8 PM UTC is the next day in Manila');
select is((select string_agg(l.name, ', ' order by l.place) from private.sheet_layout() with ordinality as l (tab, kind, name, span, columns, place)
  where private.sheet_by_month(l.tab)), 'By seller, By payment, Items sold, Sales, Attendance, Items cost, Drawer details, Attendance pay', 'the eight long lists');
select is((select count(*) from private.sheet_rows r where r.row_no >= 1000000 and not private.sheet_by_month(r.tab)), 0::bigint, 'the other tabs count on as before');
select is((select count(*) from private.sheet_rows r where private.sheet_by_month(r.tab) and r.row_no / 1000000 <> extract(month from r.day)), 0::bigint, 'each line in the month of its day');
select is((select count(*) from private.sheet_rows r where private.sheet_by_month(r.tab) and r.row_no % 1000000 <> 0
  and not exists (select 1 from private.sheet_rows m where (m.file_id, m.tab, m.row_no) = (r.file_id, r.tab, r.row_no / 1000000 * 1000000))), 0::bigint, 'no line without its month line');
select is((select count(*) from (select r.row_no - lag(r.row_no) over (partition by r.file_id, r.tab, r.row_no / 1000000 order by r.row_no) as step from private.sheet_rows r) x
  where x.step <> 1), 0::bigint, 'and no number is skipped inside a month');

-- ---- The totals ------------------------------------------------------------------------------------------
select results_eq($$select * from pg_temp.months('Sales')$$, $$values
  (11000000, '["November 2026", "", "", "", "", 450.00, "", ""]'::jsonb), (12000000, '["December 2026", "", "", "", "", 101.00, "", ""]')$$, 'Sales: Total only');
select results_eq($$select * from pg_temp.months('Items sold')$$, $$values
  (11000000, '["November 2026", "", "", "", 450.00]'::jsonb), (12000000, '["December 2026", "", "", "", 101.00]')$$, 'Items sold: Amount, no Qty');
select results_eq($$select * from pg_temp.months('Items cost')$$, $$values
  (11000000, '["November 2026", "", "", "", 450.00, 360.00]'::jsonb), (12000000, '["December 2026", "", "", "", 101.00, ""]')$$, 'Items cost: no Cost when one line has none');
select results_eq($$select * from pg_temp.months('By seller')$$, $$values
  (11000000, '["November 2026", "", 2, 450.00]'::jsonb), (12000000, '["December 2026", "", 2, 101.00]')$$, 'By seller: Sales and Amount');
select results_eq($$select * from pg_temp.months('By payment')$$, $$values
  (11000000, '["November 2026", "", "", 450.00]'::jsonb), (12000000, '["December 2026", "", "", 101.00]')$$, 'By payment: no Sales, a sale paid in two ways would count twice');
select is((select count(*) from unnest(array['Drawer details', 'Attendance', 'Attendance pay']) n, pg_temp.months(n) m
  where (m.cells ->> 0) !~ '^(January|February|March|April|May|June|July|August|September|October|November|December) 2026$' or exists (select 1 from jsonb_array_elements_text(m.cells) with ordinality as c (v, i) where c.i > 1 and c.v <> '')), 0::bigint,
  'the drawer and the attendance: only the name of the month');
select is((select count(*) from pg_temp.months('Drawer details')), 1::bigint, 'a month with nothing in it has no line');

-- ---- Afterwards: a late sale, a void, a return --------------------------------------------------------------
create temp table before as select file_id, tab, day, row_key, row_no from private.sheet_rows;
update private.sheet_rows set cells = null, written = true;
select pg_temp.sale(5, '2026-11-30 20:00+08', 'sales', 'a001', 1, 75, 60, 75);
update public.sales set status = 'voided', voided_at = now(), voided_by = tests.uid('owner'), voided_by_name = 'Owner', void_reason = 'Wrong' where receipt_no = 'S1-20261130-S1S1-4';
insert into public.returns (branch_id, sale_id, items, refund_amount, refund_method, cash_refund, session_id, reason, device_tag, created_by, created_by_name, created_at)
values ('tmain', '00000000-0000-4000-8000-0000000f0001', '[{"lineNo": 1, "name": "Cola", "unit": "bottle", "refund": 75, "qty": 1, "unitCost": 60, "condition": "stock"}]', 75, 'cash', 75,
  '00000000-0000-4000-8000-0000000000e1', 'Changed mind', 'S1S1', tests.uid('sales'), 'Sales', '2026-12-02 10:00+08');
select pg_temp.fill();
select is(pg_temp.receipts() -> 'R-5', '11000003', 'a late sale goes to the end of its own month');
select is((select count(*) from private.sheet_rows r join before b using (file_id, tab, day, row_key) where r.row_no <> b.row_no), 0::bigint, 'and no other line gets another number');
select results_eq($$select * from pg_temp.months('Sales')$$, $$values
  (11000000, '["November 2026", "", "", "", "", 525.00, "", ""]'::jsonb), (12000000, '["December 2026", "", "", "", "", 26.00, "", ""]')$$, 'the totals follow: a voided sale is out');
select is((select jsonb_agg(m.cells -> 5 order by m.row_no) from pg_temp.months('Sales') m),
  jsonb_build_array(pg_temp.report('2026-11-01', '2026-11-30') #> '{totals,sales}', pg_temp.report('2026-12-01', '2026-12-31') #> '{totals,sales}'), 'as Reports says for each month');
select is((select jsonb_agg(r.cells -> 2 order by r.day) from private.sheet_rows r where r.tab = 4 and r.cells is not null),
  (select jsonb_agg(m.cells -> 5 order by m.row_no) from pg_temp.months('Sales') m), 'and as By month');
update private.sheet_rows set cells = null, written = true;
select pg_temp.fill();
select is((select count(*) from private.sheet_rows where cells is not null), 0::bigint, 'nothing changed: no month line goes again');

select * from finish();
rollback;
